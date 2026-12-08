# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Memory plan of a qwen4exp model (A-01).

The engine reads the rows of the qwen4exp per-layer embedding table from disk through a small cache.
For Qwen4-35B-A3B that table is 11 GB, so the plan must not count it as weights in memory.
"""
from pathlib import Path
import subprocess
import tempfile

import pytest

from harness import EXE, Manager


@pytest.fixture(scope="module")
def qwen_manager(manager):
    with tempfile.TemporaryDirectory(prefix="spark-edge-זיכרון-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        model_dir = root / "models"
        model_dir.mkdir()
        subprocess.run([str(manager.bin_dir / ("test-moe-regression" + EXE)), "--qwen-fixtures-only"], cwd=model_dir,
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        instance = Manager(manager.bin_dir, root / "state", root / "manager.log")
        try:
            instance.start(model_dir, models_max=1)
            yield instance
        finally:
            instance.stop()


def library_row(manager, name):
    return next(row for row in manager.api("GET", "/api/library")["models"] if Path(row["path"]).name == name)


def test_streamed_embedding_table_is_not_resident(qwen_manager):
    qwen = library_row(qwen_manager, "test-qwen38.gguf")["metadata"]
    assert qwen["architecture"] == "qwen4exp"
    assert qwen["streamed_bytes"] > 0
    assert qwen["expert_used_count"] > 0
    # other architectures keep the table with the resident weights
    dense = library_row(qwen_manager, "test-dense-regression.gguf")["metadata"]
    assert dense["streamed_bytes"] == 0


def test_qwen4exp_model_loads_with_the_automatic_plan(qwen_manager):
    model = library_row(qwen_manager, "test-qwen38.gguf")["id"]
    plan = qwen_manager.api("GET", "/api/model-profile?model=" + model)["recommendation"]
    assert plan["cache_mib"] >= plan["expert_floor_mib"]
    qwen_manager.load(model)
    body = {"model": model, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 4, "temperature": 0}
    response = qwen_manager.call("POST", "/v1/chat/completions", body, timeout=120)
    assert response.status_code == 200, response.text


def test_paged_model_keeps_a_large_microbatch(qwen_manager):
    """Expert paging reads each expert once per microbatch, so the plan gives a paged model a large microbatch.
    The hybrid expert cache, the default, lets the active layer use all of its experts, so the engine keeps it."""
    model = library_row(qwen_manager, "test-qwen38.gguf")["id"]
    revision = qwen_manager.api("GET", "/api/model-profile?model=" + model)["revision"]
    qwen_manager.api("POST", "/api/model-profile", {"model": model, "profile": {"mode": "explicit"}, "revision": revision})
    response = qwen_manager.api("GET", "/api/model-profile?model=" + model)
    assert response["profile"]["cache_policy"] == "hybrid"
    assert response["recommendation"]["ubatch_size"] == 512
    qwen_manager.api("POST", "/api/model-apply", {"model": model})
    qwen_manager.load(model)
    config = qwen_manager.api("GET", "/sparkmoe/v1/config?model=" + model)
    assert (config["mode"], config["cache_policy"]) == ("explicit", "hybrid")
    # the engine cuts the microbatch to the batch, which the context limits, and not to the expert slots
    assert config["effective_ubatch_size"] == min(512, config["batch_size"])
