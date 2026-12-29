"""`python -m agentwebui` or `agentwebui`: read .env and serve.
`agentwebui backup [FILE]` writes a consistent copy of the chats database, safe while the server runs."""
from __future__ import annotations

import logging
import sys
import time
from pathlib import Path

from aiohttp import web

from . import config
from .server import create_app
from .store import Store


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
    try:
        settings = config.load()
    except config.ConfigError as exc:
        print(f"agentwebui: {exc}", file=sys.stderr)
        return 2
    if args[:1] == ["backup"]:
        return backup(settings, args[1] if len(args) > 1 else "")
    if args:
        print("用法：agentwebui [backup [文件]]", file=sys.stderr)
        return 2
    log = logging.getLogger("agentwebui")
    log.info("模型服务商 %d 个，智能体 %d 个；数据目录 %s", len(settings.providers), len(settings.agents),
             settings.data_dir.resolve())
    if not settings.providers and not settings.agents:
        log.warning("还没有可聊天的模型或智能体：请在 .env 里添加 PROVIDER_* 或 AGENT_*（见 .env.example）")
    host = f"[{settings.host}]" if ":" in settings.host else settings.host
    web.run_app(create_app(settings), host=settings.host, port=settings.port, access_log=None,
                print=lambda _: log.info("打开 http://%s:%d", host, settings.port))
    return 0


def backup(settings: config.Settings, target: str) -> int:
    source = settings.data_dir / "chats.db"
    if not source.is_file():
        print(f"agentwebui：{source} 处没有数据库", file=sys.stderr)
        return 1
    path = Path(target or settings.data_dir / "backups" / f"chats-{time.strftime('%Y%m%d-%H%M%S')}.db")
    path.parent.mkdir(parents=True, exist_ok=True)
    store = Store(source)
    try:
        store.backup(path)
    finally:
        store.close()
    print(path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
