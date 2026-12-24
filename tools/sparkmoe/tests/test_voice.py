# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Speech to text (wave UI-11): the models, the helper process, and what a recording may be. A small script stands in for the
helper. With SPARK_EDGE_VOICE_MODEL_DIR (a folder with ivrit-zipformer, whisper-tiny and samples) the real one runs too."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
from urllib.parse import quote

import pytest

from harness import EXE, Manager, wait_until
from test_model_names_drafts import model_keys, write_gguf

HEBREW = "ivrit-zipformer"
MANY = "whisper-tiny"
FILES = {
    HEBREW: {"encoder.int8.onnx": 70478964, "decoder.int8.onnx": 1049105, "joiner.int8.onnx": 771805, "tokens.txt": 17086},
    MANY: {"encoder.int8.onnx": 12937772, "decoder.int8.onnx": 89855401, "tokens.txt": 816730},
}
REAL = os.environ.get("SPARK_EDGE_VOICE_MODEL_DIR")


def wav(samples, rate=16000, channels=1):
    sound = struct.pack(f"<{len(samples)}h", *samples)
    return b"RIFF" + struct.pack("<I", 36 + len(sound)) + b"WAVEfmt " + struct.pack("<IHHIIHH", 16, 1, channels, rate, rate * 2 * channels, 2 * channels, 16) + b"data" + struct.pack("<I", len(sound)) + sound


def install(state_dir, model):
    folder = state_dir / "voice-models" / model
    folder.mkdir(parents=True, exist_ok=True)
    for name, size in FILES[model].items():
        with open(folder / name, "wb") as file:
            file.truncate(size)
    return folder


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-קול-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        # A Gemma 4 E2B that cannot hear yet, one in a folder with another model, and a model with a projector that only hears.
        gemma = model_keys(**{"general.architecture": "gemma4", "gemma4.embedding_length": 1536, "gemma4.block_count": 1, "gemma4.context_length": 4096})
        for folder in ("alone", "together", "hears"):
            (models / folder).mkdir(parents=True)
        write_gguf(models / "alone" / "Gemma-Alone-Q4_K_M.gguf", gemma)
        write_gguf(models / "together" / "Gemma-Together-Q4_K_M.gguf", gemma)
        write_gguf(models / "together" / "Other-Q4_K_M.gguf", model_keys())
        write_gguf(models / "hears" / "Listener-Q4_K_M.gguf", model_keys())
        write_gguf(models / "hears" / "mmproj-Listener.gguf", {"general.architecture": "clip", "clip.has_audio_encoder": True, "clip.has_vision_encoder": False})
        helper = Path(__file__).with_name("fake_voice_helper.py")
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log", env={
            "SPARKMOE_VOICE_HELPER": f'"{sys.executable}" "{helper}"', "SPARKMOE_VOICE_IDLE_SECONDS": "3"})
        for model in FILES:
            install(instance.state_dir, model)
        try:
            instance.start(models)
            yield instance
        finally:
            instance.stop()


def voice(manager):
    return manager.api("GET", "/api/voice")


def row(manager, model):
    return next(item for item in voice(manager)["models"] if item["id"] == model)


def transcribe(manager, samples, model=HEBREW, language="he", data=None):
    return manager.call("POST", f"/api/voice/transcribe?model={model}&language={language}", data=wav(samples) if data is None else data, headers={"Content-Type": "audio/wav"})


def test_the_models_and_their_state(own):
    state = voice(own)
    assert state["available"] is True
    assert [item["id"] for item in state["models"]] == [HEBREW, "whisper-tiny", "whisper-base", "whisper-small", "whisper-turbo"]
    hebrew = row(own, HEBREW)
    assert hebrew["languages"] == ["he"] and hebrew["size_bytes"] == sum(FILES[HEBREW].values()) and hebrew["installed"] is True
    assert hebrew["credit"] == "ivrit.ai" and hebrew["license"] == "CC-BY-4.0"
    assert row(own, "whisper-base")["installed"] is False


