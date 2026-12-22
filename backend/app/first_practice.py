"""First practice v1. No subscription, usage balance, XP or regular session writes."""

import asyncio
import base64
import json
import time
from typing import Literal, Optional
from uuid import UUID, uuid4

from fastapi import APIRouter, Header, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from . import practice_coach as coach
from .db import db_session
from .db.repo import utcnow
from .practice_state import decoded, event, level, locked, lock_id, one, scope, sql, summary
from .practice_scenes import SCENES, prompt

router = APIRouter(prefix="/api/first-practice", tags=["First practice"])
workers = asyncio.Semaphore(6)
Scene = Literal[
    "coffee",
    "start",
    "meet",
    "work",
    "hotel",
    "interview",
    "travel",
    "restaurant",
    "airport",
    "doctor",
    "shop",
]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Destination(Model):
    mode: Literal["grammar", "srs", "learning", "listening", "speaking"]
    topic: Optional[
        Literal[
            "hotel",
            "interview",
            "travel",
            "restaurant",
            "airport",
            "doctor",
            "shop",
            "dialogues",
            "introductions",
            "podcasts",
            "level",
            "speaking",
        ]
    ] = None
    level: Optional[Literal["A1", "A2", "B1", "B2", "C1"]] = None
    step: int = Field(default=0, ge=0, le=10)
    reverse: bool = False


class State(Model):
    action: Literal["state", "prepare", "start", "leave", "skip", "resume", "difficulty"] = "state"
    revision: int = Field(default=0, ge=0)
    scene: Optional[Scene] = None
    destination: Optional[Destination] = None
    difficulty: Optional[Literal["A1", "A2", "B1"]] = None


class Answer(Model):
    revision: int = Field(ge=0)
    request_id: UUID
    answer: str = Field(default="", max_length=300)
    voice: str = Field(default="", max_length=960000)
    hinted: bool = False


class Signal(Model):
    name: Literal[
        "demo_visible",
        "demo_hint",
        "demo_translate",
        "demo_audio",
        "demo_mic_denied",
        "demo_feedback_visible",
        "demo_result_visible",
        "demo_record_cancel",
        "demo_mic_error",
    ]
    step: int = Field(ge=0, le=5)
    request_id: UUID


async def history(s, uid):
    rows = (
        await sql(
            s,
            """SELECT slot,scene,content FROM fp_turns WHERE user_id=:u
        AND slot IS NOT NULL AND expires>UTC_TIMESTAMP(6) ORDER BY slot FOR SHARE""",
            u=uid,
        )
    ).mappings()
    return [dict(decoded(r["content"]), slot=r["slot"], scene=r["scene"]) for r in rows]


def cue(d, turns):
    if d["scene"] and not d["completed"] and not d["unavailable"] and not d["pending"]:
        return prompt(d["scene"], d["n"], d["difficulty"], turns)


async def view(s, d):
    turns = await history(s, d["user_id"]) if d["n"] else []
    title, closing, _ = SCENES.get(d["scene"], (None, None, None))
    return dict(summary(d), turns=turns, prompt=cue(d, turns), title=title, closing=closing)


def check(d, rev=None, *, generate=False):
    if not d:
        raise HTTPException(403, "unavailable")
    if generate and (not d["started"] or d["completed"] or d["n"] >= 5):
        raise HTTPException(409, "finished")
    if rev is not None and rev != d["revision"]:
        raise HTTPException(409, "stale")
    if generate and d["unavailable"]:
        raise HTTPException(503, "speaking_unavailable")
    if generate and d["pending"]:
        raise HTTPException(409, "payment_pending")


def occupied(d):
    return d["lease"] and d["lease_until"] > utcnow()


