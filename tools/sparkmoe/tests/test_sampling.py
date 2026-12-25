# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The sampling profiles (/api/sampling-profiles), the values that a model file recommends, and models that compare texts:
they answer /v1/embeddings and do not load for a chat."""
import json
import struct
import sys
import tempfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
from conftest import LOAD_MODEL  # noqa: E402
from harness import Manager, generate_fixtures, wait_until  # noqa: E402
from test_model_names_drafts import model_keys, write_gguf  # noqa: E402

EMBEDDING = "Embed-Small-Q8_0"
SAMPLED = "Sampled-7B-Q4_K_M"


def add_keys(source, target, keys):
    """A copy of a GGUF file with more metadata. The weights stay on their alignment: a filler makes the new part a multiple of 32."""
    data = Path(source).read_bytes()
    magic, version, tensors, count = struct.unpack("<4sIQQ", data[:24])
    assert magic == b"GGUF"
    new = b"".join(struct.pack("<Q", len(key)) + key.encode() + struct.pack("<II", 4, value) for key, value in keys.items())
    filler = struct.pack("<Q", 6) + b"filler" + struct.pack("<I", 8)
    size = -(len(new) + len(filler) + 8) % 32
    new += filler + struct.pack("<Q", size) + b"x" * size
    Path(target).write_bytes(struct.pack("<4sIQQ", magic, version, tensors, count + len(keys) + 1) + new + data[24:])


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-דגימה-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        add_keys(next(models.rglob(f"{LOAD_MODEL}*.gguf")), models / f"{EMBEDDING}.gguf", {"llama.pooling_type": 1})
        write_gguf(models / f"{SAMPLED}.gguf", model_keys(**{"general.name": "Sampled 7B", "general.sampling.top_k": 64}))
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log")
        try:
            instance.start(models, models_max=1)
            instance.root = root
            yield instance
        finally:
            instance.stop()


def library(manager):
    return {Path(model["path"]).stem: model for model in manager.api("GET", "/api/library")["models"]}


def status(manager, method, route, body=None):
    return manager.call(method, route, body).status_code


def test_the_values_of_the_model_file(own):
    models = library(own)
    assert models[SAMPLED]["sampling"] == {"source": "file", "repo": None, "values": {"top_k": 64}}
    assert models[LOAD_MODEL]["sampling"] is None


def test_profiles_of_the_user(own):
    listed = own.api("GET", "/api/sampling-profiles")
    assert listed["profiles"] == [] and listed["models"] == {}
    made = own.api("POST", "/api/sampling-profiles", {"name": "סיפורים", "values": {"temperature": 1.2, "seed": 7}})
    route = f"/api/sampling-profiles/{made['id']}"
    assert made["values"] == {"temperature": 1.2, "seed": 7} and made["revision"] == 1
    assert status(own, "POST", "/api/sampling-profiles", {"name": "סיפורים", "values": {}}) == 422
    assert status(own, "POST", "/api/sampling-profiles", {"name": " ", "values": {}}) == 400
    assert status(own, "POST", "/api/sampling-profiles", {"name": "x", "values": {"top_p": 3}}) == 400
    assert own.call("POST", "/api/sampling-profiles", data=b"{not json").status_code == 400
    assert own.call("GET", "/api/sampling-profiles", headers={"Origin": "http://evil.example"}).status_code == 403
    # Two windows: the one that is behind gets 409 and changes nothing.
    changed = own.api("PUT", route, {"name": "סיפורים", "values": {"temperature": 1.1}, "revision": 1})
    assert changed["revision"] == 2 and changed["values"] == {"temperature": 1.1}
    assert status(own, "PUT", route, {"name": "אחר", "values": {}, "revision": 1}) == 409
    # A deleted profile comes back as it was, with its id.
    assert own.api("DELETE", route) == {"ok": True}
    assert status(own, "DELETE", route) == 404
    assert own.api("POST", "/api/sampling-profiles", changed)["id"] == made["id"]
    assert [item["name"] for item in own.api("GET", "/api/sampling-profiles")["profiles"]] == ["סיפורים"]
    own.api("DELETE", route)


def test_the_profile_of_a_model(own):
    model = library(own)[SAMPLED]["id"]
    change = {"own": False, "name": None, "values": {"temperature": 0.4}}
    saved = own.api("PUT", "/api/sampling-profiles/model", {"model": model, "profile": change, "revision": 0})["profile"]
    assert saved == {**change, "revision": saved["revision"]}
    assert own.api("GET", "/api/sampling-profiles")["models"] == {model: saved}
    assert status(own, "PUT", "/api/sampling-profiles/model", {"model": model, "profile": change, "revision": 0}) == 409
    assert status(own, "PUT", "/api/sampling-profiles/model", {"model": "nothing", "profile": change, "revision": 0}) == 404
    # The values of the maker did not change, and come back without the change.
    assert library(own)[SAMPLED]["sampling"]["values"] == {"top_k": 64}
    assert own.api("PUT", "/api/sampling-profiles/model", {"model": model, "profile": None, "revision": saved["revision"]}) == {"profile": None}
    assert own.api("GET", "/api/sampling-profiles")["models"] == {}


def test_a_backup_has_the_profiles_and_gives_them_back(own):
    model = library(own)[SAMPLED]["id"]
    made = own.api("POST", "/api/sampling-profiles", {"name": "מדויק", "values": {"temperature": 0.1}})
    record = own.api("PUT", "/api/sampling-profiles/model", {"model": model, "profile": {"own": True, "name": "שלי", "values": {"min_p": 0.2}}, "revision": 0})["profile"]
    folder = own.root / "backups"
    folder.mkdir()
    settings = own.api("GET", "/api/application")
    own.api("POST", "/api/application", {"backup_directory": str(folder), "backup_enabled": True, "revision": settings["revision"]})
    wait_until(lambda: own.api("GET", "/api/application")["backup_status"]["file"], 30, "backup")
    lines = [json.loads(line) for line in Path(own.api("GET", "/api/application")["backup_status"]["file"]).read_text(encoding="utf-8").splitlines()]
    profiles = [line["profile"] for line in lines if line["type"] == "sampling-profile"]
    records = [(line["key"], line["profile"]) for line in lines if line["type"] == "model-sampling"]
    assert profiles == [made] and [item[1] for item in records] == [record]
    own.api("DELETE", f"/api/sampling-profiles/{made['id']}")
    own.api("PUT", "/api/sampling-profiles/model", {"model": model, "profile": None, "revision": record["revision"]})
    own.api("POST", "/api/sampling-profiles", profiles[0])
    own.api("PUT", "/api/sampling-profiles/model", {"key": records[0][0], "profile": records[0][1], "revision": 0})
    listed = own.api("GET", "/api/sampling-profiles")
    assert [item["id"] for item in listed["profiles"]] == [made["id"]] and listed["models"][model]["name"] == "שלי"


def test_a_model_that_compares_texts(own):
    model = library(own)[EMBEDDING]
    assert model["purpose"] == "embedding"
    # It does not load for a chat, from the window or next to another model.
    for route, body in (("/models/load", {"model": model["id"]}), ("/api/compare", {"first": LOAD_MODEL, "second": model["id"]})):
        refused = own.call("POST", route, body)
        assert refused.status_code == 400 and "SE-REQ-MODEL-NOT-CHAT" in refused.text, refused.text
    assert own.model_status(model["id"]) == "unloaded"
    # A program that asks for vectors gets them, and the model loads by itself. A text longer than the usual batch works too.
    answer = own.api("POST", "/v1/embeddings", {"model": model["id"], "input": ["hello", "a longer text " * 12]})
    assert len(answer["data"]) == 2 and all(len(item["embedding"]) > 0 for item in answer["data"])
    assert own.model_status(model["id"]) == "loaded"


def test_searching_for_the_parts_of_one_model_needs_the_connection(own):
    model = library(own)[SAMPLED]["id"]
    own.api("POST", "/api/downloads/settings", {"huggingface": False})
    try:
        assert own.api("POST", "/api/library/parts", {}) == {"searching": 0}
        refused = own.call("POST", "/api/library/parts", {"model": model})
        assert refused.status_code == 400 and "Hugging Face" in refused.json()["error"]
    finally:
        own.api("POST", "/api/downloads/settings", {"huggingface": True})
