"""
voice.py — оркестратор голосового диалога.

Архитектура:
    Browser (PCM 16kHz 16-bit LE mono)
      → WebSocket /ws/voice
      → WhisperSTTProvider → финалы пользователя
      → VLLMProvider (Qwen3) → текст ответа репетитора
      → KokoroTTSProvider → PCM 24kHz в браузер
      → Browser

End-of-utterance (EOU) управляется клиентом:
    Когда пользователь отжимает кнопку записи, фронт шлёт JSON {"type":"eou"}.
    STT-провайдер прокидывает маркер на свой бэкенд. По финалу фраза собирается
    и уходит в LLM → TTS.

Весь стек (STT/LLM/TTS) крутится на собственном V100 и пробрасывается
на VPS через SSH-reverse-tunnel.
"""

import asyncio
import json
import logging
import re
from typing import Optional

from fastapi import WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from . import ai_routes
from . import presence
from .config import settings as app_settings
from .llm_providers import get_llm_provider
from .stt_providers import get_stt_provider
from .tts_providers import get_tts_provider
from .tutor_prompt import SessionSettings, build_greeting, build_system_prompt

logger = logging.getLogger(__name__)

# ─── Константы ────────────────────────────────────────────────────────────────
# Аудио-параметры. Браузер шлёт 16kHz, воспроизводит 24kHz.
INPUT_SAMPLE_RATE = 16000
OUTPUT_SAMPLE_RATE = 24000

# История диалога — храним несколько последних реплик для контекста LLM.
# 4 turn'а = 8 сообщений: достаточно для связности, защита от роста контекста
# на длинных сессиях (когда история + learner_context + system_prompt начинают
# давить на LLM и провоцируют галлюцинации типа «эхо реплики + Correction»).
MAX_HISTORY_TURNS = 4

# Период «тика» учёта времени для бесплатных юзеров (секунды).
USAGE_HEARTBEAT_SECONDS = 5

# TTL онлайн-присутствия для WS-сессий: heartbeat продлевает каждые 5с,
# берём 3× с запасом — сессия пропадёт из «онлайна» через ~15с после обрыва,
# если finally не успел/не сработал.
PRESENCE_WS_TTL = USAGE_HEARTBEAT_SECONDS * 3

# ─── Language guard: отказ принимать русскую речь ─────────────────────
# Whisper при language="en" в большинстве случаев переводит/транслитерирует
# русскую речь, но иногда возвращает кириллицу. Проверяем долю кириллических
# букв среди всех букв фразы — если получилась, блокируем.
_CYRILLIC_RE = re.compile(r"[Ѐ-ӿԀ-ԯ]")
_LETTER_RE = re.compile(r"[^\W\d_]", re.UNICODE)

RUSSIAN_REMINDER_EN = (
    "Let's stick to English here — I won't understand Russian. "
    "Try saying it in English, even with mistakes, that's fine."
)

# Fallback, если LLM не уложился в LLM_TIMEOUT_SEC.
LLM_TIMEOUT_FALLBACK_EN = (
    "Sorry, I'm thinking too long right now. Could you say that again?"
)


async def _llm_complete_with_timeout(llm, *, user_text, history, system_prompt):
    """Зовёт llm.complete с таймаутом из настроек. На таймаут — fallback."""
    timeout = app_settings.LLM_TIMEOUT_SEC
    coro = llm.complete(
        user_text=user_text,
        history=history,
        system_prompt=system_prompt,
    )
    if timeout and timeout > 0:
        return await asyncio.wait_for(coro, timeout=timeout)
    return await coro


# ─── Streaming LLM → TTS по предложениям ──────────────────────────────────
# Граница предложения: . ! ? — после них пробел или конец строки.
# Также \n считается границей (LLM иногда переносит без пунктуации).
_SENTENCE_END_RE = re.compile(r"[.!?](?:\s|$)|\n")

# Минимальная длина первого «куска» для отправки в TTS — иначе TTS получит
# одно слово и окончит синтез слишком быстро (мерцание звука).
_MIN_FIRST_TTS_CHUNK = 30
# После первого куска можно отдавать каждое предложение даже короткое.

def _next_tts_boundary(text: str, first_chunk_sent: bool) -> int:
    minimum = 1 if first_chunk_sent else _MIN_FIRST_TTS_CHUNK
    return next((m.end() for m in _SENTENCE_END_RE.finditer(text) if m.end() >= minimum), 0)


# Сколько символов с начала ответа смотрим, чтобы решить — есть ли префикс
# Correction:. Если в первых N символах его нет → точно нет, можем стримить
# с самого начала. Иначе — буферим до первого пустого ряда (\n\n).
_CORRECTION_DETECT_HEAD = 20


def _starts_with_correction(text: str) -> bool:
    """True если текст начинается с 'Correction:' (с учётом возможных
    пробелов/переводов в начале)."""
    return text.lstrip().lower().startswith("correction:")


def _try_extract_streaming_correction(full_reply: str) -> tuple[Optional[str], Optional[str]]:
    """Streaming-вариант _split_correction: парсит «Correction: X\\n\\n…»
    но позволяет body быть пустым (стрим ещё не закончился).

    Возвращает (correction, body_so_far). Если структура ещё не оформлена
    (нет \\n\\n после Correction:) — возвращает (None, None) — caller
    должен подождать следующих токенов.

    В отличие от _split_correction, body может быть пустой строкой "".
    """
    if not _starts_with_correction(full_reply):
        return None, None
    idx = full_reply.find("\n\n")
    if idx == -1:
        return None, None
    corr_line = full_reply[:idx].strip()
    # corr_line должен начинаться с "Correction:" — strip префикс.
    if not corr_line.lower().startswith("correction:"):
        return None, None
    correction = corr_line[len("Correction:"):].strip()
    if not correction or len(correction) > 200:
        return None, None
    body_so_far = full_reply[idx + 2:]
    return correction, body_so_far


