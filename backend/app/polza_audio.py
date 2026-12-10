"""OpenAI-compatible speech transport. The application uses mono signed 16-bit PCM."""
import base64
import io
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


class PolzaTTS:
    def __init__(self, speed):
        self.speed = speed

    async def synthesize(self, text):
        async with httpx.AsyncClient(timeout=120) as client:
            for part in wrap(text, width=3500):
                payload = {"model": settings.POLZA_TTS_MODEL, "voice": settings.POLZA_TTS_VOICE,
                           "input": part, "speed": self.speed, "response_format": "wav"}
                response = await client.post(settings.POLZA_BASE_URL.rstrip("/") + "/audio/speech",
                                             headers={"Authorization": f"Bearer {ai_routes.api_key()}"}, json=payload)
                response.raise_for_status()
                wav = base64.b64decode(response.json()["audio"], validate=True)
                with wave.open(io.BytesIO(wav)) as source:
                    if (source.getnchannels(), source.getsampwidth(), source.getframerate()) != (1, 2, 24000):
                        raise ValueError("Expected mono 24 kHz 16-bit WAV from Polza")
                    while pcm := source.readframes(4096):
                        yield pcm
