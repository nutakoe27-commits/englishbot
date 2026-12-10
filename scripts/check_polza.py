"""Run inside the deployed backend. One paid synthetic turn, independent of live routing."""
import asyncio
import subprocess
from time import monotonic

from app.llm_providers import get_llm_provider
from app.stt_providers import get_stt_provider
from app.tts_providers import get_tts_provider


async def main():
    started = monotonic()
    pcm = bytearray()
    async for chunk in get_tts_provider(external=True).synthesize("Today we are learning English together."):
        pcm.extend(chunk)
    if not pcm:
        raise RuntimeError("Empty speech")
    print(f"TTS: {len(pcm)/48000:.2f} seconds of speech in {monotonic()-started:.2f} s", flush=True)
    audio = subprocess.run(
        ["ffmpeg", "-v", "error", "-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0",
         "-f", "s16le", "-ar", "16000", "pipe:1"], input=pcm, capture_output=True, check=True, timeout=10,
    ).stdout
    queue = asyncio.Queue()
    queue.put_nowait({"kind": "audio", "data": audio})
    queue.put_nowait({"kind": "eou"})
    started = monotonic()
    text = ""
    async for kind, value in get_stt_provider("en", external=True).stream(queue):
        if kind == "final":
            text = value
    if not text:
        raise RuntimeError("Empty transcript")
    print(f"STT: {text} ({monotonic()-started:.2f} s)", flush=True)
    started = monotonic()
    reply = ""
    async for delta in get_llm_provider(external=True).stream(text, [], "Reply in one short English sentence."):
        if not reply:
            print(f"LLM first text: {monotonic()-started:.2f} s", flush=True)
        reply += delta
    if not reply.strip():
        raise RuntimeError("Empty reply")
    print(reply)


asyncio.run(asyncio.wait_for(main(), timeout=150))
