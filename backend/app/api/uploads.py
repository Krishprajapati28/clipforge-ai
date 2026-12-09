"""Chunked, resumable uploads.

POST   /api/uploads                 {filename, size, category}  → {id, chunk_size, received}
GET    /api/uploads/{id}                                        → {received}
PUT    /api/uploads/{id}?offset=N   raw bytes                   → {received}
POST   /api/uploads/{id}/complete   {title?}                    → video
DELETE /api/uploads/{id}
"""
from __future__ import annotations

import shutil
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .. import db
from ..config import DISK_SAFETY_MARGIN, SUPPORTED_EXTENSIONS, UPLOAD_CHUNK_SIZE, UPLOADS_TMP_DIR
from ..services import library

router = APIRouter(prefix="/api/uploads", tags=["uploads"])


class InitBody(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    size: int = Field(gt=0)
    category: str | None = None
    confirm_rights: bool = False


class CompleteBody(BaseModel):
    title: str | None = Field(default=None, max_length=160)


def _get(upload_id: str) -> dict:
    u = db.one("SELECT * FROM uploads WHERE id = ?", upload_id)
    if not u:
        raise HTTPException(404, "Upload not found or expired")
    return u


@router.post("")
def init(body: InitBody):
    if not body.confirm_rights:
        raise HTTPException(400, "Please confirm you own or are authorized to use this video")
    ext = library.ext_of(body.filename)
    if ext not in SUPPORTED_EXTENSIONS:
        raise HTTPException(415, f"Unsupported format .{ext or '?'} — use MP4, MKV, MOV, AVI or WEBM")
    free = shutil.disk_usage(UPLOADS_TMP_DIR).free
    if free - body.size < DISK_SAFETY_MARGIN:
        raise HTTPException(507, f"Not enough disk space: the file is {body.size / 1e9:.2f} GB but only "
                                 f"{max(0, free - DISK_SAFETY_MARGIN) / 1e9:.2f} GB is free")
    uid = db.new_id()
    path = UPLOADS_TMP_DIR / f"{uid}.{ext}"
    path.touch()
    db.insert("uploads", {"id": uid, "filename": Path(body.filename).name, "size": body.size,
                          "path": str(path), "category": body.category, "created_at": db.now()})
    return {"id": uid, "chunk_size": UPLOAD_CHUNK_SIZE, "received": 0}


@router.get("/{upload_id}")
def status(upload_id: str):
    u = _get(upload_id)
    p = Path(u["path"])
    return {"id": upload_id, "received": p.stat().st_size if p.exists() else 0, "size": u["size"]}


@router.put("/{upload_id}")
async def chunk(upload_id: str, request: Request, offset: int):
    u = _get(upload_id)
    p = Path(u["path"])
    current = p.stat().st_size if p.exists() else 0
    if offset != current:
        # Client and server disagree (e.g. after a network retry): tell the client where to resume.
        raise HTTPException(409, detail={"message": "Offset mismatch", "received": current})
    written = 0
    with open(p, "ab") as f:
        async for part in request.stream():
            written += len(part)
            if current + written > u["size"]:
                f.truncate(current)
                raise HTTPException(400, "Chunk exceeds declared file size")
            f.write(part)
    return {"received": current + written}


@router.post("/{upload_id}/complete")
def complete(upload_id: str, body: CompleteBody):
    u = _get(upload_id)
    p = Path(u["path"])
    got = p.stat().st_size if p.exists() else 0
    if got != u["size"]:
        raise HTTPException(400, f"Upload incomplete ({got} of {u['size']} bytes)")
    db.execute("DELETE FROM uploads WHERE id = ?", upload_id)
    try:
        v = library.register(p, u["filename"], u["category"], title=body.title)
    except library.LibraryError as e:
        raise HTTPException(422, str(e)) from e
    return db.video_out(v)


@router.delete("/{upload_id}")
def abort(upload_id: str):
    u = db.one("SELECT * FROM uploads WHERE id = ?", upload_id)
    if u:
        Path(u["path"]).unlink(missing_ok=True)
        db.execute("DELETE FROM uploads WHERE id = ?", upload_id)
    return {"ok": True}
