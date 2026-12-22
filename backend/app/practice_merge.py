"""Merge only inside Repo's account transaction, after checking identity conflicts."""

from fastapi import HTTPException

from .practice_state import one, sql


async def merge(s, p, q):
    pair = dict(p=p, q=q)
    rows = (
        (
            await sql(
                s, "SELECT id,tg_id,email FROM users WHERE id IN (:p,:q) ORDER BY id FOR UPDATE", **pair
            )
        )
        .mappings()
        .all()
    )
    if len(rows) != 2:
        raise HTTPException(409, "account_changed")
    other = next(r for r in rows if r["id"] == q)
    # Avoid transferring two live mandates or silently changing school privileges.
    if await one(
        s,
        """SELECT 1 FROM recurring_subscriptions a JOIN recurring_subscriptions b
        ON a.user_id=:p AND b.user_id=:q FOR UPDATE""",
        **pair,
    ) or await one(
        s,
        """SELECT 1 FROM org_members a JOIN org_members b ON a.org_id=b.org_id
        WHERE a.user_id=:p AND b.user_id=:q FOR UPDATE""",
        **pair,
    ):
        raise HTTPException(409, "account_membership_conflict")
    await sql(s, "UPDATE users SET tg_id=NULL,email=NULL WHERE id=:q", q=q)
    for table in ("recurring_subscriptions", "org_members", "subscription_offer_impressions"):
        await sql(s, "UPDATE " + table + " SET user_id=:p WHERE user_id=:q", **pair)
    await sql(
        s,
        """UPDATE subscription_offer_state a JOIN subscription_offer_state b
        ON a.user_id=:p AND b.user_id=:q SET
        a.first_shown_at=LEAST(a.first_shown_at,b.first_shown_at),
        a.last_shown_at=GREATEST(a.last_shown_at,b.last_shown_at),
        a.reason_code=COALESCE(a.reason_code,b.reason_code),
        a.answer_impression_id=COALESCE(a.answer_impression_id,b.answer_impression_id),
        a.answered_at=COALESCE(a.answered_at,b.answered_at)""",
        **pair,
    )
    for table in ("subscription_offer_state", "mytracker_installs", "user_nudges", "fp_events"):
        await sql(s, "UPDATE IGNORE " + table + " SET user_id=:p WHERE user_id=:q", **pair)
    await sql(s, "DELETE FROM mytracker_installs WHERE user_id=:q", q=q)
    await sql(
        s,
        "UPDATE IGNORE fp_exclusions SET subject=:p WHERE subject=:q AND kind IN ('account','rustore')",
        **pair,
    )
    # Keep only the elder assignment. Never copy a new assignment to a pre-launch identity.
    await sql(
        s,
        """UPDATE fp_members a JOIN fp_members b ON a.user_id=:p AND b.user_id=:q
        SET a.access_change='merged_excluded',a.changed_at=UTC_TIMESTAMP(6)
        WHERE a.access_change IS NULL AND (b.reason<>'eligible' OR b.access_change IS NOT NULL)""",
        **pair,
    )
    a = await one(s, "SELECT * FROM fp_dialogs WHERE user_id=:p FOR UPDATE", p=p)
    b = await one(s, "SELECT * FROM fp_dialogs WHERE user_id=:q FOR UPDATE", q=q)
    if b and (not a or not a["started"]):
        if a:
            await sql(s, "DELETE FROM fp_dialogs WHERE user_id=:p", p=p)
        await sql(s, "UPDATE fp_dialogs SET user_id=:p WHERE user_id=:q", **pair)
    if a or b:
        # Keep all consumed facts, including surplus slots after combining two histories.
        turns = (
            (
                await sql(
                    s,
                    """SELECT id FROM fp_turns WHERE user_id IN (:p,:q)
            ORDER BY at,id FOR UPDATE""",
                    **pair,
                )
            )
            .scalars()
            .all()
        )
        await sql(s, "UPDATE fp_turns SET slot=NULL WHERE user_id IN (:p,:q)", **pair)
        await sql(
            s,
            """UPDATE fp_turns a JOIN fp_turns b ON a.request_key=b.request_key
            AND a.user_id=:q AND b.user_id=:p SET a.request_key=UUID()""",
            **pair,
        )
        await sql(s, "UPDATE fp_turns SET user_id=:p WHERE user_id=:q", **pair)
        for i, tid in enumerate(turns[:5], 1):
            await sql(s, "UPDATE fp_turns SET slot=:i WHERE id=:t", i=i, t=tid)
        await sql(
            s,
            """UPDATE fp_dialogs SET n=:n, revision=revision+1,lease=NULL,lease_until=NULL,
            completed=IF(:n=5,COALESCE(completed,:done,UTC_TIMESTAMP(6)),NULL),
            result_offer=COALESCE(result_offer,:offer) WHERE user_id=:p""",
            p=p,
            n=min(5, len(turns)),
            done=(b or {}).get("completed"),
            offer=(b or {}).get("result_offer"),
        )
    return dict(secondary_tg=other["tg_id"], secondary_email=other["email"])
