"""Probe paid Polza services using synthetic data, independently of live routing."""
import argparse
import asyncio
import subprocess
import re
from time import monotonic

import httpx

from app.config import settings
from app.llm_providers import get_llm_provider
from app.stt_providers import get_stt_provider
from app.tts_providers import get_tts_provider

PHRASE = "Today we are learning English together."


async def probe(label, operation):
    started = monotonic()
    try:
        value = await asyncio.wait_for(operation, timeout=90)
    except httpx.HTTPStatusError as exc:
        response = exc.response
        try:
            payload = response.json()
        except ValueError:
            payload = {}
        error = payload.get("error", payload) if isinstance(payload, dict) else {}
        if isinstance(error, dict):
            detail = " ".join(str(error.get(k) or "") for k in ("code", "message")).strip()
        else:
            detail = str(error)
        key = settings.POLZA_API_KEY
        if key and key.get_secret_value():
            detail = detail.replace(key.get_secret_value(), "[redacted]")
        print(f"{label}: HTTP {response.status_code} {detail[:300]}", flush=True)
    except Exception as exc:
        print(f"{label}: {type(exc).__name__}", flush=True)
    else:
        print(f"{label}: OK ({monotonic()-started:.2f} s)", flush=True)
        return value


async def chat():
    reply = ""
    async for delta in get_llm_provider(external=True).stream(PHRASE, [], "Reply in one short English sentence."):
        reply += delta
    if not reply.strip():
        raise ValueError("Empty reply")
    return reply


async def speech(external):
    audio = bytearray()
    async for chunk in get_tts_provider(external=external).synthesize(PHRASE):
        audio.extend(chunk)
    if not audio:
        raise ValueError("Empty speech")
    return audio


def decode_pcm(arguments, audio=None):
    return subprocess.run(
        ["ffmpeg", "-v", "error", *arguments, "-f", "s16le", "-ar", "16000", "-ac", "1", "pipe:1"],
        input=audio, capture_output=True, check=True, timeout=15,
    ).stdout


async def transcribe(pcm, external=True):
    queue = asyncio.Queue()
    queue.put_nowait({"kind": "audio", "data": pcm})
    queue.put_nowait({"kind": "eou"})
    async for kind, value in get_stt_provider("en", external=external).stream(queue):
        if kind == "final" and value.strip():
            return value
    raise ValueError("Empty transcript")


async def gemini_lite_model():
    async with httpx.AsyncClient(timeout=15) as client:
        response = await client.get(settings.POLZA_BASE_URL.rstrip("/") + "/models")
        response.raise_for_status()
    candidates = []
    for row in response.json()["data"]:
        label = re.sub(r"[^a-z0-9]", "", (row.get("name", "") + row["id"]).lower())
        if row["id"].startswith("google/") and "gemini38flashlitetts" in label:
            candidates.append(row["id"])
    if len(candidates) != 1:
        raise SystemExit(f"Expected one Gemini 3.8 Flash Lite TTS model. Matches: {candidates}")
    return candidates[0]


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--compare-stt", metavar="FILE", help="Send this recording to local STT and Polza")
    parser.add_argument("--tts-only", action="store_true", help="One short external synthesis, no LLM or STT")
    parser.add_argument("--gemini-lite", action="store_true", help="Find Gemini Flash Lite TTS in the catalog and test Kore")
    args = parser.parse_args()
    if args.gemini_lite:
        settings.POLZA_TTS_MODEL = await gemini_lite_model()
        settings.POLZA_TTS_VOICE = "Kore"
        print(f"Testing {settings.POLZA_TTS_MODEL} with Kore", flush=True)
        args.tts_only = True
    if args.tts_only:
        provider = get_tts_provider(external=True)
        async def check_audio():
            size = sum([len(chunk) async for chunk in provider.synthesize(PHRASE)])
            if not size:
                raise ValueError("Empty audio")
            print(f"{provider.model}, {provider.voice}: {size / 48000:.2f} seconds of audio")
            return size
        return 0 if await probe("External TTS", check_audio()) else 1
    if args.compare_stt:
        pcm = decode_pcm(["-i", args.compare_stt, "-t", "60"])
        success = True
        for label, external in [("Local Whisper", False), (settings.POLZA_STT_MODEL, True)]:
            text = await probe(label, transcribe(pcm, external))
            if text:
                print(f"Transcript: {text}", flush=True)
            else:
                success = False
        return 0 if success else 1

    reply = await probe(f"LLM {settings.POLZA_LLM_MODEL}", chat())
    audio = await probe(f"TTS {settings.POLZA_TTS_MODEL} ({settings.POLZA_TTS_VOICE})", speech(True))
    sample = audio
    if not sample and settings.KOKORO_TTS_URL:
        sample = await probe("Kokoro (test input for STT)", speech(False))
    text = None
    if sample:
        text = await probe(f"STT {settings.POLZA_STT_MODEL}", transcribe(decode_pcm(["-f", "s16le", "-ar", "24000", "-ac", "1", "-i", "pipe:0"], sample)))
        if text:
            print(f"Transcript: {text}", flush=True)
    else:
        print("STT: skipped (no speech sample)", flush=True)
    return 0 if reply and audio and text else 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
