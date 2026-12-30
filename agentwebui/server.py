"""The HTTP API and the web page. A reply streams as server-sent events from the request that sent the message;
the reply runs on its own, so closing the tab does not stop it, and `GET /api/chats/{id}/events` picks it back up."""
from __future__ import annotations

import asyncio
import base64
import binascii
import hashlib
import hmac
import json
import logging
import mimetypes
import os
import re
import secrets
import time
from pathlib import Path
from typing import Any

import aiohttp
from aiohttp import web

from . import __version__, workspace
from .config import Settings, is_loopback
from .providers import ProviderError, Providers, ToolsUnsupported, opaque_id
from .search import NOTE as SEARCH_NOTE, TOOL as SEARCH_TOOL, SearchError, format_results, web_search
from .store import Store
from .turns import Turn

log = logging.getLogger("agentwebui")
STATIC = Path(__file__).parent / "static"
COOKIE = "awl_session"
OPEN_PATHS = {"/", "/embed", "/api/health", "/api/session", "/api/login", "/manifest.webmanifest", "/brand/logo"}
EMBED_MAX_AGE = 300  # seconds an /embed link may live
TEXT_INLINE = 200 * 1024  # a text attachment up to this size goes into a model chat as text
LOGIN_TRIES, LOGIN_WINDOW = 8, 600
# Shown to a model with the system prompt, so a reply can use the page's picker, images and file cards.
# RICH_REPLIES=false in .env leaves it out.
RICH_NOTE = """你正在通过 {brand} 与用户对话，这是一个能渲染 Markdown 的聊天页面。它还能显示：
- 选择器。当让用户做个简短选择确实有帮助时，在回复末尾加一个语言为 `choices` 的代码块，里面放 JSON：{"question": "…", "type": "single", "options": ["A", "B"]}。类型：single、multi（可选 "min"/"max"）、confirm、text、scale（"min"、"max"、"labels"）、number（"min"、"max"、"unit"）、date、select（长列表）、rank。多个问题一起问：{"questions": [ … ]}。用户的回答会作为下一条消息发回来。
- 图片：Markdown ![说明](url)。
- 可下载文件：一个语言为 `file` 并带文件名的代码块，比如 ```file name="report.csv"，里面放文件文本。"""

SETTINGS = web.AppKey("settings", Settings)
STORE = web.AppKey("store", Store)
TEMP = web.AppKey("temp", Store)
PROVIDERS = web.AppKey("providers", Providers)
TURNS = web.AppKey("turns", dict)
TOKEN = web.AppKey("token", str)
HTTP = web.AppKey("http", aiohttp.ClientSession)
LOGINS = web.AppKey("logins", dict)
ASSETS = web.AppKey("assets", str)
EMBEDS = web.AppKey("embeds", dict)  # nonce → expiry of every /embed link already used
LOGO_SIZE = web.AppKey("logo_size", dict)  # {"size": (width, height) | None} once BRAND_LOGO has been read


