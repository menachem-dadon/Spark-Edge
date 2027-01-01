# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""API contract of the Spark Edge manager port (backlog Q-02).

Tests without a marker pin current behavior. Tests marked with `target` pin the contract of
docs/UPGRADE_MASTER_PLAN_HE.md that is not implemented yet. They are strict expected failures:
when the backlog item in the reason lands, they pass, pytest reports XPASS as a failure,
and the marker must be removed.
"""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import ctypes
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.parse

import pytest
import requests

from harness import Manager, generate_fixtures, parse_sse, sse_events, wait_until

SYSTEM = "You are a contract test agent. Answer briefly. " * 2
OTHER_SYSTEM = "Write a short title for this chat. Use few words. " * 2
TOO_LONG = "ABC " * 1000
ANTHROPIC_HEADERS = {"x-api-key": "sparkmoe-local", "anthropic-version": "2023-06-01"}
BACKGROUND = {"X-Spark-Priority": "background"}
BACKGROUND_ALIAS = "spark-edge-background"


def target(item, reason):
    return pytest.mark.xfail(strict=True, raises=AssertionError, reason=f"{item}: {reason}")


def chat(manager, model, content="ABC", system=SYSTEM, max_tokens=4, timeout=120, **extra):
    body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}],
            "max_tokens": max_tokens, "temperature": 0, "ignore_eos": True, **extra}
    return manager.call("POST", "/v1/chat/completions", body, timeout=timeout, stream=bool(extra.get("stream")))


def background_chat(manager, model, content="ABC", headers=BACKGROUND):
    """A small title request: the model that answered is in the response."""
    body = {"model": model, "messages": [{"role": "user", "content": content}], "max_tokens": 4}
    response = manager.call("POST", "/v1/chat/completions", body, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["model"]


def comments(lines):
    return [line.decode("utf-8") for line in lines if line.startswith(b":")]


def messages(manager, model, content="ABC", max_tokens=4, **extra):
    body = {"model": model, "system": SYSTEM, "messages": [{"role": "user", "content": content}],
            "max_tokens": max_tokens, "temperature": 0, **extra}
    return manager.call("POST", "/v1/messages", body, headers=ANTHROPIC_HEADERS, stream=bool(extra.get("stream")))


def body_of(response):
    try:
        return response.json()
    except ValueError:
        return {}


def cached_ratio(usage):
    return usage["prompt_tokens_details"]["cached_tokens"] / usage["prompt_tokens"]


def for_model(route, model):
    return route + "?" + urllib.parse.urlencode({"model": model})


def engine_config(manager, model):
    return manager.api("GET", for_model("/sparkmoe/v1/config", model))


def save_profile(manager, model, **changes):
    """Save only these fields, as the settings screen does, so the other fields keep following the defaults."""
    revision = manager.api("GET", for_model("/api/model-profile", model))["revision"]
    manager.api("POST", "/api/model-profile", {"model": model, "profile": changes, "revision": revision})


def tokens_for(manager, model, seconds):
    rate = chat(manager, model, max_tokens=256).json()["timings"]["predicted_per_second"]
    return int(rate * seconds)


@contextmanager
def busy(manager, model, seconds):
    """Keep one non-streaming request running on `model` for about `seconds`."""
    tokens = tokens_for(manager, model, seconds)
    with ThreadPoolExecutor(1) as pool:
        future = pool.submit(chat, manager, model, max_tokens=tokens, timeout=seconds * 20 + 60)
        deadline = time.monotonic() + 10
        while manager.api("GET", "/api/status")["active_requests"] == 0:
            assert time.monotonic() < deadline, "the long request did not start"
            time.sleep(0.05)
        yield future
        assert future.result().status_code == 200


@contextmanager
def keepalive(manager, seconds):
    manager.api("POST", "/api/application", {"keepalive_seconds": seconds})
    try:
        yield
    finally:
        manager.api("POST", "/api/application", {"keepalive_seconds": 30})


# Current behavior: these must keep passing.

def test_models_list(manager, models):
    listed = {model["id"]: model for model in manager.api("GET", "/v1/models")["data"]}
    assert {models.agent, models.load} <= set(listed)
    for model in listed.values():
        assert model["object"] == "model" and isinstance(model["created"], int) and model["owned_by"]
        assert "/" not in model["id"] and "\\" not in model["id"]


def test_openai_chat(manager, models):
    response = chat(manager, models.agent)
    assert response.status_code == 200, response.text
    assert not response.content.startswith(b" "), "keepalive started before its delay"
    body = response.json()
    assert body["object"] == "chat.completion" and body["model"] == models.agent
    choice = body["choices"][0]
    assert choice["message"]["role"] == "assistant" and choice["message"]["content"]
    assert choice["finish_reason"] == "length"
    usage = body["usage"]
    assert usage["completion_tokens"] == 4
    assert usage["total_tokens"] == usage["prompt_tokens"] + usage["completion_tokens"]


def test_openai_chat_stream(manager, models):
    response = chat(manager, models.agent, stream=True, stream_options={"include_usage": True})
    assert response.status_code == 200, response.text
    assert response.headers["Content-Type"].startswith("text/event-stream")
    events = [data for _, data in sse_events(response)]
    assert events[-1] == "[DONE]"
    chunks = events[:-1]
    assert all(chunk["object"] == "chat.completion.chunk" for chunk in chunks)
    assert "".join(choice["delta"].get("content") or "" for chunk in chunks for choice in chunk["choices"])
    assert chunks[-1]["usage"]["completion_tokens"] == 4


def test_anthropic_messages(manager, models):
    response = messages(manager, models.agent)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["type"] == "message" and body["role"] == "assistant"
    assert body["content"] and body["content"][0]["type"] == "text"
    assert body["stop_reason"] in ("max_tokens", "end_turn")
    assert body["usage"]["output_tokens"] > 0


def test_anthropic_stream_event_order(manager, models):
    response = messages(manager, models.agent, stream=True)
    assert response.status_code == 200, response.text
    events = sse_events(response)
    names = [name for name, _ in events]
    assert names[0] == "message_start" and names[-1] == "message_stop"
    assert names.index("content_block_start") < names.index("content_block_delta") < names.index("content_block_stop")
    assert names.index("content_block_stop") < names.index("message_delta") < names.index("message_stop")
    assert all(data["type"] == name for name, data in events)


def test_openai_responses(manager, models):
    response = manager.call("POST", "/v1/responses", {"model": models.agent, "input": "ABC", "max_output_tokens": 4, "temperature": 0})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["object"] == "response" and body["status"] == "completed"
    assert body["output"][0]["content"][0]["type"] == "output_text"


def test_invalid_json_is_client_error(manager):
    response = manager.call("POST", "/v1/chat/completions", data=b"{not json")
    assert response.status_code == 400
    assert response.json()["error"]["type"] == "invalid_request_error"


def test_context_exceeded_is_client_error(manager, models):
    for stream in (False, True):
        for response in (chat(manager, models.agent, content=TOO_LONG, stream=stream), messages(manager, models.agent, content=TOO_LONG, stream=stream)):
            assert response.status_code == 400, response.text


def test_repeated_prompt_hits_cache(manager, models):
    chat(manager, models.agent)
    second = chat(manager, models.agent).json()
    assert cached_ratio(second["usage"]) >= 0.9


def test_anthropic_reports_cache_reads(manager, models):
    messages(manager, models.agent)
    usage = messages(manager, models.agent).json()["usage"]
    assert usage["cache_read_input_tokens"] / (usage["cache_read_input_tokens"] + usage["input_tokens"]) >= 0.9


def test_management_responsive_during_long_request(manager, models):
    with busy(manager, models.load, 4) as long_request:
        for route in ("/api/status", "/v1/models", "/api/library"):
            assert manager.call("GET", route, timeout=30).status_code == 200
            assert not long_request.done(), f"{route} answered only after the long request ended"


def test_restart_refused_during_request(manager, models):
    with busy(manager, models.load, 4) as long_request:
        response = manager.call("POST", "/api/restart", {})
        assert response.status_code == 409, response.text
        assert not long_request.done()


def test_unload_idle_model_during_other_request(manager, models):
    with busy(manager, models.load, 8) as long_request:
        refused = manager.call("POST", "/models/unload", {"model": models.load})
        assert refused.status_code == 409 and body_of(refused)["error"]["code"] == "model_busy"
        assert manager.call("POST", "/models/unload", {"model": models.agent}).status_code == 200
        assert manager.model_status(models.agent) == "unloaded"
        # The router loads the model again for the next request.
        assert chat(manager, models.agent).status_code == 200
        # Loading by hand needs no idle server while the model's settings are already applied.
        assert manager.call("POST", "/models/unload", {"model": models.agent}).status_code == 200
        loaded = manager.call("POST", "/models/load", {"model": models.agent})
        assert loaded.status_code == 200, loaded.text
        assert not long_request.done(), "unloading or loading one model waited for a request to another"
    manager.load(models.agent)


def test_keepalive_while_new_settings_wait(manager, models):
    # A running model keeps its applied settings until its next load. Loading one with new settings reloads the presets, which restarts running models, so the request waits for the other requests first; keepalive covers that wait.
    try:
        with keepalive(manager, 1), busy(manager, models.load, 6) as long_request:
            assert manager.call("POST", "/models/unload", {"model": models.agent}).status_code == 200
            manager.configure(models.agent, batch_size=8)
            response = chat(manager, models.agent, stream=True)
            assert response.status_code == 200
            assert not long_request.done(), "nothing was sent while the request waited for the other one"
            lines = list(response.iter_lines())
    finally:
        manager.configure(models.agent, batch_size=4)
        manager.load(models.agent)
    # the comments tell what the request waits for (A-06)
    assert comments(lines)[0] == f": spark-edge status=waiting model={models.agent}"
    events = [data for _, data in parse_sse(lines)]
    assert events[-1] == "[DONE]" and len(events) > 1


def test_keepalive_non_streaming(manager, models):
    tokens = tokens_for(manager, models.load, 3)
    with keepalive(manager, 1):
        response = chat(manager, models.load, max_tokens=tokens)
    assert response.status_code == 200
    assert response.content.startswith(b" ")
    assert response.json()["usage"]["completion_tokens"] == tokens


def test_keepalive_streaming_while_queued(manager, models):
    with keepalive(manager, 1), busy(manager, models.load, 4):
        response = chat(manager, models.load, stream=True)
        assert response.status_code == 200
        lines = list(response.iter_lines())
    assert lines[0] == f": spark-edge status=queued model={models.load}".encode(), "no keepalive comment while the request waited for a slot"
    events = [data for _, data in parse_sse(lines)]
    assert events[-1] == "[DONE]" and len(events) > 1


def test_errors_carry_spark_edge_code(manager):
    response = chat(manager, "no-such-model")
    assert "Retry-After" not in response.headers
    error = body_of(response)["error"]
    assert error["spark_edge_code"] == "SE-REQ-MODEL-NOT-FOUND" and error["type"] == "invalid_request_error"


def preview(manager, connector, model):
    return manager.api("POST", "/api/connections/preview", {"connector": connector, "model_id": model, "experimental": True})


def test_claude_code_preview_targets_manager(manager, models):
    environment = preview(manager, "claude-code", models.agent)["environment"]
    assert environment["ANTHROPIC_BASE_URL"] == manager.base
    assert environment["ANTHROPIC_DEFAULT_SONNET_MODEL"] == models.agent


# Error envelopes (E-02) and per-model locking (R-01).

def test_unknown_model_openai(manager):
    response = chat(manager, "no-such-model")
    assert response.status_code == 404
    assert body_of(response).get("error", {}).get("code") == "model_not_found"


def test_unknown_model_anthropic(manager):
    response = messages(manager, "no-such-model")
    assert response.status_code == 404
    body = body_of(response)
    assert body.get("type") == "error" and body.get("error", {}).get("type") == "not_found_error"


def test_invalid_json_anthropic(manager):
    response = manager.call("POST", "/v1/messages", data=b"{not json", headers=ANTHROPIC_HEADERS)
    assert response.status_code == 400
    body = body_of(response)
    assert body.get("type") == "error" and body.get("error", {}).get("type") == "invalid_request_error"


def test_context_exceeded_openai_code(manager, models):
    error = body_of(chat(manager, models.agent, content=TOO_LONG)).get("error", {})
    assert error.get("type") == "invalid_request_error" and error.get("code") == "context_length_exceeded"


def test_context_exceeded_anthropic(manager, models):
    body = body_of(messages(manager, models.agent, content=TOO_LONG))
    assert body.get("type") == "error" and body.get("error", {}).get("type") == "invalid_request_error"
    # Claude Code compacts the conversation when it sees this message.
    assert body["error"]["message"].startswith("prompt is too long: ")


def test_long_request_does_not_block_other_model(manager, models):
    with busy(manager, models.load, 6) as long_request:
        started = time.monotonic()
        response = chat(manager, models.agent)
        elapsed = time.monotonic() - started
        blocked = long_request.done()
    assert response.status_code == 200
    assert not blocked, f"the request to the other model waited {elapsed:.1f} s, until the long request ended"


# Defaults for chat and agents (wave 2: A-01, A-02, A-03, P-03).

def test_agent_prompt_survives_background_request(manager, models):
    """A request with another prompt, such as a title, moves the agent prompt to the prompt cache instead of dropping it."""
    chat(manager, models.agent)
    chat(manager, models.agent, system=OTHER_SYSTEM)
    usage = chat(manager, models.agent).json()["usage"]
    assert cached_ratio(usage) >= 0.9


def test_chat_and_agent_defaults_reach_the_engine(manager, models):
    config = engine_config(manager, models.agent)
    assert config["context_shift"] is False
    assert config["ctx_checkpoints"] == 32
    # This model has a fixed expert cache, so saved prompts get the memory that is free next to it, up to the default.
    state = manager.api("GET", for_model("/api/model-profile", models.agent))
    assert state["profile"]["cache_ram_mib"] == 8192
    assert config["cache_ram_mib"] == state["applied_profile"]["cache_ram_mib"] and 256 <= config["cache_ram_mib"] <= 8192
    assert config["cache_reuse"] == 256
    assert (config["cache_type_k"], config["cache_type_v"]) == ("f16", "f16")


def test_profile_answer_has_the_defaults(manager, models):
    """The settings of the model as they are when nobody changed them, for the arrow back of each setting."""
    state = manager.api("GET", for_model("/api/model-profile", models.agent))
    assert set(state["defaults"]) == set(state["profile"])
    assert state["is_override"] and state["profile"]["ctx_size"] != state["defaults"]["ctx_size"]


def test_speed_script_reports_with_provenance(manager, models, tmp_path):
    """scripts/measure-speed.py (P-01), on sizes that fit the 256-token fixtures."""
    output = tmp_path / "speed.json"
    script = Path(__file__).resolve().parents[3] / "scripts" / "measure-speed.py"
    run = subprocess.run([sys.executable, str(script), "--base-url", manager.base, "--model", models.agent, "--repeat", "2",
                          "--pp", "8", "--tg", "8", "--agent-prefix", "10", "--output", str(output)],
                         timeout=300, capture_output=True, text=True)
    assert run.returncode == 0, run.stderr
    report = json.loads(output.read_text(encoding="utf-8"))
    assert report["schema"] == "spark-edge-speed/1"
    assert report["provenance"]["upstream_commit"] and report["provenance"]["engine_settings"]["context_shift"] is False
    results = report["results"]
    assert results["pp8"]["prompt_per_second"]["median"] > 0 and len(results["pp8"]["runs"]) == 2
    assert results["tg8"]["generation_per_second"]["median"] > 0
    assert results["warm8"]["cached_ratio"]["median"] >= 0.5
    # the background request does not push the agent prefix out of the cache (A-02)
    assert results["agent"]["after_background_cached_ratio"]["median"] >= 0.5


def test_api_requests_reach_the_engine_as_they_came(manager, models):
    """The chat screen adds the time and short instructions to its own requests. A client of the API gets nothing it did not send:
    the engine reads the same number of tokens with and without the manager in the middle."""
    engine = f"http://127.0.0.1:{manager.router_port}"
    question = [{"role": "user", "content": "ABC"}]
    limits = {"model": models.agent, "max_tokens": 1, "temperature": 0}

    def tokens(base, route, body, headers=None):
        response = requests.post(base + route, json={**limits, **body}, headers=headers, timeout=120)
        assert response.status_code == 200, response.text
        usage = response.json()["usage"]
        return usage["prompt_tokens"] if "prompt_tokens" in usage else usage["input_tokens"] + usage.get("cache_read_input_tokens", 0)

    for messages in (question, [{"role": "system", "content": SYSTEM}, *question]):
        sent = tokens(manager.base, "/v1/chat/completions", {"messages": messages})
        assert sent == tokens(engine, "/v1/chat/completions", {"messages": messages})
    assert tokens(manager.base, "/v1/messages", {"messages": question}, ANTHROPIC_HEADERS) == tokens(engine, "/v1/messages", {"messages": question}, ANTHROPIC_HEADERS)
    assert tokens(manager.base, "/v1/responses", {"input": "ABC"}) == tokens(engine, "/v1/responses", {"input": "ABC"})


def test_the_chat_choice_of_a_model_is_kept(manager, models):
    """Whether the chat screen adds the time and its instructions for this model (automatic, always, never)."""
    profile = lambda: manager.api("GET", for_model("/api/model-profile", models.load))["profile"]
    assert profile()["chat_context"] == "auto"
    save_profile(manager, models.load, chat_context="off")
    assert profile()["chat_context"] == "off"
    with pytest.raises(RuntimeError, match="HTTP 400"):
        save_profile(manager, models.load, chat_context="sometimes")
    save_profile(manager, models.load, chat_context="auto")


def test_settings_reject_invalid_cache_reuse(manager, models):
    revision = manager.api("GET", for_model("/api/model-profile", models.agent))["revision"]
    response = manager.call("POST", "/api/model-profile", {"model": models.agent, "profile": {"cache_reuse": -1}, "revision": revision})
    assert response.status_code == 400


def test_power_saving_on_battery_is_off_by_default(manager):
    power = manager.api("GET", "/api/status")["power"]
    assert power["saving_on_battery"] is False and power["saving"] is False
    assert isinstance(power["on_battery"], bool)
    assert manager.api("GET", "/api/application")["power_saving_on_battery"] is False
    assert manager.call("POST", "/api/application", {"power_saving_on_battery": "yes"}).status_code == 400
    manager.api("POST", "/api/application", {"power_saving_on_battery": True})
    try:
        assert manager.api("GET", "/api/status")["power"]["saving_on_battery"] is True
    finally:
        manager.api("POST", "/api/application", {"power_saving_on_battery": False})


@pytest.mark.skipif(os.name != "nt" or sys.getwindowsversion().build < 22000,
                    reason="Windows reports power throttling (EcoQoS) from Windows 11")
def test_engine_runs_at_full_speed(manager):
    """Windows must not slow the model server down in the background (EcoQoS): its throttling is turned off explicitly."""

    class Throttling(ctypes.Structure):
        _fields_ = [("version", ctypes.c_ulong), ("control_mask", ctypes.c_ulong), ("state_mask", ctypes.c_ulong)]

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.OpenProcess.restype = ctypes.c_void_p
    process_query_information, process_power_throttling, execution_speed = 0x0400, 4, 1
    handle = kernel32.OpenProcess(process_query_information, False, manager.api("GET", "/api/status")["pid"])
    assert handle, ctypes.get_last_error()
    try:
        state = Throttling(1, 0, 0)

        def query():
            return kernel32.GetProcessInformation(ctypes.c_void_p(handle), process_power_throttling, ctypes.byref(state), ctypes.sizeof(state))

        assert query(), ctypes.get_last_error()
        wait_until(lambda: query() and state.control_mask & execution_speed and not state.state_mask & execution_speed, 5,
                   "the model server opts out of power throttling")
    finally:
        kernel32.CloseHandle(ctypes.c_void_p(handle))


def load_saved_profile(manager, config, model):
    """Start a manager on a saved configuration. Returns the profile of the model and the configuration it saves."""
    with tempfile.TemporaryDirectory(prefix="spark-edge-migration-", ignore_cleanup_errors=True) as folder:
        state = Path(folder) / "state"
        state.mkdir()
        (state / "config.json").write_text(json.dumps(config), encoding="utf-8")
        (Path(folder) / "models").mkdir()
        old_manager = Manager(manager.bin_dir, state, Path(folder) / "manager.log")
        try:
            old_manager.start(Path(folder) / "models")
            profile = old_manager.api("GET", for_model("/api/model-profile", model))["profile"]
        finally:
            old_manager.stop()
        return profile, json.loads((state / "config.json").read_text(encoding="utf-8"))


def test_old_defaults_move_to_new_defaults(manager, models):
    """Settings saved by 0.5 hold the old defaults in every field: values left at them follow the new defaults, other values stay."""
    model = "migrated-model"
    old = {"ctx_checkpoints": 4, "cache_ram_mib": 0, "context_shift": True, "cache_policy": "lru", "ubatch_size": 128}
    config = {"version": 2, "revision": 1, "default_profile": {**old, "ctx_size": 8192},
              "profiles": {model: {**old, "cache_ram_mib": 512}}, "application": {"locale": "en"}}
    profile, saved = load_saved_profile(manager, config, model)
    assert (profile["ctx_checkpoints"], profile["context_shift"], profile["ctx_size"]) == (32, False, 8192)
    assert profile["cache_ram_mib"] == 512
    assert profile["cache_policy"] == "hybrid"
    assert profile["ubatch_size"] == 512
    assert saved["defaults_revision"] == 5


def test_migration_keeps_values_set_after_their_default_changed(manager, models):
    """Settings of revision 2 already use the revision 2 defaults, so 4 checkpoints there is a choice of the user."""
    model = "migrated-model"
    config = {"version": 2, "revision": 1, "defaults_revision": 2, "default_profile": {"cache_policy": "lru"},
              "profiles": {model: {"ctx_checkpoints": 4, "cache_policy": "lru"}}, "application": {"locale": "en"}}
    profile, saved = load_saved_profile(manager, config, model)
    assert (profile["ctx_checkpoints"], profile["cache_policy"]) == (4, "hybrid")
    assert saved["defaults_revision"] == 5


def test_old_microbatch_default_moves_to_512(manager, models):
    """Settings of revision 3 hold the old microbatch default of 128. A smaller saved batch caps the new default, so the settings stay valid."""
    model = "migrated-model"
    small = "small-batch-model"
    config = {"version": 2, "revision": 1, "defaults_revision": 3, "default_profile": {"ubatch_size": 128, "batch_size": 1024},
              "profiles": {model: {"ubatch_size": 128}, small: {"ubatch_size": 128, "batch_size": 256}},
              "application": {"locale": "en"}}
    profile, saved = load_saved_profile(manager, config, model)
    assert profile["ubatch_size"] == 512
    assert saved["defaults_revision"] == 5
    assert saved["default_profile"]["ubatch_size"] == 512
    assert saved["profiles"][small]["ubatch_size"] == 256


def test_revision_5_defaults_image_tokens_and_engine_priority(manager, models):
    """Revision 5 (wave UI-8.1): 256 tokens for an image, a high engine priority, and X keeps running in the notification area.
    Old defaults move, choices made after them stay."""
    model = "migrated-model"
    config = {"version": 2, "revision": 1, "defaults_revision": 4, "default_profile": {"image_max_tokens": 0},
              "profiles": {model: {"image_max_tokens": 0}}, "application": {"locale": "en", "process_priority": "normal", "background_mode": False}}
    profile, saved = load_saved_profile(manager, config, model)
    assert profile["image_max_tokens"] == 256
    assert saved["defaults_revision"] == 5
    assert saved["application"]["process_priority"] == "high"
    # X keeps Spark Edge running in the notification area
    assert saved["application"]["background_mode"] is True
    config = {"version": 2, "revision": 1, "defaults_revision": 5, "default_profile": {},
              "profiles": {model: {"image_max_tokens": 0}}, "application": {"locale": "en", "process_priority": "normal", "background_mode": False}}
    profile, saved = load_saved_profile(manager, config, model)
    assert profile["image_max_tokens"] == 0
    assert saved["application"]["process_priority"] == "normal"
    assert saved["application"]["background_mode"] is False


def test_microbatch_chosen_after_the_new_default_stays(manager, models):
    """Settings of revision 4 already use the default of 512, so 128 there is a choice of the user."""
    model = "migrated-model"
    config = {"version": 2, "revision": 1, "defaults_revision": 4, "default_profile": {},
              "profiles": {model: {"ubatch_size": 128}}, "application": {"locale": "en"}}
    profile, _ = load_saved_profile(manager, config, model)
    assert profile["ubatch_size"] == 128


# Memory plans from a measurement (A-01) and the prompt cache sharing the hybrid expert cache (A-02). These load a third model, so they run last.

@pytest.fixture
def moe_model(manager, models):
    yield models.moe
    manager.call("POST", "/models/unload", {"model": models.moe})


def test_measured_memory_plan_reaches_the_engine(manager, moe_model):
    save_profile(manager, moe_model, mode="explicit", context_mode="manual", ctx_size=256, memory_mode="auto",
                 slots=0, io_threads=2, inference_threads=2, batch_size=4, ubatch_size=4)
    manager.load(moe_model)
    response = manager.api("GET", for_model("/api/model-profile", moe_model))
    plan, applied = response["recommendation"], response["applied_profile"]
    assert plan["memory_source"] == "measured" and plan["kv_bytes_per_token"] > 0
    assert plan["agent_ready"] is False, "a 256-token context is too small for agents"
    # the sizes depend on the free memory of this computer; the engine must get the plan of the load
    config = engine_config(manager, moe_model)
    assert config["cache_ram_mib"] == applied["cache_ram_mib"] >= 0
    assert config["ctx_checkpoints"] == applied["ctx_checkpoints"] > 0
    assert config["cache_bytes"] == applied["cache"] * 2**20


def test_prompt_cache_borrows_from_the_automatic_expert_cache(manager, moe_model):
    save_profile(manager, moe_model, mode="explicit", context_mode="manual", ctx_size=256, memory_mode="auto", cache_mode="auto", cache_ram_mib=64,
                 cache_policy="hybrid", slots=0, io_threads=2, inference_threads=2, batch_size=4, ubatch_size=4)
    manager.api("POST", "/api/model-apply", {"model": moe_model})
    manager.load(moe_model)
    planned = manager.api("GET", for_model("/sparkmoe/v1/paging", moe_model))["cache_limit_bytes"]
    chat(manager, moe_model)
    chat(manager, moe_model, system=OTHER_SYSTEM)
    paging = manager.api("GET", for_model("/sparkmoe/v1/paging", moe_model))
    # one saved prompt borrows a whole 32 MiB step
    assert paging["cache_limit_bytes"] == planned - 32 * 2**20 and paging["resize_failures"] == 0
    assert cached_ratio(chat(manager, moe_model).json()["usage"]) >= 0.9


def test_manual_memory_keeps_the_expert_cache_at_its_size(manager, moe_model):
    """A profile saved before the cache had a mode of its own: manual memory means a fixed size."""
    save_profile(manager, moe_model, mode="explicit", context_mode="manual", ctx_size=256, memory_mode="manual", cache=64, cache_mode="",
                 cache_policy="hybrid", slots=0, io_threads=2, inference_threads=2, batch_size=4, ubatch_size=4)
    manager.api("POST", "/api/model-apply", {"model": moe_model})
    manager.load(moe_model)
    chat(manager, moe_model)
    chat(manager, moe_model, system=OTHER_SYSTEM)
    assert manager.api("GET", for_model("/sparkmoe/v1/paging", moe_model))["cache_limit_bytes"] == 64 * 2**20


# Connectors (wave 3: A-10, A-06, A-04).

def test_claude_code_preview_disables_attribution_header(manager, models):
    assert preview(manager, "claude-code", models.agent)["environment"].get("CLAUDE_CODE_ATTRIBUTION_HEADER") == "0"


def test_claude_code_preview_sets_loaded_context_and_one_credential(manager, models):
    result = preview(manager, "claude-code", models.agent)
    environment = result["environment"]
    # the fixture loads with a 256-token context
    assert environment["CLAUDE_CODE_MAX_CONTEXT_TOKENS"] == "256"
    assert "CLAUDE_CODE_AUTO_COMPACT_WINDOW" not in environment, "Claude Code accepts only 100K to 1M"
    assert environment["CLAUDE_CODE_MAX_OUTPUT_TOKENS"] == "4096"
    assert any("32K" in warning for warning in result["warnings"])
    # the local key goes in ANTHROPIC_AUTH_TOKEN at launch; it is not in the preview
    assert environment["ANTHROPIC_API_KEY"] == "" and "ANTHROPIC_AUTH_TOKEN" not in environment
    assert environment["CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST"] == "1"
    assert all(environment[name] == "" for name in ("CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY"))
    assert environment["CLAUDE_STREAM_IDLE_TIMEOUT_MS"] == "1800000"
    assert environment["CLAUDE_CODE_SUBAGENT_MODEL"] == environment["ANTHROPIC_DEFAULT_HAIKU_MODEL"] == models.agent
    assert "ANTHROPIC_SMALL_FAST_MODEL" not in environment, "no background model is set"
    saved = json.loads(next(item["content"] for item in result["files"] if item["name"] == "environment.json"))
    assert saved == environment


def test_codex_preview_waits_for_slow_streams(manager, models):
    result = preview(manager, "codex", models.agent)
    assert any("stream_idle_timeout_ms=1800000" in argument for argument in result["arguments"])
    assert "stream_idle_timeout_ms = 1800000" in next(item["content"] for item in result["files"] if item["name"] == "provider.toml")


def test_background_request_without_background_model(manager, models):
    """Without a background model the header changes nothing, and the alias goes to the model that ran last."""
    assert background_chat(manager, models.load) == models.load
    chat(manager, models.agent)
    assert background_chat(manager, BACKGROUND_ALIAS, headers={}) == models.agent


def test_background_model_must_be_in_library(manager):
    response = manager.call("POST", "/api/config", {"background_model": "no-such-model"})
    assert response.status_code == 400, response.text
    assert manager.api("GET", "/api/config")["background_model"] == ""


def test_router_reports_load_progress(manager, models):
    """The router lists the load progress of a loading model, which the stream comments show (A-06)."""
    seen = []
    # A fixture reports progress for a few milliseconds of its load, so poll the router itself, without a pause, over several loads.
    for _ in range(20):
        assert manager.call("POST", "/models/unload", {"model": models.agent}).status_code == 200
        with ThreadPoolExecutor(1) as pool:
            future = pool.submit(chat, manager, models.agent)
            while not future.done():
                for model in requests.get(f"http://127.0.0.1:{manager.router_port}/models", timeout=5).json()["data"]:
                    if model["id"] == models.agent and model["status"]["value"] == "loading" and "progress" in model["status"]:
                        seen.append(model["status"]["progress"])
            assert future.result().status_code == 200
        if seen:
            break
    assert seen, "no load progress in /models"
    assert all(0 <= item["value"] <= 1 and item["current"] in item["stages"] for item in seen)


# A background model (A-04) needs a router started with it, so these tests use a second manager with a limit of one model.

@pytest.fixture(scope="module")
def helper_manager(manager, models):
    with tempfile.TemporaryDirectory(prefix="spark-edge-helper-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        model_dir = root / "models"
        model_dir.mkdir()
        generate_fixtures(manager.bin_dir, model_dir)
        instance = Manager(manager.bin_dir, root / "state", root / "manager.log")
        try:
            instance.start(model_dir, models_max=1)
            common = dict(mode="off", context_mode="manual", memory_mode="manual", inference_threads=2, parallel=1, batch_size=64, ubatch_size=64)
            # a background request fits when its body has at most two bytes per token of the background context: 128 bytes here
            instance.configure(models.agent, ctx_size=256, **common)
            instance.configure(models.moe, ctx_size=256, **common)
            instance.configure(models.load, ctx_size=64, **common)
            instance.api("POST", "/api/config", {"background_model": models.load})
            assert instance.api("GET", "/api/status")["pending"] is True
            instance.api("POST", "/api/restart", {})
            wait_until(lambda: instance.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router start")
            instance.load(models.agent)
            yield instance
        finally:
            instance.stop()


def test_background_request_goes_to_background_model(helper_manager, models):
    assert background_chat(helper_manager, models.agent) == models.load
    assert background_chat(helper_manager, BACKGROUND_ALIAS, headers={}) == models.load
    # the background model has its own slot: the main model stays loaded with a limit of one model
    assert helper_manager.model_status(models.agent) == "loaded"
    assert helper_manager.model_status(models.load) == "loaded"


def test_background_model_loads_for_a_request_of_the_chat(helper_manager, models):
    """The chat never loads a model with a request, but the background model is chosen in the settings for exactly this work."""
    helper_manager.api("POST", "/models/unload", {"model": models.load})
    assert background_chat(helper_manager, models.agent, headers={"X-Spark-Priority": "background", "X-Spark-Autoload": "never"}) == models.load
    assert helper_manager.model_status(models.load) == "loaded"
    assert helper_manager.model_status(models.agent) == "loaded"


def test_reading_ahead_stays_on_the_model_of_the_chat(helper_manager, models):
    """It fills the cache of the model that answers, so another model would read for nothing."""
    assert background_chat(helper_manager, models.agent, headers={"X-Spark-Priority": "background", "X-Spark-Work": "prepare"}) == models.agent


def test_large_background_request_stays_on_main_model(helper_manager, models):
    # more than 128 bytes, and less than the 256 tokens of the main model
    content = "ABC " * 20
    assert background_chat(helper_manager, models.agent, content=content) == models.agent
    assert background_chat(helper_manager, BACKGROUND_ALIAS, content=content, headers={}) == models.agent


def test_other_model_replaces_idle_main_model_not_background_model(helper_manager, models):
    background_chat(helper_manager, models.agent)
    assert chat(helper_manager, models.moe).status_code == 200
    assert helper_manager.model_status(models.moe) == "loaded"
    assert helper_manager.model_status(models.load) == "loaded", "the background model was unloaded"
    assert helper_manager.model_status(models.agent) == "unloaded", "two main models are loaded with a limit of one"
    assert chat(helper_manager, models.agent).status_code == 200
    assert helper_manager.model_status(models.moe) == "unloaded"
    assert helper_manager.model_status(models.load) == "loaded"


def test_background_model_memory_is_kept_free(helper_manager, models):
    plan = helper_manager.api("GET", for_model("/api/model-profile", models.load))["recommendation"]
    assert plan["background_model"] is True and plan["prompt_cache_mib"] == 0 and plan["ctx_size"] <= 16384
    assert helper_manager.call("POST", "/models/unload", {"model": models.load}).status_code == 200
    helper_manager.api("GET", "/models")
    plan = helper_manager.api("GET", for_model("/api/model-profile", models.agent))["recommendation"]
    assert plan["background_reserve_mib"] > 0, "the plan of the main model does not keep memory for the background model"


def test_connectors_use_background_model(helper_manager, models):
    environment = preview(helper_manager, "claude-code", models.agent)["environment"]
    assert environment["ANTHROPIC_SMALL_FAST_MODEL"] == BACKGROUND_ALIAS
    # subagents stay on the selected model
    assert environment["ANTHROPIC_DEFAULT_HAIKU_MODEL"] == environment["CLAUDE_CODE_SUBAGENT_MODEL"] == models.agent
    config = json.loads(next(item["content"] for item in preview(helper_manager, "opencode", models.agent)["files"] if item["name"] == "opencode.json"))
    if "small_model" in config:
        assert config["small_model"] == "sparkmoe/" + BACKGROUND_ALIAS
        assert BACKGROUND_ALIAS in config["provider"]["sparkmoe"]["models"]
