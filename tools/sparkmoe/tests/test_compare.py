# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Two models side by side (wave UI-11): room for the second one, both loaded above the limit, the processor, and the end."""
from pathlib import Path
import shutil
import tempfile
import time

import pytest

from harness import Manager, generate_fixtures, wait_until

FIRST = "test-dense-regression"
SECOND = "test-sharded"
THIRD = "test-third"
SMALL = dict(context_mode="manual", memory_mode="manual", inference_threads=2, ctx_size=256, parallel=1)
BROWSER = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-השוואה-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        shutil.copyfile(models / f"{FIRST}.gguf", models / f"{THIRD}.gguf")
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log", env={"SPARKMOE_PAIR_IDLE_SECONDS": "4"})
        try:
            instance.start(models, models_max=1)
            # The least that a user can keep for Windows, so the other programs of a busy computer do not decide the plans.
            instance.api("POST", "/api/application", {"memory_reserve_mib": 512})
            for model in (FIRST, THIRD):
                instance.configure(model, mode="off", batch_size=64, ubatch_size=64, context_shift=True, **SMALL)
            # the second model keeps its automatic settings
            yield instance
        finally:
            instance.stop()


@pytest.fixture(autouse=True)
def empty(own):
    yield
    own.api("DELETE", "/api/compare")
    for row in own.api("GET", "/models")["data"]:
        if row["status"]["value"] != "unloaded":
            own.api("POST", "/models/unload", {"model": row["id"], "stop": True})


def running(manager):
    return {row["id"] for row in manager.api("GET", "/models", timeout=10)["data"] if row["status"]["value"] == "loaded"}


def engine_log(manager):
    manager.api("GET", "/api/logs/events?limit=1")  # writes what still waits in memory
    return "\n".join(path.read_text(encoding="utf-8", errors="replace") for path in sorted((manager.state_dir / "logs").glob("*.log")))


def wait_for_log(manager, text, times, what):
    # A slow computer needs more than the second or two of a fast one. What the log says instead goes into the failure.
    try:
        wait_until(lambda: engine_log(manager).count(text) >= times, 40, what)
    except TimeoutError as error:
        raise AssertionError(f"{error}\n" + "\n".join(engine_log(manager).splitlines()[-25:])) from None


def saved_prompts_mib(manager, model):
    args = next(row for row in manager.api("GET", "/models")["data"] if row["id"] == model)["status"]["args"]
    return int(args[args.index("--cache-ram") + 1])


def fit(manager, first=FIRST, second=SECOND):
    return manager.api("GET", f"/api/compare?first={first}&second={second}")


def beside(manager, first=FIRST, second=SECOND):
    manager.api("POST", "/api/compare", {"first": first, "second": second})
    wait_until(lambda: manager.model_status(second) == "loaded", 60, "the second model loads")


def answer_of(manager, model):
    body = {"model": model, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 100000, "ignore_eos": True, "temperature": 0, "stream": True}
    answer = manager.call("POST", "/v1/chat/completions", body, headers={"User-Agent": BROWSER, "X-Spark-Autoload": "never"}, stream=True, timeout=120)
    assert answer.status_code == 200, answer.text
    chunks = answer.iter_lines()
    for _ in range(5):
        next(chunks)
    return answer, chunks


def test_the_second_model_loads_next_to_the_first_and_leaves_at_the_end(own):
    own.load(FIRST)
    room = fit(own)
    assert room["fit"] in ("fits", "tight") and not room["loaded"] and not room["pair"] and room["size_mib"] > 0, room
    beside(own)
    assert running(own) == {FIRST, SECOND}
    assert fit(own)["pair"] and fit(own)["loaded"]
    # the small plan: nothing is kept for saved prompts
    assert saved_prompts_mib(own, SECOND) == 0
    own.api("DELETE", "/api/compare")
    assert running(own) == {FIRST}
    # alone it gets its full plan again
    own.load(SECOND)
    assert running(own) == {SECOND}
    assert saved_prompts_mib(own, SECOND) > 0


def test_both_answers_share_the_processor(own):
    own.load(FIRST)
    first, chunks = answer_of(own, FIRST)
    try:
        # the first answer goes on while the second model loads
        beside(own)
        next(chunks)
        second, others = answer_of(own, SECOND)
        try:
            wait_for_log(own, "uses half of the processor", 2, "both get half of the processor")
            next(chunks)
            next(others)
        finally:
            second.close()
        # the one that still writes gets all of it
        wait_for_log(own, f"{FIRST} uses the whole processor", 1, "the first gets the whole processor")
        next(chunks)
    finally:
        first.close()


def test_the_order_of_the_models_does_not_matter(own):
    own.load(FIRST)
    beside(own)
    beside(own, SECOND, FIRST)
    own.api("DELETE", "/api/compare")
    assert running(own) == {FIRST}


def test_a_column_gets_another_model(own):
    own.load(FIRST)
    beside(own)
    # the first model is replaced, and the second one stays
    beside(own, SECOND, THIRD)
    assert running(own) == {SECOND, THIRD}
    # the last one is replaced
    beside(own, SECOND, FIRST)
    assert running(own) == {SECOND, FIRST}


def test_another_model_takes_the_place_of_both(own):
    own.load(FIRST)
    beside(own)
    own.load(THIRD)
    assert running(own) == {THIRD}


def test_a_choice_asks_before_it_stops_one_of_two_answers(own):
    own.load(FIRST)
    beside(own)
    answer, chunks = answer_of(own, FIRST)
    try:
        refused = own.call("POST", "/models/load", {"model": THIRD}, timeout=60)
        assert refused.status_code == 409 and refused.json()["error"]["busy_model"] == FIRST, refused.text
        # a question that was not answered changes nothing
        next(chunks)
        assert running(own) == {FIRST, SECOND}
    finally:
        answer.close()


def test_a_comparison_that_nobody_uses_ends(own):
    own.load(FIRST)
    beside(own)
    wait_until(lambda: running(own) == {FIRST}, 20, "the second model leaves by itself")
    assert not fit(own)["pair"]


def test_refused(own):
    same = own.call("POST", "/api/compare", {"first": FIRST, "second": FIRST})
    assert same.status_code == 400, same.text
    unknown = own.call("POST", "/api/compare", {"first": FIRST, "second": "nothing"})
    assert unknown.status_code in (400, 404), unknown.text
    # a context that no computer has room for
    own.configure(THIRD, ctx_size=1048576, parallel=1, ctx_checkpoints=100)
    try:
        own.load(FIRST)
        room = fit(own, second=THIRD)
        if room["fit"] == "none":
            assert room["missing_mib"] > 0
            full = own.call("POST", "/api/compare", {"first": FIRST, "second": THIRD})
            assert full.status_code == 409 and full.json()["error"]["spark_edge_code"] == "SE-LOAD-NO-ROOM", full.text
            assert running(own) == {FIRST}
        else:
            assert room["fit"] in ("fits", "tight")
    finally:
        own.configure(THIRD, ctx_size=256, ctx_checkpoints=32)
