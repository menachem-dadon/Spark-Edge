# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Model names from the GGUF metadata, names the user gave, and the draft files that the speculative decoding menu offers."""
import json
import struct
import tempfile
from pathlib import Path

import pytest

from harness import Manager, wait_until

ALL_TYPES = {"draft-simple", "draft-eagle3", "draft-mtp", "draft-dflash", "draft-dflash2", "draft-dspark", "draft-lilicorr",
             "ngram-simple", "ngram-map-k", "ngram-map-k4v", "ngram-mod", "ngram-cache"}


def _string(text):
    data = text.encode("utf-8")
    return struct.pack("<Q", len(data)) + data


def _value(value):
    """The GGUF type and bytes of a value: bool, int (uint32), str, or a list of str."""
    if isinstance(value, bool):
        return 7, struct.pack("<B", 1 if value else 0)
    if isinstance(value, int):
        return 4, struct.pack("<I", value)
    if isinstance(value, str):
        return 8, _string(value)
    return 9, struct.pack("<IQ", 8, len(value)) + b"".join(_string(item) for item in value)


def write_gguf(path, metadata, tensors=()):
    """A small GGUF file with these keys and one-number F32 tensors of these names."""
    head = b"GGUF" + struct.pack("<IQQ", 3, len(tensors), len(metadata))
    for key, value in metadata.items():
        kind, data = _value(value)
        head += _string(key) + struct.pack("<I", kind) + data
    for index, name in enumerate(tensors):
        head += _string(name) + struct.pack("<I", 1) + struct.pack("<Q", 1) + struct.pack("<I", 0) + struct.pack("<Q", index * 32)
    head += b"\0" * (-len(head) % 32)
    body = b"".join(struct.pack("<f", 1.0) + b"\0" * 28 for _ in tensors)
    Path(path).write_bytes(head + body)


TOKENS = [f"t{i}" for i in range(300)]


def model_keys(**extra):
    keys = {"general.architecture": "llama", "llama.embedding_length": 64, "llama.block_count": 1, "llama.context_length": 4096,
            "tokenizer.ggml.model": "gpt2", "tokenizer.ggml.tokens": TOKENS, "tokenizer.ggml.bos_token_id": 1,
            "tokenizer.ggml.add_bos_token": False}
    keys.update(extra)
    return keys


