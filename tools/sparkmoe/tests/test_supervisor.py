# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Crashes and stops: the model server and a model start again by themselves, safe mode, and a stop that waits for the running answers."""
import json
from pathlib import Path
import tempfile
import threading
import time

import psutil
import pytest

from harness import Manager, generate_fixtures, wait_until
from test_load_fixes import BROWSER, DENSE, SMALL, active_requests, endless_answer, engine_log, preset_section, runtime_rows

BODY = {"model": DENSE, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 2}


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-קריסה-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log", env={"SPARKMOE_KNOWN_GOOD_SECONDS": "2"})
        try:
            instance.start(models, models_max=1)
            instance.configure(DENSE, mode="off", batch_size=64, ubatch_size=64, context_shift=True, **SMALL)
            yield instance
        finally:
            instance.stop()


@pytest.fixture(autouse=True)
def calm(own):
    """Each test starts with a running model server, one loaded model and no crashes that count."""
    if not status(own)["server_ready"] or status(own)["crash_count"]:
        own.api("POST", "/api/restart", {"now": True})
        wait_until(lambda: status(own)["server_ready"], 60, "router start")
    own.load(DENSE)
    wait_until(lambda: active_requests(own) == 0 and status(own)["reloading"] == "", 30, "nothing runs")
    yield


def status(manager):
    return manager.api("GET", "/api/status", timeout=5)


def row(manager):
    return next(item for item in runtime_rows(manager) if item["id"] == DENSE)


def router_process(manager):
    return next(process for process in psutil.Process(manager.proc.pid).children() if process.name().lower().startswith("llama-server"))


def model_process(manager):
    return next(process for process in router_process(manager).children() if process.name().lower().startswith("llama-server"))


def crash(process):
    process.kill()
    process.wait(10)


def crash_model(manager, count):
    """Ends the process of the loaded model again and again. Every crash but the last one is followed by a load of its own."""
    for number in range(1, count + 1):
        crash(model_process(manager))
        wait_until(lambda: row(manager)["sparkmoe"].get("crashes", {}).get("count") == number, 15, f"crash {number} counts")
        if number < count:
            wait_until(lambda: row(manager)["status"]["value"] == "loaded", 60, "the model loads again")


def last_error(chunks):
    """The error of the last event of an answer, and all of its text."""
    lines = [line.decode("utf-8") for line in chunks]
    events = [json.loads(line[5:]) for line in lines if line.startswith("data:") and line[5:].strip() != "[DONE]"]
    return events[-1].get("error"), "\n".join(lines)


def test_a_crashed_model_server_starts_again_with_its_model(own):
    old_model = model_process(own)
    crash(router_process(own))
    # a request that comes now waits for the new server and gets its answer
    answered = own.call("POST", "/v1/chat/completions", BODY, timeout=120)
    assert answered.status_code == 200, answered.text
    wait_until(lambda: own.model_status(DENSE) == "loaded" and status(own)["phase"] == "ready", 60, "the model loads again")
    now = status(own)
    assert now["crash_count"] == 1 and now["last_crash_at"] and not now["safe_mode"], now
    assert not old_model.is_running(), "the model process of the old server ended with it"
    assert "The model server crashed" in engine_log(own)


def test_a_crashed_model_loads_again_and_its_answer_says_why_it_ended(own):
    # the crash comes while the models load again after a restart: that stop is not the reason, and the crash counts
    own.api("POST", "/api/restart", {"now": True})
    answer, chunks = endless_answer(own, DENSE, {"User-Agent": BROWSER})
    crash(model_process(own))
    error, text = last_error(chunks)
    answer.close()
    assert error and error["spark_edge_code"] == "SE-ENGINE-CRASHED", text[-500:]
    assert "proxy error" not in text
    wait_until(lambda: "crashes" in row(own)["sparkmoe"], 15, "the crash counts")
    failure = row(own)["sparkmoe"].get("failure")
    assert failure is None or failure["crashed"], failure
    wait_until(lambda: own.model_status(DENSE) == "loaded", 60, "the model loads again")
    assert status(own)["crash_count"] == 0, "the server itself did not crash"
    request = own.api("GET", "/api/requests")["requests"][0]
    assert request["state"] == "error" and request["error"] == "SE-ENGINE-CRASHED", request


def test_a_model_that_crashes_again_and_again_waits_for_the_user(own):
    crash_model(own, 3)
    crashes = row(own)["sparkmoe"]["crashes"]
    assert crashes["safe_mode"], crashes
    time.sleep(5)
    assert own.model_status(DENSE) == "unloaded", "it does not load by itself"
    refused = own.call("POST", "/v1/chat/completions", BODY, timeout=60)
    assert refused.status_code == 409 and refused.json()["error"]["spark_edge_code"] == "SE-LOAD-SAFE-MODE", refused.text
    assert [item["model"] for item in status(own)["crashed_models"] if item["safe_mode"]] == [DENSE]

    # the careful load, until the next normal one
    own.api("POST", "/api/models/recover", {"model": DENSE, "how": "careful"})
    wait_until(lambda: own.model_status(DENSE) == "loaded", 60, "the careful load")
    assert row(own)["sparkmoe"].get("careful") and "crashes" not in row(own)["sparkmoe"]
    section = preset_section(own, DENSE)
    assert "moe-paging = os" in section and "spec-type = none" in section, section
    assert own.call("POST", "/v1/chat/completions", BODY, timeout=60).status_code == 200
    # a normal load replaces the careful one, also while it runs
    own.api("POST", "/models/load", {"model": DENSE})
    wait_until(lambda: "careful" not in row(own)["sparkmoe"] and own.model_status(DENSE) == "loaded", 60, "the normal load")
    assert "moe-paging = off" in preset_section(own, DENSE)


