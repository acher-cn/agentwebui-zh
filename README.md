<div align="center">

<a href="https://hackershostel.com/agentwebui/"><img src="agentwebui/static/logo.svg" width="96" height="96" alt="AgentWebUI logo"></a>

<h1><a href="https://hackershostel.com/agentwebui/">AgentWebUI</a></h1>

<p><strong>Chat with AI models from one small web page, on your own server.</strong></p>

<p>Any OpenAI-compatible model · Workspace files · Voice<br>
No accounts, no setup screen, one <code>.env</code> file.</p>

<p>
  <a href="https://github.com/HackersHostel/AgentWebUI/actions/workflows/tests.yml"><img src="https://img.shields.io/github/actions/workflow/status/HackersHostel/AgentWebUI/tests.yml?branch=main&label=tests" alt="Tests"></a>
  <a href="https://github.com/HackersHostel/AgentWebUI/releases"><img src="https://img.shields.io/github/v/tag/HackersHostel/AgentWebUI?label=version&color=6e56cf" alt="Version"></a>
  <a href="https://github.com/HackersHostel/AgentWebUI/pkgs/container/agentwebui"><img src="https://img.shields.io/badge/docker-ghcr.io-2496ed?logo=docker&logoColor=white" alt="Docker image"></a>
  <img src="https://img.shields.io/badge/python-3.11%2B-3776ab?logo=python&logoColor=white" alt="Python 3.11+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-6e56cf" alt="MIT license"></a>
</p>

<p>
  <a href="https://hackershostel.com/agentwebui/"><strong>Website</strong></a> ·
  <a href="#run-it-on-your-computer"><strong>Quick start</strong></a> ·
  <a href="#put-it-on-a-vps"><strong>VPS</strong></a> ·
  <a href="#docker"><strong>Docker</strong></a> ·
  <a href="#configure"><strong>Configuration</strong></a> ·
  <a href="docs/API.md"><strong>API docs</strong></a> ·
  <a href="CONTRIBUTING.md"><strong>Contributing</strong></a>
</p>

<br>

<img src="docs/screenshots/chat.png" width="76%" alt="A model chat: the reply with its reasoning folded above it">
<img src="docs/screenshots/phone.png" width="22%" alt="A chat at phone width">

</div>

AgentWebUI is a self-hosted web app for chatting with AI models. Run it on your own computer or on a server, open
it in a browser, and chat with any OpenAI-compatible API (OpenAI, OpenRouter, NVIDIA, Groq, Ollama, LM Studio,
vLLM, …). Attach files, keep your history, dictate or listen with voice, and browse and edit the files in your
workspace folder.

The provider behind a model is a server-side detail: the page shows model names only, never a provider's name or
address. Everything is set in one `.env` file. The server is about 2,100 lines of Python with one dependency
(`aiohttp`) and uses about 40 MB of memory. The web client is Preact through htm, with no build step. Nothing
loads from the internet unless you pick a font other than Geist.

<p>
  <img src="docs/screenshots/files-and-git.png" width="70%" alt="Workspace files: a folder with a file open">
</p>

