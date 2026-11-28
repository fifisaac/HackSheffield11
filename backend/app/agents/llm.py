"""One JSON call to a model, through OpenRouter or straight to Gemini, whichever key is set.

OpenRouter comes first (team decision, as in the extractor): OPENROUTER_API_KEY, and
OPENROUTER_MODEL (default google/gemini-2.5-flash). If that key is not set, or OpenRouter
fails, the call goes to Gemini's REST API with GEMINI_API_KEY, trying GEMINI_MODELS in order
(default gemini-3.5-flash-lite, then gemini-3.5-flash, then gemini-3.1-flash-lite). Both use httpx, so no new dependency.

Our instructions go in `system`; untrusted text only ever goes in `prompt`. No tools are given.
"""

import asyncio
import logging
import os

import httpx

log = logging.getLogger(__name__)

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
DEFAULT_GEMINI_MODELS = ("gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.1-flash-lite")  # each has its own free daily quota
TIMEOUT = 60  # seconds per call
WAITS = (4, 10)  # Gemini: seconds to wait before retrying a model after 429 or 503
_transport: httpx.AsyncBaseTransport | None = None  # tests put a fake server here


class NoKey(RuntimeError):
    """No model key is configured at all."""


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
        if _key("GEMINI_API_KEY"):
            for model in _gemini_models():
                try:
                    return await _gemini(client, model, system, prompt, schema)
                except (httpx.HTTPError, ValueError, KeyError, IndexError) as e:
                    problems.append(f"{model}: {e}")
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
        if r.status_code == 429 and "PerDay" in r.text:
            raise ValueError(f"daily quota used up for {model}")  # waiting will not help: next model
        if r.status_code in (429, 503) and attempt < len(WAITS):
            await asyncio.sleep(WAITS[attempt])
            continue
        if r.status_code >= 400:
            raise ValueError(f"error {r.status_code}: {r.text[:200]}")
        parts = r.json()["candidates"][0]["content"]["parts"]
        return "".join(p.get("text", "") for p in parts)
    raise ValueError("still busy after retries")


# ---------- Embeddings (coverage matching) ----------

EMBED_URL = "https://generativelanguage.googleapis.com/v1beta/models/{model}:batchEmbedContents"
EMBED_MODEL = "gemini-embedding-001"
EMBED_DIMS = 768
EMBED_WAITS = (5, 15, 30, 60)


async def embed(texts: list[str]) -> list[list[float]]:
    """Gemini embeddings, one vector per text (unit length). Raises NoKey without GEMINI_API_KEY,
    RuntimeError if the call fails."""
    key = _key("GEMINI_API_KEY")
    if not key:
        raise NoKey("GEMINI_API_KEY is not set in .env")
    model = os.environ.get("GEMINI_EMBED_MODEL", EMBED_MODEL)
    out: list[list[float]] = []
    async with httpx.AsyncClient(timeout=TIMEOUT, transport=_transport) as client:
        for i in range(0, len(texts), 100):  # the API takes up to 100 per call
            body = {"requests": [{"model": f"models/{model}", "content": {"parts": [{"text": t}]},
                                  "taskType": "SEMANTIC_SIMILARITY", "outputDimensionality": EMBED_DIMS}
                                 for t in texts[i : i + 100]]}
            for attempt in range(len(EMBED_WAITS) + 1):
                r = await client.post(EMBED_URL.format(model=model), json=body, headers={"x-goog-api-key": key})
                if r.status_code in (429, 503) and attempt < len(EMBED_WAITS):
                    await asyncio.sleep(EMBED_WAITS[attempt])  # free tier: per-minute quota
                    continue
                if r.status_code >= 400:
                    raise RuntimeError(f"embedding error {r.status_code}: {r.text[:200]}")
                break
            for e in r.json()["embeddings"]:
                v = e["values"]
                n = sum(x * x for x in v) ** 0.5 or 1.0
                out.append([x / n for x in v])
    return out
