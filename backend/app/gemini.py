"""Minimal async client for the Gemini generateContent REST API.

- JSON-only responses (responseMimeType=application/json)
- timeout, one retry on transient 5xx / network errors
- 429 surfaced as RateLimited so the API can return a helpful message
- validation of the JSON against a Pydantic model, with one corrective retry
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from typing import Any, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from .config import Settings
from .prompts import SYSTEM, validation_retry

log = logging.getLogger("sketch2life.gemini")

T = TypeVar("T", bound=BaseModel)


class AIError(Exception):
    status = 502


class AIUnavailable(AIError):
    status = 503


class RateLimited(AIError):
    status = 429

    def __init__(self, message: str, retry_after: int = 20):
        super().__init__(message)
        self.retry_after = retry_after


class AITimeout(AIError):
    status = 504


class AIInvalidResponse(AIError):
    status = 502


_FENCE = re.compile(r"^\s*```(?:json)?\s*|\s*```\s*$", re.IGNORECASE)


def parse_json(text: str) -> Any:
    """Parse model output as JSON, tolerating code fences and leading prose."""
    cleaned = _FENCE.sub("", text.strip())
    try:
        return json.loads(cleaned)
    except json.JSONDecodeError:
        start, end = cleaned.find("{"), cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except json.JSONDecodeError:
                pass
    raise AIInvalidResponse("The AI response was not valid JSON.")


def format_errors(e: ValidationError, limit: int = 15) -> str:
    out = []
    for err in e.errors()[:limit]:
        loc = ".".join(str(p) for p in err["loc"]) or "(root)"
        out.append(f"- {loc}: {err['msg']}")
    return "\n".join(out)


class GeminiClient:
    def __init__(self, settings: Settings, transport: httpx.AsyncBaseTransport | None = None):
        self.settings = settings
        self._transport = transport

    @property
    def available(self) -> bool:
        return self.settings.ai_available

    async def generate(self, contents: list[dict[str, Any]], temperature: float = 0.2) -> str:
        if not self.settings.gemini_api_key:
            raise AIUnavailable("AI is not configured on the server (GEMINI_API_KEY is missing).")
        url = f"{self.settings.gemini_base_url}/models/{self.settings.gemini_model}:generateContent"
        body = {
            "systemInstruction": {"parts": [{"text": SYSTEM}]},
            "contents": contents,
            "generationConfig": {"responseMimeType": "application/json", "temperature": temperature, "maxOutputTokens": 8192},
        }
        headers = {"x-goog-api-key": self.settings.gemini_api_key, "Content-Type": "application/json"}
        last_error: Exception | None = None
        attempts = 3  # Gemini's 503 "overloaded" is common and usually clears within seconds
        for attempt in range(attempts):
            try:
                async with httpx.AsyncClient(timeout=self.settings.gemini_timeout_s, transport=self._transport) as client:
                    res = await client.post(url, json=body, headers=headers)
            except httpx.TimeoutException as e:
                raise AITimeout("The AI took too long to respond. Please try again.") from e
            except httpx.HTTPError as e:
                last_error = e
                log.warning("Gemini network error (attempt %d): %s", attempt + 1, type(e).__name__)
                if attempt < attempts - 1:
                    await asyncio.sleep(1.0 + 2.0 * attempt)
                continue

            if res.status_code == 429:
                retry = res.headers.get("retry-after", "20")
                raise RateLimited("The AI service is rate-limited right now. Please wait a moment and try again.", int(retry) if retry.isdigit() else 20)
            if res.status_code >= 500:
                last_error = AIError(f"Gemini returned {res.status_code}")
                log.warning("Gemini %d (attempt %d)", res.status_code, attempt + 1)
                if attempt < attempts - 1:
                    await asyncio.sleep(1.0 + 2.0 * attempt)
                continue
            if res.status_code in (401, 403):
                raise AIUnavailable("The server's Gemini API key was rejected.")
            if res.status_code >= 400:
                log.warning("Gemini %d: %s", res.status_code, res.text[:300])
                raise AIError(f"The AI request failed ({res.status_code}).")
            return self._text(res.json())
        raise AIError("The AI service is temporarily unavailable.") from last_error

    @staticmethod
    def _text(data: dict[str, Any]) -> str:
        if data.get("promptFeedback", {}).get("blockReason"):
            raise AIInvalidResponse("The AI declined to process this input.")
        candidates = data.get("candidates") or []
        if not candidates:
            raise AIInvalidResponse("The AI returned no answer.")
        cand = candidates[0]
        if cand.get("finishReason") in ("SAFETY", "RECITATION", "PROHIBITED_CONTENT", "BLOCKLIST"):
            raise AIInvalidResponse("The AI declined to process this input.")
        text = "".join(p.get("text", "") for p in cand.get("content", {}).get("parts", []) if isinstance(p, dict))
        if not text.strip():
            raise AIInvalidResponse("The AI returned an empty answer.")
        return text

    async def generate_model(self, model: type[T], parts: list[dict[str, Any]], temperature: float = 0.2) -> T:
        """Ask for JSON matching `model`; on validation failure retry once with the errors."""
        contents: list[dict[str, Any]] = [{"role": "user", "parts": parts}]
        text = await self.generate(contents, temperature)
        try:
            return model.model_validate(parse_json(text))
        except (ValidationError, AIInvalidResponse) as first:
            errors = format_errors(first) if isinstance(first, ValidationError) else str(first)
            log.info("AI output failed validation, retrying once: %s", errors[:300])
            contents += [
                {"role": "model", "parts": [{"text": text[:20000]}]},
                {"role": "user", "parts": [{"text": validation_retry(errors)}]},
            ]
            text = await self.generate(contents, 0.0)
            try:
                return model.model_validate(parse_json(text))
            except ValidationError as second:
                raise AIInvalidResponse("The AI response failed validation twice:\n" + format_errors(second, 5)) from second
