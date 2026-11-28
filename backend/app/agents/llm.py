"""One JSON call to a model, through OpenRouter or straight to Gemini, whichever key is set.

OpenRouter comes first (team decision, as in the extractor): OPENROUTER_API_KEY, and
OPENROUTER_MODEL (default google/gemini-2.5-flash). If that key is not set, or OpenRouter
fails, the call goes to Gemini's REST API with GEMINI_API_KEY, trying GEMINI_MODELS in order
(default gemini-3.5-flash-lite, then gemini-3.5-flash). Both use httpx, so no new dependency.

Our instructions go in `system`; untrusted text only ever goes in `prompt`. No tools are given.
"""

import asyncio
import logging
import os
import re

import httpx

log = logging.getLogger(__name__)

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
DEFAULT_GEMINI_MODELS = ("gemini-3.5-flash-lite", "gemini-3.5-flash")
TIMEOUT = 60  # seconds per call
WAITS = (4, 10, 20)  # Gemini: seconds to wait before retrying a model after 429 or 503
MAX_WAIT = 20  # never wait longer than this for one retry, so both models fit the pipeline's 180 s
_transport: httpx.AsyncBaseTransport | None = None  # tests put a fake server here


class NoKey(RuntimeError):
    """No model key is configured at all."""


class QuotaUsedUp(RuntimeError):
    """Every Gemini model has used its free daily quota. Retrying will not help until it resets."""


class _DailyQuota(ValueError):
    def __init__(self, model: str, seconds: float):
        super().__init__(f"{model}: daily free quota used up")
        self.model, self.seconds = model, seconds


LONG_WAIT = 300  # a 429 asking us to wait longer than this is a daily quota, not a busy minute


def configured() -> bool:
    return bool(_key("OPENROUTER_API_KEY") or _key("GEMINI_API_KEY"))


def _key(name: str) -> str:
    return os.environ.get(name, "").strip()


def _gemini_models() -> list[str]:
    names = [m.strip() for m in os.environ.get("GEMINI_MODELS", "").split(",") if m.strip()]
    return names or list(DEFAULT_GEMINI_MODELS)


async def complete_json(system: str, prompt: str, name: str, schema: dict) -> str:
    """Returns the model's JSON text. Raises NoKey if no key is set, RuntimeError if every route failed."""
    if not configured():
        raise NoKey("Neither OPENROUTER_API_KEY nor GEMINI_API_KEY is set in .env")
    problems: list[str] = []
    async with httpx.AsyncClient(timeout=TIMEOUT, transport=_transport) as client:
        if _key("OPENROUTER_API_KEY"):
            try:
                return await _openrouter(client, system, prompt, name, schema)
            except (httpx.HTTPError, ValueError, KeyError, IndexError) as e:
                problems.append(f"OpenRouter: {e}")
        quota: list[_DailyQuota] = []
        if _key("GEMINI_API_KEY"):
            for model in _gemini_models():
                try:
                    return await _gemini(client, model, system, prompt, schema)
                except _DailyQuota as e:
                    quota.append(e)
                except (httpx.HTTPError, ValueError, KeyError, IndexError) as e:
                    problems.append(f"{model}: {e}")
    if quota and not problems:
        hours = max(q.seconds for q in quota) / 3600
        raise QuotaUsedUp(
            f"Gemini's free daily quota is used up ({', '.join(q.model for q in quota)}); it resets in about "
            f"{hours:.0f} hours. Set OPENROUTER_API_KEY, or a GEMINI_API_KEY from another project, in .env"
        )
    problems += [str(q) for q in quota]
    raise RuntimeError("No model answered (" + "; ".join(p[:160] for p in problems) + ")")


async def _openrouter(client: httpx.AsyncClient, system: str, prompt: str, name: str, schema: dict) -> str:
    body = {
        "model": os.environ.get("OPENROUTER_MODEL", "google/gemini-2.5-flash"),
        "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
        "temperature": 0,
        "response_format": {"type": "json_schema", "json_schema": {"name": name, "strict": True, "schema": schema}},
        "provider": {"require_parameters": True},  # only providers that honour the schema
    }
    r = await client.post(OPENROUTER_URL, json=body, headers={"Authorization": f"Bearer {_key('OPENROUTER_API_KEY')}"})
    if r.status_code >= 400:
        raise ValueError(f"error {r.status_code}: {r.text[:200]}")
    data = r.json()
    if "error" in data:  # OpenRouter can put an error inside a 200
        raise ValueError(f"error: {str(data['error'])[:200]}")
    return data["choices"][0]["message"]["content"] or ""


async def _gemini(client: httpx.AsyncClient, model: str, system: str, prompt: str, schema: dict) -> str:
    body = {
        "systemInstruction": {"parts": [{"text": system}]},
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0, "responseMimeType": "application/json", "responseJsonSchema": schema},
    }
    headers = {"x-goog-api-key": _key("GEMINI_API_KEY")}
    for attempt in range(len(WAITS) + 1):
        r = await client.post(GEMINI_URL.format(model=model), json=body, headers=headers)
        if r.status_code == 429 and (m := _RETRY_DELAY.search(r.text)) and float(m.group(1)) > LONG_WAIT:
            raise _DailyQuota(model, float(m.group(1)))  # waiting hours will not help this call
        if r.status_code in (429, 503) and attempt < len(WAITS):
            await asyncio.sleep(_wait_for(r.text, WAITS[attempt]))
            continue
        if r.status_code >= 400:
            raise ValueError(f"error {r.status_code}: {r.text[:200]}")
        parts = r.json()["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts)
    raise ValueError("still busy after retries")


_RETRY_DELAY = re.compile(r'"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"')


def _wait_for(body: str, fallback: float) -> float:
    """Gemini's 429 says how long to wait ("retryDelay": "17s"); use that, capped, or the fallback."""
    m = _RETRY_DELAY.search(body)
    return min(float(m.group(1)) + 1, MAX_WAIT) if m and fallback > 0 else fallback
