"""Subscription offer, fixed-choice feedback, and administrator campaign analytics."""
from __future__ import annotations

from datetime import datetime, time, timedelta
from typing import Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select, text

from . import practice_state as fp
from .admin import require_admin_token
from .auth import resolve_user
from .config import settings
from .db import Repo, db_session
from .db.models import Payment, SubscriptionOfferImpression as Impression, SubscriptionOfferState as OfferState, User
from .db.repo import utcnow

CAMPAIGN = "intro_week"
REASONS = {
    "price": "Для меня дорого",
    "time": "Не хватает времени заниматься",
    "uncertain": "Пока не понял(а), подходит ли мне сервис",
    "free_enough": "Мне хватает бесплатных возможностей",
    "missing_features": "Не хватает нужных функций или материалов",
    "technical": "Возникли технические проблемы",
    "payment": "Не получается оплатить",
    "other": "Другое",
}
Reason = Literal["price", "time", "uncertain", "free_enough", "missing_features", "technical", "payment", "other"]


def require_db():
    if not settings.DATABASE_URL:
        raise HTTPException(503, "db_not_configured")


router = APIRouter(prefix="/api/subscription-offers", dependencies=[Depends(require_db)], tags=["Subscription offers"])
admin_router = APIRouter(prefix="/api/admin/subscription-offers", dependencies=[Depends(require_admin_token)], tags=["admin"])


class OfferRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    init_data: Optional[str] = None


class ClaimRequest(OfferRequest):
    request_id: UUID
    trigger: Literal["entry", "access", "lesson_completed", "demo_completed", "demo_early"] = "entry"


class EventRequest(OfferRequest):
    impression_id: UUID
    action: Literal["declined", "closed", "checkout", "followup", "visible"]


class AnswerRequest(OfferRequest):
    impression_id: UUID
    reason: Reason


async def _locked_user(session, authorization, init_data):
    if not settings.DATABASE_URL:
        raise HTTPException(503, "db_not_configured")
    user = await resolve_user(Repo(session), authorization=authorization, init_data=init_data or "")
    # Lock an existing parent row even when this account has no offer state yet.
    # This serializes claims and answers across tabs, devices and API workers.
    return await session.scalar(select(User).where(User.id == user.id).with_for_update().execution_options(populate_existing=True))


async def _audience(session, user, trigger):
    from .payment_routes import intro_eligible
    if user.is_blocked or await Repo(session).has_full_access(user):
        return None
    if trigger in ("demo_completed","demo_early"):
        return "access_required"
    if trigger == "access":
        return "access_required"
    if trigger == "entry" and user.tutorial_done_at and await intro_eligible(Repo(session), user):
        return "access_required"
    return None


async def _offer(session, user, impression, state):
    from .payment_routes import intro_eligible, intro_renewal_amount, _plan_catalog
    from . import recurring
    eligible = await intro_eligible(Repo(session), user)
    plan = 'trial7' if eligible else 'monthly'
    info = _plan_catalog()[plan]
    renewal = _plan_catalog()['monthly']['amount_rub']
    if eligible:
        renewal = await intro_renewal_amount(Repo(session), user.id)
    return {"show": True, "impression_id": impression.id, "audience": impression.audience,
            "answered": bool(state and state.answered_at), "plan": plan,
            "amount_rub": info['amount_rub'], "days": info['days'],
            "renew_amount_rub": renewal, "renew_days": _plan_catalog()["monthly"]["days"],
            "available": recurring.enabled(),
            "reasons": [{"code": code, "label": label} for code, label in REASONS.items()]}


async def _state(session, user_id):
    # Under MySQL REPEATABLE READ, authentication may already have opened a
    # snapshot before waiting for the User lock. A locking read is needed here
    # to observe a preceding device's committed claim/answer, not that snapshot.
    return await session.scalar(select(OfferState).where(OfferState.user_id == user_id)
        .with_for_update().execution_options(populate_existing=True))


