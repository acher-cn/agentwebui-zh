from __future__ import annotations

import asyncio
import json
import re

import pytest

from agentwebui import config
from agentwebui.providers import opaque_id
from agentwebui.server import SETTINGS

from .conftest import events


def test_env_file_defines_providers_and_ignores_removed_settings(tmp_path):
    env = tmp_path / ".env"
    env.write_text('PROVIDER_OPENAI_URL=https://api.openai.com/v1/\nPROVIDER_OPENAI_KEY="sk-x"\n'
                   "PROVIDER_OPENAI_MODELS=gpt-a, gpt-b\n"
                   "AGENT_CLAUDE_COMMAND=claude-agent-acp\nAGENT_IDLE_MINUTES=5\n"
                   "NOTIFY_WEBHOOK=https://example.com/hook\nLOCK_MODEL=true\nLOCK_FOLDER=true\n"
                   "# a comment\nPORT=4000  # inline comment\n")
    settings = config.load(env, environ={})  # lines for removed features are ignored, never an error
    assert settings.port == 4000
    assert settings.provider("openai").url == "https://api.openai.com/v1"
    assert settings.provider("openai").models == ("gpt-a", "gpt-b")
    assert settings.brand_theme == "system"  # a new browser follows the system
    assert not hasattr(settings, "agents") and not hasattr(settings, "notify_webhook")


def test_a_value_can_name_an_environment_variable(tmp_path):
    env = tmp_path / ".env"
    env.write_text("PROVIDER_OPENAI_URL=https://api.openai.com/v1\nPROVIDER_OPENAI_KEY=${OPENAI_API_KEY}\n")
    assert config.load(env, environ={"OPENAI_API_KEY": "sk-env"}).provider("openai").key == "sk-env"
    assert config.load(env, environ={}).provider("openai").key == ""


def test_environment_wins_and_a_public_host_needs_a_password(tmp_path):
    env = tmp_path / ".env"
    env.write_text("PORT=4000\n")
    assert config.load(env, environ={"PORT": "5000"}).port == 5000
    with pytest.raises(config.ConfigError, match="PASSWORD"):
        config.load(env, environ={"HOST": "0.0.0.0"})
    assert config.load(env, environ={"HOST": "0.0.0.0", "PASSWORD": "pw"}).host == "0.0.0.0"


async def test_models_are_listed_under_opaque_ids(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    body = await (await client.get("/api/config")).json()
    assert [m["model"] for m in body["models"]] == ["large", "small"]
    assert [m["id"] for m in body["models"]] == [f"{opaque_id('local')}/large", f"{opaque_id('local')}/small"]
    assert all(set(m) == {"id", "model", "local"} for m in body["models"])
    # No agents, no providers, and nothing naming the provider or where it lives.
    for gone in ("agents", "providers", "lock_model", "lock_folder", "webhook"):
        assert gone not in body
    shown = json.dumps(body)
    assert "Local" not in shown and "127.0.0.1" not in json.dumps(body["models"])
    assert body["models_error"] is False and body["brand"]["theme"] == "system"


async def test_a_model_reply_streams_and_is_saved_with_the_history(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    first = await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    assert "".join(e["text"] for e in first if e["type"] == "delta") == "Hello there"
    assert [e["text"] for e in first if e["type"] == "thought"] == ["Hmm."]
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Again"}))
    assert [m["content"] for m in fake_openai.seen[-1]["messages"]] == ["Hi", "Hello there", "Again"]
    saved = await (await client.get(f"/api/chats/{chat['id']}")).json()
    assert saved["title"] == "Hi"
    assert [m["role"] for m in saved["messages"]] == ["user", "assistant", "user", "assistant"]
    reply = saved["messages"][1]
    assert reply["meta"]["usage"]["completion_tokens"] == 2
    assert reply["meta"]["model"] == "small"  # never the provider and reply["meta"]["seconds"] >= 0
    thought, text = reply["parts"]
    assert thought["type"] == "thought" and thought["text"] == "Hmm." and thought["seconds"] >= 0
    assert text == {"type": "text", "text": "Hello there"}


async def test_a_provider_error_is_shown_and_saved(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/broken"})).json()
    got = await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    error = next(e["message"] for e in got if e["type"] == "error")
    assert "暂时用不了" in error and "no such model" not in error and "Local" not in error
    saved = await (await client.get(f"/api/chats/{chat['id']}")).json()
    assert saved["messages"][-1]["meta"]["error"] == error


async def test_stop_cancels_the_reply(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/slow"})).json()
    response = await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "go"})
    async for line in response.content:
        if line.startswith(b"data: ") and json.loads(line[6:])["type"] == "delta":
            assert (await client.post(f"/api/chats/{chat['id']}/cancel")).status == 202
    saved = await (await client.get(f"/api/chats/{chat['id']}")).json()
    assert saved["messages"][-1]["content"] == "Working"
    assert saved["messages"][-1]["meta"]["stop_reason"] == "cancelled"
    assert not saved["running"]


async def test_a_reload_follows_the_running_reply(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/slow"})).json()
    first = await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "go"})
    await first.content.readline()
    first.close()  # the tab closes; the reply keeps running
    await asyncio.sleep(0.3)
    assert (await (await client.get(f"/api/chats/{chat['id']}")).json())["running"]
    assert (await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "again"})).status == 409
    again = await client.get(f"/api/chats/{chat['id']}/events")
    await client.post(f"/api/chats/{chat['id']}/cancel")
    kinds = [e["type"] for e in await events(again)]
    assert kinds[0] == "user" and "delta" in kinds and kinds[-1] == "end"


