"""Unit tests for Lambda handler and translator response shaping."""

from __future__ import annotations

import base64
import io
import json
import os
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import lambda_function  # noqa: E402
import translator  # noqa: E402

ALLOWED_ORIGIN = "https://example.github.io"
TEST_TOKEN = "секрет-123"


def _make_event(
    body: dict | str | None = None,
    *,
    method: str = "POST",
    token: str | None = TEST_TOKEN,
    origin: str = ALLOWED_ORIGIN,
    b64: bool = False,
) -> dict:
    headers: dict[str, str] = {"origin": origin, "content-type": "application/json"}
    if token is not None:
        headers["x-app-token"] = token

    raw = ""
    if isinstance(body, dict):
        raw = json.dumps(body, ensure_ascii=False)
    elif isinstance(body, str):
        raw = body
    if b64 and raw:
        raw = base64.b64encode(raw.encode("utf-8")).decode("ascii")

    return {
        "requestContext": {"http": {"method": method}},
        "headers": headers,
        "body": raw,
        "isBase64Encoded": b64,
    }


class HandlerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.env_patch = mock.patch.dict(
            os.environ,
            {
                "APP_ACCESS_TOKEN": TEST_TOKEN,
                "MAX_INPUT_LENGTH": "100",
            },
            clear=False,
        )
        self.env_patch.start()

    def tearDown(self) -> None:
        self.env_patch.stop()

    def test_response_omits_duplicate_cors_headers(self) -> None:
        res = lambda_function.lambda_handler(_make_event(method="GET"), None)
        self.assertEqual(res["statusCode"], 405)
        self.assertNotIn("Access-Control-Allow-Origin", res["headers"])

    def test_non_post_returns_405(self) -> None:
        res = lambda_function.lambda_handler(_make_event(method="GET"), None)
        self.assertEqual(res["statusCode"], 405)

    def test_missing_server_token_fails_closed(self) -> None:
        with mock.patch.dict(os.environ, {"APP_ACCESS_TOKEN": ""}):
            res = lambda_function.lambda_handler(_make_event({"action": "translate", "text": "Привіт"}), None)
        self.assertEqual(res["statusCode"], 500)

    def test_invalid_or_missing_token_returns_401(self) -> None:
        for bad_token in (None, "", "wrong"):
            res = lambda_function.lambda_handler(
                _make_event({"action": "translate", "text": "Привіт"}, token=bad_token),
                None,
            )
            self.assertEqual(res["statusCode"], 401)
            body = json.loads(res["body"])
            self.assertEqual(body["error"]["code"], "UNAUTHORIZED")

    def test_invalid_json_and_action_return_400(self) -> None:
        res = lambda_function.lambda_handler(_make_event("{broken"), None)
        self.assertEqual(res["statusCode"], 400)
        res2 = lambda_function.lambda_handler(_make_event({"action": "unknown"}), None)
        self.assertEqual(res2["statusCode"], 400)

    def test_empty_and_overlong_input_return_400(self) -> None:
        res_empty = lambda_function.lambda_handler(_make_event({"action": "translate", "text": "   "}), None)
        self.assertEqual(res_empty["statusCode"], 400)
        res_long = lambda_function.lambda_handler(_make_event({"action": "translate", "text": "а" * 101}), None)
        self.assertEqual(res_long["statusCode"], 400)

    def test_translate_uk_to_es_idiom_and_base64_body(self) -> None:
        fake_ai = {
            "supported": True,
            "source_lang": "uk",
            "translated_text": "Es como hablar con la pared",
            "is_idiom": True,
            "idiom_note": "",
        }
        with mock.patch.object(translator, "_call_gemini", return_value=fake_ai):
            event = _make_event({"action": "translate", "text": "Як об стіну горохом"}, b64=True)
            res = lambda_function.lambda_handler(event, None)

        self.assertEqual(res["statusCode"], 200)
        body = json.loads(res["body"])
        self.assertEqual(body["source_lang"], "uk")
        self.assertEqual(body["target_lang"], "es")
        self.assertEqual(body["spanish_text"], "Es como hablar con la pared")
        self.assertTrue(body["is_idiom"])
        self.assertIn("Ідіома", body["idiom_note"])

    def test_translate_es_to_uk_preserves_original_spanish_text(self) -> None:
        fake_ai = {
            "supported": True,
            "source_lang": "es",
            "translated_text": "Не мороч мені голову",
            "is_idiom": True,
            "idiom_note": "Ідіома: переклад не буквальний (дослівно: не забирай волосся).",
        }
        with mock.patch.object(translator, "_call_gemini", return_value=fake_ai):
            event = _make_event({"action": "translate", "text": "No me tomes el pelo"})
            res = lambda_function.lambda_handler(event, None)

        self.assertEqual(res["statusCode"], 200)
        body = json.loads(res["body"])
        self.assertEqual(body["target_lang"], "uk")
        self.assertEqual(body["spanish_text"], "No me tomes el pelo")

    def test_unsupported_language_returns_400(self) -> None:
        fake_ai = {
            "supported": False,
            "source_lang": "other",
            "translated_text": "",
            "is_idiom": False,
            "idiom_note": "",
        }
        with mock.patch.object(translator, "_call_gemini", return_value=fake_ai):
            res = lambda_function.lambda_handler(_make_event({"action": "translate", "text": "こんにちは"}), None)
        self.assertEqual(res["statusCode"], 400)
        self.assertEqual(json.loads(res["body"])["error"]["code"], "UNSUPPORTED_LANGUAGE")

    def test_explain_returns_structured_uk_response(self) -> None:
        fake_ai = {
            "vocabulary": [
                {
                    "term": "tomar el pelo",
                    "base_form": "tomar el pelo",
                    "level": "B2",
                    "meaning_uk": "жартувати, морочити голову",
                }
            ],
            "grammar": [
                {
                    "topic": "Imperativo negativo",
                    "explanation_uk": "Після 'no' вживається Presente de Subjuntivo: 'tomes'.",
                }
            ],
            "summary_uk": "Розмовна іспанська фраза.",
        }
        with mock.patch.object(translator, "_call_gemini", return_value=fake_ai):
            res = lambda_function.lambda_handler(
                _make_event({"action": "explain", "spanish_text": "No me tomes el pelo"}),
                None,
            )
        self.assertEqual(res["statusCode"], 200)
        body = json.loads(res["body"])
        self.assertEqual(body["vocabulary"][0]["level"], "B2")
        self.assertEqual(body["grammar"][0]["topic"], "Imperativo negativo")

    def test_example_returns_spanish_only(self) -> None:
        fake_ai = {"example_es": "Esta pared necesita otra mano de pintura.", "level": "B1"}
        with mock.patch.object(translator, "_call_gemini", return_value=fake_ai) as patched:
            res = lambda_function.lambda_handler(
                _make_event(
                    {
                        "action": "example",
                        "target": "pared",
                        "context": "Es como hablar con la pared",
                    }
                ),
                None,
            )
        self.assertEqual(res["statusCode"], 200)
        body = json.loads(res["body"])
        self.assertEqual(set(body.keys()), {"action", "target", "example_es", "level"})
        self.assertIn("<target>\npared\n</target>", patched.call_args[0][1])
        self.assertIn("<context>\nEs como hablar con la pared\n</context>", patched.call_args[0][1])

    def _translate(self, text: str, **fake: object) -> dict:
        fake_ai = {"supported": True, "is_idiom": False, "idiom_note": "", **fake}
        with mock.patch.object(translator, "_call_gemini", return_value=fake_ai):
            res = lambda_function.lambda_handler(_make_event({"action": "translate", "text": text}), None)
        self.assertEqual(res["statusCode"], 200)
        return json.loads(res["body"])

    def test_translate_noun_and_verb_details(self) -> None:
        body = self._translate(
            "el niña", source_lang="es", translated_text="дівчинка",
            word_type="noun", spanish_word="niña", article="la", gender="f",
        )
        self.assertEqual(body["noun"], {"word": "niña", "article": "la", "gender": "f"})
        self.assertEqual(body["spanish_text"], "niña")
        self.assertIsNone(body["verb"])

        body = self._translate(
            "вода", source_lang="uk", translated_text="el agua",
            word_type="noun", spanish_word="agua", article="el", gender="f",
        )
        self.assertEqual(body["noun"]["gender"], "f")

        # The article wins over a contradictory gender.
        body = self._translate(
            "стіна", source_lang="uk", translated_text="pared",
            word_type="noun", spanish_word="pared", article="la", gender="m",
        )
        self.assertEqual(body["noun"]["gender"], "f")

        body = self._translate(
            "hablé", source_lang="es", translated_text="я говорив",
            word_type="verb", spanish_word="hablar", article="none", gender="none",
        )
        self.assertEqual(body["verb"], "hablar")
        self.assertIsNone(body["noun"])
        self.assertEqual(body["spanish_text"], "hablé")

        for word_type, word, article in (("other", "", "none"), ("noun", "niña", "none"), ("verb", " ", "none")):
            body = self._translate(
                "x", source_lang="uk", translated_text="x",
                word_type=word_type, spanish_word=word, article=article, gender="none",
            )
            self.assertIsNone(body["noun"])
            self.assertIsNone(body["verb"])

    def _conjugate(self, tense: object, fake_ai: dict) -> tuple[int, dict]:
        with mock.patch.object(translator, "_call_gemini", return_value=fake_ai):
            res = lambda_function.lambda_handler(
                _make_event({"action": "conjugate", "verb": "hablar", "tense": tense}), None
            )
        return res["statusCode"], json.loads(res["body"])

    def test_conjugate_all_tenses(self) -> None:
        for tense, titles in translator.TENSES.items():
            persons = translator._conjugation_persons(tense)
            fake_ai = {key: {p: {"es": f"{key}-{p}", "uk": "х"} for p in persons} for key in titles}
            schema = translator._conjugate_schema(tense)
            self.assertEqual(schema["required"], list(titles))
            status, body = self._conjugate(tense, fake_ai)
            self.assertEqual(status, 200)
            self.assertEqual([s["title"] for s in body["sections"]], list(titles.values()))
            for section in body["sections"]:
                self.assertEqual([f["person"] for f in section["forms"]], list(persons.values()))

    def test_conjugate_skips_missing_forms_and_rejects_bad_input(self) -> None:
        empty = {"es": "", "uk": ""}
        fake_ai = {"presente": {p: empty for p in translator.PERSONS}}
        self.assertEqual(self._conjugate("presente", fake_ai)[0], 502)
        self.assertEqual(self._conjugate("presente", {})[0], 502)

        fake_ai["presente"]["el"] = {"es": "llueve", "uk": "дощить"}
        status, body = self._conjugate("presente", fake_ai)
        self.assertEqual(status, 200)
        self.assertEqual(len(body["sections"][0]["forms"]), 1)

        for tense in ("pluscuamperfecto", None, ["presente"]):
            self.assertEqual(self._conjugate(tense, fake_ai)[0], 400)

    def test_provider_errors_map_to_http_codes(self) -> None:
        cases = [
            (translator.RateLimitError("429"), 429, "RATE_LIMITED"),
            (translator.AITimeoutError("timeout"), 504, "TIMEOUT"),
            (translator.AIError("bad"), 502, "AI_ERROR"),
        ]
        for exc, status, code in cases:
            with mock.patch.object(translator, "_call_gemini", side_effect=exc):
                res = lambda_function.lambda_handler(
                    _make_event({"action": "translate", "text": "Привіт"}),
                    None,
                )
            self.assertEqual(res["statusCode"], status)
            self.assertEqual(json.loads(res["body"])["error"]["code"], code)

    def test_call_gemini_rest_payload_and_errors(self) -> None:
        fake_response_body = json.dumps(
            {
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {
                                            "example_es": "Hoy hace buen tiempo en Sevilla.",
                                            "level": "B1",
                                        }
                                    )
                                }
                            ]
                        }
                    }
                ]
            }
        ).encode("utf-8")

        fake_ctx = mock.MagicMock()
        fake_ctx.__enter__.return_value.read.return_value = fake_response_body

        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key", "GEMINI_MODEL": "gemini-test"}):
            with mock.patch("urllib.request.urlopen", return_value=fake_ctx) as urlopen_mock:
                result = translator._call_gemini("sys", "prompt", translator.EXAMPLE_SCHEMA, 0.4)

        self.assertEqual(result["example_es"], "Hoy hace buen tiempo en Sevilla.")
        sent_req = urlopen_mock.call_args[0][0]
        self.assertEqual(
            sent_req.full_url,
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent",
        )
        self.assertEqual(sent_req.get_header("X-goog-api-key"), "test-key")
        sent_payload = json.loads(sent_req.data.decode("utf-8"))
        self.assertEqual(sent_payload["generationConfig"]["responseMimeType"], "application/json")
        self.assertEqual(sent_payload["generationConfig"]["responseJsonSchema"], translator.EXAMPLE_SCHEMA)

        http_429 = urllib.error.HTTPError(
            "https://example.com", 429, "Too Many Requests", {}, io.BytesIO(b"quota")
        )
        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with mock.patch("urllib.request.urlopen", side_effect=http_429):
                with self.assertRaises(translator.RateLimitError):
                    translator._call_gemini("sys", "prompt", translator.EXAMPLE_SCHEMA, 0.4)

        with mock.patch.dict(os.environ, {"GEMINI_API_KEY": "test-key"}):
            with mock.patch("urllib.request.urlopen", side_effect=TimeoutError("timed out")):
                with self.assertRaises(translator.AITimeoutError):
                    translator._call_gemini("sys", "prompt", translator.EXAMPLE_SCHEMA, 0.4)


if __name__ == "__main__":
    unittest.main()