@router.post("/state")
async def state(body: State, authorization: Optional[str] = Header(None)):
    async with db_session() as s:
        user = await locked(s, authorization)
        d = await scope(s, user)
        action = body.action
        check(d, None if action == "state" else body.revision)
        u = user.id
        if action == "state":
            return await view(s, d)
        if (d["completed"] or d["pending"]) and action not in ("prepare", "leave"):
            raise HTTPException(409, "finished")
        await sql(
            s,
            "INSERT INTO fp_dialogs(user_id,difficulty) VALUES(:u,:v) ON DUPLICATE KEY UPDATE user_id=user_id",
            u=u,
            v=d["difficulty"],
        )
        if action == "prepare" and body.destination and not d["pending"]:
            dest = body.destination
            await sql(
                s,
                """UPDATE fp_dialogs SET destination=:dest,
                difficulty=IF(started IS NULL,:v,difficulty) WHERE user_id=:u""",
                u=u,
                dest=dest.model_dump_json(),
                v=level(dest.level or user.cefr_level),
            )
        if action == "start" and not d["started"]:
            if d["unavailable"]:
                raise HTTPException(503, "speaking_unavailable")
            if not body.scene:
                raise HTTPException(422, "scene")
            d["scene"] = body.scene
            if body.scene == "start":
                d["difficulty"] = "A1"
            await sql(
                s,
                """UPDATE fp_dialogs SET started=UTC_TIMESTAMP(6),paused=NULL,
                revision=revision+1,scene=:scene,difficulty=:v WHERE user_id=:u""",
                scene=d["scene"],
                v=d["difficulty"],
                u=u,
            )
            await event(s, u, "demo_started", 1, d)
        elif action == "difficulty" and body.difficulty and not d["completed"]:
            if occupied(d):
                raise HTTPException(409, "busy")
            await sql(
                s,
                "UPDATE fp_dialogs SET difficulty=:v,revision=revision+1 WHERE user_id=:u",
                v=body.difficulty,
                u=u,
            )
        elif action in ("skip", "leave") and not d["paused"]:
            name = "demo_left" if d["started"] else "demo_skipped"
            await sql(s, "UPDATE fp_dialogs SET paused=UTC_TIMESTAMP(6) WHERE user_id=:u", u=u)
            await event(s, u, name, d["n"], d)
        elif action == "resume" and d["paused"]:
            await sql(s, "UPDATE fp_dialogs SET paused=NULL WHERE user_id=:u", u=u)
            await event(s, u, "demo_resumed", d["n"], d)
        return await view(s, await scope(s, user))


async def throttle(s, uid, kind, minute, hour):
    hits = await one(
        s,
        """SELECT COUNT(*) AS total,SUM(at>=UTC_TIMESTAMP(6)-INTERVAL 1 MINUTE) AS recent
        FROM fp_events WHERE user_id=:u AND kind=:k AND at>=UTC_TIMESTAMP(6)-INTERVAL 1 HOUR FOR SHARE""",
        u=uid,
        k=kind,
    )
    if hits["total"] >= hour or (hits["recent"] or 0) >= minute:
        raise HTTPException(429, "rate")


@router.post("/signal")
async def signal(body: Signal, authorization: Optional[str] = Header(None)):
    async with db_session() as s:
        user = await locked(s, authorization)
        d = await scope(s, user)
        check(d)
        k = body.name
        if (
            body.step > d["n"]
            or (k == "demo_result_visible" and body.step != 5)
            or (k == "demo_feedback_visible" and body.step == 0)
            or (not k.endswith("visible") and (body.step == 5 or not d["started"]))
        ):
            raise HTTPException(409, "stale")
        await throttle(s, user.id, k, 20, 50)
        once = k.endswith("visible")
        await event(
            s,
            user.id,
            k,
            (1 if k == "demo_visible" else body.step) if once else body.request_id,
            d,
            step=body.step,
        )
        return {"ok": True}


async def parse_answer(request):
    # Stream with a hard cap, including chunked uploads. Never echo input in a 422.
    data = bytearray()
    async for chunk in request.stream():
        if len(data) + len(chunk) > 965000:
            raise HTTPException(413, "size")
        data.extend(chunk)
    try:
        body = Answer.model_validate_json(bytes(data))
        if bool(body.voice) == bool(body.answer):
            raise ValueError()
        if body.voice:
            return body, base64.b64decode(body.voice, validate=True)
        return body, coach.clean(body.answer)
    except (ValueError, coach.Failure):
        raise HTTPException(422, "empty") from None


async def release(uid, lease, error, details):
    async with db_session() as s:
        if not await one(s, "SELECT id FROM users WHERE id=:u FOR UPDATE", u=uid):
            return
        changed = await sql(
            s,
            "UPDATE fp_dialogs SET lease=NULL,lease_until=NULL WHERE user_id=:u AND lease=:l",
            u=uid,
            l=lease,
        )
        if changed.rowcount:
            await event(s, uid, "demo_turn_error", lease, code=error, **details)


