# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Models and storage for the new UI: model folders, drive usage, chat templates, download settings and the account token."""
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import time
import urllib.parse

import pytest

sys.path.insert(0, str(Path(__file__).parent))
from harness import Manager, generate_fixtures, wait_until  # noqa: E402

DENSE = "test-dense-regression"
MOE = "test-moe-regression"


@pytest.fixture(scope="module")
def storage(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05d0\u05d7\u05e1\u05d5\u05df-", ignore_cleanup_errors=True) as folder:
        # The long form of the path: the manager stores paths in that form, not as 8.3 short names.
        root = Path(os.path.realpath(folder))
        model_dir = root / "models"
        model_dir.mkdir()
        generate_fixtures(bin_dir_option, model_dir)
        instance = Manager(bin_dir_option, root / "state", root / "manager.log")
        try:
            instance.start(model_dir, models_max=1)
            yield instance, root, model_dir
        finally:
            instance.stop()


def library(manager):
    return manager.api("GET", "/api/library")["models"]


def model_path(manager, model_id):
    return next(model["path"] for model in library(manager) if model["id"] == model_id)


def quoted(path):
    return urllib.parse.quote(str(path), safe="")


def test_library_lists_parameters_and_capabilities(storage):
    manager, _, _ = storage
    models = {model["id"]: model for model in library(manager)}
    for model_id in (DENSE, MOE):
        metadata = models[model_id]["metadata"]
        assert metadata["params"] > 0
        assert 0 < metadata["active_params"] <= metadata["params"]
        assert isinstance(metadata["supports_mtp"], bool)
        assert isinstance(metadata["has_chat_template"], bool)
        assert models[model_id]["purpose"] == ""
    moe = models[MOE]["metadata"]
    if moe.get("expert_count") and moe.get("expert_used_count", 0) < moe["expert_count"]:
        assert moe["active_params"] < moe["params"]
        assert moe["expert_params"] > 0


def test_library_tells_when_a_model_was_last_used(storage):
    manager, root, _ = storage
    models = {model["id"]: model for model in library(manager)}
    for model in models.values():
        assert isinstance(model["draft_only"], bool)
        assert isinstance(model["last_used"], int)
    assert models[DENSE]["last_used"] == 0
    before = int(time.time() * 1000)
    body = {"model": DENSE, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 2, "temperature": 0}
    response = manager.call("POST", "/v1/chat/completions", body, timeout=180)
    assert response.status_code == 200, response.text
    used = next(model for model in library(manager) if model["id"] == DENSE)["last_used"]
    assert before <= used <= int(time.time() * 1000)
    # A model nobody asked for keeps 0.
    moe = next(model for model in library(manager) if model["id"] == MOE)
    assert moe["last_used"] == 0 and moe["last_loaded"] == 0
    assert before <= next(model for model in library(manager) if model["id"] == DENSE)["last_loaded"] <= int(time.time() * 1000)
    # The times are on the drive, so the next start knows them.
    saved = root / "state" / "model-times.json"
    wait_until(lambda: saved.exists() and DENSE in json.loads(saved.read_text(encoding="utf-8")).get("loaded", {}), 20, "the saved times")
    assert json.loads(saved.read_text(encoding="utf-8"))["used"][DENSE] == used


def test_library_tells_what_a_model_needs_and_when_it_came(storage):
    manager, _, _ = storage
    models = {model["id"]: model for model in library(manager)}
    now = int(time.time() * 1000)
    for model_id in (DENSE, MOE):
        model = models[model_id]
        assert 0 < now - model["added_ms"] < 60 * 60 * 1000, model["added_ms"]
        need = model["need"]
        assert need["resident_bytes"] == model["metadata"]["resident_bytes"]
        assert need["expert_bytes"] == model["metadata"]["expert_bytes"]
        assert need["context_bytes"] > 0 and need["work_bytes"] >= 256 * 1048576
        assert need["cache_bytes"] < need["expert_bytes"] + 1048576
    assert models[DENSE]["need"]["cache_bytes"] == 0 and models[MOE]["need"]["cache_bytes"] > 0


def test_model_folders_add_list_and_remove(storage):
    manager, root, model_dir = storage
    extra = root / "extra \u05ea\u05d9\u05e7\u05d9\u05d9\u05d4"
    extra.mkdir()
    copy = extra / "extra-model.gguf"
    shutil.copyfile(model_path(manager, DENSE), copy)
    before = {model["id"] for model in library(manager)}

    added = manager.api("POST", "/api/model-folders", {"path": str(extra)})
    assert added["ok"] and added["models"] == 1
    folders = manager.api("GET", "/api/model-folders")["folders"]
    assert [folder["primary"] for folder in folders] == [True, False]
    assert folders[1]["models"] == 1 and folders[1]["exists"]
    assert folders[1]["size_bytes"] == copy.stat().st_size
    paths = {os.path.normcase(model["path"]) for model in library(manager)}
    assert os.path.normcase(str(copy)) in paths

    # The same folder again, or a folder inside a listed one, is scanned and not listed twice.
    assert not added["listed"]
    again = manager.api("POST", "/api/model-folders", {"path": str(extra)})
    assert again["ok"] and again["listed"] and again["models"] == 1
    inside = extra / "inside"
    inside.mkdir()
    shutil.copyfile(model_path(manager, DENSE), inside / "inside-model.gguf")
    nested = manager.api("POST", "/api/model-folders", {"path": str(inside)})
    assert nested["listed"] and nested["models"] == 1
    assert os.path.normcase(str(inside / "inside-model.gguf")) in {os.path.normcase(model["path"]) for model in library(manager)}
    primary = manager.api("POST", "/api/model-folders", {"path": str(model_dir)})
    assert primary["listed"] and primary["models"] >= 2
    assert len(manager.api("GET", "/api/model-folders")["folders"]) == 2
    missing = manager.call("POST", "/api/model-folders", {"path": str(root / "no-such-folder")})
    assert missing.status_code == 400

    # A file that appears later is found by a rescan of every folder.
    second = extra / "second-model.gguf"
    shutil.copyfile(model_path(manager, DENSE), second)
    rescanned = manager.api("GET", "/api/library?rescan=1")["models"]
    assert os.path.normcase(str(second)) in {os.path.normcase(model["path"]) for model in rescanned}

    removed = manager.call("DELETE", "/api/model-folders?path=" + quoted(folders[1]["path"]))
    assert removed.status_code == 200, removed.text
    after = library(manager)
    assert not any(os.path.normcase(str(extra)) in os.path.normcase(model["path"]) for model in after)
    assert before <= {model["id"] for model in after}
    assert copy.exists() and second.exists(), "removing a folder must not delete model files"
    assert len(manager.api("GET", "/api/model-folders")["folders"]) == 1
    unknown = manager.call("DELETE", "/api/model-folders?path=" + quoted(root / "not-listed"))
    assert unknown.status_code == 400


def test_storage_usage(storage):
    manager, _, _ = storage
    usage = manager.api("GET", "/api/storage")
    available = [model for model in library(manager) if not model.get("missing")]
    assert usage["models"] == len(available)
    assert usage["models_bytes"] == sum(model["size_bytes"] for model in available)
    assert usage["prompt_cache_bytes"] >= 0
    assert isinstance(usage["conversations_bytes"], int) and usage["conversations_bytes"] >= 0
    assert usage["drive"]["capacity_bytes"] >= usage["drive"]["free_bytes"] > 0


def test_chat_template_from_model_and_from_file(storage):
    manager, root, _ = storage
    model = manager.api("GET", "/api/model-template?model=" + DENSE)
    assert model["source"] == "model"
    assert isinstance(model["template"], str)

    template = root / "template.jinja"
    template.write_text("{% for message in messages %}{{ message.content }}{% endfor %}", encoding="utf-8")
    manager.configure(DENSE, chat_template_file=str(template))
    custom = manager.api("GET", "/api/model-template?model=" + DENSE)
    assert custom["source"] == "file"
    assert custom["template"] == template.read_text(encoding="utf-8")

    current = manager.api("GET", "/api/model-profile?model=" + DENSE)
    for bad in (str(root / "template.exe"), str(root / "missing.jinja")):
        response = manager.call("POST", "/api/model-profile", {"model": DENSE, "revision": current["revision"],
                                                                "profile": {**current["profile"], "chat_template_file": bad}})
        assert response.status_code == 400, bad
    manager.configure(DENSE, chat_template_file="")
    assert manager.api("GET", "/api/model-template?model=" + DENSE)["source"] == "model"
    assert manager.call("GET", "/api/model-template?model=missing-model").status_code == 400


def test_reveal_shows_only_known_paths(storage):
    manager, _, model_dir = storage
    shown = manager.api("POST", "/api/reveal", {"path": model_path(manager, DENSE)})
    assert shown["ok"] and shown["opened"] is False, "the test manager must not open File Explorer"
    folder = manager.api("GET", "/api/model-folders")["folders"][0]["path"]
    assert manager.api("POST", "/api/reveal", {"path": folder})["ok"]
    for path in (os.environ.get("WINDIR", "C:\\Windows"), str(model_dir.parent), ""):
        assert manager.call("POST", "/api/reveal", {"path": path}).status_code == 400, path


def test_download_settings(storage):
    manager, root, _ = storage
    settings = manager.api("GET", "/api/downloads/settings")
    assert settings["verify"] is True and settings["huggingface"] is True
    assert settings["custom_directory"] is False
    assert settings["directory"] == settings["default_directory"]
    assert settings["account"] == {"connected": False, "name": ""}

    assert manager.api("POST", "/api/downloads/settings", {"verify": False})["verify"] is False
    assert manager.api("GET", "/api/downloads/settings")["verify"] is False
    assert manager.call("POST", "/api/downloads/settings", {"verify": "no"}).status_code == 400
    assert manager.call("POST", "/api/downloads/settings", {"directory": "relative/folder"}).status_code == 400
    target = root / "downloads \u05d7\u05d3\u05e9\u05d5\u05ea"
    changed = manager.api("POST", "/api/downloads/settings", {"directory": str(target)})
    assert os.path.normcase(changed["directory"]) == os.path.normcase(str(target)) and changed["custom_directory"]
    assert target.is_dir()
    restored = manager.api("POST", "/api/downloads/settings", {"directory": "", "verify": True})
    assert restored["directory"] == restored["default_directory"] and restored["verify"] is True


def test_account_token_is_checked_and_never_returned(storage):
    manager, root, _ = storage
    rejected = manager.call("POST", "/api/downloads/account", {"token": "not-a-token"})
    assert rejected.status_code == 400
    assert "hf_" in rejected.json()["error"]
    # A well formed token that Hugging Face does not accept (or no network): nothing is saved.
    fake = "hf_" + "SparkEdgeContractTest" * 2
    response = manager.call("POST", "/api/downloads/account", {"token": fake}, timeout=60)
    assert response.status_code == 400
    assert fake not in response.text
    assert not (root / "state" / "huggingface-token.bin").exists()
    settings = manager.call("GET", "/api/downloads/settings")
    assert fake not in settings.text and settings.json()["account"]["connected"] is False
    disconnected = manager.api("DELETE", "/api/downloads/account")
    assert disconnected["account"] == {"connected": False, "name": ""}


def test_huggingface_off_blocks_network_actions(storage):
    manager, _, _ = storage
    manager.api("POST", "/api/downloads/settings", {"huggingface": False})
    try:
        for method, route, body in (("GET", "/api/downloads/search?q=qwen", None),
                                    ("GET", "/api/downloads/catalog?repo=owner/model", None),
                                    ("POST", "/api/downloads", {"url": "https://huggingface.co/owner/model/resolve/main/model-Q4_K_M.gguf"})):
            response = manager.call(method, route, body)
            assert response.status_code == 400, route
            assert "turned off" in response.json()["error"]
    finally:
        manager.api("POST", "/api/downloads/settings", {"huggingface": True})


def test_download_remove_deletes_unfinished_files(storage):
    manager, _, _ = storage
    url = "https://huggingface.co/spark-edge-test/missing-model/resolve/main/missing-model-Q4_K_M.gguf"
    for extra in (["https://huggingface.co/a/b/resolve/main/x-00001-of-00002.gguf"], ["https://example.com/x.gguf"],
                  ["https://huggingface.co/a/b/resolve/main/x.gguf"] * 3):
        assert manager.call("POST", "/api/downloads", {"url": url, "extra_urls": extra}).status_code == 400
    jobs = manager.api("POST", "/api/downloads", {"url": url})["jobs"]
    job = next(item for item in jobs if item["url"] == url)
    assert job["quant"] == "Q4_K_M"
    assert job["status"] in ("queued", "downloading", "failed")
    assert job["created_at"] > 0 and job["verify"] == ""
    folder = Path(job["folder"])
    assert folder.name == job["id"]

    def settled():
        current = next(item for item in manager.api("GET", "/api/downloads")["jobs"] if item["id"] == job["id"])
        return current["status"] in ("failed", "paused")
    wait_until(settled, 60, "the missing download fails")
    remaining = manager.api("POST", "/api/downloads/remove", {"id": job["id"]})["jobs"]
    assert job["id"] not in {item["id"] for item in remaining}
    wait_until(lambda: not folder.exists(), 10, "the unfinished download folder is deleted")
    assert manager.call("POST", "/api/downloads/remove", {"id": job["id"]}).status_code == 400
