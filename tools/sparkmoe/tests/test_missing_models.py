# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""A model whose file was deleted leaves the library; one whose folder or drive is away waits for it; a file that comes back gets its settings."""
import shutil
import tempfile
import time
from pathlib import Path

import pytest

from harness import Manager, generate_fixtures, wait_until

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
