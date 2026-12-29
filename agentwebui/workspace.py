"""Workspace files under FILES_ROOTS: browse, read, edit, upload, rename, delete and search.

Every path is resolved (symlinks included) and must stay inside one of the roots, so `..` or a link cannot reach the
rest of the server."""
from __future__ import annotations

import fnmatch
import mimetypes
import os
import re
import shutil
from pathlib import Path
from typing import Any

from .config import Settings

TEXT_LIMIT = 2 * 1024 * 1024
SKIP = {".git", "node_modules", ".venv", "venv", "__pycache__", ".mypy_cache", ".pytest_cache", "dist", "build",
        ".next", ".cache", "target"}


class WorkspaceError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def resolve(settings: Settings, path: str) -> Path:
    """The real path for `path`, refused when it leaves every root."""
    if not path:
        raise WorkspaceError(422, "需要提供路径")
    resolved = Path(os.path.expanduser(path)).resolve()
    if not settings.allowed(str(resolved)):
        raise WorkspaceError(403, "这个位置不在可用的工作区范围内")
    return resolved


def roots(settings: Settings) -> list[dict[str, Any]]:
    return [{"path": root, "name": Path(root).name or root, "exists": Path(root).is_dir()} for root in settings.roots]


def _entry(path: Path) -> dict[str, Any]:
    try:
        stat = path.stat()
        size, mtime = stat.st_size, stat.st_mtime
    except OSError:
        size, mtime = 0, 0.0
    return {"name": path.name, "path": str(path), "dir": path.is_dir(), "size": size, "mtime": mtime}


def list_dir(settings: Settings, path: str, hidden: bool = False) -> dict[str, Any]:
    folder = resolve(settings, path)
    if not folder.is_dir():
        raise WorkspaceError(404, "这个位置不是文件夹")
    try:
        children = [child for child in folder.iterdir() if hidden or not child.name.startswith(".")]
    except PermissionError:
        raise WorkspaceError(403, "没有权限读取这个文件夹") from None
    entries = sorted((_entry(child) for child in children), key=lambda e: (not e["dir"], e["name"].lower()))
    parent = str(folder.parent) if settings.allowed(str(folder.parent)) and folder.parent != folder else None
    return {"path": str(folder), "name": folder.name, "parent": parent, "entries": entries}


def read_file(settings: Settings, path: str) -> dict[str, Any]:
    file = resolve(settings, path)
    if not file.is_file():
        raise WorkspaceError(404, "这个位置不是文件")
    info = _entry(file)
    mime = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
    info["mime"] = mime
    if info["size"] > TEXT_LIMIT:
        return {**info, "text": None, "reason": "too_big"}
    data = file.read_bytes()
    if b"\0" in data[:8192]:
        return {**info, "text": None, "reason": "binary"}
    try:
        return {**info, "text": data.decode("utf-8")}
    except UnicodeDecodeError:
        return {**info, "text": None, "reason": "binary"}


def write_file(settings: Settings, path: str, content: str, create: bool = False) -> dict[str, Any]:
    file = resolve(settings, path)
    if file.is_dir():
        raise WorkspaceError(409, "这个位置是文件夹，不能这样保存")
    if create and file.exists():
        raise WorkspaceError(409, f"{file.name} 已存在")
    if not file.parent.is_dir():
        raise WorkspaceError(404, "所在文件夹不存在")
    file.write_text(content, encoding="utf-8")
    return _entry(file)


def write_bytes(settings: Settings, folder: str, name: str, data: bytes) -> dict[str, Any]:
    target_dir = resolve(settings, folder)
    clean = Path(name).name
    if not target_dir.is_dir() or not clean or clean in (".", ".."):
        raise WorkspaceError(422, "请选择文件夹并填写文件名")
    target = resolve(settings, str(target_dir / clean))
    stem, suffix, n = target.stem, target.suffix, 1
    while target.exists():  # never overwrite on upload
        n += 1
        target = target_dir / f"{stem} ({n}){suffix}"
    target.write_bytes(data)
    return _entry(target)


