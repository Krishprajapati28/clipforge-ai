"""Video analysis: builds a per-second feature timeline of the whole source video.

Pipeline (all real computation, cached per video in storage/analysis/<video_id>/):
  1. Keyframe index        – ffprobe packet flags (where lossless cuts are possible)
  2. Analysis proxy + audio – ffmpeg decodes the source once into a tiny 8 fps proxy
                              and a 16 kHz mono PCM stream, in parallel
  3. Scene detection       – PySceneDetect ContentDetector on the proxy
  4. Visual features       – OpenCV frame differencing (motion), brightness
  5. Audio features        – loudness, speech-band energy, syllabic modulation, pauses
  6. Transcription (opt.)  – faster-whisper segments for dialogue-aware cutting

The proxy exists only for analysis; clips are always cut from the original file.
"""
from __future__ import annotations

import json
import math
import os
import shutil
import threading
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

from ..config import ANALYSIS_DIR, AUDIO_RATE, PROXY_FPS, PROXY_WIDTH
from . import ffmpeg
from .ffmpeg import Cancelled

ANALYSIS_VERSION = 2


@dataclass
class Analysis:
    duration: float
    keyframes: list[float]
    scene_cuts: list[float]
    motion: np.ndarray          # per second, mean abs luma difference between proxy frames
    brightness: np.ndarray      # per second, mean luma 0-255
    loudness: np.ndarray        # per second, RMS in dBFS
    quiet_dip: np.ndarray       # per second, quietest 100 ms window in dBFS (pause detector)
    speech_band: np.ndarray     # per second, share of energy in 300–3400 Hz
    modulation: np.ndarray      # per second, syllabic loudness variation
    has_audio: bool
    transcript: list[dict] = field(default_factory=list)  # [{start, end, text}]
    transcribed: bool = False

    @property
    def n(self) -> int:
        return len(self.motion)


class Ctx:
    """Callbacks the pipeline hands to the analyzer."""

    def __init__(self, log: Callable[[str], None], stage: Callable[[str], None],
                 progress: Callable[[float], None], cancelled: Callable[[], bool]):
        self.log, self.stage, self.progress, self.cancelled = log, stage, progress, cancelled

    def check(self) -> None:
        if self.cancelled():
            raise Cancelled()


# ---------------------------------------------------------------- cache
def _cache_dir(video_id: str) -> Path:
    return ANALYSIS_DIR / video_id


def load_cached(video_id: str) -> Analysis | None:
    d = _cache_dir(video_id)
    meta_p, npz_p = d / "meta.json", d / "features.npz"
    if not (meta_p.exists() and npz_p.exists()):
        return None
    meta = json.loads(meta_p.read_text())
    if meta.get("version") != ANALYSIS_VERSION:
        return None
    arr = np.load(npz_p)
    return Analysis(
        duration=meta["duration"], keyframes=meta["keyframes"], scene_cuts=meta["scene_cuts"],
        motion=arr["motion"], brightness=arr["brightness"], loudness=arr["loudness"],
        quiet_dip=arr["quiet_dip"], speech_band=arr["speech_band"], modulation=arr["modulation"],
        has_audio=meta["has_audio"], transcript=meta.get("transcript", []),
        transcribed=meta.get("transcribed", False),
    )


def save_cache(video_id: str, a: Analysis) -> None:
    d = _cache_dir(video_id)
    d.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(
        d / "features.npz", motion=a.motion, brightness=a.brightness, loudness=a.loudness,
        quiet_dip=a.quiet_dip, speech_band=a.speech_band, modulation=a.modulation,
    )
    (d / "meta.json").write_text(json.dumps({
        "version": ANALYSIS_VERSION, "duration": a.duration, "keyframes": a.keyframes,
        "scene_cuts": a.scene_cuts, "has_audio": a.has_audio, "transcript": a.transcript,
        "transcribed": a.transcribed,
    }))


def drop_cache(video_id: str) -> None:
    shutil.rmtree(_cache_dir(video_id), ignore_errors=True)


def whisper_available() -> bool:
    try:
        import faster_whisper  # noqa: F401
        return True
    except ImportError:
        return False


