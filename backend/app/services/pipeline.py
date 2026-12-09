"""Job orchestration: runs inside the Celery worker.

Every number the UI shows (stage, percentage, ETA, clip counts, logs) is written
here from real work as it happens.
"""
from __future__ import annotations

import json
import re
import threading
import time
import traceback
from pathlib import Path

from .. import db, state
from ..config import CLIPS_DIR
from . import analysis, clipper, encoder, ffmpeg, highlights, importer, library
from .ffmpeg import Cancelled

STAGES_GENERATE = [
    ("probe", "Preparing source", 1),
    ("keyframes", "Indexing keyframes", 3),
    ("decode", "Decoding video", 40),
    ("scenes", "Detecting scenes", 12),
    ("visual", "Analysing motion", 8),
    ("transcribe", "Transcribing dialogue", 35),
    ("highlights", "Finding highlights & cut points", 2),
    ("cutting", "Cutting clips", 30),
    ("finalize", "Finalizing", 1),
]
STAGES_REGEN = [("probe", "Preparing source", 2), ("cutting", "Re-cutting clips", 96), ("finalize", "Finalizing", 2)]
STAGES_IMPORT = [("fetch", "Reading link", 3), ("download", "Downloading video", 85),
                 ("merge", "Merging audio & video", 7), ("register", "Reading video info", 5)]


def fmt_ts(t: float) -> str:
    t = max(0.0, t)
    h, rem = divmod(int(t), 3600)
    m, s = divmod(rem, 60)
    return f"{h:d}:{m:02d}:{s:02d}" if h else f"{m:d}:{s:02d}"


class Runner:
    def __init__(self, job_id: str, stages: list[tuple[str, str, float]]):
        self.job_id = job_id
        self.stages = [{"key": k, "label": lbl, "weight": w, "status": "pending"} for k, lbl, w in stages]
        self.current: int = -1
        self.stage_p = 0.0
        self.t0 = time.time()
        self.last_push = 0.0
        self.eta: float | None = None
        self.extra: dict = {}

    # ---------------------------------------------------------------- logs
    def log(self, msg: str, level: str = "info") -> None:
        state.log(self.job_id, msg, level)

    def cancelled(self) -> bool:
        return state.is_cancelled(self.job_id)

    def check(self) -> None:
        if self.cancelled():
            raise Cancelled()

    # ---------------------------------------------------------------- stages
    def skip(self, key: str) -> None:
        for s in self.stages:
            if s["key"] == key and s["status"] == "pending":
                s["status"] = "skipped"

    def stage(self, key: str) -> None:
        idx = next(i for i, s in enumerate(self.stages) if s["key"] == key)
        for i, s in enumerate(self.stages):
            if i < idx and s["status"] in ("pending", "active"):
                s["status"] = "done" if s["status"] == "active" else "skipped"
        self.stages[idx]["status"] = "active"
        self.current = idx
        self.stage_p = 0.0
        db.update("jobs", self.job_id, {"stage": key})
        self.push(force=True)

    def progress(self, p: float) -> None:
        self.stage_p = max(0.0, min(1.0, p))
        self.push()

    def overall(self) -> float:
        total = sum(s["weight"] for s in self.stages if s["status"] != "skipped") or 1
        done = sum(s["weight"] for s in self.stages if s["status"] == "done")
        if 0 <= self.current < len(self.stages) and self.stages[self.current]["status"] == "active":
            done += self.stages[self.current]["weight"] * self.stage_p
        return min(1.0, done / total)

    def push(self, force: bool = False, **fields) -> None:
        self.extra.update(fields)
        now = time.time()
        if not force and now - self.last_push < 0.4:
            return
        self.last_push = now
        p = self.overall()
        elapsed = now - self.t0
        if p > 0.02 and elapsed > 3:
            raw = elapsed * (1 - p) / p
            self.eta = raw if self.eta is None else 0.7 * self.eta + 0.3 * raw
        cur = self.stages[self.current] if self.current >= 0 else None
        state.set_state(
            self.job_id, progress=round(p, 4), stage=cur["key"] if cur else None,
            stage_label=cur["label"] if cur else "Queued", stage_progress=round(self.stage_p, 4),
            stages=[{k: s[k] for k in ("key", "label", "status")} for s in self.stages],
            eta_seconds=round(self.eta) if self.eta is not None else None,
            elapsed=round(elapsed, 1), heartbeat=now, **self.extra,
        )

    def finish(self, status: str) -> None:
        for s in self.stages:
            if s["status"] == "active":
                s["status"] = "done" if status == "completed" else status
            elif s["status"] == "pending" and status == "completed":
                s["status"] = "skipped"
        if status == "completed":
            self.current = len(self.stages) - 1
            self.stage_p = 1.0
        self.eta = 0 if status == "completed" else None
        self.push(force=True, status=status)


