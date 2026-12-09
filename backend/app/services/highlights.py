"""Highlight scoring and clip segmentation.

* interest(t)  – per-second engagement score from motion, scene-cut density, loudness,
                 audio peaks, speech and (optionally) transcript, weighted per category.
* boundary(t)  – how good a cut point is: scene changes, pauses and black frames are good;
                 cutting inside speech or a transcribed sentence is penalised.
* Sequential   – dynamic programming covers the whole video with clips inside the chosen
                 length range, choosing the cleanest boundaries near the target length.
* Smart        – scores every candidate window and greedily keeps the best non-overlapping ones.

In lossless mode the only candidate boundaries are keyframes, so every cut can be a
pure stream copy. In frame-accurate mode boundaries can fall on any scene cut, pause,
transcript gap or half-second.
"""
from __future__ import annotations

import bisect
import re
from dataclasses import dataclass

import numpy as np

from .analysis import Analysis

# Feature weights per category (features are robust z-scores).
WEIGHTS: dict[str, dict[str, float]] = {
    "movies":     {"motion": .25, "cuts": .15, "loud": .15, "peaks": .20, "speech": .15, "words": .05, "excite": .05},
    "web-series": {"motion": .12, "cuts": .10, "loud": .12, "peaks": .12, "speech": .30, "words": .14, "excite": .10},
    "cartoons":   {"motion": .30, "cuts": .25, "loud": .12, "peaks": .18, "speech": .08, "words": .02, "excite": .05},
    "gaming":     {"motion": .22, "cuts": .08, "loud": .22, "peaks": .30, "speech": .08, "words": .02, "excite": .08},
    "streaming":  {"motion": .08, "cuts": .04, "loud": .18, "peaks": .28, "speech": .24, "words": .08, "excite": .10},
}

LAUGH = re.compile(r"\b(?:ha){2,}\b|\bhehe\b|\blol\b|laugh|\blmao\b", re.I)
EXCITE = re.compile(r"!|\b(?:wow|whoa|no way|let'?s go|oh my god|omg|holy|insane|what the)\b", re.I)


@dataclass
class Segment:
    start: float
    end: float
    score: float = 0.0          # 0–100 engagement percentile
    tags: list[str] | None = None
    reason: str = ""
    peak: float = 0.0           # most engaging moment (used for the thumbnail)

    @property
    def duration(self) -> float:
        return self.end - self.start


def _rz(x: np.ndarray) -> np.ndarray:
    """Robust z-score clipped to ±3."""
    x = x.astype(np.float64)
    med = np.median(x)
    iqr = np.subtract(*np.percentile(x, [75, 25]))
    scale = iqr / 1.35 if iqr > 1e-9 else (x.std() or 1.0)
    return np.clip((x - med) / scale, -3, 3)


