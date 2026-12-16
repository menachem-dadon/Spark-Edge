# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""A model that needs approval on Hugging Face (gated): the window learns why before and after a download, and nothing crashes.

These tests ask the real Hugging Face, without an account. They skip when it cannot be reached."""
import pytest
import requests

from harness import wait_until

GATED = "google/gemma-3-1b-it-qat-q4_0-gguf"


@pytest.fixture(scope="module")
def online():
    try:
        requests.get("https://huggingface.co/api/models/" + GATED, timeout=10).raise_for_status()
    except requests.RequestException as error:
        pytest.skip(f"Hugging Face cannot be reached: {error}")


def test_a_gated_model_says_that_it_needs_an_account_and_its_download_fails_with_a_code(manager, online):
    if manager.api("GET", "/api/downloads/settings")["account"]["connected"]:
        pytest.skip("a Hugging Face account is connected to the test manager")
    catalog = manager.api("GET", "/api/downloads/catalog?repo=" + GATED, timeout=60)
    assert catalog["gated"] is True and catalog["access"] == "account", {key: catalog[key] for key in ("gated", "access")}
    assert catalog["model_card_url"] == "https://huggingface.co/" + GATED
    url = catalog["files"][0]["url"]
    manager.api("POST", "/api/downloads", {"url": url}, timeout=60)
    try:
        def job():
            return next((row for row in manager.api("GET", "/api/downloads")["jobs"] if row["url"] == url), None)

        wait_until(lambda: job()["status"] == "failed", 60, "the refused download")
        row = job()
        assert row["error_code"] == "access-account", row
        assert "needs approval on Hugging Face" in row["error"]
        # the manager still answers
        assert manager.api("GET", "/api/status")["running"] is not None
        # a retry clears the code until the next answer of Hugging Face
        manager.api("POST", "/api/downloads/resume", {"id": row["id"]})
        wait_until(lambda: job()["status"] == "failed", 60, "the second refused download")
        assert job()["error_code"] == "access-account"
    finally:
        found = job()
        if found:
            manager.api("POST", "/api/downloads/remove", {"id": found["id"]})


def test_an_open_model_needs_no_approval(manager, online):
    catalog = manager.api("GET", "/api/downloads/catalog?repo=ggml-org/SmolLM3-3B-GGUF", timeout=60)
    assert catalog["gated"] is False and catalog["access"] == "open"
