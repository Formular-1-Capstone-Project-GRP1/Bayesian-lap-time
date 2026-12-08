from backend.app.core.hashing import content_sha256


def test_content_hash_ignores_crlf_versus_lf(tmp_path):
    lf = tmp_path / "lf.csv"
    crlf = tmp_path / "crlf.csv"
    lf.write_bytes(b"a,b\n1,2\n3,4\n")
    crlf.write_bytes(b"a,b\r\n1,2\r\n3,4\r\n")
    assert content_sha256(lf) == content_sha256(crlf)


def test_content_hash_still_detects_content_changes(tmp_path):
    first = tmp_path / "first.csv"
    second = tmp_path / "second.csv"
    first.write_bytes(b"a,b\n1,2\n")
    second.write_bytes(b"a,b\n1,3\n")
    assert content_sha256(first) != content_sha256(second)


def test_content_hash_handles_crlf_split_across_chunks(tmp_path):
    # 1 MiB chunks: put the CR as the last byte of the first chunk.
    body = b"x" * (1024 * 1024 - 1)
    crlf = tmp_path / "split_crlf.csv"
    lf = tmp_path / "split_lf.csv"
    crlf.write_bytes(body + b"\r\n" + b"tail\r\n")
    lf.write_bytes(body + b"\n" + b"tail\n")
    assert content_sha256(crlf) == content_sha256(lf)