def test_a_recording_becomes_text_and_the_next_one_uses_the_same_process(own):
    first = transcribe(own, [5] * 1600).json()
    assert first["text"].startswith(f"שמעתי 1600 zipformer {HEBREW} ") and first["language"] == "he" and first["model"] == HEBREW
    assert voice(own)["loaded"] == HEBREW
    second = transcribe(own, [5] * 16000).json()
    assert second["text"].split()[-1] == first["text"].split()[-1]
    # another model takes its place, and the language can stay open
    other = transcribe(own, [5] * 320, model=MANY, language="").json()
    assert other["text"].startswith(f"שמעתי 320 whisper {MANY} ") and other["language"] == "xx"
    assert voice(own)["loaded"] == MANY


def test_recordings_wait_for_each_other(own):
    with ThreadPoolExecutor(4) as pool:
        answers = list(pool.map(lambda count: transcribe(own, [5] * count).json()["text"].split()[1], range(100, 500, 100)))
    assert answers == ["100", "200", "300", "400"]


def test_the_model_loads_before_the_first_recording_and_leaves_after_a_while(own):
    assert own.api("POST", "/api/voice/prepare", {"model": HEBREW}) == {"ok": True}
    assert voice(own)["loaded"] == HEBREW
    wait_until(lambda: voice(own)["loaded"] == "", 15, "the speech model leaves the memory")


@pytest.mark.parametrize("sample", [13, 14])
def test_a_failure_in_the_helper_does_not_hurt_the_next_recording(own, sample):
    failed = transcribe(own, [sample] * 100)
    assert failed.status_code == 500 and failed.json()["code"] == "voice-failed"
    assert transcribe(own, [5] * 100).status_code == 200


def test_a_model_that_does_not_load(own):
    broken = own.state_dir / "voice-models" / MANY / "broken"
    own.api("POST", "/api/voice/prepare", {"model": HEBREW})
    broken.touch()
    try:
        answer = own.call("POST", "/api/voice/prepare", {"model": MANY})
        assert answer.status_code == 500 and answer.json()["code"] == "voice-failed"
    finally:
        broken.unlink()


def test_requests_that_are_refused(own):
    for data in (b"", b"not a recording", wav([5] * 10, rate=44100), wav([5] * 10, channels=2)):
        answer = transcribe(own, [], data=data)
        assert answer.status_code == 400 and answer.json()["code"] == "voice-request", data[:20]
    assert transcribe(own, [5] * 10, language="../x").status_code == 400
    assert transcribe(own, [5] * 10, model="other").json()["code"] == "voice-unknown"
    missing = transcribe(own, [5] * 10, model="whisper-base")
    assert missing.status_code == 409 and missing.json()["code"] == "voice-missing"
    # a page of another site cannot use the microphone's way in
    assert own.call("POST", "/api/voice/prepare", {"model": HEBREW}, headers={"Origin": "https://example.com"}).status_code == 403


def test_downloads_follow_the_setting(own):
    own.api("POST", "/api/downloads/settings", {"huggingface": False})
    try:
        answer = own.call("POST", "/api/voice/models/download", {"model": "whisper-base"})
        assert answer.status_code == 403 and answer.json()["code"] == "voice-offline"
    finally:
        own.api("POST", "/api/downloads/settings", {"huggingface": True})
    assert own.call("POST", "/api/voice/models/download", {"model": "../x"}).status_code == 404


def test_a_model_is_removed_also_while_it_is_loaded(own):
    own.api("POST", "/api/voice/prepare", {"model": MANY})
    own.api("POST", "/api/voice/models/remove", {"model": MANY})
    assert row(own, MANY)["installed"] is False and voice(own)["loaded"] == ""
    assert not (own.state_dir / "voice-models" / MANY).exists()
    install(own.state_dir, MANY)
    assert row(own, MANY)["installed"] is True


def test_nothing_of_a_recording_stays(own):
    transcribe(own, [5] * 777)
    texts = [path for path in own.state_dir.rglob("*") if path.is_file() and path.suffix in {".json", ".log", ".txt", ".jsonl"} and path.stat().st_size < 1 << 20]
    assert texts and not [path for path in texts if "שמעתי" in path.read_text(encoding="utf-8", errors="replace")]


