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
import time

import pytest

from harness import parse_sse, sse_events

SYSTEM = "You are a contract test agent. Answer briefly. " * 2
OTHER_SYSTEM = "Write a short title for this chat. Use few words. " * 2
TOO_LONG = "ABC " * 1000
ANTHROPIC_HEADERS = {"x-api-key": "sparkmoe-local", "anthropic-version": "2023-06-01"}


def target(item, reason):
    return pytest.mark.xfail(strict=True, raises=AssertionError, reason=f"{item}: {reason}")


def chat(manager, model, content="ABC", system=SYSTEM, max_tokens=4, timeout=120, **extra):
    body = {"model": model, "messages": [{"role": "system", "content": system}, {"role": "user", "content": content}],
            "max_tokens": max_tokens, "temperature": 0, "ignore_eos": True, **extra}
    return manager.call("POST", "/v1/chat/completions", body, timeout=timeout, stream=bool(extra.get("stream")))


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
    assert lines[0] == b":"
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
    assert lines[0] == b":", "no keepalive comment while the request waited for a slot"
    events = [data for _, data in parse_sse(lines)]
    assert events[-1] == "[DONE]" and len(events) > 1


def test_errors_carry_spark_edge_code(manager):
    response = chat(manager, "no-such-model")
    assert "Retry-After" not in response.headers
    error = body_of(response)["error"]
    assert error["spark_edge_code"] == "SE-REQ-MODEL-NOT-FOUND" and error["type"] == "invalid_request_error"


def test_claude_code_preview_targets_manager(manager, models):
    preview = manager.api("POST", "/api/connections/preview", {"connector": "claude-code", "model_id": models.agent, "experimental": True})
    environment = preview["environment"]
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


# Target contract: plan sections 9.3 and 9.9.

@target("A-02", "cache-ram is 0, so a request with another prompt evicts the agent prompt from the only slot")
def test_agent_prompt_survives_background_request(manager, models):
    chat(manager, models.agent)
    chat(manager, models.agent, system=OTHER_SYSTEM)
    usage = chat(manager, models.agent).json()["usage"]
    assert cached_ratio(usage) >= 0.9


@target("A-10", "the Claude Code connector does not set CLAUDE_CODE_ATTRIBUTION_HEADER=0")
def test_claude_code_preview_disables_attribution_header(manager, models):
    preview = manager.api("POST", "/api/connections/preview", {"connector": "claude-code", "model_id": models.agent, "experimental": True})
    assert preview["environment"].get("CLAUDE_CODE_ATTRIBUTION_HEADER") == "0"
