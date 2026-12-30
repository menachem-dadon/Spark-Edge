# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""A model whose file was deleted leaves the library; one whose folder or drive is away waits for it; a file that comes back gets its settings."""
import os
import shutil
import tempfile
import time
from pathlib import Path

import pytest

from harness import Manager, generate_fixtures, wait_until
from test_load_fixes import Reading

DENSE = "test-dense-regression"


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05d7\u05e1\u05e8\u05d9\u05dd-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log")
        instance.root = root
        instance.models = models
        try:
            instance.start(models, models_max=1)
            yield instance
        finally:
            instance.stop()


def library(manager):
    return manager.api("GET", "/api/library")


def row(manager, path):
    # by file name: the temporary folder can come as a short (8.3) path, the manager answers with the long one
    return next((model for model in library(manager)["models"] if Path(model["path"]).name == Path(path).name), None)


def test_a_deleted_file_removes_the_model_and_its_settings_come_back_with_it(own):
    target = own.models / "deleted-later.gguf"
    shutil.copyfile(own.models / f"{DENSE}.gguf", target)
    wait_until(lambda: row(own, target), 30, "the copy in the library")
    model = row(own, target)["id"]
    own.configure(model, ctx_size=384)
    own.api("PATCH", "/api/library", {"id": model, "display_name": "Kept name", "favorite": True})
    own.api("POST", "/api/application", {"default_model": model})

    target.unlink()
    wait_until(lambda: row(own, target) is None, 30, "the model leaves the library")
    notice = library(own)["removed_notice"]
    assert notice["models"] == ["Kept name"] and notice["default"] is True, notice
    assert own.api("GET", "/api/application")["default_model"] == ""

    shutil.copyfile(own.models / f"{DENSE}.gguf", target)
    wait_until(lambda: row(own, target), 30, "the file back in the library")
    back = row(own, target)
    assert back["display_name"] == "Kept name" and back["favorite"] is True
    assert own.api("GET", "/api/model-profile?model=" + back["id"])["profile"]["ctx_size"] == 384


def deletion(manager, model):
    return manager.api("GET", "/api/library/delete?model=" + model)


def test_a_model_is_deleted_from_the_drive_and_its_settings_wait_for_it(own):
    # A folder as a download makes it: the model with its vision file and its note.
    folder = own.models / "download-7"
    folder.mkdir()
    target, vision = folder / "deleted-for-good.gguf", folder / "mmproj-deleted.gguf"
    shutil.copyfile(own.models / f"{DENSE}.gguf", target)
    shutil.copyfile(own.models / f"{DENSE}.gguf", vision)
    (folder / ".spark-edge-source.json").write_text('{"repo": "a/b"}', encoding="utf-8")
    wait_until(lambda: row(own, target), 30, "the model in the library")
    model = row(own, target)["id"]
    # the stand-in for the vision file cannot be read as one
    own.configure(model, ctx_size=512, vision=False)
    own.api("PATCH", "/api/library", {"id": model, "display_name": "For good", "favorite": True})
    own.api("POST", "/api/application", {"default_model": model})

    plan = deletion(own, model)
    assert {Path(file["path"]).name for file in plan["files"]} == {target.name, vision.name}, plan
    assert plan["size_bytes"] == target.stat().st_size + vision.stat().st_size and plan["kept"] == []
    assert target.exists(), "asking must not delete"
    # It is in the memory, so it leaves the memory first.
    own.load(model)
    answer = own.api("POST", "/api/library/delete", {"model": model})
    assert answer["deleted_bytes"] == plan["size_bytes"]
    assert not folder.exists(), "the folder of the download goes with its last model"
    assert all(entry["id"] != model for entry in answer["models"])
    assert own.api("GET", "/api/application")["default_model"] == ""
    # The user asked for it, so there is no notice about a file that disappeared.
    assert "For good" not in library(own)["removed_notice"].get("models", [])
    assert own.call("GET", "/api/library/delete?model=" + model).status_code == 404

    folder.mkdir()
    shutil.copyfile(own.models / f"{DENSE}.gguf", target)
    wait_until(lambda: row(own, target), 30, "the file back in the library")
    back = row(own, target)
    assert back["display_name"] == "For good" and back["favorite"] is True
    assert own.api("GET", "/api/model-profile?model=" + back["id"])["profile"]["ctx_size"] == 512


