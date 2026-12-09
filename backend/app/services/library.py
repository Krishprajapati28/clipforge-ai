"""Registering and removing source videos."""
from __future__ import annotations

import re
import shutil
from pathlib import Path

from .. import db
from ..config import CATEGORIES, CLIPS_DIR, SUPPORTED_EXTENSIONS, VIDEOS_DIR
from . import analysis, ffmpeg


class LibraryError(Exception):
    pass


def ext_of(filename: str) -> str:
    return Path(filename).suffix.lower().lstrip(".")


def clean_title(filename: str) -> str:
    stem = Path(filename).stem
    stem = re.sub(r"[._]+", " ", stem).strip()
    return stem[:120] or "Untitled video"


def register(tmp_path: Path, filename: str, category: str | None, source: str = "upload",
             source_url: str | None = None, title: str | None = None) -> dict:
    ext = ext_of(filename)
    if ext not in SUPPORTED_EXTENSIONS:
        tmp_path.unlink(missing_ok=True)
        raise LibraryError(f"Unsupported format .{ext or '?'} — use MP4, MKV, MOV, AVI or WEBM")
    try:
        info = ffmpeg.probe(tmp_path)
    except ffmpeg.FFmpegError as e:
        tmp_path.unlink(missing_ok=True)
        reason = str(e).rsplit(": ", 1)[-1]  # drop the internal file path ffprobe prefixes
        raise LibraryError(f"This file isn't a readable video ({reason})") from e
    if info["duration"] <= 0:
        tmp_path.unlink(missing_ok=True)
        raise LibraryError("Could not read the video duration — the file may be incomplete or corrupt")

    vid = db.new_id()
    folder = VIDEOS_DIR / vid
    folder.mkdir(parents=True, exist_ok=True)
    dest = folder / f"source.{ext}"
    shutil.move(str(tmp_path), dest)
    thumb = folder / "thumb.jpg"
    has_thumb = ffmpeg.thumbnail(dest, min(info["duration"] * 0.1, 60), thumb, width=960)

    row = {
        "id": vid,
        "title": (title or info.get("title") or clean_title(filename))[:160],
        "filename": Path(filename).name,
        "ext": ext,
        "path": str(dest),
        "size": dest.stat().st_size,
        "duration": info["duration"],
        "width": info["width"], "height": info["height"], "fps": info["fps"],
        "vcodec": info["vcodec"], "acodec": info["acodec"], "pix_fmt": info["pix_fmt"],
        "bitrate": info["bitrate"], "format_name": info["format_name"],
        "has_audio": int(info["has_audio"]),
        "category": category if category in CATEGORIES else None,
        "source": source, "source_url": source_url,
        "thumb": str(thumb) if has_thumb else None,
        "created_at": db.now(),
    }
    db.insert("videos", row)
    return row


def delete(video_id: str) -> None:
    v = db.one("SELECT * FROM videos WHERE id = ?", video_id)
    if not v:
        raise LibraryError("Video not found")
    active = db.one("SELECT id FROM jobs WHERE video_id = ? AND status IN ('queued','running')", video_id)
    if active:
        raise LibraryError("This video is being processed — cancel the job first")
    db.execute("DELETE FROM clips WHERE video_id = ?", video_id)
    db.execute("DELETE FROM jobs WHERE video_id = ?", video_id)
    db.execute("DELETE FROM videos WHERE id = ?", video_id)
    shutil.rmtree(VIDEOS_DIR / video_id, ignore_errors=True)
    shutil.rmtree(CLIPS_DIR / video_id, ignore_errors=True)
    analysis.drop_cache(video_id)
