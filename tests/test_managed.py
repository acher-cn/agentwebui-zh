"""Managed mode: a server that another site frames (EMBED_SECRET, FRAME_ANCESTORS), and LOGIN_EMAIL."""
from __future__ import annotations

import pytest

from agentwebui import config
from agentwebui.server import embed_link_token


SECRET = "s" * 40
DASHBOARD = "https://app.example.com"


def test_embed_settings_are_checked(tmp_path):
    env = tmp_path / ".env"
    env.write_text("EMBED_SECRET=" + SECRET + "\n")
    with pytest.raises(config.ConfigError, match="需要设置 PASSWORD"):
        config.load(env, {})
    env.write_text("PASSWORD=p\nEMBED_SECRET=short\n")
    with pytest.raises(config.ConfigError, match="太短"):
        config.load(env, {})
    env.write_text("PASSWORD=p\nFRAME_ANCESTORS=app.example.com\n")
    with pytest.raises(config.ConfigError, match="完整来源"):
        config.load(env, {})
    env.write_text(f"PASSWORD=p\nEMBED_SECRET={SECRET}\nFRAME_ANCESTORS={DASHBOARD} https://b.example\n")
    settings = config.load(env, {})
    assert settings.frame_ancestors == (DASHBOARD, "https://b.example")


async def test_only_this_server_may_frame_the_page_unless_told(settings_for, client_for):
    plain = await client_for(settings_for())
    assert (await plain.get("/")).headers["Content-Security-Policy"] == "frame-ancestors 'self'"
    framed = await client_for(settings_for(frame_ancestors=(DASHBOARD,)))
    assert (await framed.get("/")).headers["Content-Security-Policy"] == f"frame-ancestors 'self' {DASHBOARD}"


async def test_an_embed_link_signs_in_once(settings_for, client_for):
    client = await client_for(settings_for(password="secret", embed_secret=SECRET, frame_ancestors=(DASHBOARD,)))
    token = embed_link_token(SECRET)
    first = await client.get(f"/embed?token={token}", allow_redirects=False)
    assert first.status == 302 and first.headers["Location"] == "/"
    cookie = first.cookies["awl_session"]
    assert cookie["samesite"] == "None" and cookie["secure"]
    # Secure cookies don't travel over the test's plain HTTP, so hand it back the way a browser on HTTPS would.
    assert (await client.get("/api/chats", headers={"Cookie": f"awl_session={cookie.value}"})).status == 200
    assert (await client.get(f"/embed?token={token}", allow_redirects=False)).status == 401  # used up


async def test_bad_and_old_embed_links_are_refused(settings_for, client_for):
    client = await client_for(settings_for(password="secret", embed_secret=SECRET))
    assert (await client.get(f"/embed?token={embed_link_token('x' * 40)}")).status == 401  # another secret
    assert (await client.get(f"/embed?token={embed_link_token(SECRET, now=1)}")).status == 401  # expired
    token = embed_link_token(SECRET)
    assert (await client.get(f"/embed?token={token[:-2]}00")).status == 401
    assert (await client.get("/embed?token=nonsense")).status == 401
    assert (await client.get("/api/chats")).status == 401
    off = await client_for(settings_for(password="secret"))
    assert (await off.get(f"/embed?token={token}")).status == 404


def test_login_email_is_read(tmp_path):
    env = tmp_path / ".env"
    env.write_text("LOGIN_EMAIL=Admin@Example.com\n")
    with pytest.raises(config.ConfigError, match="需要设置 PASSWORD"):
        config.load(env, {})
    settings = config.load(env, {"PASSWORD": "p"})
    assert settings.login_email == "admin@example.com"


async def test_login_email_is_asked_for_with_the_password(settings_for, client_for):
    client = await client_for(settings_for(password="secret", login_email="admin@example.com"))
    assert (await (await client.get("/api/session")).json())["email_required"] is True
    assert (await client.post("/api/login", json={"password": "secret"})).status == 401
    wrong = await client.post("/api/login", json={"email": "someone@example.com", "password": "secret"})
    assert wrong.status == 401 and (await wrong.json())["error"] == "邮箱或密码不正确"
    assert (await client.post("/api/login", json={"email": "admin@example.com", "password": "no"})).status == 401
    assert (await client.post("/api/login", json={"email": " Admin@Example.com", "password": "secret"})).status == 200
    assert (await client.get("/api/chats")).status == 200


