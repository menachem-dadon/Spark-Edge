# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Model settings of a vision model: load it without its mmproj, and limit the tokens of one image.

The fixture model sits in a folder with a placeholder mmproj that the engine cannot load,
so a model that loads proves that the settings left the mmproj out.
"""
import os
from pathlib import Path
import shutil
import tempfile
import urllib.parse
from types import SimpleNamespace

import pytest

from harness import Manager, generate_fixtures, wait_until

MIB = 1024 * 1024
# The settings that load the dense fixture, as in conftest.py.
LOADABLE = dict(mode="off", context_mode="manual", memory_mode="manual", inference_threads=2, ctx_size=256, parallel=1,
                batch_size=64, ubatch_size=64, context_shift=True)


@pytest.fixture(scope="module")
def vision(manager):
    with tempfile.TemporaryDirectory(prefix="spark-edge-ראייה-", ignore_cleanup_errors=True) as folder:
        # the library keeps long paths, and the temporary folder can come as a short 8.3 path
        root = Path(folder).resolve()
        model_dir = root / "models"
        model_dir.mkdir()
        generate_fixtures(manager.bin_dir, model_dir)
        model_folder = model_dir / "vision-fixture"
        model_folder.mkdir()
        shutil.copyfile(model_dir / "test-dense-regression.gguf", model_folder / "vision-fixture.gguf")
        projector = model_folder / "mmproj-placeholder.gguf"
        projector.write_bytes(b"GGUF" + bytes(2 * MIB - 4))
        instance = Manager(manager.bin_dir, root / "state", root / "manager.log")
        try:
            instance.start(model_dir, models_max=1)
            yield SimpleNamespace(manager=instance, projector=projector,
                                  model=instance.model_id_for(model_folder / "vision-fixture.gguf"),
                                  text_model=instance.model_id_for(model_dir / "test-dense-regression.gguf"))
        finally:
            instance.stop()


def profile_response(manager, model):
    return manager.api("GET", "/api/model-profile?" + urllib.parse.urlencode({"model": model}))


def preset_section(manager, model):
    """The lines of the generated preset under the section of one model."""
    lines, inside = [], False
    for line in (manager.state_dir / "model-profiles.ini").read_text(encoding="utf-8").splitlines():
        if line.startswith("["):
            inside = line == f"[{model}]"
        elif inside:
            lines.append(line)
    assert lines, f"no preset section for {model}"
    return lines


def preset_value(manager, model, key):
    for line in preset_section(manager, model):
        name, _, value = line.partition(" = ")
        if name == key:
            return value
    return None


def restart(manager):
    """A restart applies the saved settings of every model to the preset."""
    manager.api("POST", "/api/restart", {})
    wait_until(lambda: manager.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router restart")


def test_vision_model_reports_its_projector(vision):
    response = profile_response(vision.manager, vision.model)
    assert response["profile"]["vision"] is True
    # 256 tokens for each image by default: enough detail for text in a picture, and a short prompt.
    assert response["profile"]["image_max_tokens"] == 256
    assert response["recommendation"]["supports_vision"] is True
    # the mmproj loads whole into RAM, so the memory plan counts it
    assert response["recommendation"]["projector_mib"] == 2
    text = profile_response(vision.manager, vision.text_model)["recommendation"]
    assert (text["supports_vision"], text["projector_mib"]) == (False, 0)
    projector = preset_value(vision.manager, vision.model, "mmproj")
    assert projector and os.path.normcase(projector) == os.path.normcase(str(vision.projector.resolve()))
    assert preset_value(vision.manager, vision.model, "image-max-tokens") == "256"


def test_memory_plan_counts_the_projector_once(vision):
    """The library adds the mmproj to the weights that stay in memory, so the plan must not add it again."""
    with_vision = profile_response(vision.manager, vision.model)["recommendation"]
    vision.manager.configure(vision.model, vision=False)
    without = profile_response(vision.manager, vision.model)["recommendation"]
    vision.manager.configure(vision.model, vision=True)
    text = profile_response(vision.manager, vision.text_model)["recommendation"]
    assert with_vision["resident_mib"] == text["resident_mib"] + 2
    assert without["resident_mib"] == text["resident_mib"]


def test_invalid_image_token_limit_is_rejected(vision):
    current = profile_response(vision.manager, vision.model)
    for value in (8, 16385, -1):
        body = {"model": vision.model, "profile": {**current["profile"], "image_max_tokens": value}, "revision": current["revision"]}
        response = vision.manager.call("POST", "/api/model-profile", body)
        assert response.status_code == 400, (value, response.text)


def test_image_token_limit_reaches_the_engine(vision):
    vision.manager.configure(vision.model, image_max_tokens=512)
    restart(vision.manager)
    lines = preset_section(vision.manager, vision.model)
    assert lines.index("image-max-tokens = 512") == lines.index(next(line for line in lines if line.startswith("mmproj = "))) + 1
    # 0 leaves the limit to the engine.
    vision.manager.configure(vision.model, image_max_tokens=0)
    restart(vision.manager)
    assert preset_value(vision.manager, vision.model, "image-max-tokens") is None


def test_model_loads_without_its_vision_component(vision):
    vision.manager.configure(vision.model, vision=False, image_max_tokens=256, **LOADABLE)
    vision.manager.load(vision.model)
    assert preset_value(vision.manager, vision.model, "mmproj") is None
    assert preset_value(vision.manager, vision.model, "image-max-tokens") is None
    assert profile_response(vision.manager, vision.model)["recommendation"]["projector_mib"] == 0
    body = {"model": vision.model, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 4, "temperature": 0}
    response = vision.manager.call("POST", "/v1/chat/completions", body, timeout=120)
    assert response.status_code == 200, response.text
