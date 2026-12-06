"""WebSocket adapter for the Englishbot push-to-talk protocol."""
import asyncio
import base64
import binascii
import logging
import os
from contextlib import asynccontextmanager

import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from faster_whisper import WhisperModel

RATE = 16000
MAX_BYTES = 32 * 1024 * 1024
MODEL_NAME = os.getenv("WHISPER_MODEL", "large-v3-turbo")
BEAM_SIZE = int(os.getenv("WHISPER_BEAM_SIZE", "5"))
log = logging.getLogger("uvicorn.error")


def decode(model, audio, language, vad=True):
    samples = np.frombuffer(audio, dtype="<i2").astype(np.float32) / 32768
    segments, _ = model.transcribe(samples, language=language, beam_size=BEAM_SIZE, vad_filter=vad)
    return " ".join(s.text.strip() for s in segments if s.text.strip())


@asynccontextmanager
async def lifespan(app):
    # With CUDA_VISIBLE_DEVICES set to one UUID, device 0 is that physical GPU.
    device = os.getenv("WHISPER_DEVICE", "cuda")
    compute_type = {"cpu": "int8", "cuda": "float16"}[device]
    model = WhisperModel(MODEL_NAME, device=device, device_index=0, compute_type=compute_type)
    app.state.device = device
    app.state.compute_type = compute_type
    decode(model, bytes(2 * RATE), "en", vad=False)
    app.state.model = model
    app.state.lock = asyncio.Lock()
    yield


app = FastAPI(lifespan=lifespan)


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_NAME, "beam_size": BEAM_SIZE, "device": app.state.device, "compute_type": app.state.compute_type}


@app.websocket("/ws")
async def speech(ws: WebSocket):
    await ws.accept()
    audio = bytearray()
    language = "en"
    try:
        while True:
            msg = await ws.receive_json()
            if not isinstance(msg, dict):
                raise ValueError("expected JSON object")
            kind = msg.get("type")
            if kind == "config":
                if msg.get("sample_rate", RATE) != RATE:
                    raise ValueError("expected 16 kHz PCM mono")
                language = msg.get("language")
                if language in ("", "auto"):
                    language = None
                await ws.send_json({"type": "ready"})
            elif kind == "audio":
                chunk = base64.b64decode(msg["data"], validate=True)
                if len(audio) + len(chunk) > MAX_BYTES:
                    raise ValueError("recording too long")
                audio.extend(chunk)
            elif kind == "eou":
                if len(audio) % 2:
                    raise ValueError("incomplete PCM sample")
                text = ""
                if audio:
                    async with app.state.lock:
                        text = await asyncio.to_thread(decode, app.state.model, audio, language)
                await ws.send_json({"type": "final", "text": text})
                await ws.close()
                return
            elif kind == "close":
                await ws.close()
                return
            else:
                raise ValueError("unknown message type")
    except WebSocketDisconnect:
        return
    except (ValueError, TypeError, KeyError, binascii.Error) as exc:
        await ws.send_json({"type": "error", "message": str(exc)})
        await ws.close(code=1003)
    except Exception:
        log.exception("Whisper request failed")
        await ws.send_json({"type": "error", "message": "transcription failed"})
        await ws.close(code=1011)