async def test_a_password_guards_everything_but_sign_in(settings_for, client_for):
    client = await client_for(settings_for(password="secret"))
    assert (await client.get("/api/chats")).status == 401
    assert (await client.get("/")).status == 200
    assert (await (await client.get("/api/session")).json()) == {"password_required": True, "email_required": False,
                                                                  "signed_in": False}
    assert (await client.post("/api/login", json={"password": "wrong"})).status == 401
    assert (await client.post("/api/login", json={"password": "secret"})).status == 200
    assert (await client.get("/api/chats")).status == 200


async def test_cross_site_and_non_json_writes_are_refused(settings_for, client_for):
    client = await client_for(settings_for())
    refused = await client.post("/api/chats", json={"target": "model:local/small"}, headers={"Origin": "https://evil.test"})
    assert refused.status == 403
    assert (await client.post("/api/chats", data="target=model:local/small",
                              headers={"Content-Type": "text/plain"})).status == 415
    assert (await client.get("/api/chats", headers={"Host": "evil.test"})).status == 403


async def test_search_finds_titles_and_message_text(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Plan the trip"}))
    by_title = await (await client.get("/api/search", params={"q": "trip"})).json()
    assert [c["id"] for c in by_title] == [chat["id"]] and by_title[0]["in_title"]
    by_text = await (await client.get("/api/search", params={"q": "there"})).json()
    assert by_text[0]["snippet"].startswith("Hello there")
    assert await (await client.get("/api/search", params={"q": "100%"})).json() == []


async def test_retry_replaces_the_last_reply(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    got = await events(await client.post(f"/api/chats/{chat['id']}/retry"))
    assert [e["type"] for e in got][0] != "user"
    saved = await (await client.get(f"/api/chats/{chat['id']}")).json()
    assert [m["role"] for m in saved["messages"]] == ["user", "assistant"]
    assert [m["content"] for m in fake_openai.seen[-1]["messages"]] == ["Hi"]


async def test_a_chat_can_switch_models_by_opaque_id(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats",
                                   json={"target": f"model:{opaque_id('local')}/small"})).json()
    assert chat["target"] == f"{opaque_id('local')}/small" and "local" not in chat["target"].split("/")[0]
    moved = await client.patch(f"/api/chats/{chat['id']}",
                               json={"target": f"model:{opaque_id('local')}/large"})
    assert (await moved.json())["target"] == f"{opaque_id('local')}/large"
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    assert fake_openai.seen[-1]["model"] == "large"


async def test_removed_features_are_gone(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    assert (await client.post("/api/chats", json={"target": "agent:fake"})).status == 422
    assert (await client.post("/api/chats", json={"target": "model:nope/small"})).status == 422
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    for method, path in (("GET", "/api/agents/fake/options"), ("GET", "/api/agents/fake/quota"),
                         ("POST", "/api/agents/fake/provider"), ("POST", f"/api/chats/{chat['id']}/mode"),
                         ("POST", f"/api/chats/{chat['id']}/config"),
                         ("POST", f"/api/chats/{chat['id']}/permissions/q1"),
                         ("GET", "/api/git/status"), ("POST", "/api/git/commit"), ("POST", "/api/git/clone")):
        assert (await client.request(method, path, json={})).status == 404, path


async def test_a_legacy_agent_chat_is_kept_but_never_shown_or_continued(tmp_path, settings_for, client_for,
                                                                          fake_openai):
    import sqlite3
    data = tmp_path / "data"
    data.mkdir()
    db = sqlite3.connect(data / "chats.db")
    db.executescript("""
        CREATE TABLE chats (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, target TEXT NOT
            NULL, cwd TEXT NOT NULL DEFAULT '', session_id TEXT NOT NULL DEFAULT '', created_at REAL NOT NULL,
            updated_at REAL NOT NULL);
        CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, role TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '', parts TEXT NOT NULL DEFAULT '[]', meta TEXT NOT NULL DEFAULT '{}',
            created_at REAL NOT NULL);
        INSERT INTO chats VALUES ('a1', 'Old agent', 'agent', 'claude', '/work', 'sess-1', 1, 2);
        INSERT INTO messages (chat_id, role, content, created_at) VALUES ('a1', 'user', 'hello legacy', 1);
    """)
    db.commit()
    db.close()
    client = await client_for(settings_for(fake_openai=fake_openai))
    assert await (await client.get("/api/chats")).json() == []
    assert await (await client.get("/api/search", params={"q": "legacy"})).json() == []
    assert (await client.get("/api/chats/a1")).status == 404
    assert (await client.post("/api/chats/a1/messages", json={"text": "hi"})).status == 404
    assert (await client.post("/api/chats/a1/clone", json={})).status == 404
    assert (await client.delete("/api/chats/a1")).status == 204  # still deletable by id


async def test_listed_models_are_shown_and_a_down_provider_is_a_generic_error(tmp_path, client_for, fake_openai):
    from agentwebui.config import Provider
    from .conftest import make_settings
    settings = make_settings(tmp_path)
    listed = Provider("listed", "Listed", str(fake_openai.make_url("/v1")).rstrip("/"), "", ("only-this",))
    gone = Provider("gone", "Gone", "http://127.0.0.1:9/v1", "", ("x",))
    client = await client_for(settings.__class__(**{**settings.__dict__, "providers": (listed, gone)}))
    body = await (await client.get("/api/config")).json()
    assert [m["model"] for m in body["models"]] == ["only-this", "x"]
    assert body["models_error"] is True  # one provider is down; which one is never said
    assert "Gone" not in json.dumps(body) and "127.0.0.1:9" not in json.dumps(body)


# --- files in and out ---
def tmp_path_of(client):
    return client.app[SETTINGS].data_dir


def _b64(data: bytes) -> str:
    import base64
    return base64.b64encode(data).decode()


async def _upload(client, name, data, mime):
    response = await client.post("/api/files", json={"name": name, "type": mime, "data": _b64(data)})
    assert response.status == 201
    return await response.json()


async def test_a_model_chat_sends_images_and_text_files_as_parts(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    image = await _upload(client, "cat.png", b"\x89PNG\r\n", "image/png")
    notes = await _upload(client, "notes.md", b"# Notes\n", "text/markdown")
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages",
                                   json={"text": "What is this?", "files": [image["id"], notes["id"]]}))
    parts = fake_openai.seen[-1]["messages"][-1]["content"]
    assert parts[0]["image_url"]["url"].startswith("data:image/png;base64,")
    assert "# Notes" in parts[1]["text"] and parts[2] == {"type": "text", "text": "What is this?"}
    saved = await (await client.get(f"/api/chats/{chat['id']}")).json()
    assert [f["name"] for f in saved["messages"][0]["meta"]["files"]] == ["cat.png", "notes.md"]
    assert (await (await client.get(f"/api/files/{image['id']}")).read()) == b"\x89PNG\r\n"
    assert (await client.delete(f"/api/chats/{chat['id']}")).status == 204
    assert (await client.get(f"/api/files/{image['id']}")).status == 404
    assert not (tmp_path_of(client) / "files" / image["id"]).exists()


async def test_a_file_a_reply_names_is_served_from_the_workspace(settings_for, client_for, fake_openai, tmp_path):
    (tmp_path / "chart.svg").write_text("<svg></svg>")
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    local = await client.get(f"/api/chats/{chat['id']}/local", params={"path": "chart.svg"})
    assert local.status == 200 and "sandbox" in local.headers["Content-Security-Policy"]
    assert (await client.get(f"/api/chats/{chat['id']}/local", params={"path": "/etc/passwd"})).status == 403
    assert (await client.get(f"/api/chats/{chat['id']}/local", params={"path": "../outside"})).status == 403


async def test_uploaded_html_never_runs_as_a_page(settings_for, client_for):
    client = await client_for(settings_for())
    page = await _upload(client, "x.html", b"<script>alert(1)</script>", "text/html")
    response = await client.get(f"/api/files/{page['id']}")
    assert response.headers["Content-Security-Policy"].startswith("sandbox")
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    download = await client.get(f"/api/files/{page['id']}", params={"download": "1"})
    assert download.headers["Content-Disposition"].startswith("attachment")
    assert (await client.post("/api/files", json={"name": "x", "data": "not base64!"})).status == 422


async def test_a_file_in_a_shared_folder_can_be_attached(settings_for, client_for, tmp_path):
    client = await client_for(settings_for())
    (tmp_path / "notes.md").write_text("# Plan\n")
    attached = await (await client.post("/api/files", json={"path": str(tmp_path / "notes.md")})).json()
    assert attached["name"] == "notes.md" and attached["mime"] == "text/markdown" and attached["size"] == 7
    assert (await client.post("/api/files", json={"path": "/etc/hostname"})).status == 403


# --- versions, organizing, temporary chats, projects ---
async def test_editing_a_message_adds_a_version_and_both_stay(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    first = (await (await client.get(f"/api/chats/{chat['id']}")).json())["messages"]
    got = await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hello", "edit": first[0]["id"]}))
    assert len(next(e for e in got if e["type"] == "user")["message"]["siblings"]) == 2
    assert [m["content"] for m in fake_openai.seen[-1]["messages"]] == ["Hello"]
    thread = (await (await client.get(f"/api/chats/{chat['id']}")).json())["messages"]
    assert [m["content"] for m in thread] == ["Hello", "Hello there"]
    assert thread[0]["siblings"] == [first[0]["id"], thread[0]["id"]]
    back = await (await client.post(f"/api/chats/{chat['id']}/version", json={"message": first[0]["id"]})).json()
    assert [m["content"] for m in back["messages"]] == ["Hi", "Hello there"]
    assert back["messages"][1]["id"] == first[1]["id"]


async def test_regenerating_keeps_the_earlier_reply_as_a_version(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    await events(await client.post(f"/api/chats/{chat['id']}/retry"))
    thread = (await (await client.get(f"/api/chats/{chat['id']}")).json())["messages"]
    assert len(thread) == 2 and len(thread[1]["siblings"]) == 2


async def test_chats_can_be_pinned_archived_cloned_and_tuned(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai))
    one = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    two = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    await client.patch(f"/api/chats/{one['id']}", json={"pinned": True})
    await client.patch(f"/api/chats/{two['id']}", json={"archived": True})
    listed = await (await client.get("/api/chats")).json()
    assert listed[0]["id"] == one["id"] and listed[0]["pinned"] and listed[1]["archived"]
    tuned = await client.patch(f"/api/chats/{one['id']}", json={"config": {"temperature": 0.3, "max_tokens": 50,
                                                                          "reasoning_effort": "high", "bogus": 1}})
    assert (await tuned.json())["config"] == {"temperature": 0.3, "max_tokens": 50, "reasoning_effort": "high"}
    await events(await client.post(f"/api/chats/{one['id']}/messages", json={"text": "Hi"}))
    assert fake_openai.seen[-1]["temperature"] == 0.3 and fake_openai.seen[-1]["max_tokens"] == 50
    assert fake_openai.seen[-1]["reasoning_effort"] == "high"
    # An upstream that rejects reasoning_effort gets one retry without it, not a failed reply.
    strict = await (await client.post("/api/chats", json={"target": "model:local/noeffort",
                                                           "config": {"reasoning_effort": "low"}})).json()
    reply = await events(await client.post(f"/api/chats/{strict['id']}/messages", json={"text": "Hi"}))
    assert not any(e["type"] == "error" for e in reply)
    assert fake_openai.seen[-2]["reasoning_effort"] == "low" and "reasoning_effort" not in fake_openai.seen[-1]
    # Invalid effort values are dropped, not stored.
    bad = await client.patch(f"/api/chats/{strict['id']}", json={"config": {"reasoning_effort": "max"}})
    assert (await bad.json())["config"] == {}
    copy = await (await client.post(f"/api/chats/{one['id']}/clone")).json()
    copied = await (await client.get(f"/api/chats/{copy['id']}")).json()
    assert copy["title"] == "Hi（副本）" and [m["content"] for m in copied["messages"]] == ["Hi", "Hello there"]
    await events(await client.post(f"/api/chats/{one['id']}/messages", json={"text": "More"}))
    thread = (await (await client.get(f"/api/chats/{one['id']}")).json())["messages"]
    branch = await (await client.post(f"/api/chats/{one['id']}/clone", json={"upto": thread[1]["id"]})).json()
    branched = await (await client.get(f"/api/chats/{branch['id']}")).json()
    assert branch["title"] == "Hi（分支）" and len(branched["messages"]) == 2


async def test_a_temporary_chat_is_never_saved(settings_for, client_for, fake_openai, tmp_path):
    client = await client_for(settings_for(fake_openai=fake_openai))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small", "temporary": True})).json()
    assert chat["temporary"]
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "secret plans"}))
    assert (await (await client.get(f"/api/chats/{chat['id']}")).json())["messages"][1]["content"] == "Hello there"
    assert await (await client.get("/api/chats")).json() == []
    assert await (await client.get("/api/search", params={"q": "secret"})).json() == []
    assert b"secret plans" not in (tmp_path / "data" / "chats.db").read_bytes()
    assert (await client.delete(f"/api/chats/{chat['id']}")).status == 204
    assert (await client.get(f"/api/chats/{chat['id']}")).status == 404


