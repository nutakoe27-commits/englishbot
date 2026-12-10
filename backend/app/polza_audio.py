"""OpenAI-compatible speech transport. The application uses mono signed 16-bit PCM."""
import asyncio
import base64
import io
import logging
import wave
from textwrap import wrap

import httpx

from . import ai_routes
from .config import settings


class PolzaSTT:
    def __init__(self, language):
        self.language = language

    async def stream(self, queue):
        from .tts_providers import wrap_pcm_to_wav

        audio = bytearray()
        while True:
            event = await queue.get()
            if event is None:
                return
            if event["kind"] == "eou":
                break
            if event["kind"] == "audio":
                audio.extend(event["data"])
                if len(audio) > 10 * 1024 * 1024:
                    raise ValueError("Voice recording too long")
        if audio:
            fields = {"model": settings.POLZA_STT_MODEL}
            wav = wrap_pcm_to_wav(bytes(audio), 16000)
            fields["file"] = "data:audio/wav;base64," + base64.b64encode(wav).decode("ascii")
            if self.language:
                fields["language"] = self.language
            async with httpx.AsyncClient(timeout=60) as client:
                response = await client.post(
                    settings.POLZA_BASE_URL.rstrip("/") + "/audio/transcriptions",
                    headers={"Authorization": f"Bearer {ai_routes.api_key()}"}, json=fields,
                )
                response.raise_for_status()
                text = response.json()["text"].strip()
                if text:
                    yield "final", text
        yield "eou", ""


async def speech_pcm(response, speed=1.0):
    """Normalize a JSON/base64 or binary speech response to the player's format."""
    if response.headers.get("content-type", "").split(";")[0].strip().lower() == "application/json":
        encoded = response.json()["audio"]
        if encoded.startswith("data:"):
            encoded = encoded.split(",", 1)[1]
        audio = base64.b64decode(encoded, validate=True)
    else:
        audio = response.content

    if audio[:4] == b"RIFF" and audio[8:12] == b"WAVE":
        try:
            with wave.open(io.BytesIO(audio)) as source:
                if speed == 1 and (source.getnchannels(), source.getsampwidth(), source.getframerate()) == (1, 2, 24000):
                    pcm = source.readframes(source.getnframes())
                    if not pcm:
                        raise ValueError("Empty WAV from Polza")
                    return pcm
        except wave.Error:
            pass  # ffmpeg also supports extensible and floating-point WAV.
        container = "wav"
    elif audio.startswith(b"ID3") or (len(audio) >= 2 and audio[0] == 255 and audio[1] & 224 == 224):
        container = "mp3"
    else:
        raise ValueError("Unrecognized speech audio from Polza")

    process = await asyncio.create_subprocess_exec(
        "ffmpeg", "-v", "error", "-protocol_whitelist", "pipe", "-f", container, "-i", "pipe:0",
        *(["-af", f"atempo={float(speed)}"] if speed != 1 else []),
        "-f", "s16le", "-ac", "1", "-ar", "24000", "pipe:1",
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        pcm, _ = await asyncio.wait_for(process.communicate(audio), 30)
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    if process.returncode or not pcm:
        raise ValueError("Failed to decode Polza speech audio")
    return pcm


log = logging.getLogger(__name__)
ELEVEN_TURBO = "elevenlabs/text-to-speech-turbo-2-5"


class PolzaTTS:
    def __init__(self, speed):
        self.speed = speed
        self.model = settings.POLZA_TTS_MODEL
        self.voice = settings.POLZA_TTS_VOICE

    async def request_audio(self, client, part):
        payload = {"model": self.model, "voice": self.voice, "input": part, "speed": self.speed}
        if self.model.startswith("google/"):
            # Gemini voices use native pacing. Apply the learner's speed after decoding.
            payload.pop("speed")
            payload["response_format"] = "wav"
        elif self.model == ELEVEN_TURBO:
            payload.update(language_code="en", response_format="mp3")
        else:
            payload["response_format"] = "wav"
        response = await client.post(settings.POLZA_BASE_URL.rstrip("/") + "/audio/speech",
                                     headers={"Authorization": f"Bearer {ai_routes.api_key()}"}, json=payload)
        if response.is_error:
            log.warning("Polza TTS model=%s status=%s request_id=%s", self.model, response.status_code,
                        response.headers.get("x-request-id", "-"))
        return response

    async def synthesize(self, text):
        async with httpx.AsyncClient(timeout=120) as client:
            for part in wrap(text, width=3500):
                response = await self.request_audio(client, part)
                if response.status_code in (502, 503, 504) and self.model.startswith("openai/"):
                    # Only switch on an explicit upstream failure, before yielding this part.
                    self.model, self.voice = ELEVEN_TURBO, "Rachel"
                    response = await self.request_audio(client, part)
                response.raise_for_status()
                pcm = await speech_pcm(response, self.speed if self.model.startswith("google/") else 1.0)
                for offset in range(0, len(pcm), 8192):
                    yield pcm[offset:offset + 8192]
