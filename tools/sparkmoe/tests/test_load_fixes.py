# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Model loading: a method the model cannot run, failure marks and their reasons, reload after a restart, and swaps."""
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import time

import pytest
import requests

from harness import EXE, NO_WINDOW, Manager, free_port, generate_fixtures, wait_until

DENSE = "test-dense-regression"
SHARDED = "test-sharded"
UNKNOWN = "test-unknown-architecture"
SMALL = dict(context_mode="manual", memory_mode="manual", inference_threads=2, ctx_size=256, parallel=1)


def unknown_architecture_copy(source, target):
    """The dense fixture with a model type that the engine does not know, of the same length so the file stays valid."""
    data = bytearray(source.read_bytes())
    value = data.index(b"llama", data.index(b"general.architecture"))
    data[value:value + 5] = b"lalma"
    target.write_bytes(bytes(data))


@pytest.fixture(scope="module")
def own(bin_dir_option):
    """A manager of its own, so the tests can stop, restart and break models without touching the shared one."""
    with tempfile.TemporaryDirectory(prefix="spark-edge-טעינה-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        unknown_architecture_copy(models / f"{DENSE}.gguf", models / f"{UNKNOWN}.gguf")
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log")
        instance.models = models
        try:
            instance.start(models, models_max=1)
            instance.configure(DENSE, mode="off", batch_size=64, ubatch_size=64, context_shift=True, **SMALL)
            instance.configure(SHARDED, mode="explicit", cache=1, slots=4, io_threads=2, batch_size=4, ubatch_size=4, **SMALL)
            yield instance
        finally:
            instance.stop()


def engine_log(manager):
    manager.api("GET", "/api/logs/events?limit=1")  # writes what still waits in memory
    folder = manager.state_dir / "logs"
    return "\n".join(path.read_text(encoding="utf-8", errors="replace") for path in sorted(folder.glob("*.log")))


def runtime_rows(manager):
    return manager.api("GET", "/models", timeout=10)["data"]


def failed_rows(manager):
    return [row["id"] for row in runtime_rows(manager) if row["status"].get("failed")]


def unload_all(manager):
    for row in runtime_rows(manager):
        if row["status"]["value"] in ("loaded", "loading", "sleeping"):
            manager.api("POST", "/models/unload", {"model": row["id"]})


def preset_section(manager, model_id):
    text = (manager.state_dir / "model-profiles.ini").read_text(encoding="utf-8")
    start = text.index(f"[{model_id}]")
    end = text.find("\n[", start + 1)
    return text[start:] if end < 0 else text[start:end]


def test_engine_loads_without_a_draft_method_that_cannot_start(bin_dir_option, tmp_path):
    """MTP on a model without MTP layers turns the method off with a warning, the model still serves requests."""
    generate_fixtures(bin_dir_option, tmp_path)
    port = free_port()
    log_path = tmp_path / "engine.log"
    args = [str(bin_dir_option / ("llama-server" + EXE)), "-m", str(tmp_path / f"{DENSE}.gguf"), "--host", "127.0.0.1",
            "--port", str(port), "-c", "256", "-b", "64", "-ub", "64", "-t", "2", "-ngl", "0", "--parallel", "1", "--fit", "off",
            "--no-warmup", "--chat-template", "chatml", "--moe-paging", "off", "--spec-type", "draft-mtp,ngram-simple"]
    env = {k: v for k, v in os.environ.items() if not k.startswith("LLAMA_ARG_")}
    with log_path.open("wb") as log:
        proc = subprocess.Popen(args, stdout=log, stderr=log, env=env, creationflags=NO_WINDOW)
        try:
            def healthy():
                if proc.poll() is not None:
                    raise AssertionError(f"the engine exited with code {proc.returncode}:\n{log_path.read_text(errors='replace')[-3000:]}")
                return requests.get(f"http://127.0.0.1:{port}/health", timeout=2).json().get("status") == "ok"
            wait_until(healthy, 60, "engine start")
            answer = requests.post(f"http://127.0.0.1:{port}/completion", json={"prompt": "ABC", "n_predict": 4, "temperature": 0}, timeout=60)
            assert answer.status_code == 200 and answer.json()["tokens_predicted"] > 0
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
    assert "speculative decoding disabled" in log_path.read_text(encoding="utf-8", errors="replace")


def test_manager_turns_off_mtp_for_a_model_without_mtp_layers(own):
    """The manager writes no MTP for a model that cannot run it, writes a note to the log, and the model loads."""
    unload_all(own)
    own.configure(DENSE, speculative_types="draft-mtp", mtp_enabled=True)
    try:
        own.load(DENSE)
        section = preset_section(own, DENSE)
        assert "draft-mtp" not in section, section
        assert "has no MTP layers" in engine_log(own)
        assert DENSE not in failed_rows(own)
    finally:
        unload_all(own)
        own.configure(DENSE, speculative_types="", mtp_enabled=False)


def test_restart_and_stop_start_mark_no_model_failed_and_load_the_model_again(own):
    """A restart, and a stop with a start, leave no failure marks and load again the model that ran."""
    unload_all(own)
    own.load(DENSE)
    own.api("POST", "/api/restart", {})
    wait_until(lambda: own.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router start")
    assert failed_rows(own) == []
    wait_until(lambda: own.model_status(DENSE) == "loaded", 120, "the model loads again after the restart")
    wait_until(lambda: own.api("GET", "/api/status", timeout=5)["reloading"] == "", 30, "the restore ends")
    assert "Loading the model " + DENSE + " again" in engine_log(own)

    own.api("POST", "/api/stop", {})
    wait_until(lambda: not own.api("GET", "/api/status", timeout=5)["running"], 30, "router stop")
    own.api("POST", "/api/start", {})
    wait_until(lambda: own.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router start")
    wait_until(lambda: own.model_status(DENSE) == "loaded", 120, "the model loads again after stop and start")
    assert failed_rows(own) == []

    # an unload is no failure either, and a start without a stop before it loads nothing
    own.api("POST", "/models/unload", {"model": DENSE})
    assert failed_rows(own) == []
    assert own.api("GET", "/api/status", timeout=5)["last_failure"] == ""


def test_a_failed_load_gets_a_reason_and_only_it_is_marked(own):
    """A model type that the engine does not know fails with the reason "architecture" and the type; a restart clears the mark."""
    unload_all(own)
    own.call("POST", "/models/load", {"model": UNKNOWN}, timeout=60)

    def failed():
        return next((row for row in runtime_rows(own) if row["id"] == UNKNOWN and row["status"].get("failed")), None)

    wait_until(failed, 60, "the load of the unknown model type fails")
    row = failed()
    failure = row["sparkmoe"]["failure"]
    assert failure["code"] == "architecture", failure
    assert failure["detail"] == "lalma", failure
    assert failure["lines"] and "lalma" in "\n".join(failure["lines"])
    assert failed_rows(own) == [UNKNOWN]
    status = own.api("GET", "/api/status", timeout=5)
    assert status["last_failure"] == UNKNOWN
    assert "The model " + UNKNOWN + " did not load (architecture)" in engine_log(own)

    # the next action on models ends the mark of the strip, a restart ends the failure itself
    own.load(DENSE)
    assert own.api("GET", "/api/status", timeout=5)["last_failure"] == ""
    unload_all(own)
    own.api("POST", "/api/restart", {})
    wait_until(lambda: own.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router start")
    assert failed_rows(own) == []


BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"


def endless_answer(manager, model, headers):
    body = {"model": model, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 100000, "ignore_eos": True, "temperature": 0, "stream": True}
    answer = manager.call("POST", "/v1/chat/completions", body, headers=headers, stream=True, timeout=120)
    assert answer.status_code == 200, answer.text
    chunks = answer.iter_lines()
    for _ in range(5):
        next(chunks)
    return answer, chunks


class Reading:
    """Reads an answer all the time, as a window does. The manager closes an answer that nobody reads for 5 seconds."""

    def __init__(self, chunks):
        self.count = 0
        self.thread = threading.Thread(target=self.run, args=(chunks,), daemon=True)
        self.thread.start()

    def run(self, chunks):
        try:
            for _ in chunks:
                self.count += 1
        except (requests.RequestException, AttributeError):  # the test closed the answer
            pass

    def goes_on(self):
        before = self.count
        wait_until(lambda: self.count > before, 5, "the answer goes on")


def active_requests(manager):
    return manager.api("GET", "/api/status", timeout=5)["active_requests"]


def test_an_explicit_choice_asks_before_it_stops_an_answer_and_then_swaps(own):
    """With one model slot, choosing another model while the first one answers asks first; after a yes the model is swapped."""
    unload_all(own)
    own.load(DENSE)
    answer, chunks = endless_answer(own, DENSE, {"User-Agent": BROWSER})
    try:
        refused = own.call("POST", "/models/load", {"model": SHARDED}, timeout=60)
        assert refused.status_code == 409, refused.text
        error = refused.json()["error"]
        assert error["spark_edge_code"] == "SE-BUSY-SWAP", error
        assert error["busy_model"] == DENSE and error["kind"] == "chat" and error["model"] == SHARDED, error
        # nothing stopped: the answer goes on
        next(chunks)
        assert own.model_status(DENSE) == "loaded"

        swapped = own.call("POST", "/models/load", {"model": SHARDED, "replace": True}, timeout=120)
        assert swapped.status_code == 200, swapped.text
        wait_until(lambda: own.model_status(SHARDED) == "loaded", 120, "the chosen model loads")
        assert own.model_status(DENSE) != "loaded"
        assert "The model " + DENSE + " stops so that " + SHARDED + " can load" in engine_log(own)
    finally:
        answer.close()
    # the request of the stopped model does not stay registered
    wait_until(lambda: active_requests(own) == 0, 20, "no request stays registered after the swap")


def test_background_work_gives_way_to_an_explicit_choice(own):
    """A title or a summary on the loaded model gets a few seconds, then the chosen model loads without a question."""
    unload_all(own)
    own.load(DENSE)
    answer, _ = endless_answer(own, DENSE, {"User-Agent": BROWSER, "X-Spark-Priority": "background"})
    try:
        started = time.monotonic()
        swapped = own.call("POST", "/models/load", {"model": SHARDED}, timeout=120)
        assert swapped.status_code == 200, swapped.text
        assert time.monotonic() - started >= 4
        wait_until(lambda: own.model_status(SHARDED) == "loaded", 120, "the chosen model loads")
    finally:
        answer.close()
    wait_until(lambda: active_requests(own) == 0, 20, "no request stays registered")


def test_a_closed_answer_leaves_no_registered_request(own):
    """A page that closes its answer (stop, F5) leaves the model free for the next choice."""
    unload_all(own)
    own.load(DENSE)
    answer, _ = endless_answer(own, DENSE, {"User-Agent": BROWSER})
    answer.close()
    wait_until(lambda: active_requests(own) == 0, 20, "the closed answer ends")
    own.load(SHARDED)
    assert own.model_status(DENSE) != "loaded"


def test_a_chat_request_never_loads_a_model(own):
    """The chat of the app marks its requests, so an answer, a title or reading ahead goes only to a model that already runs."""
    unload_all(own)
    body = {"model": DENSE, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 2}
    chat = {"User-Agent": BROWSER, "X-Spark-Autoload": "never"}
    for headers in (chat, {**chat, "X-Spark-Priority": "background"}):
        refused = own.call("POST", "/v1/chat/completions", body, headers=headers, timeout=60)
        assert refused.status_code == 409, refused.text
        assert refused.json()["error"]["spark_edge_code"] == "SE-REQ-MODEL-NOT-LOADED", refused.text
    # a request with no model at all does not fall back to the default model or to the first one
    assert own.call("POST", "/v1/chat/completions", {**body, "model": "spark-edge-background"}, headers=chat, timeout=60).status_code >= 400
    time.sleep(1)
    assert [row["id"] for row in runtime_rows(own) if row["status"]["value"] != "unloaded"] == []

    # a load that the user started counts: the request waits for it
    assert own.call("POST", "/models/load", {"model": DENSE}, timeout=60).status_code == 200
    answered = own.call("POST", "/v1/chat/completions", body, headers=chat, timeout=120)
    assert answered.status_code == 200, answered.text
    # and another model does not take its place because an old conversation names it
    refused = own.call("POST", "/v1/chat/completions", {**body, "model": SHARDED}, headers=chat, timeout=60)
    assert refused.status_code == 409, refused.text
    assert own.model_status(DENSE) == "loaded"

    # programs that use the API still load a model with their request
    unload_all(own)
    assert own.call("POST", "/v1/chat/completions", body, timeout=120).status_code == 200


def test_unload_waits_for_an_answer_that_its_window_stopped(own):
    """Stop and unload in one press: the answer that just stopped does not refuse the unload."""
    unload_all(own)
    own.load(DENSE)
    answer, _ = endless_answer(own, DENSE, {"User-Agent": BROWSER})
    answer.close()
    unloaded = own.call("POST", "/models/unload", {"model": DENSE, "wait": True}, timeout=60)
    assert unloaded.status_code == 200, unloaded.text
    assert own.model_status(DENSE) == "unloaded"


def test_a_load_stops_when_the_user_asks_and_another_model_takes_its_place(own):
    """The X of the window during a load, and the choice of another model: the first one stops and the second one loads."""
    unload_all(own)
    for _ in range(3):
        assert own.call("POST", "/models/load", {"model": DENSE}, timeout=60).status_code == 200
        stopped = own.call("POST", "/models/unload", {"model": DENSE, "wait": True}, timeout=60)
        assert stopped.status_code == 200, stopped.text
        assert own.model_status(DENSE) == "unloaded"
    time.sleep(1)
    assert own.model_status(DENSE) == "unloaded", "a load that was stopped does not come back"
    assert failed_rows(own) == []
    # stopping a model that ended a moment earlier is not an error for the window
    assert own.call("POST", "/models/unload", {"model": DENSE, "wait": True}, timeout=60).status_code == 200

    assert own.call("POST", "/models/load", {"model": DENSE}, timeout=60).status_code == 200
    assert own.call("POST", "/models/unload", {"model": DENSE, "wait": True}, timeout=60).status_code == 200
    own.load(SHARDED)
    assert own.model_status(SHARDED) == "loaded" and own.model_status(DENSE) == "unloaded"


@pytest.mark.parametrize("headers, kind, quick", [({"User-Agent": "claude-cli/2.0"}, "agent", True), ({"User-Agent": BROWSER}, "chat", False)])
def test_unload_asks_before_it_stops_the_answer_of_another(own, headers, kind, quick):
    """An agent, a program or another window keeps its answer until the user agrees to stop it."""
    unload_all(own)
    own.load(DENSE)
    answer, chunks = endless_answer(own, DENSE, headers)
    reading = Reading(chunks)
    try:
        started = time.monotonic()
        refused = own.call("POST", "/models/unload", {"model": DENSE, "wait": True}, timeout=60)
        assert refused.status_code == 409, refused.text
        error = refused.json()["error"]
        assert error["spark_edge_code"] == "SE-BUSY-UNLOAD" and error["busy_model"] == DENSE and error["kind"] == kind, error
        assert not quick or time.monotonic() - started < 3
        reading.goes_on()
        assert own.model_status(DENSE) == "loaded"
        # without the new fields the refusal stays as it was
        assert own.call("POST", "/models/unload", {"model": DENSE}, timeout=60).json()["error"]["spark_edge_code"] == "SE-BUSY-ACTIVE-REQUESTS"

        stopped = own.call("POST", "/models/unload", {"model": DENSE, "stop": True}, timeout=120)
        assert stopped.status_code == 200, stopped.text
        assert own.model_status(DENSE) == "unloaded"
    finally:
        answer.close()
    wait_until(lambda: active_requests(own) == 0, 20, "no request stays registered after the unload")


def test_background_work_does_not_hold_an_unload(own):
    """A title or reading ahead gets a few seconds and then ends, without a question."""
    unload_all(own)
    own.load(DENSE)
    answer, _ = endless_answer(own, DENSE, {"User-Agent": BROWSER, "X-Spark-Priority": "background"})
    try:
        unloaded = own.call("POST", "/models/unload", {"model": DENSE, "wait": True}, timeout=60)
        assert unloaded.status_code == 200, unloaded.text
        assert own.model_status(DENSE) == "unloaded"
    finally:
        answer.close()
    wait_until(lambda: active_requests(own) == 0, 20, "no request stays registered")
