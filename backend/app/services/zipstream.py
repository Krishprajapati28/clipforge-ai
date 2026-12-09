"""Stream a ZIP of clips without writing an archive to disk.

Clips are already compressed video, so entries are STORED (no recompression,
no quality change). ZIP64 is used so archives over 4 GB work.
"""
from __future__ import annotations

import time
import zipfile
from pathlib import Path
from typing import Iterable, Iterator


class _Sink:
    def __init__(self) -> None:
        self.parts: list[bytes] = []

    def write(self, b: bytes) -> int:
        self.parts.append(bytes(b))
        return len(b)

    def flush(self) -> None:
        pass

    def drain(self) -> bytes:
        out = b"".join(self.parts)
        self.parts.clear()
        return out


def stream_zip(files: Iterable[tuple[Path, str]]) -> Iterator[bytes]:
    sink = _Sink()
    with zipfile.ZipFile(sink, mode="w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:  # type: ignore[arg-type]
        for path, arcname in files:
            zi = zipfile.ZipInfo(arcname, date_time=time.localtime(path.stat().st_mtime)[:6])
            zi.compress_type = zipfile.ZIP_STORED
            with zf.open(zi, mode="w", force_zip64=True) as dest, open(path, "rb") as src:
                while True:
                    chunk = src.read(1024 * 1024)
                    if not chunk:
                        break
                    dest.write(chunk)
                    data = sink.drain()
                    if data:
                        yield data
            data = sink.drain()
            if data:
                yield data
    data = sink.drain()
    if data:
        yield data
