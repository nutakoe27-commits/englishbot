"""
payment_routes.py — веб-оплата подписки через ЮKassa (PR-8).

Поток:
  1. Юзер на сайте кликает тариф → POST /api/payments/create →
     backend создаёт pending Payment, дёргает ЮKassa, отдаёт
     confirmation_url.
  2. Браузер редиректится на ЮKassa → юзер платит → ЮKassa редиректит
     обратно на return_url=<MINIAPP_URL>/?payment_id=<local>.
  3. Параллельно ЮKassa стучится на POST /api/payments/yookassa/webhook.
     Webhook делает СВОЙ GET в api.yookassa.ru/v3/payments/<id> (защита
     от подделок) и при status='succeeded' продлевает подписку через
     repo.credit_subscription_for_payment (идемпотентно).
  4. Фронт после возврата опрашивает GET /api/payments/status?payment_id=<local>
     до status='succeeded'.

Telegram-бот живёт параллельно (Telegram Payments + provider_token), здесь
не трогаем.
"""

from __future__ import annotations

from decimal import Decimal, ROUND_HALF_UP

import asyncio
import logging
from typing import Optional

from fastapi import APIRouter, Header, HTTPException, Request, status
from pydantic import BaseModel

from . import auth as auth_lib
from . import yookassa as yk
from .config import settings
from .db import db_session

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/payments", tags=["Payments"])


# ─── Каталог тарифов (синхронизирован с bot/app/main.py:_PLAN_CATALOG) ──
# Порядок ключей = порядок карточек на экране подписки.
# trial7 — первая ступень лестницы: дешёвый вход, дальше апсейл на год тем,
# кто реально занимался. «Рекомендуем» стоит на месяце: рекомендовать год
# незнакомому продукту — поднимать тревожность там, где её надо снимать.
def _plan_catalog() -> dict[str, dict]:
    return {
        "trial7":  {"days": 7,   "amount_rub": 1,
                    "title": "7 дней за 1 ₽", "badge": "Первое подключение",
                    "note": "Полный доступ на 7 дней. Один раз на аккаунт."},
        "monthly": {"days": 30,  "amount_rub": settings.SUBSCRIPTION_PRICE_MONTHLY_RUB,
                    "title": "Подписка на месяц", "badge": "Рекомендуем"},
        "yearly":  {"days": 365, "amount_rub": settings.SUBSCRIPTION_PRICE_YEARLY_RUB,
                    "title": "Подписка на год"},
        "twoyear": {"days": 730, "amount_rub": settings.SUBSCRIPTION_PRICE_TWOYEAR_RUB,
                    "title": "Подписка на 2 года"},
    }


# Тариф, который можно купить только один раз на аккаунт.
ONE_TIME_PLANS = ("trial7",)


SURVEY_YEAR_RUB = 2999


from . import practice_checkout as practice


class _CreatePaymentIn(BaseModel):
    placement: Optional[str] = None
    plan: str                          # trial7 | monthly | yearly | twoyear
    email: Optional[str] = None        # для 54-ФЗ чека, если у юзера ещё нет
    promo_code: Optional[str] = None   # промокод для скидки (опционально)
    offer_impression_id: Optional[str] = None
    recurring_consent: bool = False
    renew_amount_rub: Optional[int] = None


def _require_db() -> None:
    if not settings.DATABASE_URL:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "db_not_configured")


def _return_url(payment_id: int) -> str:
    base = (settings.MINIAPP_URL or "").rstrip("/") or "/"
    return f"{base}/?payment_id={payment_id}"


def _org_return_url(payment_id: int) -> str:
    """Возврат после оплаты школы — на лендинг /schools, где показываются
    статус заказа и ссылки-приглашения (в приложении этого экрана нет)."""
    base = (settings.MINIAPP_URL or "").rstrip("/")
    return f"{base}/schools?payment_id={payment_id}&org=1"


