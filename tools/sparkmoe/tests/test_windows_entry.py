# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""What Windows asks of a running Spark Edge (wave UI-10): a model file, the Explorer menu, the jump list and spark-edge:// links.
Each request waits behind a token that opens once, and a second start of the program hands its request over and ends."""
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

import pytest

from harness import EXE, NO_WINDOW, Manager, generate_fixtures, wait_until

DENSE = "test-dense-regression"


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05db\u05e0\u05d9\u05e1\u05d5\u05ea-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models, outside, downloads = root / "models", root / "outside folder", root / "downloads"
        for path in (models, outside, downloads):
            path.mkdir()
        generate_fixtures(bin_dir_option, models)
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log", {"SPARKMOE_DOWNLOADS_DIR": str(downloads)})
        instance.models, instance.outside = models, outside
        try:
            instance.start(models, models_max=1)
            yield instance
        finally:
            instance.stop()


def ask(manager, action, **values):
    return manager.api("POST", "/api/open", {"action": action, **values})


def take(manager, route):
    token = re.fullmatch(r"/#/open/([0-9a-f]{32})", route).group(1)
    answer = manager.api("POST", "/api/open/take", {"token": token})
    assert manager.call("POST", "/api/open/take", {"token": token}).status_code == 404, "a token opens once"
    return answer


def names(manager):
    return {Path(model["path"]).name: model["id"] for model in manager.api("GET", "/api/library")["models"]}


def copy_model(manager, name):
    target = manager.outside / name
    shutil.copyfile(manager.models / f"{DENSE}.gguf", target)
    return target


def test_plain_requests_open_a_screen(own):
    assert own.api("POST", "/api/open", {}) == {"ok": True}
    assert ask(own, "new-chat")["route"] == "/#/chat"
    assert ask(own, "link", url="spark-edge://settings/keys")["route"] == "/#/settings/keys"
    assert ask(own, "link", url="spark-edge://open/anything") == {"ok": True}
    assert own.call("POST", "/api/open", {"action": "delete"}).status_code == 400
    assert own.call("POST", "/api/open", {"action": "file", "path": "relative.gguf"}).status_code == 400
    assert own.call("POST", "/api/open", data=b"{").status_code == 400
    assert own.call("POST", "/api/open", {"action": "new-chat"}, headers={"Origin": "https://example.com"}).status_code == 403
    assert own.call("POST", "/api/open/take", {"token": ""}).status_code == 404


def test_a_model_of_the_jump_list(own):
    assert take(own, ask(own, "model", id=DENSE)["route"]) == {"kind": "model", "id": DENSE, "known": True}
    assert take(own, ask(own, "model", id="gone")["route"])["known"] is False


def test_opening_a_file_does_not_add_it(own):
    target = copy_model(own, "opened \u05de\u05d5\u05d3\u05dc.gguf")
    before = names(own)
    answer = take(own, ask(own, "file", path=str(target))["route"])
    assert answer["problem"] is None and answer["known"] is None and answer["filename"] == target.name
    assert answer["model"]["metadata"]["architecture"] and answer["model"]["size_bytes"] == target.stat().st_size
    assert names(own) == before
    known = take(own, ask(own, "file", path=str(own.models / f"{DENSE}.gguf"))["route"])
    assert known["known"] == DENSE

    broken = own.outside / "broken.gguf"
    broken.write_bytes(b"not a model")
    projector = copy_model(own, "mmproj-model.gguf")
    # A damaged file still gets a row, with the reason in it.
    damaged = take(own, ask(own, "file", path=str(broken))["route"])
    assert damaged["problem"] or damaged["model"]["error"]
    assert take(own, ask(own, "file", path=str(projector))["route"])["problem"] == "projector"
    assert take(own, ask(own, "file", path=str(own.outside / "gone.gguf"))["route"])["problem"] == "missing"


def test_a_later_part_stands_for_the_whole_model(own):
    parts = sorted(own.models.rglob("*-of-*.gguf"))
    assert len(parts) > 1
    answer = take(own, ask(own, "file", path=str(parts[-1]))["route"])
    assert answer["problem"] is None and answer["known"] and "-00001-of-" in answer["path"]


def test_adding_from_explorer(own):
    first, second = copy_model(own, "added one.gguf"), copy_model(own, "added two.gguf")
    one, two = (ask(own, "add", path=str(path))["route"] for path in (first, second))
    # Both are in the library before any window opened, and also when only the last one opens.
    ids = names(own)
    assert {first.name, second.name} <= set(ids)
    answer = take(own, two)
    assert (answer["kind"], answer["filename"], answer["problem"], answer["id"]) == ("added", second.name, None, ids[second.name])
    assert take(own, one)["id"] == ids[first.name]
    projector = copy_model(own, "mmproj-added.gguf")
    assert take(own, ask(own, "add", path=str(projector))["route"])["problem"] == "projector"
    assert projector.name not in names(own)


@pytest.mark.skipif(os.name != "nt", reason="a second start hands its request over only on Windows")
def test_a_second_start_hands_its_request_over(own):
    target = copy_model(own, "from a second start.gguf")
    env = {**os.environ, "SPARKMOE_NO_BROWSER": "1", "SPARKMOE_NO_TRAY": "1", "SPARKMOE_DATA_DIR": str(own.state_dir), "SPARKMOE_MANAGER_PORT": str(own.port)}
    # The path is relative to the folder of the program that starts it.
    result = subprocess.run([str(own.bin_dir / ("SparkMoE" + EXE)), "--add", target.name], cwd=own.outside, env=env, timeout=60, creationflags=NO_WINDOW)
    assert result.returncode == 0
    wait_until(lambda: target.name in names(own), 10, "the model of the second start")


def test_settings_of_the_quick_question_and_the_notices(own):
    current = own.api("GET", "/api/application")
    assert current["notifications"] is True and current["quick_ask_keys"] == "Ctrl+Shift+Space"
    # No icon next to the clock in tests, so nothing listens to the shortcut.
    assert current["quick_ask_state"] == "unavailable"
    assert "recent_models" not in current
    saved = own.api("POST", "/api/application", {"notifications": False, "quick_ask_keys": "alt+ctrl+q"})
    assert saved["notifications"] is False and saved["quick_ask_keys"] == "Ctrl+Alt+Q"
    for wrong in ("Space", "Shift+A", 5):
        assert own.call("POST", "/api/application", {"quick_ask_keys": wrong}).status_code == 400
    assert own.api("POST", "/api/application", {"quick_ask_keys": ""})["quick_ask_keys"] == ""
    exported = json.loads(Path(own.api("POST", "/api/settings/export", {})["path"]).read_text(encoding="utf-8"))
    assert exported["application"]["notifications"] is False and exported["application"]["quick_ask_keys"] == ""
    own.api("POST", "/api/settings/reset", {"confirm": "reset"})
    current = own.api("GET", "/api/application")
    assert current["notifications"] is True and current["quick_ask_keys"] == "Ctrl+Shift+Space"