# ─── Correction split: «Correction: ...\n\n<body>» ──────────────────────
# tutor_prompt._CORRECTION_ON инструктирует LLM выдавать первой строкой
# `Correction: <fixed>\n\n<reply>`. Парсим её и отдаём отдельно — фронт
# подсвечивает correction жёлтым блоком, а TTS озвучивает только body.
_CORRECTION_LINE_RE = re.compile(
    r"^\s*Correction\s*:\s*(.+?)\s*\n\s*\n+(.+)\Z",
    re.DOTALL | re.IGNORECASE,
)


def _split_correction(reply: str) -> tuple[Optional[str], str]:
    """Возвращает (correction, body). Если структуры нет — (None, reply)."""
    if not reply:
        return None, reply or ""
    m = _CORRECTION_LINE_RE.match(reply)
    if not m:
        return None, reply.strip()
    correction = m.group(1).strip()
    body = m.group(2).strip()
    if not correction or not body:
        return None, reply.strip()
    # Защита от вырожденных случаев — если correction слишком длинный,
    # это, скорее всего, не correction, а первая строка ответа.
    if len(correction) > 200:
        return None, reply.strip()
    return correction, body


async def _load_learner_context(limits_ctx) -> tuple[Optional[dict], Optional[str]]:
    """Тянем из БД recent_vocab + recent_mistakes + learning_goal.

    Возвращает (learner_context_dict, learning_goal). Best-effort: при
    отсутствии БД / любой ошибке — (None, None), тогда build_system_prompt
    просто не подмешает дополнительные секции.
    """
    if limits_ctx is None:
        return None, None
    try:
        from .db import Repo, db_session
    except Exception:
        return None, None
    try:
        async with db_session() as session:
            repo = Repo(session)
            ctx = await repo.get_learner_context(limits_ctx.user_db_id)
            user = await repo.get_user_by_id(limits_ctx.user_db_id)
            goal = user.learning_goal if user else None
            return ctx, goal
    except Exception as exc:
        logger.warning("[voice] не смог загрузить learner_context: %s", exc)
        return None, None


def _is_russian_utterance(text: str) -> bool:
    """Есть ли значимая доля кириллицы в тексте.

    Порог: хотя бы 3 кириллические буквы И доля ≥ 30% от всех букв.
    Это исключает ложные срабатывания на редкие вкрапления
    кириллицы (например имя бренда или случайный символ).
    """
    if not text:
        return False
    cyr = _CYRILLIC_RE.findall(text)
    letters = _LETTER_RE.findall(text)
    if len(cyr) < 3:
        return False
    total = len(letters) if letters else len(cyr)
    return total > 0 and (len(cyr) / total) >= 0.3


async def _usage_watchdog(
    websocket: WebSocket, limits_ctx, presence_user_id: Optional[int] = None,
) -> None:
    """Каждые USAGE_HEARTBEAT_SECONDS списывает порцию с дневного лимита.

    Если у юзера активная подписка — продолжает писать в daily_usage
    (для аналитики), но никогда не закрывает WS.
    Если бесплатный и лимит исчерпан — отправляет {"type":"limit_reached"}
    и закрывает WS кодом 4004.

    presence_user_id — db id юзера для продления онлайн-присутствия (admin
    панель «кто сейчас занимается»). None → присутствие не трогаем.
    """
    if limits_ctx is None:
        return
    try:
        while True:
            await asyncio.sleep(USAGE_HEARTBEAT_SECONDS)
            if websocket.client_state != WebSocketState.CONNECTED:
                return
            await limits_ctx.heartbeat(USAGE_HEARTBEAT_SECONDS)
            if presence_user_id is not None:
                presence.touch(presence_user_id, PRESENCE_WS_TTL)
            if limits_ctx.is_exceeded():
                logger.warning(
                    "[limits] бесплатный лимит исчерпан, закрываем WS user_db_id=%s",
                    limits_ctx.user_db_id,
                )
                try:
                    await websocket.send_json(
                        {"type": "limit_reached", **limits_ctx.snapshot().to_dict()}
                    )
                    await websocket.close(code=4004, reason="Daily limit reached")
                except Exception:
                    pass
                return
            if getattr(limits_ctx, 'lesson_id', None):
                await websocket.send_json({'type':'limits', **limits_ctx.snapshot().to_dict()})
    except asyncio.CancelledError:
        # Нормальный путь — сессия закрылась раньше тика
        raise
    except Exception as exc:
        logger.error("[limits] watchdog упал: %s", exc, exc_info=True)
        if getattr(limits_ctx, 'lesson_id', None):
            # Course access and budget must remain enforceable after a DB failure.
            try:
                await websocket.close(code=4009 if getattr(exc, 'detail', '') == 'conversation_replaced' else 1011,
                    reason='Course conversation unavailable')
            except Exception:
                pass


async def _finish_course_usage(limits_ctx, seconds):
    if getattr(limits_ctx, 'lesson_id', None):
        try:
            await limits_ctx.finish(seconds)
        except Exception as exc:
            logger.warning('[limits] course final usage failed: %s', type(exc).__name__)



# ─── Хелпер: синтез + отправка в WebSocket ───────────────────────────

async def _send_tts_to_ws(
    websocket: WebSocket,
    tts,
    text: str,
    interrupt_event: Optional[asyncio.Event] = None,
) -> None:
    """Синтезирует текст через TTS-провайдер и стримит PCM в WS.

    Если передан interrupt_event и он set'ится в процессе — рвём поток на
    ближайшем PCM-чанке (barge-in).
    """
    chunks_sent = 0
    bytes_sent = 0
    logger.warning("[TTS] старт синтеза: %r", text[:80])
    try:
        async for pcm_chunk in tts.synthesize(text):
            if interrupt_event is not None and interrupt_event.is_set():
                logger.warning("[TTS] interrupt — обрываем синтез после %d чанков", chunks_sent)
                return
            if websocket.client_state != WebSocketState.CONNECTED:
                logger.warning("[TTS] WS не в CONNECTED (сост. %s), прерываем отправку",
                    websocket.client_state)
                return
            await websocket.send_bytes(pcm_chunk)
            chunks_sent += 1
            bytes_sent += len(pcm_chunk)
        logger.warning("[TTS] готово: %d чанков, %d байт отправлено", chunks_sent, bytes_sent)
    except Exception as exc:
        logger.error("[TTS] ошибка отправки (после %d чанков): %s", chunks_sent, exc, exc_info=True)


