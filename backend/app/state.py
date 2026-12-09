"""Live job state in Redis: progress, stage, ETA, logs and cancellation flags.

The worker writes here continuously; the API reads it to serve real-time status.
The final outcome is also written to SQLite so history survives a Redis flush.
"""
from __future__ import annotations

import json
import time
from typing import Any

import redis

from .config import REDIS_URL

_r: redis.Redis | None = None
LOG_LIMIT = 2000
TTL = 7 * 24 * 3600


def r() -> redis.Redis:
    global _r
    if _r is None:
        _r = redis.Redis.from_url(REDIS_URL, decode_responses=True)
    return _r


def _k(job_id: str, part: str) -> str:
    return f"clipforge:job:{job_id}:{part}"


def set_state(job_id: str, **fields: Any) -> None:
    key = _k(job_id, "state")
    pipe = r().pipeline()
    pipe.hset(key, mapping={k: json.dumps(v) for k, v in fields.items()})
    pipe.expire(key, TTL)
    pipe.execute()


def get_state(job_id: str) -> dict[str, Any]:
    raw = r().hgetall(_k(job_id, "state"))
    return {k: json.loads(v) for k, v in raw.items()}


def log(job_id: str, message: str, level: str = "info") -> None:
    key = _k(job_id, "logs")
    entry = json.dumps({"t": time.time(), "level": level, "msg": message})
    pipe = r().pipeline()
    pipe.rpush(key, entry)
    pipe.ltrim(key, -LOG_LIMIT, -1)
    pipe.expire(key, TTL)
    pipe.execute()


def get_logs(job_id: str, since: int = 0) -> tuple[list[dict[str, Any]], int]:
    """Return log entries from index `since` onward plus the next cursor."""
    key = _k(job_id, "logs")
    total = r().llen(key)
    if since >= total:
        return [], total
    items = r().lrange(key, since, -1)
    return [json.loads(i) for i in items], total


def request_cancel(job_id: str) -> None:
    r().set(_k(job_id, "cancel"), "1", ex=TTL)


def is_cancelled(job_id: str) -> bool:
    return r().exists(_k(job_id, "cancel")) == 1


def clear(job_id: str) -> None:
    r().delete(_k(job_id, "state"), _k(job_id, "logs"), _k(job_id, "cancel"))


def ping() -> bool:
    try:
        return bool(r().ping())
    except redis.RedisError:
        return False
