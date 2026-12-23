# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""PDF files of conversations (/api/export/pdf): the manager prints a page of the window with WebView2, out of sight."""
import re
import tempfile
import time
from pathlib import Path

import pytest
import requests

from harness import Manager, wait_until

PAGE = '<!doctype html><html dir="rtl"><head><meta charset="utf-8"><style>@page{size:A4}article{break-before:page}</style></head><body><p>שלום</p>%s</body></html>'


@pytest.fixture(scope="module")
def printer(bin_dir_option):
    """A manager with a Downloads folder of its own, which does not exist before the first export."""
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05d9\u05d9\u05e6\u05d5\u05d0-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        (root / "models").mkdir()
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log", {"SPARKMOE_DOWNLOADS_DIR": str(root / "downloads")})
        instance.downloads = root / "downloads"
        try:
            instance.start(root / "models", models_max=1)
            answer = instance.call("POST", "/api/export/pdf", {"name": "first", "html": PAGE % ""})
            if answer.status_code == 501:
                assert answer.json()["code"] == "pdf_unavailable"
                pytest.skip("no WebView2 on this computer")
            assert answer.status_code == 200, answer.text
            yield instance
        finally:
            instance.stop()


def test_pdf_is_saved_under_a_safe_free_name(printer):
    article = "<article>x</article>"
    for name, expected in (("שיחה: א/ב?", "שיחה  א ב.pdf"), ("שיחה: א/ב?", "שיחה  א ב (2).pdf"), ("con", "_con.pdf"), ("..\\..\\up", None), ("", None)):
        saved = printer.api("POST", "/api/export/pdf", {"name": name, "html": PAGE % (article * 2)})
        path = Path(saved["path"])
        assert path.exists() and path.name == saved["name"] and path.suffix == ".pdf"
        # Never out of the folder of Downloads, whatever the name says.
        assert path.parent.resolve() == printer.downloads.resolve() == Path(saved["folder"]).resolve()
        if expected:
            assert re.sub(r"\s+", " ", saved["name"]) == re.sub(r"\s+", " ", expected)
        data = path.read_bytes()
        assert data.startswith(b"%PDF-")
        assert len(re.findall(rb"/Type\s*/Page\b", data)) == 3


def test_scripts_do_not_run_and_the_page_is_not_left_behind(printer):
    marker = "<script>for (let i = 0; i < 20; i++) document.body.append(Object.assign(document.createElement('article'), {textContent: 'x'}));</script>"
    saved = printer.api("POST", "/api/export/pdf", {"name": "script", "html": PAGE % marker})
    assert len(re.findall(rb"/Type\s*/Page\b", Path(saved["path"]).read_bytes())) == 1
    assert printer.call("GET", "/export/" + "0" * 32).status_code == 404


def test_refused_requests(printer):
    page = {"name": "x", "html": PAGE % ""}
    assert printer.call("POST", "/api/export/pdf", page, headers={"Origin": "http://evil.example"}).status_code == 403
    assert printer.call("POST", "/api/export/pdf", {"name": "x"}).status_code == 400
    assert printer.call("POST", "/api/export/pdf", data=b"no json").status_code == 400
    # Only a file that was exported can be shown in its folder.
    other = printer.downloads / "other.pdf"
    other.write_bytes(b"x")
    assert printer.call("POST", "/api/reveal", {"path": str(other)}).status_code >= 400


def test_closing_the_request_stops_the_export(printer):
    before = {path.name for path in printer.downloads.iterdir()}
    long = PAGE % ("<p>text of a long conversation</p>" * 400000)
    started = time.monotonic()
    with pytest.raises(requests.RequestException):
        printer.call("POST", "/api/export/pdf", {"name": "stopped", "html": long}, timeout=2)
    # The next export waits for nobody, and nothing is left of the one that stopped.
    printer.api("POST", "/api/export/pdf", {"name": "after", "html": PAGE % ""})
    assert time.monotonic() - started < 60
    wait_until(lambda: {path.name for path in printer.downloads.iterdir()} == before | {"after.pdf"}, 30, "the stopped file is removed")