# ─── Чисто текстовая сессия (chat-mode) ──────────────────────────────────────

async def _run_chat_session(
    *,
    websocket: WebSocket,
    llm,
    system_prompt: str,
    session_settings: SessionSettings,
    limits_ctx=None,
) -> None:
    """Чисто текстовый диалог: клиент шлёт user_text — сервер отвечает text без озвучки.

    Протокол WebSocket:
      Клиент → JSON {"type":"user_text","text":"..."}
      Сервер → JSON {"type":"text","role":"user"|"tutor","text":"..."}
      Сервер → JSON {"type":"thinking"} и {"type":"thinking_done"} (индикация)
    """
    logger.warning("[chat] старт текстовой сессии")
    history: list[dict] = list(getattr(websocket.state,'learning_history',[]))
    course_turns = getattr(websocket.state, 'learning_turns', 0)
    history_limit = 40 if session_settings.lesson_context else MAX_HISTORY_TURNS * 2
    chat_session_start = asyncio.get_event_loop().time()

    # Запись сессии в БД для админ-вкладки «Сессии».
    chat_session_db_id: Optional[int] = None
    if limits_ctx is not None:
        try:
            from .db import Repo, db_session
            async with db_session() as db:
                from . import learning_modules as course
                await course.require(db,limits_ctx.user_db_id,websocket.query_params.get('learning_lesson_id'),'conversation')
                row = await Repo(db).open_session(
                    user_id=limits_ctx.user_db_id,
                    mode="chat",
                    level=session_settings.level,
                    role=session_settings.role,
                    mytracker_instance_id=websocket.query_params.get("mt_iid"),
                    learning_lesson_id=websocket.query_params.get('learning_lesson_id'),
                )
                chat_session_db_id = int(row.id)
                await course.conversation_open(db,limits_ctx.user_db_id,
                    websocket.query_params.get('learning_lesson_id'),row)
                if getattr(limits_ctx, 'lesson_id', None):
                    limits_ctx.activity_id = chat_session_db_id
        except Exception as exc:
            logger.warning("[chat] open_session failed: %r", exc)
            if websocket.query_params.get('learning_lesson_id'):
                await websocket.close(code=1011,reason='Course session unavailable')
                return

    # Онлайн-присутствие для админки.
    if limits_ctx is not None:
        presence.mark(
            limits_ctx.user_db_id,
            mode="chat",
            level=session_settings.level,
            role=session_settings.role,
            ttl=PRESENCE_WS_TTL,
        )

    watchdog: Optional[asyncio.Task] = (
        asyncio.create_task(_usage_watchdog(
            websocket, limits_ctx,
            presence_user_id=limits_ctx.user_db_id if limits_ctx else None,
        ))
        if limits_ctx is not None
        else None
    )

    # Приветствие — только текстом, без TTS.
    greeting = build_greeting(session_settings, history)
    try:
        if websocket.client_state == WebSocketState.CONNECTED:
            await websocket.send_json({
                "type": "text",
                "role": "tutor",
                "text": greeting,
            })
            if not history or history[-1] != {"role": "assistant", "text": greeting}:
                history.append({"role": "assistant", "text": greeting})
    except Exception as exc:
        logger.warning("[chat] не удалось отправить приветствие: %s", exc)

    try:
        while True:
            msg = await websocket.receive()
            if msg.get("type") == "websocket.disconnect":
                break

            text_payload = msg.get("text")
            if not text_payload:
                # Бинарные фреймы в chat-режиме не ждём — просто игнор.
                continue
            try:
                ctrl = json.loads(text_payload)
            except Exception:
                logger.debug("[chat] непарсимый text-фрейм: %r", text_payload[:120])
                continue

            if ctrl.get("type") != "user_text":
                # Никаких EOU/audio в chat-режиме не ждём.
                continue

            user_text = (ctrl.get("text") or "").strip()
            if not user_text:
                continue
            # Разумный лимит на длину сообщения, чтобы не раздувать контекст LLM.
            user_text = user_text[:2000]

            logger.warning("[chat] user: %s", user_text[:120])

            # Эхо пользовательского сообщения отправлять обратно не нужно — клиент уже
            # отрендерил его локально (в отличие от voice-режима, где отправляем
            # финал STT, чтобы показать распознанный текст).

            # Индикация «thinking…» (опционально, фронт может показывать «typing…»).
            if websocket.client_state == WebSocketState.CONNECTED:
                try:
                    await websocket.send_json({"type": "thinking"})
                except Exception:
                    pass

            try:
                reply = await _llm_complete_with_timeout(
                    llm,
                    user_text=user_text,
                    history=history,
                    system_prompt=system_prompt,
                )
            except asyncio.TimeoutError:
                logger.error(
                    "[chat] LLM timeout %dс",
                    app_settings.LLM_TIMEOUT_SEC,
                )
                reply = LLM_TIMEOUT_FALLBACK_EN
            except Exception as exc:
                logger.error("[chat] LLM сбой: %s", exc, exc_info=True)
                reply = "I'm having trouble right now. Let's try again in a moment."

            # Debug: видим что отдал LLM до парсинга — без этого непонятно,
            # выводит ли он "Correction:" вообще или нет.
            logger.warning("[chat] llm_reply_raw: %s", (reply or "")[:200])
            correction, body = _split_correction(reply)
            if correction:
                logger.warning("[chat] correction extracted: %s", correction)

            history.append({"role": "user", "text": user_text})
            history.append({"role": "assistant", "text": body})
            course_turns += 1
            if len(history) > history_limit:
                del history[: len(history) - history_limit]

            if websocket.client_state == WebSocketState.CONNECTED:
                try:
                    await websocket.send_json({"type": "thinking_done"})
                except Exception:
                    pass
                payload = {
                    "type": "text",
                    "role": "tutor",
                    "text": body,
                    "correction": correction,
                }
                if correction:
                    payload["correction_original"] = user_text
                await websocket.send_json(payload)
            logger.warning("[chat] tutor: %s", body[:120])
    except WebSocketDisconnect:
        pass
    except Exception as exc:
        logger.error("[chat] ошибка в цикле: %s", exc, exc_info=True)
    finally:
        if limits_ctx is not None:
            presence.clear(limits_ctx.user_db_id)
        if watchdog and not watchdog.done():
            watchdog.cancel()
            try:
                await watchdog
            except asyncio.CancelledError:
                pass
        duration_sec = int(asyncio.get_event_loop().time() - chat_session_start)
        await _finish_course_usage(limits_ctx, duration_sec)
        if chat_session_db_id is not None:
            try:
                from .db import Repo, db_session
                async with db_session() as db:
                    await Repo(db).close_session(
                        session_id=chat_session_db_id,
                        used_seconds=duration_sec,
                    )
                    from . import learning_modules as course
                    await course.conversation_closed(db,limits_ctx.user_db_id,
                        websocket.query_params.get('learning_lesson_id'),chat_session_db_id,history,duration_sec,user_turns=course_turns)
            except Exception as exc:
                logger.warning("[chat] close_session failed: %r", exc)
        asyncio.create_task(_bump_streak_after_session(
            limits_ctx=limits_ctx,
            duration_sec=duration_sec,
            role=session_settings.role,
        ))
        asyncio.create_task(_capture_session_recap_hook(
            limits_ctx=limits_ctx, history=list(history), duration_sec=duration_sec,
        ))
        if limits_ctx is not None:
            asyncio.create_task(_check_achievements_hook(
                user_db_id=limits_ctx.user_db_id,
                user_tg_id=limits_ctx.tg_id,
            ))
        logger.warning("[chat] сессия завершена для %s (%dс)", websocket.client, duration_sec)