@router.get("/plans")
async def list_plans(authorization: Optional[str] = Header(None)) -> dict:
    """Список тарифов для страницы подписки.

    Auth необязателен: с ним прячем разовые тарифы (trial7), которые юзер
    уже покупал, — чтобы не показывать кнопку, которая всё равно откажет.
    """
    used_one_time: set[str] = set()
    viewer_id: Optional[int] = None
    intro_renewal = int(settings.SUBSCRIPTION_PRICE_MONTHLY_RUB)
    if authorization and settings.DATABASE_URL:
        from .db import Repo
        try:
            async with db_session() as session:
                repo = Repo(session)
                user = await auth_lib.resolve_user(repo, authorization=authorization)
                viewer_id = int(user.id)
                for plan_key in ONE_TIME_PLANS:
                    if not await intro_eligible(repo, user):
                        used_one_time.add(plan_key)
                if 'trial7' not in used_one_time:
                    intro_renewal = await intro_renewal_amount(repo, user.id)
        except Exception:
            # Неавторизованный/битый токен — просто показываем полный список.
            used_one_time = set()
    from . import recurring
    rec_on = recurring.enabled() or recurring.is_preview_user(viewer_id)
    catalog = _plan_catalog()
    monthly = int(catalog["monthly"]["amount_rub"])
    out = []
    for k, v in catalog.items():
        if k in used_one_time or (k == "trial7" and not recurring.enabled()):
            continue
        item = {
            "key": k, "days": v["days"], "amount_rub": v["amount_rub"],
            "title": v["title"], "badge": v.get("badge"), "note": v.get("note"),
            # Тариф продлевается автоматически (условия показываем на карточке).
            "recurring": bool(rec_on and k in recurring.RECURRING_PLANS),
        }
        if item["recurring"]:
            terms = recurring.renewal_terms(k)
            if terms:
                item["renew_plan"], item["renew_amount_rub"], item["renew_days"] = terms
                if k == "trial7":
                    item["renew_amount_rub"] = intro_renewal
        # Выгода длинных тарифов относительно помесячной оплаты.
        months = round(int(v["days"]) / 30.4)
        if months >= 12 and monthly > 0:
            full = monthly * months
            item["per_month_rub"] = round(int(v["amount_rub"]) / months)
            item["saving_rub"] = full - int(v["amount_rub"])
            item["saving_pct"] = round(100 * (full - int(v["amount_rub"])) / full)
            item["months"] = months
        out.append(item)
    return {"plans": out}


async def intro_renewal_amount(repo, user_id):
    """The catalogue and popup must show the terms of an existing checkout."""
    from sqlalchemy import select
    from .db.models import Payment
    data = await repo.s.scalar(select(Payment.checkout_data).where(
        Payment.user_id == user_id, Payment.plan == 'trial7', Payment.status == 'pending'
    ).order_by(Payment.id.desc()).limit(1).with_for_update())
    return int((data or {}).get('renew_amount_rub', settings.SUBSCRIPTION_PRICE_MONTHLY_RUB))


async def intro_eligible(repo, user):
    """A first personal purchase only, including refunded purchases as used."""
    from sqlalchemy import select
    from .db.models import Payment
    if user.is_blocked or await repo.has_active_subscription(user):
        return False
    used = await repo.s.scalar(select(Payment.id).where(
        Payment.user_id == user.id, Payment.status.in_(("succeeded", "refunded")),
        Payment.amount_rub > 0, Payment.plan.not_in(("gift", "admin_grant", "referral", "org"))
    ).limit(1).with_for_update())
    return used is None


