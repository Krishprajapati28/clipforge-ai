"""Hardware encoder detection and high-quality encode settings.

Encoders are only used for *frame-accurate* cuts. The default lossless mode
stream-copies and never re-encodes. Detection test-encodes a frame on each
backend, because having an encoder compiled into ffmpeg doesn't mean the GPU
supports it (e.g. GeForce MX-series cards report NVENC but cannot open a session).
"""
from __future__ import annotations

import functools
import os
import subprocess

from ..config import FFMPEG, VAAPI_DEVICE


def _try(args: list[str]) -> bool:
    cmd = [FFMPEG, "-hide_banner", "-loglevel", "error", "-nostdin", *args, "-f", "null", "-"]
    try:
        return subprocess.run(cmd, capture_output=True, timeout=20).returncode == 0
    except (subprocess.TimeoutExpired, FileNotFoundError):
        return False


@functools.lru_cache(maxsize=1)
def detect() -> dict[str, dict[str, bool]]:
    src = ["-f", "lavfi", "-i", "testsrc2=s=640x360:d=0.2"]
    result: dict[str, dict[str, bool]] = {
        "nvenc": {
            "h264": _try([*src, "-frames:v", "2", "-c:v", "h264_nvenc"]),
            "hevc": _try([*src, "-frames:v", "2", "-c:v", "hevc_nvenc"]),
        },
        "vaapi": {"h264": False, "hevc": False, "hevc10": False},
        "cpu": {"h264": True, "hevc": _try([*src, "-frames:v", "2", "-c:v", "libx265"])},
    }
    if os.path.exists(VAAPI_DEVICE):
        dev = ["-vaapi_device", VAAPI_DEVICE]
        result["vaapi"] = {
            "h264": _try([*dev, *src, "-vf", "format=nv12,hwupload", "-frames:v", "2",
                          "-c:v", "h264_vaapi", "-rc_mode", "CQP", "-qp", "18"]),
            "hevc": _try([*dev, *src, "-vf", "format=nv12,hwupload", "-frames:v", "2",
                          "-c:v", "hevc_vaapi", "-rc_mode", "CQP", "-qp", "18"]),
            "hevc10": _try([*dev, *src, "-vf", "format=p010,hwupload", "-frames:v", "2",
                            "-c:v", "hevc_vaapi", "-rc_mode", "CQP", "-qp", "18", "-profile:v", "main10"]),
        }
    return result


def summary() -> dict:
    d = detect()
    gpu = [name for name in ("nvenc", "vaapi") if any(d[name].values())]
    return {"backends": d, "gpu_available": bool(gpu), "gpu_backends": gpu}


def choose(info: dict, preference: str = "auto", crf: int = 16) -> tuple[str, list[str], list[str]]:
    """Pick an encoder for a frame-accurate re-encode.

    Returns (label, args placed before -i, video encoding args). Resolution, frame
    rate and aspect ratio are never changed: there is no scale or fps filter, and
    timestamps pass through untouched.
    """
    d = detect()
    ten_bit = info.get("bit_depth", 8) > 8
    # HEVC sources and all 10-bit+ sources stay HEVC (H.264 hardware encoders are 8-bit only).
    family = "hevc" if (info.get("vcodec") in ("hevc", "h265") or ten_bit) else "h264"
    qp = str(crf + 2)

    order = ["nvenc", "vaapi", "cpu"] if preference == "auto" else [preference, "cpu"]
    for backend in order:
        if backend == "nvenc" and d["nvenc"].get(family):
            args = ["-c:v", f"{family}_nvenc", "-preset", "p7", "-tune", "hq", "-rc", "vbr",
                    "-cq", str(crf + 1), "-b:v", "0", "-spatial-aq", "1", "-temporal-aq", "1"]
            if family == "hevc" and ten_bit:
                args += ["-profile:v", "main10", "-pix_fmt", "p010le"]
            elif family == "h264":
                args += ["-profile:v", "high"]
            return f"{family.upper()} · NVIDIA NVENC (GPU)", [], args
        if backend == "vaapi":
            key = "hevc10" if (family == "hevc" and ten_bit) else family
            if d["vaapi"].get(key):
                fmt = "p010" if ten_bit else "nv12"
                args = ["-vf", f"format={fmt},hwupload", "-c:v", f"{family}_vaapi", "-rc_mode", "CQP", "-qp", qp]
                if ten_bit:
                    args += ["-profile:v", "main10"]
                return f"{family.upper()} · VAAPI (GPU)", ["-vaapi_device", VAAPI_DEVICE], args
        if backend == "cpu":
            if family == "hevc" and d["cpu"].get("hevc"):
                args = ["-c:v", "libx265", "-preset", "medium", "-crf", str(crf + 2),
                        "-x265-params", "log-level=error"]
                if ten_bit:
                    args += ["-pix_fmt", "yuv420p10le"]
                return "HEVC · libx265 (CPU)", [], args
            args = ["-c:v", "libx264", "-preset", "slow", "-crf", str(crf)]
            if ten_bit:
                args += ["-pix_fmt", "yuv420p10le"]
            return "H.264 · libx264 (CPU)", [], args
    return "H.264 · libx264 (CPU)", [], ["-c:v", "libx264", "-preset", "slow", "-crf", str(crf)]