# ─── Оркестратор WebSocket-сессии ─────────────────────────────────────────────

async def run_voice_session(websocket: WebSocket, limits_ctx=None) -> None:
    """
    Основной цикл голосового диалога.

    Протокол WebSocket:
      Клиент → PCM 16kHz 16-bit LE mono (binary frames)
      Сервер → JSON {"type":"text","role":"user"|"tutor","text":"..."}
      Сервер → PCM 24kHz 16-bit LE mono (binary frames)
    """
    logger.warning("[voice] run_voice_session старт")

    # Настройки сессии (уровень, роль, длина, исправления) — из query-параметров WS.
    session_settings = SessionSettings.from_query(dict(websocket.query_params))
    lesson_key=websocket.query_params.get('learning_lesson_id')
    if lesson_key:
        if limits_ctx is None:
            await websocket.close(code=4001,reason='Course authentication required')
            return
        from .db import db_session
        from . import learning_modules as course
        try:
            async with db_session() as db:
                guided=await course.require(db,limits_ctx.user_db_id,lesson_key,'conversation')
                session_settings.level=guided.level
                session_settings.role='language_partner'
                session_settings.role_custom=''
                session_settings.lesson_context=course.teaching_context(guided)
                websocket.state.learning_history=course.result(guided,'conversation').get('history',[])
                websocket.state.learning_turns=course.result(guided,'conversation').get('turns',0)
        except Exception:
            await websocket.close(code=4009,reason='Course stage unavailable')
            return

    # Контекст учащегося (recent_vocab + recent_mistakes за неделю)
    # и onboarding-цель — best-effort. Если БД нет / запрос упал —
    # сессия идёт без подмеса.
    learner_context, learning_goal = await _load_learner_context(limits_ctx)
    system_prompt = build_system_prompt(
        session_settings,
        learner_context=learner_context,
        learning_goal=learning_goal,
    )
    logger.warning(
        "[voice] настройки: level=%s role=%s length=%s corrections=%s mode=%s%s",
        session_settings.level,
        session_settings.role,
        session_settings.length,
        session_settings.corrections,
        session_settings.mode,
        f" custom={session_settings.role_custom!r}"
        if session_settings.role == "custom"
        else "",
    )

    # LLM нужен в любом режиме.
    try:
        routes = await ai_routes.providers()
        llm = get_llm_provider(routes["speaking_llm"] == "polza")
    except Exception as exc:
        logger.error("Не удалось создать LLM-провайдера: %s", exc)
        await websocket.close(code=1011, reason="Server misconfiguration: LLM provider")
        return

    # Чисто текстовый режим — передаём управление отдельному хэндлеру без STT/TTS.
    if session_settings.mode == "chat":
        await _run_chat_session(
            websocket=websocket,
            llm=llm,
            system_prompt=system_prompt,
            session_settings=session_settings,
            limits_ctx=limits_ctx,
        )
        return

    # Голосовой режим — нужны STT и TTS.
    try:
        # Принудительно английский: бот для практики английского,
        # автодетект пускает в LLM русскую речь — это ломает сценарий.
        stt = get_stt_provider(language="en", external=routes["speaking_stt"] == "polza")
    except Exception as exc:
        logger.error("Не удалось создать STT-провайдера: %s", exc)
        await websocket.close(code=1011, reason="Server misconfiguration: STT provider")
        return

    try:
        tts = get_tts_provider(external=routes["speaking_tts"] == "polza")
    except Exception as exc:
        logger.error("Не удалось создать TTS-провайдера: %s", exc)
        await websocket.close(code=1011, reason="Server misconfiguration: TTS provider")
        return

    # Общая очередь событий для STT: audio-чанки + eou-маркеры от клиента.
    # Порядок важен: eou должен прийти после всех audio-чанков текущей фразы.
    # Каждый чанк = 20мс PCM @ 16kHz (= 50 чанков/сек). 4096 ≈ 80 сек запаса.
    stt_queue: asyncio.Queue[Optional[dict]] = asyncio.Queue(maxsize=4096)
    stt_dropped_audio = 0  # счётчик дропнутых аудио-чанков (диагностика)
    history: list[dict] = list(getattr(websocket.state,'learning_history',[]))
    course_turns = getattr(websocket.state, 'learning_turns', 0)
    history_limit = 40 if session_settings.lesson_context else MAX_HISTORY_TURNS * 2
    # Буфер финалов, пришедших между EOU — соберём их в одну реплику.
    pending_finals: list[str] = []

    # Barge-in: фронт жмёт push-to-talk пока тьютор говорит → шлёт
    # {"type":"interrupt"}. receive_from_client ставит event, а LLM-stream
    # / tts_worker / _send_tts_to_ws его проверяют и завершаются. Каждый
    # новый user-turn в handle_user_utterance начинает с .clear().
    interrupt_event: asyncio.Event = asyncio.Event()

    # ─── Приветственное сообщение репетитора ───────────────────────
    # Сразу после подключения приглашаем пользователя заговорить — чтобы было понятно,
    # что бот готов, и сессия не выглядела «зависшей» при молчании.
    greeting = build_greeting(session_settings, history)
    try:
        if websocket.client_state == WebSocketState.CONNECTED:
            await websocket.send_json({
                "type": "text",
                "role": "tutor",
                "text": greeting,
            })
            # Озвучиваем приветствие в фоне — не блокируем STT-пайплайн
            asyncio.create_task(_send_tts_to_ws(websocket, tts, greeting))
            # Добавляем приветствие в историю, чтобы LLM видел контекст
            if not history or history[-1] != {"role": "assistant", "text": greeting}:
                history.append({"role": "assistant", "text": greeting})
    except Exception as exc:
        logger.warning("Не удалось отправить приветствие: %s", exc)

    async def receive_from_client() -> None:
        """Фоновая задача: читаем сообщения от клиента.

        Бинарные фреймы → PCM-чанки (kind=audio).
        JSON-фреймы: {"type":"eou"} → явный end-of-utterance (kind=eou).
        """
        try:
            while True:
                msg = await websocket.receive()
                if msg.get("type") == "websocket.disconnect":
                    break
                if "bytes" in msg and msg["bytes"]:
                    nonlocal stt_dropped_audio
                    audio_event = {"kind": "audio", "data": msg["bytes"]}
                    try:
                        stt_queue.put_nowait(audio_event)
                    except asyncio.QueueFull:
                        # Drop-oldest: освобождаем место сбрасывая самый старый audio-чанк.
                        # EOU/None класть в очередь может только эта же корутина — и только
                        # после audio. Значит на голове очереди всегда audio, безопасно.
                        try:
                            dropped = stt_queue.get_nowait()
                            if dropped is None or dropped.get("kind") != "audio":
                                # Защита от гонок: если наверху всё-таки не audio — вернём.
                                await stt_queue.put(dropped)
                            else:
                                stt_dropped_audio += 1
                                stt_queue.put_nowait(audio_event)
                        except asyncio.QueueEmpty:
                            pass
                        if stt_dropped_audio and stt_dropped_audio % 50 == 1:
                            logger.warning(
                                "[STT] дропнуто audio-чанков: %d (queue=%d/%d)",
                                stt_dropped_audio,
                                stt_queue.qsize(),
                                stt_queue.maxsize,
                            )
                elif "text" in msg and msg["text"]:
                    # Контрольный JSON-фрейм от клиента
                    try:
                        ctrl = json.loads(msg["text"])
                    except Exception:
                        logger.debug("Непарсимый text-фрейм: %r", msg["text"][:120])
                        continue
                    if ctrl.get("type") == "eou":
                        logger.warning("[WS] EOU от клиента")
                        await stt_queue.put({"kind": "eou"})
                    elif ctrl.get("type") == "interrupt":
                        logger.warning("[WS] interrupt от клиента")
                        interrupt_event.set()
                        # ack — фронт сразу откроет audio gate для нового ответа.
                        try:
                            await websocket.send_json({"type": "interrupt_ack"})
                        except Exception:
                            pass
        except WebSocketDisconnect:
            pass
        except Exception as exc:
            logger.error("Ошибка в receive_from_client: %s", exc, exc_info=True)
        finally:
            # Сигнал полного завершения сессии для STT
            await stt_queue.put(None)

    async def send_tts(text: str) -> None:
        """Синтезирует текст и отправляет PCM в WebSocket."""
        await _send_tts_to_ws(websocket, tts, text, interrupt_event=interrupt_event)

    async def handle_user_utterance(text: str) -> None:
        """Для готовой реплики пользователя: LLM в ответ и озвучка."""
        nonlocal course_turns
        # Каждый новый user-turn — чистый флаг прерывания.
        interrupt_event.clear()
        # Language guard: если Whisper всё же распознал кириллицу —
        # не отдаём в LLM, но показываем всплывающую подсказку на английском.
        if _is_russian_utterance(text):
            logger.warning("[lang-guard] дропаем русскую реплику: %r", text[:120])
            if websocket.client_state == WebSocketState.CONNECTED:
                # Показываем, что услышал — для обратной связи (как и обычно).
                await websocket.send_json({
                    "type": "text",
                    "role": "user",
                    "text": text,
                })
                # Реплику тьютора на английском — без LLM, фиксированную.
                await websocket.send_json({
                    "type": "text",
                    "role": "tutor",
                    "text": RUSSIAN_REMINDER_EN,
                })
            # Историю не трогаем — LLM не должен видеть русскую реплику в контексте.
            await send_tts(RUSSIAN_REMINDER_EN)
            return

        if websocket.client_state == WebSocketState.CONNECTED:
            await websocket.send_json({
                "type": "text",
                "role": "user",
                "text": text,
            })

        # Streaming LLM → TTS по предложениям.
        # ─────────────────────────────────────────────────────────────
        # Запускаем фоновый TTS-worker, который последовательно
        # синтезирует предложения из очереди. Параллельно собираем
        # токены LLM в sentence_buffer; на каждой границе (.!? или \n)
        # передаём готовое предложение в очередь. Это сокращает latency
        # «EOU → первый звук тьютора» с ~2.5 до ~0.8 сек.
        sentence_queue: asyncio.Queue[Optional[str]] = asyncio.Queue()

        async def tts_worker() -> None:
            while True:
                sentence = await sentence_queue.get()
                if sentence is None:
                    return
                if interrupt_event.is_set():
                    # Barge-in: дальнейшие предложения не озвучиваем.
                    continue
                if not sentence.strip():
                    continue
                try:
                    await _send_tts_to_ws(
                        websocket, tts, sentence, interrupt_event=interrupt_event
                    )
                except Exception as exc:
                    logger.error("[TTS] worker error: %s", exc)

        worker_task = asyncio.create_task(tts_worker())

        full_reply = ""
        # Буфер «головы» ответа до момента, когда понятно: с Correction: или без.
        head_resolved = False
        # Если correction есть — собираем body отдельно и стримим только его.
        sentence_buffer = ""
        correction_text: Optional[str] = None
        timed_out = False
        # Флаг — отправили ли уже хотя бы одно предложение в TTS. Нужен для
        # минимального размера первого куска (см. ниже).
        first_chunk_sent = False

        try:
            stream = llm.stream(
                user_text=text,
                history=history,
                system_prompt=system_prompt,
            )
            timeout = app_settings.LLM_TIMEOUT_SEC
            deadline = asyncio.get_event_loop().time() + (timeout or 60)
            async for delta in stream:
                if interrupt_event.is_set():
                    logger.warning("[voice] LLM stream прерван (barge-in) после %d символов",
                                   len(full_reply))
                    break
                if timeout and asyncio.get_event_loop().time() > deadline:
                    timed_out = True
                    logger.error("[voice] LLM stream timeout %dс", timeout)
                    break
                full_reply += delta
                if not head_resolved:
                    # До этого момента ничего не отправляем в TTS.
                    if _starts_with_correction(full_reply):
                        # Ждём конец Correction-строки (\n\n) — потом
                        # отрезаем correction и стартуем стрим body.
                        corr, body_head = _try_extract_streaming_correction(full_reply)
                        if corr is not None:
                            correction_text = corr
                            sentence_buffer = body_head or ""
                            head_resolved = True
                        # иначе ждём дальше
                    elif len(full_reply) >= _CORRECTION_DETECT_HEAD:
                        # 20+ символов накопилось без префикса "Correction:" —
                        # точно нет. Стартуем стрим с full_reply.
                        sentence_buffer = full_reply
                        head_resolved = True
                    # иначе — ждём ещё несколько токенов чтобы решить
                else:
                    sentence_buffer += delta

                if head_resolved:
                    # Извлекаем все полные предложения, какие есть в буфере.
                    while True:
                        cut = _next_tts_boundary(sentence_buffer, first_chunk_sent)
                        if not cut:
                            break
                        sentence = sentence_buffer[:cut].strip()
                        sentence_buffer = sentence_buffer[cut:]
                        if sentence:
                            await sentence_queue.put(sentence)
                            first_chunk_sent = True
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.error("[voice] LLM stream сбой: %s", exc, exc_info=True)

        # Конец LLM-стрима (или таймаут / ошибка).
        if timed_out and not full_reply.strip():
            # Полный фейл — даём fallback в TTS.
            full_reply = LLM_TIMEOUT_FALLBACK_EN
            sentence_buffer = LLM_TIMEOUT_FALLBACK_EN
            head_resolved = True

        if not head_resolved:
            # LLM выдал слишком мало (< 20 символов) и закончил —
            # это весь ответ, стримить нечего, просто отдаём.
            if _starts_with_correction(full_reply):
                # Используем финальный _split_correction, body тут уже точно
                # есть (или нет — тогда отправим всё как есть).
                corr, body = _split_correction(full_reply)
                correction_text = corr
                sentence_buffer = body if corr else full_reply
            else:
                sentence_buffer = full_reply
            head_resolved = True

        # Отдаём остаток (последнее предложение без точки в конце).
        if sentence_buffer.strip():
            await sentence_queue.put(sentence_buffer.strip())

        # Сигнал worker'у завершиться и дождаться TTS всех предложений.
        await sentence_queue.put(None)
        try:
            await worker_task
        except Exception as exc:
            logger.warning("[TTS] worker exited with: %s", exc)

        # Финальный текст для UI и истории. Для надёжности применяем
        # _split_correction ещё раз к полному reply (стримовое решение
        # могло пропустить trailing whitespace).
        logger.warning("[voice] llm_reply_raw: %s", (full_reply or "")[:200])
        correction_final, body_final = _split_correction(full_reply)
        # Если в стриминге нашли correction — он точнее (учитывался по мере
        # появления \n\n), используем его. Иначе берём финальный.
        if correction_text:
            correction_final = correction_text
        if not body_final:
            body_final = full_reply
        if correction_final:
            logger.warning("[voice] correction extracted: %s", correction_final)

        history.append({"role": "user", "text": text})
        history.append({"role": "assistant", "text": body_final})
        course_turns += 1
        if len(history) > history_limit:
            del history[: len(history) - history_limit]

        if websocket.client_state == WebSocketState.CONNECTED:
            payload = {
                "type": "text",
                "role": "tutor",
                "text": body_final,
                "correction": correction_final,
            }
            # Если есть correction — прикрепляем оригинальную user-фразу,
            # чтобы фронт мог отрисовать word-diff (что юзер сказал vs
            # как правильно) и кнопку «🤔 почему».
            if correction_final:
                payload["correction_original"] = text
            await websocket.send_json(payload)

    async def process_stt() -> None:
        """
        Внешний цикл диалога: на каждую фразу открываем новую STT-сессию.

        Перекладываем события из общей очереди в локальную (на одну фразу) и
        запускаем stt.stream() для каждой.
        """
        try:
            while True:
                # Ждём первое аудио-событие текущей фразы.
                # None в очереди значит WS закрылся — выходим.
                first = await stt_queue.get()
                if first is None:
                    logger.info("[STT] WS закрыт, выходим из process_stt")
                    return
                if first.get("kind") == "eou":
                    # EOU без начавшейся фразы (но трек был mute'нут) — игнорируем.
                    logger.info("[STT] EOU без аудио — пропускаем")
                    continue

                # Локальная очередь на одну фразу. Сразу кладём в неё первый чанк.
                utter_queue: asyncio.Queue[Optional[dict]] = asyncio.Queue()
                await utter_queue.put(first)
                pending_finals.clear()
                eou_seen = False

                async def pump_to_utter() -> None:
                    """Перекладываем события из глобальной очереди в локальную, пока не Eou/None."""
                    nonlocal eou_seen
                    while True:
                        ev = await stt_queue.get()
                        if ev is None:
                            # Конец всей сессии
                            await utter_queue.put(None)
                            return
                        await utter_queue.put(ev)
                        if ev.get("kind") == "eou":
                            eou_seen = True
                            return

                pump_task = asyncio.create_task(pump_to_utter(), name="pump_to_utter")

                try:
                    async for kind, text in stt.stream(utter_queue):
                        if kind == "final" and text:
                            pending_finals.append(text)
                        elif kind == "refine" and text:
                            if pending_finals:
                                pending_finals[-1] = text
                            else:
                                pending_finals.append(text)
                        elif kind == "eou":
                            # STT-сервер подтвердил EOU — стрим сейчас закроется
                            pass
                except Exception as exc:
                    logger.error("[STT] stream error: %s", exc, exc_info=True)
                finally:
                    # Если stt.stream закончился раньше, чем pump_task, останавливаем pump
                    if not pump_task.done():
                        pump_task.cancel()
                        try:
                            await pump_task
                        except (asyncio.CancelledError, Exception):
                            pass

                utterance = " ".join(s.strip() for s in pending_finals if s.strip()).strip()
                pending_finals.clear()
                if not utterance:
                    logger.warning("[STT] фраза пустая после EOU — пропускаем")
                    if not eou_seen:
                        # pump завершился по None (WS закрыт) — выходим из внешнего цикла
                        return
                    continue

                logger.warning("[STT] user utterance: %s", utterance)
                try:
                    await handle_user_utterance(utterance)
                except Exception as exc:
                    logger.error("[pipeline] handle_user_utterance упал: %s", exc, exc_info=True)

                if not eou_seen:
                    # pump вышел по None (WS закрылся) — больше фраз не будет
                    return
        except Exception as exc:
            logger.error("Ошибка в process_stt: %s", exc, exc_info=True)

    # Запускаем три корутины параллельно: приём, обработка, и watchdog лимитов
    recv_task = asyncio.create_task(receive_from_client(), name="recv_from_client")
    proc_task = asyncio.create_task(process_stt(), name="process_stt")
    watchdog_task: Optional[asyncio.Task] = (
        asyncio.create_task(
            _usage_watchdog(
                websocket, limits_ctx,
                presence_user_id=limits_ctx.user_db_id,
            ),
            name="usage_watchdog",
        )
        if limits_ctx is not None
        else None
    )

    # Онлайн-присутствие для админки.
    if limits_ctx is not None:
        presence.mark(
            limits_ctx.user_db_id,
            mode="voice",
            level=session_settings.level,
            role=session_settings.role,
            ttl=PRESENCE_WS_TTL,
        )

    session_start = asyncio.get_event_loop().time()
    # Открываем запись сессии в БД — нужна для админ-вкладки «Сессии» и
    # для будущей analytics. Best-effort: если БД упала, voice продолжает.
    session_db_id: Optional[int] = None
    if limits_ctx is not None:
        try:
            from .db import Repo, db_session
            async with db_session() as db:
                from . import learning_modules as course
                await course.require(db,limits_ctx.user_db_id,websocket.query_params.get('learning_lesson_id'),'conversation')
                repo = Repo(db)
                row = await repo.open_session(
                    user_id=limits_ctx.user_db_id,
                    mode="voice",
                    level=session_settings.level,
                    role=session_settings.role,
                    mytracker_instance_id=websocket.query_params.get("mt_iid"),
                    learning_lesson_id=websocket.query_params.get('learning_lesson_id'),
                )
                session_db_id = int(row.id)
                await course.conversation_open(db,limits_ctx.user_db_id,
                    websocket.query_params.get('learning_lesson_id'),row)
                if getattr(limits_ctx, 'lesson_id', None):
                    limits_ctx.activity_id = session_db_id
        except Exception as exc:
            logger.warning("[voice] open_session failed: %r", exc)
    try:
        wait_set = {recv_task, proc_task}
        if watchdog_task is not None:
            wait_set.add(watchdog_task)
        # Ждём, пока любая из задач не завершится (обычно — disconnect или
        # лимит-watchdog при превышении).
        done, pending = await asyncio.wait(
            wait_set,
            return_when=asyncio.FIRST_COMPLETED,
        )
        for task in pending:
            task.cancel()
        # Даём им завершиться корректно
        await asyncio.gather(*pending, return_exceptions=True)
    finally:
        if limits_ctx is not None:
            presence.clear(limits_ctx.user_db_id)
        duration_sec = int(asyncio.get_event_loop().time() - session_start)
        await _finish_course_usage(limits_ctx, duration_sec)
        # Закрываем запись сессии в БД (если открылась).
        if session_db_id is not None:
            try:
                from .db import Repo, db_session
                async with db_session() as db:
                    await Repo(db).close_session(
                        session_id=session_db_id,
                        used_seconds=duration_sec,
                    )
                    from . import learning_modules as course
                    await course.conversation_closed(db,limits_ctx.user_db_id,
                        websocket.query_params.get('learning_lesson_id'),session_db_id,history,duration_sec,user_turns=course_turns)
            except Exception as exc:
                logger.warning("[voice] close_session failed: %r", exc)
        # Streak: фиксируем сегодняшнюю практику + последнюю роль.
        asyncio.create_task(_bump_streak_after_session(
            limits_ctx=limits_ctx,
            duration_sec=duration_sec,
            role=session_settings.role,
        ))
        # Recap: vocabulary + mistakes из транскрипта (LLM-анализ).
        asyncio.create_task(_capture_session_recap_hook(
            limits_ctx=limits_ctx, history=list(history), duration_sec=duration_sec,
        ))
        # Achievements: после streak/recap проверяем новые медали.
        if limits_ctx is not None:
            asyncio.create_task(_check_achievements_hook(
                user_db_id=limits_ctx.user_db_id,
                user_tg_id=limits_ctx.tg_id,
            ))
        logger.warning("[voice] сессия завершена для %s (%dс)", websocket.client, duration_sec)


