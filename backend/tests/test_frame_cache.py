import os

from backend.app.core.frame_cache import load_dataset_shared


def test_shared_loader_returns_one_copy_per_file(tmp_path):
    path = tmp_path / "laps.csv"
    path.write_text("season,round,lap_number\n2021,1,1\n2021,1,2\n", encoding="utf-8")
    first = load_dataset_shared(path)
    second = load_dataset_shared(path)
    assert first is second
    assert len(first) == 2


def test_shared_loader_reloads_after_the_file_changes(tmp_path):
    path = tmp_path / "laps.csv"
    path.write_text("season,round,lap_number\n2021,1,1\n", encoding="utf-8")
    first = load_dataset_shared(path)
    path.write_text("season,round,lap_number\n2021,1,1\n2021,1,2\n2021,1,3\n", encoding="utf-8")
    stat = path.stat()
    os.utime(path, ns=(stat.st_atime_ns, stat.st_mtime_ns + 1_000_000_000))
    second = load_dataset_shared(path)
    assert second is not first
    assert len(second) == 3
