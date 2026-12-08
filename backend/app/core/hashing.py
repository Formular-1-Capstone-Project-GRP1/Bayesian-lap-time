import hashlib
from pathlib import Path


def content_sha256(path: Path) -> str:
    """SHA-256 of a file's content with CRLF line endings treated as LF.

    Git can check text files out with CRLF on Windows and LF on Linux, so hashing
    raw bytes would give the same dataset different hashes on a developer machine
    and on the deployment server. Normalising line endings keeps registry hashes
    valid on both.
    """
    digest = hashlib.sha256()
    carry = b""
    with Path(path).open("rb") as file:
        for chunk in iter(lambda: file.read(1024 * 1024), b""):
            data = carry + chunk
            # Hold back a trailing CR so a CRLF split across chunks is still joined.
            if data.endswith(b"\r"):
                carry, data = b"\r", data[:-1]
            else:
                carry = b""
            digest.update(data.replace(b"\r\n", b"\n"))
    digest.update(carry)
    return digest.hexdigest()
