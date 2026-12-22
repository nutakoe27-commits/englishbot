"""No credentials, network, real payments or permanent storage."""
from contextlib import asynccontextmanager
from pathlib import Path
import sqlite3
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, patch
from uuid import uuid4

from app import auth_routes, mytracker
from app.db.models import Payment


class PublicFunnelTests(unittest.IsolatedAsyncioTestCase):
    def test_request_logs_strip_queries(self):
        import logging
        from app.main import _RequestPathFilter
        args = ("client", "GET", "/ws/voice?token=fixture&mt_iid=synthetic", "1.1", 200)
        record = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, "%s %s %s %s %s", args, None)
        self.assertTrue(_RequestPathFilter().filter(record))
        self.assertEqual(record.getMessage(), "client GET /ws/voice 1.1 200")

    def test_server_totals_do_not_depend_on_redirects(self):
        conn = sqlite3.connect(":memory:")
        conn.executescript("""
        CREATE TABLE users(created_at);
        CREATE TABLE mytracker_installs(instance_id, created_at);
        CREATE TABLE payments(id INTEGER PRIMARY KEY, user_id, plan, amount_rub, status, recurring_subscription_id, updated_at DEFAULT '2026-01-03');
        INSERT INTO users VALUES('2026-01-01'),('2026-01-01');
        INSERT INTO mytracker_installs VALUES('a','2026-01-01'),('a','2026-01-02');
        INSERT INTO payments(user_id,plan,amount_rub,status,recurring_subscription_id) VALUES
        (1,'org',2500,'succeeded',NULL),(1,'trial7',1,'succeeded',NULL),
        (1,'monthly',999,'pending',1),(1,'monthly',999,'succeeded',1),
        (1,'monthly',999,'succeeded',1),(1,'yearly',5999,'succeeded',NULL),
        (2,'monthly',999,'refunded',NULL),(2,'monthly',0,'succeeded',NULL),
        (2,'yearly',2999,'succeeded',NULL);
        """)
        sql = (Path(__file__).resolve().parents[2] / "scripts/public_funnel.sql").read_text()
        result = {name: n for _, name, n in conn.execute(sql)}
        self.assertEqual(result, dict(registration=2, install_linked=1, trial_started=1,
                                      first_full_payment=2, renewal=1, repeat_purchase=1))
        conn.close()

    async def test_outbox_and_privacy(self):
        iid = str(uuid4())
        for status, plan, prior, recurring, expected in [
            ("succeeded", "trial7", None, None, "trial_started"),
            ("succeeded", "monthly", None, 2, "first_full_payment"),
            ("succeeded", "monthly", 7, 2, "renewal"),
            ("succeeded", "yearly", 7, None, "repeat_purchase"),
            ("pending", "monthly", None, None, None),
            ("canceled", "monthly", None, 2, None),
        ]:
            session = AsyncMock()
            session.scalar.side_effect = [iid, prior, iid, prior] if plan != "trial7" else [iid, iid]
            payment = Payment(id=23, user_id=17, plan=plan, status=status, recurring_subscription_id=recurring, amount_rub=1)
            with patch.object(mytracker, "enqueue", new_callable=AsyncMock) as save:
                for _ in range(2):
                    await mytracker.enqueue_payment(session, payment)
            keys = {c.kwargs["key"] for c in save.await_args_list}
            self.assertEqual(len(keys), 3 if expected else 0)
            if expected:
                self.assertEqual(save.await_args_list[-1].kwargs["payload"]["customEventName"], expected)
                for call in save.await_args_list:
                    data = call.kwargs["payload"]
                    self.assertNotIn("customUserId", data)
                    if "customEventName" in data:
                        self.assertEqual(data["customEventParams"], {"platform":"app"})

    async def test_telegram_registration_flag(self):
        @asynccontextmanager
        async def fake_db():
            yield AsyncMock()
        for fresh in (True, False):
            user = SimpleNamespace(id=1)
            repo = AsyncMock()
            repo.get_user_by_identity.return_value = None if fresh else user
            repo.get_user_by_tg_id.return_value = None
            repo.create_user_with_identity.return_value = user
            with (patch.object(auth_routes, "_require_db"), patch.object(auth_routes, "db_session", fake_db),
                  patch.object(auth_routes, "_telegram_fields", return_value={"tg_id":1}),
                  patch.object(auth_routes, "_user_summary", return_value={}),
                  patch.object(auth_routes.auth_lib, "issue_jwt", return_value="fixture"),
                  patch("app.db.Repo", return_value=repo)):
                result = await auth_routes.auth_telegram(SimpleNamespace(init_data="", widget=None))
            self.assertIs(result["registered"], fresh)