async def create_offer_payment(body, authorization, *, annual: bool):
    """Reserve one checkout per account; retries reuse the exact provider payload."""
    from datetime import timedelta
    from sqlalchemy import select
    from . import recurring
    from .db import Repo
    from .db.models import User, Payment
    from .db.repo import utcnow
    if not recurring.enabled():
        raise HTTPException(503, 'recurring_unavailable')
    if not body.recurring_consent:
        raise HTTPException(400, 'recurring_consent_required')
    if body.promo_code:
        raise HTTPException(400, 'intro_promo_not_allowed')
    plan = 'yearly' if annual else 'trial7'
    price, days = (SURVEY_YEAR_RUB, 365) if annual else (1, 7)
    description = "English Tutor: 365 дней за 2 999 ₽" if annual else "English Tutor: 7 дней за 1 ₽"
    async with db_session() as session:
        repo = Repo(session)
        user = await auth_lib.resolve_user(repo, authorization=authorization)
        user = await session.get(User, user.id, with_for_update=True, populate_existing=True)
        await practice.before(session,user,"survey_year" if annual else plan)
        if annual:
            from .db.models import SubscriptionOfferState, SubscriptionOfferImpression
            from .subscription_offers import CAMPAIGN
            state = await session.get(SubscriptionOfferState, user.id, with_for_update=True)
            if (not state or not state.answered_at or state.reason_code != "price"
                    or not body.offer_impression_id or state.answer_impression_id != body.offer_impression_id
                    or user.is_blocked or await repo.has_full_access(user)):
                raise HTTPException(403, "offer_unavailable")
            impression = await session.get(SubscriptionOfferImpression, state.answer_impression_id)
            if not impression or impression.user_id != user.id or impression.campaign != CAMPAIGN:
                raise HTTPException(403, "offer_unavailable")
        elif not await intro_eligible(repo, user):
            raise HTTPException(400, 'plan_already_used')
        payment = await session.scalar(select(Payment).where(Payment.user_id == user.id,
            Payment.plan == plan, Payment.status.in_(("pending", "succeeded", "refunded")),
            Payment.checkout_data["offer"].as_string() == "survey_year" if annual else Payment.status == "pending"
        ).order_by(Payment.id.desc()).limit(1).with_for_update())
        if payment:
            if payment.status != "pending":
                raise HTTPException(409, "plan_already_used")
            data = payment.checkout_data or {}
            if not data.get('request'):
                raise HTTPException(409, 'payment_pending')
            if body.renew_amount_rub != data['renew_amount_rub']:
                raise HTTPException(409, 'renewal_price_changed')
            if data.get('confirmation_url'):
                return {'payment_id': payment.id, 'confirmation_url': data['confirmation_url']}
            # Provider idempotency keys expire after 24h. Never recreate an
            # uncertain charge with an expired key: reconcile it first.
            if payment.created_at < utcnow() - timedelta(hours=23):
                raise HTTPException(409, 'payment_pending')
        else:
            amount = SURVEY_YEAR_RUB if annual else int(_plan_catalog()['monthly']['amount_rub'])
            if amount <= 0 or body.renew_amount_rub != amount:
                raise HTTPException(409, 'renewal_price_changed')
            email = (body.email or '').strip() or user.email
            if settings.YOOKASSA_FISCALIZATION and not email:
                raise HTTPException(400, 'email_required')
            if email and ('@' not in email or len(email) > 255):
                raise HTTPException(400, 'email_invalid')
            if email and not user.email:
                user.email = email
            import secrets
            payment = await repo.create_pending_payment(user_id=user.id, plan=plan, amount_rub=price,
                days_granted=days, provider_payment_id='tmp_' + secrets.token_urlsafe(16), notes='survey_year' if annual else 'intro_week: explicit recurring consent')
            await session.flush()
            data = {'renew_amount_rub': amount, 'renew_days': 365 if annual else 30, 'consented_at': utcnow().isoformat(),
                'request': dict(amount_rub=price, description=description,
                    return_url=_return_url(payment.id),
                    metadata={'user_id': str(user.id), 'plan': plan, 'payment_id': str(payment.id),
                        'recurring_setup': '1'}, customer_email=email,
                    save_payment_method=True, require_recurring=True, idempotence_key=f'intro-{payment.id}')}
            if annual:
                data.update(offer="survey_year", impression_id=impression.id)
            payment.checkout_data = data
            await practice.reserve(session,payment,body)
        payment_id = int(payment.id)
        await session.commit()
    confirmed = await yk.create_payment(**data['request'])
    if (confirmed or {}).get('_creation_rejected'):
        async with db_session() as session:
            await Repo(session).mark_payment_status(payment_id, 'canceled')
            await practice.outcome(session,payment_id,"rejected")
        raise HTTPException(503, 'recurring_unavailable')
    url = ((confirmed or {}).get('confirmation') or {}).get('confirmation_url')
    if not confirmed or not confirmed.get('id') or not url:
        async with db_session() as session:
            await practice.outcome(session,payment_id,"unknown")
        # Unknown outcome stays pending; repeating the same request is safe.
        raise HTTPException(502, 'yookassa_create_failed')
    async with db_session() as session:
        row = await session.get(Payment, payment_id, with_for_update=True, populate_existing=True)
        row.provider_payment_id = str(confirmed['id'])
        row.checkout_data = {**data, 'confirmation_url': url}
        await practice.outcome(session,payment_id)
    return {'payment_id': payment_id, 'confirmation_url': url}


@router.get("/promo/check")
async def promo_check(
    code: str, authorization: Optional[str] = Header(None),
) -> dict:
    """Проверить промокод до оплаты — фронт показывает цену со скидкой.
    {valid, discount_percent, already_used}."""
    _require_db()
    from .db import Repo
    norm = (code or "").strip().upper()
    if not norm:
        return {"valid": False, "discount_percent": 0, "already_used": False}
    async with db_session() as session:
        repo = Repo(session)
        await auth_lib.resolve_user(repo, authorization=authorization)
        promo = await repo.get_promo(norm)
        if not promo or not promo.active:
            return {"valid": False, "discount_percent": 0, "already_used": False}
        return {
            "valid": True,
            "discount_percent": int(promo.discount_percent),
            "already_used": False,  # Compatibility with older clients.
        }