def test_a_shared_vision_file_stays_and_a_file_in_use_stops_the_deletion(own):
    folder = own.models / "shared"
    folder.mkdir()
    first, second, vision = folder / "first-model.gguf", folder / "second-model.gguf", folder / "mmproj-shared.gguf"
    for target in (first, second, vision):
        shutil.copyfile(own.models / f"{DENSE}.gguf", target)
    wait_until(lambda: row(own, first) and row(own, second), 30, "two models in one folder")
    model = row(own, first)["id"]
    plan = deletion(own, model)
    if row(own, second).get("mmproj"):
        assert [Path(file["path"]).name for file in plan["files"]] == [first.name], plan
        assert [Path(path).name for path in plan["kept"]] == [vision.name], plan
    if os.name == "nt":
        with open(first, "rb"):
            refused = own.call("POST", "/api/library/delete", {"model": model})
        assert refused.status_code == 409 and refused.json()["error"]["spark_edge_code"] == "SE-BUSY-FILE", refused.text
        assert first.exists() and row(own, first) is not None
    own.api("POST", "/api/library/delete", {"model": model})
    assert not first.exists() and second.exists() and vision.exists()
    # the folder of the user stays, also when it is empty
    own.api("POST", "/api/library/delete", {"model": row(own, second)["id"]})
    assert folder.exists() and not second.exists()


def test_a_model_that_answers_is_not_deleted(own):
    target = own.models / "busy-model.gguf"
    shutil.copyfile(own.models / f"{DENSE}.gguf", target)
    wait_until(lambda: row(own, target), 30, "the model in the library")
    model = row(own, target)["id"]
    # Without the shift the answer ends when the context is full, and on a quick computer that is before the request to delete.
    own.configure(model, context_mode="manual", ctx_size=256, parallel=1, context_shift=True)
    own.load(model)
    body = {"model": model, "stream": True, "ignore_eos": True, "max_tokens": 100000, "messages": [{"role": "user", "content": "ABC"}]}
    stream = own.call("POST", "/v1/chat/completions", body, stream=True, headers={"User-Agent": "test-program"})
    try:
        # Read all the time, as the manager closes an answer that nobody reads for 5 seconds, and then the model is free.
        reading = Reading(stream.iter_lines())
        reading.goes_on()
        asked = time.monotonic()
        refused = own.call("POST", "/api/library/delete", {"model": model})
        took = f"{refused.status_code} after {time.monotonic() - asked:.1f} s, {reading.count} lines"
        assert refused.status_code == 409 and refused.json()["error"]["spark_edge_code"] == "SE-BUSY-DELETE", took
        reading.goes_on()
        assert target.exists() and row(own, target) is not None
    finally:
        stream.close()
    wait_until(lambda: own.call("POST", "/api/library/delete", {"model": model}).status_code == 200, 60, "the model is free")
    assert not target.exists()


def test_a_folder_that_is_away_keeps_its_models_marked(own):
    away = own.root / "usb drive"
    away.mkdir()
    target = away / "on-the-drive.gguf"
    shutil.copyfile(own.models / f"{DENSE}.gguf", target)
    own.api("POST", "/api/library", {"path": str(target)})
    assert row(own, target)["folder_missing"] is False

    moved = own.root / "usb drive (unplugged)"
    away.rename(moved)
    try:
        wait_until(lambda: row(own, target) and row(own, target)["folder_missing"], 30, "the mark of a folder that is away")
        # several pruning rounds later it is still there
        time.sleep(6)
        kept = row(own, target)
        assert kept is not None and kept["missing"] is True and kept["available"] is False
    finally:
        moved.rename(away)
    wait_until(lambda: row(own, target)["available"], 30, "the model works again")