# ─── Hook после сессии: streak + recap ────────────────────────────────

# Минимальная длительность сессии, чтобы засчитать день для стрика.
# Защищает от накрутки секундными подключениями.
STREAK_MIN_DURATION_SEC = 30

# Минимальная длительность сессии для recap-захвата (LLM-анализ дороже стоит).
RECAP_MIN_DURATION_SEC = 60


async def _capture_session_recap_hook(*, limits_ctx, history: list[dict], duration_sec: int) -> None:
    """LLM-анализ транскрипта → user_vocabulary + user_mistakes.
    Best-effort, никогда не пробрасывает исключения."""
    if limits_ctx is None or duration_sec < RECAP_MIN_DURATION_SEC:
        return
    if not history:
        return
    try:
        from . import session_recap
        from .db import db_session
    except Exception as exc:
        logger.warning("[voice][recap] не могу импортировать: %s", exc)
        return
    try:
        async with db_session() as session:
            await session_recap.capture_session_recap(
                session,
                user_db_id=limits_ctx.user_db_id,
                history=list(history),
            )
            await session.commit()
    except Exception as exc:
        logger.warning("[voice][recap] capture failed: %s", exc)


async def _check_achievements_hook(*, user_db_id: int, user_tg_id: int) -> None:
    """Async fire-and-forget: после сессии проверяет новые медали.

    На каждую выданную — push в TG через bot helper. Если бот недоступен
    (нет BOT_TOKEN), медаль всё равно сохраняется в БД, юзер увидит её
    в mini-app на экране «Мой прогресс».
    """
    import httpx as _httpx
    # Один клиент на серию push'ей одной сессии — обычно 1-2 медали.
    _client: Optional[_httpx.AsyncClient] = None
    try:
        from .achievements import check_and_award
        from .db import Repo, db_session

        async def notifier(ach) -> None:
            nonlocal _client
            try:
                from . import broadcast as broadcast_mod
                if _client is None:
                    _client = _httpx.AsyncClient(timeout=10.0)
                text = (
                    f"{ach.icon} Новая медаль: {ach.title_ru}\n"
                    f"{ach.description_ru}"
                )
                await broadcast_mod.send_message_to_tg(_client, user_tg_id, text)
            except Exception as exc:
                logger.warning("[achievements] tg push failed: %r", exc)

        async with db_session() as session:
            new_medals = await check_and_award(
                Repo(session), user_db_id, notifier=notifier,
            )
            await session.commit()
        if new_medals:
            logger.warning(
                "[achievements] user_db_id=%s awarded %d: %s",
                user_db_id, len(new_medals),
                ",".join(a.key for a in new_medals),
            )
    except Exception as exc:
        logger.warning("[achievements] check_and_award failed: %r", exc)
    finally:
        if _client is not None:
            try:
                await _client.aclose()
            except Exception:
                pass