# ---------------------------------------------------------------- main entry
def analyze(video_id: str, src: str, info: dict, ctx: Ctx, transcribe: bool, whisper_model: str) -> Analysis:
    cached = load_cached(video_id)
    if cached is not None:
        ctx.log("Reusing cached analysis for this video (scenes, motion, audio)")
        if transcribe and not cached.transcribed and whisper_available():
            ctx.stage("transcribe")
            cached.transcript = _transcribe(src, info["duration"], ctx, whisper_model)
            cached.transcribed = True
            save_cache(video_id, cached)
        return cached

    duration = float(info["duration"])
    if duration <= 0:
        raise ffmpeg.FFmpegError("Could not determine the video duration")
    n = max(1, math.ceil(duration))
    work = _cache_dir(video_id)
    work.mkdir(parents=True, exist_ok=True)

    # 1. keyframes ----------------------------------------------------------
    ctx.stage("keyframes")
    ctx.log("Indexing keyframes for lossless cut points…")
    kfs = ffmpeg.keyframes(src, info.get("start_time", 0.0))
    ctx.check()
    gaps = np.diff(kfs) if len(kfs) > 1 else np.array([duration])
    ctx.log(f"Found {len(kfs)} keyframes (median GOP {float(np.median(gaps)):.2f}s, max {float(gaps.max()):.2f}s)")
    ctx.progress(1.0)

    # 2. decode once: proxy + audio in parallel ----------------------------
    ctx.stage("decode")
    ctx.log(f"Decoding full video into an analysis proxy ({PROXY_FPS} fps, {PROXY_WIDTH}px) and audio track…")
    proxy = work / f"proxy_{uuid.uuid4().hex[:8]}.mp4"  # unique: two jobs may analyse one video
    audio = _AudioAccumulator(n)
    prog = {"v": 0.0, "a": 0.0 if info.get("has_audio") else 1.0}
    lock = threading.Lock()

    def report() -> None:
        with lock:
            ctx.progress((prog["v"] + prog["a"]) / 2)

    def vp(p: float) -> None:
        prog["v"] = p
        report()

    def ap(p: float) -> None:
        prog["a"] = p
        report()

    errors: list[BaseException] = []

    def run_proxy() -> None:
        try:
            _make_proxy(src, proxy, duration, vp, ctx.cancelled)
        except BaseException as e:  # noqa: BLE001
            errors.append(e)

    def run_audio() -> None:
        if not info.get("has_audio"):
            return
        try:
            ffmpeg.run_ffmpeg(
                ["-loglevel", "info", "-i", src, "-map", "0:a:0", "-vn", "-ac", "1", "-ar", str(AUDIO_RATE),
                 "-f", "s16le", "pipe:1"],
                duration=duration, on_progress=ap, is_cancelled=ctx.cancelled, stdout_sink=audio.feed,
            )
        except BaseException as e:  # noqa: BLE001
            errors.append(e)

    threads = [threading.Thread(target=run_proxy), threading.Thread(target=run_audio)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    if any(isinstance(e, Cancelled) for e in errors):
        raise Cancelled()
    if errors:
        raise errors[0]
    audio.finish()
    ctx.log("Decode complete")

    # 3. scene detection ---------------------------------------------------
    ctx.stage("scenes")
    ctx.log("Detecting scene changes with PySceneDetect (ContentDetector)…")
    cuts = _detect_scenes(proxy, duration, ctx)
    ctx.log(f"Detected {len(cuts)} scene changes")

    # 4. visual features ---------------------------------------------------
    ctx.stage("visual")
    ctx.log("Measuring motion and action intensity…")
    motion, brightness = _visual_features(proxy, n, duration, ctx)

    a = Analysis(
        duration=duration, keyframes=kfs, scene_cuts=cuts, motion=motion, brightness=brightness,
        loudness=audio.loudness, quiet_dip=audio.quiet_dip, speech_band=audio.speech_band,
        modulation=audio.modulation, has_audio=bool(info.get("has_audio")),
    )
    if a.has_audio:
        speechy = int(np.sum((a.speech_band > 0.55) & (a.modulation > 0.35) & (a.loudness > -45)))
        ctx.log(f"Audio analysed: {speechy}s speech-like, {int(np.sum(a.quiet_dip < -50))}s with pauses")

    # 5. transcription (optional) -----------------------------------------
    if transcribe:
        if whisper_available():
            ctx.stage("transcribe")
            a.transcript = _transcribe(src, duration, ctx, whisper_model)
            a.transcribed = True
        else:
            ctx.log("Transcription requested but faster-whisper is not installed — using acoustic "
                    "dialogue detection instead (pip install -r requirements-ai.txt)", )

    proxy.unlink(missing_ok=True)
    save_cache(video_id, a)
    return a


# ---------------------------------------------------------------- decode helpers
def _make_proxy(src: str, dest: Path, duration: float, on_progress, cancelled) -> None:
    vf = f"fps={PROXY_FPS},scale={PROXY_WIDTH}:-2:flags=fast_bilinear,format=yuv420p"
    base = ["-i", src, "-map", "0:V:0", "-an", "-sn", "-dn", "-vf", vf,
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "28", "-g", str(PROXY_FPS * 2), str(dest)]
    try:
        # Hardware-accelerated decode when available (big win for 4K HEVC sources).
        ffmpeg.run_ffmpeg(["-hwaccel", "auto", *base], duration, on_progress, cancelled)
    except Cancelled:
        raise
    except ffmpeg.FFmpegError:
        ffmpeg.run_ffmpeg(base, duration, on_progress, cancelled)


class _AudioAccumulator:
    """Streams raw PCM from ffmpeg and reduces it to per-second features on the fly,
    so even a 3-hour film never needs its audio held in memory."""

    def __init__(self, n: int):
        self.n = n
        self.buf = bytearray()
        self.sec = 0
        self.loudness = np.full(n, -90.0, dtype=np.float32)
        self.quiet_dip = np.full(n, -90.0, dtype=np.float32)
        self.speech_band = np.zeros(n, dtype=np.float32)
        self.modulation = np.zeros(n, dtype=np.float32)
        freqs = np.fft.rfftfreq(AUDIO_RATE, 1.0 / AUDIO_RATE)
        self.band = (freqs >= 300) & (freqs <= 3400)
        self.window = np.hanning(AUDIO_RATE).astype(np.float32)

    def feed(self, chunk: bytes) -> None:
        self.buf += chunk
        step = AUDIO_RATE * 2
        while len(self.buf) >= step:
            self._process(np.frombuffer(bytes(self.buf[:step]), dtype=np.int16))
            del self.buf[:step]

    def finish(self) -> None:
        if len(self.buf) >= AUDIO_RATE // 5 * 2:
            samples = np.frombuffer(bytes(self.buf[: len(self.buf) // 2 * 2]), dtype=np.int16)
            self._process(np.pad(samples, (0, AUDIO_RATE - len(samples))))
        self.buf.clear()

    def _process(self, s: np.ndarray) -> None:
        i = self.sec
        self.sec += 1
        if i >= self.n:
            return
        x = s.astype(np.float32) / 32768.0
        rms = float(np.sqrt(np.mean(x * x)) + 1e-9)
        self.loudness[i] = 20 * math.log10(rms)
        sub = x[: (len(x) // 1600) * 1600].reshape(-1, 1600)          # 100 ms windows
        sub_rms = np.sqrt(np.mean(sub * sub, axis=1)) + 1e-9
        self.quiet_dip[i] = 20 * math.log10(float(sub_rms.min()))
        self.modulation[i] = float(sub_rms.std() / sub_rms.mean())
        spec = np.abs(np.fft.rfft(x * self.window)) ** 2
        total = float(spec.sum()) + 1e-12
        self.speech_band[i] = float(spec[self.band].sum()) / total


def _tc_seconds(tc) -> float:
    s = getattr(tc, "seconds", None)
    if isinstance(s, (int, float)):
        return float(s)
    return float(tc.get_seconds())


def _detect_scenes(proxy: Path, duration: float, ctx: Ctx) -> list[float]:
    from scenedetect import ContentDetector, SceneManager, open_video

    video = open_video(str(proxy), backend="opencv")
    sm = SceneManager()
    sm.add_detector(ContentDetector(threshold=27.0, min_scene_len=max(2, PROXY_FPS // 2)))
    t, step = 0.0, 300.0
    while t < duration:
        t = min(duration + 1, t + step)
        processed = sm.detect_scenes(video=video, end_time=t)
        ctx.progress(min(1.0, t / duration))
        ctx.check()
        if processed == 0:
            break
    scenes = sm.get_scene_list()
    return [round(_tc_seconds(s[0]), 3) for s in scenes[1:]]


def _visual_features(proxy: Path, n: int, duration: float, ctx: Ctx) -> tuple[np.ndarray, np.ndarray]:
    import cv2

    cap = cv2.VideoCapture(str(proxy))
    m_sum = np.zeros(n, np.float64)
    b_sum = np.zeros(n, np.float64)
    cnt = np.zeros(n, np.int32)
    prev = None
    idx = 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        t = idx / PROXY_FPS
        idx += 1
        sec = min(n - 1, int(t))
        g = cv2.cvtColor(cv2.resize(frame, (160, 90), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
        g = g.astype(np.int16)
        if prev is not None:
            m_sum[sec] += float(np.mean(np.abs(g - prev)))
        b_sum[sec] += float(g.mean())
        cnt[sec] += 1
        prev = g
        if idx % (PROXY_FPS * 120) == 0:
            ctx.progress(min(1.0, t / duration))
            ctx.check()
    cap.release()
    cnt_safe = np.maximum(cnt, 1)
    ctx.progress(1.0)
    return (m_sum / cnt_safe).astype(np.float32), (b_sum / cnt_safe).astype(np.float32)


def _transcribe(src: str, duration: float, ctx: Ctx, model_name: str) -> list[dict]:
    from faster_whisper import WhisperModel

    ctx.log(f"Transcribing dialogue with Whisper '{model_name}' (CPU, int8)…")
    model = WhisperModel(model_name, device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)
    segments, _info = model.transcribe(src, vad_filter=True, beam_size=1, condition_on_previous_text=False)
    out: list[dict] = []
    for seg in segments:
        out.append({"start": round(seg.start, 2), "end": round(seg.end, 2), "text": seg.text.strip()})
        ctx.progress(min(1.0, seg.end / duration))
        ctx.check()
    ctx.log(f"Transcribed {len(out)} dialogue segments")
    return out
