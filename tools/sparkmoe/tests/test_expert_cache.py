# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The size of the expert cache: a stable scale, a fixed size that loads as it is, and a change while the model runs.

The scale is read from a mixture of experts larger than memory. Its file is sparse: only the header is on the disk, and it never loads.
"""
import os
from pathlib import Path
import struct
import subprocess
import tempfile
import urllib.parse
from types import SimpleNamespace

import pytest

from harness import Manager, NO_WINDOW, generate_fixtures

MIB = 1024 * 1024
WEIGHTS_MIB, EXPERTS_MIB = 2048, 18 * 1024
# The settings that load the small mixture of experts, without the memory settings.
SMALL = dict(mode="explicit", context_mode="manual", ctx_size=256, cache_policy="hybrid", slots=0, io_threads=2,
             inference_threads=2, batch_size=4, ubatch_size=4, parallel=1)
SYSTEM = "The first conversation has this long opening text, so that its state is worth keeping in the cache. "
OTHER_SYSTEM = "Another conversation starts here with a different opening text, and it takes the place of the first. "


def write_sparse_moe(path):
    """A GGUF header with 2 GB of shared weights and 18 GB of experts, 8 of 256 for each token."""
    def text(value):
        data = value.encode()
        return struct.pack("<Q", len(data)) + data

    arch = "qwen3moe"
    values = [("general.architecture", arch), ("general.name", "Sparse MoE")]
    values += [(f"{arch}.{key}", value) for key, value in (
        ("block_count", 36), ("context_length", 32768), ("embedding_length", 2048), ("attention.head_count", 16),
        ("attention.head_count_kv", 4), ("expert_count", 256), ("expert_used_count", 8))]
    tensors = [("token_embd.weight", WEIGHTS_MIB * MIB), ("blk.0.ffn_gate_exps.weight", EXPERTS_MIB * MIB)]
    header = b"GGUF" + struct.pack("<IQQ", 3, len(tensors), len(values))
    for key, value in values:
        header += text(key) + (struct.pack("<I", 8) + text(value) if isinstance(value, str) else struct.pack("<II", 4, value))
    offset = 0
    for name, size in tensors:
        header += text(name) + struct.pack("<IQIQ", 1, size // 4, 0, offset)
        offset += size
    start = (len(header) + 31) // 32 * 32
    path.write_bytes(header)
    if os.name == "nt":
        subprocess.run(["fsutil", "sparse", "setflag", str(path)], check=True, stdout=subprocess.DEVNULL, creationflags=NO_WINDOW)
    # truncate would write every zero on Windows
    with path.open("r+b") as file:
        file.seek(start + offset - 1)
        file.write(b"\0")


@pytest.fixture(scope="module")
def cache(manager):
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05de\u05d8\u05de\u05d5\u05df-", ignore_cleanup_errors=True) as folder:
        root = Path(folder).resolve()
        models = root / "models"
        models.mkdir()
        generate_fixtures(manager.bin_dir, models)
        write_sparse_moe(models / "sparse-moe.gguf")
        instance = Manager(manager.bin_dir, root / "state", root / "manager.log")
        try:
            instance.start(models, models_max=1)
            yield SimpleNamespace(manager=instance, large=instance.model_id_for(models / "sparse-moe.gguf"),
                                  small=instance.model_id_for(models / "test-moe-regression.gguf"))
        finally:
            instance.stop()


def state_of(manager, model):
    return manager.api("GET", "/api/model-profile?" + urllib.parse.urlencode({"model": model}))


def save(manager, model, **changes):
    return manager.api("POST", "/api/model-profile", {"model": model, "profile": changes, "revision": state_of(manager, model)["revision"]})


def reset(manager, model):
    manager.api("DELETE", "/api/model-profile?" + urllib.parse.urlencode({"model": model}))


def engine(manager, model, what):
    return manager.api("GET", f"/sparkmoe/v1/{what}?" + urllib.parse.urlencode({"model": model}))


def chat(manager, model, system=SYSTEM):
    body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": "ABC"}],
            "max_tokens": 4, "temperature": 0, "ignore_eos": True}
    return manager.api("POST", "/v1/chat/completions", body)


def load(manager, model, **changes):
    reset(manager, model)
    save(manager, model, **SMALL, **changes)
    manager.api("POST", "/api/model-apply", {"model": model})
    manager.load(model)


def test_scale_depends_on_the_computer_and_the_model_only(cache):
    reset(cache.manager, cache.large)
    plan = state_of(cache.manager, cache.large)["recommendation"]
    # the experts of one token, up to what this computer holds next to the shared weights and the memory for Windows
    assert plan["cache_min_mib"] == EXPERTS_MIB * 8 / 256
    room = plan["total_ram_mib"] - plan["headroom_mib"] - WEIGHTS_MIB
    assert plan["cache_max_mib"] == max(plan["cache_min_mib"], min(EXPERTS_MIB, room))
    assert plan["cache_min_mib"] <= plan["cache_recommended_mib"] <= plan["cache_max_mib"]
    # a size, an image part or another context does not move it
    save(cache.manager, cache.large, cache_mode="fixed", cache=5120, vision=False, context_mode="manual", ctx_size=4096)
    changed = state_of(cache.manager, cache.large)["recommendation"]
    assert [changed[key] for key in ("cache_min_mib", "cache_max_mib")] == [plan[key] for key in ("cache_min_mib", "cache_max_mib")]


def test_fixed_size_wins_over_the_automatic_memory_plan(cache):
    reset(cache.manager, cache.large)
    automatic = state_of(cache.manager, cache.large)
    assert automatic["profile"]["memory_mode"] == "auto" and automatic["profile"]["cache_mode"] == ""
    fixed = save(cache.manager, cache.large, cache_mode="fixed", cache=5120)
    plan = fixed["recommendation"]
    assert fixed["profile"]["cache"] == plan["cache_mib"] == 5120
    # a chosen size does not shorten the context below the automatic one, except from the large sizes
    assert plan["ctx_size"] >= min(32768, automatic["recommendation"]["ctx_size"])
    # paging stays on for the chosen size, also on a computer that holds every expert
    assert plan["fits_in_ram"] is False
    # more than the free memory: it stays as chosen, and the plan says that memory is limited
    more = save(cache.manager, cache.large, cache=plan["total_ram_mib"])["recommendation"]
    assert more["cache_mib"] == plan["total_ram_mib"] and more["memory_fit"] == "limited"


def test_size_must_be_valid(cache):
    for changes in ({"cache_mode": "large"}, {"cache_mode": "fixed", "cache": 0}):
        body = {"model": cache.large, "profile": changes, "revision": state_of(cache.manager, cache.large)["revision"]}
        assert cache.manager.call("POST", "/api/model-profile", body).status_code == 400


def test_fixed_size_loads_and_stays_while_chats_are_saved(cache):
    load(cache.manager, cache.small, cache_mode="fixed", cache=200)
    config = engine(cache.manager, cache.small, "config")
    assert config["cache_bytes"] == 200 * MIB and config["cache_fixed"] is True
    assert state_of(cache.manager, cache.small)["applied_profile"]["cache"] == 200
    chat(cache.manager, cache.small)
    chat(cache.manager, cache.small, OTHER_SYSTEM)
    paging = engine(cache.manager, cache.small, "paging")
    assert paging["cache_limit_bytes"] == 200 * MIB and paging["resize_failures"] == 0
    # the first conversation is still saved, next to the cache
    usage = chat(cache.manager, cache.small)["usage"]
    assert usage["prompt_tokens_details"]["cached_tokens"] >= 0.9 * usage["prompt_tokens"]


def test_automatic_size_lends_memory_to_saved_chats(cache):
    # a prompt cache of its own size, because the planned one is 0 on a computer with little free memory
    load(cache.manager, cache.small, memory_mode="auto", cache_ram_mib=64)
    before = engine(cache.manager, cache.small, "paging")["cache_limit_bytes"]
    assert before == state_of(cache.manager, cache.small)["applied_profile"]["cache"] * MIB
    assert engine(cache.manager, cache.small, "config")["cache_fixed"] is False
    chat(cache.manager, cache.small)
    chat(cache.manager, cache.small, OTHER_SYSTEM)
    assert engine(cache.manager, cache.small, "paging")["cache_limit_bytes"] == before - 32 * MIB
    # its size can only be fixed by a reload
    response = cache.manager.call("POST", "/api/model-cache", {"model": cache.small, "cache_mib": 100})
    assert response.status_code == 400


def process(manager, model):
    args = next(row for row in manager.api("GET", "/models")["data"] if row["id"] == model)["status"]["args"]
    return args[args.index("--port") + 1]


def test_size_changes_while_the_model_runs(cache):
    load(cache.manager, cache.small, cache_mode="fixed", cache=200)
    loaded = process(cache.manager, cache.small)
    # the size itself works at once. The change to the automatic size needs a load, so it has the sign
    keys = state_of(cache.manager, cache.small)["reload_keys"]
    assert "cache" not in keys and "cache_mode" in keys
    saved = save(cache.manager, cache.small, cache=300)
    assert saved["pending"] is False and saved["applied_profile"]["cache"] == 300
    chat(cache.manager, cache.small)
    chat(cache.manager, cache.small, OTHER_SYSTEM)
    assert engine(cache.manager, cache.small, "paging")["cache_limit_bytes"] == 300 * MIB
    # back to the size of the load
    saved = save(cache.manager, cache.small, cache=200)
    assert saved["pending"] is False and saved["applied_profile"]["cache"] == 200
    chat(cache.manager, cache.small)
    assert engine(cache.manager, cache.small, "paging")["cache_limit_bytes"] == 200 * MIB
    assert process(cache.manager, cache.small) == loaded
    # the size changes also beside a change that waits
    saved = save(cache.manager, cache.small, cache=250, ctx_size=128)
    assert saved["pending"] is True and saved["pending_changes"] == {"ctx_size": 256} and saved["applied_profile"]["cache"] == 250
    save(cache.manager, cache.small, ctx_size=256)
    # a size that was set without saving it waits for its save, and "reload now" puts the saved one back
    assert cache.manager.api("POST", "/api/model-cache", {"model": cache.small, "cache_mib": 300})["pending"] is True
    assert cache.manager.api("POST", "/api/model-apply", {"model": cache.small})["pending"] is False
    chat(cache.manager, cache.small)
    assert engine(cache.manager, cache.small, "paging")["cache_limit_bytes"] == 250 * MIB


def test_automatic_size_is_fixed_only_by_a_load(cache):
    load(cache.manager, cache.small, memory_mode="auto")
    assert save(cache.manager, cache.small, cache_mode="fixed", cache=100)["pending"] is True
    assert "cache" in state_of(cache.manager, cache.small)["reload_keys"]


def test_plan_counts_the_memory_of_the_running_model_as_its_own(cache):
    load(cache.manager, cache.small, cache_mode="fixed", cache=200)
    plan = state_of(cache.manager, cache.small)["recommendation"]
    assert plan["model_memory_mib"] > 0
    free = min(plan["total_ram_mib"], plan["available_ram_mib"] + plan["model_memory_mib"])
    assert plan["memory_budget_mib"] == max(0, free - plan["headroom_mib"] - plan["background_reserve_mib"])
    cache.manager.api("POST", "/models/unload", {"model": cache.small})
    assert state_of(cache.manager, cache.small)["recommendation"]["model_memory_mib"] == 0
