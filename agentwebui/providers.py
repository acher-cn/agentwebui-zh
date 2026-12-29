"""Any OpenAI-compatible chat completions API.

Providers are a server-side concept only: the page never receives a provider's name, address or engine. A model is
named to the page as "<opaque>/<model>", where the opaque part is a stable hash of the provider id, so two
providers offering the same model name stay apart without either being identified."""
from __future__ import annotations

import hashlib
import json
import logging
import time
from collections.abc import AsyncIterator
from typing import Any

import aiohttp

from .config import Provider
from .locality import Locality

log = logging.getLogger("agentwebui")
MODELS_TTL = 300


class ProviderError(Exception):
    pass


class ToolsUnsupported(ProviderError):
    """The upstream rejected the tools parameter; the caller can fall back to searching first."""


def opaque_id(provider_id: str) -> str:
    """The provider part of a model id as the page sees it: stable, and naming nobody."""
    return "p" + hashlib.sha256(provider_id.encode()).hexdigest()[:12]


class Providers:
    def __init__(self, providers: tuple[Provider, ...], http: aiohttp.ClientSession) -> None:
        self.providers = {p.id: p for p in providers}
        self.http = http
        self.locality = Locality(providers, http)
        self._models: dict[str, tuple[float, list[str], str]] = {}

    def forget(self) -> None:
        """Ask every provider for its models again on the next look, and check again where each one is."""
        self._models.clear()
        self.locality.recheck()

    def _headers(self, provider: Provider) -> dict[str, str]:
        return {"Authorization": f"Bearer {provider.key}"} if provider.key else {}

    async def catalog(self) -> dict[str, Any]:
        """Every model, for the page: `{"models": [{"id", "model", "local"}], "error", "checking"}`.

        `error` says some provider could not be asked for its models (the page shows a generic note, never which
        one or where it lives); `checking` says a locality check is still running, so `local` may change.
        Listed models are still asked about, so a provider that is down is noticed even when .env names its models.
        """
        out, error, checking = [], False, False
        for provider in self.providers.values():
            fetched, failed = await self._fetch(provider)
            names = list(provider.models) if provider.models else fetched
            error = error or bool(failed)
            place = self.locality.get(provider.id)
            checking = checking or place.checking
            for name in names:
                out.append({"id": f"{opaque_id(provider.id)}/{name}", "model": name,
                            "local": place.model_local(name)[0]})
        return {"models": out, "error": error, "checking": checking}

    async def _models_of(self, provider: Provider) -> tuple[list[str], str]:
        if provider.models:
            return list(provider.models), ""
        return await self._fetch(provider)

    async def _fetch(self, provider: Provider) -> tuple[list[str], str]:
        """The provider's own model list, cached for a few minutes. Also tells whether it answers at all."""
        cached = self._models.get(provider.id)
        if cached and time.monotonic() - cached[0] < MODELS_TTL:
            return cached[1], cached[2]
        names, error = [], ""
        try:
            async with self.http.get(f"{provider.url}/models", headers=self._headers(provider),
                                     timeout=aiohttp.ClientTimeout(total=10)) as response:
                if response.status != 200:
                    error = "模型列表拿不到"
                else:
                    body = await response.json(content_type=None)
                    names = sorted(str(item["id"]) for item in body.get("data") or [] if item.get("id"))
        except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
            error = "连不上模型服务"
        if error:
            log.warning("provider %s: %s", provider.id, error)  # the log is the operator's, the page never sees this
        self._models[provider.id] = (time.monotonic(), names, error)
        return names, error

    async def stream(self, target: str, history: list[dict[str, Any]],
                     params: dict[str, Any] | None = None) -> AsyncIterator[tuple[str, Any]]:
        """Yield ("delta", text), ("thought", text), ("tool_calls", list), ("finish", reason), ("usage", dict)."""
        provider_id, _, model = target.partition("/")
        provider = self.providers.get(provider_id)
        if provider is None or not model:
            raise ProviderError("这个模型已经不在了，请重新选择")
        body = {"model": model, "messages": history, "stream": True, "stream_options": {"include_usage": True},
                **(params or {})}
        timeout = aiohttp.ClientTimeout(total=None, sock_connect=15, sock_read=300)
        # Some upstreams reject reasoning_effort outright; drop it and retry once rather than fail the reply.
        attempts = [body, {k: v for k, v in body.items() if k != "reasoning_effort"}] \
            if "reasoning_effort" in body else [body]
        calls: dict[int, dict[str, Any]] = {}
        for attempt, attempt_body in enumerate(attempts):
            try:
                async with self.http.post(f"{provider.url}/chat/completions", json=attempt_body,
                                          headers=self._headers(provider), timeout=timeout) as response:
                    if response.status != 200:
                        text = await response.text()
                        if attempt + 1 < len(attempts) and response.status in (400, 422):
                            log.warning("provider %s: %s %s (retrying without reasoning_effort)",
                                        provider.id, response.status, _error_text(text))
                            continue
                        if "tools" in attempt_body and response.status in (400, 422) \
                                and _tools_rejected(_error_text(text)):
                            log.warning("provider %s: tools rejected: %s", provider.id, _error_text(text))
                            raise ToolsUnsupported("这个模型不支持工具调用")
                        log.warning("provider %s: %s %s", provider.id, response.status, _error_text(text))
                        raise ProviderError("这个模型暂时用不了，请换一个模型或稍后再试")
                    async for line in response.content:
                        line = line.strip()
                        if not line.startswith(b"data:"):
                            continue
                        data = line[5:].strip()
                        if data == b"[DONE]":
                            break
                        try:
                            chunk = json.loads(data)
                        except ValueError:
                            continue
                        if chunk.get("error"):
                            log.warning("provider %s: %s", provider.id, _error_text(json.dumps(chunk)))
                            raise ProviderError("这个模型暂时用不了，请换一个模型或稍后再试")
                        for choice in chunk.get("choices") or []:
                            delta = choice.get("delta") or {}
                            thought = delta.get("reasoning_content") or delta.get("reasoning")
                            if isinstance(thought, str) and thought:
                                yield "thought", thought
                            if isinstance(delta.get("content"), str) and delta["content"]:
                                yield "delta", delta["content"]
                            for call in delta.get("tool_calls") or []:
                                slot = calls.setdefault(int(call.get("index") or 0),
                                                        {"id": "", "name": "", "arguments": ""})
                                slot["id"] = call.get("id") or slot["id"]
                                function = call.get("function") or {}
                                slot["name"] = function.get("name") or slot["name"]
                                if isinstance(function.get("arguments"), str):
                                    slot["arguments"] += function["arguments"]
                            if choice.get("finish_reason"):
                                yield "finish", str(choice["finish_reason"])
                        if isinstance(chunk.get("usage"), dict):
                            yield "usage", chunk["usage"]
            except (aiohttp.ClientError, TimeoutError) as exc:
                raise ProviderError("连不上模型服务，请稍后再试") from None
            if calls:
                yield "tool_calls", [calls[i] for i in sorted(calls) if calls[i]["name"]]
            return


def _error_text(text: str) -> str:
    try:
        body = json.loads(text)
        error = body.get("error", body)
        if isinstance(error, dict):
            return str(error.get("message") or error)[:300]
        return str(error)[:300]
    except ValueError:
        return text[:300]


def _tools_rejected(message: str) -> bool:
    text = message.lower()
    return any(word in text for word in ("tool", "function_call", "function calling"))
