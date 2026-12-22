"""Daily totals of LLM tokens reported by the serving API."""
import logging
from contextvars import ContextVar

practice_usage = ContextVar("practice_usage",default=None)
from datetime import datetime, timedelta, timezone

from sqlalchemy import text

from .config import settings
from .db import db_session

MSK = timezone(timedelta(hours=3))
log = logging.getLogger(__name__)


async def record(external, usage):
    if not settings.DATABASE_URL or not isinstance(usage, dict):
        return
    counts = [usage.get(key) for key in ("prompt_tokens", "completion_tokens")]
    if any(type(n) is not int or n < 0 for n in counts):
        return
    meter = practice_usage.get()
    if meter is not None:
        meter.update(input_tokens=counts[0],output_tokens=counts[1])
    try:
        async with db_session() as session:
            await session.execute(text("""
                INSERT INTO ai_token_usage_daily (usage_day, provider, prompt_tokens, completion_tokens)
                VALUES (:day, :provider, :input, :output)
                ON DUPLICATE KEY UPDATE prompt_tokens = prompt_tokens + :input,
                                        completion_tokens = completion_tokens + :output
            """), {"day": datetime.now(MSK).date(), "provider": "polza" if external else "local",
                   "input": counts[0], "output": counts[1]})
    except Exception:
        log.exception("Could not record LLM token usage")


async def totals(days: int):
    since = datetime.now(MSK).date() - timedelta(days=days - 1)
    async with db_session() as session:
        rows = await session.execute(text("""
            SELECT provider, SUM(prompt_tokens), SUM(completion_tokens)
            FROM ai_token_usage_daily WHERE usage_day >= :since GROUP BY provider
        """), {"since": since})
        return {provider: {"input": int(prompt), "output": int(completion)}
                for provider, prompt, completion in rows}