def _smooth(x: np.ndarray, w: int) -> np.ndarray:
    if w <= 1 or len(x) < 2:
        return x.astype(np.float64)
    k = np.ones(w) / w
    return np.convolve(np.pad(x.astype(np.float64), (w // 2, w - 1 - w // 2), mode="edge"), k, mode="valid")


class Timeline:
    def __init__(self, a: Analysis, category: str):
        self.a = a
        n = a.n
        self.n = n
        w = WEIGHTS.get(category, WEIGHTS["movies"])

        cuts_ps = np.zeros(n)
        for c in a.scene_cuts:
            cuts_ps[min(n - 1, int(c))] += 1
        self.cuts_ps = cuts_ps

        if a.has_audio:
            self.speech = np.clip(
                1 / (1 + np.exp(-((a.speech_band - 0.5) * 8 + (a.modulation - 0.3) * 6))), 0, 1
            ) * (a.loudness > -45)
            loud = a.loudness.astype(np.float64)
            base = _smooth(loud, 9)
            peaks = np.maximum(0, loud - base)
            # pause threshold: relative to this video's own quiet moments
            self.pause_thr = min(-25.0, float(np.percentile(a.quiet_dip, 30)))
        else:
            self.speech = np.zeros(n)
            loud = np.zeros(n)
            peaks = np.zeros(n)
            self.pause_thr = -1e9
        self.peaks_raw = peaks

        words = np.zeros(n)
        laugh = np.zeros(n)
        excite = np.zeros(n)
        self.inside: list[tuple[float, float]] = []
        for seg in a.transcript:
            s, e = int(seg["start"]), min(n - 1, int(seg["end"]))
            if e < s:
                continue
            cnt = len(seg["text"].split())
            words[s:e + 1] += cnt / max(1, e - s + 1)
            if LAUGH.search(seg["text"]):
                laugh[s:e + 1] += 1
            excite[s:e + 1] += len(EXCITE.findall(seg["text"]))
            self.inside.append((seg["start"], seg["end"]))
        self.laugh = laugh
        self.seg_starts = [s for s, _ in self.inside]

        feats = {
            "motion": _rz(a.motion),
            "cuts": _rz(_smooth(cuts_ps, 10)),
            "loud": _rz(loud) if a.has_audio else np.zeros(n),
            "peaks": _rz(_smooth(peaks, 3)) if a.has_audio else np.zeros(n),
            "speech": _rz(_smooth(self.speech, 5)) if a.has_audio else np.zeros(n),
            "words": _rz(_smooth(words, 5)) if a.transcribed else np.zeros(n),
            "excite": _rz(_smooth(excite + 2 * laugh, 5)) if a.transcribed else np.zeros(n),
        }
        self.feats = feats
        dead = (a.brightness < 16) | ((a.motion < 0.25) & (loud < -50) if a.has_audio else (a.motion < 0.25))
        raw = sum(w[k] * feats[k] for k in w) - 1.5 * dead
        self.interest = _smooth(raw, 5)
        self.prefix = np.concatenate([[0.0], np.cumsum(self.interest)])
        self.cut_times = sorted(a.scene_cuts)

    # -------------------------------------------------------------- helpers
    def _sec(self, t: float) -> int:
        return int(min(self.n - 1, max(0, t)))

    def cum(self, t: float) -> float:
        """Integral of interest from 0 to t (piecewise-constant per second)."""
        t = min(max(0.0, t), self.n)
        i = int(t)
        frac = t - i
        return self.prefix[i] + (self.interest[i] * frac if i < self.n else 0.0)

    def near_cut(self, t: float, tol: float = 0.6) -> bool:
        i = bisect.bisect_left(self.cut_times, t)
        for j in (i - 1, i):
            if 0 <= j < len(self.cut_times) and abs(self.cut_times[j] - t) <= tol:
                return True
        return False

    def in_sentence(self, t: float) -> bool:
        i = bisect.bisect_right(self.seg_starts, t) - 1
        if i < 0:
            return False
        s, e = self.inside[i]
        return s + 0.15 < t < e - 0.15

    def boundary(self, t: float) -> float:
        if t <= 0.05 or t >= self.a.duration - 0.05:
            return 2.0
        s = self._sec(t)
        q = 0.0
        if self.near_cut(t):
            q += 1.2
        if self.a.has_audio:
            if self.a.quiet_dip[s] < self.pause_thr:
                q += 1.0
            q -= 1.0 * float(self.speech[s])
        if self.a.brightness[s] < 16:
            q += 0.8
        if self.a.transcribed:
            q += -1.5 if self.in_sentence(t) else 0.5
        return q

    def candidates(self, precision: str) -> list[float]:
        d = self.a.duration
        if precision == "lossless":
            pts = [k for k in self.a.keyframes if 0 < k < d - 0.5]
        else:
            pts = [x / 2 for x in range(1, int(d * 2))]
            pts += [c for c in self.a.scene_cuts if 0 < c < d]
            pts += [e + 0.15 for _, e in self.inside if 0 < e + 0.15 < d]
        return [0.0] + sorted(set(round(p, 3) for p in pts)) + [round(d, 3)]

    # -------------------------------------------------------------- describe
    def describe(self, s: float, e: float, win_means: np.ndarray) -> Segment:
        i0, i1 = self._sec(s), max(self._sec(s) + 1, min(self.n, int(np.ceil(e))))
        mean = (self.cum(e) - self.cum(s)) / max(1e-6, e - s)
        pct = float((win_means < mean).mean() * 100) if len(win_means) else 50.0
        minutes = max(1e-6, (e - s) / 60)
        n_cuts = int(self.cuts_ps[i0:i1].sum())
        speech = float(self.speech[i0:i1].mean()) if self.a.has_audio else 0.0
        motion_z = float(self.feats["motion"][i0:i1].mean())
        n_peaks = int((self.feats["peaks"][i0:i1] > 1.8).sum())
        laughs = int((self.laugh[i0:i1] > 0).sum())
        tags: list[str] = []
        if motion_z > 0.45 or n_cuts / minutes > 14:
            tags.append("Action")
        if speech > 0.45 or (self.a.transcribed and float(self.feats["words"][i0:i1].mean()) > 0.4):
            tags.append("Dialogue")
        if laughs:
            tags.append("Funny")
        if n_peaks / minutes > 3:
            tags.append("Intense")
        if pct >= 80:
            tags.insert(0, "Highlight")
        if not tags:
            tags.append("Calm" if motion_z < -0.3 else "Story")
        bits = [f"{n_cuts} scene change{'s' if n_cuts != 1 else ''}"]
        if self.a.has_audio:
            bits.append(f"{round(speech * 100)}% dialogue")
            if n_peaks:
                bits.append(f"{n_peaks} audio peak{'s' if n_peaks != 1 else ''}")
        if laughs:
            bits.append("laughter detected")
        edge = []
        if s > 0.05:
            edge.append("starts on scene change" if self.near_cut(s) else
                        "starts on a pause" if self.a.has_audio and self.a.quiet_dip[self._sec(s)] < self.pause_thr else "")
        if e < self.a.duration - 0.05:
            edge.append("ends on scene change" if self.near_cut(e) else
                        "ends on a pause" if self.a.has_audio and self.a.quiet_dip[self._sec(e)] < self.pause_thr else "")
        bits += [x for x in edge if x]
        peak = s + float(np.argmax(self.interest[i0:i1])) if i1 > i0 else s
        return Segment(start=s, end=e, score=round(pct, 1), tags=tags, reason=" · ".join(bits),
                       peak=min(max(s, peak + 0.5), e - 0.05))

    def window_means(self, target: float) -> np.ndarray:
        w = max(1, int(round(target)))
        if self.n <= w:
            return np.array([self.prefix[-1] / max(1, self.n)])
        return (self.prefix[w:] - self.prefix[:-w]) / w


class InfeasibleError(Exception):
    pass


def sequential(tl: Timeline, cands: list[float], mn: float, mx: float, target: float) -> list[tuple[float, float]]:
    d = tl.a.duration
    if d <= mx:
        return [(0.0, d)]
    c = np.array(cands)
    m = len(c)
    bq = np.array([tl.boundary(t) for t in c])
    bq[-1] = 0.0
    avg_bq = float(np.mean(np.maximum(bq[1:-1], 0))) if m > 2 else 0.0
    dp = np.full(m, -np.inf)
    back = np.full(m, -1, dtype=np.int64)
    dp[0] = 0.0
    for j in range(1, m):
        is_end = j == m - 1
        lo_t = c[j] - mx
        hi_t = c[j] - (0.0 if is_end else mn)
        lo = int(np.searchsorted(c, lo_t - 1e-6, side="left"))
        hi = int(np.searchsorted(c, hi_t + 1e-6, side="right")) - 1
        hi = min(hi, j - 1)
        if hi < lo:
            continue
        idx = np.arange(lo, hi + 1)
        L = c[j] - c[idx]
        score = dp[idx] + bq[j] - avg_bq - 3.0 * ((L - target) / target) ** 2
        if is_end:
            score -= np.where(L < mn, 4.0 * (mn - L) / mn, 0.0)
        k = int(np.argmax(score))
        if np.isfinite(score[k]):
            dp[j] = score[k]
            back[j] = idx[k]
    if not np.isfinite(dp[-1]):
        raise InfeasibleError()
    out = []
    j = m - 1
    while j > 0:
        i = int(back[j])
        out.append((float(c[i]), float(c[j])))
        j = i
    return out[::-1]


def smart(tl: Timeline, cands: list[float], mn: float, mx: float, target: float, count: int | None) -> list[tuple[float, float]]:
    d = tl.a.duration
    if d <= mn:
        return [(0.0, d)]
    c = np.array(cands)
    bq = np.array([tl.boundary(t) for t in c])
    cum = np.array([tl.cum(t) for t in c])
    best: list[tuple[float, int, int]] = []
    for i in range(len(c) - 1):
        lo = int(np.searchsorted(c, c[i] + mn - 1e-6, side="left"))
        hi = int(np.searchsorted(c, c[i] + mx + 1e-6, side="right")) - 1
        if hi < lo:
            continue
        idx = np.arange(lo, hi + 1)
        L = c[idx] - c[i]
        mean = (cum[idx] - cum[i]) / L
        score = mean + 0.15 * (bq[i] + bq[idx]) - 0.6 * ((L - target) / target) ** 2
        k = int(np.argmax(score))
        best.append((float(score[k]), i, int(idx[k])))
    if not best:
        raise InfeasibleError()
    best.sort(reverse=True)
    auto = count is None
    k_max = count if count else int(np.clip(round(0.35 * d / target), 1, 15))
    median_interest = float(np.median(tl.interest))
    chosen: list[tuple[float, float]] = []
    for score, i, j in best:
        s, e = float(c[i]), float(c[j])
        if any(s < ce and e > cs for cs, ce in chosen):
            continue
        if auto and chosen and (tl.cum(e) - tl.cum(s)) / (e - s) < median_interest:
            continue
        chosen.append((s, e))
        if len(chosen) >= k_max:
            break
    return sorted(chosen)


def plan(a: Analysis, category: str, mode: str, mn: float, mx: float, target: float,
         precision: str, count: int | None, log) -> tuple[list[Segment], str]:
    """Return the clip plan and the precision actually used."""
    tl = Timeline(a, category)
    target = float(np.clip(target, mn, mx))
    tries = [(precision, mn, mx)]
    if precision == "lossless":
        # GOPs too long for the requested range: widen the range slightly, then fall back.
        tries += [("lossless", mn * 0.85, mx * 1.1), ("accurate", mn, mx)]
    for prec, lo, hi in tries:
        cands = tl.candidates(prec)
        try:
            spans = sequential(tl, cands, lo, hi, target) if mode == "sequential" else \
                smart(tl, cands, lo, hi, target, count)
        except InfeasibleError:
            log(f"Keyframe spacing does not allow {lo / 60:.1f}–{hi / 60:.1f} min clips with {prec} cuts; adjusting…",
                "warn")
            continue
        if prec != precision:
            log("Switched to frame-accurate cutting because keyframes are too far apart for this range", "warn")
        elif (lo, hi) != (mn, mx):
            log("Allowed slightly wider clip lengths to keep lossless keyframe cuts", "warn")
        wm = tl.window_means(target)
        return [tl.describe(s, e, wm) for s, e in spans], prec
    raise InfeasibleError("Could not find a valid way to split this video with the selected duration")
