"""AWS Lambda Function URL handler for UA <-> ES chat translator."""

from __future__ import annotations

import base64
import hmac
import json
import logging
import os
from typing import Any

import translator

logger = logging.getLogger(__name__)
logger.setLevel(logging.INFO)

DEFAULT_MAX_INPUT_LENGTH = 1000


def _get_max_input_length() -> int:
    raw = os.environ.get("MAX_INPUT_LENGTH", str(DEFAULT_MAX_INPUT_LENGTH)).strip()
    try:
        value = int(raw)
        return value if value > 0 else DEFAULT_MAX_INPUT_LENGTH
    except ValueError:
        return DEFAULT_MAX_INPUT_LENGTH


def _get_header(headers: dict[str, Any], name: str) -> str:
    target = name.lower()
    for key, value in headers.items():
        if key.lower() == target and isinstance(value, str):
            return value
    return ""


def _cors_headers(request_origin: str) -> dict[str, str]:
    allowed_raw = os.environ.get("ALLOWED_ORIGIN", "").strip()
    headers = {
        "Access-Control-Allow-Methods": "POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, X-App-Token",
        "Access-Control-Max-Age": "86400",
        "Vary": "Origin",
    }
    if not allowed_raw:
        return headers

    allowed = [item.strip().rstrip("/") for item in allowed_raw.split(",") if item.strip()]
    normalized_origin = request_origin.strip().rstrip("/")
    if "*" in allowed:
        headers["Access-Control-Allow-Origin"] = "*"
    elif normalized_origin and normalized_origin in allowed:
        headers["Access-Control-Allow-Origin"] = request_origin.strip()
    return headers


def _json_response(status: int, payload: dict[str, Any], request_origin: str) -> dict[str, Any]:
    headers = {"Content-Type": "application/json; charset=utf-8"}
    headers.update(_cors_headers(request_origin))
    return {
        "statusCode": status,
        "headers": headers,
        "body": json.dumps(payload, ensure_ascii=False),
    }


def _error_response(status: int, code: str, message: str, request_origin: str) -> dict[str, Any]:
    return _json_response(status, {"error": {"code": code, "message": message}}, request_origin)


def _get_method(event: dict[str, Any]) -> str:
    http = event.get("requestContext", {}).get("http", {})
    method = http.get("method") or event.get("httpMethod") or ""
    return method.upper()


def _parse_body(event: dict[str, Any]) -> dict[str, Any]:
    raw_body = event.get("body")
    if not raw_body or not isinstance(raw_body, str):
        raise ValueError("Тіло запиту порожнє.")
    if event.get("isBase64Encoded"):
        try:
            raw_body = base64.b64decode(raw_body).decode("utf-8")
        except (ValueError, UnicodeDecodeError) as exc:
            raise ValueError("Некоректне кодування тіла запиту.") from exc
    try:
        data = json.loads(raw_body)
    except json.JSONDecodeError as exc:
        raise ValueError("Невалідний JSON у запиті.") from exc
    if not isinstance(data, dict):
        raise ValueError("JSON-запит має бути об'єктом.")
    return data


def _require_text(payload: dict[str, Any], field: str, max_len: int) -> str:
    value = payload.get(field)
    if not isinstance(value, str):
        raise ValueError(f"Поле '{field}' має бути рядком.")
    cleaned = value.strip()
    if not cleaned:
        raise ValueError("Текст не може бути порожнім.")
    if len(cleaned) > max_len:
        raise ValueError(f"Текст не може бути довшим за {max_len} символів.")
    return cleaned


def lambda_handler(event: dict[str, Any], context: Any) -> dict[str, Any]:
    del context
    headers = event.get("headers") or {}
    if not isinstance(headers, dict):
        headers = {}
    origin = _get_header(headers, "origin")
    method = _get_method(event)

    if method == "OPTIONS":
        return {"statusCode": 204, "headers": _cors_headers(origin), "body": ""}

    if method != "POST":
        return _error_response(405, "METHOD_NOT_ALLOWED", "Дозволено лише POST-запити.", origin)

    expected_token = os.environ.get("APP_ACCESS_TOKEN", "")
    if not expected_token:
        logger.error("APP_ACCESS_TOKEN environment variable is missing")
        return _error_response(500, "SERVER_MISCONFIGURED", "Сервер не налаштований.", origin)

    provided_token = _get_header(headers, "x-app-token")
    if not hmac.compare_digest(provided_token.encode("utf-8"), expected_token.encode("utf-8")):
        return _error_response(401, "UNAUTHORIZED", "Невірний пароль доступу.", origin)

    try:
        payload = _parse_body(event)
    except ValueError as exc:
        return _error_response(400, "INVALID_INPUT", str(exc), origin)

    action = payload.get("action")
    max_len = _get_max_input_length()

    try:
        if action == "translate":
            text = _require_text(payload, "text", max_len)
            result = translator.translate_text(text)
        elif action == "explain":
            spanish_text = _require_text(payload, "spanish_text", max_len)
            result = translator.explain_phrase(spanish_text)
        elif action == "example":
            target = _require_text(payload, "target", max_len)
            raw_context = payload.get("context", target)
            if not isinstance(raw_context, str):
                raise ValueError("Поле 'context' має бути рядком.")
            ctx_text = raw_context.strip() or target
            if len(ctx_text) > max_len:
                raise ValueError(f"Контекст не може бути довшим за {max_len} символів.")
            result = translator.generate_example(target, ctx_text)
        else:
            return _error_response(400, "INVALID_INPUT", "Невідома дія запиту.", origin)
    except ValueError as exc:
        return _error_response(400, "INVALID_INPUT", str(exc), origin)
    except translator.UnsupportedLanguageError:
        return _error_response(
            400,
            "UNSUPPORTED_LANGUAGE",
            "Підтримуються лише українська та іспанська мови.",
            origin,
        )
    except translator.RateLimitError:
        return _error_response(
            429,
            "RATE_LIMITED",
            "Перевищено ліміт запитів до ШІ. Спробуйте за хвилину.",
            origin,
        )
    except translator.AITimeoutError:
        return _error_response(
            504,
            "TIMEOUT",
            "Час очікування відповіді від ШІ вичерпано. Спробуйте ще раз.",
            origin,
        )
    except translator.AIError:
        logger.exception("AI provider error during action=%s", action)
        return _error_response(
            502,
            "AI_ERROR",
            "Не вдалося отримати коректну відповідь від ШІ. Спробуйте ще раз.",
            origin,
        )

    return _json_response(200, result, origin)
