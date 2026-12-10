import asyncio
import base64
import json
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from pydantic import SecretStr

from app.config import settings
from app.llm_providers import get_llm_provider
from app.polza_audio import PolzaSTT, PolzaTTS
from app.tts_providers import wrap_pcm_to_wav


class PolzaContractTests(unittest.IsolatedAsyncioTestCase):
    def mock_api(self, handle):
        key = patch.object(settings, "POLZA_API_KEY", SecretStr("test-only"))
        key.start()
        self.addCleanup(key.stop)
        client = httpx.AsyncClient(transport=httpx.MockTransport(handle))
        factory = patch("httpx.AsyncClient", return_value=client)
        factory.start()
        self.addCleanup(factory.stop)

    async def test_chat_stream(self):
        def handle(request):
            self.assertEqual(request.url.path, "/api/v1/chat/completions")
            self.assertEqual(request.headers["authorization"], "Bearer test-only")
            body = json.loads(request.content)
            self.assertEqual(body["messages"][-1]["content"], "Hello")
            self.assertNotIn("chat_template_kwargs", body)
            self.assertEqual(body["reasoning"], {"enabled": False})
            self.assertTrue(body["stream_options"]["include_usage"])
            usage = '{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":2}}'
            return httpx.Response(200, text='data: {"choices":[{"delta":{"content":"Hello!"}}]}\n\n'
                                  + f'data: {usage}\n\ndata: {usage}\n\ndata: [DONE]\n')
        self.mock_api(handle)
        with patch("app.token_usage.record", new_callable=AsyncMock) as record:
            self.assertEqual(await get_llm_provider(True).complete("Hello", [], "Tutor"), "Hello!")
            record.assert_awaited_once_with(True, {"prompt_tokens": 12, "completion_tokens": 2})

    async def test_transcription_after_eou(self):
        def handle(request):
            body = json.loads(request.content)
            self.assertEqual(body["language"], "en")
            self.assertEqual(request.url.path, "/api/v1/audio/transcriptions")
            wav = base64.b64decode(body["file"].split(",")[1])
            self.assertEqual(wav, wrap_pcm_to_wav(bytes(640), 16000))
            return httpx.Response(200, json={"text": "Hello!"})
        self.mock_api(handle)
        queue = asyncio.Queue()
        queue.put_nowait({"kind": "audio", "data": bytes(640)})
        queue.put_nowait({"kind": "eou"})
        self.assertEqual([x async for x in PolzaSTT("en").stream(queue)], [("final", "Hello!"), ("eou", "")])

    async def test_tts_switches_upstream_after_503_without_replaying_chunks(self):
        calls = []
        def handle(request):
            body = json.loads(request.content)
            calls.append(body)
            if len(calls) == 1:
                return httpx.Response(503)
            self.assertEqual(body["model"], "elevenlabs/text-to-speech-turbo-2-5")
            self.assertEqual((body["voice"], body["language_code"]), ("Rachel", "en"))
            return httpx.Response(200, content=wrap_pcm_to_wav(bytes(480)))
        self.mock_api(handle)
        pcm = b"".join([x async for x in PolzaTTS(1).synthesize("Test. " * 800)])
        self.assertEqual(len(calls), 3)
        self.assertEqual(calls[0]["input"], calls[1]["input"])
        self.assertNotEqual(calls[1]["input"], calls[2]["input"])
        self.assertEqual(len(pcm), 960)

    async def test_gemini_voice_and_local_speed(self):
        def handle(request):
            data = json.loads(request.content)
            self.assertEqual(data["voice"], "Kore")
            self.assertNotIn("speed", data)
            return httpx.Response(200, content=wrap_pcm_to_wav(bytes(48000)))
        self.mock_api(handle)
        with patch.object(settings, "POLZA_TTS_MODEL", "google/test"), patch.object(settings, "POLZA_TTS_VOICE", "Kore"):
            pcm = b"".join([chunk async for chunk in PolzaTTS(0.8).synthesize("Hello")])
        self.assertGreater(len(pcm), 48000)

    async def test_binary_wav_at_other_sample_rate(self):
        def handle(request):
            return httpx.Response(200, content=wrap_pcm_to_wav(bytes(32000), 16000),
                                  headers={"Content-Type": "audio/wav"})
        self.mock_api(handle)
        pcm = b"".join([chunk async for chunk in PolzaTTS(1).synthesize("hello")])
        self.assertEqual(len(pcm), 48000)

    async def test_long_podcast_reassembles_pcm_without_wav_headers(self):
        parts = []
        def handle(request):
            body = json.loads(request.content)
            self.assertEqual(body["response_format"], "wav")
            self.assertEqual(body["voice"], "nova")
            self.assertLessEqual(len(body["input"]), 5000)
            parts.append(body["input"])
            encoded = base64.b64encode(wrap_pcm_to_wav(b"\x10\x00")).decode()
            return httpx.Response(200, json={"audio": encoded})
        self.mock_api(handle)
        text = "Learning English. " * 400
        pcm = b"".join([x async for x in PolzaTTS(1.0).synthesize(text)])
        self.assertEqual(" ".join(parts), text.strip())
        self.assertGreater(len(parts), 1)
        self.assertEqual(pcm, b"\x10\x00" * len(parts))
