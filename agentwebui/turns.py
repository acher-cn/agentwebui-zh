"""One reply in progress: its events (replayed to every viewer, so a reload picks the stream back up) and the
parts it is building.

Parts are what the saved reply keeps and the page draws: text, and thought (with how long it took)."""
from __future__ import annotations

import asyncio
import time
from collections.abc import AsyncIterator
from typing import Any


class Turn:
    def __init__(self, chat_id: str) -> None:
        self.chat_id = chat_id
        self.events: list[dict[str, Any]] = []
        self.parts: list[dict[str, Any]] = []
        self.text = ""
        self.done = False
        self.cancelled = False
        self.started = time.monotonic()
        self.task: asyncio.Task[None] | None = None
        self._clock: dict[int, float] = {}  # id(part) -> when it started
        self._wake = asyncio.Event()

    @property
    def seconds(self) -> float:
        return round(time.monotonic() - self.started, 2)

    def emit(self, event: str, /, **data: Any) -> None:
        self.events.append({"type": event, **data})
        wake, self._wake = self._wake, asyncio.Event()
        wake.set()

    def finish(self) -> None:
        self._close_thought()
        self.done = True
        self.emit("end")

    async def follow(self) -> AsyncIterator[dict[str, Any]]:
        index = 0
        while True:
            wake = self._wake
            while index < len(self.events):
                yield self.events[index]
                index += 1
            if self.done:
                return
            await wake.wait()

    def _add(self, part: dict[str, Any]) -> dict[str, Any]:
        if part.get("type") != "thought":
            self._close_thought()
        self.parts.append(part)
        self._clock[id(part)] = time.monotonic()
        return part

    def _close_thought(self) -> None:
        last = self.parts[-1] if self.parts else None
        if last and last.get("type") == "thought" and "seconds" not in last:
            last["seconds"] = round(time.monotonic() - self._clock.get(id(last), self.started), 1)

    def add_search(self, query: str) -> dict[str, Any]:
        """A web search in progress; its sources land in the same part when they arrive."""
        part = self._add({"type": "search", "query": query, "sources": None})
        self.emit("search", query=query)
        return part

    def finish_search(self, part: dict[str, Any], sources: list[dict[str, Any]] | None) -> None:
        part["sources"] = sources if sources is not None else []
        self.emit("sources", query=part["query"], sources=part["sources"])

    def add_text(self, kind: str, text: str) -> None:
        if kind == "text":
            self.text += text
        if self.parts and self.parts[-1].get("type") == kind:
            self.parts[-1]["text"] += text
        else:
            self._add({"type": kind, "text": text})
        self.emit("delta" if kind == "text" else "thought", text=text)
