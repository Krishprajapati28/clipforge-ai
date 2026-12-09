"""Import a video from a link.

* Direct video file links (…/movie.mp4) are streamed straight to disk.
* Video pages — YouTube, YouTube Shorts, Vimeo, Dailymotion, X, Instagram, Facebook,
  Twitch VODs and the ~1,800 other sites yt-dlp supports — are downloaded with yt-dlp
  in their best original quality (video + audio merged without re-encoding).

Boundaries: no DRM decryption, no logins/cookies (so no private, members-only or
paywalled content), no live streams in progress. The user must confirm they own or are
authorized to use the video.
"""
from __future__ import annotations

import re
import shutil
import time
from pathlib import Path
from urllib.parse import unquote, urlparse

import httpx

from ..config import DISK_SAFETY_MARGIN, SUPPORTED_EXTENSIONS, UPLOADS_TMP_DIR
from .ffmpeg import Cancelled

CTYPE_EXT = {
    "video/mp4": "mp4", "video/x-matroska": "mkv", "video/matroska": "mkv", "video/quicktime": "mov",
    "video/x-msvideo": "avi", "video/avi": "avi", "video/msvideo": "avi", "video/webm": "webm",
}
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"
QUALITIES = {"best": None, "2160": 2160, "1440": 1440, "1080": 1080, "720": 720, "480": 480}


# Subscription services whose catalogue is DRM-protected: refused up front.
DRM_SERVICES = {
    "netflix.com": "Netflix", "primevideo.com": "Prime Video", "amazon.com": "Prime Video",
    "amazon.in": "Prime Video", "disneyplus.com": "Disney+", "hotstar.com": "Disney+ Hotstar",
    "hulu.com": "Hulu", "max.com": "Max", "hbomax.com": "HBO Max", "tv.apple.com": "Apple TV+",
    "peacocktv.com": "Peacock", "paramountplus.com": "Paramount+", "sonyliv.com": "SonyLIV",
    "zee5.com": "ZEE5", "jiocinema.com": "JioCinema", "jiohotstar.com": "JioHotstar",
    "crunchyroll.com": "Crunchyroll", "mubi.com": "MUBI", "spotify.com": "Spotify",
}


class ImportErrorUser(Exception):
    pass


class _QuietLogger:
    def debug(self, msg): pass
    def info(self, msg): pass
    def warning(self, msg): pass
    def error(self, msg): pass


def _host(url: str) -> str:
    return urlparse(url).netloc.lower().split(":")[0].removeprefix("www.").removeprefix("m.")


def _host_is(host: str, domain: str) -> bool:
    return host == domain or host.endswith("." + domain)


def validate_url(url: str) -> str:
    url = url.strip()
    p = urlparse(url)
    if p.scheme not in ("http", "https") or not p.netloc:
        raise ImportErrorUser("Enter a full link starting with http:// or https://")
    host = _host(url)
    for domain, name in DRM_SERVICES.items():
        if _host_is(host, domain):
            raise ImportErrorUser(f"{name} videos are DRM-protected, and ClipForge doesn't remove copy protection. "
                                  "Use a video file you own, or a link from YouTube, Vimeo or similar.")
    return url


def platform_of(url: str) -> str:
    host = _host(url)
    if _host_is(host, "youtube.com") or _host_is(host, "youtu.be"):
        return "YouTube Shorts" if "/shorts/" in url else "YouTube"
    for domain, name in (("vimeo.com", "Vimeo"), ("dailymotion.com", "Dailymotion"), ("twitch.tv", "Twitch"),
                         ("instagram.com", "Instagram"), ("facebook.com", "Facebook"), ("fb.watch", "Facebook"),
                         ("tiktok.com", "TikTok"), ("x.com", "X"), ("twitter.com", "X"), ("reddit.com", "Reddit")):
        if _host_is(host, domain):
            return name
    return host or "link"


def download(url: str, job_id: str, log, progress, stage, cancelled, quality: str = "best") -> tuple[Path, str, str | None]:
    """Returns (file path, filename, title or None)."""
    stage("fetch")
    direct = _probe_direct(url)
    if direct:
        stage("download")
        path, name = _download_direct(url, job_id, direct, log, progress, cancelled)
        return path, name, None
    return _download_site(url, job_id, log, progress, stage, cancelled, quality)


# ---------------------------------------------------------------- direct files
def _probe_direct(url: str) -> httpx.Response | None:
    """If the URL serves a video file directly, return its response headers."""
    try:
        with httpx.stream("GET", url, follow_redirects=True, timeout=20, headers={"User-Agent": UA}) as r:
            ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
            ext = Path(unquote(urlparse(str(r.url)).path)).suffix.lower().lstrip(".")
            if r.status_code < 400 and (ctype.startswith("video/") or
                                        (ext in SUPPORTED_EXTENSIONS and ctype in ("application/octet-stream", "binary/octet-stream", ""))):
                return r
    except httpx.HTTPError:
        pass
    return None


