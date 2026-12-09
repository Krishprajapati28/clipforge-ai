"""Central configuration. Everything is overridable through environment variables."""
from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent  # backend/
PROJECT_DIR = BASE_DIR.parent

STORAGE_DIR = Path(os.environ.get("CLIPFORGE_STORAGE", PROJECT_DIR / "storage")).resolve()
UPLOADS_TMP_DIR = STORAGE_DIR / "uploads_tmp"   # in-progress chunked uploads
VIDEOS_DIR = STORAGE_DIR / "videos"             # registered source videos (one folder per video)
CLIPS_DIR = STORAGE_DIR / "clips"               # generated clips: clips/<video_id>/<job_id>/
ANALYSIS_DIR = STORAGE_DIR / "analysis"         # cached analysis: analysis/<video_id>/
DB_PATH = STORAGE_DIR / "clipforge.db"

FRONTEND_DIST = PROJECT_DIR / "frontend" / "dist"

REDIS_URL = os.environ.get("CLIPFORGE_REDIS_URL", "redis://localhost:6379/0")

FFMPEG = os.environ.get("CLIPFORGE_FFMPEG", "ffmpeg")
FFPROBE = os.environ.get("CLIPFORGE_FFPROBE", "ffprobe")
VAAPI_DEVICE = os.environ.get("CLIPFORGE_VAAPI_DEVICE", "/dev/dri/renderD128")

SUPPORTED_EXTENSIONS = {"mp4", "mkv", "mov", "avi", "webm"}

# Chunked uploads: the client sends the file in pieces so multi-GB files work
# without spooling the whole body into memory or a temp file.
UPLOAD_CHUNK_SIZE = 16 * 1024 * 1024
# Refuse work that would leave less than this much free disk space.
DISK_SAFETY_MARGIN = int(os.environ.get("CLIPFORGE_DISK_MARGIN", 512 * 1024 * 1024))

# Analysis proxy: a tiny low-fps copy of the video used only for analysis.
# It never touches the output clips, which are always cut from the original file.
PROXY_FPS = 8
PROXY_WIDTH = 320
AUDIO_RATE = 16000

DEFAULT_SETTINGS = {
    "precision": "lossless",        # lossless (stream copy, keyframe cuts) | accurate (frame-accurate re-encode)
    "container": "original",        # original | mp4 | mkv
    "encoder": "auto",              # auto | vaapi | nvenc | cpu  (used only for frame-accurate re-encodes)
    "transcription": False,         # use faster-whisper for dialogue-aware cuts if installed
    "whisper_model": "base",
    "quality_crf": 16,              # visually lossless re-encode quality (lower = better)
}

CATEGORIES = {
    "movies": "Movies",
    "web-series": "Web Series",
    "cartoons": "Cartoons & Animation",
    "gaming": "Gaming Videos",
    "streaming": "Streaming Videos",
}

for _d in (STORAGE_DIR, UPLOADS_TMP_DIR, VIDEOS_DIR, CLIPS_DIR, ANALYSIS_DIR):
    _d.mkdir(parents=True, exist_ok=True)
