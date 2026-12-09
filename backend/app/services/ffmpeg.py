"""Thin, well-behaved wrappers around ffprobe / ffmpeg.

`run_ffmpeg` streams real progress from ffmpeg's `-progress` output and kills the
process promptly when the job is cancelled.
"""
from __future__ import annotations

import json
import subprocess
import threading
import time
from collections import deque
from fractions import Fraction
from pathlib import Path
from typing import Callable, Sequence

from ..config import FFMPEG, FFPROBE


class FFmpegError(RuntimeError):
    pass


class Cancelled(Exception):
    pass


# ------------------------------------------------------------------ probing
def probe(path: str | Path) -> dict:
    """Return normalized media info, raising FFmpegError for non-video files."""
    cmd = [FFPROBE, "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)]
    p = subprocess.run(cmd, capture_output=True, text=True)
    if p.returncode != 0:
        raise FFmpegError(p.stderr.strip().splitlines()[-1] if p.stderr.strip() else "ffprobe failed")
    data = json.loads(p.stdout or "{}")
    streams = data.get("streams", [])
    fmt = data.get("format", {})
    video = next(
        (s for s in streams if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")),
        None,
    )
    if video is None:
        raise FFmpegError("No video stream found in file")
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)

    duration = _f(fmt.get("duration")) or _f(video.get("duration")) or 0.0
    fps = _rate(video.get("avg_frame_rate")) or _rate(video.get("r_frame_rate")) or 0.0
    width, height = int(video.get("width") or 0), int(video.get("height") or 0)
    # Respect rotation metadata when reporting display resolution.
    rotation = 0
    for sd in video.get("side_data_list", []) or []:
        if "rotation" in sd:
            rotation = int(sd["rotation"])
    if abs(rotation) in (90, 270):
        width, height = height, width

    return {
        "duration": duration,
        "start_time": _f(fmt.get("start_time")) or 0.0,
        "size": int(fmt.get("size") or 0),
        "bitrate": int(fmt.get("bit_rate") or 0),
        "format_name": fmt.get("format_name", ""),
        "format_long": fmt.get("format_long_name", ""),
        "width": width,
        "height": height,
        "fps": round(fps, 3),
        "vcodec": video.get("codec_name", ""),
        "pix_fmt": video.get("pix_fmt", ""),
        "bit_depth": _bit_depth(video.get("pix_fmt", "")),
        "acodec": audio.get("codec_name") if audio else None,
        "achannels": int(audio.get("channels") or 2) if audio else 0,
        "has_audio": audio is not None,
        "audio_streams": sum(1 for s in streams if s.get("codec_type") == "audio"),
        "subtitle_streams": sum(1 for s in streams if s.get("codec_type") == "subtitle"),
        "title": (fmt.get("tags") or {}).get("title"),
    }


def keyframes(path: str | Path, start_time: float = 0.0) -> list[float]:
    """Keyframe timestamps (seconds from file start) read from packet flags.

    Reading packets is a demux-only pass (no decoding), so this is fast even for
    multi-hour 4K files.
    """
    cmd = [
        FFPROBE, "-v", "error", "-select_streams", "v:0",
        "-show_entries", "packet=pts_time,dts_time,flags", "-of", "csv=p=0", str(path),
    ]
    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    out: list[float] = []
    assert p.stdout is not None
    for line in p.stdout:
        parts = line.strip().split(",")
        if len(parts) < 3 or "K" not in parts[2]:
            continue
        t = _f(parts[0]) if parts[0] not in ("", "N/A") else _f(parts[1])
        if t is not None:
            out.append(max(0.0, t - start_time))
    p.wait()
    return sorted(set(round(t, 6) for t in out))


def _f(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _rate(v: str | None) -> float:
    try:
        fr = Fraction(v)  # "24000/1001"
        return float(fr) if fr.denominator else 0.0
    except (TypeError, ValueError, ZeroDivisionError):
        return 0.0


def _bit_depth(pix_fmt: str) -> int:
    for depth in (16, 14, 12, 10):
        if str(depth) in pix_fmt:
            return depth
    return 8


# ------------------------------------------------------------------ running
ProgressFn = Callable[[float], None]
CancelFn = Callable[[], bool]


def run_ffmpeg(
    args: Sequence[str],
    duration: float | None = None,
    on_progress: ProgressFn | None = None,
    is_cancelled: CancelFn | None = None,
    stdout_sink: Callable[[bytes], None] | None = None,
) -> None:
    """Run ffmpeg with real progress reporting and cooperative cancellation.

    If `stdout_sink` is given, ffmpeg's stdout carries media data (e.g. raw PCM)
    and progress is parsed from stderr stats instead.
    """
    cmd = [FFMPEG, "-hide_banner", "-nostdin", "-y"]
    if stdout_sink is None:
        cmd += ["-progress", "pipe:1", "-nostats"]
    cmd += list(args)

    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    tail: deque[str] = deque(maxlen=25)

    def read_stderr() -> None:
        assert proc.stderr is not None
        buf = b""
        while True:
            chunk = proc.stderr.read1(4096) if hasattr(proc.stderr, "read1") else proc.stderr.read(4096)
            if not chunk:
                break
            buf += chunk
            *lines, buf = buf.replace(b"\r", b"\n").split(b"\n")
            for ln in lines:
                s = ln.decode("utf-8", "replace").strip()
                if s:
                    tail.append(s)
                    if stdout_sink is not None and on_progress and duration and "time=" in s:
                        t = _parse_clock(s.split("time=")[1].split()[0])
                        if t is not None:
                            on_progress(min(1.0, t / duration))

    def read_stdout() -> None:
        assert proc.stdout is not None
        if stdout_sink is not None:
            while True:
                chunk = proc.stdout.read(65536)
                if not chunk:
                    break
                stdout_sink(chunk)
            return
        for raw in proc.stdout:
            line = raw.decode("utf-8", "replace").strip()
            if line.startswith("out_time_us=") and on_progress and duration:
                try:
                    us = int(line.split("=", 1)[1])
                    on_progress(max(0.0, min(1.0, us / 1e6 / duration)))
                except ValueError:
                    pass

    threads = [threading.Thread(target=read_stderr, daemon=True), threading.Thread(target=read_stdout, daemon=True)]
    for t in threads:
        t.start()

    try:
        while proc.poll() is None:
            if is_cancelled and is_cancelled():
                proc.kill()
                proc.wait()
                raise Cancelled()
            time.sleep(0.25)
    finally:
        for t in threads:
            t.join(timeout=5)

    if proc.returncode != 0:
        msg = "\n".join(list(tail)[-6:]) or f"ffmpeg exited with code {proc.returncode}"
        raise FFmpegError(msg)


def _parse_clock(s: str) -> float | None:
    try:
        h, m, sec = s.split(":")
        return int(h) * 3600 + int(m) * 60 + float(sec)
    except ValueError:
        return None


def thumbnail(src: str | Path, at: float, dest: str | Path, width: int = 640) -> bool:
    """Grab one frame as a JPEG preview image (thumbnails only — never used for clips)."""
    cmd = [
        FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin", "-y",
        "-ss", f"{max(0.0, at):.3f}", "-i", str(src),
        "-frames:v", "1", "-vf", f"scale='min({width},iw)':-2", "-q:v", "3", str(dest),
    ]
    p = subprocess.run(cmd, capture_output=True)
    if p.returncode != 0 or not Path(dest).exists():
        # Some files can't seek precisely near the end; fall back to the first frame.
        cmd[cmd.index("-ss") + 1] = "0"
        p = subprocess.run(cmd, capture_output=True)
    return p.returncode == 0 and Path(dest).exists()


def version() -> str:
    try:
        p = subprocess.run([FFMPEG, "-version"], capture_output=True, text=True)
        return p.stdout.splitlines()[0] if p.stdout else "unknown"
    except FileNotFoundError:
        return "not installed"
