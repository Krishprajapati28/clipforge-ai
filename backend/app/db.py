"""SQLite persistence for videos, jobs, clips, uploads and settings.

SQLite in WAL mode is shared safely between the API process and Celery workers.
Live progress lives in Redis (see state.py); this database is the durable record.
"""
from __future__ import annotations

import json
import sqlite3
import threading
import time
import uuid
from contextlib import contextmanager
from typing import Any, Iterator

from .config import DB_PATH, DEFAULT_SETTINGS

_local = threading.local()

SCHEMA = """
CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    filename TEXT NOT NULL,
    ext TEXT NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL,
    duration REAL NOT NULL,
    width INTEGER, height INTEGER, fps REAL,
    vcodec TEXT, acodec TEXT, pix_fmt TEXT,
    bitrate INTEGER, format_name TEXT,
    has_audio INTEGER NOT NULL DEFAULT 0,
    category TEXT,
    source TEXT NOT NULL DEFAULT 'upload',
    source_url TEXT,
    thumb TEXT,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,              -- generate | regenerate | import
    video_id TEXT,
    category TEXT,
    mode TEXT,                       -- smart | sequential
    min_len REAL, max_len REAL, target_len REAL,
    options TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL,            -- queued | running | completed | failed | cancelled
    stage TEXT,
    progress REAL NOT NULL DEFAULT 0,
    error TEXT,
    clip_count INTEGER NOT NULL DEFAULT 0,
    task_id TEXT,
    created_at REAL NOT NULL,
    started_at REAL, finished_at REAL
);
CREATE TABLE IF NOT EXISTS clips (
    id TEXT PRIMARY KEY,
    job_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    name TEXT NOT NULL,
    start REAL NOT NULL, end REAL NOT NULL, duration REAL NOT NULL,
    path TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    width INTEGER, height INTEGER, fps REAL, vcodec TEXT,
    container TEXT,
    thumb TEXT,
    score REAL, tags TEXT NOT NULL DEFAULT '[]', reason TEXT,
    precision TEXT,
    status TEXT NOT NULL DEFAULT 'ready',   -- ready | regenerating
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS clips_job ON clips(job_id, idx);
CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    size INTEGER NOT NULL,
    path TEXT NOT NULL,
    category TEXT,
    created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""


def _connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=30, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=30000")
    return conn


def conn() -> sqlite3.Connection:
    c = getattr(_local, "conn", None)
    if c is None:
        c = _connect()
        _local.conn = c
    return c


def init() -> None:
    conn().executescript(SCHEMA)


@contextmanager
def tx() -> Iterator[sqlite3.Connection]:
    c = conn()
    c.execute("BEGIN IMMEDIATE")
    try:
        yield c
        c.execute("COMMIT")
    except BaseException:
        c.execute("ROLLBACK")
        raise


def new_id() -> str:
    return uuid.uuid4().hex[:12]


def row(r: sqlite3.Row | None) -> dict[str, Any] | None:
    return dict(r) if r is not None else None


def one(sql: str, *args: Any) -> dict[str, Any] | None:
    return row(conn().execute(sql, args).fetchone())


def all_(sql: str, *args: Any) -> list[dict[str, Any]]:
    return [dict(r) for r in conn().execute(sql, args).fetchall()]


def execute(sql: str, *args: Any) -> int:
    return conn().execute(sql, args).rowcount


def insert(table: str, data: dict[str, Any]) -> None:
    cols = ", ".join(data)
    marks = ", ".join("?" for _ in data)
    conn().execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", tuple(data.values()))


def update(table: str, id_: str, data: dict[str, Any]) -> None:
    if not data:
        return
    sets = ", ".join(f"{k} = ?" for k in data)
    conn().execute(f"UPDATE {table} SET {sets} WHERE id = ?", (*data.values(), id_))


def now() -> float:
    return time.time()


def release_regen_clips(job_id: str) -> None:
    """Return clips held by a regenerate job to 'ready' (after cancel/failure)."""
    j = one("SELECT kind, options FROM jobs WHERE id = ?", job_id)
    if not j or j["kind"] != "regenerate":
        return
    for cid in json.loads(j["options"] or "{}").get("clip_ids", []):
        execute("UPDATE clips SET status = 'ready' WHERE id = ? AND status = 'regenerating'", cid)


# ---------------------------------------------------------------- settings
def get_settings() -> dict[str, Any]:
    out = dict(DEFAULT_SETTINGS)
    for r in all_("SELECT key, value FROM settings"):
        if r["key"] in out:
            out[r["key"]] = json.loads(r["value"])
    return out


def save_settings(values: dict[str, Any]) -> dict[str, Any]:
    for k, v in values.items():
        if k in DEFAULT_SETTINGS:
            conn().execute(
                "INSERT INTO settings(key, value) VALUES(?, ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (k, json.dumps(v)),
            )
    return get_settings()


# ---------------------------------------------------------------- shaping
def clip_out(c: dict[str, Any]) -> dict[str, Any]:
    c = dict(c)
    c["tags"] = json.loads(c.get("tags") or "[]")
    c["url"] = f"/api/clips/{c['id']}/stream"
    c["download_url"] = f"/api/clips/{c['id']}/download"
    c["thumb_url"] = f"/api/clips/{c['id']}/thumbnail" if c.get("thumb") else None
    c.pop("path", None)
    c.pop("thumb", None)
    return c


def video_out(v: dict[str, Any]) -> dict[str, Any]:
    v = dict(v)
    v["thumb_url"] = f"/api/videos/{v['id']}/thumbnail" if v.get("thumb") else None
    v["stream_url"] = f"/api/videos/{v['id']}/stream"
    v["has_audio"] = bool(v.get("has_audio"))
    v.pop("path", None)
    v.pop("thumb", None)
    return v


def job_out(j: dict[str, Any]) -> dict[str, Any]:
    j = dict(j)
    j["options"] = json.loads(j.get("options") or "{}")
    return j
