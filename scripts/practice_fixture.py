"""Loopback-only browser fixture. Run from repo root with PYTHONPATH=backend.
No production environment, poller, lifespan, payment client or analytics delivery.
"""

import asyncio
import json
import os
from unittest.mock import Mock, AsyncMock


from sqlalchemy.engine import make_url
import uvicorn

url = make_url(os.environ["TEST_DATABASE_URL"])
if url.host not in {"127.0.0.1", "localhost"} or not (url.database or "").endswith("_test"):
    raise SystemExit("Dedicated loopback test database required")
os.environ["DATABASE_URL"] = os.environ["TEST_DATABASE_URL"]
from app.config import settings
from app.main import app
from app import practice_coach as coach, payment_routes, recurring, mytracker
from app.db import init_db, db_session
from app.practice_state import switch

settings.AUTH_JWT_SECRET = "only-for-an-isolated-browser-fixture"
settings.ADMIN_TOKEN = "synthetic-admin"
settings.YOOKASSA_SHOP_ID = "fixture"
settings.YOOKASSA_SECRET_KEY = "fixture"
settings.YOOKASSA_RECURRING_ENABLED = True
settings.YOOKASSA_FISCALIZATION = True
settings.MINIAPP_URL = "http://127.0.0.1:5216"
settings.BOT_TOKEN = None
mytracker.enabled = lambda: False
recurring.dispatch = Mock()
payment_routes._notify_payment_success = Mock()
CONFIRM = {}


async def provider(**kwargs):
    pid = kwargs["metadata"]["payment_id"]
    key = "synthetic-" + pid
    CONFIRM[key] = dict(
        id=key,
        status="succeeded",
        metadata=kwargs["metadata"],
        payment_method={"id": "fixture", "saved": True, "type": "bank_card", "card": {"last4": "4242"}},
    )
    return dict(id=key, confirmation={"confirmation_url": "https://checkout.invalid/" + pid})


async def complete(message, *args):
    data = json.loads(message)
    await asyncio.sleep(0.18)
    if data["reply"] == "Timeout fixture":
        raise asyncio.TimeoutError()
    tip, better = [
        (
            "Тебя поняли. В кафе вежливее смягчить просьбу с помощью I’d like.",
            "I'd like a coffee, please.",
        ),
        (
            "Короткий ответ звучит естественно. Можно добавить название размера после артикля.",
            "A large one, please.",
        ),
        (
            "С неисчисляемым milk для небольшого количества подходит a little.",
            "Just a little milk, thanks.",
        ),
        ("To go означает «с собой». В Британии часто используют takeaway.", "Takeaway, please."),
        (
            "Так можно вежливо закончить заказ. Ещё один вариант — сказать, что это всё.",
            "That's everything, thanks.",
        ),
    ][data["turn"] - 1]
    return json.dumps(dict(kind="alternative", tip=tip, better=better, achieved=True), ensure_ascii=False)


payment_routes.yk.create_payment = provider
payment_routes.yk.fetch_payment = AsyncMock(side_effect=lambda key: CONFIRM.get(key))
if not os.environ.get("LOCAL_GPU_FIXTURE"):
    coach.get_llm_provider = lambda **kw: Mock(complete=complete)

    class Speech:
        async def stream(self, queue):
            yield "final", "A coffee, please."

        async def synthesize(self, value):
            yield bytes(24000)

    coach.get_stt_provider = coach.get_tts_provider = lambda **kw: Speech()


async def main():
    init_db()
    async with db_session() as s:
        await switch(s, True, "0" * 40)
    if os.environ.get("PRACTICE_IMAGE_TEST"):
        from httpx import AsyncClient, ASGITransport
        from uuid import uuid4

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://localhost") as c:
            reg = await c.post(
                "/api/auth/register",
                json={"email": uuid4().hex + "@qa.test", "password": "OnlyFixture42"},
            )
            c.headers["Authorization"] = "Bearer " + reg.json()["token"]
            assert (await c.get("/api/auth/me")).json()["first_practice"]["n"] == 0
            d = (
                await c.post("/api/first-practice/state", json={"action": "start", "scene": "coffee"})
            ).json()
            if os.environ.get("LOCAL_GPU_FIXTURE"):
                import logging

                logging.disable(logging.CRITICAL)
                wav, ms = await asyncio.wait_for(coach.speak("I'd like a coffee, please."), 15)
                transcript = await asyncio.wait_for(coach.transcribe(wav, {}), 20)
                assert ms > 0 and len(transcript) > 2
                print("TTS and STT", ms, "ms OK")
            for i, answer in enumerate(
                ["I want coffee.", "Large, please", "Milk please", "I wants it to go.", "No, thanks."]
            ):
                for attempt in range(2):
                    response = await c.post(
                        "/api/first-practice/answer",
                        json={"answer": answer, "revision": d["revision"], "request_id": str(uuid4())},
                    )
                    if (
                        attempt or not os.environ.get("LOCAL_GPU_FIXTURE")
                        or response.status_code != 503
                        or response.json().get("detail") != "invalid_feedback"
                    ):
                        break
                    state = (await c.post("/api/first-practice/state", json={})).json()
                    assert state["n"] == i and state["revision"] == d["revision"]
                    print("invalid feedback, number unchanged, one explicit retry", i + 1)
                if response.status_code != 200:
                    raise RuntimeError(
                        "step "
                        + str(i + 1)
                        + " "
                        + str(response.status_code)
                        + " "
                        + str(response.json().get("detail"))
                    )
                d = response.json()
                assert d["n"] == i + 1
                print("turn", d["n"], d["turns"][-1]["tip"], d["turns"][-1]["better"])
            assert d["completed"] and not d["prompt"]
            result = (
                await c.post(
                    "/api/subscription-offers/claim",
                    json={"trigger": "demo_completed", "request_id": str(uuid4())},
                )
            ).json()
            assert result["plan"] == "trial7"
            print("isolated offer", result["amount_rub"], result["days"], result["renew_amount_rub"])
        return
    await uvicorn.Server(
        uvicorn.Config(app, host="127.0.0.1", port=8216, lifespan="off", access_log=False)
    ).serve()


if __name__ == "__main__":
    asyncio.run(main())
