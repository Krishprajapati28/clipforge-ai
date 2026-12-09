# ClipForge AI — single container: web UI + API + processing worker + Redis + FFmpeg.
# Build:  docker build -t clipforge .
# Run:    docker run -p 8000:8000 -v clipforge-data:/data clipforge

# ---- 1. build the React frontend ------------------------------------------
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- 2. runtime ----------------------------------------------------------------
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    CLIPFORGE_STORAGE=/data \
    CLIPFORGE_HOST=0.0.0.0 \
    CLIPFORGE_PORT=8000
# ffmpeg (cutting/probing), redis (queue + live progress)
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg redis-server ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY backend/requirements.txt backend/requirements.txt
RUN pip install -r backend/requirements.txt
COPY backend/ backend/
COPY --from=web /web/dist frontend/dist
# Node runtime for yt-dlp YouTube JS challenges
COPY --from=web /usr/local/bin/node /usr/local/bin/node
COPY docker/run.sh docker/run.sh
RUN chmod +x docker/run.sh && mkdir -p /data
VOLUME /data
EXPOSE 8000
CMD ["/app/docker/run.sh"]