async def test_a_project_gives_its_chats_a_folder_and_instructions(settings_for, client_for, fake_openai, tmp_path):
    client = await client_for(settings_for(fake_openai=fake_openai))
    folder = tmp_path / "site"
    folder.mkdir()
    project = await (await client.post("/api/projects",
                                       json={"name": "Site", "folder": str(folder),
                                             "target": f"model:{opaque_id('local')}/small",
                                             "instructions": "Use British English."})).json()
    assert project["target"] == f"model:{opaque_id('local')}/small"
    assert (await client.post("/api/projects", json={"name": "x", "target": "agent:fake"})).status == 422
    chat = await (await client.post("/api/chats", json={"target": "model:local/small",
                                                        "project_id": project["id"]})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    assert fake_openai.seen[-1]["messages"][0] == {"role": "system", "content": "Use British English."}
    renamed = await client.patch(f"/api/projects/{project['id']}", json={"name": "Website"})
    assert (await renamed.json())["name"] == "Website"
    assert [p["name"] for p in await (await client.get("/api/projects")).json()] == ["Website"]
    assert (await client.post("/api/projects", json={"name": "x", "folder": "/etc"})).status == 403
    assert (await client.delete(f"/api/projects/{project['id']}")).status == 204
    assert (await (await client.get(f"/api/chats/{chat['id']}")).json())["project_id"] == ""


async def test_the_rich_reply_note_is_sent_to_the_model(settings_for, client_for, fake_openai):
    client = await client_for(settings_for(fake_openai=fake_openai, rich_replies=True, brand_name="AI 对话"))
    chat = await (await client.post("/api/chats", json={"target": "model:local/small"})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "Hi"}))
    system = fake_openai.seen[-1]["messages"][0]
    assert system["role"] == "system" and "```choices" not in system["content"] and "`choices`" in system["content"]
    assert "通过 AI 对话 与用户对话" in system["content"] and "AgentWebUI" not in system["content"]


