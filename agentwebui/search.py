"""Web search for the model: one tool it can call, backed by a search API the operator configures.

The default endpoint is DeepSeek's Search API (POST {"query", "count"} -> {"results": [...]});
SEARCH_API_URL can point at a compatible gateway instead. The key never leaves the server.
"""
from __future__ import annotations

import logging
from typing import Any
from urllib.parse import urlparse

import aiohttp

from .config import Settings

log = logging.getLogger("agentwebui")

TOOL = {
    "type": "function",
    "function": {
        "name": "web_search",
        "description": "联网搜索网页，获取实时信息（新闻、天气、价格、近期事件等）。需要最新或不确定的信息时调用。",
        "parameters": {
            "type": "object",
            "properties": {"query": {"type": "string", "description": "搜索关键词"}},
            "required": ["query"],
        },
    },
}

NOTE = ("联网搜索已开启：需要实时信息（新闻、天气、价格、近期事件）或你不确定的事实时，先调用 web_search 工具搜索，"
        "再基于搜索结果回答。引用来源时在句末标注编号，如 [1]、[2]，编号与搜索结果的顺序一致；不要编造来源，"
        "也不要在文末再列一遍来源或网址，页面会单独展示来源卡片。")


class SearchError(Exception):
    pass


async def web_search(http: aiohttp.ClientSession, settings: Settings, query: str, count: int = 5) -> list[dict[str, Any]]:
    """Search and return sanitized sources: title, url, site, date, summary."""
    query = query.strip()[:200]
    if not query:
        raise SearchError("搜索词为空")
    try:
        async with http.post(settings.search_api_url, json={"query": query, "count": count},
                             headers={"Authorization": f"Bearer {settings.search_api_key}"},
                             timeout=aiohttp.ClientTimeout(total=30)) as response:
            if response.status != 200:
                log.warning("web search: HTTP %s", response.status)
                raise SearchError("搜索暂时用不了")
            body = await response.json(content_type=None)
    except (aiohttp.ClientError, TimeoutError, ValueError) as exc:
        raise SearchError("搜索暂时用不了") from None
    sources = []
    for item in (body.get("results") or [])[:count]:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "")
        if urlparse(url).scheme not in ("http", "https"):
            continue
        sources.append({
            "title": str(item.get("title") or url)[:200],
            "url": url[:1000],
            "site": str(item.get("site_name") or urlparse(url).netloc)[:80],
            "date": str(item.get("date") or "")[:30],
            "summary": str(item.get("summary") or "")[:1200],
        })
    return sources


def format_results(query: str, sources: list[dict[str, Any]], start: int = 1) -> str:
    """Search results as the tool message the model reads, numbered for citation."""
    if not sources:
        return f"搜索「{query}」没有结果。"
    lines = [f"搜索「{query}」的结果："]
    for i, source in enumerate(sources, start):
        lines.append(f"[{i}] {source['title']}（{source['site']}"
                     f"{'，' + source['date'][:10] if source['date'] else ''}）\n{source['url']}\n{source['summary']}")
    return "\n\n".join(lines)