@router.post("/claim")
async def claim(body: ClaimRequest, authorization: Optional[str] = Header(None)):
    async with db_session() as session:
        user = await _locked_user(session, authorization, body.init_data)
        now = utcnow()
        state = await _state(session, user.id)
        practice = await fp.scope(session,user)
        demo = body.trigger in ("demo_early","demo_completed")
        if demo and (not practice or practice["pending"] or bool(practice["completed"]) != (body.trigger=="demo_completed")):
            return {"show":False}
        if practice and body.trigger in ("entry","lesson_completed"):
            return {"show":False}
        if state and state.answered_at and body.trigger != "access" and not demo:
            return {"show": False, "answered": True}
        audience = await _audience(session, user, body.trigger)
        if not audience:
            return {"show": False}
        if body.trigger=="demo_completed" and practice["result_offer"]:
            existing=await _owned_impression(session,user,practice["result_offer"])
            if existing.closed_at or existing.declined_at:
                return {"show":False,"closed":True}
            return await _offer(session,user,existing,state)
        previous = await session.scalar(select(Impression).where(Impression.id == str(body.request_id)).with_for_update())
        if previous:
            if previous.user_id != user.id:
                raise HTTPException(409, "request_conflict")
            # A transport retry may recover the same unconsumed response, but
            # cannot manufacture a second impression or revive a closed popup.
            if previous.shown_at >= now - timedelta(minutes=5) and not previous.closed_at and not previous.clicked_at:
                return await _offer(session, user, previous, state)
            return {"show": False}
        if body.trigger == "entry" and state and state.last_shown_at > now - timedelta(hours=24):
            return {"show": False}
        if state is None:
            state = OfferState(user_id=user.id, first_shown_at=now, last_shown_at=now)
            session.add(state)
        else:
            state.last_shown_at = now
        # Existing payments use second-resolution timestamps. Capture the latest
        # payment ID with a current read so subsecond rounding cannot attribute
        # an older checkout or discard a fast checkout after this impression.
        cursor = await session.scalar(select(Payment.id).where(Payment.user_id == user.id)
            .order_by(Payment.id.desc()).limit(1).with_for_update())
        impression = Impression(campaign=CAMPAIGN, id=str(body.request_id), user_id=user.id, audience=audience, shown_at=now, payment_cursor=cursor or 0)
        session.add(impression)
        await session.flush()
        if fp.mysql(session):
            await fp.event(session,user.id,"offer_claimed",impression.id,practice,
                           place=body.trigger,impression=impression.id)
            if body.trigger=="demo_completed":
                await fp.sql(session,"UPDATE fp_dialogs SET result_offer=:i WHERE user_id=:u",i=impression.id,u=user.id)
        return await _offer(session, user, impression, state)


async def _owned_impression(session, user, impression_id):
    impression = await session.scalar(select(Impression).where(Impression.id == str(impression_id)).with_for_update())
    if not impression or impression.user_id != user.id:
        raise HTTPException(404, "offer_not_found")
    return impression


@router.post("/event")
async def event(body: EventRequest, authorization: Optional[str] = Header(None)):
    async with db_session() as session:
        user = await _locked_user(session, authorization, body.init_data)
        impression = await _owned_impression(session, user, body.impression_id)
        state = await _state(session, user.id)
        if fp.mysql(session):
            origin=await fp.one(session,"SELECT place FROM fp_events WHERE user_id=:u AND dedup=:k FOR SHARE",
                                u=user.id,k="offer_claimed:"+impression.id)
            name={"visible":"offer_visible","checkout":"offer_click","followup":"offer_followup",
                  "declined":"offer_decline","closed":"offer_close"}[body.action]
            await fp.event(session,user.id,name,impression.id,impression=impression.id,
                           place=origin["place"] if origin else "legacy")
        if body.action=="visible":
            return {"ok":True}
        if body.action == "followup":
            if not state or state.answer_impression_id != impression.id or state.reason_code not in ("price", "uncertain"):
                raise HTTPException(409, "offer_unavailable")
            impression.followup_clicked_at = impression.followup_clicked_at or utcnow()
            impression.clicked_at = impression.clicked_at or utcnow()
        elif body.action == "checkout":
            impression.initial_clicked_at = impression.initial_clicked_at or utcnow()
            impression.clicked_at = impression.clicked_at or utcnow()
        elif not state or not state.answered_at:
            field = "declined_at" if body.action == "declined" else "closed_at"
            setattr(impression, field, getattr(impression, field) or utcnow())
        return {"ok": True}


