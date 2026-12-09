from __future__ import annotations

import json
import shutil
import time
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from .. import db, state
from ..config import CATEGORIES, CLIPS_DIR
from ..services.zipstream import stream_zip

router = APIRouter(prefix="/api/jobs", tags=["jobs"])
STALE_AFTER = 180


def enqueue(job_id: str) -> None:
    from ..worker import run_job

    state.set_state(job_id, status="queued", progress=0, stage=None, stage_label="Waiting for worker",
                    stages=[], eta_seconds=None, clips_done=0, clips_total=None)
    state.log(job_id, "Job queued")
    res = run_job.apply_async(args=[job_id], task_id=job_id)
    db.update("jobs", job_id, {"task_id": res.id})


class GenerateOptions(BaseModel):
    precision: Literal["lossless", "accurate"] = "lossless"
    container: Literal["original", "mp4", "mkv"] = "original"
    encoder: Literal["auto", "vaapi", "nvenc", "cpu"] = "auto"
    transcription: bool = False
    whisper_model: str = "base"
    clip_count: int | None = Field(default=None, ge=1, le=50)
    quality_crf: int = Field(default=16, ge=10, le=28)


class GenerateBody(BaseModel):
    video_id: str
    category: str
    mode: Literal["smart", "sequential"]
    min_len: float = Field(ge=5, le=4 * 3600)
    max_len: float = Field(ge=5, le=4 * 3600)
    target_len: float | None = None
    options: GenerateOptions = GenerateOptions()


@router.post("")
def create(body: GenerateBody):
    if body.category not in CATEGORIES:
        raise HTTPException(400, "Unknown category")
    if body.max_len < body.min_len:
        raise HTTPException(400, "Maximum clip length must be at least the minimum")
    v = db.one("SELECT * FROM videos WHERE id = ?", body.video_id)
    if not v:
        raise HTTPException(404, "Video not found")
    target = body.target_len if body.target_len is not None else (body.min_len + body.max_len) / 2
    target = min(max(target, body.min_len), body.max_len)
    jid = db.new_id()
    db.insert("jobs", {
        "id": jid, "kind": "generate", "video_id": v["id"], "category": body.category, "mode": body.mode,
        "min_len": body.min_len, "max_len": body.max_len, "target_len": target,
        "options": json.dumps(body.options.model_dump()), "status": "queued", "created_at": db.now(),
    })
    if not v["category"]:
        db.update("videos", v["id"], {"category": body.category})
    enqueue(jid)
    return _full(jid)


def _live(j: dict) -> dict:
    out = db.job_out(j)
    live = state.get_state(j["id"])
    # The DB is authoritative for terminal states; Redis for in-flight progress.
    if j["status"] in ("completed", "failed", "cancelled"):
        live.pop("status", None)
        if j["status"] == "completed":
            live["progress"] = 1.0
    elif j["status"] == "running":
        hb = live.get("heartbeat") or j["started_at"] or time.time()
        if time.time() - hb > STALE_AFTER:
            from ..worker import reap_stale_jobs

            reap_stale_jobs()
            j = db.one("SELECT * FROM jobs WHERE id = ?", j["id"])
            out = db.job_out(j)
    out.update({k: v for k, v in live.items() if k not in ("heartbeat",)})
    out["status"] = j["status"]
    if out.get("progress") is None:
        out["progress"] = j["progress"]
    v = db.one("SELECT id, title, thumb, duration, width, height FROM videos WHERE id = ?", j["video_id"]) \
        if j["video_id"] else None
    out["video"] = ({"id": v["id"], "title": v["title"], "duration": v["duration"], "width": v["width"],
                     "height": v["height"], "thumb_url": f"/api/videos/{v['id']}/thumbnail" if v["thumb"] else None}
                    if v else None)
    return out


