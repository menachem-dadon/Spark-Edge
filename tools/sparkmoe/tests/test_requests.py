# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The request list and the live numbers of the activity screen: /api/requests, the topics requests, activity and log, and the reset."""
import io
import json
import time
import zipfile

from harness import sse_events, wait_until
from test_live_events import EventStream

PAGE = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36 Edg/140"}


def ask(manager, model, route="/v1/chat/completions", headers=None, **extra):
    body = {"model": model, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 4, "temperature": 0, **extra}
    return manager.call("POST", route, body, headers=headers, stream=bool(extra.get("stream")))


def newest(manager, count=1):
    return manager.api("GET", f"/api/requests?limit={count}")["requests"]


def last_id(manager):
    rows = newest(manager)
    return rows[0]["id"] if rows else 0


def finished(manager, before):
    """The row of the request that just ended: the manager writes it right after the answer."""
    def ended():
        row = newest(manager)[0]
        return row["id"] > before and row["state"] in ("done", "stopped", "error")

    wait_until(ended, 30, "the request row")
    return newest(manager)[0]


def test_requests_have_source_stages_and_tokens(manager, models):
    before = last_id(manager)
    answer = ask(manager, models.agent, headers={**PAGE, "X-Conversation-Id": "conversation-a"}, stream=True, return_progress=True, ignore_eos=True)
    assert answer.status_code == 200
    assert sse_events(answer)
    row = finished(manager, before)
    assert row["source"] == {"kind": "chat", "id": "", "name": "", "network": False}
    assert row["state"] == "done" and row["model"] == models.agent and row["protocol"] == "chat"
    assert row["conversation"] == "conversation-a" and row["stream"] is True
    assert row["output_tokens"] == 4 and row["input_tokens"] > 0
    assert row["cached_tokens"] <= row["processed_tokens"] <= row["input_tokens"]
    stages = row["queue_ms"] + row["load_ms"] + row["prompt_ms"] + row["generation_ms"]
    assert abs(stages - row["duration_ms"]) < 250, row
    assert row["load_ms"] == 0 and row["error"] == ""

    before = row["id"]
    claude = {"User-Agent": "claude-cli/2.1.0 (external, cli)", "anthropic-version": "2023-06-01"}
    assert ask(manager, models.agent, route="/v1/messages", headers=claude).status_code == 200
    row = finished(manager, before)
    assert row["source"]["id"] == "claude-code" and row["source"]["name"] == "Claude Code" and row["protocol"] == "messages"
    assert row["output_tokens"] > 0

    before = row["id"]
    assert ask(manager, models.agent, headers={**PAGE, "X-Spark-Priority": "background", "X-Spark-Conversation": "conversation-a"}).status_code == 200
    row = finished(manager, before)
    assert row["source"]["kind"] == "helper" and row["conversation"] == "conversation-a"

    # the model of a chat reads its answer ahead: a kind of its own
    before = row["id"]
    ahead = {**PAGE, "X-Spark-Priority": "background", "X-Spark-Work": "prepare", "X-Spark-Conversation": "conversation-a"}
    assert ask(manager, models.agent, headers=ahead).status_code == 200
    row = finished(manager, before)
    assert row["source"]["kind"] == "prepare" and row["conversation"] == "conversation-a"

    before = row["id"]
    assert ask(manager, models.agent, headers={"User-Agent": "curl/8.4.0"}, messages="text").status_code >= 400
    row = finished(manager, before)
    assert row["source"]["name"] == "curl" and row["state"] == "error" and row["error"].startswith("SE-")


def test_list_keeps_no_text(manager, models):
    before = last_id(manager)
    assert ask(manager, models.agent, messages=[{"role": "user", "content": "a very private question"}]).status_code == 200
    finished(manager, before)
    assert "private" not in manager.call("GET", "/api/requests").text
    assert "private" not in (manager.state_dir / "requests.jsonl").read_text(encoding="utf-8")
    assert manager.call("GET", "/api/requests?limit=x").status_code == 400
    assert len(newest(manager, 2)) == 2


def test_stopped_request(manager, models):
    before = last_id(manager)
    answer = ask(manager, models.load, headers={"User-Agent": "curl/8.4.0"}, stream=True, max_tokens=100000, ignore_eos=True)
    chunks = answer.iter_lines()
    for _ in range(10):
        next(chunks)
    answer.close()
    row = finished(manager, before)
    assert row["state"] == "stopped" and row["error"] == "" and row["output_tokens"] > 0