# ===================================================================== entry
def run(job_id: str) -> None:
    job = db.one("SELECT * FROM jobs WHERE id = ?", job_id)
    if not job or job["status"] not in ("queued",):
        return
    kind = job["kind"]
    stages = {"generate": STAGES_GENERATE, "regenerate": STAGES_REGEN, "import": STAGES_IMPORT}[kind]
    rn = Runner(job_id, stages)
    if rn.cancelled():
        db.update("jobs", job_id, {"status": "cancelled", "finished_at": db.now()})
        db.release_regen_clips(job_id)
        rn.finish("cancelled")
        return
    db.update("jobs", job_id, {"status": "running", "started_at": db.now()})
    rn.push(force=True, status="running")
    alive = threading.Event()

    def heartbeat() -> None:
        # Keeps the job visibly alive during long steps with no progress callbacks
        # (model downloads, keyframe indexing of huge files).
        while not alive.wait(15):
            state.set_state(job_id, heartbeat=time.time())

    threading.Thread(target=heartbeat, daemon=True).start()
    try:
        if kind == "generate":
            _generate(job, rn)
        elif kind == "regenerate":
            _regenerate(job, rn)
        else:
            _import(job, rn)
        db.update("jobs", job_id, {"status": "completed", "progress": 1.0, "finished_at": db.now(), "stage": "done"})
        rn.finish("completed")
        rn.log(f"Done in {fmt_ts(time.time() - rn.t0)}", "success")
    except Cancelled:
        db.update("jobs", job_id, {"status": "cancelled", "finished_at": db.now(), "progress": rn.overall()})
        rn.log("Processing cancelled", "warn")
        rn.finish("cancelled")
    except Exception as e:  # noqa: BLE001
        msg = _friendly(e)
        db.update("jobs", job_id, {"status": "failed", "error": msg, "finished_at": db.now(), "progress": rn.overall()})
        rn.log(f"Failed: {msg}", "error")
        if not isinstance(e, (ffmpeg.FFmpegError, importer.ImportErrorUser, library.LibraryError,
                              highlights.InfeasibleError)):
            rn.log(traceback.format_exc().strip().splitlines()[-1], "error")
        rn.push(force=True, status="failed", error=msg)
    finally:
        alive.set()
        db.release_regen_clips(job_id)
        db.update("jobs", job_id, {"clip_count": db.one(
            "SELECT COUNT(*) AS n FROM clips WHERE job_id = ?", job_id)["n"]})


def _friendly(e: Exception) -> str:
    s = str(e).strip() or e.__class__.__name__
    return s.splitlines()[-1][:500] if isinstance(e, ffmpeg.FFmpegError) and "\n" in s else s[:500]


def _safe(name: str) -> str:
    return re.sub(r"[^\w\- ]+", "", name).strip().replace(" ", "_")[:60] or "clip"