@router.post("/answer")
async def answer(body: AnswerRequest, authorization: Optional[str] = Header(None)):
    async with db_session() as session:
        user = await _locked_user(session, authorization, body.init_data)
        impression = await _owned_impression(session, user, body.impression_id)
        state = await _state(session, user.id)
        if not state:
            raise HTTPException(409, "offer_state_missing")
        # Repeated taps/retries preserve the first saved answer.
        if not state.answered_at:
            state.reason_code = body.reason
            state.answered_at = utcnow()
            state.answer_impression_id = impression.id
            if fp.mysql(session):
                await fp.event(session,user.id,"survey_answer",1,impression=impression.id,code=body.reason)
        result = {"ok": True, "reason": state.reason_code}
        if state.answer_impression_id == impression.id and impression.campaign == CAMPAIGN:
            from .payment_routes import SURVEY_YEAR_RUB, intro_eligible
            if state.reason_code == "price":
                result["annual_rub"] = SURVEY_YEAR_RUB
            elif state.reason_code == "uncertain" and await intro_eligible(Repo(session), user):
                result["retry_intro"] = True
        return result


async def _trial_renewals(session, since):
    """Monthly charges in the period, including weeks purchased before the period."""
    from sqlalchemy import BigInteger, cast
    from sqlalchemy.orm import aliased
    from .db.models import RecurringSubscription, UserNudge

    trial = aliased(Payment)
    # One subscription row is reused across tariff changes. Older charges have
    # no snapshot, so use the last applied setup at the time of the attempt.
    historical_setup = select(cast(UserNudge.dedup_key, BigInteger)).where(
        UserNudge.user_id == Payment.user_id,
        UserNudge.kind == "recurring_setup_applied",
        UserNudge.created_at <= Payment.created_at,
        cast(UserNudge.dedup_key, BigInteger) < Payment.id,
    ).order_by(UserNudge.created_at.desc(), UserNudge.id.desc()).limit(1).correlate(Payment).scalar_subquery()
    setup_id = func.coalesce(
        Payment.checkout_data["setup_payment_id"].as_integer(),
        historical_setup,
        RecurringSubscription.setup_payment_id,
    )
    shown = select(Impression.id).where(
        Impression.user_id == trial.user_id, Impression.campaign == CAMPAIGN,
        Impression.payment_cursor < trial.id,
    ).exists()
    query = select(
        func.count(), func.count(func.distinct(Payment.user_id)), func.coalesce(func.sum(Payment.amount_rub), 0)
    ).select_from(Payment).join(RecurringSubscription,
        (RecurringSubscription.id == Payment.recurring_subscription_id) &
        (RecurringSubscription.user_id == Payment.user_id)
    ).join(trial, (trial.user_id == Payment.user_id) & (trial.id < Payment.id)).where(
        Payment.status == "succeeded", Payment.plan == "monthly",
        Payment.amount_rub > 0, Payment.created_at >= since,
        trial.id == setup_id, trial.plan == "trial7", trial.status == "succeeded",
        trial.amount_rub == 1, trial.checkout_data.is_not(None), shown,
    )
    return (await session.execute(query)).one()


