# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The log of the manager and the id of each request, from the answer to the log."""
import io
import json
from pathlib import Path
import re
import tempfile
import time
import zipfile

import pytest
import requests

from harness import Manager, generate_fixtures, wait_until
from test_load_fixes import DENSE, SMALL

CHAT = {"model": DENSE, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 2}
SECRET = "wombat-secret-text"


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-יומן-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log")
        try:
            instance.start(models, models_max=1)
            instance.configure(DENSE, mode="off", batch_size=64, ubatch_size=64, context_shift=True, **SMALL)
            instance.load(DENSE)
            yield instance
        finally:
            instance.stop()


def events(manager, **filters):
    response = requests.get(manager.base + "/api/logs/events", params=filters, timeout=10)
    assert response.status_code == 200, response.text
    return response.json()["events"]


def set_application(manager, **values):
    return manager.api("POST", "/api/application", values)


@pytest.mark.parametrize("route, body", [
    ("/v1/chat/completions", CHAT),
    ("/v1/chat/completions", {**CHAT, "stream": True}),
    ("/v1/completions", {"model": DENSE, "prompt": "ABC", "max_tokens": 2}),
    ("/v1/responses", {"model": DENSE, "input": "ABC", "max_output_tokens": 2}),
    ("/v1/messages", {"model": DENSE, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 2}),
])
def test_a_request_keeps_its_id_from_the_answer_to_the_log(own, route, body):
    sent = own.call("POST", route, body, headers={"X-Request-Id": f"test:{route[4:8]}-{time.time_ns()}"}, timeout=60)
    assert sent.status_code == 200, sent.text
    rid = sent.headers["X-Request-Id"]
    assert rid.startswith("test:") and rid == sent.request.headers["X-Request-Id"]
    wait_until(lambda: events(own, rid=rid), 10, "the request is in the log")
    event = events(own, rid=rid)[0]
    assert event["evt"] == "request.completed" and event["model"] == DENSE and event["status"] == 200, event
    assert event["ms_total"] >= event["ms_queue"] and event["gen_tokens"] > 0 and event["client"], event
    row = next(row for row in own.api("GET", "/api/requests")["requests"] if row["request_id"] == rid)
    assert row["state"] == "done"


def test_every_answer_has_an_id_of_its_own(own):
    seen = set()
    for method, route, body in (("GET", "/v1/models", None), ("GET", "/api/status", None), ("POST", "/v1/chat/completions", CHAT), ("GET", "/api/nothing", None)):
        rid = own.call(method, route, body, timeout=60).headers["X-Request-Id"]
        assert re.fullmatch(r"req_[0-9a-f]{16}", rid), rid
        seen.add(rid)
    assert len(seen) == 4
    # an id that could break a log line or a page is not taken
    for bad in ("a b", "<script>", "x" * 129, "\"quoted\""):
        assert own.call("GET", "/api/status", headers={"X-Request-Id": bad}).headers["X-Request-Id"].startswith("req_")


def test_an_error_has_its_id_in_the_log_too(own):
    refused = own.call("POST", "/v1/chat/completions", {**CHAT, "model": "no-such-model"})
    assert refused.status_code == 404, refused.text
    rows = events(own, rid=refused.headers["X-Request-Id"])
    assert rows and rows[0]["lvl"] == "warn" and rows[0]["evt"] == "request.failed" and rows[0]["error"] == "SE-REQ-MODEL-NOT-FOUND", rows


def test_filters_and_levels(own):
    assert {row["cmp"] for row in events(own, component="engine")} == {"engine"}
    assert {row["model"] for row in events(own, model=DENSE)} == {DENSE}
    assert all(row["lvl"] in ("warn", "error") for row in events(own, level="warn"))
    assert events(own, text="THE MODEL SERVER STARTS")
    assert len(events(own, limit=1)) == 1
    assert own.call("GET", "/api/logs/events?level=loud").status_code == 400
    # the details are written only while the level asks for them
    own.call("POST", "/api/models/recover", {"model": "x", "how": "nothing"})
    assert not events(own, component="http")
    set_application(own, log_level="debug")
    try:
        own.call("POST", "/api/models/recover", {"model": "x", "how": "nothing"})
        wait_until(lambda: events(own, component="http"), 5, "the detail is in the log")
        row = events(own, component="http")[-1]
        assert row["path"] in ("/api/application", "/api/models/recover") and "?" not in row["path"], row
    finally:
        set_application(own, log_level="info")
    assert own.call("POST", "/api/application", {"log_level": "loud"}).status_code == 400
    changed = next(row for row in events(own, component="settings") if row["evt"] == "settings.changed")
    assert changed["settings"] == ["log_level"]


def test_the_text_of_a_request_is_only_in_the_session_log_and_only_when_asked(own):
    body = {**CHAT, "messages": [{"role": "user", "content": SECRET}]}
    logs = own.state_dir / "logs"
    set_application(own, log_level="trace")
    try:
        assert own.call("POST", "/v1/chat/completions", body, timeout=60).status_code == 200
        events(own, limit=1)  # everything is in the files now
        assert not any(SECRET in path.read_text(encoding="utf-8", errors="replace") for path in logs.iterdir())

        before = time.time() * 1000
        application = set_application(own, log_content=True)
        assert application["log_content"] and 23.9 < (application["log_content_until_ms"] - before) / 3600000 < 24.1, application
        assert own.call("POST", "/v1/chat/completions", body, timeout=60).status_code == 200
        events(own, limit=1)
        found = [path.name for path in logs.iterdir() if SECRET in path.read_text(encoding="utf-8", errors="replace")]
        assert found and all(name.startswith("session-") for name in found), found
    finally:
        set_application(own, log_content=False, log_level="info")
    # and the bundle for support leaves it out, with the events inside
    bundle = own.call("GET", "/api/diagnostics/bundle")
    with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
        names = archive.namelist()
        assert any(name.startswith("logs/spark-edge-") for name in names), names
        assert not any(SECRET in archive.read(name).decode("utf-8", "replace") for name in names)


def test_the_log_is_json_lines(own):
    events(own, limit=1)
    files = sorted((own.state_dir / "logs").glob("spark-edge-*.jsonl"))
    assert files
    for line in files[-1].read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        assert row["lvl"] in ("error", "warn", "info", "debug", "trace") and row["ts"].endswith("Z") and row["cmp"] and row["evt"], line


def test_the_switch_for_the_text_ends_after_a_day(own):
    set_application(own, log_content=True)
    own.stop()
    config = own.state_dir / "config.json"
    saved = json.loads(config.read_text(encoding="utf-8"))
    assert saved["application"]["log_content"]
    saved["application"]["log_content_until_ms"] = int(time.time() * 1000) - 1000
    config.write_text(json.dumps(saved), encoding="utf-8")
    own.start(own.state_dir.parent / "models", models_max=1)
    assert own.api("GET", "/api/application")["log_content"] is False
