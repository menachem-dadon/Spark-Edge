# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The new UI (tools/spark-ui) is served by the manager under /next/, next to the main UI."""
import http.client
import re
from types import SimpleNamespace


def get(manager, path, headers=None):
    """Sends the path exactly as written. requests would remove "..", and would follow redirects."""
    connection = http.client.HTTPConnection("127.0.0.1", manager.port, timeout=30)
    try:
        connection.request("GET", path, headers=headers or {})
        response = connection.getresponse()
        body = response.read()
        return SimpleNamespace(status=response.status, headers=response.headers, body=body, text=body.decode("utf-8", "replace"))
    finally:
        connection.close()


def test_next_without_slash_redirects(manager):
    response = get(manager, "/next")
    assert response.status == 308
    assert response.headers["Location"] == "/next/"


def test_next_index(manager):
    response = get(manager, "/next/")
    assert response.status == 200, response.text[:200]
    assert response.headers["Content-Type"].startswith("text/html")
    assert response.headers["Cache-Control"] == "no-cache"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["ETag"]
    # Scripts run only from the manager itself.
    assert 'http-equiv="content-security-policy"' in response.text
    assert "/next/_app/immutable/" in response.text


def test_next_bundle_is_cached_and_revalidates(manager):
    script = re.search(r'/next/(_app/immutable/[A-Za-z0-9._/-]+\.js)', get(manager, "/next/").text)
    assert script, "index.html has no script under /next/_app/immutable/"
    response = get(manager, "/next/" + script.group(1))
    assert response.status == 200
    assert response.headers["Content-Type"].startswith("text/javascript")
    assert "immutable" in response.headers["Cache-Control"]
    again = get(manager, "/next/" + script.group(1), {"If-None-Match": response.headers["ETag"]})
    assert again.status == 304


def test_next_sandbox_is_closed(manager):
    # Code that a model wrote runs in this page, so the page has no origin and no network, however it is opened.
    policy = get(manager, "/next/sandbox.html").headers["Content-Security-Policy"]
    assert "sandbox allow-scripts;" in policy
    assert "allow-same-origin" not in policy
    assert "default-src 'none'" in policy
    assert "connect-src" not in policy
    assert get(manager, "/next/nerdamer.js").status == 200


def test_next_preview_is_closed(manager):
    # HTML that a model wrote shows in this page: its own scripts run, with no origin and no network.
    offline = get(manager, "/next/preview.html")
    assert offline.status == 200
    policy = offline.headers["Content-Security-Policy"]
    assert policy.startswith("sandbox allow-scripts;")
    assert "allow-same-origin" not in policy
    assert "default-src 'none'" in policy
    assert "connect-src 'none'" in policy
    assert "https:" not in policy
    assert "frame-ancestors 'self'" in policy
    # After the user allows the internet for one preview: files from https sites only, never http or this computer.
    online = get(manager, "/next/preview.html?net=1").headers["Content-Security-Policy"]
    assert online.startswith("sandbox allow-scripts;")
    assert "allow-same-origin" not in online
    assert "script-src 'unsafe-inline' 'unsafe-eval' https:;" in online
    assert "connect-src https:;" in online
    assert "http:" not in online
    assert "'self'" not in online.replace("frame-ancestors 'self'", "")


def test_next_unknown_file_is_not_found(manager):
    for path in ("/next/missing.js", "/next/%2e%2e/index.html", "/next/../api/application", "/next/_app/../../index.html"):
        response = get(manager, path)
        assert response.status == 404, path


def test_main_ui_is_unchanged(manager):
    # The main UI can be stored compressed, and then it is sent only to clients that accept gzip.
    main = get(manager, "/", {"Accept-Encoding": "gzip"})
    new = get(manager, "/next/")
    assert main.status == 200
    assert main.body != new.body