def _download_direct(url, job_id, head: httpx.Response, log, progress, cancelled) -> tuple[Path, str]:
    dest = UPLOADS_TMP_DIR / f"import_{job_id}"
    with httpx.stream("GET", url, follow_redirects=True, timeout=httpx.Timeout(30, read=120),
                      headers={"User-Agent": UA}) as r:
        if r.status_code >= 400:
            raise ImportErrorUser(f"The server returned HTTP {r.status_code}")
        ctype = r.headers.get("content-type", "").split(";")[0].strip().lower()
        filename = _filename(r, url)
        ext = Path(filename).suffix.lower().lstrip(".")
        if ext not in SUPPORTED_EXTENSIONS:
            ext = CTYPE_EXT.get(ctype, "")
            if not ext:
                raise ImportErrorUser(f"Unsupported file type ({ctype or 'unknown'}). Supported: MP4, MKV, MOV, AVI, WEBM")
            filename = f"{Path(filename).stem or 'video'}.{ext}"
        total = int(r.headers.get("content-length") or 0)
        _check_disk(total)
        log(f"Downloading {filename}" + (f" ({total / 1e6:.1f} MB)" if total else ""))
        got, t0 = 0, time.time()
        try:
            with open(dest, "wb") as f:
                for chunk in r.iter_bytes(1024 * 1024):
                    f.write(chunk)
                    got += len(chunk)
                    if total:
                        progress(got / total)
                    if cancelled():
                        raise Cancelled()
        except BaseException:
            dest.unlink(missing_ok=True)
            raise
        log(f"Downloaded {got / 1e6:.1f} MB in {time.time() - t0:.0f}s")
    return dest, filename


def _filename(r: httpx.Response, url: str) -> str:
    cd = r.headers.get("content-disposition", "")
    m = re.search(r"filename\*=UTF-8''([^;]+)", cd) or re.search(r'filename="?([^";]+)"?', cd)
    if m:
        return Path(unquote(m.group(1))).name
    name = Path(unquote(urlparse(str(r.url)).path)).name or Path(unquote(urlparse(url).path)).name
    return name or "video"


def _check_disk(nbytes: int) -> None:
    if not nbytes:
        return
    free = shutil.disk_usage(UPLOADS_TMP_DIR).free
    # downloads may briefly need ~2x while separate video/audio streams are merged
    if free - nbytes * 2 < DISK_SAFETY_MARGIN:
        raise ImportErrorUser(f"Not enough disk space: this video is about {nbytes / 1e9:.2f} GB but only "
                              f"{max(0, free - DISK_SAFETY_MARGIN) / 1e9:.2f} GB is free. Free up space or pick a lower quality.")


# ---------------------------------------------------------------- video sites
def _friendly(msg: str) -> str:
    m = msg.lower()
    if "drm" in m:
        return ("This video is DRM-protected (e.g. Netflix, Prime Video, Disney+). ClipForge doesn't remove copy "
                "protection — use a video you own a DRM-free copy of.")
    if "sign in" in m or "login" in m or "log in" in m or "cookies" in m or "age" in m and "confirm" in m:
        return ("This video requires signing in (private, age-restricted or members-only), so it can't be imported. "
                "If it's yours, download it from the platform and upload the file.")
    if "private" in m:
        return "This video is private."
    if "unavailable" in m or "not available" in m or "removed" in m or "404" in m:
        return "This video is unavailable — check the link."
    if "unable to download webpage" in m or "failed to resolve" in m or "timed out" in m or "connection" in m:
        return "Couldn't reach this website — check the link and your internet connection, then try again."
    if "unsupported url" in m:
        return ("No video was found at this link. Paste a link to a video page (YouTube, Shorts, Vimeo…) or a "
                "direct video file.")
    if "paywall" in m or "premium" in m or "purchase" in m or "rent" in m:
        return "This video is behind a paywall and can't be imported."
    return msg.replace("ERROR: ", "").strip()[:400]


