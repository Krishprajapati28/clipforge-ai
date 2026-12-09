"""Cuts clips out of the original source file while preserving quality.

lossless  – stream copy (`-c copy`): bit-identical video/audio, zero generational loss.
            Boundaries are planned on keyframes so the cut lands exactly where planned.
accurate  – frame-accurate cut with controlled high-quality re-encode (CRF/CQ ~16,
            GPU when available). Resolution, frame rate, aspect ratio, bit depth and
            timestamps are preserved; audio and subtitles are still stream-copied.
"""
from __future__ import annotations

import shutil
from pathlib import Path

from ..config import DISK_SAFETY_MARGIN
from . import encoder, ffmpeg

MP4_LIKE = {"mp4", "mov"}
SEEK_PAD = 0.15  # > 3/23 s, ffmpeg's DTS seek heuristic


def output_ext(src_ext: str, container: str, precision: str) -> str:
    if container in ("mp4", "mkv"):
        return container
    if precision == "accurate" and src_ext in ("webm", "avi"):
        # Re-encoded H.264/HEVC can't go into WebM, and AVI is a poor fit for modern codecs.
        return "mkv"
    return src_ext


def _maps(ext: str) -> list[str]:
    # 0:V = real video streams only (skips embedded cover art)
    if ext == "mkv":
        return ["-map", "0:V", "-map", "0:a?", "-map", "0:s?", "-map", "0:t?"]
    return ["-map", "0:V", "-map", "0:a?"]


LOSSLESS_AUDIO = {"flac", "alac", "truehd", "pcm_s16le", "pcm_s24le", "pcm_s32le", "pcm_f32le", "mlp"}


def _audio_args(info: dict, ext: str) -> list[str]:
    if not info.get("has_audio"):
        return []
    if ext == "mkv" and info.get("acodec") in LOSSLESS_AUDIO:
        return ["-c:a", "flac"]
    ch = max(1, int(info.get("achannels") or 2))
    kbps = min(1024, max(320, 112 * ch))
    return ["-c:a", "aac", "-b:a", f"{kbps}k"]


def estimate_bytes(info: dict, seconds: float, precision: str) -> int:
    if info.get("bitrate"):
        est = info["bitrate"] / 8 * seconds
    elif info.get("duration"):
        est = info["size"] * seconds / info["duration"]
    else:
        est = info.get("size", 0)
    return int(est * (1.4 if precision == "accurate" else 1.02))


def ensure_disk(dest_dir: Path, needed: int) -> None:
    free = shutil.disk_usage(dest_dir).free
    if free - needed < DISK_SAFETY_MARGIN:
        raise ffmpeg.FFmpegError(
            f"Not enough disk space: this clip needs about {needed / 1e9:.2f} GB but only "
            f"{max(0, free - DISK_SAFETY_MARGIN) / 1e9:.2f} GB is available. Free up space and retry."
        )


def cut(src: str, info: dict, start: float, end: float, dest: Path, precision: str,
        enc_pref: str, crf: int, on_progress, cancelled) -> dict:
    """Cut [start, end) into `dest`. Returns {'encoder': label} for logging."""
    dur = max(0.04, end - start)
    ext = dest.suffix.lstrip(".")
    tmp = dest.with_name(dest.stem + ".part" + dest.suffix)
    tmp.unlink(missing_ok=True)
    common_out = ["-map_metadata", "0", "-map_chapters", "-1", "-avoid_negative_ts", "make_zero",
                  "-max_muxing_queue_size", "4096"]
    if ext in MP4_LIKE:
        common_out += ["-movflags", "+faststart"]
    # mkv muxer needs an explicit format when the temp name ends with .part.mkv (it doesn't, but be safe)
    fmt = {"mp4": "mp4", "mov": "mov", "mkv": "matroska", "webm": "webm", "avi": "avi"}[ext]

    try:
        label = _run(src, info, start, dur, tmp, ext, fmt, common_out, precision, enc_pref, crf,
                     on_progress, cancelled)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
    tmp.replace(dest)
    return {"encoder": label}


def _run(src, info, start, dur, tmp, ext, fmt, common_out, precision, enc_pref, crf, on_progress, cancelled) -> str:
    if precision == "lossless":
        # `start` is a keyframe. Seek slightly past it: demuxers that seek by DTS (MKV, AVI…)
        # pull the target back by 3/23 s when B-frames exist, which would otherwise land on
        # the previous keyframe. Stream copy then begins exactly at `start`.
        eps = SEEK_PAD if start > 0 else 0.0
        seek = ["-ss", f"{start + eps:.6f}"] if start > 0 else []
        t = ["-t", f"{dur - eps - 0.002:.6f}"]
        try:
            ffmpeg.run_ffmpeg([*seek, "-i", src, *t, *_maps(ext), "-c", "copy", *common_out, "-f", fmt, str(tmp)],
                              dur, on_progress, cancelled)
        except ffmpeg.FFmpegError:
            # e.g. subtitle/attachment codec not accepted by the container: retry with A/V only.
            ffmpeg.run_ffmpeg([*seek, "-i", src, *t, "-map", "0:V", "-map", "0:a?", "-c", "copy", *common_out,
                               "-f", fmt, str(tmp)], dur, on_progress, cancelled)
        label = "Stream copy (no re-encode)"
    else:
        label, pre, vargs = encoder.choose(info, enc_pref, crf)
        # Audio must be re-encoded too: copied audio would start at the previous keyframe
        # and lead the picture. Lossless sources stay lossless (FLAC) where the container allows.
        audio = _audio_args(info, ext)
        subs = ["-c:s", "copy"] if ext == "mkv" else []

        def build(s: list[str], maps: list[str]) -> list[str]:
            return [*pre, "-ss", f"{start:.6f}", "-i", src, "-t", f"{dur:.6f}", *maps, *vargs,
                    "-fps_mode", "passthrough", *audio, *s, *common_out, "-f", fmt, str(tmp)]

        try:
            ffmpeg.run_ffmpeg(build(subs, _maps(ext)), dur, on_progress, cancelled)
        except ffmpeg.FFmpegError:
            if pre:  # GPU path failed on this content: fall back to the CPU encoder
                label, pre, vargs = encoder.choose(info, "cpu", crf)
            ffmpeg.run_ffmpeg(build([], ["-map", "0:V", "-map", "0:a?"]), dur, on_progress, cancelled)
        if info.get("has_audio"):
            label += " · " + ("audio FLAC (lossless)" if "flac" in audio else f"audio AAC {audio[-1]}")
    return label
