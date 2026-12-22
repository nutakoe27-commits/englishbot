"""Link actual provider checkouts to owned impressions without changing billing terms."""

from decimal import Decimal

from fastapi import HTTPException

from .practice_state import lock_id, mysql, one, scope, sql


async def before(s, user, plan):
    if not mysql(s):
        return
    user = await lock_id(s, user.id)
    d = await scope(s, user)
    if (
        d
        and d["pending"]
        and (
            plan not in ("trial7", "survey_year")
            or d["pending"]["plan"] != ("yearly" if plan == "survey_year" else plan)
        )
    ):
        raise HTTPException(409, "payment_pending")


async def reserve(s, payment, body):
    if not mysql(s):
        return
    await s.flush()
    place = "profile" if getattr(body, "placement", None) == "profile" else "direct"
    source = None
    if body.offer_impression_id:
        source = await one(
            s,
            """SELECT place,impression FROM fp_events
            WHERE user_id=:u AND dedup=:k AND kind='offer_claimed' FOR SHARE""",
            u=payment.user_id,
            k="offer_claimed:" + body.offer_impression_id,
        )
    await sql(
        s,
        """INSERT INTO fp_checkout(payment_id,place,impression) VALUES(:p,:t,:i)
        ON DUPLICATE KEY UPDATE payment_id=payment_id""",
        p=payment.id,
        t=source["place"] if source else place,
        i=source["impression"] if source else None,
    )


async def outcome(s, pid, code=None):
    if not mysql(s):
        return
    if code:
        await sql(
            s,
            "UPDATE fp_checkout SET failed=COALESCE(failed,UTC_TIMESTAMP(6)),code=:c WHERE payment_id=:p",
            p=pid,
            c=code,
        )
    else:
        await sql(
            s,
            "UPDATE fp_checkout SET created=COALESCE(created,UTC_TIMESTAMP(6)) WHERE payment_id=:p",
            p=pid,
        )


async def refund(s, payment, confirmed):
    if not mysql(s) or confirmed.get("id") != payment.provider_payment_id:
        return
    money = confirmed.get("refunded_amount") or {}
    if money.get("currency") != "RUB":
        return
    try:
        value = Decimal(money["value"])
        if not value.is_finite() or not 0 < value <= payment.amount_rub:
            return
    except (KeyError, ValueError, ArithmeticError, TypeError):
        return
    # Cumulative, provider-confirmed amount. Out-of-order notifications cannot reduce it.
    await sql(
        s,
        """INSERT INTO fp_money(payment_id,state,at,amount)
        VALUES(:p,'refund_confirmed',UTC_TIMESTAMP(6),:v) ON DUPLICATE KEY UPDATE
        at=IF(amount<:v,UTC_TIMESTAMP(6),at),amount=GREATEST(:v,amount)""",
        p=payment.id,
        v=value,
    )
