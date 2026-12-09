from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .. import db
from ..config import CATEGORIES
from ..services import importer, library
from .jobs import enqueue

router = APIRouter(prefix="/api/videos", tags=["videos"])


def _video(video_id: str) -> dict:
    v = db.one("SELECT * FROM videos WHERE id = ?", video_id)
    if not v:
        raise HTTPException(404, "Video not found")
    return v


def _with_counts(v: dict) -> dict:
    out = db.video_out(v)
    out["clip_count"] = db.one("SELECT COUNT(*) n FROM clips WHERE video_id = ?", v["id"])["n"]
    out["job_count"] = db.one("SELECT COUNT(*) n FROM jobs WHERE video_id = ? AND kind = 'generate'", v["id"])["n"]
    return out


@router.get("")
def list_videos(category: str | None = None):
    if category:
        rows = db.all_("SELECT * FROM videos WHERE category = ? ORDER BY created_at DESC", category)
    else:
        rows = db.all_("SELECT * FROM videos ORDER BY created_at DESC")
    return [_with_counts(v) for v in rows]


@router.get("/{video_id}")
def get_video(video_id: str):
    return _with_counts(_video(video_id))


class PatchBody(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    category: str | None = None


@router.patch("/{video_id}")
def patch_video(video_id: str, body: PatchBody):
    _video(video_id)
    data = {}
    if body.title is not None:
        data["title"] = body.title.strip()
    if body.category is not None:
        if body.category not in CATEGORIES:
            raise HTTPException(400, "Unknown category")
        data["category"] = body.category
    db.update("videos", video_id, data)
    return _with_counts(_video(video_id))


@router.delete("/{video_id}")
def delete_video(video_id: str):
    try:
        library.delete(video_id)
    except library.LibraryError as e:
        raise HTTPException(409, str(e)) from e
    return {"ok": True}


@router.get("/{video_id}/thumbnail")
def thumbnail(video_id: str):
    v = _video(video_id)
    if not v["thumb"] or not Path(v["thumb"]).exists():
        raise HTTPException(404, "No thumbnail")
    return FileResponse(v["thumb"], media_type="image/jpeg", headers={"Cache-Control": "max-age=86400"})


@router.get("/{video_id}/stream")
def stream(video_id: str):
    v = _video(video_id)
    return FileResponse(v["path"], media_type=_mime(v["ext"]))


def _mime(ext: str) -> str:
    return {"mp4": "video/mp4", "mov": "video/quicktime", "mkv": "video/x-matroska",
            "webm": "video/webm", "avi": "video/x-msvideo"}.get(ext, "application/octet-stream")


class ImportBody(BaseModel):
    url: str = Field(min_length=8, max_length=2048)
    category: str | None = None
    title: str | None = Field(default=None, max_length=160)
    quality: str = "best"
    confirm_rights: bool = False


@router.post("/import")
def import_url(body: ImportBody):
    if not body.confirm_rights:
        raise HTTPException(400, "Please confirm you own or are authorized to use this video")
    try:
        url = importer.validate_url(body.url)
    except importer.ImportErrorUser as e:
        raise HTTPException(400, str(e)) from e
    jid = db.new_id()
    db.insert("jobs", {"id": jid, "kind": "import", "category": body.category, "status": "queued",
                       "options": json.dumps({"url": url, "title": body.title,
                                             "quality": body.quality if body.quality in importer.QUALITIES else "best"}), "created_at": db.now()})
    enqueue(jid)
    return db.job_out(db.one("SELECT * FROM jobs WHERE id = ?", jid))