# ===================================================================== generate
def _generate(job: dict, rn: Runner) -> None:
    opts = json.loads(job["options"] or "{}")
    video = db.one("SELECT * FROM videos WHERE id = ?", job["video_id"])
    if not video:
        raise library.LibraryError("Source video no longer exists")
    src = video["path"]
    if not Path(src).exists():
        raise library.LibraryError("Source video file is missing from storage")

    rn.stage("probe")
    info = ffmpeg.probe(src)
    rn.log(f"Source: {video['title']} · {info['width']}×{info['height']} · {info['fps']} fps · "
           f"{info['vcodec'].upper()} {info['bit_depth']}-bit · {fmt_ts(info['duration'])}")
    precision = opts.get("precision", "lossless")
    container = opts.get("container", "original")
    want_tx = bool(opts.get("transcription"))
    if not want_tx or not analysis.whisper_available():
        rn.skip("transcribe")
    cached = analysis.load_cached(video["id"])
    if cached is not None:
        for k in ("keyframes", "decode", "scenes", "visual"):
            rn.skip(k)
        if not (want_tx and not cached.transcribed and analysis.whisper_available()):
            rn.skip("transcribe")
    mn, mx, target = float(job["min_len"]), float(job["max_len"]), float(job["target_len"])
    mode_label = "AI Smart Clips" if job["mode"] == "smart" else "Sequential Split"
    rn.log(f"Mode: {mode_label} · clip length {fmt_ts(mn)}–{fmt_ts(mx)} (target {fmt_ts(target)}) · "
           f"{'lossless stream copy' if precision == 'lossless' else 'frame-accurate re-encode'}")
    rn.progress(1)

    ctx = analysis.Ctx(log=rn.log, stage=rn.stage, progress=rn.progress, cancelled=rn.cancelled)
    a = analysis.analyze(video["id"], src, info, ctx, want_tx, opts.get("whisper_model", "base"))
    rn.check()

    rn.stage("highlights")
    rn.log("Scoring engagement across the timeline and choosing clean cut points…")
    segs, used = highlights.plan(a, job["category"] or "movies", job["mode"], mn, mx, target, precision,
                                 opts.get("clip_count"), rn.log)
    rn.log(f"Planned {len(segs)} clip{'s' if len(segs) != 1 else ''}:")
    for i, s in enumerate(segs, 1):
        rn.log(f"  #{i:02d}  {fmt_ts(s.start)} → {fmt_ts(s.end)}  ({fmt_ts(s.duration)})  "
               f"score {s.score:.0f}  [{', '.join(s.tags or [])}]")
    rn.push(force=True, clips_total=len(segs), clips_done=0, precision_used=used)

    out_dir = CLIPS_DIR / video["id"] / job["id"]
    out_dir.mkdir(parents=True, exist_ok=True)
    ext = clipper.output_ext(video["ext"], container, used)
    if used == "accurate":
        rn.log(f"Encoder: {encoder.choose(info, opts.get('encoder', 'auto'), int(opts.get('quality_crf', 16)))[0]}")

    rn.stage("cutting")
    total_len = sum(s.duration for s in segs) or 1
    done_len = 0.0
    for i, s in enumerate(segs, 1):
        rn.check()
        clipper.ensure_disk(out_dir, clipper.estimate_bytes(info, s.duration, used))
        fname = f"clip_{i:02d}_{fmt_ts(s.start).replace(':', '-')}_{fmt_ts(s.end).replace(':', '-')}.{ext}"
        dest = out_dir / fname
        base = done_len

        def prog(p: float, base=base, d=s.duration) -> None:
            rn.progress((base + p * d) / total_len)

        res = clipper.cut(src, info, s.start, s.end, dest, used, opts.get("encoder", "auto"),
                          int(opts.get("quality_crf", 16)), prog, rn.cancelled)
        done_len += s.duration
        clip = _record_clip(job, video, i, f"{video['title']} — Clip {i:02d}", s, dest, ext, used)
        rn.log(f"Clip {i:02d} ready · {clip['width']}×{clip['height']} · {fmt_ts(clip['duration'])} · "
               f"{clip['size'] / 1e6:.1f} MB · {res['encoder']}", "success")
        if (clip["width"], clip["height"]) != (info["width"], info["height"]):
            rn.log(f"Clip {i:02d} resolution differs from source — please report this file", "warn")
        rn.push(force=True, clips_done=i)

    rn.stage("finalize")
    db.update("jobs", job["id"], {"clip_count": len(segs)})


def _record_clip(job: dict, video: dict, idx: int, name: str, s: highlights.Segment, dest: Path,
                 ext: str, precision: str, clip_id: str | None = None) -> dict:
    out = ffmpeg.probe(dest)
    thumb = dest.with_suffix(".jpg")
    has_thumb = ffmpeg.thumbnail(dest, max(0.0, min(s.peak - s.start, out["duration"] - 0.1)), thumb)
    data = {
        "start": s.start, "end": s.end, "duration": out["duration"] or s.duration,
        "path": str(dest), "size": dest.stat().st_size,
        "width": out["width"], "height": out["height"], "fps": out["fps"], "vcodec": out["vcodec"],
        "container": ext, "thumb": str(thumb) if has_thumb else None,
        "score": s.score, "tags": json.dumps(s.tags or []), "reason": s.reason,
        "precision": precision, "status": "ready",
    }
    if clip_id:
        db.update("clips", clip_id, data)
        return {**db.one("SELECT * FROM clips WHERE id = ?", clip_id)}
    data.update({"id": db.new_id(), "job_id": job["id"], "video_id": video["id"], "idx": idx,
                 "name": name, "created_at": db.now()})
    db.insert("clips", data)
    return data


