# HTTP API

The web page talks to the server through this API, and so can your own scripts. It is JSON over HTTP, and a reply
streams back as [server-sent events](#replies-as-server-sent-events). The routes are in `agentwebui/server.py`.

The API follows the app, not a version number: a release can change it, and the [changelog](../CHANGELOG.md) says
when one does.

## Requests and errors

- Send JSON with `Content-Type: application/json` on every `POST`, `PATCH` and `DELETE` that has a body. Anything
  else is refused with `415 send JSON`.
- A request with an `Origin` header from another site is refused with `403 cross-site request refused`. Scripts
  that send no `Origin` are fine.
- Without `PASSWORD`, the server answers only requests addressed to `localhost`, `127.0.0.1` or `[::1]`. Any other
  `Host` gets `403 this server only answers on localhost`, which also stops DNS-rebinding pages.
- Errors come back as `{"error": "…"}` with a status code: `401` sign in first, `403` not allowed, `404` not
  found, `409` a reply is still running, `413` too large, `422` the request doesn't make sense, `429` too many
  wrong passwords. Error messages are written for the person using the page: they never name a provider, an
  address, a configuration setting or a server path.

## Signing in

Without `PASSWORD` there is nothing to sign in to: every route is open to this machine.

With `PASSWORD`, every route needs the `awl_session` cookie except these, which are always open:

| Route | Why it is open |
|---|---|
| `GET /` | The page itself, which shows the sign-in form |
| `GET /assets/…` | The page's scripts, styles and fonts |
| `GET /api/health` | `{"status": "ok", "version": "0.3.0"}` for health checks |
| `GET /api/session` | `{"password_required", "email_required", "signed_in"}` |
| `POST /api/login` | Sign in |
| `GET /manifest.webmanifest`, `GET /brand/logo` | So a phone can install the page as an app |
| `GET /embed?token=…` | [One-time sign-in links](#signing-embed-links) for a site that frames the page |

`POST /api/login` takes `{"password": "…"}`, plus `"email"` when `LOGIN_EMAIL` is set, and sets the cookie. It
answers `401` for a wrong password and `429` after 8 wrong tries from one address in 10 minutes. `POST /api/logout`
clears the cookie.

The cookie is an HMAC of `PASSWORD` keyed with `DATA_DIR/secret.key`. It lasts 30 days, is `HttpOnly` and
`SameSite=Strict`, and is `Secure` over HTTPS. With `FRAME_ANCESTORS` set it is `SameSite=None; Secure`, so a framing
site needs HTTPS. Changing `PASSWORD` or losing `secret.key` signs every browser out.

From a script, keep the cookie in a jar:

```bash
curl -c jar -H 'Content-Type: application/json' -d '{"password": "…"}' http://127.0.0.1:3000/api/login
curl -b jar http://127.0.0.1:3000/api/chats
```

## Routes

`{id}` is a chat, project or file id. Ids of temporary chats start with `t`.

### Settings

| Route | What it does |
|---|---|
| `GET /api/config` | The models, shared folders, brand and limits (below). `?refresh=1` asks for the model list again. |

`GET /api/config` answers:

```json
{"models": [{"id": "p1a2b3c4d5e6f/gpt-4.1", "model": "gpt-4.1", "local": false}],
 "models_error": false, "models_checking": false,
 "workspace": "/home/you/code", "roots": [{"path": "/home/you/code", "name": "code", "exists": true}],
 "user_name": "", "password": true, "system_prompt": false, "rich_replies": true, "upload_mb": 25,
 "brand": {"name": "AgentWebUI", "logo": "/brand/logo", "greeting": "", "accent": "", "theme": "system"},
 "version": "0.3.0"}
```

A model's `id` is `"<opaque>/<model>"`: the first part is a stable hash that tells two providers offering the
same model name apart without naming either. There is no `providers` or `agents` list, and no provider name,
host, address or engine anywhere in the API. `models_error` says some provider could not be asked for its
models; `models_checking` says a locality check is still running, so a model's `local` may change. A chat's
`target`, and a project's default `target` (`"model:<id>"`), use the same opaque ids; a target naming the
provider id directly is also accepted when creating or moving a chat, but is never sent back. A reply's
`meta.model` is the model name only.

### Chats

| Route | What it does |
|---|---|
| `GET /api/chats` | Every saved chat, pinned first, then the most recently changed, with `running` and `temporary`. Chats from a version with agents are never listed. |
| `POST /api/chats` | Create one: `{"target": "model:<model id>", "config", "project_id", "title", "temporary"}`. Anything else is `422`. `201` |
| `GET /api/chats/{id}` | The chat and the thread on screen (`messages`) |
| `PATCH /api/chats/{id}` | Change `title`, `pinned`, `archived`, `project_id`, `config` (`temperature` 0 to 2, `max_tokens`, `instructions`) and `target` (another model) |
| `DELETE /api/chats/{id}` | Delete it and its files. `409` while a reply runs. `204` |
| `POST /api/chats/{id}/clone` | Copy the chat, or with `{"upto": <message id>}` branch it from that message. `201` |
| `GET /api/search?q=` | Chats whose title or messages match |

### Replies

| Route | What it does |
|---|---|
| `POST /api/chats/{id}/messages` | Send `{"text", "files": [<file ids>], "edit": <message id>}`. The response is the reply, as events. `edit` makes it a new version of that message. |
| `POST /api/chats/{id}/retry` | Answer the last message again, as a new version. The response is the reply, as events. |
| `GET /api/chats/{id}/events` | Follow a reply that is still running, from its first event. `204` when none is. |
| `POST /api/chats/{id}/cancel` | Stop the reply. `202`, or `204` when none is running |
| `POST /api/chats/{id}/version` | Show the thread through another version: `{"message": <message id>}` |

A chat runs one reply at a time; sending while one runs gives `409`. The reply carries on when the request that
started it closes, so a script can send, disconnect, and pick it up again from `/events`.

### Files

| Route | What it does |
|---|---|
| `POST /api/files` | Attach a file: `{"name", "type", "data": "<base64>"}`, or `{"path"}` of a file in a shared folder. Up to `UPLOAD_MB`. Answers `{"id", "name", "mime", "size"}` with `201`; send the `id` in a message's `files`. |
| `GET /api/files/{id}` | The file. `?download=1` to download it. |
| `GET /api/chats/{id}/local?path=` | A file a reply names, inside the shared folders (a relative path is read from `WORKSPACE_DIR`). `?download=1` to download it. |

Files are served with `Content-Security-Policy: sandbox` and `nosniff`, so an HTML or SVG file can't run as the page.

### Projects

| Route | What it does |
|---|---|
| `GET /api/projects` | Every project |
| `POST /api/projects` | Create one: `{"name", "folder", "target", "instructions", "config"}`. `201` |
| `PATCH /api/projects/{id}` | Change any of those fields |
| `DELETE /api/projects/{id}` | Delete it. `204` |

### Workspace files inside `FILES_ROOTS`

Every `path` must be inside a shared folder (`403` otherwise). There is no Git API.

| Route | What it does |
|---|---|
| `GET /api/fs/roots` | The shared folders |
| `GET /api/fs/list?path=` | A folder's entries. `&hidden=1` includes hidden ones. |
| `GET /api/fs/read?path=` | A text file's content |
| `GET /api/fs/raw?path=` | The file itself. `&download=1` to download it. |
| `GET /api/fs/find?path=&q=` | Files whose name matches, for Go to file |
| `GET /api/fs/grep?path=&q=` | Lines that match. `&regex=1`, `&case=1`, `&include=*.py` |
| `POST /api/fs/write` | `{"path", "content", "create"}` |
| `POST /api/fs/upload` | `{"folder", "name", "data": "<base64>"}`. `201` |
| `POST /api/fs/mkdir` | `{"path"}`. `201` |
| `POST /api/fs/rename` | `{"path", "to"}` |
| `POST /api/fs/delete` | `{"path"}`. `204` |

## Replies as server-sent events

`POST /api/chats/{id}/messages`, `POST /api/chats/{id}/retry` and `GET /api/chats/{id}/events` answer with
`Content-Type: text/event-stream`. Each event is one `data:` line holding a JSON object with a `type`, followed by a
blank line. The last event is always `end`.

This is a model's whole reply to "How do we ship the next release?":

```
data: {"type": "user", "message": {"id": 1, "chat_id": "3ccac7dfaf5addab", "role": "user", "content": "How do we ship the next release?", "parts": [], "meta": {}, "created_at": 1792923020.14, "parent": 0, "siblings": [1]}}

data: {"type": "thought", "text": "The user wants release steps."}

data: {"type": "delta", "text": "Here is a short plan for the release:\n\n"}

data: {"type": "delta", "text": "1. **Freeze** `main` on Thursday.\n"}

data: {"type": "delta", "text": "Want me to draft the changelog?"}

data: {"type": "message", "message": {"id": 2, "chat_id": "3ccac7dfaf5addab", "role": "assistant", "content": "Here is a short plan for the release:\n\n1. **Freeze** `main` on Thursday.\nWant me to draft the changelog?", "parts": [{"type": "thought", "text": "The user wants release steps.", "seconds": 0.1}, {"type": "text", "text": "Here is a short plan …"}], "meta": {"model": "gpt-4.1", "finish": "stop", "usage": {"prompt_tokens": 12, "completion_tokens": 48}, "seconds": 0.41}, "created_at": 1792923020.55, "parent": 1, "siblings": [2]}}

data: {"type": "end"}
```

| Event | Payload | When |
|---|---|---|
| `user` | `message`: the message just sent, saved | First, when you send a message |
| `delta` | `text`: the next piece of the answer | As the answer streams |
| `thought` | `text`: the next piece of reasoning | As the model thinks |
| `error` | `message`: why the reply failed | When it fails; `message` and `end` still follow |
| `message` | `message`: the reply as saved, with its `parts` and `meta` | Last but one, always |
| `end` | nothing | Last, always |

A saved message has `id`, `chat_id`, `role` (`user` or `assistant`), `content` (the text), `parts`, `meta`,
`created_at`, `parent` (the message it follows) and `siblings` (the ids of its other versions). A reply's `parts`
are what the page draws: `text` and `thought` (with `seconds`). Its `meta` can hold `model` (the model name
only), `usage`, `finish` or `stop_reason`, `seconds`, and `error`.

## Signing embed links

A site that shows AgentWebUI in a frame (`FRAME_ANCESTORS`) can sign the browser in without a password prompt: it
opens the frame at a one-time `/embed?token=…` link, signed with `EMBED_SECRET` (32 characters or more, and the server
needs `PASSWORD`).

The token is base64url JSON `{"exp", "nonce"}` without padding, a dot, then the hex HMAC-SHA256 of that base64url
text, keyed with `EMBED_SECRET`. `exp` is a Unix time at most five minutes ahead, and `nonce` is random. Each link
works once: the server sets the sign-in cookie and redirects to `/`. A used, expired or wrongly signed link gets `401`.

Make the link on your server, never in the browser, so the secret stays there.

Python:

```python
import base64, hashlib, hmac, json, secrets, time

def embed_link(base_url: str, secret: str) -> str:
    claims = json.dumps({"exp": int(time.time()) + 60, "nonce": secrets.token_hex(16)})
    text = base64.urlsafe_b64encode(claims.encode()).decode().rstrip("=")
    signature = hmac.new(secret.encode(), text.encode(), hashlib.sha256).hexdigest()
    return f"{base_url}/embed?token={text}.{signature}"
```

Node.js:

```js
import { createHmac, randomBytes } from 'node:crypto';

function embedLink(baseUrl, secret) {
  const claims = JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60, nonce: randomBytes(16).toString('hex') });
  const text = Buffer.from(claims).toString('base64url');
  const signature = createHmac('sha256', secret).update(text).digest('hex');
  return `${baseUrl}/embed?token=${text}.${signature}`;
}
```

Then put `<iframe src="…the link…">` in your page.