# --- workspace files ---
async def test_the_file_manager_works_inside_the_roots_only(settings_for, client_for, tmp_path):
    client = await client_for(settings_for())
    (tmp_path / "src").mkdir()
    (tmp_path / "src" / "app.py").write_text("print('hi')\n")
    listing = await (await client.get("/api/fs/list", params={"path": str(tmp_path)})).json()
    assert [e["name"] for e in listing["entries"] if e["dir"]] == ["data", "src"]
    read = await (await client.get("/api/fs/read", params={"path": str(tmp_path / "src" / "app.py")})).json()
    assert read["text"] == "print('hi')\n"
    await client.post("/api/fs/write", json={"path": str(tmp_path / "src" / "app.py"), "content": "x = 1\n"})
    assert (tmp_path / "src" / "app.py").read_text() == "x = 1\n"
    assert (await client.post("/api/fs/mkdir", json={"path": str(tmp_path / "docs")})).status == 201
    await client.post("/api/fs/rename", json={"path": str(tmp_path / "docs"), "to": str(tmp_path / "notes")})
    up = await client.post("/api/fs/upload", json={"folder": str(tmp_path / "notes"), "name": "a.txt",
                                                    "data": _b64(b"one")})
    again = await client.post("/api/fs/upload", json={"folder": str(tmp_path / "notes"), "name": "a.txt",
                                                       "data": _b64(b"two")})
    assert (await up.json())["name"] == "a.txt" and (await again.json())["name"] == "a (2).txt"
    found = await (await client.get("/api/fs/find", params={"path": str(tmp_path), "q": "apy"})).json()
    assert found[0]["rel"] == "src/app.py"
    grep = await (await client.get("/api/fs/grep", params={"path": str(tmp_path), "q": "X = 1"})).json()
    assert grep["files"][0]["hits"] == [{"line": 1, "text": "x = 1"}]
    assert (await client.post("/api/fs/delete", json={"path": str(tmp_path / "notes")})).status == 204
    assert not (tmp_path / "notes").exists()
    (tmp_path / "escape").symlink_to("/etc")
    for path in ("/etc/passwd", str(tmp_path / ".." / "x"), str(tmp_path / "escape" / "passwd")):
        assert (await client.get("/api/fs/read", params={"path": path})).status == 403
    assert (await client.post("/api/fs/delete", json={"path": str(tmp_path)})).status == 403
    assert (await client.get("/api/fs/raw", params={"path": "/etc/hostname"})).status == 403


