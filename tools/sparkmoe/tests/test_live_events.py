# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The live event stream (/api/events) and the UI preferences (/api/ui-preferences) of the new UI."""
import json
import os
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import pytest
import requests

from harness import EXE, NO_WINDOW, Manager, free_port, wait_until

TOPICS = {"status", "models", "library", "application", "ui", "downloads", "metrics", "requests", "activity", "log", "access"}


class EventStream:
    """Reads /api/events on a thread and keeps every event, so a test can wait for one."""

    def __init__(self, manager, headers=None):
        self.response = manager.call("GET", "/api/events", headers={"Accept": "text/event-stream", **(headers or {})}, stream=True, timeout=30)
        self.events = []
        self.comments = []
        self.retry = None
        self.lock = threading.Lock()
        self.thread = None
        if self.response.status_code == 200:
            self.thread = threading.Thread(target=self._read, daemon=True)
            self.thread.start()

    def _read(self):
        name, data = None, []
        try:
            for raw in self.response.iter_lines(decode_unicode=False):
                line = raw.decode("utf-8")
                if line == "":
                    if name is not None:
                        with self.lock:
                            self.events.append((name, json.loads("\n".join(data))))
                    name, data = None, []
                elif line.startswith(":"):
                    with self.lock:
                        self.comments.append(line)
                elif line.startswith("retry:"):
                    self.retry = int(line[6:].strip())
                elif line.startswith("event:"):
                    name = line[6:].strip()
                elif line.startswith("data:"):
                    data.append(line[5:].strip())
        except (requests.RequestException, AttributeError, ValueError):
            pass

    def latest(self, topic):
        with self.lock:
            for name, value in reversed(self.events):
                if name == topic:
                    return value
        return None

    def wait_for(self, topic, predicate=lambda value: True, seconds=10):
        found = {}

        def check():
            value = self.latest(topic)
            if value is not None and predicate(value):
                found["value"] = value
                return True
            return False

        wait_until(check, seconds, f"event {topic}")
        return found["value"]

    def close(self):
        self.response.close()


@pytest.fixture
def stream(manager):
    events = EventStream(manager)
    assert events.response.status_code == 200, events.response.text
    yield events
    events.close()


def test_stream_headers_and_snapshot(manager, models, stream):
    assert stream.response.headers["Content-Type"].startswith("text/event-stream")
    assert stream.response.headers["Cache-Control"] == "no-cache"
    for topic in TOPICS:
        stream.wait_for(topic)
    assert stream.retry == 2000
    status = stream.latest("status")
    assert status["phase"] == "ready" and status["server_ready"] is True
    ids = {row["id"] for row in stream.latest("models")["data"]}
    assert {models.agent, models.load, models.moe} <= ids
    library_ids = {row["id"] for row in stream.latest("library")["models"]}
    assert {models.agent, models.load} <= library_ids
    assert stream.latest("application")["revision"] >= 1
    assert set(stream.latest("ui")) == {"revision", "values"}
    assert "jobs" in stream.latest("downloads")
    memory = stream.latest("metrics")["memory"]
    assert memory["total_bytes"] > 0 and 0 < memory["available_bytes"] <= memory["total_bytes"]


def test_metrics_cover_loaded_models_only(manager, models, stream):
    metrics = stream.wait_for("metrics", lambda value: models.agent in value["models"])
    for model_id in (models.agent, models.load):
        assert model_id in metrics["models"], metrics
        row = metrics["models"][model_id]
        assert row["engine"] is True
        assert set(row) >= {"generating", "tokens_per_second", "prompt_tokens_per_second", "drive_bytes_per_second", "paging"}
    # The paging model reads experts from the drive and reports its counters.
    assert metrics["models"][models.agent]["paging"]["enabled"] is True
    # Watching never loads a model: the MoE fixture stays unloaded.
    time.sleep(2.5)
    assert models.moe not in stream.latest("metrics")["models"]
    assert manager.model_status(models.moe) == "unloaded"


def test_generation_speed_is_reported(manager, models, stream):
    stream.wait_for("metrics", lambda value: models.agent in value["models"])
    response = manager.call("POST", "/v1/completions", {"model": models.agent, "prompt": "The", "max_tokens": 48, "temperature": 0})
    assert response.status_code == 200, response.text
    stream.wait_for("metrics", lambda value: value["models"].get(models.agent, {}).get("tokens_per_second", 0) > 0, seconds=15)


def test_changes_are_pushed(manager, stream):
    before = stream.wait_for("ui")
    manager.api("POST", "/api/ui-preferences", {"values": {"test.pushed": before["revision"]}})
    pushed = stream.wait_for("ui", lambda value: value["values"].get("test.pushed") == before["revision"], seconds=5)
    assert pushed["revision"] > before["revision"]
    manager.api("POST", "/api/ui-preferences", {"values": {"test.pushed": None}})
    stream.wait_for("ui", lambda value: "test.pushed" not in value["values"], seconds=5)


