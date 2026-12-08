import ctypes
import ctypes.util
import sys
import threading
from pathlib import Path

import pandas as pd

from backend.app.data_ingestion.ingestion import load_dataset

# One in-memory copy of each data file for the whole process. The API and the
# replay service both read the same integrated CSVs; caching them separately
# doubled memory use, which matters on small (512 MB) hosting plans.
# Callers must treat returned frames as read-only: filter or .copy() before
# changing them.
_frames: dict[tuple[str, int, int], pd.DataFrame] = {}
_lock = threading.Lock()

# glibc keeps freed memory instead of giving it back to the OS, so a large CSV
# parse or analytics query leaves the process permanently bigger. malloc_trim
# hands it back. Only available on Linux/glibc; a no-op elsewhere.
_libc = None
if sys.platform.startswith("linux"):
    try:
        _libc = ctypes.CDLL(ctypes.util.find_library("c") or "libc.so.6")
        _libc.malloc_trim.argtypes = [ctypes.c_size_t]
    except (OSError, AttributeError):
        _libc = None


def release_free_memory() -> None:
    if _libc is not None:
        _libc.malloc_trim(0)


def load_dataset_shared(path: Path) -> pd.DataFrame:
    resolved = Path(path).resolve()
    stat = resolved.stat()
    key = (str(resolved), stat.st_mtime_ns, stat.st_size)
    frame = _frames.get(key)
    if frame is not None:
        return frame
    # Load under the lock so simultaneous first requests parse the file once.
    with _lock:
        frame = _frames.get(key)
        if frame is None:
            for old_key in [item for item in _frames if item[0] == key[0]]:
                del _frames[old_key]
            frame = load_dataset(resolved)
            _frames[key] = frame
            release_free_memory()
        return frame
