"""Read-only cohort report. The API, CSV and command line use the same snapshot."""

import argparse
import asyncio
import csv
import io
import json
import math
from collections import Counter, defaultdict
from datetime import datetime, date, timedelta
from typing import Optional

from fastapi import Depends, HTTPException, APIRouter, Response
from sqlalchemy import text

from .admin import require_admin_token
from .config import settings
from .db import db_engine, init_db
from .practice_state import VERSION, CHANNELS, PLATFORMS
from .recurring import is_preview_user
from .subscription_offers import REASONS

router = APIRouter(prefix="/api/admin/subscription-offers", dependencies=[Depends(require_admin_token)])
DAY = timedelta(days=1)
MSK = timedelta(hours=3)
SINCE = date(2026, 11, 22)
FULL = {"monthly", "yearly", "twoyear", "manual_pay"}
LONG = {"yearly", "twoyear"}
SOURCES = (*CHANNELS, "ad_link")
DEVICES = (*PLATFORMS, "rustore", "android_linked")
VERSIONS = (VERSION, "immediate", "earlier", "rollback")
LABELS = {
    "android": "Android без привязки",
    "android_linked": "Android · есть связь с SDK",
    "rustore": "RuStore · подтверждён",
    "web": "Веб",
    "pwa": "PWA",
    "telegram": "Telegram",
    "unknown": "Неизвестно",
    "ad_link": "Ссылка бота",
    "direct_ads": "Директ · yclid",
    "campaign": "Метка кампании",
    "yandex": "Переход с Яндекса",
    "referral": "Другой сайт",
    "immediate": "Сразу подписка",
    "earlier": "Ранние версии",
    "rollback": "Во время отката",
    VERSION: "Пять ответов",
}
STEPS = (
    ["Регистрация", "Увидели знакомство", "Начали разговор"]
    + [f"Ответ {n}" for n in range(1, 6)]
    + [
        "Увидели итог",
        "Увидели предложение",
        "Нажали на оплату",
        "Создан платёж",
        "Оплатили неделю",
        "Купили месяц",
    ]
)


def midnight(day):
    return datetime.combine(day, datetime.min.time()) - MSK


def pct(a, b):
    return round(100 * a / b, 2) if b and a is not None else None


def wilson(a, n):
    if not n or a is None:
        return None
    p, z = a / n, 1.96
    width = z * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)
    return [round(100 * (p + z * z / (2 * n) + sign * width) / (1 + z * z / n), 2) for sign in (-1, 1)]


def percentile(values, p):
    return round(sorted(values)[math.ceil(len(values) * p) - 1], 2) if values else None


def full(p):
    return p["plan"] in FULL and p["amount"] > 1


def trial(p):
    return p["plan"] == "trial7" and p["amount"] == 1


def within(at, start, days):
    return at is not None and start is not None and start <= at < start + days * DAY


