"""FastAPI application: REST API plus the built React frontend."""
from __future__ import annotations

from contextlib import asynccontextmanager

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from . import db
from .api import clips, jobs, system, uploads, videos
from .config import FRONTEND_DIST

@asynccontextmanager
async def lifespan(_app: FastAPI):
    db.init()
    yield


app = FastAPI(title="ClipForge AI", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


for r in (uploads.router, videos.router, jobs.router, clips.router, system.router):
    app.include_router(r)


@app.get("/api/health")
def health():
    return {"ok": True}


@app.exception_handler(HTTPException)
async def http_error(_req: Request, exc: HTTPException):
    detail = exc.detail
    body = detail if isinstance(detail, dict) else {"message": str(detail)}
    return JSONResponse(body, status_code=exc.status_code)


# ---- serve the built frontend (single-page app) ----------------------------
if (FRONTEND_DIST / "assets").exists():
    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")


@app.get("/{path:path}", include_in_schema=False)
def spa(path: str):
    if path.startswith("api/"):
        raise HTTPException(404, "Not found")
    f = FRONTEND_DIST / path
    if path and f.is_file() and FRONTEND_DIST in f.resolve().parents:
        return FileResponse(f)
    index = FRONTEND_DIST / "index.html"
    if index.exists():
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
    return JSONResponse({"message": "Frontend not built. Run: cd frontend && npm run build"}, status_code=404)