def _download_site(url, job_id, log, progress, stage, cancelled, quality) -> tuple[Path, str, str | None]:
    try:
        import yt_dlp
        from yt_dlp.utils import DownloadError
    except ImportError as e:
        raise ImportErrorUser("This link is a web page, and website import needs yt-dlp "
                              "(pip install -r requirements.txt).") from e

    work = UPLOADS_TMP_DIR / f"import_{job_id}"
    work.mkdir(parents=True, exist_ok=True)
    max_h = QUALITIES.get(quality)
    hcap = f"[height<={max_h}]" if max_h else ""
    base = {
        "quiet": True, "no_warnings": True, "noplaylist": True, "noprogress": True,
        "js_runtimes": {"node": {}}, "socket_timeout": 30, "retries": 5, "fragment_retries": 10,
        "concurrent_fragment_downloads": 4, "allow_unplayable_formats": False, "logger": _QuietLogger(),
    }

    log(f"Reading {platform_of(url)} link…")
    try:
        # Shallow first: a playlist/channel link must not resolve thousands of entries.
        with yt_dlp.YoutubeDL({**base, "extract_flat": "in_playlist"}) as y:
            info = y.extract_info(url, download=False)
        if info.get("_type") in ("playlist", "multi_video") or info.get("entries") is not None:
            entries = [e for e in (info.get("entries") or []) if e]
            if len(entries) != 1:
                raise ImportErrorUser("That's a playlist or channel link — paste the link of a single video.")
            # Pages that embed exactly one video (common on blogs/news sites)
            target = entries[0].get("url") or entries[0].get("webpage_url")
            with yt_dlp.YoutubeDL(base) as y:
                info = y.extract_info(target, download=False)
        elif info.get("_type") in ("url", "url_transparent"):
            with yt_dlp.YoutubeDL(base) as y:
                info = y.extract_info(info["url"], download=False)
    except DownloadError as e:
        raise ImportErrorUser(_friendly(str(e))) from e
    if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming"):
        raise ImportErrorUser("This is a live stream that hasn't ended. Import it once the replay (VOD) is available.")
    formats = info.get("formats") or [info]
    if formats and all(f.get("has_drm") for f in formats if f.get("vcodec") not in (None, "none")):
        raise ImportErrorUser(_friendly("DRM"))

    title = (info.get("title") or "video").strip()
    vids = [f for f in formats if f.get("vcodec") not in (None, "none") and not f.get("has_drm")
            and (not max_h or (f.get("height") or 0) <= max_h)]
    best = max(vids, key=lambda f: ((f.get("height") or 0), (f.get("fps") or 0), (f.get("tbr") or 0)), default=None)
    if best:
        fps = f" · {best['fps']:g} fps" if best.get("fps") else ""
        codec = (best.get("vcodec") or "").split(".")[0].upper()
        log(f"“{title}” · best quality {best.get('width') or '?'}×{best.get('height') or '?'}{fps} · {codec}"
            f" · {int(info.get('duration') or 0) // 60} min {int(info.get('duration') or 0) % 60} s")
    est = sum(int(f.get("filesize") or f.get("filesize_approx") or 0) for f in [best] if f)
    _check_disk(est)

    state = {"files": {}, "phase": "download", "t": time.time()}

    def hook(d):
        if cancelled():
            raise Cancelled()
        if d["status"] == "downloading":
            fn = d.get("filename") or ""
            state["files"][fn] = (d.get("downloaded_bytes") or 0,
                                  d.get("total_bytes") or d.get("total_bytes_estimate") or 0)
            done = sum(a for a, _ in state["files"].values())
            total = sum(b for _, b in state["files"].values()) or 1
            # video and audio download one after another: count the first stream as ~90%
            frac = min(1.0, done / total)
            if len(state["files"]) == 1 and "+" in str(d.get("info_dict", {}).get("format_id", "")):
                frac *= 0.92
            progress(frac)
            now = time.time()
            if now - state["t"] > 10 and d.get("speed"):
                state["t"] = now
                log(f"  {done / 1e6:.0f} MB downloaded · {d['speed'] / 1e6:.1f} MB/s")
        elif d["status"] == "finished":
            log(f"  Stream finished ({(d.get('total_bytes') or d.get('downloaded_bytes') or 0) / 1e6:.1f} MB)")

    def pp_hook(d):
        if d["status"] == "started" and d.get("postprocessor") in ("Merger", "FFmpegMerger"):
            stage("merge")
            log("Merging video and audio (no re-encoding)…")

    opts = {
        **base,
        # best quality video + best audio, original codecs; never upscaled or recompressed
        "format": f"bv*{hcap}+ba/b{hcap}/bv*+ba/b",
        "format_sort": ["res", "fps", "hdr:12", "vcodec", "acodec", "size", "br"],
        "merge_output_format": "mp4/mkv",
        "outtmpl": str(work / "video.%(ext)s"),
        "progress_hooks": [hook],
        "postprocessor_hooks": [pp_hook],
        "paths": {"temp": str(work)},
    }
    stage("download")
    try:
        with yt_dlp.YoutubeDL(opts) as y:
            y.process_ie_result(info, download=True)
    except Cancelled:
        shutil.rmtree(work, ignore_errors=True)
        raise
    except DownloadError as e:
        shutil.rmtree(work, ignore_errors=True)
        if isinstance(getattr(e, "exc_info", [None, None])[1], Cancelled):
            raise Cancelled() from e
        raise ImportErrorUser(_friendly(str(e))) from e
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise

    files = [p for p in work.iterdir() if p.is_file() and p.suffix.lstrip(".").lower() in SUPPORTED_EXTENSIONS
             and ".part" not in p.name and not re.search(r"\.f\d+\.", p.name)]
    if not files:
        shutil.rmtree(work, ignore_errors=True)
        raise ImportErrorUser("The download finished but produced no playable video file.")
    out = max(files, key=lambda p: p.stat().st_size)
    final = UPLOADS_TMP_DIR / f"import_{job_id}.{out.suffix.lstrip('.')}"
    out.replace(final)
    shutil.rmtree(work, ignore_errors=True)
    safe = re.sub(r'[\\/:*?"<>|]+', " ", title).strip()[:120] or "video"
    log(f"Downloaded {final.stat().st_size / 1e6:.1f} MB from {platform_of(url)}")
    return final, f"{safe}{final.suffix}", title