async def read(conn, start, end, now):
    # Do not select identity, prompt, receipt or free-text fields. All joins use the canonical owner.
    params = dict(a=midnight(start) - DAY, b=midnight(end) + DAY)
    where = " WHERE u.created_at>=:a AND u.created_at<:b"

    async def rows(query):
        return (await conn.execute(text(query + where), params)).mappings()

    users = {}
    for (
        row
    ) in await rows("""SELECT u.id,u.created_at, u.tg_id IS NOT NULL AS telegram,u.tg_id AS admin_check,
        u.is_blocked, u.email LIKE '%@example.invalid' AS fixture,u.source_link_id IS NOT NULL AS ad,
        EXISTS(SELECT 1 FROM org_members o WHERE o.user_id=u.id) AS school,
        EXISTS(SELECT 1 FROM mytracker_installs i WHERE i.user_id=u.id) AS linked,
        EXISTS(SELECT 1 FROM fp_exclusions x WHERE x.kind='rustore' AND x.subject=u.id) AS verified,
        m.registered,m.reason,m.version,m.access_change,m.platform,m.channel,m.entry_kind,
        o.answered_at,o.reason_code,r.canceled_at
        FROM users u LEFT JOIN fp_members m ON m.user_id=u.id
        LEFT JOIN subscription_offer_state o ON o.user_id=u.id
        LEFT JOIN recurring_subscriptions r ON r.user_id=u.id"""):
        u = dict(row)
        uid = u.pop("id")
        at = u["registered"] or u["created_at"]
        if not midnight(start) <= at < midnight(end) or at > now:
            continue
        service = u.pop("admin_check") in settings.admin_ids_list or is_preview_user(uid)
        device = u["platform"] or ("telegram" if u["telegram"] else "unknown")
        if device in ("unknown", "android") and u["linked"]:
            device = "rustore" if u["verified"] else "android_linked"
        reason = u["reason"] or (
            "school"
            if u["school"]
            else "test"
            if u["fixture"]
            else "service"
            if service
            else "blocked"
            if u["is_blocked"]
            else "eligible"
        )
        if reason == "eligible" and u["entry_kind"] == "school":
            reason = "school"
        u.update(
            reg=at,
            day=(at + MSK).date(),
            reason=reason,
            platform=device,
            channel="ad_link" if u["ad"] else u["channel"] or "unknown",
            version=u["version"] or ("immediate" if (at + MSK).date() >= SINCE else "earlier"),
            events=[],
            payments=[],
            sessions=[],
            lessons=[],
            times=defaultdict(list),
        )
        users[uid] = u
    for r in await rows("""SELECT p.user_id,p.id,p.created_at,p.status,p.plan,p.amount_rub,p.promo_code IS NOT NULL AS promo,
            p.recurring_subscription_id IS NOT NULL AS auto,p.days_granted,
            m.at AS paid_at, f.amount AS refund, c.created,c.failed,c.place,c.impression
        FROM payments p JOIN users u ON u.id=p.user_id
        LEFT JOIN fp_checkout c ON c.payment_id=p.id
        LEFT JOIN fp_money m ON m.payment_id=p.id AND m.state='succeeded'
        LEFT JOIN fp_money f ON f.payment_id=p.id AND f.state='refund_confirmed'"""):
        u = users.get(r["user_id"])
        if not u:
            continue
        if r["plan"] in ("org", "referral", "admin_grant", "gift") or r["amount_rub"] <= 0:
            if r["status"] == "succeeded":
                u["access_change"] = u["access_change"] or "grant"
            continue
        if r["created_at"] > now:
            continue
        p = dict(r)
        p["amount"] = float(r["amount_rub"])
        p["refund"] = p["amount"] if r["status"] == "refunded" else float(r["refund"] or 0)
        p["success"] = r["status"] in ("succeeded", "refunded")
        p["at"] = (r["paid_at"] or r["created_at"]) if p["success"] else None
        if p["at"] and p["at"] > now:
            continue
        p["auto"] = bool(p["auto"])
        u["payments"].append(p)
    for (
        row
    ) in await rows("""SELECT e.user_id,e.at,e.kind,e.step,e.place,e.code,e.method,e.scene,e.difficulty,
          e.impression,e.input_tokens,e.output_tokens,e.audio_ms,e.elapsed_ms,e.calls,e.hinted
          FROM fp_events e JOIN users u ON u.id=e.user_id"""):
        u = users.get(row["user_id"])
        if u and u["reg"] <= row["at"] <= now:
            u["events"].append(dict(row))
    for key, query in [
        (
            "sessions",
            "SELECT s.user_id,s.started_at AS at,s.used_seconds AS seconds FROM sessions s JOIN users u ON u.id=s.user_id",
        ),
        (
            "lessons",
            "SELECT s.user_id,s.completed_at AS at FROM learning_lessons s JOIN users u ON u.id=s.user_id",
        ),
    ]:
        for r in await rows(query):
            u = users.get(r["user_id"])
            if u and r["at"] and u["reg"].replace(microsecond=0) <= r["at"] <= now:
                u[key].append((r["at"], r["seconds"]) if key == "sessions" else r["at"])
    for u in users.values():
        u["events"].sort(key=lambda e: e["at"])
        for e in u["events"]:
            u["times"][e["kind"]].append(e["at"])
            if e["kind"] == "demo_turn_completed":
                u["times"]["turn" + str(e["step"])].append(e["at"])
        u["payments"].sort(key=lambda p: (p["created_at"], p["id"]))
        u["paid"] = sorted(
            [p for p in u["payments"] if p["success"] and p["at"] >= u["reg"]],
            key=lambda p: (p["at"], p["id"]),
        )
        for name, predicate in [
            ("trial", trial),
            ("full", full),
            ("month", lambda p: full(p) and p["plan"] == "monthly"),
            ("year", lambda p: full(p) and p["plan"] == "yearly"),
        ]:
            u[name] = next((p["at"] for p in u["paid"] if predicate(p)), None)
        u["paid_first"] = u["paid"][0]["at"] if u["paid"] else None
        u["sequence"] = sequence(u)
    return list(users.values())


