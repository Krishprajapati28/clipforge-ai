from __future__ import annotations

import functools
import os
import shutil
import subprocess
from typing import Any

from fastapi import APIRouter, HTTPException

from .. import db, state
from ..config import CATEGORIES, DEFAULT_SETTINGS, STORAGE_DIR
from ..services import analysis, encoder, ffmpeg

router = APIRouter(prefix="/api", tags=["system"])


@functools.lru_cache(maxsize=1)
def _gpus() -> list[str]:
    names: list[str] = []
    try:
        p = subprocess.run(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"],
                           capture_output=True, text=True, timeout=5)
        names += [f"NVIDIA {n.strip()}" if not n.startswith("NVIDIA") else n.strip()
                  for n in p.stdout.splitlines() if n.strip()]
    except (FileNotFoundError, subprocess.TimeoutExpired):
        pass
    try:
        p = subprocess.run(["lspci"], capture_output=True, text=True, timeout=5)
        for ln in p.stdout.splitlines():
            if "VGA" in ln or "Display" in ln:
                name = ln.split(": ", 1)[-1].strip()
                if "NVIDIA" not in name:
                    names.append(name)
    except (FileNotFoundError, subprocess.TimeoutExpired):
        pass
    return names


def _dir_size(path) -> int:
    total = 0
    for root, _dirs, files in os.walk(path):
        for f in files:
            try:
                total += os.path.getsize(os.path.join(root, f))
            except OSError:
                pass
    return total


def _worker_online() -> bool:
    try:
        from ..worker import celery_app

        return bool(celery_app.control.ping(timeout=0.6))
    except Exception:  # noqa: BLE001
        return False


@router.get("/system")
def system():
    du = shutil.disk_usage(STORAGE_DIR)
    return {
        "ffmpeg": ffmpeg.version(),
        "encoders": encoder.summary(),
        "gpus": _gpus(),
        "whisper_available": analysis.whisper_available(),
        "redis": state.ping(),
        "worker": _worker_online(),
        "disk": {"free": du.free, "total": du.total, "used_by_app": _dir_size(STORAGE_DIR)},
        "storage_dir": str(STORAGE_DIR),
        "cpu_count": os.cpu_count(),
    }


@router.get("/stats")
def stats():
    v = db.one("SELECT COUNT(*) n, COALESCE(SUM(duration),0) d, COALESCE(SUM(size),0) s FROM videos")
    c = db.one("SELECT COUNT(*) n, COALESCE(SUM(duration),0) d, COALESCE(SUM(size),0) s FROM clips")
    active = db.one("SELECT COUNT(*) n FROM jobs WHERE status IN ('queued','running')")["n"]
    per_cat = {k: db.one("SELECT COUNT(*) n FROM videos WHERE category = ?", k)["n"] for k in CATEGORIES}
    clips_cat = {k: db.one("SELECT COUNT(*) n FROM clips c JOIN jobs j ON j.id = c.job_id WHERE j.category = ?",
                           k)["n"] for k in CATEGORIES}
    return {
        "videos": v["n"], "video_hours": v["d"] / 3600, "video_bytes": v["s"],
        "clips": c["n"], "clip_hours": c["d"] / 3600, "clip_bytes": c["s"],
        "active_jobs": active, "videos_by_category": per_cat, "clips_by_category": clips_cat,
    }


@router.get("/settings")
def get_settings():
    return db.get_settings()


@router.put("/settings")
def put_settings(values: dict[str, Any]):
    allowed = {
        "precision": {"lossless", "accurate"},
        "container": {"original", "mp4", "mkv"},
        "encoder": {"auto", "vaapi", "nvenc", "cpu"},
        "whisper_model": {"tiny", "base", "small", "medium"},
    }
    clean: dict[str, Any] = {}
    for k, val in values.items():
        if k not in DEFAULT_SETTINGS:
            continue
        if k in allowed and val not in allowed[k]:
            raise HTTPException(400, f"Invalid value for {k}")
        if k == "transcription":
            val = bool(val)
        if k == "quality_crf":
            if not isinstance(val, int) or not 10 <= val <= 28:
                raise HTTPException(400, "quality_crf must be 10–28")
        clean[k] = val
    return db.save_settings(clean)