def library(manager):
    return {Path(model["path"]).stem: model for model in manager.api("GET", "/api/library")["models"]}


def test_a_model_that_can_get_sight_and_hearing(own):
    models = library(own)
    assert models["Gemma-Alone-Q4_K_M"]["part"] == {"size_bytes": 557368096, "vision": True, "audio": True}
    # The part joins every model of its folder, so it is not offered next to another model.
    assert "part" not in models["Gemma-Together-Q4_K_M"] and "part" not in models["Other-Q4_K_M"]
    listener = models["Listener-Q4_K_M"]
    assert listener["projector"] == {"vision": False, "audio": True} and "part" not in listener
    plan = own.api("GET", "/api/model-profile?model=" + listener["id"])["recommendation"]
    assert plan["supports_vision"] is False and plan["supports_audio"] is True
    refused = own.call("POST", "/api/downloads/part", {"model": models["Gemma-Together-Q4_K_M"]["id"]})
    assert refused.status_code == 400 and "no part to add" in refused.json()["error"]
    own.api("POST", "/api/downloads/settings", {"huggingface": False})
    try:
        # With Hugging Face off nothing is searched and nothing is downloaded.
        assert own.api("POST", "/api/library/parts", {}) == {"searching": 0}
        refused = own.call("POST", "/api/downloads/part", {"model": models["Gemma-Alone-Q4_K_M"]["id"]})
        assert refused.status_code == 400 and "Hugging Face" in refused.json()["error"]
        assert own.api("GET", "/api/downloads")["jobs"] == []
    finally:
        own.api("POST", "/api/downloads/settings", {"huggingface": True})


def test_the_search_finds_the_words_of_a_voice_message(own):
    voice_message = {"type": "audio", "name": "Voice message.wav", "mime": "audio/wav", "url": "/api/attachments/" + "0" * 64 + ".wav", "transcript": "מתי יוצאת הרכבת לחיפה"}
    messages = [{"id": "m1", "role": "user", "content": "", "parent": None, "children": [], "created_at": 1, "extra": [voice_message]}]
    saved = own.api("POST", "/api/conversations", {"name": "נסיעה", "model": None, "settings": {}, "messages": messages, "current": "m1"})["id"]
    found = own.api("GET", "/api/conversations?q=" + quote("הרכבת"))["conversations"]
    assert [item["id"] for item in found] == [saved]
    assert found[0]["match"] == "message" and found[0]["message"] == "m1" and "הרכבת" in found[0]["snippet"]


@pytest.mark.skipif(not REAL, reason="set SPARK_EDGE_VOICE_MODEL_DIR to a folder with the speech models and samples")
def test_the_real_helper(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-קול-אמיתי-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        (root / "models").mkdir()
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log")
        for model in FILES:
            target = instance.state_dir / "voice-models" / model
            target.mkdir(parents=True)
            for name in FILES[model]:
                shutil.copyfile(next(path for path in (Path(REAL) / model / name, Path(REAL) / model / f"tiny-{name}") if path.exists()), target / name)
        try:
            instance.start(root / "models")
            sample = (Path(REAL) / "samples" / "he1.wav").read_bytes()
            hebrew = transcribe(instance, [], data=sample).json()
            assert "אני רוצה לבדוק" in hebrew["text"]
            for language in ("", "he"):
                many = transcribe(instance, [], data=sample, model=MANY, language=language).json()
                assert "אני רוצה לבדוק" in many["text"] and many["language"] == "he"
            # one minute of speech, in pieces of up to 28 seconds
            sound = sample[sample.index(b"data") + 8:]
            pause = bytes(16000)
            long = (sound + pause) * 12
            body = sample[:sample.index(b"data")] + b"data" + struct.pack("<I", len(long)) + long
            assert transcribe(instance, [], data=body).json()["text"].count("אני רוצה") >= 10
            assert transcribe(instance, [], data=body, model=MANY).json()["text"].count("אני רוצה") >= 10
            # silence gives no words
            assert transcribe(instance, [0] * 48000, model=MANY).json()["text"] == ""
        finally:
            instance.stop()
