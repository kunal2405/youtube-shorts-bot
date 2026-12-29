"""Free-tier LLM JSON client with Gemini 2.5 Flash primary and Groq fallback."""

from __future__ import annotations

import json
import os
import re
import time
from typing import Any, Callable

import httpx


def _strip_json_fences(raw: str) -> str:
    cleaned = raw.strip()
    match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned)
    if match:
        return match.group(1).strip()
    return cleaned


def _gemini_provider(prompt: str) -> str:
    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY not configured")
    model = os.environ.get("GEMINI_MODEL", "gemini-3.5-flash-lite")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={api_key}"
    last_exc: Exception | None = None
    for attempt in range(3):
        try:
            resp = httpx.post(
                url,
                json={
                    "contents": [{"parts": [{"text": prompt}]}],
                    "generationConfig": {"responseMimeType": "application/json"},
                },
                timeout=30.0,
            )
            if resp.status_code in (429, 500, 502, 503, 504) and attempt < 2:
                time.sleep(1.5 * (attempt + 1))
                continue
            resp.raise_for_status()
            return resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        except Exception as exc:
            last_exc = exc
            if attempt < 2:
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(str(last_exc))


def _groq_provider(prompt: str) -> str:
    api_key = os.environ.get("GROQ_API_KEY")
    if not api_key:
        raise RuntimeError("GROQ_API_KEY not configured")
    resp = httpx.post(
        "https://api.groq.com/openai/v1/chat/completions",
        headers={"Authorization": f"Bearer {api_key}"},
        json={
            "model": "llama-3.3-70b-versatile",
            "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": prompt}],
        },
        timeout=30.0,
    )
    resp.raise_for_status()
    return resp.json()["choices"][0]["message"]["content"]


def generate_json(
    prompt: str,
    schema_hint: dict[str, Any],
    providers: list[Callable[[str], str]] | None = None,
) -> dict[str, Any]:
    """Call free-tier LLM providers in order and return parsed JSON dict."""
    full_prompt = (
        f"{prompt}\n\nRespond ONLY with valid JSON matching keys: {json.dumps(schema_hint)}"
    )
    chain = providers or [_gemini_provider, _groq_provider]
    errors: list[str] = []
    for provider in chain:
        try:
            raw = provider(full_prompt)
            parsed = json.loads(_strip_json_fences(raw))
            if not isinstance(parsed, dict):
                raise ValueError("LLM response must be a JSON object")
            return parsed
        except Exception as exc:
            errors.append(f"{getattr(provider, '__name__', 'provider')}: {exc}")
            continue
    raise RuntimeError(f"All LLM providers failed: {'; '.join(errors)}")