def test_live_topics(manager, models):
    stream = EventStream(manager)
    try:
        wait_until(lambda: stream.latest("requests") and stream.latest("log"), 10, "the topics")
        revision = stream.latest("requests")["revision"]
        size = stream.latest("log")["size"]
        running = ask(manager, models.load, headers={"User-Agent": "opencode/1.0"}, stream=True, max_tokens=100000, ignore_eos=True)
        wait_until(lambda: any(row["state"] == "writing" for row in stream.latest("requests")["active"]), 15, "the running request")
        live = stream.latest("requests")
        assert live["revision"] > revision and live["today"] > 0
        assert live["connected"][0]["source"]["id"] == "opencode" and live["connected"][0]["request"] == live["active"][0]["id"]

        def metrics():
            return (stream.latest("metrics") or {}).get("models", {}).get(models.load) or {}

        def speeds():
            return [value for value in stream.latest("activity")["models"].get(models.load, {}).get("write", []) if value]

        wait_until(lambda: metrics().get("writing") and (metrics().get("tokens_per_second") or 0) > 0, 20, "a live speed while the answer is written")
        # a point of the chart is complete after its five seconds
        wait_until(speeds, 20, "a chart point")
        running.close()
        wait_until(lambda: not stream.latest("requests")["active"], 15, "the end of the request")
        # it stays connected for a few minutes after its last request
        assert any(item["source"]["id"] == "opencode" and item["request"] is None for item in stream.latest("requests")["connected"])
        wait_until(lambda: stream.latest("log")["size"] > size, 10, "the log size")

        manager.api("POST", "/api/activity/reset", {})
        wait_until(lambda: not speeds(), 5, "the reset")
    finally:
        stream.close()


def test_paging_counters_and_reset(manager, models):
    assert ask(manager, models.agent).status_code == 200
    route = f"/sparkmoe/v1/paging?model={models.agent}"
    paging = manager.api("GET", route)
    experts = paging["experts"]
    assert len(experts["states"]) == experts["count"] > 0
    assert set(experts["states"]) <= set("012")
    assert paging["cache_hits"] + paging["cache_misses"] > 0
    assert manager.call("POST", "/api/activity/reset", {}, headers={"Origin": "http://evil.example"}).status_code == 403
    reset = manager.api("POST", "/api/activity/reset", {})
    assert reset["ok"] and models.agent in reset["models"]
    paging = manager.api("GET", route)
    assert paging["cache_hits"] + paging["cache_misses"] == 0


def test_diagnostics_bundle(manager, models):
    answer = manager.call("GET", "/api/diagnostics/bundle")
    assert answer.status_code == 200 and answer.headers["Content-Type"] == "application/zip"
    assert "attachment" in answer.headers["Content-Disposition"]
    with zipfile.ZipFile(io.BytesIO(answer.content)) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        report = json.loads(archive.read("diagnostics.json"))
        rows = json.loads(archive.read("requests.json"))["requests"]
        assert any(name.startswith("logs/session-") for name in names)
        text = "".join(archive.read(name).decode("utf-8", "replace") for name in names)
    assert models.agent in {model["id"] for model in report["models"]}
    assert report["status"]["server_ready"] and report["settings"]
    assert rows and all("conversation" not in row for row in rows)
    assert "private question" not in text
    assert manager.call("GET", "/api/diagnostics/bundle", headers={"Origin": "http://evil.example"}).status_code == 403


def test_request_file_has_one_line_per_request(manager):
    """The list comes back from this file after a restart."""
    lines = [json.loads(line) for line in (manager.state_dir / "requests.jsonl").read_text(encoding="utf-8").splitlines()]
    assert lines and all(line["source"]["kind"] in ("chat", "helper", "prepare", "agent", "api") for line in lines)
    assert time.time() * 1000 - lines[-1]["started_ms"] < 60 * 60 * 1000


def test_unknown_model_is_an_error_row(manager):
    before = last_id(manager)
    assert ask(manager, "missing-model").status_code >= 400
    row = finished(manager, before)
    assert row["state"] == "error" and row["model"] == "missing-model" and row["error"].startswith("SE-")


def test_each_model_keeps_an_average_writing_speed(manager, models):
    """The writing speed of a model is an average of its answers of 32 tokens or more, kept in the settings (wave UI-8.4)."""
    def speed():
        entry = next(model for model in manager.api("GET", "/api/library")["models"] if model["id"] == models.load)
        return entry.get("speed") or {}

    samples = speed().get("samples", 0)
    before = last_id(manager)
    short = ask(manager, models.load, max_tokens=8, ignore_eos=True)
    assert short.status_code == 200
    finished(manager, before)
    # A short answer is left out: its speed is noise.
    assert speed().get("samples", 0) == samples

    # Long enough that the writing takes about half a second; the load model goes on past its context.
    tokens = max(64, int(short.json()["timings"]["predicted_per_second"] * 0.5))
    for count in (1, 2):
        before = finished(manager, 0)["id"]
        assert ask(manager, models.load, max_tokens=tokens, ignore_eos=True).status_code == 200
        row = finished(manager, before)
        assert row["output_tokens"] >= 32 and row["tokens_per_second"] > 0, row
        wait_until(lambda: speed().get("samples", 0) == samples + count, 10, "the speed of the model")
    value = speed()
    assert value["tokens_per_second"] > 0 and value["updated_ms"] > 0
    config = json.loads((manager.state_dir / "config.json").read_text(encoding="utf-8"))
    saved = next(model for model in config["library"] if model["id"] == models.load)
    assert saved["speed"] == value
