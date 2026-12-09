# ClipForge AI

ClipForge AI is a local video clipping platform. It turns long movies, web series, cartoons, gameplay and stream VODs into
multiple shorter clips, and keeps the original quality.

- **Five category studios:** Movies, Web Series, Cartoons & Animation, Gaming, Streaming. Each uses its own highlight weighting.
- **Input:** chunked, resumable upload (drag and drop, multiple files, any size); **paste a link** (YouTube, YouTube Shorts,
  Vimeo, Dailymotion, Twitch VODs, X, Instagram, Facebook, Reddit, 1,800+ sites via yt-dlp, or any direct .mp4/.mkv/.mov link)
  with a quality cap from 480p up to best/4K; pick from the library. MP4 / MKV / MOV / AVI / WEBM.
- **Clip length:** 1–10, 10–20 or 20–30 minutes, or a custom range, plus a preferred length inside the range.
- **Modes:**
  - **AI Smart Clips** picks the most engaging non-overlapping moments.
  - **Sequential Split** covers the whole video in consecutive parts.
- **Quality:** lossless stream copy by default (bit-identical frames), or a frame-accurate, visually lossless re-encode
  with GPU acceleration. Resolution, frame rate, aspect ratio and bit depth are never changed, and clips are never downscaled.
- **Real-time processing monitor:** stage tracker, percentage, ETA, clip counter, live logs and cancel. All of it comes from the backend.
- **Clip gallery:** hover preview, player, download, ZIP of all or selected clips (streamed, no temp archive), rename, delete,
  and regenerate with adjusted timestamps or a different precision.

## Quick start

### Run it in the cloud, straight from GitHub (nothing installed locally)

1. On the repository page click **Code → Codespaces → Create codespace on main**.
2. Wait for the container to build (a few minutes the first time). FFmpeg, Redis, Python and the built UI are all inside it.
3. The app starts automatically on port 8000 and opens in a browser tab (or use the **Ports** tab → port 8000).

Uploads and clips live inside the codespace. Download the clips you want before deleting it.
GitHub's free tier includes 120 core-hours and 15 GB of Codespaces storage per month.

### Run it on any machine with Docker (no Python venv, no Node)

```bash
git clone https://github.com/Krishprajapati28/clipforge-ai.git
cd clipforge-ai
docker compose up --build        # → http://localhost:8000
```

Or use the prebuilt image that GitHub Actions publishes on every push:

```bash
docker run -p 8000:8000 -v clipforge-data:/data ghcr.io/krishprajapati28/clipforge-ai:latest
```

Your videos and clips are kept in the `clipforge-data` Docker volume.

### Run it natively (for development)

Requirements: Python 3.10+, Node 18+, FFmpeg, Redis.

```bash
./start.sh            # builds the UI on first run, then serves everything on http://localhost:8000
./start.sh --dev      # same, plus the Vite dev server with hot reload on http://localhost:5173
```

Optional dialogue transcription (Whisper, about 250 MB plus a model download on first use):

```bash
backend/.venv/bin/pip install -r backend/requirements-ai.txt
```

Then turn on **Dialogue transcription** in Settings or in a studio.

## Architecture

```
frontend/  React 19 · Vite · Tailwind CSS v4 · Framer Motion · Lucide
  src/pages        Dashboard, Studio (per category), JobPage (monitor + gallery), Library, Settings
  src/components   Layout, SourcePicker (upload/URL/library), ProcessingMonitor, ClipGallery, ui primitives
  src/lib          api client, chunked uploader, formatting, categories

backend/   FastAPI · Celery + Redis · FFmpeg · OpenCV · PySceneDetect · (faster-whisper)
  app/api          uploads, videos (+URL import), jobs (+ZIP), clips (+regenerate), system/settings
  app/services
    analysis.py    keyframe index, analysis proxy, PySceneDetect, motion, audio features, transcription
    highlights.py  engagement scoring, cut-point quality, Smart / Sequential planners
    clipper.py     lossless stream-copy and frame-accurate cutting
    encoder.py     GPU encoder detection (NVENC / VAAPI) with CPU fallback
    pipeline.py    job orchestration, progress / ETA / logs to Redis
    importer.py    link import: direct files via httpx, video sites via yt-dlp (refuses DRM services, logins, live)
  app/worker.py    Celery worker
storage/           uploaded videos, generated clips, analysis cache, SQLite database
```

## How clips are chosen

1. **Analysis.** It runs once per video and is cached. FFmpeg decodes the source a single time into a tiny 8 fps proxy and
   a 16 kHz audio stream, in parallel. PySceneDetect finds scene changes. OpenCV measures motion. The audio is reduced to
   per-second loudness, speech-band energy, syllabic modulation and pause detection. Whisper segments are added if
   transcription is enabled.
2. **Scoring.** Every second gets an engagement score: a category-weighted mix of motion, scene-cut density, loudness,
   audio peaks, speech and transcript cues. Every candidate cut point gets a quality score. Scene changes, pauses and fades
   score well. Cutting during speech or inside a sentence is penalized.
3. **Planning.**
   - **Sequential** uses dynamic programming to cover the video with clips inside your range, choosing the cleanest
     boundaries near your preferred length.
   - **Smart** scores every candidate window and keeps the best non-overlapping ones.
   - In lossless mode the only boundaries are keyframes, so every clip can be a pure stream copy.
4. **Cutting.**
   - **Lossless:** `ffmpeg -c copy` from the original file. The first frame of each clip is verified identical to the source.
   - **Frame-accurate:** a re-encode at CRF ~16 with VAAPI, NVENC or libx264/x265, plus high-bitrate AAC (or FLAC for lossless
     audio) so sound stays in sync.

## Notes

- Lossless clips start exactly on a keyframe. Because of B-frame reordering they can end up to 2 frames past the cut.
  Use frame-accurate mode when you need exact frames.
- ETAs are based on measured throughput. They settle after the first few percent.
- Run only on videos you own or are authorized to use. Link import downloads publicly accessible videos in their original
  streams (merged without re-encoding). It never removes DRM: Netflix, Prime Video, Disney+ and similar services are refused.
  It never signs in, so private, members-only and paywalled videos aren't available. Live streams must finish first.
- Some sites change often or require sign-in (Vimeo currently does for many videos). Keep yt-dlp current with
  `backend/.venv/bin/pip install -U "yt-dlp[default]"` if a site stops working. YouTube needs Node.js, which is already required.

## Configuration (environment variables)

| Variable | Default | Purpose |
| --- | --- | --- |
| `CLIPFORGE_STORAGE` | `./storage` | Where videos, clips, cache and the database live |
| `CLIPFORGE_REDIS_URL` | `redis://localhost:6379/0` | Broker and live status |
| `CLIPFORGE_PORT` / `CLIPFORGE_HOST` | `8000` / `127.0.0.1` | API bind address (`start.sh`) |
| `CLIPFORGE_WORKERS` | `2` | Videos processed in parallel |
| `CLIPFORGE_VAAPI_DEVICE` | `/dev/dri/renderD128` | VAAPI render node |
| `CLIPFORGE_DISK_MARGIN` | 512 MB | Free space that is always kept |