@router.post("/create")
async def create_payment(
    body: _CreatePaymentIn, authorization: Optional[str] = Header(None),
) -> dict:
    """Создать платёж в ЮKassa. Возвращает confirmation_url + локальный
    payment_id (для последующего опроса статуса)."""
    _require_db()
    if body.plan.strip().lower() in ("trial7", "survey_year"):
        return await create_offer_payment(body, authorization, annual=body.plan.strip().lower() == "survey_year")
    catalog = _plan_catalog()
    plan = (body.plan or "").strip().lower()
    if plan not in catalog:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "bad_plan")
    info = catalog[plan]

    if not settings.YOOKASSA_SHOP_ID or not settings.YOOKASSA_SECRET_KEY:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "yookassa_not_configured")

    # Итоговая сумма (со скидкой промокода) и метаданные промо — вычисляются
    # внутри db-блока, используются дальше при вызове ЮKassa.
    final_amount = int(info["amount_rub"])
    promo_pct = 0
    promo_code_norm: Optional[str] = None

    from .db import Repo
    async with db_session() as session:
        repo = Repo(session)
        user = await auth_lib.resolve_user(repo, authorization=authorization)

        await practice.before(session,user,plan)
        # Разовые тарифы (пробная неделя) — строго один раз на аккаунт,
        # иначе вместо подписки люди будут покупать триал по кругу.
        if plan in ONE_TIME_PLANS and await repo.has_used_plan(user.id, plan):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "plan_already_used")

        # Скидка относится только к этой ручной оплате.
        if body.promo_code:
            promo_code_norm = body.promo_code.strip().upper()
            promo = await repo.get_promo(promo_code_norm)
            if not promo or not promo.active:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "promo_invalid")
            promo_pct = int(promo.discount_percent)
            # Match the price shown by SubscribeScreen (Math.round), including
            # half-ruble results introduced by OLD50 and custom plan prices.
            discounted = Decimal(int(info["amount_rub"])) * Decimal(100 - promo_pct) / Decimal(100)
            final_amount = max(1, int(discounted.quantize(Decimal("1"), rounding=ROUND_HALF_UP)))

        # Email для чека: приоритет — переданный в body (свежий ввод от юзера),
        # потом users.email. Если фискализация включена и email нигде нет — 400.
        email = (body.email or "").strip() or user.email
        if settings.YOOKASSA_FISCALIZATION and not email:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "email_required")
        # Если юзер ввёл новый email, и у него email пустой — сохраним.
        if body.email and not user.email:
            from sqlalchemy import update as _upd
            from .db.models import User as _U
            from .db.repo import utcnow as _now
            await session.execute(
                _upd(_U).where(_U.id == user.id).values(
                    email=body.email.strip(), updated_at=_now(),
                )
            )

        # 1) Создаём pending payment локально, чтобы получить ID для metadata.
        #    provider_payment_id поставим заглушкой и обновим после ответа ЮKassa.
        import secrets as _secrets
        tmp_pid = "tmp_" + _secrets.token_urlsafe(16)
        payment = await repo.create_pending_payment(
            user_id=user.id,
            plan=plan,
            amount_rub=final_amount,
            days_granted=info["days"],
            provider_payment_id=tmp_pid,
            notes=f"web yookassa shop={settings.YOOKASSA_SHOP_ID}",
            promo_code=promo_code_norm,
            discount_percent=promo_pct or None,
        )
        await practice.reserve(session,payment,body)
        await session.commit()
        local_payment_id = int(payment.id)

    # 2) Зовём ЮKassa. user.id и плата — в metadata, обратный adres — return_url.
    from . import recurring
    # Все тарифы с автопродлением: месяц, год и 2 года — на свой срок, пробная
    # неделя — переходит в месяц. Условия — на карточке тарифа и в оферте.
    # Отключается только отменой подписки в профиле.
    want_recurring = bool(plan in recurring.RECURRING_PLANS and recurring.enabled())
    yk_resp = await yk.create_payment(
        amount_rub=final_amount,
        description=f"English Tutor: {info['title']}",
        return_url=_return_url(local_payment_id),
        metadata={
            "user_id": str(user.id),
            "plan": plan,
            "payment_id": str(local_payment_id),
            "recurring_setup": "1" if want_recurring else "0",
        },
        customer_email=email,
        save_payment_method=want_recurring,
    )
    if not yk_resp or "id" not in yk_resp:
        async with db_session() as session:
            repo = Repo(session)
            await repo.mark_payment_status(local_payment_id, "canceled")
            await practice.outcome(session,local_payment_id,"failed")
            await session.commit()
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "yookassa_create_failed")

    provider_pid = str(yk_resp["id"])
    confirmation_url = (yk_resp.get("confirmation") or {}).get("confirmation_url")
    if not confirmation_url:
        async with db_session() as session:
            await practice.outcome(session,local_payment_id,"no_confirmation")
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "no_confirmation_url")

    # 3) Подставляем настоящий provider_payment_id.
    async with db_session() as session:
        repo = Repo(session)
        from sqlalchemy import update as _upd
        from .db.models import Payment as _P
        from .db.repo import utcnow as _now
        await session.execute(
            _upd(_P).where(_P.id == local_payment_id).values(
                provider_payment_id=provider_pid, updated_at=_now(),checkout_data={"confirmation_url":confirmation_url},
            )
        )
        await practice.outcome(session,local_payment_id)
        await session.commit()

    return {
        "payment_id": local_payment_id,
        "provider_payment_id": provider_pid,
        "confirmation_url": confirmation_url,
        "amount_rub": final_amount,
        "days": info["days"],
        "promo_code": promo_code_norm,
        "discount_percent": promo_pct,
        # Удалось ли запросить сохранение карты (False — магазину автоплатежи
        # не подключены, оплата прошла как обычная).
        "recurring": bool(want_recurring and not yk_resp.get("_recurring_unavailable")),
    }


