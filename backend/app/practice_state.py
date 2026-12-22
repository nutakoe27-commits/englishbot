"""First practice — identity, entitlements and durable per-account boundaries."""

import argparse
import asyncio
import json
import logging
import re
from contextvars import ContextVar

from fastapi import HTTPException
from sqlalchemy import select, text

from .auth import resolve_user, auth_key
from .config import settings
from .db import Repo, db_session, init_db
from .db.models import User
from .training_availability import key

VERSION = "first_practice_v1"
PLATFORMS = ("android", "telegram", "web", "pwa", "unknown")
CHANNELS = ("direct_ads", "campaign", "referral", "yandex", "unknown")
ENTRIES = (
    "app",
    "lesson",
    "speaking",
    "grammar",
    "srs",
    "listening",
    "learning",
    "level",
    "battle",
    "school",
    "promo",
    "checkout",
    "payment",
    "unknown",
)
attributes = ContextVar("first_touch", default=None)


def first_touch(headers):
    fields = ("platform", "channel", "entry")
    return tuple(
        v if v in allowed else "unknown"
        for v, allowed in zip(
            (headers.get("x-et-" + field) for field in fields), (PLATFORMS, CHANNELS, ENTRIES)
        )
    )


async def sql(s, query, **params):
    return await s.execute(text(query), params)


async def one(s, query, **params):
    row = (await sql(s, query, **params)).mappings().first()
    return dict(row) if row else None


def mysql(s):
    return s.get_bind().dialect.name == "mysql"


async def observe(s, uid):
    touch = attributes.get()
    if not touch or touch == ("unknown",) * 3 or not mysql(s):
        return
    platform, channel, entry = touch
    await sql(
        s,
        """UPDATE fp_members SET platform=IF(platform='unknown',:p,platform),
        channel=:c,entry_kind=:e,observed=UTC_TIMESTAMP(6)
        WHERE user_id=:u AND observed IS NULL""",
        p=platform,
        c=channel,
        e=entry,
        u=uid,
    )


async def locked(s, authorization, init_data=""):
    if authorization and authorization.lower().startswith("bearer "):
        # First read must lock the parent BEFORE any consistent snapshot.
        return await lock_id(s, auth_key(authorization=authorization))
    account = await resolve_user(Repo(s), authorization=authorization, init_data=init_data)
    return await lock_id(s, account.id)


async def lock_id(s, uid):
    user = await s.scalar(
        select(User).where(User.id == uid).with_for_update().execution_options(populate_existing=True)
    )
    if user is None:
        raise HTTPException(401, "account_changed")
    return user


async def event(s, uid, kind, dedup, d=None, **extra):
    """Only server-defined column names and enumerated values. No free text."""
    data = dict(user_id=uid, kind=kind, dedup=kind + ":" + str(dedup))
    if d:
        data.update(step=d["n"], scene=d["scene"], difficulty=d["difficulty"])
    data.update(extra)
    await sql(
        s,
        "INSERT INTO fp_events(at,"
        + ",".join(data)
        + ") VALUES (UTC_TIMESTAMP(6),:"
        + ",:".join(data)
        + ") ON DUPLICATE KEY UPDATE id=id",
        **data,
    )


def decoded(value):
    return json.loads(value) if isinstance(value, str) else value


def level(cefr):
    return {"A2": "A2", "B1": "B1", "B2": "B1", "C1": "B1", "C2": "B1"}.get(cefr, "A1")


