#!/usr/bin/env bash
# Container entrypoint: Redis + Celery worker + API in one process group.
set -euo pipefail
cd /app/backend
redis-server --daemonize yes --save "" --appendonly no >/dev/null
until redis-cli ping >/dev/null 2>&1; do sleep 0.2; done
celery -A app.worker worker --loglevel=info --concurrency="${CLIPFORGE_WORKERS:-2}" &
exec uvicorn app.main:app --host "${CLIPFORGE_HOST:-0.0.0.0}" --port "${CLIPFORGE_PORT:-8000}"