def sequence(u):
    """Longitudinal steps. An unrelated checkout or profile click cannot complete this chain."""
    chain = [u["reg"]]
    for kind in [
        "demo_visible",
        "demo_started",
        *["turn" + str(i) for i in range(1, 6)],
        "demo_result_visible",
    ]:
        at = next((t for t in u["times"][kind] if t >= chain[-1]), None)
        if not at:
            return chain
        chain.append(at)
    offer = None
    for kind in ("offer_visible", "offer_click"):
        event = next(
            (
                e
                for e in u["events"]
                if e["kind"] == kind
                and e["at"] >= chain[-1]
                and e["place"] == "demo_completed"
                and (not offer or e["impression"] == offer)
            ),
            None,
        )
        if not event:
            return chain
        chain.append(event["at"])
        offer = event["impression"]
    payments = [
        p
        for p in u["payments"]
        if p["impression"] == offer and p["created"] and p["created"] >= chain[-1]
    ]
    if not payments:
        return chain
    chain.append(min(p["created"] for p in payments))
    at = min((p["at"] for p in payments if p["at"] and p["at"] >= chain[-1] and trial(p)), default=None)
    if not at:
        return chain
    chain.append(at)
    if u["month"] and u["month"] >= at:
        chain.append(u["month"])
    return chain


def matured(users, now, key, days):
    return [u for u in users if u[key] and u[key] + days * DAY <= now]


def trial_path(u):
    start = u["trial"]
    period = [p for p in u["payments"] if within(p["created_at"], start, 14) and p["plan"] == "monthly"]
    attempts = [p for p in period if p["auto"]]
    success = next(
        (p for p in u["paid"] if full(p) and within(p["at"], start, 14) and p["plan"] == "monthly"), None
    )
    if success:
        if not success["auto"]:
            return "manual"
        if any(p["status"] == "canceled" and p["id"] < success["id"] for p in attempts):
            return "recovered"
        return "auto"
    cancels = u["times"]["canceled"] or ([u["canceled_at"]] if u["canceled_at"] else [])
    if any(within(t, start, 14) and (not attempts or t < attempts[0]["created_at"]) for t in cancels):
        return "off"
    if any(p["status"] == "pending" for p in attempts):
        return "pending"
    if attempts:
        return "failed"
    return "other"


def kpis(users, now, by_created=False):
    d14 = matured(users, now, "reg", 14)
    d30 = matured(users, now, "reg", 30)

    def paid(u, length):
        return [
            p for p in u["paid"] if within(p["created_at"] if by_created else p["at"], u["reg"], length)
        ]

    payments = [p for u in d30 for p in paid(u, 30)]
    sums = {
        name: round(sum(p["amount"] for p in payments if p["plan"] == name), 2)
        for name in ["monthly", "yearly", "twoyear", "trial7", "trial3", "manual_pay"]
    }
    gross = sum(p["amount"] for p in payments)
    refunds = sum(p["refund"] for p in payments)
    net = gross - refunds
    limited = sum(p["amount"] - p["refund"] for p in payments if p["plan"] not in LONG)
    n = len(d30)
    values = {
        k: sum(any(pred(p) for p in paid(u, 14)) for u in d14)
        for k, pred in [
            ("trial", trial),
            ("full", full),
            ("month", lambda p: full(p) and p["plan"] == "monthly"),
            ("year", lambda p: full(p) and p["plan"] == "yearly"),
        ]
    }
    return dict(
        n14=len(d14),
        n30=n,
        gross=round(gross, 2),
        refunds=round(refunds, 2),
        net=round(net / n, 2) if n else None,
        limited=round(limited / n, 2) if n else None,
        **sums,
        **values,
    )


