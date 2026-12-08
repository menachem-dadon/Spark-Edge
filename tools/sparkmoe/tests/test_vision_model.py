# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""A real vision model with its mmproj and the prompt disk cache.

The tokens of a model with an mmproj are multimodal also when a prompt holds only text. The disk tier
read them with get_tokens(), which asserts on them, so the model process aborted when a prompt left RAM
for the disk and when the model stopped.

Runs only with SPARK_EDGE_VISION_MODEL_DIR: a folder with one small vision model and its mmproj,
for example Qwen3.5-0.8B-Q4_K_M with mmproj-F16.
"""
import base64
import os
from pathlib import Path
import struct
import tempfile
import zlib

import pytest

from harness import Manager, wait_until

MODEL_DIR = os.environ.get("SPARK_EDGE_VISION_MODEL_DIR")
pytestmark = pytest.mark.skipif(not MODEL_DIR, reason="set SPARK_EDGE_VISION_MODEL_DIR to a folder with a vision model and its mmproj")


def png(width, height):
    """A small striped picture: red on the left half, blue on the right half."""
    row = b"\x00" + b"".join(b"\xff\x00\x00" if x < width // 2 else b"\x00\x00\xff" for x in range(width))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(row * height)) + chunk(b"IEND", b"")


def system(name):
    return f"Conversation {name} keeps its own context for the vision disk test. " * 12


def chat(manager, model, content, name="A", max_tokens=8):
    messages = [{"role": "system", "content": system(name)}, {"role": "user", "content": content}]
    body = {"model": model, "messages": messages, "max_tokens": max_tokens, "temperature": 0,
            "chat_template_kwargs": {"enable_thinking": False}}
    response = manager.call("POST", "/v1/chat/completions", body, timeout=300)
    assert response.status_code == 200, response.text
    return response.json()


def logs(manager):
    return "".join(path.read_text(encoding="utf-8", errors="replace") for path in manager.state_dir.rglob("*.log"))


def disk_entries(manager):
    return manager.api("GET", "/api/prompt-disk-cache")["entries"]


@pytest.fixture(scope="module")
def vision(manager):
    with tempfile.TemporaryDirectory(prefix="spark-edge-ראייה-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        instance = Manager(manager.bin_dir, root / "state", root / "manager.log")
        try:
            instance.start(Path(MODEL_DIR), models_max=1)
            model = next(row["id"] for row in instance.api("GET", "/api/library")["models"] if row.get("mmproj"))
            # 1 MiB of RAM holds no saved prompt, so each one that leaves the slot goes to the disk
            instance.configure(model, mode="off", context_mode="manual", memory_mode="manual", ctx_size=4096,
                               cache_ram_mib=1, parallel=1, batch_size=1024, ubatch_size=512, vision=True,
                               image_max_tokens=256)
            instance.load(model, seconds=300)
            yield instance, model
        finally:
            instance.stop()


def test_image_request_is_answered(vision):
    manager, model = vision
    picture = "data:image/png;base64," + base64.b64encode(png(256, 256)).decode()
    reply = chat(manager, model, [{"type": "text", "text": "Name the two colors in this picture."},
                                  {"type": "image_url", "image_url": {"url": picture}}], name="image", max_tokens=16)
    assert reply["usage"]["prompt_tokens"] > 64
    assert reply["choices"][0]["message"]["content"].strip()
    # a text request after the image still runs
    assert chat(manager, model, "Say OK.", name="after image")["choices"][0]["message"]["content"] is not None


def test_text_prompts_of_a_vision_model_go_to_disk(vision):
    manager, model = vision
    before = disk_entries(manager)
    for name in ("one", "two", "three"):
        chat(manager, model, "Say OK.", name=name)
    wait_until(lambda: disk_entries(manager) >= before + 2, 30, "disk entries")
    assert "GGML_ASSERT" not in logs(manager)


def test_vision_model_stops_without_a_crash(vision):
    manager, model = vision
    chat(manager, model, "Say OK.", name="stop")
    before = disk_entries(manager)
    manager.api("POST", "/models/unload", {"model": model})
    wait_until(lambda: manager.model_status(model) == "unloaded", 60, "unload")
    text = logs(manager)
    assert "GGML_ASSERT" not in text
    assert f"instance name={model} exited with status 0" in text
    # the idle conversation was written before the model exited
    assert disk_entries(manager) > before
    manager.load(model, seconds=300)
    usage = chat(manager, model, "Say OK.", name="stop")["usage"]
    assert usage["prompt_tokens_details"]["cached_tokens"] >= usage["prompt_tokens"] - 8
