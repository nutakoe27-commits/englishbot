import unittest

from app.voice import _next_tts_boundary


class VoiceStreamingTests(unittest.TestCase):
    def test_short_opening_joins_next_sentence_before_stream_finishes(self):
        ready = "Great! What did you enjoy about the trip? "
        self.assertEqual(_next_tts_boundary("Great! What did", False), 0)
        self.assertEqual(_next_tts_boundary(ready + "Tell", False), len(ready))
        self.assertEqual(_next_tts_boundary("Fine! More", True), len("Fine! "))