async def scope(s, user):
    """Lock the account first. Ordinary payment reads must not invert the
    webhook's locks. The final transaction starts fresh with lock_id()."""
    if not mysql(s):
        return None
    u = user.id
    row = await one(s, "SELECT * FROM fp_members WHERE user_id=:u FOR UPDATE", u=u)
    if not row or row["version"] != VERSION or row["reason"] != "eligible" or row["access_change"]:
        return None
    control = await one(s, "SELECT * FROM fp_control WHERE id=1 FOR SHARE")
    if not control["enabled"] or row["registered"] < control["launched_at"]:
        return None
    from .recurring import is_preview_user

    change = None
    if user.is_blocked:
        change = "blocked"
    elif user.subscription_until is not None:
        change = "access"
    elif (
        user.tg_id in settings.admin_ids_list
        or is_preview_user(u)
        or await one(
            s,
            "SELECT 1 FROM fp_exclusions WHERE (kind='account' AND subject=:u) OR "
            "(kind='telegram' AND subject=:tg) LIMIT 1 FOR SHARE",
            u=u,
            tg=user.tg_id,
        )
    ):
        change = "service"
    elif await one(s, "SELECT 1 FROM org_members WHERE user_id=:u LIMIT 1 FOR SHARE", u=u):
        change = "school"
    elif await one(
        s, "SELECT 1 FROM payments WHERE user_id=:u AND status IN ('succeeded','refunded') LIMIT 1", u=u
    ):
        change = "payment"
    elif await one(s, "SELECT 1 FROM recurring_subscriptions WHERE user_id=:u LIMIT 1", u=u):
        change = "subscription"
    if change:
        await sql(
            s,
            "UPDATE fp_members SET access_change=:c,changed_at=UTC_TIMESTAMP(6) WHERE user_id=:u",
            c=change,
            u=u,
        )
        return None
    pending = await one(
        s,
        """SELECT id,plan,checkout_data FROM payments WHERE user_id=:u
        AND status='pending' AND plan NOT IN ('org','gift','referral','admin_grant')
        AND recurring_subscription_id IS NULL ORDER BY id DESC LIMIT 1""",
        u=u,
    )
    if pending:
        data = decoded(pending.pop("checkout_data")) or {}
        pending.update(url=data.get("confirmation_url"), renew=data.get("renew_amount_rub"))
    setting = await one(
        s, "SELECT value FROM settings_kv WHERE settings_kv.key=:k FOR SHARE", k=key("speaking")
    )
    d = await one(s, "SELECT * FROM fp_dialogs WHERE user_id=:u FOR UPDATE", u=u)
    if not d:
        d = dict(
            user_id=u,
            n=0,
            revision=0,
            difficulty=level(user.cefr_level),
            scene=None,
            destination=None,
            started=None,
            completed=None,
            paused=None,
            lease=None,
            lease_until=None,
            result_offer=None,
        )
    d["destination"] = decoded(d["destination"])
    d.update(pending=pending, unavailable=bool(setting and setting["value"] == "1"))
    return d


def summary(d):
    if d is None:
        return None
    return {
        **{
            k: d[k]
            for k in ("n", "revision", "scene", "difficulty", "destination", "pending", "unavailable")
        },
        "paused": bool(d["paused"]),
        "started": bool(d["started"]),
        "completed": bool(d["completed"]),
    }


async def purge(s):
    await sql(
        s, "UPDATE fp_turns SET content=NULL,expires=NULL WHERE expires<=UTC_TIMESTAMP(6) LIMIT 2000"
    )


async def expire_loop():
    while True:
        try:
            async with db_session() as s:
                if mysql(s):
                    await purge(s)
        except Exception:
            logging.getLogger(__name__).error("first practice expiry unavailable")
        await asyncio.sleep(300)


async def switch(s, enable, revision):
    if not re.fullmatch("[0-9a-f]{40}", revision):
        raise ValueError("Expected published commit")
    before = await one(s, "SELECT * FROM fp_control WHERE id=1 FOR UPDATE")
    if enable:
        triggers = (
            await sql(
                s, "SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()"
            )
        ).scalars()
        if not {
            "fp_signup",
            "fp_access",
            "fp_school",
            "fp_paid_insert",
            "fp_paid_update",
            "fp_unsubscribe",
        }.issubset(triggers):
            raise RuntimeError("Incomplete migration")
        ids = (settings.RECURRING_PREVIEW_USER_IDS or "").replace(";", ",").split(",")
        for kind, subjects in [
            ("telegram", settings.admin_ids_list),
            ("account", [int(v) for v in ids if v.strip().isdigit()]),
        ]:
            for value in subjects:
                await sql(s, "INSERT IGNORE INTO fp_exclusions VALUES(:k,:v)", k=kind, v=value)
    if bool(before["enabled"]) != enable:
        await sql(
            s,
            """UPDATE fp_control SET enabled=:e,changed_at=UTC_TIMESTAMP(6),
           launched_at=IF(:e,COALESCE(launched_at,UTC_TIMESTAMP(6)),launched_at) WHERE id=1""",
            e=enable,
        )
        await sql(
            s,
            "INSERT INTO fp_switches(at,enabled,revision) SELECT changed_at,enabled,:r FROM fp_control WHERE id=1",
            r=revision,
        )
    return await one(s, "SELECT *,launched_at+INTERVAL 3 HOUR AS launch_msk FROM fp_control WHERE id=1")


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["enable", "disable", "status"])
    parser.add_argument("--revision")
    args = parser.parse_args()
    init_db()
    async with db_session() as s:
        if args.action == "status":
            print(await one(s, "SELECT * FROM fp_control WHERE id=1"))
        else:
            print(await switch(s, args.action == "enable", args.revision or ""))


if __name__ == "__main__":
    asyncio.run(main())