@admin_router.get("")
async def analytics(days: int = Query(30, ge=1, le=365)):
    if not settings.DATABASE_URL:
        raise HTTPException(503, "db_not_configured")
    today = (utcnow() + timedelta(hours=3)).date()
    since = datetime.combine(today - timedelta(days=days-1), time.min) - timedelta(hours=3)
    async with db_session() as session:
        count, users, declines, closes, clicks, click_users, initial_clicks, followup_clicks = (await session.execute(select(
            func.count(), func.count(func.distinct(Impression.user_id)), func.count(Impression.declined_at),
            func.count(Impression.closed_at), func.count(Impression.clicked_at),
            func.count(func.distinct(func.if_(Impression.clicked_at.is_not(None), Impression.user_id, None))),
            func.count(Impression.initial_clicked_at),
            func.count(Impression.followup_clicked_at),
        ).where(Impression.campaign == CAMPAIGN, Impression.shown_at >= since))).one()
        answers = list((await session.execute(select(OfferState.reason_code, func.count())
            .join(Impression, Impression.id == OfferState.answer_impression_id)
            .where(Impression.campaign == CAMPAIGN, Impression.shown_at >= since).group_by(OfferState.reason_code))).all())
        total_answers = sum(number for _, number in answers)
        reason_counts = dict(answers)
        # Count only the initial week or survey year, excluding renewals.
        viewed = select(Impression.id).where(Impression.user_id == Payment.user_id,
            Impression.campaign == CAMPAIGN, Impression.payment_cursor < Payment.id).exists()
        payments = list((await session.execute(select(Payment.user_id, Payment.amount_rub, Payment.plan).where(
            Payment.status == "succeeded", Payment.created_at >= since, Payment.checkout_data.is_not(None),
            ((Payment.plan == "trial7") & (Payment.amount_rub == 1)) |
            ((Payment.plan == "yearly") & (Payment.checkout_data["offer"].as_string() == "survey_year")),
            Payment.plan.not_in(("gift", "admin_grant", "referral", "org")), viewed))).all())
        paid_users = {uid for uid, _, _ in payments}
        week_revenue = sum(amount for _, amount, plan in payments if plan == "trial7")
        year_revenue = sum(amount for _, amount, plan in payments if plan == "yearly")
        renewals, renewed_users, renewal_revenue = await _trial_renewals(session, since)
        recent = list((await session.execute(select(OfferState, User, Impression)
            .join(User, User.id == OfferState.user_id).join(Impression, Impression.id == OfferState.answer_impression_id)
            .where(Impression.campaign == CAMPAIGN, Impression.shown_at >= since).order_by(OfferState.answered_at.desc()).limit(100))).all())
        daily = {}
        for column, label in ((Impression.shown_at, "shown"), (Impression.clicked_at, "tariffs")):
            day = func.date(column + text("INTERVAL 3 HOUR"))
            rows = (await session.execute(select(day, func.count()).where(Impression.campaign == CAMPAIGN, Impression.shown_at >= since,
                column.is_not(None)).group_by(day))).all()
            for key, value in rows:
                daily.setdefault(str(key), {})[label] = value
        day = func.date(OfferState.answered_at + text("INTERVAL 3 HOUR"))
        rows = (await session.execute(select(day, func.count()).join(Impression, Impression.id == OfferState.answer_impression_id)
            .where(Impression.campaign == CAMPAIGN, Impression.shown_at >= since).group_by(day))).all()
        for key, value in rows:
            daily.setdefault(str(key), {})["answers"] = value
        return {"days": days, "timezone": "Europe/Moscow", "campaign": CAMPAIGN,
            "impressions": count, "users_shown": users, "declines": declines, "dismissals": closes,
            "tariff_clicks": clicks, "users_clicked": click_users, "answers": total_answers,
            "answer_rate": round(100 * total_answers / users, 1) if users else 0,
            "click_rate": round(100 * click_users / users, 1) if users else 0,
            "paid_users": len(paid_users), "revenue_rub": float(week_revenue + year_revenue + renewal_revenue),
            "week_revenue_rub": float(week_revenue), "year_revenue_rub": float(year_revenue),
            "renewal_count": renewals, "renewed_users": renewed_users,
            "renewal_revenue_rub": float(renewal_revenue),
            "reasons": [{"code": code, "label": label, "count": reason_counts.get(code, 0),
                         "percent": round(100 * reason_counts.get(code, 0) / total_answers, 1) if total_answers else 0}
                        for code, label in REASONS.items()],
            "daily": [{"date": str(today - timedelta(days=offset)), "shown": 0, "tariffs": 0, "answers": 0,
                       **daily.get(str(today - timedelta(days=offset)), {})} for offset in reversed(range(days))],
            "recent_answers": [{"user_id": user.id, "name": user.first_name or user.username or f"Пользователь #{user.id}",
                "reason": state.reason_code, "reason_label": REASONS.get(state.reason_code, "Другое"),
                "answered_at": state.answered_at.isoformat() + "Z", "clicked_tariffs": bool(impression.clicked_at),
                "paid": user.id in paid_users} for state, user, impression in recent]}
