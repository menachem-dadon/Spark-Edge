# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Disk tier of the prompt cache (backlog A-08) and one-slot session routing (A-07).

A saved prompt that leaves RAM, and the conversation of a model that stops, stay on disk.
The next request with the same prefix reads the state back instead of computing it again.
"""
from pathlib import Path
import tempfile
import time

import pytest

from harness import Manager, generate_fixtures, wait_until

# About 160 tokens: disk entries need at least 64, and the fixtures hold 256.
LONG = "Session {} keeps its own context for the disk test. "


def long_system(name):
    return LONG.format(name) * 2


def chat(manager, model, system, turns=("ABC",), max_tokens=4):
    messages = [{"role": "system", "content": system}]
    for i, content in enumerate(turns):
        if i:
            messages.append({"role": "assistant", "content": "OK"})
        messages.append({"role": "user", "content": content})
    body = {"model": model, "messages": messages, "max_tokens": max_tokens, "temperature": 0, "ignore_eos": True}
    response = manager.call("POST", "/v1/chat/completions", body, timeout=120)
    assert response.status_code == 200, response.text
    return response.json()["usage"]


def computed(usage):
    """The prompt tokens that the model computed, not read from a saved state."""
    return usage["prompt_tokens"] - usage["prompt_tokens_details"]["cached_tokens"]


def disk_entries(manager):
    return manager.api("GET", "/api/prompt-disk-cache")["entries"]


def restores(manager):
    """How many times a model read a saved prompt back from disk, from the manager logs."""
    return sum(path.read_text(encoding="utf-8", errors="replace").count("prompt disk cache: restored")
               for path in manager.state_dir.rglob("*.log"))


def wait_restores(manager, count):
    """The model logs come through the router and the manager, so they can arrive after the reply."""
    wait_until(lambda: restores(manager) >= count, 10, f"{count} disk restores in the logs")
    assert restores(manager) == count


@pytest.fixture(scope="module")
def disk_manager(manager, models):
    with tempfile.TemporaryDirectory(prefix="spark-edge-דיסק-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        model_dir = root / "models"
        model_dir.mkdir()
        generate_fixtures(manager.bin_dir, model_dir)
        instance = Manager(manager.bin_dir, root / "state", root / "manager.log")
        try:
            instance.start(model_dir, models_max=1)
            # 1 MiB of RAM holds a few of these prompts, so the older ones leave RAM for the disk
            instance.configure(models.agent, mode="explicit", cache=1, slots=4, io_threads=2, context_mode="manual",
                               memory_mode="manual", inference_threads=2, ctx_size=256, parallel=1,
                               batch_size=64, ubatch_size=64, cache_ram_mib=1)
            instance.load(models.agent)
            yield instance
        finally:
            instance.stop()


def test_prompt_disk_cache_settings(disk_manager):
    config = disk_manager.api("GET", "/api/config")
    assert config["prompt_disk_cache"] is True
    assert config["prompt_disk_cache_gib"] == 16
    response = disk_manager.call("POST", "/api/config", {"prompt_disk_cache_gib": 0})
    assert response.status_code == 400
    usage = disk_manager.api("GET", "/api/prompt-disk-cache")
    assert Path(usage["folder"]) == disk_manager.state_dir / "prompt-cache"
    preset = (disk_manager.state_dir / "model-profiles.ini").read_text(encoding="utf-8")
    assert "prompt-cache-disk = " in preset and "stop-timeout = 30" in preset


def test_conversation_survives_model_unload(disk_manager, models):
    system = long_system("unload")
    first = chat(disk_manager, models.agent, system)
    assert first["prompt_tokens"] >= 100
    before = disk_entries(disk_manager)
    disk_manager.api("POST", "/models/unload", {"model": models.agent})
    wait_until(lambda: disk_manager.model_status(models.agent) == "unloaded", 60, "unload")
    # the model writes its idle slot to disk before it exits
    assert disk_entries(disk_manager) > before
    disk_manager.load(models.agent)
    read_before = restores(disk_manager)
    assert computed(chat(disk_manager, models.agent, system)) <= 2
    wait_restores(disk_manager, read_before + 1)


def test_prompts_evicted_from_memory_come_back_from_disk(disk_manager, models):
    # enough prompts of the size of the entry from the unload test to overflow 1 MiB of RAM
    size = max(path.stat().st_size for path in (disk_manager.state_dir / "prompt-cache").rglob("*.spc"))
    systems = [long_system(f"evict {i}") for i in range(min(40, (1 << 20) // size + 3))]
    before = disk_entries(disk_manager)
    for system in systems:
        assert computed(chat(disk_manager, models.agent, system)) > 100
    # the writer runs in the background; RAM drops the oldest entry first
    wait_until(lambda: disk_entries(disk_manager) >= before + 2, 30, "disk entries")
    time.sleep(1)
    read_before = restores(disk_manager)
    assert computed(chat(disk_manager, models.agent, systems[0])) <= 2
    wait_restores(disk_manager, read_before + 1)


def test_saved_conversations_survive_server_restart(disk_manager, models):
    # this conversation is only in the slot: the manager unloads the model before the restart, so it goes to disk
    system = long_system("restart")
    assert computed(chat(disk_manager, models.agent, system)) > 100
    disk_manager.api("POST", "/api/restart", {})
    wait_until(lambda: disk_manager.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router start")
    disk_manager.load(models.agent)
    read_before = restores(disk_manager)
    assert computed(chat(disk_manager, models.agent, system)) <= 2
    wait_restores(disk_manager, read_before + 1)


def test_two_sessions_alternate_on_one_slot(disk_manager, models):
    """A-07: expert paging allows one slot, so each session returns to its own saved state by its prefix."""
    # one copy of the text: two turns must fit in the 256 tokens of the fixture
    one = LONG.format("one")
    two = LONG.format("two")
    first = {name: chat(disk_manager, models.agent, system) for name, system in (("one", one), ("two", two))}
    for name, system in (("one", one), ("two", two)):
        usage = chat(disk_manager, models.agent, system, ("ABC", "DEF"))
        # the whole first turn comes from the saved state, only the new turn is computed
        assert usage["prompt_tokens_details"]["cached_tokens"] >= first[name]["prompt_tokens"] - 8, name


def test_clear_removes_saved_conversations(disk_manager):
    assert disk_entries(disk_manager) >= 1
    usage = disk_manager.api("POST", "/api/prompt-disk-cache/clear")
    assert usage["entries"] == 0 and usage["used_mib"] == 0