@router.get("/status")
async def payment_status(
    payment_id: int, authorization: Optional[str] = Header(None),
) -> dict:
    """Опрос локального статуса платежа. Webhook обновляет его независимо."""
    _require_db()
    from .db import Repo
    async with db_session() as session:
        repo = Repo(session)
        user = await auth_lib.resolve_user(repo, authorization=authorization)
        payment = await repo.find_payment_by_id(int(payment_id))
        if payment is None or payment.user_id != user.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "not_found")
        return {
            "payment_id": int(payment.id),
            "status": payment.status,
            "plan": payment.plan,
            "amount_rub": float(payment.amount_rub),
            "days_granted": int(payment.days_granted),
        }



def _notify_payment_success(*, tg_id: int, plan: str, days: int, until) -> None:
    """Онбординг после оплаты (миграция 0033).

    Первая неделя решает, останется человек или нет. Поэтому вместо
    «лимиты сняты» даём конкретный план: сколько, как часто и что делать
    после занятия. Fire-and-forget, ошибки только в лог.
    """
    import asyncio
    from .auth import send_bot_message

    until_str = ""
    if until is not None:
        try:
            until_str = until.strftime("%d.%m.%Y")
        except Exception:
            until_str = ""

    head = (
        "✅ <b>Оплата прошла. Полный доступ открыт"
        + (f" до {until_str}" if until_str else "")
        + ".</b>"
    )
    plan_lines = (
        "<b>План на неделю:</b>\n"
        "• 15–20 минут разговора в день, лучше в одно и то же время\n"
        "• 5 дней в неделю — это важнее, чем два раза по часу\n"
        "• после каждого разговора смотри разбор ошибок — рост именно там"
    )
    if plan == "trial7":
        tail = (
            "У тебя <b>7 дней</b> без ограничений. Этого хватит, чтобы понять, "
            "твоё это или нет — но только если заниматься, а не откладывать.\n\n"
            + plan_lines
            + "\n\nПозанимаешься 4 дня из 7 — в конце пришлю особые условия на год."
        )
    else:
        tail = plan_lines + (
            f"\n\nЧерез {min(max(days, 1), 7)} дней загляну, как идёт. "
            "Если пропадёшь — напомню. 🙂"
        )
    text = (
        f"{head}\n\n{tail}\n\n"
        "Поставь удобное время напоминания: /reminder"
    )
    try:
        asyncio.create_task(send_bot_message(int(tg_id), text))
    except RuntimeError:
        logger.warning("[payments] нет event loop для welcome-сообщения")