# --- running on a server ---
async def test_wrong_passwords_are_limited(settings_for, client_for):
    client = await client_for(settings_for(password="secret"))
    from agentwebui import server
    server.LOGIN_TRIES = 2
    try:
        for _ in range(2):
            assert (await client.post("/api/login", json={"password": "no"})).status == 401
        assert (await client.post("/api/login", json={"password": "secret"})).status == 429
    finally:
        server.LOGIN_TRIES = 8


async def test_behind_a_trusted_proxy_the_cookie_is_secure(settings_for, client_for):
    client = await client_for(settings_for(password="secret", trust_proxy=True))
    response = await client.post("/api/login", json={"password": "secret"}, headers={"X-Forwarded-Proto": "https"})
    assert "Secure" in response.headers["Set-Cookie"]


async def test_the_brand_names_the_page_and_the_installable_app(settings_for, client_for):
    client = await client_for(settings_for(brand_name="Hostel AI"))
    assert "<title>Hostel AI</title>" in await (await client.get("/")).text()
    manifest = await (await client.get("/manifest.webmanifest")).json()
    assert manifest["name"] == "Hostel AI"
    assert (await client.get("/brand/logo")).status == 200
    assert (await (await client.get("/api/config")).json())["brand"]["name"] == "Hostel AI"


