"""Download the exact Qwen voice pack. No third-party code is loaded from the model repo."""
import hashlib
import http.client
import json
import os
import sys
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

manifest = json.loads(Path(__file__).with_name("qwen.json").read_text(encoding="utf8"))
base = f"https://huggingface.co/{manifest['repo']}/resolve/{manifest['revision']}"
destination = Path(sys.argv[1])
total = sum(size for size, _ in manifest["files"].values())
lock = threading.Lock()
stopped = threading.Event()
done = 0
block = 8 * 1024 * 1024


def report(n):
    global done
    with lock:
        done += n
        print(json.dumps({"downloaded": done, "total": total}), flush=True)


def matches(path, size, digest):
    if not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest() == digest


def fetch(name, size, begin, end, chunk):
    expected = end - begin
    if chunk.is_file() and chunk.stat().st_size == expected:
        report(expected)
        return
    for attempt in range(8):
        if stopped.is_set():
            return
        start = begin + (chunk.stat().st_size if chunk.is_file() else 0)
        if start >= end or size <= block:
            start = begin
        headers = {"User-Agent": "StorybookStudio/1.3", "Accept-Encoding": "identity"}
        if size > block:
            headers["Range"] = f"bytes={start}-{end - 1}"
        try:
            request = urllib.request.Request(f"{base}/{name}?download=true&part={start}-{time.time_ns()}", headers=headers)
            with urllib.request.urlopen(request, timeout=70) as response:
                if size > block and (response.status != 206 or
                        response.headers.get("Content-Range") != f"bytes {start}-{end - 1}/{size}"):
                    raise OSError("range")
                with chunk.open("ab" if start > begin else "wb") as dest:
                    while not stopped.is_set() and dest.tell() < expected:
                        data = response.read(min(128 * 1024, expected - dest.tell()))
                        if not data:
                            break
                        dest.write(data)
            if chunk.stat().st_size == expected:
                report(expected)
                return
        except (OSError, ValueError, EOFError, http.client.HTTPException) as error:
            if getattr(error, "errno", None) == 28:
                raise
            print(type(error).__name__, getattr(error, "code", ""), begin, file=sys.stderr)
        if attempt < 7:
            stopped.wait(min(2 ** attempt, 16))
    stopped.set()
    raise OSError("download")


def install():
    destination.mkdir(parents=True, exist_ok=True)
    queue = {}
    pool = ThreadPoolExecutor(max_workers=7)
    try:
        for name, (size, digest) in manifest["files"].items():
            target = destination / name
            target.parent.mkdir(parents=True, exist_ok=True)
            if matches(target, size, digest):
                report(size)
                continue
            chunks = []
            for begin in range(0, size, block):
                chunk = target.with_name(target.name + f".part-{begin}")
                chunks.append(chunk)
                queue[pool.submit(fetch, name, size, begin, min(begin + block, size), chunk)] = (target, chunks, size, digest)
        for future in as_completed(queue):
            future.result()
    finally:
        stopped.set()
        pool.shutdown(cancel_futures=True)
    for target, chunks, size, digest in {v[0]: v for v in queue.values()}.values():
        partial = target.with_suffix(target.suffix + ".download")
        with partial.open("wb") as dest:
            for chunk in chunks:
                dest.write(chunk.read_bytes())
        if not matches(partial, size, digest):
            for chunk in chunks:
                chunk.unlink(missing_ok=True)
            partial.unlink(missing_ok=True)
            raise ValueError("checksum")
        os.replace(partial, target)
        for chunk in chunks:
            chunk.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        install()
    except Exception as exc:
        print(type(exc).__name__, file=sys.stderr)
        sys.exit(1)
