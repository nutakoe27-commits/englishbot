"""Provider choices for new requests, shared by all backend workers."""
from typing import Literal, get_args

from sqlalchemy import select

from .config import settings
from .db import db_session
from .db.models import SettingKV

Route = Literal["speaking_llm", "speaking_stt", "speaking_tts", "listening_llm", "listening_tts", "grammar_llm"]
Provider = Literal["local", "polza"]
ROUTES = get_args(Route)


async def providers() -> dict[str, str]:
    result = dict.fromkeys(ROUTES, "local")
    if settings.DATABASE_URL:
        async with db_session() as session:
            rows = await session.execute(select(SettingKV.key, SettingKV.value).where(
                SettingKV.key.in_(["ai_" + key for key in ROUTES])
            ))
            for key, value in rows:
                if value == "polza":
                    result[key[3:]] = value
    return result


async def external(route: Route) -> bool:
    return (await providers())[route] == "polza"


def api_key() -> str:
    if not settings.POLZA_API_KEY:
        raise RuntimeError("POLZA_API_KEY is missing")
    return settings.POLZA_API_KEY.get_secret_value()