async def test_the_installable_app_has_the_logo_in_every_size_it_needs(settings_for, client_for):
    client = await client_for(settings_for(password="secret"))
    icons = (await (await client.get("/manifest.webmanifest")).json())["icons"]
    assert {(i["sizes"], i.get("purpose", "any")) for i in icons} >= {("192x192", "any"), ("512x512", "any"), ("512x512", "maskable")}
    for icon in icons:  # open before sign-in, like the sign-in page's own logo
        assert (await client.get(icon["src"])).status == 200
    assert "data-own-logo" not in await (await client.get("/")).text()


async def test_a_brand_logo_replaces_the_logo_of_every_theme(settings_for, client_for, tmp_path):
    logo = tmp_path / "hostel.png"
    # A real 940x940 PNG header: the manifest declares the logo at its true size,
    # for the ordinary and the maskable slot alike, under a fingerprinted address.
    logo.write_bytes(b"\x89PNG\r\n\x1a\n" + (13).to_bytes(4, "big") + b"IHDR"
                     + (940).to_bytes(4, "big") + (940).to_bytes(4, "big") + b"\x08\x06\x00\x00\x00")
    client = await client_for(settings_for(brand_logo=str(logo)))
    page = await (await client.get("/")).text()
    assert '<html lang="zh-CN" class="app" data-own-logo>' in page
    icons = (await (await client.get("/manifest.webmanifest")).json())["icons"]
    assert [(i["sizes"], i.get("purpose", "any"), i["type"]) for i in icons] == [
        ("940x940", "any", "image/png"), ("940x940", "maskable", "image/png")]
    assert icons[0]["src"].startswith("/brand/logo?v=") and f'href="{icons[0]["src"]}"' in page  # apple-touch-icon too
    # 骨架屏 img 也必须走指纹地址，否则手机拿缓存的旧 logo；加载失败回退内置标志
    assert f'<img id="boot-logo" src="{icons[0]["src"]}"' in page
    assert "mark-violet.svg" in page and 'src="/brand/logo"' not in page
    logo_reply = await client.get(icons[0]["src"])
    assert logo_reply.status == 200 and logo_reply.headers["Cache-Control"] == "no-cache"