def test_unchanged_topics_are_not_sent_again(manager, stream):
    stream.wait_for("library")
    time.sleep(3)
    with stream.lock:
        libraries = [value for name, value in stream.events if name == "library"]
    assert len(libraries) == 1, "the library did not change, so it was sent once"


def test_subscriber_limit(manager):
    # The manager notices a closed stream within half a second. Streams of the tests before this one must be gone.
    time.sleep(1.5)
    streams = []
    try:
        while len(streams) < 9:
            events = EventStream(manager)
            streams.append(events)
            if events.response.status_code != 200:
                break
        refused = streams[-1].response
        assert refused.status_code == 503, "the ninth window is refused"
        assert refused.json()["error"]["spark_edge_code"] == "SE-BUSY-EVENTS"
        assert refused.headers["Retry-After"] == "5"
        assert len(streams) == 9
    finally:
        for events in streams:
            events.close()

    def open_again():
        events = EventStream(manager)
        events.close()
        return events.response.status_code == 200

    # The closed streams free their places.
    wait_until(open_again, 10, "a free place for a new window")


def test_foreign_origin_is_refused(manager):
    response = manager.call("GET", "/api/events", headers={"Origin": "http://evil.example"}, timeout=10)
    assert response.status_code == 403


def test_ui_preferences_merge(manager):
    current = manager.api("GET", "/api/ui-preferences")
    assert isinstance(current["revision"], int) and isinstance(current["values"], dict)
    saved = manager.api("POST", "/api/ui-preferences", {"values": {"theme": "dark", "level": "advanced", "chat": {"send": "enter"}}})
    assert saved["revision"] == current["revision"] + 1
    assert saved["values"]["theme"] == "dark" and saved["values"]["chat"] == {"send": "enter"}
    # Keys not sent stay as they are. null removes a key.
    merged = manager.api("POST", "/api/ui-preferences", {"values": {"chat": None}, "revision": saved["revision"]})
    assert merged["values"]["theme"] == "dark" and "chat" not in merged["values"]
    assert manager.api("GET", "/api/ui-preferences") == merged
    config = json.loads((manager.state_dir / "config.json").read_text(encoding="utf-8"))
    assert config["ui"] == merged["values"]
    manager.api("POST", "/api/ui-preferences", {"values": {"theme": None, "level": None}})


def test_ui_preferences_conflict_and_validation(manager):
    current = manager.api("GET", "/api/ui-preferences")
    stale = manager.call("POST", "/api/ui-preferences", {"values": {"theme": "light"}, "revision": current["revision"] - 1})
    assert stale.status_code == 409
    for body in ({"values": {"theme": "pink"}}, {"values": {"level": "expert"}}, {"values": {"bad key": 1}},
                 {"values": {"x" * 65: 1}}, {"values": []}, {"theme": "dark"}, {"values": {"big": "x" * (260 * 1024)}}):
        response = manager.call("POST", "/api/ui-preferences", body)
        assert response.status_code == 400, body
        assert response.json()["error"]
    assert manager.api("GET", "/api/ui-preferences")["revision"] == current["revision"]


def test_shutdown_ends_open_streams(bin_dir_option):
    """An open stream must not keep the application from exiting."""
    with tempfile.TemporaryDirectory(prefix="spark-edge-events-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        port = free_port()
        env = {k: v for k, v in os.environ.items() if not k.startswith("LLAMA_ARG_")}
        env.update(SPARKMOE_NO_BROWSER="1", SPARKMOE_NO_TRAY="1", SPARKMOE_DATA_DIR=str(root / "state"),
                   SPARKMOE_MANAGER_PORT=str(port), SPARKMOE_SERVER_PORT=str(free_port({port})))
        with (root / "manager.log").open("ab") as log:
            process = subprocess.Popen([str(bin_dir_option / ("SparkMoE" + EXE))], cwd=bin_dir_option, env=env, stdout=log, stderr=log, creationflags=NO_WINDOW)
            try:
                base = f"http://127.0.0.1:{port}"
                wait_until(lambda: requests.get(base + "/api/config", timeout=2).ok, 30, "manager start")
                streams = [requests.get(base + "/api/events", stream=True, timeout=30) for _ in range(2)]
                assert all(stream.status_code == 200 for stream in streams)
                started = time.monotonic()
                requests.post(base + "/api/shutdown", json={}, timeout=10)
                process.wait(timeout=20)
                assert time.monotonic() - started < 15
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