def aggregate(all_users, start, end, now):
    rows = []

    def add(group, key, label, value, base=None, wait=0, prev=None, unit="чел.", measured=True):
        if not measured:
            value = base = wait = None
        rows.append(
            dict(
                group=group,
                key=key,
                label=label,
                value=value,
                unit=unit,
                base=base,
                waiting=wait if base is not None else None,
                coverage=pct(base, base + wait) if base is not None else None,
                rate=pct(value, base) if unit == "чел." else None,
                previous=pct(value, prev),
                ci=wilson(value, base) if unit == "чел." else None,
                measured=measured,
            )
        )

    group = "Регистрации"
    reasons = Counter(u["reason"] for u in all_users)
    people = [u for u in all_users if u["reason"] == "eligible"]
    n = len(people)
    add(group, "registered", "Все регистрации", len(all_users))
    add(group, "personal", "Личные", len(all_users) - reasons["school"], len(all_users))
    add(group, "eligible", "Подходят при регистрации", n, len(all_users))
    for reason, label in [
        ("school", "Школа или школьная ссылка"),
        ("test", "Тестовые"),
        ("blocked", "Блокировка"),
        ("service", "Служебные"),
        ("access", "Доступ при создании"),
    ]:
        add(group, reason, label, reasons[reason], len(all_users))
    add(
        group,
        "changed",
        "Изменение прав после регистрации",
        sum(bool(u["access_change"]) for u in people),
        n,
    )
    for k in ("payment", "checkout", "promo", "battle", "level", "lesson"):
        add(
            group,
            "entry_" + k,
            "Вход · "
            + dict(
                payment="квитанция",
                checkout="покупка",
                promo="промокод",
                battle="баттл",
                level="уровень",
                lesson="задание",
            )[k],
            sum(u["entry_kind"] == k for u in people),
            n,
            measured=any(u["registered"] for u in people),
        )
    for field, opts in [("platform", DEVICES), ("channel", SOURCES), ("version", VERSIONS)]:
        for v in opts:
            add("Состав аудитории", v, LABELS[v], sum(u[field] == v for u in people), n)
    group = "Поступления за 30 дней"
    k = kpis(people, now)
    a, b = k["n14"], k["n30"]
    for name, label in [
        ("net", "На регистрацию после возвратов"),
        ("limited", "На регистрацию без долгих планов"),
        ("gross", "Валовые сборы"),
        ("refunds", "Подтверждённые возвраты"),
        ("trial7", "Пробная неделя"),
        ("monthly", "Месяц"),
        ("yearly", "Год"),
        ("twoyear", "Два года"),
        ("manual_pay", "Ручные оплаты"),
        ("trial3", "Прочие пробные"),
    ]:
        add(group, name, label, k[name] if b else None, b, n - b, unit="₽")
    mature = matured(people, now, "reg", 14)
    group = "Покупатели за 14 дней"
    for name, label in [
        ("full", "Полная подписка"),
        ("month", "Месяц"),
        ("year", "Год"),
        ("trial", "Неделя за рубль"),
    ]:
        add(group, name, label, k[name], a, n - a)
    via = sum(
        within(u["full"], u["reg"], 14) and u["trial"] is not None and u["trial"] <= u["full"]
        for u in mature
    )
    add(group, "via", "Полная подписка после недели", via, a, n - a)
    add(group, "direct_full", "Полная подписка без недели", k["full"] - via, a, n - a)
    comparable = kpis(people, now, True)
    add(group, "comparable_full", "По дате создания платежа · полная", comparable["full"], a, n - a)
    add(group, "comparable_month", "По дате создания платежа · месяц", comparable["month"], a, n - a)
    add(
        group, "comparable_net", "По дате создания платежа · ₽ D30", comparable["net"], b, n - b, unit="₽"
    )
    add(
        group,
        "fallback",
        "Нет точного времени оплаты",
        sum(any(not p["paid_at"] for p in u["paid"]) for u in people),
        n,
    )
    demo = [u for u in people if u["version"] == VERSION]
    m = len(demo)
    group = "Последовательно · по дату среза"
    prev = None
    for i, label in enumerate(STEPS):
        count = sum(len(u["sequence"]) > i for u in demo)
        add(group, "seq" + str(i), label, count, m, prev=prev, measured=bool(m))
        prev = count
    group = "Демо · по дату среза"
    for kind, label in [
        ("demo_visible", "Виден первый экран"),
        ("demo_started", "Начат разговор"),
        ("demo_skipped", "Пропустили"),
        ("demo_left", "Вышли"),
        ("demo_resumed", "Вернулись"),
        ("demo_hint", "Открыли подсказку"),
        ("demo_translate", "Перевод"),
        ("demo_audio", "Проиграли озвучку"),
        ("demo_mic_denied", "Отказ в микрофоне"),
        ("demo_feedback_visible", "Виден разбор"),
        ("demo_completed", "Завершили 5 ответов"),
        ("demo_result_visible", "Виден итог"),
        ("demo_turn_error", "Была ошибка"),
    ]:
        add(group, kind, label, sum(bool(u["times"][kind]) for u in demo), m, measured=bool(m))
    for i in range(6):
        name = "turn" + str(i) if i else "demo_started"
        step = [u for u in demo if u["times"][name]]
        if i:
            add(group, name, "Сохранён ответ " + str(i), len(step), m, measured=bool(m))
        if i < 5:
            mature_step = [u for u in step if u["times"][name][0] + DAY <= now]
            add(
                group,
                "drop" + str(i),
                f"Без ответа {i + 1} за сутки",
                sum(
                    not any(within(t, u["times"][name][0], 1) for t in u["times"]["turn" + str(i + 1)])
                    for u in mature_step
                ),
                len(mature_step),
                len(step) - len(mature_step),
                measured=bool(m),
            )
    group = "Все пути · по дату среза"
    observed = [u for u in people if u["registered"]]
    for kind, label in [
        ("offer_claimed", "Подготовлено предложение"),
        ("offer_visible", "Видели предложение"),
        ("offer_click", "Нажали оплатить"),
        ("offer_close", "Закрыли"),
        ("offer_decline", "Отказались"),
    ]:
        add(
            group,
            kind,
            label,
            sum(bool(u["times"][kind]) for u in observed),
            len(observed),
            measured=bool(observed),
        )
    add(
        group,
        "repeat",
        "Видели несколько разных предложений",
        sum(len(u["times"]["offer_visible"]) > 1 for u in observed),
        len(observed),
        measured=bool(observed),
    )
    add(
        group,
        "price_seen",
        "Видели и отказались из-за цены",
        sum(
            any(
                e["kind"] == "survey_answer"
                and e["code"] == "price"
                and any(
                    v["kind"] == "offer_visible"
                    and v["at"] <= e["at"]
                    and v["impression"] == e["impression"]
                    for v in u["events"]
                )
                for e in u["events"]
            )
            for u in observed
        ),
        len(observed),
        measured=bool(observed),
    )
    for key in (
        "price",
        "uncertain",
        "time",
        "technical",
        "other",
        "payment",
        "free_enough",
        "missing_features",
    ):
        add(
            group,
            "survey_" + key,
            "Опрос · " + REASONS[key],
            sum(u["reason_code"] == key for u in people),
            n,
        )
    for key, label in [("created", "Checkout создан"), ("failed", "Технический сбой checkout")]:
        add(
            group,
            "checkout_" + key,
            label,
            sum(any(p[key] for p in u["payments"]) for u in observed),
            len(observed),
            measured=bool(observed),
        )
    for key, label in [("trial", "Неделя"), ("month", "Месяц"), ("full", "Полная подписка")]:
        add(group, "any_" + key, label, sum(u[key] is not None for u in people), n)
    for key, label in [
        ("demo_completed", "Из результата"),
        ("demo_early", "Из демо досрочно"),
        ("direct", "Прямой путь"),
        ("access", "Из закрытого режима или по ссылке"),
        ("entry", "Автопоказ"),
        ("profile", "Профиль"),
        ("unknown", "Путь неизвестен"),
    ]:
        add(
            group,
            "paid_" + key,
            label,
            sum(
                any((p["place"] or "unknown") == key and not p["auto"] for p in u["paid"]) for u in people
            ),
            n,
        )
    for key, label, test in [
        ("promo", "Использовали промокод", lambda p: p["promo"]),
        ("refund", "Есть возврат", lambda p: p["refund"] > 0),
        ("canceled", "Отмена платежа", lambda p: p["status"] == "canceled"),
        ("pending", "Платёж ожидается", lambda p: p["status"] == "pending"),
    ]:
        add(
            group,
            "pay_" + key,
            label,
            sum(
                any(test(p) for p in u["payments" if key in ("canceled", "pending") else "paid"])
                for u in people
            ),
            n,
        )
    group = "После недели · 14 дней от оплаты"
    cohort = matured(people, now, "trial", 14)
    base = len(cohort)
    wait = sum(bool(u["trial"]) for u in people) - base
    final = Counter(trial_path(u) for u in cohort)
    add(
        group,
        "continued",
        "Купили первый месяц",
        sum(final[k] for k in ("manual", "recovered", "auto")),
        base,
        wait,
    )
    for name, label in [
        ("manual", "Вручную"),
        ("auto", "Автоматически"),
        ("recovered", "Успешный повтор"),
        ("failed", "Попытки без успеха"),
        ("off", "Отключили до списания"),
        ("pending", "Платёж в обработке"),
        ("other", "Без попыток или нет сведений"),
    ]:
        add(group, "trial_" + name, label, final[name], base, wait)
    attempts = [
        p
        for u in cohort
        for p in u["payments"]
        if p["plan"] == "monthly" and p["auto"] and within(p["created_at"], u["trial"], 14)
    ]
    for status in ("all", "succeeded", "canceled", "pending", "refunded"):
        add(
            group,
            "attempt_" + status,
            "Попытки · "
            + dict(
                all="всего", pending="ожидание", succeeded="успех", canceled="отмена", refunded="возврат"
            )[status],
            sum(status == "all" or p["status"] == status for p in attempts),
            base,
            wait,
            unit="шт.",
        )
    group = "Практика и возвращаемость"
    for origin, title in [
        ("reg", "От регистрации"),
        ("paid_first", "От первой оплаты"),
        ("full", "От полной оплаты"),
    ]:
        cohort = matured(people, now, origin, 7)
        base = len(cohort)
        wait = sum(bool(u[origin]) for u in people) - base
        add(
            group,
            origin + "_practice",
            title + " · ≥ 30 с за 7 дней",
            sum(any(sec >= 30 and within(at, u[origin], 7) for at, sec in u["sessions"]) for u in cohort),
            base,
            wait,
        )
        add(
            group,
            origin + "_lesson",
            title + " · урок за 7 дней",
            sum(any(within(at, u[origin], 7) for at in u["lessons"]) for u in cohort),
            base,
            wait,
        )
    for day in (1, 7, 14):
        cohort = matured(people, now, "reg", day + 1)
        add(
            group,
            "d" + str(day),
            f"Практика D{day}",
            sum(
                any(sec > 0 and within(t, u["reg"] + day * DAY, 1) for t, sec in u["sessions"])
                for u in cohort
            ),
            len(cohort),
            n - len(cohort),
        )
        new = matured(observed, now, "reg", day + 1)
        add(
            group,
            "open" + str(day),
            f"Открыли приложение D{day}",
            sum(any(within(t, u["reg"] + day * DAY, 1) for t in u["times"]["active_day"]) for u in new),
            len(new),
            len(observed) - len(new),
            measured=bool(observed),
        )
    months = matured(people, now, "month", 45)
    add(
        group,
        "renew45",
        "Повторное автосписание за месяц · 45 дней",
        sum(
            any(
                full(p)
                and p["plan"] == "monthly"
                and p["auto"]
                and p["at"] > u["month"]
                and within(p["at"], u["month"], 45)
                for p in u["paid"]
            )
            for u in months
        ),
        len(months),
        sum(bool(u["month"]) for u in people) - len(months),
    )
    group = "Автопродления · по дату среза"
    for kind, title in [
        ("succeeded", "Успешные списания"),
        ("canceled", "Отменённые списания"),
        ("pending", "В обработке"),
    ]:
        add(
            group,
            "auto_" + kind,
            title,
            sum(p["auto"] and p["status"] == kind for u in people for p in u["payments"]),
            unit="шт.",
        )
    add(
        group,
        "cancel",
        "Отключили автопродление",
        sum(bool(u["times"]["canceled"] or u["canceled_at"]) for u in people),
        n,
    )
    group = "Нагрузка и задержки"
    events = [e for u in demo for e in u["events"]]
    counts = Counter(e["kind"] for e in events)
    total = counts["demo_turn_submitted"]
    for name, label, value, unit in [
        ("submitted", "Попытки", total, "шт."),
        ("requests", "Вызовы модели", sum(e["calls"] or 0 for e in events), "шт."),
        (
            "retries",
            "Повторные попытки",
            sum(
                max(0, c - 1)
                for u in demo
                for c in Counter(
                    e["step"] for e in u["events"] if e["kind"] == "demo_turn_submitted"
                ).values()
            ),
            "шт.",
        ),
        ("tts", "Запросы озвучки", counts["tts_request"], "шт."),
        ("tts_error", "Ошибки озвучки", counts["tts_error"], "шт."),
        (
            "hinted",
            "Успешные с подсказкой",
            sum(bool(e["hinted"]) for e in events if e["kind"] == "demo_turn_completed"),
            "шт.",
        ),
        (
            "voice",
            "Голосовые ответы",
            sum(e["method"] == "voice" for e in events if e["kind"] == "demo_turn_completed"),
            "шт.",
        ),
        (
            "audio",
            "Распознавание и синтез",
            round(sum(e["audio_ms"] or 0 for e in events) / 1000, 2),
            "с",
        ),
        ("input", "Входные токены", sum(e["input_tokens"] or 0 for e in events), "шт."),
        ("output", "Выходные токены", sum(e["output_tokens"] or 0 for e in events), "шт."),
        (
            "usage_missing",
            "Вызовы без расхода токенов в ответе",
            sum(bool(e["calls"]) and e["input_tokens"] is None for e in events),
            "шт.",
        ),
    ]:
        add(group, name, label, value, unit=unit, measured=bool(m))
    for k, label, v in [
        ("errors", "Доля ошибок", counts["demo_turn_error"]),
        ("timeouts", "Таймауты", sum(e["code"] == "timeout" for e in events)),
    ]:
        add(group, k, label, pct(v, total), total, unit="%", measured=bool(m))
    for name, label in [("method", "Способ"), ("scene", "Ситуация"), ("difficulty", "Сложность")]:
        for item, count in sorted(
            Counter(e[name] for e in events if e["kind"] == "demo_turn_completed" and e[name]).items()
        ):
            add("Успешные ответы", name + "_" + item, label + " · " + item, count, unit="шт.")
    for code, count in sorted(
        Counter(e["code"] for e in events if e["kind"] == "demo_turn_error").items()
    ):
        add(group, "error_" + code, "Ошибка · " + code, count, unit="шт.")
    for name, label in [
        ("turn1", "Первый разбор"),
        ("demo_result_visible", "Видимый итог"),
        ("offer_visible", "Видимое предложение"),
    ]:
        seconds = [
            (u["times"][name][0] - u["times"]["demo_started"][0]).total_seconds()
            for u in demo
            if u["times"][name]
            and u["times"]["demo_started"]
            and u["times"][name][0] >= u["times"]["demo_started"][0]
        ]
        for p in (50, 95):
            add(
                group,
                name + "_" + str(p),
                label + f" · p{p}",
                percentile(seconds, p / 100),
                len(seconds),
                unit="с",
                measured=bool(m),
            )
    times = [
        e["elapsed_ms"] / 1000
        for e in events
        if e["kind"] == "demo_turn_completed" and e["step"] == 1 and e["elapsed_ms"] is not None
    ]
    for p in (50, 95):
        add(
            group,
            "latency" + str(p),
            f"Обработка первого ответа · p{p}",
            percentile(times, p / 100),
            len(times),
            unit="с",
            measured=bool(m),
        )
    return dict(start=str(start), end=str(end), eligible=n, rows=rows)