@pytest.fixture(scope="module")
def own(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-שמות-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        (models / "pair").mkdir(parents=True)
        (models / "family").mkdir()
        # A model with no MTP layers and its MTP file next to it: the folder scan pairs them.
        write_gguf(models / "pair" / "Paired-Model-7B-Q4_K_M.gguf", model_keys(**{"general.name": "Paired-Model-7B"}))
        write_gguf(models / "pair" / "mtp-Paired-Model-7B.gguf", model_keys(**{"llama.nextn_predict_layers": 1}))
        # A model with clean metadata, a small model with the same vocabulary, one with another vocabulary, and a DSpark file.
        write_gguf(models / "family" / "Qwen3.5-4B-UD-Q4_K_XL.gguf",
                   model_keys(**{"general.basename": "Qwen3.5", "general.size_label": "4B", "general.description": "x" * 200000}))
        write_gguf(models / "family" / "Tiny-0.5B-Q8_0.gguf", model_keys(**{"general.name": "Tiny"}))
        write_gguf(models / "family" / "Other-0.5B-Q8_0.gguf", model_keys(**{"general.name": "Other", "tokenizer.ggml.tokens": [f"o{i}" for i in range(300)]}))
        write_gguf(models / "family" / "Qwen3.5-4B-DSpark.gguf", {"general.architecture": "dflash", "dflash.embedding_length": 64}, ["markov_w1.weight"])
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log")
        instance.root = root
        instance.models = models
        try:
            instance.start(models, models_max=1)
            yield instance
        finally:
            instance.stop()


def entry(manager, file_name):
    return next(model for model in manager.api("GET", "/api/library")["models"] if Path(model["path"]).name == file_name)


def speculation(manager, model_id):
    return manager.api("GET", "/api/model-profile?model=" + model_id)["speculation"]


def test_names_come_from_the_metadata_and_a_given_name_stays(own):
    model = entry(own, "Qwen3.5-4B-UD-Q4_K_XL.gguf")
    assert model["display_name"] == "Qwen3.5 4B" and model["auto_name"] == "Qwen3.5 4B" and model["name_custom"] is False
    # The id still comes from the file name, so saved settings keep their model.
    assert model["id"] == "qwen3.5-4b-ud-q4-k-xl"
    assert model["metadata"]["quant"] == "UD-Q4_K_XL" and model["metadata"]["basename"] == "Qwen3.5"
    assert entry(own, "Paired-Model-7B-Q4_K_M.gguf")["display_name"] == "Paired Model 7B"

    own.api("PATCH", "/api/library", {"id": model["id"], "display_name": "My Qwen"})
    renamed = entry(own, "Qwen3.5-4B-UD-Q4_K_XL.gguf")
    assert renamed["display_name"] == "My Qwen" and renamed["name_custom"] is True
    own.api("PATCH", "/api/library", {"id": model["id"], "display_name": "Qwen3.5 4B"})
    assert entry(own, "Qwen3.5-4B-UD-Q4_K_XL.gguf")["name_custom"] is False
    own.api("PATCH", "/api/library", {"id": model["id"], "display_name": "My Qwen"})


def test_a_library_from_before_gets_clean_names_and_keeps_given_ones(own):
    """A library saved before names came from the metadata: the file name was the default name, any other name was given."""
    own.stop()
    config_path = own.state_dir / "config.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    for model in config["library"]:
        name = Path(model["path"]).name
        model.pop("auto_name", None)
        model.pop("name_custom", None)
        if name == "Paired-Model-7B-Q4_K_M.gguf":
            model["display_name"] = "Paired-Model-7B-Q4_K_M"
        if name == "Tiny-0.5B-Q8_0.gguf":
            model["display_name"] = "Tiny for drafts"
    config_path.write_text(json.dumps(config, indent=2), encoding="utf-8")
    own.start(own.models, models_max=1)
    paired = entry(own, "Paired-Model-7B-Q4_K_M.gguf")
    assert paired["display_name"] == "Paired Model 7B" and paired["name_custom"] is False
    tiny = entry(own, "Tiny-0.5B-Q8_0.gguf")
    assert tiny["display_name"] == "Tiny for drafts" and tiny["name_custom"] is True
    assert entry(own, "Qwen3.5-4B-UD-Q4_K_XL.gguf")["display_name"] == "My Qwen"


def test_the_menu_offers_checked_draft_files(own):
    target = entry(own, "Qwen3.5-4B-UD-Q4_K_XL.gguf")["id"]
    options = speculation(own, target)
    assert set(options["engine_types"]) == ALL_TYPES, options["engine_types"]
    assert options["mtp_builtin"] is False
    kinds = {Path(item["path"]).name: item["kind"] for item in options["drafts"]}
    # The small model with the same vocabulary is a draft model; the one with another vocabulary is not offered.
    assert kinds.get("Tiny-0.5B-Q8_0.gguf") == "draft-simple", kinds
    assert "Other-0.5B-Q8_0.gguf" not in kinds
    assert kinds.get("Qwen3.5-4B-DSpark.gguf") == "draft-dspark", kinds

    paired = entry(own, "Paired-Model-7B-Q4_K_M.gguf")["id"]
    paired_kinds = {Path(item["path"]).name: item["kind"] for item in speculation(own, paired)["drafts"]}
    assert paired_kinds.get("mtp-Paired-Model-7B.gguf") == "draft-mtp", paired_kinds


def test_a_draft_file_must_suit_the_method(own):
    target = entry(own, "Qwen3.5-4B-UD-Q4_K_XL.gguf")["id"]
    folder = own.models / "family"

    def save(**changes):
        current = own.api("GET", "/api/model-profile?model=" + target)
        return own.call("POST", "/api/model-profile", {"model": target, "profile": {**current["profile"], **changes}})

    assert save(speculative_types="draft-simple", mtp_enabled=False, mtp_model=str(folder / "Tiny-0.5B-Q8_0.gguf")).status_code == 200
    other = save(speculative_types="draft-simple", mtp_enabled=False, mtp_model=str(folder / "Other-0.5B-Q8_0.gguf"))
    assert other.status_code == 400 and "same vocabulary" in other.json()["error"]
    assert save(speculative_types="draft-dspark", mtp_enabled=False, mtp_model=str(folder / "Qwen3.5-4B-DSpark.gguf")).status_code == 200
    assert save(speculative_types="draft-dflash", mtp_enabled=False, mtp_model=str(folder / "Qwen3.5-4B-DSpark.gguf")).status_code == 200
    wrong = save(speculative_types="draft-dflash2", mtp_enabled=False, mtp_model=str(folder / "Qwen3.5-4B-DSpark.gguf"))
    assert wrong.status_code == 400 and "runs with draft-dspark" in wrong.json()["error"]
    eagle = save(speculative_types="draft-eagle3", mtp_enabled=False, mtp_model=str(folder / "Tiny-0.5B-Q8_0.gguf"))
    assert eagle.status_code == 400 and "EAGLE-3" in eagle.json()["error"]
    no_mtp = save(speculative_types="", mtp_enabled=True, mtp_model=str(folder / "Tiny-0.5B-Q8_0.gguf"))
    assert no_mtp.status_code == 400 and "no MTP layers" in no_mtp.json()["error"]
    assert save(speculative_types="", mtp_enabled=False, mtp_model="").status_code == 200


def test_mtp_from_the_file_next_to_the_model_reaches_the_engine(own):
    """MTP on a model without MTP layers uses the MTP file that the folder scan paired with it, instead of turning MTP off."""
    paired = entry(own, "Paired-Model-7B-Q4_K_M.gguf")
    assert Path(paired["mtp_model"]).name == "mtp-Paired-Model-7B.gguf"
    own.configure(paired["id"], speculative_types="", mtp_enabled=True, mtp_model="")
    own.stop()
    own.start(own.models, models_max=1)
    text = (own.state_dir / "model-profiles.ini").read_text(encoding="utf-8")
    start = text.index(f"[{paired['id']}]")
    end = text.find("\n[", start + 1)
    section = text[start:] if end < 0 else text[start:end]
    assert "spec-type = draft-mtp" in section, section
    assert "model-draft = " in section and "mtp-Paired-Model-7B.gguf" in section, section
    wait_until(lambda: own.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router start")


PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000"
                    "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")


def test_the_maker_of_a_download_and_its_image(own):
    """A download from Hugging Face leaves the maker in a note and the image of the maker next to the model."""
    folder = own.models / "maker"
    folder.mkdir()
    write_gguf(folder / "Lab-Model-3B-Q4_K_M.gguf", model_keys(**{"general.name": "Lab Model 3B"}))
    (folder / ".spark-edge-source.json").write_text(json.dumps({"repo": "quantizer/Lab-Model-3B-GGUF", "maker": "SomeLab"}), encoding="utf-8")
    (folder / ".spark-edge-maker.png").write_bytes(PNG)
    own.api("GET", "/api/library?rescan=1")
    model = entry(own, "Lab-Model-3B-Q4_K_M.gguf")
    assert model["metadata"]["maker"] == "SomeLab" and model["metadata"]["repo_owner"] == "quantizer"
    assert model["maker_image"] is True
    response = own.call("GET", "/api/model-maker-image?model=" + model["id"])
    assert response.status_code == 200 and response.headers["Content-Type"] == "image/png" and response.content == PNG
    other = entry(own, "Tiny-0.5B-Q8_0.gguf")
    assert other["maker_image"] is False and "maker" not in other["metadata"]
    assert own.call("GET", "/api/model-maker-image?model=" + other["id"]).status_code == 404
    assert own.call("GET", "/api/model-maker-image?model=..%2Fx").status_code in (400, 404)


TINY = "https://huggingface.co/ggml-org/models/resolve/main/tinyllamas/stories260K.gguf"


def test_a_real_download_saves_the_image_of_the_maker(own):
    """A real download of a tiny model (about 1MB) from Hugging Face. It skips when Hugging Face cannot be reached."""
    import requests
    try:
        requests.get("https://huggingface.co/api/organizations/ggml-org/avatar", timeout=10).raise_for_status()
    except requests.RequestException as error:
        pytest.skip(f"Hugging Face cannot be reached: {error}")
    own.api("POST", "/api/downloads", {"url": TINY}, timeout=60)

    def job():
        return next((row for row in own.api("GET", "/api/downloads")["jobs"] if row["url"] == TINY), None)

    wait_until(lambda: job()["status"] in ("completed", "failed"), 120, "the download of the tiny model")
    row = job()
    assert row["status"] == "completed", row
    folder = Path(row["path"]).parent
    assert json.loads((folder / ".spark-edge-source.json").read_text(encoding="utf-8")) == {"repo": "ggml-org/models", "maker": "ggml-org"}
    images = list(folder.glob(".spark-edge-maker.*"))
    assert len(images) == 1 and images[0].suffix in (".png", ".jpg", ".webp"), images
    model = entry(own, Path(row["path"]).name)
    assert model["metadata"]["maker"] == "ggml-org" and model["maker_image"] is True
    response = own.call("GET", "/api/model-maker-image?model=" + model["id"])
    assert response.status_code == 200 and response.content == images[0].read_bytes()