@router.post("/yookassa/webhook")
async def yookassa_webhook(request: Request) -> dict:
    """Нотификация от ЮKassa. Доверяем не телу запроса, а **проверке через
    GET /v3/payments/<id>** — защита от подделанных webhook'ов.

    ЮKassa шлёт event'ы: payment.succeeded, payment.canceled,
    payment.waiting_for_capture, refund.succeeded.

    Всегда отвечаем 200 — иначе ЮKassa будет ретраить, что усложнит
    отладку. Логика идемпотентна.
    """
    _require_db()
    try:
        body = await request.json()
    except Exception:
        logger.warning("[yookassa/webhook] bad json")
        return {"ok": True}

    event = body.get("event") or ""
    obj = body.get("object") or {}
    provider_pid = str(obj.get("payment_id" if event=="refund.succeeded" else "id") or "").strip()
    if event=="refund.succeeded":
        import re
        if not re.fullmatch("[a-zA-Z0-9_-]{1,64}",provider_pid):
            return {"ok":True}
    if not provider_pid:
        logger.warning("[yookassa/webhook] no object.id, event=%s", event)
        return {"ok": True}

    # Подтверждаем у ЮKassa напрямую.
    confirmed = await yk.fetch_payment(provider_pid)
    if confirmed is None:
        logger.warning("[yookassa/webhook] fetch_payment failed for %s", provider_pid)
        return {"ok": True}
    real_status = str(confirmed.get("status") or "").lower()

    from .db import Repo
    async with db_session() as session:
        repo = Repo(session)
        payment = await repo.find_payment_by_provider_id(provider_pid)
        if payment is not None:
            if not payment.recurring_subscription_id and payment.plan!="org":
                # Same parent-first order as a concurrent account check or checkout.
                await practice.lock_id(session,payment.user_id)
            payment = await repo.find_payment_by_id(payment.id, lock=True)
        if event=="refund.succeeded":
            if payment is not None:
                await practice.refund(session,payment,confirmed)
            return {"ok":True}
        if payment is None:
            # Вебхук мог обогнать запись provider_payment_id (у автосписаний
            # ответ ЮKassa и нотификация приходят почти одновременно) —
            # находим платёж по нашему id из metadata и дописываем связь.
            meta_pid = str((confirmed.get("metadata") or {}).get("payment_id") or "")
            if meta_pid.isdigit():
                candidate = await repo.find_payment_by_id(int(meta_pid))
                if candidate and not candidate.recurring_subscription_id and candidate.plan!="org":
                    await practice.lock_id(session,candidate.user_id)
                cand = await repo.find_payment_by_id(int(meta_pid), lock=True)
                if cand is not None and (cand.provider_payment_id == provider_pid or str(cand.provider_payment_id or "").startswith("tmp_")):
                    cand.provider_payment_id = provider_pid
                    await session.flush()
                    payment = cand
        if payment is None:
            logger.warning(
                "[yookassa/webhook] no local payment for provider_id=%s (event=%s)",
                provider_pid, event,
            )
            return {"ok": True}

        if real_status == "succeeded":
            if payment.plan == "org":
                # B2B: создаём школу и делаем плательщика её админом.
                # Личную подписку такой платёж не продлевает.
                org_id = await repo.fulfill_org_order(int(payment.id))
                await session.commit()
                logger.info(
                    "[yookassa/webhook] org fulfilled payment_id=%s org_id=%s amount=%s",
                    payment.id, org_id, payment.amount_rub,
                )
            else:
                await repo.credit_subscription_for_payment(int(payment.id))
                # Автопродление: завести после первой оплаты с согласием,
                # сдвинуть дату следующего списания (docs/recurring.md).
                from . import recurring
                rec_notes = await recurring.after_credit(repo, payment, confirmed)
                # Онбординг после оплаты: без него человек остаётся один на
                # один с «лимиты сняты» и отваливается на первой неделе.
                # nudge_once — чтобы ретрай вебхука не прислал второе.
                # Автосписания онбординг не получают: у них своё уведомление.
                should_welcome = (not payment.recurring_subscription_id) and await repo.nudge_once(
                    user_id=int(payment.user_id), kind="paid_welcome",
                    dedup_key=str(payment.id),
                )
                # Читаем скаляром, а не через ORM-объект: identity map мог бы
                # отдать subscription_until до только что сделанного UPDATE.
                from sqlalchemy import select as _sel
                from .db.models import User as _U
                _row = (await repo.s.execute(
                    _sel(_U.tg_id, _U.subscription_until).where(
                        _U.id == int(payment.user_id)
                    )
                )).one_or_none()
                buyer_tg_id, buyer_until = _row if _row else (None, None)
                await session.commit()
                logger.info(
                    "[yookassa/webhook] credited user_id=%s plan=%s days=%s amount=%s",
                    payment.user_id, payment.plan, payment.days_granted, payment.amount_rub,
                )
                # MyTracker events were queued by credit_subscription_for_payment
                # in this same transaction, independently of welcome messages.
                recurring.dispatch(rec_notes)
                if should_welcome and buyer_tg_id:
                    _notify_payment_success(
                        tg_id=int(buyer_tg_id),
                        plan=str(payment.plan),
                        days=int(payment.days_granted or 0),
                        until=buyer_until,
                    )
        elif real_status == "canceled":
            if payment.status != "succeeded":  # не отменяем то, что уже зачтено
                await repo.mark_payment_status(int(payment.id), "canceled")
                from . import recurring
                rec_notes = await recurring.after_cancel(repo, payment, confirmed)
                await session.commit()
                recurring.dispatch(rec_notes)
        else:
            # pending / waiting_for_capture — ничего не меняем.
            logger.info(
                "[yookassa/webhook] noop status=%s for payment_id=%s",
                real_status, payment.id,
            )

    return {"ok": True}


# ─── B2B: самостоятельное подключение школы (миграция 0030) ──────────────────

@router.get("/org/pricing")
async def org_pricing_limits() -> dict:
    """Параметры тарификации для калькулятора на лендинге. Без авторизации."""
    from . import org_pricing
    return org_pricing.limits()


class _OrgQuoteIn(BaseModel):
    seats: int
    months: int


@router.post("/org/quote")
async def org_quote(body: _OrgQuoteIn) -> dict:
    """Расчёт стоимости пакета. Публичный — используется калькулятором."""
    from . import org_pricing
    try:
        return org_pricing.quote(body.seats, body.months)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc))


class _OrgCheckoutIn(BaseModel):
    school_name: str
    seats: int
    months: int
    contact_person: Optional[str] = None
    email: Optional[str] = None        # для чека 54-ФЗ и связи со школой
    # Продление / докупка мест к существующей школе (кабинет школы).
    kind: str = "new"                  # new | renew | seats
    org_id: Optional[int] = None