def compare(left, right, now):
    # Standardize both outcomes on the original distribution only with comparable support.
    groups = []
    for channel in SOURCES:
        x, y = ([u for u in users if u["channel"] == channel] for users in (left, right))
        groups.append(
            dict(
                channel=channel,
                left=len(x),
                right=len(y),
                before=kpis(x, now, True),
                after=kpis(y, now, True),
            )
        )
    weights = {}
    for days, metric in [(14, "full"), (30, "net")]:
        key = "n" + str(days)
        denom = sum(g["before"][key] for g in groups)
        total = sum(g["after"][key] for g in groups)
        valid = (
            denom > 0
            and total > 0
            and groups[SOURCES.index("unknown")]["before"][key] <= denom * 0.2
            and groups[SOURCES.index("unknown")]["after"][key] <= total * 0.2
        )
        strata = [g for g in groups if g["before"][key]]
        if valid and all(min(g["after"][key], g["before"][key]) >= 10 for g in strata):
            weights[metric] = [
                round(
                    sum(
                        g["before"][key]
                        / denom
                        * (g[k][metric] if days == 30 else 100 * g[k][metric] / g[k][key])
                        for g in strata
                    ),
                    2,
                )
                for k in ["before", "after"]
            ]
    return dict(channels=groups, weighted=weights)


