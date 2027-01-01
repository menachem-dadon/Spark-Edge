# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Which settings of a model work at once and which wait for a load, with an engine that really runs.

The model is tiny and random. It writes nonsense, but the engine builds its prompt, ends its thinking and keeps its cache as for
every other model.
"""
import json
from pathlib import Path
import random
import subprocess
import tempfile
from types import SimpleNamespace
import urllib.parse

import pytest

from harness import EXE, Manager, wait_until

TEMPLATES = Path(__file__).resolve().parents[3] / "models" / "templates"
# The prompt of this template ends with an open thinking block, so the budget counts from the first token.
SWITCH = str(TEMPLATES / "Qwen3.5-4B.jinja")
# This one takes the depth by name, and refuses a name that it does not know.
LEVELS = """{%- if reasoning_effort is defined and reasoning_effort not in ['low', 'medium', 'high'] %}{{ raise_exception('Unknown effort') }}{% endif -%}
Reasoning: {{ reasoning_effort if reasoning_effort is defined else 'medium' }}
{% for message in messages %}{{ message.role }}: {{ message.content }}
{% endfor %}{% if add_generation_prompt %}assistant: {% endif %}"""
SMALL = dict(context_mode="manual", ctx_size=2048, inference_threads=2)
ASK = [{"role": "user", "content": "ABC"}]


@pytest.fixture(scope="module")
def tiny(manager):
    with tempfile.TemporaryDirectory(prefix="spark-edge-הגדרות-", ignore_cleanup_errors=True) as folder:
        root = Path(folder).resolve()
        models = root / "models"
        models.mkdir()
        # The tokens of this model have no space before them, so the engine finds where its thinking starts and ends.
        subprocess.run([str(manager.bin_dir / ("test-moe-regression" + EXE)), "--wave-c-fixtures-only"], cwd=models,
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        levels = root / "levels.jinja"
        levels.write_text(LEVELS, encoding="utf-8")
        instance = Manager(manager.bin_dir, root / "state", root / "manager.log")
        try:
            instance.start(models, models_max=1)
            yield SimpleNamespace(manager=instance, levels=str(levels), model=instance.model_id_for(models / "test-dense-regression.gguf"),
                                  table=instance.model_id_for(models / "test-qwen38.gguf"))
        finally:
            instance.stop()


def query(model):
    return "?" + urllib.parse.urlencode({"model": model})


def state_of(tiny):
    return tiny.manager.api("GET", "/api/model-profile" + query(tiny.model))


def save(tiny, **changes):
    return tiny.manager.api("POST", "/api/model-profile", {"model": tiny.model, "profile": changes, "revision": state_of(tiny)["revision"]})


def load(tiny, **changes):
    """Loads the model with these settings alone."""
    tiny.manager.api("DELETE", "/api/model-profile" + query(tiny.model))
    save(tiny, **{**SMALL, **changes})
    tiny.manager.load(tiny.model)
    assert state_of(tiny)["pending"] is False
    return engine_of(tiny)


def engine_args(tiny):
    return next(row for row in tiny.manager.api("GET", "/models")["data"] if row["id"] == tiny.model)["status"]["args"]


def engine_of(tiny):
    """The port of the engine process of the model. Each load starts a process on another port."""
    args = engine_args(tiny)
    return args[args.index("--port") + 1]


def chat(tiny, **body):
    answer = tiny.manager.api("POST", "/v1/chat/completions", {"model": tiny.model, "messages": ASK, "max_tokens": 60, "temperature": 0, "ignore_eos": True, "verbose": True, **body})
    message = answer["choices"][0]["message"]
    return SimpleNamespace(thought=len(message.get("reasoning_content") or ""), said=len(message.get("content") or ""), prompt=answer["__verbose"]["prompt"].replace("\u2581", " "))


def test_the_thinking_of_a_model_is_known_before_it_loads(tiny):
    """The page of a model shows the depth without loading it, so it must know what the engine will say."""
    for template, levels in ((SWITCH, []), (tiny.levels, ["low", "medium", "high"])):
        tiny.manager.api("DELETE", "/api/model-profile" + query(tiny.model))
        before = save(tiny, **SMALL, chat_template_file=template)["thinking"]
        assert before["supports_thinking"] is (levels == []) and before["reasoning_effort_levels"] == levels
        tiny.manager.load(tiny.model)
        assert tiny.manager.api("GET", "/props" + query(tiny.model))["chat_template_caps"] == before
    # without a template of its own the model does not think
    assert save(tiny, chat_template_file="")["thinking"]["supports_thinking"] is False


def test_a_saved_depth_works_at_once_for_programs_that_choose_none(tiny):
    engine = load(tiny, chat_template_file=SWITCH)
    # nobody chose a depth: the model thinks without an end, as the engine does by itself
    free = chat(tiny)
    assert free.thought > 50 and free.said == 0
    saved = save(tiny, reasoning="low", chat_reasoning={"tokens": {"low": 12}})
    assert saved["pending"] is False and saved["pending_changes"] == {}
    low = chat(tiny)
    assert 0 < low.thought <= 14 and low.said > 0
    # the budget of the level from the general chat settings, when the model has none of its own
    save(tiny, chat_reasoning={})
    ui = tiny.manager.api("GET", "/api/ui-preferences")
    tiny.manager.api("POST", "/api/ui-preferences", {"revision": ui["revision"], "values": {"chat": {"reasoningLow": 25}}})
    assert low.thought < chat(tiny).thought <= 27
    save(tiny, reasoning="off")
    off = chat(tiny)
    assert off.thought == 0 and off.said > 0 and off.prompt.rstrip().endswith("</think>")
    # a program that chooses by itself gets what it asked for
    assert chat(tiny, chat_template_kwargs={"enable_thinking": True}).thought > 50
    assert chat(tiny, thinking_budget_tokens=6).prompt.rstrip().endswith("<think>")
    # the other two protocols
    messages = tiny.manager.api("POST", "/v1/messages", {"model": tiny.model, "messages": ASK, "max_tokens": 60, "temperature": 0})
    assert "thinking" not in [part["type"] for part in messages["content"]]
    save(tiny, reasoning="low")
    messages = tiny.manager.api("POST", "/v1/messages", {"model": tiny.model, "messages": ASK, "max_tokens": 60, "temperature": 0})
    thought = next(part["thinking"] for part in messages["content"] if part["type"] == "thinking")
    assert len(thought) <= 27
    responses = tiny.manager.api("POST", "/v1/responses", {"model": tiny.model, "input": "ABC", "max_output_tokens": 60, "temperature": 0})
    thought = "".join(part["text"] for item in responses["output"] if item["type"] == "reasoning" for part in item["content"])
    assert 0 < len(thought) <= 27
    assert engine_of(tiny) == engine, "the model loaded again"


def test_a_saved_level_goes_to_a_template_by_its_name(tiny):
    engine = load(tiny, chat_template_file=tiny.levels)
    assert "Reasoning: medium" in chat(tiny).prompt
    assert save(tiny, reasoning="high")["pending"] is False
    assert "Reasoning: high" in chat(tiny).prompt
    # a level that this model does not have gives the closest one
    save(tiny, reasoning="max")
    assert "Reasoning: high" in chat(tiny).prompt
    assert "Reasoning: low" in chat(tiny, reasoning_effort="low").prompt
    assert engine_of(tiny) == engine
    refused = tiny.manager.call("POST", "/api/model-profile", {"model": tiny.model, "profile": {"reasoning": "a b\nport = 1"}})
    assert refused.status_code == 400


def test_the_length_of_a_reused_part_works_at_once(tiny):
    """The engine reads n_cache_reuse from each request, so a saved length needs no load."""
    engine = load(tiny)
    calls = 0

    def reused(body=None):
        # another text each time, so nothing of it is in the cache. The second prompt lost the start of the first one.
        nonlocal calls
        calls += 1
        letters = random.Random(calls)
        shared = "".join(letters.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(120))
        for start in ("A" * 40, ""):
            answer = tiny.manager.api("POST", "/v1/completions", {"model": tiny.model, "prompt": start + shared, "max_tokens": 2, "temperature": 0, "id_slot": 0, **(body or {})})
        return answer["timings"]["cache_n"]

    # the default length is 256, and the shared part has 120 tokens
    assert reused() < 20
    saved = save(tiny, cache_reuse=32)
    assert saved["pending"] is False and "cache_reuse" not in saved["reload_keys"]
    assert reused() > 90
    assert reused({"n_cache_reuse": 0}) < 20, "a program chose by itself"
    assert save(tiny, cache_reuse=0)["pending"] is False
    assert reused() < 20
    assert engine_of(tiny) == engine


AT_ONCE = {
    "reasoning": "high",
    "chat_reasoning": {"tokens": {"high": 4000}, "message": "Time to answer."},
    "knowledge_cutoff": "June 2026",
    "chat_context": "off",
    "cache_reuse": 128,
}
# Nothing uses these now: the method is off, the model has no image part, no table on the drive, and the plan chooses the cache.
UNUSED = {
    "mtp_draft_tokens": 7, "mtp_min_tokens": 1, "mtp_p_min": 0.3, "mtp_cache_mib": 300, "mtp_threads": 3, "mtp_backend_sampling": False,
    "ngram_options": {"ngram-simple-size-n": 20}, "image_max_tokens": 512, "ple_cache_mib": 128, "cache": 4096,
}
AFTER_A_LOAD = {
    "ctx_size": 1024, "cache_type_k": "bf16", "cache_type_v": "bf16", "gpu_layers": 1, "inference_threads": 1, "chat_template_file": SWITCH,
    "speculative_types": "ngram-simple", "batch_size": 512, "ubatch_size": 128, "ctx_checkpoints": 8, "cache_ram_mib": 64,
    "context_shift": True, "mode": "os", "dense_residency": "mmap", "cpu_repack": "off",
}


def test_only_what_the_engine_gets_at_a_load_waits_for_one(tiny):
    engine = load(tiny)
    applied = state_of(tiny)["profile"]
    for changes in (AT_ONCE, UNUSED):
        for key, value in changes.items():
            saved = save(tiny, **{key: value})
            assert saved["profile"][key] == value, key
            assert saved["pending"] is False, key
            assert key not in saved["reload_keys"], key
    for key, value in AFTER_A_LOAD.items():
        assert key in state_of(tiny)["reload_keys"], f"{key} gets its sign before it is changed"
        saved = save(tiny, **{key: value})
        assert saved["pending"] is True, key
        # the button that gives up the change puts back this setting, and leaves what works at once
        assert saved["pending_changes"] == {key: applied[key]}, key
        assert save(tiny, **saved["pending_changes"])["pending"] is False, key
    now = state_of(tiny)["profile"]
    assert {key: now[key] for key in {**AT_ONCE, **UNUSED}} == {**AT_ONCE, **UNUSED}
    chat(tiny)
    assert engine_of(tiny) == engine, "nothing here loads the model again"

    # an apply with nothing that waits leaves the model alone
    tiny.manager.api("POST", "/api/model-apply", {"model": tiny.model})
    assert engine_of(tiny) == engine
    # and one that has something loads it, with all that was saved
    save(tiny, cache_type_k="bf16", inference_threads=1)
    assert tiny.manager.api("POST", "/api/model-apply", {"model": tiny.model})["pending"] is False
    wait_until(lambda: tiny.manager.model_status(tiny.model) == "loaded", 60, "the model loads again")
    args = engine_args(tiny)
    assert engine_of(tiny) != engine
    assert args[args.index("--cache-type-k") + 1] == "bf16" and args[args.index("--threads") + 1] == "1" and args[args.index("--cache-reuse") + 1] == "128"


def test_the_cache_of_the_table_counts_only_where_the_engine_reads_one(tiny):
    """One architecture reads its embedding table from the drive, through this cache. The page shows the setting by the same number."""
    rows = {row["id"]: row["metadata"] for row in tiny.manager.api("GET", "/api/library")["models"]}
    assert rows[tiny.table]["streamed_bytes"] > 0 and rows[tiny.model]["streamed_bytes"] == 0
    assert "ple_cache_mib" in tiny.manager.api("GET", "/api/model-profile" + query(tiny.table))["reload_keys"]
    assert "ple_cache_mib" not in state_of(tiny)["reload_keys"]


def test_settings_of_a_method_wait_only_while_it_runs(tiny):
    load(tiny, speculative_types="ngram-simple")
    args = engine_args(tiny)
    assert args[args.index("--spec-type") + 1] == "ngram-simple"
    # the limits of the draft file are not for this method
    assert not any(arg.startswith("--spec-draft") for arg in args), args
    keys = state_of(tiny)["reload_keys"]
    assert "ngram_options" in keys and "mtp_draft_tokens" not in keys
    assert save(tiny, mtp_draft_tokens=9)["pending"] is False
    # the same number as the engine uses by itself is no change
    assert save(tiny, ngram_options={"ngram-simple-size-n": 12, "ngram-mod-n-max": 80})["pending"] is False
    saved = save(tiny, ngram_options={"ngram-simple-size-n": 6})
    assert saved["pending"] is True and saved["pending_changes"] == {"ngram_options": {}}


def test_several_methods_together_become_the_main_one(tiny):
    """Settings from a version that could run methods together."""
    tiny.manager.stop()
    path = tiny.manager.state_dir / "config.json"
    config = json.loads(path.read_text(encoding="utf-8"))
    config["profiles"][tiny.model] = {**SMALL, "speculative_types": "ngram-mod,ngram-simple", "mtp_enabled": False}
    path.write_text(json.dumps(config), encoding="utf-8")
    models = Path(config["router"]["model_directory"])
    tiny.manager.start(models, models_max=1)
    assert state_of(tiny)["profile"]["speculative_types"] == "ngram-mod"
    # the model has no prediction layers, so the method that it can run is the main one
    saved = save(tiny, speculative_types="ngram-simple,draft-mtp", mtp_enabled=True)["profile"]
    assert (saved["speculative_types"], saved["mtp_enabled"]) == ("ngram-simple", False)
    tiny.manager.load(tiny.model)
    args = engine_args(tiny)
    assert args[args.index("--spec-type") + 1] == "ngram-simple"