def create_app(settings: Settings) -> web.Application:
    app = web.Application(middlewares=[guard], client_max_size=(settings.upload_mb * 4 // 3 + 2) * 1024 * 1024)
    app[SETTINGS] = settings
    app[STORE] = Store(settings.data_dir / "chats.db")
    app[TEMP] = Store(":memory:")  # temporary chats: never written to disk, gone on restart
    app[TURNS] = {}
    app[LOGINS] = {}
    app[EMBEDS] = {}
    app[LOGO_SIZE] = {}
    app[TOKEN] = session_token(settings) if settings.password else ""
    app[ASSETS] = _assets_version()
    app.cleanup_ctx.append(_lifetime)
    app.on_response_prepare.append(_revalidate_assets)
    app.on_response_prepare.append(_frame_policy)
    app.add_routes([
        web.get("/", index),
        web.get("/embed", embed),
        web.get("/manifest.webmanifest", manifest),
        web.get("/brand/logo", brand_logo),
        web.get("/api/health", health),
        web.get("/api/session", session_state),
        web.post("/api/login", login),
        web.post("/api/logout", logout),
        web.get("/api/config", config),
        web.get("/api/chats", list_chats),
        web.post("/api/chats", create_chat),
        web.get("/api/chats/{id}", get_chat),
        web.patch("/api/chats/{id}", update_chat),
        web.delete("/api/chats/{id}", delete_chat),
        web.post("/api/chats/{id}/clone", clone_chat),
        web.get("/api/search", search),
        web.post("/api/chats/{id}/messages", send_message),
        web.post("/api/chats/{id}/retry", retry_reply),
        web.post("/api/chats/{id}/version", show_version),
        web.get("/api/chats/{id}/events", follow_chat),
        web.post("/api/chats/{id}/cancel", cancel_chat),
        web.get("/api/chats/{id}/local", chat_local_file),
        web.post("/api/files", upload_file),
        web.get("/api/files/{id}", get_file),
        web.get("/api/projects", list_projects),
        web.post("/api/projects", save_project),
        web.patch("/api/projects/{id}", save_project),
        web.delete("/api/projects/{id}", delete_project),
        web.get("/api/fs/roots", fs_roots),
        web.get("/api/fs/list", fs_list),
        web.get("/api/fs/read", fs_read),
        web.get("/api/fs/raw", fs_raw),
        web.post("/api/fs/write", fs_write),
        web.post("/api/fs/upload", fs_upload),
        web.post("/api/fs/mkdir", fs_mkdir),
        web.post("/api/fs/rename", fs_rename),
        web.post("/api/fs/delete", fs_delete),
        web.get("/api/fs/find", fs_find),
        web.get("/api/fs/grep", fs_grep),
        web.static(f"/assets/{app[ASSETS]}", STATIC),
        web.static("/assets", STATIC),
    ])
    return app


async def _lifetime(app: web.Application):
    http = aiohttp.ClientSession(trust_env=True)  # honour HTTPS_PROXY when the operator sets one
    app[HTTP] = http
    app[PROVIDERS] = Providers(app[SETTINGS].providers, http)
    app[PROVIDERS].locality.start()  # in the background: no page waits for these checks
    yield
    for turn in list(app[TURNS].values()):
        if turn.task:
            turn.task.cancel()
    await asyncio.gather(*(t.task for t in app[TURNS].values() if t.task), return_exceptions=True)
    await app[PROVIDERS].locality.close()
    await http.close()
    app[STORE].close()
    app[TEMP].close()


def _assets_version() -> str:
    """Changes whenever a client file does. The page loads the client from /assets/<version>/, so after an update
    no browser can reuse a module it cached from the old one."""
    digest = hashlib.sha256()
    for path in sorted(STATIC.rglob("*")):
        if path.is_file():
            stat = path.stat()
            digest.update(f"{path.relative_to(STATIC)}:{stat.st_size}:{stat.st_mtime_ns}\n".encode())
    return digest.hexdigest()[:12]


async def _revalidate_assets(request: web.Request, response: web.StreamResponse) -> None:
    """The browser checks every client file on each load (a cheap 304), so an update never mixes old and new
    modules into a blank page."""
    if request.path.startswith("/assets/"):
        response.headers.setdefault("Cache-Control", "no-cache")


async def _frame_policy(request: web.Request, response: web.StreamResponse) -> None:
    """Only this server, and the pages in FRAME_ANCESTORS, may show these pages in a frame."""
    rule = " ".join(("frame-ancestors", "'self'", *request.app[SETTINGS].frame_ancestors))
    policy = response.headers.get("Content-Security-Policy")
    response.headers["Content-Security-Policy"] = f"{policy}; {rule}" if policy else rule


def _cookie_options(request: web.Request) -> dict[str, Any]:
    """Strict by default. A page that may be framed by another site needs SameSite=None, which needs Secure."""
    if request.app[SETTINGS].frame_ancestors:
        return {"httponly": True, "samesite": "None", "secure": True}
    return {"httponly": True, "samesite": "Strict", "secure": _secure(request)}


def embed_link_token(secret: str, now: float | None = None, nonce: str | None = None) -> str:
    """A one-time sign-in link's token, as a framing page makes it: base64url JSON {exp, nonce}, a dot, then the
    hex HMAC-SHA256 of that text with EMBED_SECRET. Here for the tests and for anyone writing the other side."""
    payload = json.dumps({"exp": int((now or time.time()) + 60), "nonce": nonce or secrets.token_hex(16)})
    text = base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")
    return f"{text}.{hmac.new(secret.encode(), text.encode(), hashlib.sha256).hexdigest()}"


async def embed(request: web.Request) -> web.Response:
    """Sign the browser in from a one-time link (`/embed?token=…`) that a page framing this one made with
    EMBED_SECRET, then open the app. Each link works once and for at most five minutes."""
    settings = request.app[SETTINGS]
    if not settings.embed_secret:
        return _error(404, "这个入口还没有开通")
    text, _, signature = request.query.get("token", "").partition(".")
    expected = hmac.new(settings.embed_secret.encode(), text.encode(), hashlib.sha256).hexdigest()
    if not text or not hmac.compare_digest(signature, expected):
        return _error(401, "此链接无效")
    try:
        claims = json.loads(base64.urlsafe_b64decode(text + "=" * (-len(text) % 4)))
        expires, nonce = int(claims["exp"]), str(claims["nonce"])
    except (ValueError, KeyError, TypeError, binascii.Error):
        return _error(401, "此链接无效")
    now = time.time()
    used = request.app[EMBEDS]
    for old in [n for n, e in used.items() if e < now]:
        del used[old]
    if expires < now or expires > now + EMBED_MAX_AGE or nonce in used:
        return _error(401, "此链接已过期，请重新打开对话")
    used[nonce] = expires
    response = web.Response(status=302, headers={"Location": "/", "Cache-Control": "no-store"})
    response.set_cookie(COOKIE, request.app[TOKEN], max_age=60 * 60 * 24 * 30, **_cookie_options(request))
    return response


def session_token(settings: Settings) -> str:
    """The cookie value: an HMAC of the password with a key kept in the data folder. Changing the password signs
    every browser out."""
    key_file = settings.data_dir / "secret.key"
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    if not key_file.exists():
        key_file.write_bytes(secrets.token_bytes(32))
        os.chmod(key_file, 0o600)
    return hmac.new(key_file.read_bytes(), settings.password.encode(), hashlib.sha256).hexdigest()


def _secure(request: web.Request) -> bool:
    """HTTPS, as the browser sees it. Behind a proxy (TRUST_PROXY=true), the proxy says so."""
    if request.app[SETTINGS].trust_proxy:
        return request.headers.get("X-Forwarded-Proto", "").split(",")[0].strip() == "https" or request.secure
    return request.secure


def _client_ip(request: web.Request) -> str:
    if request.app[SETTINGS].trust_proxy and request.headers.get("X-Forwarded-For"):
        return request.headers["X-Forwarded-For"].split(",")[0].strip()
    return request.remote or ""


@web.middleware
async def guard(request: web.Request, handler):
    settings = request.app[SETTINGS]
    if not settings.password and not is_loopback(request.host.rsplit(":", 1)[0].strip("[]")):
        # Without a password only this machine may talk to us; this also refuses DNS-rebinding pages.
        return _error(403, "这个页面只能在这台电脑上打开")
    if request.method not in ("GET", "HEAD"):
        origin = request.headers.get("Origin")
        if origin and origin.split("://", 1)[-1] != request.host:
            return _error(403, "已拒绝跨站请求")
        if request.can_read_body and request.content_type != "application/json":
            return _error(415, "请求格式不对")
    if settings.password and request.path not in OPEN_PATHS and not request.path.startswith("/assets/"):
        if not hmac.compare_digest(request.cookies.get(COOKIE, ""), request.app[TOKEN]):
            return _error(401, "请先登录")
    try:
        return await handler(request)
    except workspace.WorkspaceError as exc:
        return _error(exc.status, str(exc))


def _error(status: int, message: str) -> web.Response:
    return web.json_response({"error": message}, status=status)


async def _body(request: web.Request) -> dict[str, Any]:
    try:
        body = await request.json()
    except ValueError:
        raise web.HTTPBadRequest(text=json.dumps({"error": "请求格式不对"}), content_type="application/json")
    if not isinstance(body, dict):
        raise web.HTTPBadRequest(text=json.dumps({"error": "请求格式不对"}), content_type="application/json")
    return body


def _store(app: web.Application, chat_id: str) -> Store:
    return app[TEMP] if chat_id.startswith("t") else app[STORE]


def _chat_or_404(request: web.Request, allow_legacy: bool = False) -> dict[str, Any]:
    chat_id = request.match_info["id"]
    chat = _store(request.app, chat_id).get_chat(chat_id)
    if chat is not None and chat["kind"] != "model" and not allow_legacy:
        chat = None  # a chat from before agents were removed: kept in the database, never shown or continued
    if chat is None:
        raise web.HTTPNotFound(text=json.dumps({"error": "对话不存在"}), content_type="application/json")
    return chat


async def index(request: web.Request) -> web.Response:
    """The page, with the brand name in its title and the theme color set before the first paint. With BRAND_LOGO set,
    the page is marked so the client shows that logo instead of the one in each theme's ink."""
    settings = request.app[SETTINGS]
    page = (STATIC / "index.html").read_text(encoding="utf-8")
    page = re.sub(r"<title>.*?</title>", f"<title>{_html(settings.brand_name)}</title>", page, count=1)
    page = page.replace('<div id="boot-title">AI 对话</div>', f'<div id="boot-title">{_html(settings.brand_name)}</div>')
    page = page.replace('<html lang="en" class="app">', '<html lang="zh-CN" class="app">')
    if settings.brand_logo:
        page = page.replace('<html lang="zh-CN" class="app">', '<html lang="zh-CN" class="app" data-own-logo>')
        # Icon URLs carry a fingerprint of the configured logo, so changing BRAND_LOGO
        # changes the address and phones fetch the new home-screen icon instead of the old.
        page = page.replace('href="/brand/logo"', f'href="{_logo_url(settings)}"')
        # The boot skeleton's <img> needs the fingerprinted address too: left as
        # plain /brand/logo it serves the phone's cached copy of the old logo.
        # If the custom logo fails to load, fall back to the built-in mark.
        fallback = f"/assets/{request.app[ASSETS]}/brand/mark-violet.svg"
        page = page.replace(
            '<img id="boot-logo" src="/brand/logo"',
            f'<img id="boot-logo" src="{_logo_url(settings)}" '
            f'onerror="this.onerror=null;this.src=\'{fallback}\'"')
        page = page.replace(' onerror="this.hidden=true">', '>')
    page = page.replace('"/assets/', f'"/assets/{request.app[ASSETS]}/')
    return web.Response(text=page, content_type="text/html", headers={"Cache-Control": "no-cache"})


def _html(text: str) -> str:
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


def _logo_url(settings: Settings) -> str:
    """The logo's address; with BRAND_LOGO set it carries a fingerprint of the value,
    so a changed logo is a new address and installed apps pick the new icon up."""
    if not settings.brand_logo:
        return "/brand/logo"
    return "/brand/logo?v=" + hashlib.sha256(settings.brand_logo.encode()).hexdigest()[:12]


def _image_size(data: bytes) -> tuple[int, int] | None:
    """(width, height) from a PNG, JPEG, GIF or WebP header, or None. Just enough
    to declare a custom logo's real size in the manifest; no image library."""
    try:
        if data[:8] == b"\x89PNG\r\n\x1a\n" and data[12:16] == b"IHDR":
            return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
        if data[:6] in (b"GIF87a", b"GIF89a"):
            return int.from_bytes(data[6:8], "little"), int.from_bytes(data[8:10], "little")
        if data[:2] == b"\xff\xd8":  # JPEG: walk the segments to a start-of-frame
            at = 2
            while at + 9 < len(data):
                if data[at] != 0xFF:
                    return None
                marker, length = data[at + 1], int.from_bytes(data[at + 2:at + 4], "big")
                if marker in (0xC0, 0xC1, 0xC2):
                    return int.from_bytes(data[at + 7:at + 9], "big"), int.from_bytes(data[at + 5:at + 7], "big")
                at += 2 + length
        if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
            if data[12:16] == b"VP8X":
                return int.from_bytes(data[24:27], "little") + 1, int.from_bytes(data[27:30], "little") + 1
            if data[12:16] == b"VP8L":
                bits = int.from_bytes(data[21:25], "little")
                return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
            if data[12:16] == b"VP8 ":
                return int.from_bytes(data[26:28], "little") & 0x3FFF, int.from_bytes(data[28:30], "little") & 0x3FFF
    except (IndexError, ValueError):
        pass
    return None


async def _logo_size(request: web.Request) -> tuple[int, int] | None:
    """BRAND_LOGO's real pixel size, read once and cached: from the file, or the
    first bytes of the URL. None for an SVG (it scales) or when it cannot be read."""
    if "size" in request.app[LOGO_SIZE]:
        return request.app[LOGO_SIZE]["size"]
    settings = request.app[SETTINGS]
    data = b""
    try:
        if settings.brand_logo.startswith(("http://", "https://")):
            # trust_env: a deployment behind a proxy still reads the logo's size.
            async with aiohttp.ClientSession(trust_env=True) as http, \
                    http.get(settings.brand_logo, timeout=aiohttp.ClientTimeout(total=5)) as reply:
                data = await reply.content.read(256 * 1024)
        else:
            path = Path(os.path.expanduser(settings.brand_logo))
            if not path.is_file() and settings.brand_logo.startswith("/"):
                path = STATIC / settings.brand_logo.removeprefix("/assets/")
            if path.is_file():
                data = path.read_bytes()[:256 * 1024]
    except (OSError, aiohttp.ClientError, asyncio.TimeoutError):
        data = b""
    request.app[LOGO_SIZE]["size"] = _image_size(data)
    return request.app[LOGO_SIZE]["size"]


async def manifest(request: web.Request) -> web.Response:
    """Lets a phone or desktop install the VPS address as an app, under the brand's name and logo.
    With BRAND_LOGO set every icon is that logo — declared at its real size, for both the
    ordinary and the maskable slot — so the installed app follows the configured logo."""
    settings = request.app[SETTINGS]
    if settings.brand_logo:
        size = await _logo_size(request)
        sizes = f"{size[0]}x{size[1]}" if size else "any"
        icon = {"src": _logo_url(settings), "sizes": sizes, "type": _logo_type(settings)}
        icons = [icon, {**icon, "purpose": "maskable"}]
    else:
        icons = [
            {"src": "/assets/brand/icon-192.png", "sizes": "192x192", "type": "image/png"},
            {"src": "/assets/brand/icon-512.png", "sizes": "512x512", "type": "image/png"},
            {"src": "/assets/brand/maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
            {"src": "/brand/logo", "sizes": "any", "type": "image/svg+xml"}]
    return web.json_response({
        "name": settings.brand_name, "short_name": settings.brand_name[:12], "lang": "zh-CN", "start_url": "/", "display": "standalone",
        "background_color": "#111114", "theme_color": "#111114", "icons": icons},
        content_type="application/manifest+json", headers={"Cache-Control": "no-cache"})


def _logo_type(settings: Settings) -> str:
    return mimetypes.guess_type(settings.brand_logo)[0] or "image/svg+xml" if settings.brand_logo else "image/svg+xml"


async def brand_logo(request: web.Request) -> web.StreamResponse:
    """BRAND_LOGO 的统一出口：登录页、侧栏、favicon、PWA 图标和首屏骨架都指向
    这里。值可以是图片 URL、站内路径（如 /assets/brand/mark-teal.svg）或服务器
    上的文件路径；没配或文件不存在就用内置标志。绝对路径先看磁盘上有没有这个
    文件，有就发文件，没有才当站内路径跳转。不缓存：换 logo 后立刻生效。"""
    settings = request.app[SETTINGS]
    headers = {"Cache-Control": "no-cache"}
    if settings.brand_logo.startswith(("http://", "https://")):
        raise web.HTTPFound(settings.brand_logo, headers=headers)
    path = Path(os.path.expanduser(settings.brand_logo)) if settings.brand_logo else STATIC / "logo.svg"
    if not path.is_file():
        if settings.brand_logo.startswith("/") and not settings.brand_logo.startswith("//"):
            raise web.HTTPFound(settings.brand_logo, headers=headers)
        path = STATIC / "logo.svg"
    return web.FileResponse(path, headers=headers)


async def health(request: web.Request) -> web.Response:
    return web.json_response({"status": "ok", "version": __version__})


async def session_state(request: web.Request) -> web.Response:
    token = request.app[TOKEN]
    signed_in = not token or hmac.compare_digest(request.cookies.get(COOKIE, ""), token)
    return web.json_response({"password_required": bool(token), "email_required": bool(request.app[SETTINGS].login_email),
                              "signed_in": signed_in})


async def login(request: web.Request) -> web.Response:
    """Sign in with PASSWORD (and LOGIN_EMAIL when set). Each address gets a few tries per ten minutes, so a guesser
    can't keep going."""
    settings = request.app[SETTINGS]
    tries = request.app[LOGINS]
    ip, now = _client_ip(request), time.monotonic()
    recent = [t for t in tries.get(ip, []) if now - t < LOGIN_WINDOW]
    if len(recent) >= LOGIN_TRIES:
        return _error(429, "密码错误次数过多，请等待十分钟后再试")
    body = await _body(request)
    # Both are compared every time, so a wrong email takes as long as a wrong password.
    email_ok = hmac.compare_digest(str(body.get("email", "")).strip().lower().encode(), settings.login_email.encode())
    password_ok = bool(settings.password) and hmac.compare_digest(str(body.get("password", "")).encode(),
                                                                  settings.password.encode())
    if not (email_ok and password_ok):
        tries[ip] = [*recent, now]
        await asyncio.sleep(1)
        return _error(401, "邮箱或密码不正确" if settings.login_email else "密码不正确")
    tries.pop(ip, None)
    response = web.json_response({"signed_in": True})
    response.set_cookie(COOKIE, request.app[TOKEN], max_age=60 * 60 * 24 * 30, **_cookie_options(request))
    return response


async def logout(request: web.Request) -> web.Response:
    response = web.json_response({"signed_in": False})
    response.del_cookie(COOKIE, **_cookie_options(request))
    return response


async def config(request: web.Request) -> web.Response:
    settings = request.app[SETTINGS]
    if request.query.get("refresh"):
        request.app[PROVIDERS].forget()
    catalog = await request.app[PROVIDERS].catalog()
    # No agents, no providers: the page gets models (under opaque ids) and nothing that names where they run.
    return web.json_response({
        "models": catalog["models"],
        "models_error": catalog["error"],
        "models_checking": catalog["checking"],
        "workspace": settings.workspace,
        "roots": workspace.roots(settings),
        "user_name": settings.user_name,
        "password": bool(settings.password),
        "system_prompt": bool(settings.system_prompt),
        "rich_replies": settings.rich_replies,
        "web_search": settings.search_available,
        "upload_mb": settings.upload_mb,
        "brand": {"name": settings.brand_name, "logo": _logo_url(settings), "greeting": settings.brand_greeting,
                  "accent": settings.brand_accent, "theme": settings.brand_theme},
        "version": __version__,
    })


def _public_target(app: web.Application, target: str) -> str:
    """A stored "<provider>/<model>" as the page may see it: "<opaque>/<model>"."""
    provider_id, _, model = target.partition("/")
    return f"{opaque_id(provider_id)}/{model}" if model else target


def _resolve_target(app: web.Application, raw: Any) -> str | None:
    """ "model:<opaque>/<model>" from the page, as the stored "<provider>/<model>"; None when it names no model.

    The provider id itself is also accepted, so a target saved by an older page still works; it is never sent back.
    """
    kind, _, target = str(raw or "").partition(":")
    if kind != "model":
        return None
    head, _, model = target.partition("/")
    if not model:
        return None
    providers = app[SETTINGS].providers
    provider = next((p for p in providers if p.id == head or opaque_id(p.id) == head), None)
    return f"{provider.id}/{model}" if provider else None


def _public_message(message: dict[str, Any]) -> dict[str, Any]:
    """A saved message as the page may see it: meta names the model only, never its provider."""
    meta = dict(message.get("meta") or {})
    if isinstance(meta.get("model"), str) and "/" in meta["model"]:
        meta["model"] = meta["model"].partition("/")[2]
    meta.pop("agent", None)
    meta.pop("agent_model", None)
    return {**message, "meta": meta}


def _live(app: web.Application, chat: dict[str, Any]) -> dict[str, Any]:
    return {**chat, "target": _public_target(app, chat["target"]),
            "running": chat["id"] in app[TURNS], "temporary": chat["id"].startswith("t")}


async def list_chats(request: web.Request) -> web.Response:
    return web.json_response([_live(request.app, chat) for chat in request.app[STORE].list_chats()])


async def search(request: web.Request) -> web.Response:
    query = request.query.get("q", "")[:200]
    return web.json_response([_live(request.app, chat) for chat in request.app[STORE].search(query)])


def _model_params(raw: Any) -> dict[str, Any]:
    """The per-chat settings of a model chat: thinking effort, temperature, reply length and instructions."""
    out: dict[str, Any] = {}
    if not isinstance(raw, dict):
        return out
    if raw.get("reasoning_effort") in ("low", "medium", "high"):
        out["reasoning_effort"] = raw["reasoning_effort"]
    if isinstance(raw.get("temperature"), (int, float)) and 0 <= raw["temperature"] <= 2:
        out["temperature"] = round(float(raw["temperature"]), 2)
    if isinstance(raw.get("max_tokens"), int) and 1 <= raw["max_tokens"] <= 1_000_000:
        out["max_tokens"] = raw["max_tokens"]
    if raw.get("web_search"):
        out["web_search"] = True
    if isinstance(raw.get("instructions"), str) and raw["instructions"].strip():
        out["instructions"] = raw["instructions"].strip()[:8000]
    return out


async def create_chat(request: web.Request) -> web.Response:
    store = request.app[STORE]
    body = await _body(request)
    target = _resolve_target(request.app, body.get("target"))
    if target is None:
        return _error(422, "请选择一个模型")
    project_id = str(body.get("project_id") or "")
    if project_id and store.get_project(project_id) is None:
        return _error(422, "项目不存在")
    temporary = bool(body.get("temporary"))
    chat = (request.app[TEMP] if temporary else store).create_chat(
        target, str(body.get("title") or "")[:200], _model_params(body.get("config")), project_id,
        "t" if temporary else "")
    return web.json_response(_live(request.app, chat), status=201)


async def get_chat(request: web.Request) -> web.Response:
    chat = _chat_or_404(request)
    store = _store(request.app, chat["id"])
    body = {**_live(request.app, chat),
            "messages": [_public_message(m) for m in store.messages(chat["id"])]}
    return web.json_response(body)


async def update_chat(request: web.Request) -> web.Response:
    """Rename, pin, archive or move a chat to a project, move it to another model, or change its settings
    (its history is plain messages, so any model reads it)."""
    chat = _chat_or_404(request)
    store = _store(request.app, chat["id"])
    body = await _body(request)
    fields: dict[str, Any] = {}
    if "title" in body:
        fields["title"] = str(body.get("title") or "").strip()[:200]
    for flag in ("pinned", "archived"):
        if flag in body:
            fields[flag] = 1 if body[flag] else 0
    if "project_id" in body:
        project_id = str(body["project_id"] or "")
        if project_id and request.app[STORE].get_project(project_id) is None:
            return _error(422, "项目不存在")
        fields["project_id"] = project_id
    if "config" in body:
        fields["config"] = _model_params(body["config"])
    if "target" in body:
        target = _resolve_target(request.app, body["target"])
        if target is None:
            return _error(422, "请选择一个模型")
        if chat["id"] in request.app[TURNS]:
            return _error(409, "此对话中仍有回复正在生成")
        fields["target"] = target
    store.update_chat(chat["id"], touch="title" in fields or "target" in fields, **fields)
    return web.json_response(_live(request.app, store.get_chat(chat["id"])))  # type: ignore[arg-type]


async def delete_chat(request: web.Request) -> web.Response:
    chat = _chat_or_404(request, allow_legacy=True)  # even a legacy chat can still be deleted by id
    if chat["id"] in request.app[TURNS]:
        return _error(409, "请先停止回复")
    files = _store(request.app, chat["id"]).delete_chat(chat["id"])
    if chat["id"].startswith("t"):  # a temporary chat's files are listed in the main database
        files += request.app[STORE].delete_chat(chat["id"])
    for file_id in files:
        _blob(request.app, file_id).unlink(missing_ok=True)
    return web.Response(status=204)


async def clone_chat(request: web.Request) -> web.Response:
    chat = _chat_or_404(request)
    if chat["id"].startswith("t"):
        return _error(422, "临时对话无法克隆")
    upto = (await _body(request)).get("upto") if request.can_read_body else None
    title = f"{chat['title'] or '新对话'}（{'分支' if upto else '副本'}）"[:200]
    copy = request.app[STORE].clone_chat(chat["id"], title, upto if isinstance(upto, int) else None)
    return web.json_response(_live(request.app, copy), status=201)  # type: ignore[arg-type]


def _attachments(app: web.Application, raw: Any) -> list[dict[str, Any]]:
    if not isinstance(raw, list):
        return []
    files = []
    for file_id in raw[:20]:
        file = app[STORE].get_file(str(file_id))
        if file:
            files.append({k: file[k] for k in ("id", "name", "mime", "size")})
    return files


async def send_message(request: web.Request) -> web.StreamResponse:
    """Send a message. With `edit`, it is a new version of that earlier message: the thread forks there."""
    chat = _chat_or_404(request)
    body = await _body(request)
    text = str(body.get("text") or "").strip()
    files = _attachments(request.app, body.get("files"))
    if not text and not files:
        return _error(422, "消息不能为空")
    turns = request.app[TURNS]
    if chat["id"] in turns:
        return _error(409, "此对话中仍有回复正在生成")
    store = _store(request.app, chat["id"])
    parent = None
    if body.get("edit") is not None:
        edited = store.get_message(chat["id"], int(body["edit"])) if str(body["edit"]).isdigit() else None
        if edited is None or edited["role"] != "user":
            return _error(422, "该消息无法编辑")
        parent = edited["parent"]
    request.app[STORE].claim_files([f["id"] for f in files], chat["id"])
    user = store.add_message(chat["id"], "user", text, meta={"files": files} if files else None, parent=parent)
    user = _public_message(next((m for m in store.messages(chat["id"]) if m["id"] == user["id"]), user))
    if not chat["title"]:
        store.update_chat(chat["id"], title=(text.splitlines()[0] if text else files[0]["name"])[:60])
    return await _stream(request, _start(request.app, chat, user, user))


async def retry_reply(request: web.Request) -> web.StreamResponse:
    """Answer a message again. The new reply is another version beside the old one."""
    chat = _chat_or_404(request)
    if chat["id"] in request.app[TURNS]:
        return _error(409, "此对话中仍有回复正在生成")
    store = _store(request.app, chat["id"])
    thread = store.messages(chat["id"])
    last = next((m for m in reversed(thread) if m["role"] == "user"), None)
    if last is None:
        return _error(422, "没有可回复的消息")
    store.update_chat(chat["id"], touch=False, leaf=last["id"])
    return await _stream(request, _start(request.app, chat, last, None))


async def show_version(request: web.Request) -> web.Response:
    chat = _chat_or_404(request)
    if chat["id"] in request.app[TURNS]:
        return _error(409, "此对话中仍有回复正在生成")
    store = _store(request.app, chat["id"])
    message = (await _body(request)).get("message")
    if not isinstance(message, int) or not store.show_version(chat["id"], message):
        return _error(422, "消息不存在")
    return web.json_response({"messages": [_public_message(m) for m in store.messages(chat["id"])]})


def _start(app: web.Application, chat: dict[str, Any], message: dict[str, Any], user: dict[str, Any] | None) -> Turn:
    turn = Turn(chat["id"])
    if user:
        turn.emit("user", message=user)
    app[TURNS][chat["id"]] = turn
    turn.task = asyncio.create_task(_run(app, chat, message, turn))
    return turn


async def follow_chat(request: web.Request) -> web.StreamResponse:
    chat = _chat_or_404(request)
    turn = request.app[TURNS].get(chat["id"])
    if turn is None:
        return web.Response(status=204)
    return await _stream(request, turn)


async def _stream(request: web.Request, turn: Turn) -> web.StreamResponse:
    response = web.StreamResponse(headers={"Content-Type": "text/event-stream", "Cache-Control": "no-cache",
                                           "X-Accel-Buffering": "no"})
    await response.prepare(request)
    try:
        async for event in turn.follow():
            await response.write(f"data: {json.dumps(event)}\n\n".encode())
    except ConnectionResetError:
        pass  # the viewer left; the reply carries on
    return response


async def cancel_chat(request: web.Request) -> web.Response:
    chat = _chat_or_404(request)
    turn = request.app[TURNS].get(chat["id"])
    if turn is None or turn.task is None:
        return web.Response(status=204)
    turn.cancelled = True
    turn.task.cancel()
    return web.Response(status=202)


# --- files people attach ---
def _blob(app: web.Application, file_id: str) -> Path:
    return app[SETTINGS].data_dir / "files" / file_id


def _save_blob(app: web.Application, chat_id: str, name: str, mime: str, data: bytes, origin: str) -> dict[str, Any]:
    file = app[STORE].add_file(chat_id, Path(name).name[:200] or "文件", mime[:100], len(data), origin)
    path = _blob(app, file["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return file


def _decode(body: dict[str, Any], limit_mb: int) -> bytes:
    try:
        data = base64.b64decode(str(body.get("data") or ""), validate=True)
    except (binascii.Error, ValueError):
        raise web.HTTPUnprocessableEntity(text=json.dumps({"error": "文件内容读不出来，请重新选择文件"}),
                                          content_type="application/json") from None
    if len(data) > limit_mb * 1024 * 1024:
        raise web.HTTPRequestEntityTooLarge(max_size=limit_mb * 1024 * 1024, actual_size=len(data),
                                            text=json.dumps({"error": f"文件大小不能超过 {limit_mb} MB"}),
                                            content_type="application/json")
    return data


async def upload_file(request: web.Request) -> web.Response:
    """Attach a file: `{name, type, data}` with the bytes as base64, or `{path}` of a file in a shared folder.
    It belongs to the chat it is sent in."""
    body = await _body(request)
    settings = request.app[SETTINGS]
    if body.get("path"):
        source = workspace.resolve(settings, str(body["path"]))
        if not source.is_file():
            return _error(404, "文件不存在")
        if source.stat().st_size > settings.upload_mb * 1024 * 1024:
            return _error(413, f"文件大小不能超过 {settings.upload_mb} MB")
        body = {"name": source.name, "type": body.get("type"), "data": ""}
        data = source.read_bytes()
    else:
        data = _decode(body, settings.upload_mb)
    name = str(body.get("name") or "文件")
    mime = str(body.get("type") or mimetypes.guess_type(name)[0] or "application/octet-stream")
    file = _save_blob(request.app, "", name, mime, data, "upload")
    return web.json_response({k: file[k] for k in ("id", "name", "mime", "size")}, status=201)


def _send_file(path: Path, name: str, mime: str, download: bool) -> web.FileResponse:
    # Same origin as the app, so HTML or SVG must never run as a page here: sandbox it and never sniff.
    disposition = "attachment" if download else "inline"
    safe = name.replace('"', "").replace("\n", " ")
    return web.FileResponse(path, headers={
        "Content-Type": mime or "application/octet-stream", "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'",
        "Content-Disposition": f'{disposition}; filename="{safe}"', "Cache-Control": "private, max-age=3600"})


async def get_file(request: web.Request) -> web.StreamResponse:
    file = request.app[STORE].get_file(request.match_info["id"])
    path = _blob(request.app, request.match_info["id"]) if file else None
    if file is None or path is None or not path.is_file():
        return _error(404, "文件不存在")
    return _send_file(path, file["name"], file["mime"], bool(request.query.get("download")))


async def chat_local_file(request: web.Request) -> web.StreamResponse:
    """A file a reply names, served from the shared folders (a relative path is read from WORKSPACE_DIR)."""
    _chat_or_404(request)
    raw = request.query.get("path", "")
    if not raw:
        return _error(422, "没有指定文件")
    path = (Path(request.app[SETTINGS].workspace) / os.path.expanduser(raw)).resolve()
    if not request.app[SETTINGS].allowed(str(path)):
        return _error(403, "该文件不在共享的文件夹范围内")
    if not path.is_file():
        return _error(404, "文件不存在")
    return _send_file(path, path.name, mimetypes.guess_type(path.name)[0] or "application/octet-stream",
                      bool(request.query.get("download")))


# --- projects: a folder, a default model with its settings, and standing instructions ---
def _public_project(app: web.Application, project: dict[str, Any]) -> dict[str, Any]:
    target = project.get("target") or ""
    if target.startswith("model:"):
        target = "model:" + _public_target(app, target[len("model:"):])
    return {**project, "target": target}


async def list_projects(request: web.Request) -> web.Response:
    return web.json_response([_public_project(request.app, p) for p in request.app[STORE].list_projects()])


async def save_project(request: web.Request) -> web.Response:
    settings = request.app[SETTINGS]
    store = request.app[STORE]
    project_id = request.match_info.get("id")
    if project_id and store.get_project(project_id) is None:
        return _error(404, "项目不存在")
    body = await _body(request)
    fields: dict[str, Any] = {}
    if "name" in body or not project_id:
        name = str(body.get("name") or "").strip()[:80]
        if not name:
            return _error(422, "请为项目填写名称")
        fields["name"] = name
    if "folder" in body:
        folder = str(body.get("folder") or "").strip()
        if folder:
            folder = str(Path(os.path.expanduser(folder)).resolve())
            if not os.path.isdir(folder):
                return _error(422, "所选位置不是文件夹")
            if not settings.allowed(folder):
                return _error(403, "所选文件夹不在可用的工作区范围内")
        fields["folder"] = folder
    if "target" in body:
        raw = str(body.get("target") or "")[:200]
        resolved = _resolve_target(request.app, raw) if raw else ""
        if raw and resolved is None:
            return _error(422, "请选择一个模型")
        fields["target"] = f"model:{resolved}" if resolved else ""
    if "instructions" in body:
        fields["instructions"] = str(body.get("instructions") or "")[:8000]
    if "config" in body:
        fields["config"] = body["config"] if isinstance(body["config"], dict) else {}
    project = store.save_project(project_id, **fields)
    return web.json_response(_public_project(request.app, project), status=200 if project_id else 201)


async def delete_project(request: web.Request) -> web.Response:
    if not request.app[STORE].delete_project(request.match_info["id"]):
        return _error(404, "项目不存在")
    return web.Response(status=204)


# --- workspace files, inside FILES_ROOTS ---
def _q(request: web.Request, key: str = "path") -> str:
    return request.query.get(key, "")


async def fs_roots(request: web.Request) -> web.Response:
    return web.json_response(workspace.roots(request.app[SETTINGS]))


async def fs_list(request: web.Request) -> web.Response:
    return web.json_response(workspace.list_dir(request.app[SETTINGS], _q(request), bool(request.query.get("hidden"))))


async def fs_read(request: web.Request) -> web.Response:
    return web.json_response(workspace.read_file(request.app[SETTINGS], _q(request)))


async def fs_raw(request: web.Request) -> web.StreamResponse:
    path = workspace.resolve(request.app[SETTINGS], _q(request))
    if not path.is_file():
        return _error(404, "文件不存在")
    return _send_file(path, path.name, mimetypes.guess_type(path.name)[0] or "application/octet-stream",
                      bool(request.query.get("download")))


async def fs_write(request: web.Request) -> web.Response:
    body = await _body(request)
    return web.json_response(workspace.write_file(request.app[SETTINGS], str(body.get("path") or ""),
                                                  str(body.get("content") or ""), bool(body.get("create"))))


async def fs_upload(request: web.Request) -> web.Response:
    body = await _body(request)
    data = _decode(body, request.app[SETTINGS].upload_mb)
    return web.json_response(workspace.write_bytes(request.app[SETTINGS], str(body.get("folder") or ""),
                                                   str(body.get("name") or ""), data), status=201)


async def fs_mkdir(request: web.Request) -> web.Response:
    body = await _body(request)
    return web.json_response(workspace.make_dir(request.app[SETTINGS], str(body.get("path") or "")), status=201)


async def fs_rename(request: web.Request) -> web.Response:
    body = await _body(request)
    return web.json_response(workspace.rename(request.app[SETTINGS], str(body.get("path") or ""),
                                              str(body.get("to") or "")))


async def fs_delete(request: web.Request) -> web.Response:
    workspace.delete(request.app[SETTINGS], str((await _body(request)).get("path") or ""))
    return web.Response(status=204)


async def fs_find(request: web.Request) -> web.Response:
    return web.json_response(workspace.find_files(request.app[SETTINGS], _q(request), _q(request, "q")[:200]))


async def fs_grep(request: web.Request) -> web.Response:
    query = _q(request, "q")[:200]
    if not query:
        return _error(422, "请输入要搜索的内容")
    return web.json_response(await asyncio.to_thread(
        workspace.grep, request.app[SETTINGS], _q(request), query, bool(request.query.get("regex")),
        bool(request.query.get("case")), _q(request, "include")[:200]))


# --- one reply ---
def _instructions(app: web.Application, chat: dict[str, Any]) -> str:
    settings = app[SETTINGS]
    parts = []
    if settings.system_prompt:
        parts.append(settings.system_prompt)
    project = app[STORE].get_project(chat["project_id"]) if chat.get("project_id") else None
    if project and project["instructions"].strip():
        parts.append(project["instructions"].strip())
    if chat["config"].get("instructions"):
        parts.append(chat["config"]["instructions"])
    if settings.rich_replies:
        parts.append(RICH_NOTE.replace("{brand}", settings.brand_name))
    return "\n\n".join(parts)


def _model_content(app: web.Application, message: dict[str, Any]) -> Any:
    """A user message for an OpenAI-compatible API: plain text, or parts when it carries images or files."""
    files = (message.get("meta") or {}).get("files") or []
    if not files:
        return message["content"]
    parts: list[dict[str, Any]] = []
    for file in files:
        path = _blob(app, file["id"])
        if not path.is_file():
            continue
        if file["mime"].startswith("image/"):
            data = base64.b64encode(path.read_bytes()).decode()
            parts.append({"type": "image_url", "image_url": {"url": f"data:{file['mime']};base64,{data}"}})
        elif file["size"] <= TEXT_INLINE and _is_text(path):
            parts.append({"type": "text", "text": f"<file name=\"{file['name']}\">\n"
                                                  f"{path.read_text(encoding='utf-8', errors='replace')}\n</file>"})
        else:
            parts.append({"type": "text", "text": f"[已附加 {file['name']}（{file['mime']}，{file['size']} 字节）；"
                                                  "这个模型读不了它。]"})
    if message["content"]:
        parts.append({"type": "text", "text": message["content"]})
    return parts


def _is_text(path: Path) -> bool:
    try:
        head = path.read_bytes()[:8192]
        head.decode("utf-8")
        return b"\0" not in head
    except (OSError, UnicodeDecodeError):
        return False


async def _run(app: web.Application, chat: dict[str, Any], message: dict[str, Any], turn: Turn) -> None:
    store, meta = _store(app, chat["id"]), {}
    chat = store.get_chat(chat["id"]) or chat  # the model may have changed since the request was read
    try:
        meta["model"] = chat["target"].partition("/")[2]  # the model name only, never its provider
        history = [{"role": m["role"], "content": _model_content(app, m) if m["role"] == "user" else m["content"]}
                   for m in store.messages(chat["id"]) if m["content"] or (m.get("meta") or {}).get("files")]
        if note := _instructions(app, chat):
            history.insert(0, {"role": "system", "content": note})
        params = {k: chat["config"][k] for k in ("reasoning_effort", "temperature", "max_tokens") if k in chat["config"]}
        searching = bool(chat["config"].get("web_search")) and app[SETTINGS].search_available
        if searching:
            history.insert(1 if history and history[0]["role"] == "system" else 0,
                           {"role": "system", "content": f"今天是{time.strftime('%Y年%m月%d日')}。" + SEARCH_NOTE})
            try:
                await _reply_with_search(app, chat, history, params, turn, meta)
            except ToolsUnsupported:
                if turn.text:
                    raise
                # No tool calling upstream: search first with the question, then answer from the results.
                log.info("chat %s: upstream has no tool calling, searching first", chat["id"])
                meta["search_fallback"] = True
                await _search_first(app, chat, message, history, params, turn, meta)
        else:
            await _reply(app, chat, history, params, turn, meta)
    except asyncio.CancelledError:
        meta["stop_reason"] = "cancelled"
    except ProviderError as exc:
        meta["error"] = str(exc)
        turn.emit("error", message=str(exc))
    except Exception as exc:
        log.exception("reply in chat %s failed", chat["id"])
        meta["error"] = "回复时出了点问题，请再试一次"
        turn.emit("error", message=meta["error"])
    finally:
        if turn.cancelled:
            meta["stop_reason"] = "cancelled"
        meta["seconds"] = turn.seconds
        reply = store.add_message(chat["id"], "assistant", turn.text, turn.parts, meta, parent=message["id"])
        app[TURNS].pop(chat["id"], None)
        saved = next((m for m in store.messages(chat["id"]) if m["id"] == reply["id"]), reply)
        turn.emit("message", message=_public_message(saved))
        turn.finish()


async def _reply(app: web.Application, chat: dict[str, Any], history: list[dict[str, Any]],
                 params: dict[str, Any], turn: Turn, meta: dict[str, Any]) -> list[dict[str, Any]]:
    """One streamed model reply; returns its tool calls (usually none)."""
    calls: list[dict[str, Any]] = []
    async for kind, value in app[PROVIDERS].stream(chat["target"], history, params):
        if kind == "usage":
            meta["usage"] = value
        elif kind == "finish":
            meta["finish"] = value
        elif kind == "tool_calls":
            calls = value
        else:
            turn.add_text("text" if kind == "delta" else "thought", value)
    return calls


async def _do_search(app: web.Application, turn: Turn, query: str,
                     numbered: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Run one search, showing 正在搜索… then its source cards; sources join the reply-wide numbering."""
    part = turn.add_search(query)
    try:
        sources = await web_search(app[HTTP], app[SETTINGS], query)
    except SearchError:
        turn.finish_search(part, None)
        return []
    for source in sources:
        source["n"] = len(numbered) + 1
        numbered.append(source)
    turn.finish_search(part, sources)
    return sources


async def _reply_with_search(app: web.Application, chat: dict[str, Any], history: list[dict[str, Any]],
                             params: dict[str, Any], turn: Turn, meta: dict[str, Any]) -> None:
    """Tool calling: the model decides when to search; results go back as tool messages, up to 3 rounds."""
    numbered: list[dict[str, Any]] = []
    for _ in range(3):
        before = len(turn.text)
        calls = await _reply(app, chat, history, {**params, "tools": [SEARCH_TOOL]}, turn, meta)
        searches = [c for c in calls if c["name"] == "web_search"]
        if not searches:
            return
        history.append({"role": "assistant", "content": turn.text[before:] or None, "tool_calls": [
            {"id": c["id"] or f"call_{i}", "type": "function",
             "function": {"name": c["name"], "arguments": c["arguments"] or "{}"}}
            for i, c in enumerate(calls)]})
        for i, call in enumerate(calls):
            if call["name"] != "web_search":
                content = "这个工具不可用。"
            else:
                try:
                    query = str(json.loads(call["arguments"] or "{}").get("query") or "")
                except ValueError:
                    query = ""
                sources = await _do_search(app, turn, query, numbered) if query else []
                content = format_results(query, sources, sources[0]["n"] if sources else 1)
            history.append({"role": "tool", "tool_call_id": call["id"] or f"call_{i}", "content": content})
    await _reply(app, chat, history, params, turn, meta)  # rounds spent: answer with what was found


async def _search_first(app: web.Application, chat: dict[str, Any], message: dict[str, Any],
                        history: list[dict[str, Any]], params: dict[str, Any],
                        turn: Turn, meta: dict[str, Any]) -> None:
    """Fallback when the upstream cannot call tools: search the question, hand the results over, then answer."""
    query = str(message.get("content") or "").strip()[:200]
    numbered: list[dict[str, Any]] = []
    sources = await _do_search(app, turn, query, numbered) if query else []
    if sources:
        history.insert(len(history) - 1, {"role": "system", "content":
                                           format_results(query, sources) + "\n基于以上搜索结果回答并标注来源编号。"})
    await _reply(app, chat, history, params, turn, meta)