def clean_period(users, begin, end, version, outages):
    return [
        u
        for u in users
        if begin <= u["day"] < end
        and u["version"] == version
        and u["reason"] == "eligible"
        and u["day"] not in outages
    ]


def comparisons(users, launch, now, history):
    if not launch:
        return []
    first = (launch + MSK).date() + DAY
    outages = set()
    for i, s in enumerate(history):
        if s["enabled"]:
            continue
        day = (s["at"] + MSK).date()
        last = ((history[i + 1]["at"] if i + 1 < len(history) else now) + MSK).date()
        while day <= last:
            outages.add(day)
            day += DAY
    out = []
    for length in (7, 14, 28):
        a, b = first - DAY - length * DAY, first - DAY
        c, d = first, first + length * DAY
        valid = a >= SINCE and not any(c <= day < d for day in outages)
        x = clean_period(users, a, b, "immediate", outages)
        y = clean_period(users, c, d, VERSION, outages)
        out.append(
            dict(
                days=length,
                valid=valid,
                start=str(a),
                end=str(b),
                after=str(c),
                until=str(d),
                ready14=valid and now >= midnight(d) + 14 * DAY,
                ready30=valid and now >= midnight(d) + 30 * DAY,
                before=kpis(x, now, True),
                after_metrics=kpis(y, now, True),
                **compare(x, y, now),
            )
        )
    return out