@router.post("/org/checkout")
async def org_checkout(
    body: _OrgCheckoutIn, authorization: Optional[str] = Header(None),
) -> dict:
    """Оформление пакета мест: заказ + платёж ЮKassa.

    Сумма считается на сервере (org_pricing) — значение из браузера не
    принимается. После успешной оплаты вебхук создаёт школу и делает
    плательщика её администратором.
    """
    _require_db()
    from . import org_pricing
    from .db import Repo

    kind = (body.kind or "new").strip().lower()
    if kind not in ("new", "renew", "seats"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "bad_kind")

    if not settings.YOOKASSA_SHOP_ID or not settings.YOOKASSA_SECRET_KEY:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "yookassa_not_configured")

    school_name = (body.school_name or "").strip()
    target_org_id: Optional[int] = None
    seats_for_order = int(body.seats or 0)
    months_for_order = int(body.months or 0)

    async with db_session() as session:
        repo = Repo(session)
        user = await auth_lib.resolve_user(repo, authorization=authorization)

        if kind == "new":
            if not school_name or len(school_name) > 128:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "bad_school_name")
            try:
                calc = org_pricing.quote(body.seats, body.months)
            except ValueError as exc:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc))
            amount = int(calc["total_rub"])
            seats_for_order = int(calc["seats"])
            months_for_order = int(calc["months"])
            description = (
                f"English Tutor для школ: {seats_for_order} мест на "
                f"{months_for_order} мес."
            )
        else:
            # Продление и докупка — только для своей школы (teacher/admin).
            org, role = await _resolve_staff_org(repo, user, body.org_id)
            target_org_id = int(org.id)
            school_name = org.name
            if kind == "renew":
                try:
                    calc = org_pricing.quote(
                        body.seats or org.seats_total, body.months,
                    )
                except ValueError as exc:
                    raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc))
                amount = int(calc["total_rub"])
                seats_for_order = int(calc["seats"])
                months_for_order = int(calc["months"])
                description = (
                    f"English Tutor: продление школы «{org.name}» — "
                    f"{seats_for_order} мест на {months_for_order} мес."
                )
            else:  # seats
                remaining = _remaining_days(org)
                if remaining < 1:
                    raise HTTPException(status.HTTP_400_BAD_REQUEST, "expired")
                try:
                    calc = org_pricing.quote_addon(
                        body.seats, remaining, int(org.seats_total) + int(body.seats),
                    )
                except ValueError as exc:
                    raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc))
                amount = int(calc["total_rub"])
                seats_for_order = int(calc["seats_add"])
                months_for_order = 0
                description = (
                    f"English Tutor: +{seats_for_order} мест к школе «{org.name}» "
                    f"до конца срока"
                )

        email = (body.email or "").strip() or user.email
        if settings.YOOKASSA_FISCALIZATION and not email:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "email_required")
        if body.email and not user.email:
            from sqlalchemy import update as _upd
            from .db.models import User as _U
            from .db.repo import utcnow as _now
            await session.execute(
                _upd(_U).where(_U.id == user.id).values(
                    email=email, updated_at=_now(),
                )
            )

        import secrets as _secrets
        tmp_pid = "tmp_" + _secrets.token_urlsafe(16)
        payment = await repo.create_pending_payment(
            user_id=user.id,
            plan="org",
            amount_rub=amount,
            days_granted=int(calc.get("days") or 0),
            provider_payment_id=tmp_pid,
            notes=f"org {kind}: {school_name} · {description}"[:500],
        )
        await session.flush()
        local_payment_id = int(payment.id)
        await repo.create_org_order(
            payment_id=local_payment_id,
            user_id=int(user.id),
            school_name=school_name,
            contact_person=body.contact_person,
            contact_email=email,
            seats=seats_for_order,
            months=months_for_order,
            amount_rub=amount,
            kind=kind,
            target_org_id=target_org_id,
        )
        await session.commit()

    yk_resp = await yk.create_payment(
        amount_rub=amount,
        description=description,
        return_url=_org_return_url(local_payment_id),
        metadata={
            "user_id": str(user.id),
            "plan": "org",
            "payment_id": str(local_payment_id),
        },
        customer_email=email,
    )
    if not yk_resp or "id" not in yk_resp:
        async with db_session() as session:
            repo = Repo(session)
            await repo.mark_payment_status(local_payment_id, "canceled")
            await session.commit()
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "yookassa_create_failed")

    provider_pid = str(yk_resp["id"])
    confirmation_url = (yk_resp.get("confirmation") or {}).get("confirmation_url")
    if not confirmation_url:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "no_confirmation_url")

    async with db_session() as session:
        repo = Repo(session)
        from sqlalchemy import update as _upd
        from .db.models import Payment as _P
        from .db.repo import utcnow as _now
        await session.execute(
            _upd(_P).where(_P.id == local_payment_id).values(
                provider_payment_id=provider_pid, updated_at=_now(),
            )
        )
        await session.commit()

    return {
        "payment_id": local_payment_id,
        "confirmation_url": confirmation_url,
        "amount_rub": amount,
        "seats": seats_for_order,
        "months": months_for_order,
        "kind": kind,
    }


def _remaining_days(org) -> int:
    """Сколько полных дней доступа осталось у школы."""
    from .db.repo import utcnow
    if not org.valid_until:
        return 0
    delta = org.valid_until - utcnow()
    return max(0, delta.days)