**Contents:** [What you can do](#what-you-can-do) · [Choose how to run it](#choose-how-to-run-it) ·
[Run it on your computer](#run-it-on-your-computer) · [Put it on a VPS](#put-it-on-a-vps) ·
[Data and backups](#data-and-backups) · [Configure](#configure) · [API](#api) ·
[What it does not do](#what-it-does-not-do) · [Keyboard shortcuts](#keyboard-shortcuts) ·
[Help and contributing](#help-and-contributing) · [License](#license)

## 中文部署说明（汉化版）

这是 AgentWebUI 的简体中文版：只保留模型聊天、文件上传、历史、语音和工作区文件，保留原 MIT 许可证与版权声明。页面上只显示模型名，不显示服务商名称和域名。

单用户、只聊天、带密码的典型部署（国内服务器，本地构建，不依赖 ghcr 镜像）：

```bash
mkdir -p /www/wwwroot/agentwebui-kan/data /www/wwwroot/agentwebui-kan/work
cd /www/wwwroot/agentwebui-kan
git clone https://github.com/acher-cn/agentwebui-zh.git src
cd src && docker build -t agentwebui:local . && cd ..

cat > /www/wwwroot/agentwebui-kan/.env <<'EOF'
HOST=0.0.0.0
PORT=3000
PASSWORD=换成你的长密码
TRUST_PROXY=true
BRAND_NAME=AI 对话

PROVIDER_ASTRA_URL=https://api.wmhwiki.cn/v1
PROVIDER_ASTRA_KEY=你的apikey
PROVIDER_ASTRA_MODELS=gpt-6.3-astra
EOF
chmod 600 /www/wwwroot/agentwebui-kan/.env

docker run -d \
  --name agentwebui \
  --restart unless-stopped \
  -p 127.0.0.1:8005:3000 \
  -v /www/wwwroot/agentwebui-kan/.env:/app/.env:ro \
  -v /www/wwwroot/agentwebui-kan/data:/data \
  -v /www/wwwroot/agentwebui-kan/work:/work \
  agentwebui:local
```

说明：

- 多个模型：同一接口在 `PROVIDER_<名字>_MODELS` 里逗号分隔；不同接口复制一整组 `PROVIDER_<名字>_URL/KEY/MODELS`，后缀名自定。服务商的名字和地址只留在服务器的 `.env` 里，页面上不显示。改完 `.env` 要删容器用原命令重跑才生效，数据在 `data/` 里不丢。
- 端口只绑本机 8005，前面用宝塔或 Caddy/nginx 反代并配 HTTPS 域名（比如 chat 子域名），反代关缓存、开 WebSocket，流式输出才顺畅。不要公网裸 HTTP 登录，密码会明文传输。
- 工作区文件在 `work/` 里，页面上可以浏览、查看、编辑、上传、重命名和删除；图片能不能看取决于模型本身是否支持多模态。
- 更新：`cd src && git pull && docker build -t agentwebui:local .`，再删容器重跑启动命令。镜像不再需要构建参数，也不再装 Node.js。
- 自定义 logo：在 `.env` 里加 `BRAND_LOGO=`，值可以是图片 URL（`https://…`）、站内路径（如 `/assets/brand/mark-teal.svg`）或服务器上的文件路径（SVG/PNG，建议正方形；Docker 部署用文件路径时记得把图片挂进容器）。登录页、侧栏、浏览器标签图标、装到桌面的应用图标和加载时的骨架屏统一用它；不填就用内置标志。站名同理改 `BRAND_NAME`。改完重启生效。
- 联网搜索：在 `.env` 里加 `SEARCH_API_KEY=`（DeepSeek 官方搜索接口的 key，每千次成功搜索 5 元；也可以用 `SEARCH_API_URL` 指向兼容的网关转发地址）。配好后输入框旁出现「联网搜索」开关，按对话开关；开启后模型通过工具调用自己决定搜什么，回答带来源卡片与引用编号，上游不支持工具调用时自动改为先搜后答。不填 key 就没有这个开关。`SEARCH_ENABLED=false` 可强制隐藏。

## What you can do

| Feature | What it does |
|---|---|
| **Chat** | Stream replies with reasoning; edit a sent message or regenerate, and flip between versions (‹ 2 / 3 ›); branch into a new chat from any reply; pin, archive, clone, export (Markdown or JSON); search everything with ⌘K. |
| **Temporary chat** | A chat that is never written to disk, never listed, and gone when you leave it. |
| **Files in** | Attach images, PDFs, text and code with +, by dropping them on the message box, by pasting, from your phone's camera, or from the workspace files. Models get them as message parts. |
| **Files and pictures out** | A model can hand you a file with a ```` ```file name="report.csv" ```` block, and an image or file in the workspace that a reply names (`![chart](chart.png)`) shows inline. HTML and SVG code blocks have a Preview. |
| **Pickers** | A model can ask you to choose with a ```` ```choices ```` block: single, multiple, confirm, text, scale, number, date, searchable list, ranking, or several questions with a review step. Your answer goes back as your next message. |
| **Projects** | A folder, a default model, and standing instructions. Chats are grouped under it in the sidebar. |
| **Workspace files** | Browse, view, edit, upload, rename and delete inside `FILES_ROOTS`; ⌘P go to file; search in files. |
| **Voice** | Dictate into the message box, have replies read aloud, or talk hands-free in voice mode. It is the browser's own speech: audio never reaches the server. |
| **Notifications** | In-app and browser notifications when a reply finishes or fails. |
| **Your brand** | Name, logo, greeting, theme and accent from `.env`; the page installs as an app on a phone or desktop. |

## Choose how to run it

| Where | Good for | You need |
|---|---|---|
| [On your computer](#run-it-on-your-computer) | Trying it, or using it on one machine | macOS or Linux, Python 3.11+, Git |
| [Install script](#install-script-systemd) | A server of your own, without containers | Ubuntu 22.04+ or Debian 12+, a DNS name for HTTPS |
| [Docker](#docker) | Any host that runs Docker, amd64 or arm64 | Docker with Compose, a DNS name for HTTPS |

All three take the same `.env` settings and keep the same files in `DATA_DIR`, so moving from one to another is a
matter of copying `.env` and that folder.

## Run it on your computer

On macOS or Linux, with Python 3.11+ and Git:

```bash
git clone https://github.com/HackersHostel/AgentWebUI.git && cd AgentWebUI
python3 -m venv .venv && .venv/bin/pip install -e .
cp .env.example .env        # then turn on a model provider (below)
.venv/bin/agentwebui        # http://127.0.0.1:3000
```

Start it from this folder: it reads `.env` from the folder it starts in and keeps its data in `data/` there. Stop it
with Ctrl+C. Without `PASSWORD` it answers only on this computer, so there is nothing to sign in to.

**Add a model.** In `.env`, take the `#` off a provider's lines. A model on your computer through
[Ollama](https://ollama.com) needs no key:

```bash
PROVIDER_OLLAMA_URL=http://127.0.0.1:11434/v1
```

A cloud API needs its key, for example `PROVIDER_OPENROUTER_URL=https://openrouter.ai/api/v1` and
`PROVIDER_OPENROUTER_KEY=sk-or-…`. The page lists the models the provider's `/models` reports.

**Workspace files.** Without `WORKSPACE_DIR`, the Files page shows your home folder. Set `WORKSPACE_DIR=~/code`
or `FILES_ROOTS=~/code,~/notes` to keep it to the folders you choose; nothing outside them can be opened.

**Check that it started.** It logs what it found, then the address:

```text
INFO 模型服务商 1 个；数据目录 /home/you/AgentWebUI/data
INFO 打开 http://127.0.0.1:3000
```

A warning that there is nothing to chat with yet means no `PROVIDER_*` line was read; check
[How `.env` is read](#how-env-is-read). If it stops at once with `agentwebui: …`, see
[If it won't start](#if-it-wont-start). After you change `.env`, stop it and start it again.

**Update.** From the same folder, pull and reinstall, then start it again:

```bash
git pull && .venv/bin/pip install -e .
```

To work on AgentWebUI itself, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Put it on a VPS

There are two ways, and both end with the app behind Caddy on HTTPS. Point a DNS name at the server first.

### Install script (systemd)

On a fresh Ubuntu 22.04+ or Debian 12+ server:

```bash
git clone https://github.com/HackersHostel/AgentWebUI.git && cd AgentWebUI
sudo DOMAIN=chat.example.com ./deploy/install.sh
```

The script:

- creates an `agentwebui` user and installs the app in `/opt/agentwebui`;
- writes `/etc/agentwebui/.env` with a new password and starts the `agentwebui` service;
- puts Caddy in front for HTTPS, with streaming left unbuffered;
- adds a daily backup, and prints the address and the password.

Workspace files live in `/home/agentwebui/work` (`FILES_ROOTS`).

| To | Do this |
|---|---|
| Change a setting | Edit `/etc/agentwebui/.env`, then `sudo systemctl restart agentwebui` |
| Read the logs | `journalctl -u agentwebui -f` |
| Update | Run the script again |
| Reach it without `DOMAIN` | It answers only on `127.0.0.1`: use `ssh -L 3000:127.0.0.1:3000 your-server` or Tailscale |

A server set up with version 0.3.0 or earlier keeps its settings and data in other folders: move them as the
[changelog](CHANGELOG.md#unreleased) describes before you run the script again.

### Docker

The image is built from this checkout; it has no agents, no Node.js and no Git, and takes no build arguments:

```bash
docker build -t agentwebui:local .
```

With Caddy in front for HTTPS, using the compose file in this repository. Set `PASSWORD` and your providers in
`.env`:

```bash
cp .env.example .env
mkdir -p work
DOMAIN=chat.example.com docker compose up -d --build
```

Update with `git pull && docker compose up -d --build`. Data lives in the `data` volume and your workspace files
in `./work`.

To try it on your own computer without Caddy, set `PASSWORD` in `.env` first: the container listens on all of its
addresses.

```bash
cp .env.example .env && mkdir -p work
docker run -d --name agentwebui -p 127.0.0.1:3000:3000 -v "$PWD/.env:/app/.env:ro" \
  -v agentwebui-data:/data -v "$PWD/work:/work" \
  agentwebui:local      # then open http://127.0.0.1:3000
```

The image sets `HOST`, `PORT`, `DATA_DIR`, `WORKSPACE_DIR` and `FILES_ROOTS` for the container, and those win over
the same lines in the mounted `.env`. Set `TRUST_PROXY=true` only when a proxy sits in front, as the compose file
does.

### Keep it safe

Whoever has the password can chat with your models and read, edit and delete the workspace files in
`FILES_ROOTS`, as the app's user.

- Use a long password (the install script makes one) and keep `FILES_ROOTS` narrow.
- Consider putting the page behind Tailscale or Cloudflare Access.
- Wrong passwords are limited to 8 per address per 10 minutes.
- Uploaded files are served sandboxed, so an HTML or SVG file can't run as the page.

To report a security problem, follow [SECURITY.md](SECURITY.md).

## Data and backups

Everything AgentWebUI keeps is in `DATA_DIR`: `data/` in the folder it starts in, `/var/lib/agentwebui` with the
install script, and the `data` volume (`/data` inside the container) with Docker.

| Path | What it holds |
|---|---|
| `chats.db` | Chats, messages, projects and the names of attached files, in SQLite. While the server runs, `chats.db-wal` and `chats.db-shm` sit beside it; they are part of the database. |
| `files/` | The attachments and uploads themselves. |
| `secret.key` | Signs the sign-in cookie (with `PASSWORD`). Losing it, or changing `PASSWORD`, signs every browser out. |
| `backups/` | Copies made by `agentwebui backup`. |

Temporary chats are never written here. Chats left over from a version with agents stay in the database but are
never listed or continued; they can still be deleted by id through the API.

### Back up

`agentwebui backup [FILE]` writes a consistent copy of `chats.db` while the server runs (to `DATA_DIR/backups/` by
default). **It copies only `chats.db`**: back up `files/` and `secret.key` as well, with your usual tools. Files in
`files/` are written once and never changed, so a plain copy is safe while the server runs.

Run the command with the same `.env` as the server: from the same folder, or with `AWL_ENV_FILE`
([How `.env` is read](#how-env-is-read)). With Docker, `docker compose exec app agentwebui backup` writes to
`/data/backups`.

The install script adds a daily cron job that keeps the 14 newest copies. For other setups, add this line to a file
in `/etc/cron.d`:

```text
17 3 * * * agentwebui cd /var/lib/agentwebui && AWL_ENV_FILE=/etc/agentwebui/.env /opt/agentwebui/.venv/bin/agentwebui backup
```

### Restore

1. Stop the server: Ctrl+C, `sudo systemctl stop agentwebui`, or `docker compose stop app`.
2. In `DATA_DIR`, move `chats.db` out of the way **together with** any `chats.db-wal` and `chats.db-shm` beside it.
   A clean stop removes those two; if they are still there, they belong to the old database and must not be left
   next to the backup.
3. Copy the backup in as `chats.db`. If you backed up `files/`, put it back too; an attachment whose file is missing
   shows as not found.
4. Start the server again and check that your chats are there.

On your computer, from the AgentWebUI folder, with the server stopped:

```bash
cd data && mkdir -p before-restore && mv chats.db* before-restore/ && cp backups/chats-20261025-031700.db chats.db
```

With the install script:

```bash
sudo systemctl stop agentwebui
sudo -u agentwebui sh -c 'cd /var/lib/agentwebui && mkdir -p before-restore &&
  mv chats.db* before-restore/ && cp backups/chats-20261025-031700.db chats.db'
sudo systemctl start agentwebui
```

With Docker:

```bash
docker compose stop app
docker compose run --rm --no-deps app sh -c 'cd /data && mkdir -p before-restore &&
  mv chats.db* before-restore/ && cp backups/chats-20261025-031700.db chats.db'
docker compose start app
```

## Configure

Every setting is in [`.env.example`](.env.example), with a one-line comment. A value may name a variable from your
shell as `${NAME}`.

```bash
PROVIDER_OPENROUTER_URL=https://openrouter.ai/api/v1
PROVIDER_OPENROUTER_KEY=${OPENROUTER_API_KEY}

FILES_ROOTS=~/code,~/notes         # what the Files page shows
BRAND_THEME=system                 # a new browser follows the system (the default)
```

- A provider's name and address stay on the server: the page receives model names under opaque ids, and error
  messages never name the provider or where it lives.
- Without `PASSWORD` the server only answers on localhost. Set `PASSWORD` to listen on another address.
- To show the page inside another site, such as your own dashboard: list that site in `FRAME_ANCESTORS`, set
  `EMBED_SECRET`, and have the site open the frame at a one-time `/embed?token=…` link it signs
  ([docs/API.md](docs/API.md#signing-embed-links) shows how).
- `LOGIN_EMAIL` (with `PASSWORD`) makes sign-in ask for that email too, for a dashboard that hands out logins.
- Models come only from `.env`; the browser switches between them, hides models you don't use, and remembers
  your defaults (Settings › Chat has "Reset to defaults").
- A model counts as local, and shows under the picker's **Local models** tab, only when its provider's address is on
  this machine or your network and Ollama, LM Studio, vLLM or llama.cpp's server answers there. Other engines on
  your machine (LocalAI, TGI, Jan, KoboldCpp, …) aren't recognised: add `PROVIDER_<ID>_LOCAL=true`, as in
  `PROVIDER_LOCALAI_LOCAL=true`. [Local models](#local-models) explains the check.

### How `.env` is read

- **One `KEY=value` per line.** Lines starting with `#` are comments, `export KEY=value` works, and a value may be
  in `"double"` or `'single'` quotes.
- **In a value without quotes, a space and `#` start a comment.** `PASSWORD=abc #def` is read as `abc`. Put a value
  that contains ` #` in quotes: `PASSWORD="abc #def"`.
- **`${NAME}` is replaced with that variable** from the environment or the file, or with nothing when it isn't set.
- **The `<ID>` in `PROVIDER_<ID>_…` is capital letters and digits only.** A line of any other shape is ignored
  without a word: `PROVIDER_LM_STUDIO_URL` sets up nothing, `PROVIDER_LMSTUDIO_URL` works. If a provider is
  missing, check its lines first. Lines for removed features (`AGENT_…`, `NOTIFY_WEBHOOK`, `LOCK_MODEL`,
  `LOCK_FOLDER`) are ignored the same way.
- **Real environment variables win over `.env`.** A variable already set by your shell, a systemd unit or Docker
  replaces the same line in the file. The Docker image sets `HOST`, `PORT`, `DATA_DIR`, `WORKSPACE_DIR` and
  `FILES_ROOTS` this way.
- **`AWL_ENV_FILE` says which file to read.** Without it, `.env` in the folder the server starts in. The install
  script uses `/etc/agentwebui/.env` and the Docker image `/app/.env`. Relative paths in the file, such as
  `DATA_DIR=data`, are relative to the folder the server starts in too.
- **Some values are cut short:** `BRAND_NAME` to 40 characters, `BRAND_GREETING` to 120, `USER_NAME` to 60.
- **Changes take effect on the next start.**

### Local models

The model picker's **Local models** tab lists the models that run on this server or on your own network. AgentWebUI
calls a model local only with two pieces of evidence:

1. **Its provider's address leads to this machine or your network.** The host in `PROVIDER_<ID>_URL` is looked up,
   and each of its addresses is one of:
   - *this machine*: a loopback address such as `127.0.0.1`, or an address of this server;
   - *your network*: a private address (`10.…`, `172.16.…`, `192.168.…`, `fd…`, link-local) or a `100.64.0.0/10`
     address such as Tailscale's, when this server reaches it from an address of the same kind, so it is on that
     network itself;
   - *the internet*: anything else, and any address this server has no route to or name that doesn't resolve.

   A name with several addresses counts as its least local one.
2. **A local engine it recognises answers there:** Ollama, LM Studio, vLLM or llama.cpp's server. Each is recognised
   by a reply only it gives, with the provider's key sent along.

So a gateway on this machine that forwards to the cloud, such as LiteLLM, is not local, and neither are Ollama's
cloud models (such as `gpt-oss:120b-cloud`), even through your own Ollama. The check runs in the background when
the server starts and every five minutes. Until it ends, a model is not local. The page only ever learns whether
a model is local, never the address or engine behind the answer.

**Engines it doesn't recognise aren't local until you say so.** LocalAI, Hugging Face TGI, Jan, KoboldCpp, TabbyAPI,
text-generation-webui and other servers aren't recognised, so their models stay out of Local models even on your own
machine. That is a gap in coverage, never a false claim: a model is only called local with evidence, or when you say
so:

```bash
PROVIDER_LOCALAI_URL=http://127.0.0.1:8080/v1
PROVIDER_LOCALAI_LOCAL=true
```

**And the other way:** `PROVIDER_<ID>_LOCAL=false` keeps a provider out of Local models, for example an Ollama
reached through a proxy on this machine that forwards to another one. The setting wins over the check both ways. It
takes `true` or `false` (or `yes`/`no`, `on`/`off`, `1`/`0`); anything else stops the server at start.

### If it won't start

A setting it can't work with stops it at once. It prints `agentwebui:` and the reason, and exits with code 2; under
systemd the reason is in `journalctl -u agentwebui`.

| It says | Do this |
|---|---|
| `HOST=0.0.0.0 可被其他机器访问：请在 .env 中设置 PASSWORD` | Set `PASSWORD`, or keep `HOST=127.0.0.1` |
| `LOGIN_EMAIL 需与 PASSWORD 一起使用` | Set `PASSWORD`, or remove `LOGIN_EMAIL` |
| `EMBED_SECRET 用于让浏览器登录，因此也需要设置 PASSWORD` | Set `PASSWORD`, or remove `EMBED_SECRET` |
| `EMBED_SECRET 太短：请使用至少 32 个字符` | Make a long one, for example with `openssl rand -hex 32` |
| `FRAME_ANCESTORS 需要填写完整来源…` | Write each one with `https://` (or `http://`) |
| `缺少 PROVIDER_<ID>_URL` | Another `PROVIDER_<ID>_…` line is set without its URL: add the URL, or remove the leftover line |
| `PROVIDER_<ID>_LOCAL 只能填 true 或 false…` | Write `true` or `false` |
| `不是数字：…` | `PORT` and `UPLOAD_MB` take whole numbers |

It can also start but not be reachable: without `PASSWORD`, opening the page by another name or address than
`localhost` or `127.0.0.1` is refused.

## API

Everything the page does goes through a JSON API that your own scripts can use too: chats, replies streamed as
server-sent events, files and projects. [docs/API.md](docs/API.md) lists every route, how signing in works, the
events of a reply, and how a framing site signs `/embed` links.

## What it does not do

No accounts, roles or sign-up, no agents or tools, no RAG or memory, no prompt library, no workflows, no MCP
management, no sandbox, no terminal, no Git and no web search of its own.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `⌘N` / `Ctrl+N` | New chat |
| `⌘K` | Search chats, actions and settings |
| `⌘M` | Switch model |
| `⌘P` | Go to file (in Files) |
| `⌘\` | Collapse or expand the sidebar |
| `↵` | Send |
| `⇧↵` | New line |
| `Esc` | Stop the reply, or close the top layer |
| `?` | All shortcuts |

## Help and contributing

| For | Go to |
|---|---|
| Questions about setup and configuration | [Q&A](https://github.com/HackersHostel/AgentWebUI/discussions/categories/q-a) |
| Ideas | [Ideas](https://github.com/HackersHostel/AgentWebUI/discussions/categories/ideas) |
| Bugs, and models that don't work | [Issues](https://github.com/HackersHostel/AgentWebUI/issues/new/choose) |
| Security problems | Report them privately, as [SECURITY.md](SECURITY.md) describes |

[SUPPORT.md](SUPPORT.md) has more on where to ask what. Before your first pull request, read
[CONTRIBUTING.md](CONTRIBUTING.md): it covers setup, the rules that keep AgentWebUI small, and testing. Everyone taking
part follows the [Code of Conduct](CODE_OF_CONDUCT.md). What changed in each version is in
[CHANGELOG.md](CHANGELOG.md).

## License

AgentWebUI is released under the [MIT License](LICENSE). Copyright (c) 2026 HackersHostel.
