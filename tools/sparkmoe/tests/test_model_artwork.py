# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

from pathlib import Path
import struct
import zlib
from urllib.parse import urlencode


def png(width=1, height=1):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) +
            chunk(b"tEXt", b"Comment\0private-note") +
            chunk(b"IDAT", zlib.compress(b"\0\xff\0\0\xff")) + chunk(b"IEND", b""))


def test_model_image_validation_storage_and_restart(isolated, models):
    manager = isolated
    row = next(row for row in manager.api("GET", "/api/library")["models"] if row["id"] == models.agent)
    model = row["id"]
    before = Path(row["path"]).stat().st_mtime_ns
    original_name = row["display_name"]
    base = "/api/model-image?" + urlencode({"model": model})
    token = ""

    def upload(data, version=""):
        return manager.call("PUT", base + "&v=" + version, data=data, headers={"Content-Type": "image/png"})

    try:
        for invalid in (b"<svg/>", png(385), png()[:-4]):
            assert upload(invalid).status_code == 400
        assert upload(b"x" * (1024 * 1024 + 1)).status_code == 413
        changed = upload(png())
        assert changed.ok
        token = next(entry["user_image"] for entry in changed.json()["models"] if entry["id"] == model)
        path = base + "&v=" + token
        image = manager.call("GET", path)
        assert image.ok and image.headers["Content-Type"] == "image/png"
        assert b"private-note" not in image.content
        assert upload(png()).status_code == 409
        manager.api("PATCH", "/api/library", {"id": model, "display_name": "Image persistence test"})
        model_directory = manager.api("GET", "/api/config")["model_directory"]
        manager.stop()
        manager.start(model_directory)
        restored = next(entry for entry in manager.api("GET", "/api/library")["models"] if entry["id"] == model)
        assert restored["display_name"] == "Image persistence test" and restored["user_image"] == token
        assert manager.call("GET", path).content == image.content
        assert Path(restored["path"]).stat().st_mtime_ns == before
    finally:
        if token:
            manager.api("DELETE", base + "&v=" + token)
        manager.api("PATCH", "/api/library", {"id": model, "display_name": original_name})
    assert manager.call("GET", base + "&v=" + token).status_code == 404
