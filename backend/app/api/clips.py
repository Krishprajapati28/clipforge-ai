from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .. import db
from .jobs import _safe_name, enqueue
from .videos import _mime

router = APIRouter(prefix="/api/clips", tags=["clips"])


def _clip(clip_id: str) -> dict:
    c = db.one("SELECT * FROM clips WHERE id = ?", clip_id)
    if not c:
        raise HTTPException(404, "Clip not found")
    return c


@router.get("")
def list_clips(video_id: str | None = None, job_id: str | None = None, limit: int = 200):
    sql, cond, args = "SELECT * FROM clips", [], []
    if video_id:
        cond.append("video_id = ?")
        args.append(video_id)
    if job_id:
        cond.append("job_id = ?")
        args.append(job_id)
    if cond:
        sql += " WHERE " + " AND ".join(cond)
    sql += " ORDER BY created_at DESC, idx LIMIT ?"
    return [db.clip_out(c) for c in db.all_(sql, *args, min(limit, 1000))]


class RenameBody(BaseModel):
    name: str = Field(min_length=1, max_length=150)


@router.patch("/{clip_id}")
def rename(clip_id: str, body: RenameBody):
    _clip(clip_id)
    db.update("clips", clip_id, {"name": body.name.strip()})
    return db.clip_out(_clip(clip_id))


@router.delete("/{clip_id}")
def delete(clip_id: str):
    c = _clip(clip_id)
    if c["status"] == "regenerating":
        raise HTTPException(409, "This clip is being regenerated")
    Path(c["path"]).unlink(missing_ok=True)
    if c["thumb"]:
        Path(c["thumb"]).unlink(missing_ok=True)
    db.execute("DELETE FROM clips WHERE id = ?", clip_id)
    db.execute("UPDATE jobs SET clip_count = (SELECT COUNT(*) FROM clips WHERE job_id = ?) WHERE id = ?",
               c["job_id"], c["job_id"])
    return {"ok": True}


def _file(c: dict) -> Path:
    p = Path(c["path"])
    if not p.exists():
        raise HTTPException(404, "Clip file is missing from storage")
    return p


@router.get("/{clip_id}/stream")
def stream(clip_id: str):
    c = _clip(clip_id)
    return FileResponse(_file(c), media_type=_mime(c["container"]))


@router.get("/{clip_id}/download")
def download(clip_id: str):
    c = _clip(clip_id)
    return FileResponse(_file(c), media_type=_mime(c["container"]),
                        filename=f"{_safe_name(c['name'])}.{c['container']}")


@router.get("/{clip_id}/thumbnail")
def thumbnail(clip_id: str):
    c = _clip(clip_id)
    if not c["thumb"] or not Path(c["thumb"]).exists():
        raise HTTPException(404, "No thumbnail")
    return FileResponse(c["thumb"], media_type="image/jpeg")


class Override(BaseModel):
    start: float = Field(ge=0)
    end: float = Field(gt=0)


class RegenBody(BaseModel):
    clip_ids: list[str] = Field(min_length=1, max_length=100)
    precision: Literal["lossless", "accurate"] = "lossless"
    container: Literal["original", "mp4", "mkv"] = "original"
    encoder: Literal["auto", "vaapi", "nvenc", "cpu"] = "auto"
    quality_crf: int = Field(default=16, ge=10, le=28)
    overrides: dict[str, Override] = {}


@router.post("/regenerate")
def regenerate(body: RegenBody):
    clips = [_clip(cid) for cid in body.clip_ids]
    vids = {c["video_id"] for c in clips}
    if len(vids) != 1:
        raise HTTPException(400, "Regenerate clips from one video at a time")
    if any(c["status"] == "regenerating" for c in clips):
        raise HTTPException(409, "Some clips are already being regenerated")
    for cid, ov in body.overrides.items():
        if ov.end - ov.start < 1:
            raise HTTPException(400, "A clip must be at least 1 second long")
    video_id = vids.pop()
    v = db.one("SELECT category FROM videos WHERE id = ?", video_id)
    parent = db.one("SELECT category FROM jobs WHERE id = ?", clips[0]["job_id"])
    jid = db.new_id()
    opts = body.model_dump()
    opts["overrides"] = {k: o.model_dump() for k, o in body.overrides.items()}
    db.insert("jobs", {"id": jid, "kind": "regenerate", "video_id": video_id,
                       "category": (parent or {}).get("category") or (v or {}).get("category"),
                       "options": json.dumps(opts), "status": "queued", "created_at": db.now()})
    for c in clips:
        db.update("clips", c["id"], {"status": "regenerating"})
    enqueue(jid)
    return db.job_out(db.one("SELECT * FROM jobs WHERE id = ?", jid))
