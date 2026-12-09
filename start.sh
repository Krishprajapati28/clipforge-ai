#!/usr/bin/env bash
# ClipForge AI — one-command launcher.
#   ./start.sh          build the UI if needed, then run API + worker on http://localhost:8000
#   ./start.sh --dev    also run the Vite dev server with hot reload on http://localhost:5173
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND="$ROOT/backend"
FRONTEND="$ROOT/frontend"
PORT="${CLIPFORGE_PORT:-8000}"
HOST="${CLIPFORGE_HOST:-127.0.0.1}"
WORKERS="${CLIPFORGE_WORKERS:-2}"
DEV=0
[[ "${1:-}" == "--dev" ]] && DEV=1

say() { printf '\033[1;32m▸\033[0m %s\n' "$*"; }
die() { printf '\033[1;31m✗\033[0m %s\n' "$*" >&2; exit 1; }

command -v ffmpeg >/dev/null || die "FFmpeg is required (sudo apt install ffmpeg)"
command -v ffprobe >/dev/null || die "ffprobe is required (comes with FFmpeg)"

# Redis: task queue + live progress
if ! redis-cli ping >/dev/null 2>&1; then
  command -v redis-server >/dev/null || die "Redis is required (sudo apt install redis-server)"
  say "Starting Redis…"
  redis-server --daemonize yes >/dev/null
  sleep 0.5
fi

# Python environment
if [[ ! -x "$BACKEND/.venv/bin/python" ]]; then
  say "Creating Python virtualenv…"
  python3 -m venv "$BACKEND/.venv"
  "$BACKEND/.venv/bin/pip" install -q --upgrade pip
  "$BACKEND/.venv/bin/pip" install -q -r "$BACKEND/requirements.txt"
fi

# Frontend build
if [[ $DEV -eq 0 && ! -f "$FRONTEND/dist/index.html" ]]; then
  say "Building the web app…"
  (cd "$FRONTEND" && { [[ -d node_modules ]] || npm install --no-audit --no-fund; } && npm run build)
fi

pids=()
cleanup() { say "Shutting down…"; for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; wait 2>/dev/null; }
trap cleanup EXIT INT TERM

cd "$BACKEND"
say "Starting processing worker ($WORKERS parallel jobs)…"
.venv/bin/celery -A app.worker worker --loglevel=info --concurrency="$WORKERS" &
pids+=($!)

say "Starting API on http://$HOST:$PORT"
.venv/bin/uvicorn app.main:app --host "$HOST" --port "$PORT" &
pids+=($!)

if [[ $DEV -eq 1 ]]; then
  (cd "$FRONTEND" && { [[ -d node_modules ]] || npm install --no-audit --no-fund; } && npm run dev) &
  pids+=($!)
  say "Dev UI on http://localhost:5173"
else
  say "Open http://localhost:$PORT"
fi
wait -n
