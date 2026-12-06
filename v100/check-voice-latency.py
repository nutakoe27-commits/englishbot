"""Run from stdin inside englishbot-backend-1. One synthetic voice turn, no user data."""
import asyncio
import base64
import json
import logging
import subprocess
from time import monotonic

import websockets
from app.llm_providers import get_llm_provider
from app.stt_providers import get_stt_provider
from app.tts_providers import get_tts_provider
from app.tutor_prompt import SessionSettings, build_system_prompt


async def main():
    text = "Today we are learning English together."
    stage = "Kokoro"
    try:
        tts = get_tts_provider()
        audio = bytearray()
        start = monotonic()
        async for chunk in tts.synthesize(text):
            if not audio and chunk:
                print(f"Kokoro first audio: {monotonic()-start:.2f} s", flush=True)
            audio.extend(chunk)
        if not audio:
            raise ValueError("empty audio")
        print(f"Kokoro finished: {monotonic()-start:.2f} s for {len(audio)/48000:.2f} s of speech")
        pcm = subprocess.run(
            ["ffmpeg", "-v", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0",
             "-f", "s16le", "-ar", "16000", "-ac", "1", "pipe:1"],
            input=audio, capture_output=True, check=True, timeout=10,
        ).stdout
        stage = "Whisper"
        stt = get_stt_provider(language="en")
        async with websockets.connect(stt.url, open_timeout=5) as ws:
            await ws.send(json.dumps({"type":"config", "sample_rate":16000, "language":"en"}))
            if json.loads(await ws.recv()).get("type") != "ready":
                raise ValueError("missing ready")
            await ws.send(json.dumps({"type":"audio", "data":base64.b64encode(pcm).decode()}))
            start = monotonic()
            await ws.send('{"type":"eou"}')
            msg = json.loads(await ws.recv())
            if msg.get("type") != "final" or not msg.get("text"):
                raise ValueError("missing transcription")
            print(f"Whisper end of speech to final: {monotonic()-start:.2f} s", flush=True)
        stage = "Qwen"
        llm = get_llm_provider()
        prompt = build_system_prompt(SessionSettings())
        start = monotonic()
        count = 0
        async for delta in llm.stream(text, [], prompt):
            if not count and delta.strip():
                print(f"Qwen first text: {monotonic()-start:.2f} s", flush=True)
            count += len(delta.strip())
        if not count:
            raise ValueError("empty response")
        print(f"Qwen finished: {monotonic()-start:.2f} s")
    finally:
        if asyncio.current_task().cancelling():
            print(f"Timed out or interrupted during {stage}", flush=True)


logging.basicConfig(level=logging.ERROR)
asyncio.run(asyncio.wait_for(main(), timeout=120))
