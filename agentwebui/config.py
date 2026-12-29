"""Settings from the environment and a `.env` file. The environment wins over the file.

Models:  PROVIDER_<ID>_URL, PROVIDER_<ID>_KEY, PROVIDER_<ID>_MODELS (comma list; else asked from <url>/models),
         PROVIDER_<ID>_LOCAL (true or false: whether its models are local, in place of the check).
         PROVIDER_<ID>_NAME is still read for the server log, but no provider name or address is sent to the page.
Files:   FILES_ROOTS (folders the file manager may open; else WORKSPACE_DIR)
A value may name another variable as ${NAME}, so keys can stay in the shell environment.
"""
from __future__ import annotations

import ipaddress
import os
import re
from dataclasses import dataclass
from pathlib import Path

ID = re.compile(r"^PROVIDER_([A-Z0-9]+)_([A-Z]+)$")
VARIABLE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)\}")


class ConfigError(Exception):
    pass


@dataclass(frozen=True)
class Provider:
    id: str
    name: str
    url: str
    key: str = ""
    models: tuple[str, ...] = ()
    local: bool | None = None  # PROVIDER_<ID>_LOCAL; None: decided by `locality`



@dataclass(frozen=True)
class Settings:
    host: str = "127.0.0.1"
    port: int = 3000
    data_dir: Path = Path("data")
    password: str = ""
    login_email: str = ""  # when set, signing in asks for this email as well as PASSWORD
    user_name: str = ""
    system_prompt: str = ""
    workspace: str = ""
    providers: tuple[Provider, ...] = ()
    files_roots: tuple[str, ...] = ()
    trust_proxy: bool = False
    rich_replies: bool = True
    upload_mb: int = 25
    brand_name: str = "AgentWebUI"
    brand_logo: str = ""
    brand_greeting: str = ""
    brand_accent: str = ""
    brand_theme: str = "system"  # a new browser follows the system until it picks a theme
    search_api_key: str = ""  # SEARCH_API_KEY: enables the web_search tool (DeepSeek Search API by default)
    search_api_url: str = "https://api.deepseek.com/v1/tools/search"
    search_enabled: bool = True  # SEARCH_ENABLED=false hides web search even with a key
    embed_secret: str = ""  # signs the one-time links that let a page that frames this one sign the browser in
    frame_ancestors: tuple[str, ...] = ()  # pages that may show this one in a frame; else only this server

    def provider(self, provider_id: str) -> Provider | None:
        return next((p for p in self.providers if p.id == provider_id), None)


    @property
    def search_available(self) -> bool:
        return bool(self.search_api_key) and self.search_enabled

    @property
    def roots(self) -> tuple[str, ...]:
        """Where the file manager may look: FILES_ROOTS, or WORKSPACE_DIR."""
        if self.files_roots:
            return self.files_roots
        return (self.workspace,) if self.workspace else ()

    def allowed(self, path: str) -> bool:
        resolved = Path(path).resolve()
        return any(resolved == Path(root).resolve() or Path(root).resolve() in resolved.parents for root in self.roots)


def read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        key, sep, value = line.partition("=")
        if not sep:
            continue
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        else:
            value = value.split(" #", 1)[0].rstrip()
        values[key.strip()] = value
    return values


def load(env_file: Path | None = None, environ: dict[str, str] | None = None) -> Settings:
    env = read_env_file(env_file or Path(os.environ.get("AWL_ENV_FILE", ".env")))
    env.update(os.environ if environ is None else environ)
    env = {key: VARIABLE.sub(lambda m: env.get(m[1], ""), value) for key, value in env.items()}  # ${NAME}

    groups: dict[str, dict[str, str]] = {}
    for key, value in env.items():
        match = ID.match(key)
        if match:
            groups.setdefault(match[1].lower(), {})[match[2]] = value

    workspace = env.get("WORKSPACE_DIR", "") or str(Path.home())
    providers = []
    for ident, values in sorted(groups.items()):
        url = values.get("URL", "").rstrip("/")
        if not url:
            raise ConfigError(f"缺少 PROVIDER_{ident.upper()}_URL")
        models = tuple(m.strip() for m in values.get("MODELS", "").split(",") if m.strip())
        local = values.get("LOCAL", "").strip().lower()
        if local and local not in ("1", "true", "yes", "on", "0", "false", "no", "off"):
            raise ConfigError(f"PROVIDER_{ident.upper()}_LOCAL 只能填 true 或 false，不能填 {values['LOCAL']!r}")
        providers.append(Provider(ident, values.get("NAME") or ident, url, values.get("KEY", ""), models,
                                  _yes(local) if local else None))

    try:
        port = int(env.get("PORT", "3000"))
        upload_mb = int(env.get("UPLOAD_MB", "25"))
    except ValueError as exc:
        raise ConfigError(f"不是数字：{exc}") from None
    roots = tuple(str(Path(os.path.expanduser(r.strip())).resolve())
                  for r in env.get("FILES_ROOTS", "").split(",") if r.strip())
    settings = Settings(
        host=env.get("HOST", "127.0.0.1"), port=port, data_dir=Path(env.get("DATA_DIR", "data")),
        password=env.get("PASSWORD", ""), login_email=env.get("LOGIN_EMAIL", "").strip().lower(), user_name=env.get("USER_NAME", "").strip()[:60],
        system_prompt=env.get("SYSTEM_PROMPT", ""),
        workspace=os.path.expanduser(workspace),
        providers=tuple(providers), files_roots=roots,
        trust_proxy=_yes(env.get("TRUST_PROXY", "")),
        rich_replies=_yes(env.get("RICH_REPLIES", "true")), upload_mb=max(upload_mb, 1),
        brand_name=env.get("BRAND_NAME", "").strip()[:40] or "AgentWebUI", brand_logo=env.get("BRAND_LOGO", "").strip(),
        brand_greeting=env.get("BRAND_GREETING", "").strip()[:120], brand_accent=env.get("BRAND_ACCENT", "").strip(),
        brand_theme=env.get("BRAND_THEME", "").strip() or "system",
        search_api_key=env.get("SEARCH_API_KEY", "").strip(),
        search_api_url=env.get("SEARCH_API_URL", "").strip() or "https://api.deepseek.com/v1/tools/search",
        search_enabled=_yes(env.get("SEARCH_ENABLED", "true")),
        embed_secret=env.get("EMBED_SECRET", "").strip(),
        frame_ancestors=tuple(env.get("FRAME_ANCESTORS", "").split()))
    if not settings.password and not is_loopback(settings.host):
        raise ConfigError(f"HOST={settings.host} 可被其他机器访问：请在 .env 中设置 PASSWORD")
    if settings.login_email and not settings.password:
        raise ConfigError("LOGIN_EMAIL 需与 PASSWORD 一起使用，因此也需要设置 PASSWORD")
    if settings.embed_secret and not settings.password:
        raise ConfigError("EMBED_SECRET 用于让浏览器登录，因此也需要设置 PASSWORD")
    if settings.embed_secret and len(settings.embed_secret) < 32:
        raise ConfigError("EMBED_SECRET 太短：请使用至少 32 个字符")
    bad = [a for a in settings.frame_ancestors if not a.startswith(("https://", "http://"))]
    if bad:
        raise ConfigError(f"FRAME_ANCESTORS 需要填写完整来源（如 https://app.example.com），不能填 {bad[0]!r}")
    return settings


def _yes(value: str) -> bool:
    return value.strip().lower() in ("1", "true", "yes", "on")


def is_loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False