def make_dir(settings: Settings, path: str) -> dict[str, Any]:
    folder = resolve(settings, path)
    if folder.exists():
        raise WorkspaceError(409, f"{folder.name} 已存在")
    folder.mkdir(parents=True)
    return _entry(folder)


def rename(settings: Settings, path: str, new_path: str) -> dict[str, Any]:
    source, target = resolve(settings, path), resolve(settings, new_path)
    if not source.exists():
        raise WorkspaceError(404, "这个位置不存在")
    if target.exists():
        raise WorkspaceError(409, f"{target.name} 已存在")
    if any(source == Path(root).resolve() for root in settings.roots):
        raise WorkspaceError(403, "共享文件夹本身不能移动")
    source.rename(target)
    return _entry(target)


def delete(settings: Settings, path: str) -> None:
    target = resolve(settings, path)
    if any(target == Path(root).resolve() for root in settings.roots):
        raise WorkspaceError(403, "共享文件夹本身不能删除")
    if target.is_dir() and not target.is_symlink():
        shutil.rmtree(target)
    elif target.exists() or target.is_symlink():
        target.unlink()
    else:
        raise WorkspaceError(404, "这个位置不存在")


def _walk(folder: Path):
    for current, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if d not in SKIP and not d.startswith("."))
        for name in sorted(files):
            yield Path(current) / name


def find_files(settings: Settings, path: str, query: str, limit: int = 50) -> list[dict[str, Any]]:
    """Files whose path contains the query's letters in order (like ⌘P in an editor), best first."""
    folder = resolve(settings, path)
    needle = query.lower().replace(" ", "")
    scored = []
    for count, file in enumerate(_walk(folder)):
        if count > 20000:
            break
        rel = str(file.relative_to(folder))
        score = _fuzzy(needle, rel.lower())
        if score is not None:
            scored.append((score, rel, file))
    scored.sort(key=lambda s: (s[0], len(s[1])))
    return [{"path": str(file), "rel": rel, "name": file.name} for _, rel, file in scored[:limit]]


def _fuzzy(needle: str, text: str) -> int | None:
    if not needle:
        return 0
    name = text.rsplit("/", 1)[-1]
    if needle in name:
        return name.index(needle)
    if needle in text:
        return 100 + text.index(needle)
    at, gaps = 0, 0
    for ch in needle:
        found = text.find(ch, at)
        if found < 0:
            return None
        gaps += found - at
        at = found + 1
    return 1000 + gaps


def grep(settings: Settings, path: str, query: str, regex: bool = False, case: bool = False,
         include: str = "", limit: int = 300) -> dict[str, Any]:
    """Lines matching `query` in the text files under `path`, grouped by file."""
    folder = resolve(settings, path)
    try:
        pattern = re.compile(query if regex else re.escape(query), 0 if case else re.IGNORECASE)
    except re.error as exc:
        raise WorkspaceError(422, "搜索方式不对，请换个关键词试试") from None
    files: list[dict[str, Any]] = []
    total = 0
    for file in _walk(folder):
        rel = str(file.relative_to(folder))
        if include and not fnmatch.fnmatch(rel, include):
            continue
        try:
            if file.stat().st_size > TEXT_LIMIT:
                continue
            data = file.read_bytes()
        except OSError:
            continue
        if b"\0" in data[:4096]:
            continue
        hits = []
        for number, line in enumerate(data.decode("utf-8", "replace").splitlines(), 1):
            if pattern.search(line):
                hits.append({"line": number, "text": line[:300]})
                total += 1
                if total >= limit:
                    break
        if hits:
            files.append({"path": str(file), "rel": rel, "hits": hits})
        if total >= limit:
            break
    return {"files": files, "total": total, "truncated": total >= limit}