def control(users):
    personal = [
        u
        for u in users
        if date(2026, 11, 22) <= (u["created_at"] + MSK).date() < date(2026, 12, 8) and not u["school"]
    ]

    def buyers(which):
        return sum(
            any(
                p["status"] == "succeeded" and within(p["created_at"], u["created_at"], 14) and which(p)
                for p in u["payments"]
            )
            for u in personal
        )

    return dict(
        registrations=len(personal),
        rub=buyers(trial),
        month=buyers(lambda p: p["plan"] == "monthly"),
        answers=sum(bool(u["answered_at"]) for u in personal),
        price=sum(u["reason_code"] == "price" for u in personal),
        uncertain=sum(u["reason_code"] == "uncertain" for u in personal),
    )


async def report(
    start=None, end=None, compare_start=None, compare_end=None, platform="", channel="", version=""
):
    if (
        platform
        and platform not in DEVICES
        or channel
        and channel not in SOURCES
        or version
        and version not in VERSIONS
    ):
        raise HTTPException(422, "filter")
    async with db_engine().connect() as conn:
        await conn.exec_driver_sql("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY")
        now = await conn.scalar(text("SELECT UTC_TIMESTAMP(6)"))
        switch = (await conn.execute(text("SELECT launched_at,enabled FROM fp_control WHERE id=1"))).one()
        launch = switch.launched_at
        history = (
            (await conn.execute(text("SELECT at,enabled FROM fp_switches ORDER BY id"))).mappings().all()
        )
        today = (now + MSK).date()
        anchor = (launch + MSK).date() if launch else today
        start = start or (anchor if launch and today - anchor < 28 * DAY else today - 27 * DAY)
        end = end or today + DAY
        compare_end = compare_end or anchor
        compare_start = compare_start or max(SINCE, compare_end - 14 * DAY)
        if not all(
            date(2020, 1, 1) <= a < b <= date(2100, 1, 1) and (b - a).days <= 120
            for a, b in ((start, end), (compare_start, compare_end))
        ):
            raise HTTPException(422, "period")
        # Bound the size of each read, including disjoint user-selected periods.
        windows = []
        for a, b in sorted(
            [
                (start, end),
                (compare_start, compare_end),
                (SINCE, date(2026, 12, 8)),
                (anchor - 28 * DAY, anchor + 29 * DAY),
            ]
        ):
            if windows and a <= windows[-1][1]:
                windows[-1] = (windows[-1][0], max(b, windows[-1][1]))
            else:
                windows.append((a, b))
        data = []
        for a, b in windows:
            data.extend(await read(conn, a, b, now))
        await conn.rollback()
    selected = [
        u
        for u in data
        if (not platform or platform == u["platform"]) and (not channel or channel == u["channel"])
    ]

    def period(a, b):
        return aggregate(
            [u for u in selected if a <= u["day"] < b and (not version or version == u["version"])],
            a,
            b,
            now,
        )

    first = anchor + DAY
    return dict(
        updated=now.isoformat() + "Z",
        launch=launch.isoformat() + "Z" if launch else None,
        enabled=bool(switch.enabled),
        control=control(data),
        checkpoints=[str(first + DAY * i) for i in (1, 7, 21, 37)] if launch else [],
        filters=dict(platform=platform, channel=channel, version=version),
        options={
            k: {v: LABELS[v] for v in opts}
            for k, opts in [("platform", DEVICES), ("channel", SOURCES), ("version", VERSIONS)]
        },
        current=period(start, end),
        previous=period(compare_start, compare_end),
        weeks=comparisons(selected, launch, now, history),
    )