async def test_a_brand_logo_can_be_a_url_or_a_site_path(settings_for, client_for):
    # BRAND_LOGO 也可以是图片 URL 或站内路径，/brand/logo 统一跳转过去；
    # 页面照样打 data-own-logo 标记，前端各处 logo 都走这个出口。
    client = await client_for(settings_for(brand_logo="https://example.com/logo.png"))
    response = await client.get("/brand/logo", allow_redirects=False)
    assert response.status == 302 and response.headers["Location"] == "https://example.com/logo.png"
    assert "data-own-logo" in await (await client.get("/")).text()

    client = await client_for(settings_for(brand_logo="/assets/brand/mark-teal.svg"))
    response = await client.get("/brand/logo", allow_redirects=False)
    assert response.status == 302 and response.headers["Location"] == "/assets/brand/mark-teal.svg"
    assert (await client.get("/brand/logo")).status == 200  # 跟着跳转能拿到图


async def test_the_browser_checks_client_files_after_an_update(settings_for, client_for):
    client = await client_for(settings_for())
    response = await client.get("/assets/js/main.js")
    assert response.status == 200 and response.headers["Cache-Control"] == "no-cache"


async def test_the_page_loads_the_client_from_an_address_that_changes_with_it(settings_for, client_for):
    client = await client_for(settings_for())
    page = await (await client.get("/")).text()
    script = re.search(r'<script type="module" src="(/assets/[0-9a-f]{12}/js/main\.js)"', page)
    assert script and (await client.get(script.group(1))).status == 200
    assert '"/assets/css/' not in page


async def test_the_page_carries_an_inline_boot_skeleton(settings_for, client_for):
    # 加载时不白屏（学灵绘）：骨架和看门狗都内联在入口里，JS 没跑起来也看得见；
    # 品牌名进骨架标题，入口与 manifest 都不许缓存旧的。
    client = await client_for(settings_for(brand_name="小芒 AI"))
    response = await client.get("/")
    page = await response.text()
    assert response.headers["Cache-Control"] == "no-cache"
    assert 'id="boot-skeleton"' in page and '<div id="boot-title">小芒 AI</div>' in page
    assert '<img id="boot-logo" src="/brand/logo"' in page  # 骨架 logo 与全站同源
    assert "正在加载" in page and "__awMounted" in page and "aw-boot-reload" in page
    manifest = await client.get("/manifest.webmanifest")
    assert manifest.headers["Cache-Control"] == "no-cache"


async def test_every_logo_the_client_names_is_served(settings_for, client_for):
    from agentwebui.server import STATIC
    client = await client_for(settings_for())
    names = re.findall(r"'([\w-]+\.(?:svg|png))'", (STATIC / "js" / "logos.js").read_text())
    assert len(names) >= 10
    for name in names:
        assert (await client.get(f"/assets/logos/{name}")).status == 200, name