def _full(job_id: str, log_since: int = 0) -> dict:
    j = db.one("SELECT * FROM jobs WHERE id = ?", job_id)
    if not j:
        raise HTTPException(404, "Job not found")
    out = _live(j)
    logs, cursor = state.get_logs(job_id, log_since)
    out["logs"] = logs
    out["log_cursor"] = cursor
    if j["kind"] == "regenerate":
        ids = json.loads(j["options"] or "{}").get("clip_ids", [])
        rows = [db.one("SELECT * FROM clips WHERE id = ?", i) for i in ids]
        out["clips"] = [db.clip_out(c) for c in rows if c]
    else:
        out["clips"] = [db.clip_out(c) for c in db.all_("SELECT * FROM clips WHERE job_id = ? ORDER BY idx", job_id)]
    return out


@router.get("")
def list_jobs(active: bool = False, kind: str | None = None, limit: int = Query(50, le=500)):
    sql = "SELECT * FROM jobs"
    cond, args = [], []
    if active:
        cond.append("status IN ('queued','running')")
    if kind:
        cond.append("kind = ?")
        args.append(kind)
    if cond:
        sql += " WHERE " + " AND ".join(cond)
    sql += " ORDER BY created_at DESC LIMIT ?"
    return [_live(j) for j in db.all_(sql, *args, limit)]


@router.get("/{job_id}")
def get_job(job_id: str, log_since: int = 0):
    return _full(job_id, log_since)


@router.post("/{job_id}/cancel")
def cancel(job_id: str):
    j = db.one("SELECT * FROM jobs WHERE id = ?", job_id)
    if not j:
        raise HTTPException(404, "Job not found")
    if j["status"] not in ("queued", "running"):
        raise HTTPException(409, f"Job is already {j['status']}")
    state.request_cancel(job_id)
    state.log(job_id, "Cancellation requested", "warn")
    if j["status"] == "queued":
        from ..worker import celery_app

        celery_app.control.revoke(job_id)
        db.update("jobs", job_id, {"status": "cancelled", "finished_at": db.now()})
        db.release_regen_clips(job_id)
        state.set_state(job_id, status="cancelled")
    return _full(job_id)


@router.delete("/{job_id}")
def delete(job_id: str):
    j = db.one("SELECT * FROM jobs WHERE id = ?", job_id)
    if not j:
        raise HTTPException(404, "Job not found")
    if j["status"] in ("queued", "running"):
        raise HTTPException(409, "Cancel the job before deleting it")
    if j["kind"] == "generate":
        db.execute("DELETE FROM clips WHERE job_id = ?", job_id)
        if j["video_id"]:
            shutil.rmtree(CLIPS_DIR / j["video_id"] / job_id, ignore_errors=True)
    db.execute("DELETE FROM jobs WHERE id = ?", job_id)
    state.clear(job_id)
    return {"ok": True}


@router.get("/{job_id}/zip")
def download_zip(job_id: str, ids: str | None = None):
    j = db.one("SELECT * FROM jobs WHERE id = ?", job_id)
    if not j:
        raise HTTPException(404, "Job not found")
    clips = db.all_("SELECT * FROM clips WHERE job_id = ? AND status = 'ready' ORDER BY idx", job_id)
    if ids:
        wanted = set(ids.split(","))
        clips = [c for c in clips if c["id"] in wanted]
    clips = [c for c in clips if Path(c["path"]).exists()]
    if not clips:
        raise HTTPException(404, "No clips to download")
    names: set[str] = set()
    files = []
    for c in clips:
        base = _safe_name(c["name"])
        name, k = f"{base}.{c['container']}", 2
        while name in names:
            name, k = f"{base} ({k}).{c['container']}", k + 1
        names.add(name)
        files.append((Path(c["path"]), name))
    v = db.one("SELECT title FROM videos WHERE id = ?", j["video_id"])
    zipname = _safe_name(f"{v['title'] if v else 'clips'} - clips") + ".zip"
    return StreamingResponse(stream_zip(files), media_type="application/zip",
                             headers={"Content-Disposition": f'attachment; filename="{_ascii(zipname)}"'})


def _safe_name(s: str) -> str:
    bad = '<>:"/\\|?*\0'
    return "".join("_" if ch in bad else ch for ch in s).strip()[:150] or "clip"


def _ascii(s: str) -> str:
    return s.encode("ascii", "replace").decode().replace("?", "_").replace('"', "")