# ===================================================================== regenerate
def _regenerate(job: dict, rn: Runner) -> None:
    opts = json.loads(job["options"] or "{}")
    video = db.one("SELECT * FROM videos WHERE id = ?", job["video_id"])
    if not video:
        raise library.LibraryError("Source video no longer exists")
    src = video["path"]
    rn.stage("probe")
    info = ffmpeg.probe(src)
    precision = opts.get("precision", "lossless")
    container = opts.get("container", "original")
    overrides = opts.get("overrides", {})
    clips = [db.one("SELECT * FROM clips WHERE id = ?", cid) for cid in opts.get("clip_ids", [])]
    clips = [c for c in clips if c]
    if not clips:
        raise library.LibraryError("No clips to regenerate")

    cached = analysis.load_cached(video["id"])
    kfs = cached.keyframes if cached else None
    if precision == "lossless" and kfs is None:
        rn.log("Indexing keyframes…")
        kfs = ffmpeg.keyframes(src, info.get("start_time", 0.0))
    tl = highlights.Timeline(cached, job["category"] or video["category"] or "movies") if cached else None
    rn.push(force=True, clips_total=len(clips), clips_done=0, precision_used=precision)
    rn.log(f"Regenerating {len(clips)} clip(s) with "
           f"{'lossless stream copy' if precision == 'lossless' else 'frame-accurate re-encode'}")

    rn.stage("cutting")
    import bisect

    for n, c in enumerate(clips, 1):
        rn.check()
        ov = overrides.get(c["id"], {})
        start = max(0.0, float(ov.get("start", c["start"])))
        end = min(info["duration"], float(ov.get("end", c["end"])))
        if end - start < 1:
            raise library.LibraryError(f"Clip '{c['name']}' would be shorter than 1 second")
        if precision == "lossless" and kfs:
            i = max(0, bisect.bisect_right(kfs, start + 1e-3) - 1)
            j = bisect.bisect_left(kfs, end - 1e-3)
            ns, ne = kfs[i], (kfs[j] if j < len(kfs) else info["duration"])
            if abs(ns - start) > 0.05 or abs(ne - end) > 0.05:
                rn.log(f"{c['name']}: snapped to keyframes {fmt_ts(start)}→{fmt_ts(ns)}, "
                       f"{fmt_ts(end)}→{fmt_ts(ne)} for a lossless cut")
            start, end = ns, ne
        clipper.ensure_disk(Path(c["path"]).parent, clipper.estimate_bytes(info, end - start, precision))
        ext = clipper.output_ext(video["ext"], container, precision)
        old = Path(c["path"])
        dest = old.with_name(f"clip_{c['idx']:02d}_{fmt_ts(start).replace(':', '-')}_"
                             f"{fmt_ts(end).replace(':', '-')}_r{int(time.time()) % 100000}.{ext}")
        db.update("clips", c["id"], {"status": "regenerating"})

        def prog(p: float, n=n) -> None:
            rn.progress(((n - 1) + p) / len(clips))

        try:
            res = clipper.cut(src, info, start, end, dest, precision, opts.get("encoder", "auto"),
                              int(opts.get("quality_crf", 16)), prog, rn.cancelled)
        except BaseException:
            db.update("clips", c["id"], {"status": "ready"})
            raise
        seg = tl.describe(start, end, tl.window_means(end - start)) if tl else highlights.Segment(
            start=start, end=end, score=c["score"] or 0, tags=json.loads(c["tags"] or "[]"),
            reason=c["reason"] or "", peak=start + (end - start) / 2)
        if old.exists() and old != dest:
            old.unlink()
        Path(c["thumb"]).unlink(missing_ok=True) if c.get("thumb") else None
        out = _record_clip(job, video, c["idx"], c["name"], seg, dest, ext, precision, clip_id=c["id"])
        rn.log(f"{c['name']} regenerated · {fmt_ts(out['duration'])} · {out['size'] / 1e6:.1f} MB · "
               f"{res['encoder']}", "success")
        rn.push(force=True, clips_done=n)
    rn.stage("finalize")


# ===================================================================== import
def _import(job: dict, rn: Runner) -> None:
    opts = json.loads(job["options"] or "{}")
    path, filename, title = importer.download(opts["url"], job["id"], rn.log, rn.progress, rn.stage,
                                              rn.cancelled, opts.get("quality") or "best")
    rn.stage("register")
    v = library.register(path, filename, job["category"], source="url", source_url=opts["url"],
                         title=opts.get("title") or title)
    db.update("jobs", job["id"], {"video_id": v["id"]})
    rn.log(f"Imported '{v['title']}' · {v['width']}×{v['height']} · {fmt_ts(v['duration'])}", "success")
    rn.push(force=True, video_id=v["id"])