async def _resolve_staff_org(repo, user, org_id: Optional[int]):
    """Школа, которой юзер управляет (teacher/admin). 403 иначе.
    Продлевать и докупать места может только сотрудник своей школы."""
    mem = await repo.user_org_membership(user.id)
    if mem is None or mem[1] not in ("teacher", "admin"):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "not_org_staff")
    org, role = mem
    if org_id is not None and int(org_id) != int(org.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "foreign_org")
    return org, role


class _OrgAddonQuoteIn(BaseModel):
    seats: int
    org_id: Optional[int] = None


@router.post("/org/addon-quote")
async def org_addon_quote(
    body: _OrgAddonQuoteIn, authorization: Optional[str] = Header(None),
) -> dict:
    """Расчёт докупки мест до конца оплаченного срока (для кабинета школы)."""
    _require_db()
    from . import org_pricing
    from .db import Repo
    async with db_session() as session:
        repo = Repo(session)
        user = await auth_lib.resolve_user(repo, authorization=authorization)
        org, _role = await _resolve_staff_org(repo, user, body.org_id)
        remaining = _remaining_days(org)
        try:
            calc = org_pricing.quote_addon(
                body.seats, max(1, remaining),
                int(org.seats_total) + int(body.seats),
            )
        except ValueError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc))
    calc["expired"] = remaining < 1
    return calc


class _OrgInvoiceIn(BaseModel):
    school_name: str
    contact_email: str
    seats: int
    months: int
    inn: Optional[str] = None
    contact_person: Optional[str] = None
    phone: Optional[str] = None
    comment: Optional[str] = None


@router.post("/org/invoice-request")
async def org_invoice_request(
    body: _OrgInvoiceIn, authorization: Optional[str] = Header(None),
) -> dict:
    """Заявка на счёт и договор для юрлица. Оплата картой подходит не всем
    школам — заявка сохраняется и сразу падает владельцу в Telegram.
    Авторизация не требуется: школа может ещё не иметь аккаунта."""
    _require_db()
    from . import org_pricing
    from .auth import send_bot_message
    from .db import Repo

    school_name = (body.school_name or "").strip()
    email = (body.contact_email or "").strip()
    if not school_name or len(school_name) > 128:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "bad_school_name")
    if "@" not in email or len(email) > 255:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "bad_email")
    try:
        calc = org_pricing.quote(body.seats, body.months)
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc))

    user_id: Optional[int] = None
    async with db_session() as session:
        repo = Repo(session)
        if authorization:
            try:
                user = await auth_lib.resolve_user(repo, authorization=authorization)
                user_id = int(user.id)
            except Exception:
                user_id = None
        req = await repo.create_invoice_request(
            school_name=school_name, inn=body.inn,
            contact_person=body.contact_person, contact_email=email,
            phone=body.phone, seats=int(calc["seats"]),
            months=int(calc["months"]), amount_rub=int(calc["total_rub"]),
            comment=body.comment, user_id=user_id,
        )
        await session.commit()
        req_id = int(req.id)

    text = (
        "🧾 <b>Заявка на счёт от школы</b>\n\n"
        f"Школа: <b>{school_name}</b>\n"
        f"Пакет: {calc['seats']} мест × {calc['months']} мес — "
        f"{calc['total_rub']} ₽\n"
        f"Контакт: {body.contact_person or '—'} · {email}"
        + (f" · {body.phone}" if body.phone else "") + "\n"
        + (f"ИНН: {body.inn}\n" if body.inn else "")
        + (f"Комментарий: {body.comment}\n" if body.comment else "")
        + f"\nЗаявка #{req_id}"
    )
    for admin_id in settings.admin_ids_list:
        asyncio.create_task(send_bot_message(admin_id, text))

    return {"ok": True, "request_id": req_id, "amount_rub": int(calc["total_rub"])}


@router.get("/org/order-status")
async def org_order_status(
    payment_id: int, authorization: Optional[str] = Header(None),
) -> dict:
    """Статус заказа школы + ссылки-приглашения после успешной оплаты."""
    _require_db()
    from .admin import _org_invite_link, _org_invite_link_web
    from .db import Repo
    async with db_session() as session:
        repo = Repo(session)
        user = await auth_lib.resolve_user(repo, authorization=authorization)
        payment = await repo.find_payment_by_id(int(payment_id))
        if payment is None or payment.user_id != user.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "not_found")
        order = await repo.get_org_order_by_payment(int(payment_id))
        if order is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "not_found")
        org = await repo.get_org(int(order.org_id)) if order.org_id else None

    out = {
        "payment_status": payment.status,
        "order_status": order.status,
        "school_name": order.school_name,
        "seats": int(order.seats),
        "months": int(order.months),
        "amount_rub": int(order.amount_rub),
    }
    if org is not None:
        out.update({
            "org_id": int(org.id),
            "invite_code": org.invite_code,
            "invite_link": _org_invite_link(org.invite_code),
            "invite_link_web": _org_invite_link_web(org.invite_code),
            "valid_until": org.valid_until.isoformat() if org.valid_until else None,
        })
    return out