@router.post("/answer")
async def answer(request: Request, authorization: Optional[str] = Header(None)):
    body, value = await parse_answer(request)
    request_key = str(body.request_id)
    lease = str(uuid4())
    started = time.monotonic()
    async with db_session() as s:
        user = await locked(s, authorization)
        uid = user.id
        d = await scope(s, user)
        check(d)
        if await one(
            s,
            "SELECT slot FROM fp_turns WHERE user_id=:u AND request_key=:k FOR SHARE",
            u=uid,
            k=request_key,
        ):
            return await view(s, d)
        check(d, body.revision, generate=True)
        if occupied(d):
            raise HTTPException(409, "busy")
        await throttle(s, uid, "demo_turn_submitted", 10, 25)
        turns = await history(s, uid)
        current = cue(d, turns)
        details = dict(
            method="voice" if body.voice else "text",
            step=d["n"] + 1,
            difficulty=d["difficulty"],
            scene=d["scene"],
            hinted=body.hinted,
        )
        if d["lease"]:
            await event(s, uid, "demo_turn_error", d["lease"], d, step=d["n"] + 1, code="expired")
        await sql(
            s,
            "UPDATE fp_dialogs SET lease=:l,lease_until=UTC_TIMESTAMP(6)+INTERVAL 65 SECOND WHERE user_id=:u",
            l=lease,
            u=uid,
        )
        await event(s, uid, "demo_turn_submitted", lease, **details)

    error = "provider"
    details["calls"] = 0
    try:
        if workers.locked():
            raise coach.Failure("overload")
        async with workers:
            if body.voice:
                error = "stt"
                value = await asyncio.wait_for(coach.transcribe(value, details), 16)
            error = "provider"
            reaction = await coach.feedback(
                d["scene"], d["difficulty"], d["n"], current, turns, value, details
            )
        content = dict(answer=value, en=current["en"], ru=current["ru"], **reaction)
        error = "access_changed"
        async with db_session() as s:
            user = await lock_id(s, uid)
            d = await scope(s, user)
            check(d, body.revision, generate=True)
            if d["lease"] != lease or not occupied(d):
                raise HTTPException(409, "stale")
            details["elapsed_ms"] = int((time.monotonic() - started) * 1000)
            await sql(
                s,
                """INSERT INTO fp_turns(user_id,slot,request_key,at,scene,difficulty,method,hinted,
                duration_ms,content,expires) VALUES(:u,:step,:k,UTC_TIMESTAMP(6),:scene,:difficulty,:method,
                :hinted,:elapsed_ms,:content,UTC_TIMESTAMP(6)+INTERVAL 24 HOUR)""",
                u=uid,
                k=request_key,
                content=json.dumps(content, ensure_ascii=False),
                **details,
            )
            await sql(
                s,
                """UPDATE fp_dialogs SET n=:n,revision=revision+1,lease=NULL,lease_until=NULL,
                completed=IF(:n=5,UTC_TIMESTAMP(6),NULL) WHERE user_id=:u""",
                n=details["step"],
                u=uid,
            )
            await event(s, uid, "demo_turn_completed", lease, **details)
            d = await scope(s, user)
            if d["completed"]:
                await event(s, uid, "demo_completed", 1, d)
            result = await view(s, d)
        return result
    except asyncio.TimeoutError:
        error = "timeout"
    except coach.Failure as exc:
        error = str(exc)
    except (asyncio.CancelledError, HTTPException):
        await asyncio.shield(release(uid, lease, error, details))
        raise
    except Exception:
        pass
    details["elapsed_ms"] = int((time.monotonic() - started) * 1000)
    await release(uid, lease, error, details)
    raise HTTPException(503, error)


@router.post("/audio")
async def audio(body: State, authorization: Optional[str] = Header(None)):
    key = uuid4()
    async with db_session() as s:
        user = await locked(s, authorization)
        uid = user.id
        d = await scope(s, user)
        check(d, body.revision, generate=True)
        await throttle(s, uid, "tts_request", 8, 20)
        question = cue(d, await history(s, uid))["en"]
        await event(s, uid, "tts_request", key, d)
    if workers.locked():
        raise HTTPException(429, "rate")
    try:
        async with workers:
            wav, ms = await asyncio.wait_for(coach.speak(question), 12)
    except Exception:
        async with db_session() as s:
            await lock_id(s, uid)
            await event(s, uid, "tts_error", key, d, code="tts")
        raise HTTPException(503, "tts") from None
    async with db_session() as s:
        user = await lock_id(s, uid)
        check(await scope(s, user), body.revision, generate=True)
        await event(s, uid, "tts_ready", key, d, audio_ms=ms)
    return Response(wav, media_type="audio/wav")
