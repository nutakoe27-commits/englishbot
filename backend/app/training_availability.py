"""Availability of the three independently operated training sections."""
from typing import Literal, get_args

from fastapi import HTTPException
from sqlalchemy import select

from .config import settings
from .db import Repo, db_session
from .db.models import SettingKV

Section = Literal["speaking", "listening", "grammar"]
SECTIONS = get_args(Section)


def key(section: Section) -> str:
    return f"training_{section}_unavailable"


async def unavailable_sections() -> dict[str, bool]:
    if not settings.DATABASE_URL:
        return dict.fromkeys(SECTIONS, False)
    async with db_session() as session:
        rows = dict((await session.execute(select(SettingKV.key, SettingKV.value).where(
            SettingKV.key.in_([key(section) for section in SECTIONS])
        ))).all())
    return {section: rows.get(key(section)) == "1" for section in SECTIONS}


def require_available(section: Section):
    async def check():
        if settings.DATABASE_URL:
            async with db_session() as session:
                if await Repo(session).get_kv_bool(key(section), False):
                    raise HTTPException(503, f"{section}_unavailable")
    return check