def test_an_older_database_gains_versions_and_settings(tmp_path):
    import sqlite3
    from agentwebui.store import Store
    path = tmp_path / "old.db"
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE chats (id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL, target TEXT NOT
            NULL, cwd TEXT NOT NULL DEFAULT '', session_id TEXT NOT NULL DEFAULT '', created_at REAL NOT NULL,
            updated_at REAL NOT NULL);
        CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, role TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '', parts TEXT NOT NULL DEFAULT '[]', meta TEXT NOT NULL DEFAULT '{}',
            created_at REAL NOT NULL);
        INSERT INTO chats VALUES ('c1', 'Old', 'model', 'p/m', '', '', 1, 1);
        INSERT INTO chats VALUES ('a1', 'Old agent', 'agent', 'claude', '/work', 'sess-1', 1, 2);
        INSERT INTO messages (chat_id, role, content, created_at) VALUES ('c1', 'user', 'a', 1), ('c1', 'assistant',
            'b', 2), ('c1', 'user', 'c', 3);
    """)
    db.commit()
    db.close()
    store = Store(path)
    assert [c["id"] for c in store.list_chats()] == ["c1"]  # the legacy agent chat is kept but never listed
    assert store.get_chat("a1")["title"] == "Old agent" and "cwd" not in store.get_chat("a1")
    assert store.search("Old agent") == [] and store.clone_chat("a1", "copy") is None
    assert [m["content"] for m in store.messages("c1")] == ["a", "b", "c"]
    assert store.get_chat("c1")["config"] == {} and store.get_chat("c1")["pinned"] is False
    backup = tmp_path / "copy.db"
    store.backup(backup)
    assert Store(backup).get_chat("c1")["title"] == "Old"


def test_the_backup_command_copies_the_database(tmp_path, monkeypatch):
    from agentwebui.__main__ import main
    from agentwebui.store import Store
    monkeypatch.setenv("AWL_ENV_FILE", str(tmp_path / "none.env"))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "data"))
    Store(tmp_path / "data" / "chats.db").create_chat("p/m", title="Keep me")
    assert main(["backup", str(tmp_path / "copy.db")]) == 0
    assert Store(tmp_path / "copy.db").list_chats()[0]["title"] == "Keep me"
    assert main(["nonsense"]) == 2




async def test_web_search_tool_calling(settings_for, client_for, fake_openai, fake_search):
    settings = settings_for(fake_openai=fake_openai, search_api_key="sk-test", search_api_url=fake_search.url)
    client = await client_for(settings)
    assert (await (await client.get("/api/config")).json())["web_search"] is True
    chat = await (await client.post("/api/chats", json={"target": "model:local/searcher",
                                                        "config": {"web_search": True}})).json()
    assert chat["config"] == {"web_search": True}
    reply = await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "今天北京天气？"}))
    assert fake_search.seen == [{"query": "北京天气", "count": 5}]
    kinds = [e["type"] for e in reply]
    assert "search" in kinds and "sources" in kinds
    sources = next(e for e in reply if e["type"] == "sources")["sources"]
    assert sources[0]["title"] == "北京今日晴" and sources[0]["n"] == 1
    # The tool result went back to the model, numbered for citation.
    tool_message = fake_openai.seen[-1]["messages"][-1]
    assert tool_message["role"] == "tool" and "[1] 北京今日晴" in tool_message["content"]
    saved = (await (await client.get(f"/api/chats/{chat['id']}")).json())["messages"][-1]
    assert any(p["type"] == "search" and p["sources"][0]["url"] == "https://example.com/weather"
               for p in saved["parts"])


async def test_web_search_falls_back_when_tools_unsupported(settings_for, client_for, fake_openai, fake_search):
    settings = settings_for(fake_openai=fake_openai, search_api_key="sk-test", search_api_url=fake_search.url)
    client = await client_for(settings)
    chat = await (await client.post("/api/chats", json={"target": "model:local/notools",
                                                        "config": {"web_search": True}})).json()
    reply = await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "今天北京天气？"}))
    assert not any(e["type"] == "error" for e in reply)
    assert fake_search.seen and fake_search.seen[0]["query"] == "今天北京天气？"
    assert any("北京今日晴" in str(m.get("content")) for m in fake_openai.seen[-1]["messages"])
    assert "tools" not in fake_openai.seen[-1]


async def test_web_search_off_or_unconfigured_never_searches(settings_for, client_for, fake_openai, fake_search):
    settings = settings_for(fake_openai=fake_openai, search_api_key="sk-test", search_api_url=fake_search.url)
    client = await client_for(settings)
    chat = await (await client.post("/api/chats", json={"target": "model:local/searcher"})).json()
    await events(await client.post(f"/api/chats/{chat['id']}/messages", json={"text": "今天北京天气？"}))
    assert fake_search.seen == [] and "tools" not in fake_openai.seen[-1]
    bare = await client_for(settings_for(fake_openai=fake_openai))
    assert (await (await bare.get("/api/config")).json())["web_search"] is False