def test_a_model_server_that_crashes_again_and_again_waits_for_the_user(own):
    for number in range(1, 4):
        crash(router_process(own))
        wait_until(lambda: status(own)["crash_count"] == number, 15, f"crash {number} counts")
        if number < 3:
            wait_until(lambda: status(own)["server_ready"], 60, "the server starts again")
    assert status(own)["phase"] == "safe_mode" and status(own)["safe_mode"]
    time.sleep(5)
    assert not status(own)["running"], "it does not start by itself"
    refused = own.call("POST", "/v1/chat/completions", BODY, timeout=60)
    assert refused.status_code == 409 and refused.json()["error"]["spark_edge_code"] == "SE-ENGINE-SAFE-MODE", refused.text
    own.api("POST", "/api/start", {})
    wait_until(lambda: status(own)["phase"] == "ready" and own.model_status(DENSE) == "loaded", 90, "the user starts it, with its model")
    assert status(own)["crash_count"] == 0


def test_a_model_server_that_hangs_is_replaced(own):
    process = router_process(own)
    process.suspend()
    wait_until(lambda: not process.is_running(), 60, "the hanging server is ended")
    wait_until(lambda: status(own)["phase"] == "ready", 60, "a new server starts")
    assert "The model server does not answer" in engine_log(own)


def test_the_settings_that_worked_come_back(own):
    assert own.call("POST", "/v1/chat/completions", BODY, timeout=60).status_code == 200
    wait_until(lambda: DENSE in (own.state_dir / "known-good.json").read_text(encoding="utf-8") if (own.state_dir / "known-good.json").exists() else False, 20, "the settings are kept")
    own.configure(DENSE, ctx_size=512)
    own.api("POST", "/api/model-apply", {"model": DENSE})
    wait_until(lambda: own.model_status(DENSE) == "loaded", 60, "the new settings load")
    crash_model(own, 1)
    assert row(own)["sparkmoe"]["crashes"]["known_good"]
    own.api("POST", "/api/models/recover", {"model": DENSE, "how": "known-good"}, timeout=60)
    wait_until(lambda: own.model_status(DENSE) == "loaded", 60, "the earlier settings load")
    assert own.api("GET", f"/api/model-profile?model={DENSE}")["profile"]["ctx_size"] == 256
    again = own.call("POST", "/api/models/recover", {"model": DENSE, "how": "known-good"}, timeout=60)
    assert again.status_code == 400, again.text


class Stop(threading.Thread):
    """A stop that waits, in a thread of its own as it answers only at its end."""

    def __init__(self, manager, body, route="/api/stop"):
        super().__init__(daemon=True)
        self.manager, self.body, self.route, self.response = manager, body, route, None
        self.start()

    def run(self):
        self.response = self.manager.call("POST", self.route, self.body, timeout=120)

    def result(self):
        self.join(60)
        assert self.response is not None, "the stop did not end"
        return self.response


def test_a_stop_waits_for_the_running_answer(own):
    # without a choice it is refused while an answer runs, as before
    answer, chunks = endless_answer(own, DENSE, {"User-Agent": BROWSER})
    refused = own.call("POST", "/api/stop", {})
    assert refused.status_code == 409 and refused.json()["code"] == "active-requests", refused.text

    stop = Stop(own, {"wait_seconds": 60})
    wait_until(lambda: status(own)["phase"] == "draining", 10, "the stop waits")
    next(chunks)
    new = own.call("POST", "/v1/chat/completions", BODY, timeout=30)
    assert new.status_code == 503 and new.json()["error"]["spark_edge_code"] == "SE-ENGINE-DRAINING", new.text
    assert int(new.headers["Retry-After"]) > 0

    # the user changes their mind, and the answer goes on
    assert own.api("POST", "/api/drain", {"cancel": True})["ok"]
    cancelled = stop.result()
    assert cancelled.status_code == 409 and cancelled.json()["code"] == "cancelled", cancelled.text
    assert status(own)["phase"] == "ready"
    next(chunks)

    # the answer ends, so the stop ends too
    stop = Stop(own, {"wait_seconds": 60})
    wait_until(lambda: status(own)["phase"] == "draining", 10, "the stop waits")
    started = time.monotonic()
    answer.close()
    assert stop.result().status_code == 200, stop.response.text
    assert time.monotonic() - started < 40
    assert status(own)["phase"] == "stopped" and status(own)["crash_count"] == 0


def test_stop_now_ends_the_answer_and_says_why(own):
    answer, chunks = endless_answer(own, DENSE, {"User-Agent": BROWSER})
    reader = {}
    thread = threading.Thread(target=lambda: reader.update(end=last_error(chunks)), daemon=True)
    thread.start()
    stop = Stop(own, {"wait_seconds": 60}, "/api/restart")
    wait_until(lambda: status(own)["phase"] == "draining", 10, "the restart waits")
    assert own.api("POST", "/api/drain", {"now": True})["ok"]
    assert stop.result().status_code == 200, stop.response.text
    thread.join(30)
    answer.close()
    error, text = reader["end"]
    assert error and error["spark_edge_code"] == "SE-ENGINE-STOPPED", text[-500:]
    wait_until(lambda: status(own)["phase"] == "ready" and own.model_status(DENSE) == "loaded", 90, "the server and its model are back")
    assert status(own)["crash_count"] == 0 and "crashes" not in row(own)["sparkmoe"]