def export(data):
    stream = io.StringIO()
    writer = csv.writer(stream, delimiter=";")
    writer.writerow(
        [
            "Срез UTC",
            "Запуск UTC",
            "Платформа",
            "Источник",
            "Версия",
            "Период",
            "С",
            "До, исключая",
            "Раздел",
            "Метрика",
            "Код",
            "Значение",
            "Ед.",
            "База",
            "Ожидают",
            "Зрелость %",
            "Доля %",
            "От предыдущего %",
            "Низ 95%",
            "Верх 95%",
        ]
    )
    prefix = [data["updated"], data["launch"], *data["filters"].values()]
    for name in ("current", "previous"):
        period = data[name]
        for r in period["rows"]:
            writer.writerow(
                [
                    *prefix,
                    name,
                    period["start"],
                    period["end"],
                    r["group"],
                    r["label"],
                    r["key"],
                    r["value"] if r["measured"] else "не измерялось",
                    r["unit"],
                    r["base"],
                    r["waiting"],
                    r["coverage"],
                    r["rate"],
                    r["previous"],
                    *(r["ci"] or [None, None]),
                ]
            )
    for week in data["weeks"]:
        for group in week["channels"]:
            for side, a, b in [("before", "start", "end"), ("after", "after", "until")]:
                for k, v in group[side].items():
                    writer.writerow(
                        [*prefix, side, week[a], week[b], "По каналам", LABELS[group["channel"]], k, v]
                    )
    return "\ufeff" + stream.getvalue()


@router.get("/practice")
async def endpoint(
    start: Optional[date] = None,
    end: Optional[date] = None,
    compare_start: Optional[date] = None,
    compare_end: Optional[date] = None,
    platform: str = "",
    channel: str = "",
    version: str = "",
    download: bool = False,
):
    data = await report(start, end, compare_start, compare_end, platform, channel, version)
    if download:
        return Response(
            export(data),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=first-practice.csv"},
        )
    return data


async def cli():
    parser = argparse.ArgumentParser()
    for name in ("start", "end", "compare-start", "compare-end"):
        parser.add_argument("--" + name, type=date.fromisoformat)
    for name in ("platform", "channel", "version"):
        parser.add_argument("--" + name, default="")
    parser.add_argument("--csv", action="store_true")
    args = vars(parser.parse_args())
    download = args.pop("csv")
    init_db()
    try:
        data = await report(**args)
        print(export(data) if download else json.dumps(data, ensure_ascii=False), end="")
    finally:
        await db_engine().dispose()


if __name__ == "__main__":
    asyncio.run(cli())