async def _bump_streak_after_session(
    *, limits_ctx, duration_sec: int, role: Optional[str] = None,
) -> None:
    """Зафиксировать сегодняшнюю практику и обновить стрик. Вызывается
    из finally в run_voice_session / _run_chat_session.

    `role` — роль из SessionSettings.role; записывается в users.last_session_role
    как исторический след (раньше использовалось для выдачи role-квестов).

    Тихо завершается, если:
      - limits_ctx None (нет привязки к юзеру в БД);
      - сессия была короче STREAK_MIN_DURATION_SEC;
      - БД недоступна.
    """
    if limits_ctx is None:
        return
    if duration_sec < STREAK_MIN_DURATION_SEC:
        return
    try:
        from .db import Repo, db_session
    except Exception as exc:
        logger.warning("[voice][streak] не могу импортировать БД: %s", exc)
        return
    try:
        async with db_session() as session:
            repo = Repo(session)
            current, best = await repo.bump_streak(
                limits_ctx.user_db_id, role=role,
            )
            await session.commit()
        logger.info(
            "[voice][streak] user_db_id=%s streak=%d best=%d role=%s",
            limits_ctx.user_db_id, current, best, role,
        )
    except Exception as exc:
        logger.warning("[voice][streak] bump failed: %s", exc)
