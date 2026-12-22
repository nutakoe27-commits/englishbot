"""Integration checks on a dedicated local MySQL. No serving or billing credentials."""

import asyncio
import base64
import io
import json
import os
import secrets
import unittest
import wave
from datetime import timedelta, date
from unittest.mock import patch, AsyncMock, Mock
from uuid import uuid4

import httpx
from sqlalchemy.engine import make_url

from app import practice_coach as coach, practice_report as reports, practice_state as fp
from app.auth import issue_jwt
from app.config import settings
from app.db import Repo, db_session, init_db, db_engine
from app.db.models import User, Organization, OrgMember, Payment
from app.db.repo import utcnow
from app.main import app

URL = os.getenv("TEST_DATABASE_URL", "")
SAFE = (
    URL and make_url(URL).host in ("localhost", "127.0.0.1") and make_url(URL).database.endswith("_test")
)
DAY = timedelta(days=1)
TIP = json.dumps(
    dict(
        kind="alternative",
        tip="Здесь можно смягчить просьбу.",
        better="I'd like a coffee, please.",
        achieved=True,
    )
)
REPORT = "/api/admin/subscription-offers/practice"


@unittest.skipUnless(SAFE, "Dedicated loopback MySQL required")
class PracticeTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.users = []
        self.schools = []
        self.settings = patch.multiple(
            settings,
            DATABASE_URL=URL,
            ADMIN_TOKEN=secrets.token_hex(24),
            AUTH_JWT_SECRET=secrets.token_hex(32),
            YOOKASSA_SHOP_ID="synthetic",
            YOOKASSA_SECRET_KEY="synthetic",
            YOOKASSA_RECURRING_ENABLED=True,
            FREE_PERIOD=False,
            FREE_TRIAL_DAYS=0,
        )
        self.settings.start()
        self.model = AsyncMock(return_value=TIP)
        self.mock = patch.object(coach, "get_llm_provider", return_value=Mock(complete=self.model))
        self.mock.start()
        init_db()
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://local.test", trust_env=False
        )
        async with db_session() as s:
            self.launch = (await fp.switch(s, True, "1" * 40))["launched_at"]
        self.uid = await self.user()

    async def asyncTearDown(self):
        await self.client.aclose()
        async with db_session() as s:
            await fp.switch(s, True, "1" * 40)
            for u in self.users:
                await fp.sql(s, "DELETE FROM users WHERE id=:u", u=u)
            for org in self.schools:
                await fp.sql(s, "DELETE FROM organizations WHERE id=:i", i=org)
        await db_engine().dispose()
        self.mock.stop()
        self.settings.stop()

    async def user(self, tg=False, domain="qa.test"):
        async with db_session() as s:
            u = (
                await Repo(s).upsert_user(tg_id=secrets.randbelow(10**9) + 10**10)
                if tg
                else await Repo(s).create_native_user(
                    email=uuid4().hex + "@" + domain, password_hash="unused"
                )
            )
            self.users.append(u.id)
            return u.id

    def auth(self, uid=None):
        return {"Authorization": "Bearer " + issue_jwt(uid or self.uid)}

    async def post(self, route="state", status=200, uid=None, **data):
        url = "/api/" + (route if route.startswith("subscription-") else "first-practice/" + route)
        response = await self.client.post(url, headers=self.auth(uid), json=data)
        self.assertEqual(response.status_code, status, response.text[:100])
        return response.json()

    async def start(self, uid=None):
        return await self.post("state", uid=uid, **{"action": "start", "scene": "coffee"})

    async def send(self, revision, uid=None, status=200, key=None, reply="I want coffee."):
        return await self.post(
            "answer",
            status=status,
            uid=uid,
            revision=revision,
            request_id=key or str(uuid4()),
            answer=reply,
        )

    async def claim(self, trigger):
        return await self.post("subscription-offers/claim", request_id=str(uuid4()), trigger=trigger)

    async def test_concurrent_last_turn_repeat_ttl_and_single_offer(self):
        self.assertFalse((await self.claim("entry"))["show"])
        self.assertFalse((await self.claim("demo_completed"))["show"])
        self.assertTrue((await self.claim("demo_early"))["show"])
        await self.start()
        for i, reply in enumerate(["Coffee with milk", "Large, please", "Oat milk", "For here"], 1):
            r = await self.send(i, reply=reply)
            if i == 2:
                self.assertIn("kind of milk", r["prompt"]["en"])
        ready, release = asyncio.Event(), asyncio.Event()

        async def delayed(*args):
            ready.set()
            await release.wait()
            return TIP

        self.model.side_effect = delayed
        req = str(uuid4())
        task = asyncio.create_task(self.send(5, key=req, reply="No"))
        await asyncio.wait_for(ready.wait(), 3)
        try:
            await self.send(5, status=409)
            await self.send(5, key=req, status=409)
        finally:
            release.set()
        last = await task
        self.assertEqual(last["n"], 5)
        self.assertIsNone(last["prompt"])
        self.assertEqual(await self.send(5, key=req), last)
        await self.send(6, status=409)
        await self.post("audio", revision=6, status=409)
        self.assertEqual(self.model.await_count, 5)
        offers = await asyncio.gather(self.claim("demo_completed"), self.claim("demo_completed"))
        self.assertEqual(offers[0]["impression_id"], offers[1]["impression_id"])
        async with db_session() as s:
            await fp.sql(s, "UPDATE fp_turns SET expires=UTC_TIMESTAMP(6) WHERE user_id=:u", u=self.uid)
            await fp.purge(s)
            self.assertEqual(
                0,
                (await fp.one(s, "SELECT COUNT(*) AS n FROM sessions WHERE user_id=:u", u=self.uid))["n"],
            )
            user = await s.get(User, self.uid)
            self.assertFalse(await Repo(s).has_full_access(user))
            self.assertIsNone(user.tutorial_done_at)
        self.assertEqual((await self.post())["turns"], [])
        await self.send(6, status=409)
        await self.post(
            "subscription-offers/event",
            impression_id=offers[0]["impression_id"],
            action="visible",
            uid=await self.user(),
            status=404,
        )

    async def test_language_and_polite_decline_guard(self):
        await self.start()
        self.model.return_value = json.dumps(dict(json.loads(TIP), tip="Можно добавить 冠词."))
        self.assertEqual((await self.send(1, status=503))["detail"], "invalid_feedback")
        self.model.return_value = TIP
        self.assertEqual((await self.send(1, status=503, reply="No, thanks."))["detail"], "invalid_feedback")
        self.model.return_value = json.dumps(
            dict(json.loads(TIP), tip="Thanks смягчает отказ.", better="That's all, thank you.")
        )
        self.assertEqual((await self.send(1, reply="No, thanks."))["n"], 1)

    async def test_avoid_reversing_known_order(self):
        await self.start()
        await self.send(1)
        await self.send(2, reply="Large, please.")
        self.model.return_value = json.dumps(dict(json.loads(TIP), better="No milk for me, thanks."))
        await self.send(3, reply="Milk please", status=503)
        self.model.return_value = json.dumps(dict(json.loads(TIP), better="Yes, a splash of milk."))
        self.assertEqual((await self.send(3, reply="Milk please"))["n"], 3)
        self.model.return_value = json.dumps(dict(json.loads(TIP), better="For to go, please."))
        await self.send(4, reply="To go.", status=503)
        self.assertEqual((await self.post())["n"], 3)

    async def test_recover_invalid_model_silence_and_revoke_inflight(self):
        await self.start()
        await self.send(1, status=422, reply="   ")
        data = io.BytesIO()
        with wave.open(data, "wb") as out:
            out.setparams((1, 2, 16000, 0, "NONE", ""))
            out.writeframes(bytes(32000))
        for voice in (data.getvalue(), b"not an audio stream"):
            await self.post(
                "answer",
                status=503,
                revision=1,
                request_id=str(uuid4()),
                voice=base64.b64encode(voice).decode(),
            )
        self.assertEqual(self.model.await_count, 0)
        self.model.side_effect = [asyncio.TimeoutError(), "{}", TIP.replace("coffee", "<script>"), TIP]
        for _ in range(3):
            await self.send(1, status=503)
        self.assertEqual((await self.send(1))["n"], 1)

        async def block(*args):
            async with db_session() as s:
                await fp.sql(s, "UPDATE users SET is_blocked=1 WHERE id=:u", u=self.uid)
            return TIP

        self.model.side_effect = block
        await self.send(2, status=403)
        async with db_session() as s:
            self.assertEqual(
                (await fp.one(s, "SELECT n FROM fp_dialogs WHERE user_id=:u", u=self.uid))["n"], 1
            )

    async def test_cutoff_service_school_roles_and_rollback(self):
        async with db_session() as s:
            await fp.switch(s, False, "2" * 40)
        old = await self.user()
        await self.post(status=403)
        async with db_session() as s:
            self.assertEqual((await fp.switch(s, True, "3" * 40))["launched_at"], self.launch)
        await self.post(uid=old, status=403)
        await self.post(uid=await self.user(domain="example.invalid"), status=403)
        for role in ("teacher", "student", "admin"):
            uid = await self.user()
            async with db_session() as s:
                org = Organization(
                    name="Demo", invite_code=uuid4().hex, valid_until=utcnow() + DAY, created_at=utcnow()
                )
                s.add(org)
                await s.flush()
                self.schools.append(org.id)
                s.add(OrgMember(org_id=org.id, user_id=uid, role=role, active=True, joined_at=utcnow()))
            await self.post(uid=uid, status=403)
        for plan, status in [
            ("gift", "succeeded"),
            ("trial7", "refunded"),
            ("admin_grant", "succeeded"),
            ("yearly", "succeeded"),
        ]:
            uid = await self.user()
            async with db_session() as s:
                s.add(
                    Payment(
                        user_id=uid,
                        plan=plan,
                        status=status,
                        days_granted=7,
                        amount_rub=1,
                        created_at=utcnow(),
                        updated_at=utcnow(),
                    )
                )
            await self.post(uid=uid, status=403)
        self.assertEqual((await self.client.post("/api/first-practice/state", json={})).status_code, 401)
        self.assertEqual((await self.client.get(REPORT, headers=self.auth())).status_code, 401)

    async def test_merge_and_delete(self):
        other = await self.user(tg=True)
        for u in (self.uid, other):
            await self.start(u)
            await self.send(1, uid=u)
        async with db_session() as s:
            tg = (await s.get(User, other)).tg_id
            result = await Repo(s).link_or_merge(self.uid, "telegram", str(tg))
            self.assertEqual(result["primary_id"], self.uid)
        d = await self.post()
        self.assertEqual(d["n"], 2)
        self.assertEqual(len(d["turns"]), 2)
        async with db_session() as s:
            await Repo(s).delete_user(self.uid)
            for tbl in ("fp_members", "fp_turns", "fp_events", "fp_dialogs"):
                self.assertFalse(
                    await fp.one(s, "SELECT 1 FROM " + tbl + " WHERE user_id=:u", u=self.uid)
                )

    async def test_golden_snapshot_moscow_boundaries_and_csv(self):
        # Six mature people, one with no opens. Registrations straddle midnight Moscow.
        day = date(2025, 2, 3)
        t = reports.midnight(day)
        ids = [self.uid] + [await self.user() for _ in range(6)]
        async with db_session() as s:
            for i, uid in enumerate(ids):
                registered = t if i != 6 else t - timedelta(seconds=1)
                await fp.sql(s, "UPDATE users SET created_at=:d WHERE id=:u", u=uid, d=registered)
                await fp.sql(
                    s, "UPDATE fp_members SET registered=:d WHERE user_id=:u", u=uid, d=registered
                )

            async def pay(
                i,
                days,
                plan,
                price,
                auto=False,
                status="succeeded",
                refund=0,
                promo=None,
                place="direct",
                impression=None,
            ):
                created = t + days * DAY
                row = Payment(
                    user_id=ids[i],
                    amount_rub=price,
                    plan=plan,
                    status=status,
                    days_granted=30,
                    provider_payment_id="fixture-" + uuid4().hex,
                    promo_code=promo,
                    recurring_subscription_id=123 if auto else None,
                    created_at=created,
                    updated_at=created,
                )
                s.add(row)
                await s.flush()
                await fp.sql(s, "UPDATE fp_money SET at=:d WHERE payment_id=:p", p=row.id, d=created)
                await fp.sql(
                    s,
                    "INSERT INTO fp_checkout(payment_id,place,created,impression) VALUES(:p,:x,:d,:i)",
                    p=row.id,
                    d=created,
                    x=place,
                    i=impression,
                )
                if refund:
                    from app.practice_checkout import refund as observe_refund

                    for v in (refund, refund, refund / 2):
                        await observe_refund(
                            s,
                            row,
                            dict(
                                id=row.provider_payment_id,
                                refunded_amount=dict(currency="RUB", value=str(v)),
                            ),
                        )

            impression = str(uuid4())
            for i, kind in enumerate(
                [
                    "demo_visible",
                    "demo_started",
                    *(["demo_turn_completed"] * 5),
                    "demo_completed",
                    "demo_result_visible",
                    "offer_visible",
                    "offer_visible",
                    "offer_click",
                ]
            ):
                await fp.event(
                    s,
                    ids[1],
                    kind,
                    kind if kind == "offer_visible" else i,
                    step=i - 1 if 2 <= i <= 6 else 0,
                    impression=impression,
                    place="demo_completed",
                )
                await fp.sql(
                    s,
                    "UPDATE fp_events SET at=:t WHERE user_id=:u AND kind=:k AND at>:cut",
                    u=ids[1],
                    t=t + timedelta(minutes=i + 1),
                    cut=t + DAY,
                    k=kind,
                )
            await fp.event(s, ids[2], "demo_skipped", 1)
            await pay(1, 1, "trial7", 1, place="demo_completed", impression=impression)
            await pay(1, 8, "monthly", 100, True, "canceled")
            await pay(1, 9, "monthly", 100, True)
            await pay(1, 39, "monthly", 100, True)
            await pay(2, 1, "trial7", 1, place="demo_early")
            await pay(2, 8, "monthly", 80, promo="TEST")
            await pay(3, 3, "yearly", 500, refund=80)
            await pay(4, 14, "monthly", 100)
            await pay(5, 30, "monthly", 100)
            await pay(6, 1, "monthly", 100)
            await pay(4, 2, "gift", 700)
        end = day + DAY
        data = await reports.report(day, end, day - DAY, day)
        self.assertEqual(data["previous"]["eligible"], 1)
        self.assertEqual(data["current"]["eligible"], 6)
        expected = {
            "full": 3,
            "month": 2,
            "year": 1,
            "trial": 2,
            "via": 2,
            "net": 117,
            "limited": 47,
            "gross": 782,
            "refunds": 80,
            "trial_manual": 1,
            "trial_recovered": 1,
            "seq13": 1,
            "pay_promo": 1,
            "paid_demo_early": 1,
            "renew45": 1,
            "repeat": 0,
            "turn3": 1,
            "reg_practice": 0,
        }
        values = {r["key"]: r["value"] for r in data["current"]["rows"]}
        self.assertEqual({k: values[k] for k in expected}, expected)
        csv = reports.export(data)
        self.assertNotIn(impression, csv)
        self.assertNotIn("@", csv)
        params = dict(start=str(day), end=str(end), compare_start=str(day - DAY), compare_end=str(day))
        headers = {"X-Admin-Token": settings.ADMIN_TOKEN}
        resp = await self.client.get(REPORT, headers=headers, params=params)
        self.assertEqual(resp.json()["current"], data["current"])
        file = await self.client.get(REPORT, headers=headers, params=dict(params, download="true"))
        self.assertEqual(file.status_code, 200)
        self.assertEqual(file.text.replace(file.text.splitlines()[1].split(";")[0], data["updated"]), csv)
        async with db_engine().connect() as conn:
            people = await reports.read(conn, day, end, t + DAY)
            early = reports.aggregate(people, day, end, t + DAY)
            net = next(r for r in early["rows"] if r["key"] == "net")
            self.assertIsNone(net["value"])
            self.assertEqual(net["waiting"], 6)

    async def test_webhook_and_parallel_account_checks(self):
        from app import payment_routes, recurring

        provider_id = uuid4().hex
        async with db_session() as s:
            p = Payment(
                user_id=self.uid,
                plan="trial7",
                amount_rub=1,
                status="pending",
                days_granted=7,
                created_at=utcnow(),
                updated_at=utcnow(),
                provider_payment_id=provider_id,
            )
            s.add(p)
        payload = dict(id=provider_id, status="succeeded", metadata={})

        async def deliver():
            r = await self.client.post(
                "/api/payments/yookassa/webhook",
                json=dict(event="payment.succeeded", object={"id": provider_id}),
            )
            self.assertEqual(r.status_code, 200)

        async def check():
            r = await self.client.get("/api/auth/me", headers=self.auth())
            self.assertEqual(r.status_code, 200)
            data = r.json()
            if data["has_subscription"]:
                self.assertIsNone(data["first_practice"])
            else:
                self.assertIsNotNone(data["first_practice"]["pending"])

        with (
            patch.object(payment_routes.yk, "fetch_payment", AsyncMock(return_value=payload)),
            patch.object(recurring, "dispatch"),
        ):
            await asyncio.gather(check(), deliver(), check(), deliver(), check(), check(), deliver())
        async with db_session() as s:
            user = await s.get(User, self.uid)
            self.assertTrue(utcnow() + 6 * DAY < user.subscription_until <= utcnow() + 7 * DAY)
            self.assertIsNone(await fp.scope(s, user))
            from app.learning_access import require_practice

            unpaid = await self.user()
            with self.assertRaises(Exception) as exc:
                await require_practice(Repo(s), await fp.lock_id(s, unpaid))
            self.assertEqual(exc.exception.status_code, 402)
