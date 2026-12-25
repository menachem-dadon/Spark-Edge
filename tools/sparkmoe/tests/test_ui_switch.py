# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The UI (tools/spark-ui) is served under /. Addresses under /next/ (before wave UI-9) and /legacy/ (the old llama.cpp UI)
go to the same place under /."""
import http.client
import json
import re
from pathlib import Path
from types import SimpleNamespace

import pytest


def get(manager, path, headers=None):
    """Sends the path exactly as written. requests would remove "..", and would follow redirects."""
    return send(manager, "GET", path, headers=headers)


def send(manager, method, path, body=None, headers=None):
    connection = http.client.HTTPConnection("127.0.0.1", manager.port, timeout=30)
    try:
        connection.request(method, path, body=body, headers=headers or {})
        response = connection.getresponse()
        data = response.read()
        return SimpleNamespace(status=response.status, headers=response.headers, body=data, text=data.decode("utf-8", "replace"))
    finally:
        connection.close()


def test_index(manager):
    response = get(manager, "/")
    assert response.status == 200, response.text[:200]
    assert response.headers["Content-Type"].startswith("text/html")
    assert response.headers["Cache-Control"] == "no-cache"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["X-Frame-Options"] == "DENY"
    assert response.headers["ETag"]
    # Scripts run only from the manager itself.
    assert 'http-equiv="content-security-policy"' in response.text
    assert '"/_app/immutable/' in response.text
    assert "/next/" not in response.text


def test_index_is_of_this_build(manager, request):
    dist = request.config.getoption("--ui-dist")
    if not dist:
        pytest.skip("pass --ui-dist right after the UI and the manager were built")
    built = (Path(dist) / "index.html").read_text("utf-8")
    scripts = r'/_app/immutable/entry/[A-Za-z0-9._-]+\.js'
    # The names hold a hash of the content, so an old UI has other names.
    assert set(re.findall(scripts, get(manager, "/").text)) == set(re.findall(scripts, built)), \
        "the manager holds another build of the UI"


def test_bundle_is_cached_and_revalidates(manager):
    script = re.search(r'"/(_app/immutable/[A-Za-z0-9._/-]+\.js)"', get(manager, "/").text)
    assert script, "index.html has no script under /_app/immutable/"
    response = get(manager, "/" + script.group(1))
    assert response.status == 200
    assert response.headers["Content-Type"].startswith("text/javascript")
    assert "immutable" in response.headers["Cache-Control"]
    again = get(manager, "/" + script.group(1), {"If-None-Match": response.headers["ETag"]})
    assert again.status == 304


def test_sandbox_is_closed(manager):
    # Code that a model wrote runs in this page, so the page has no origin and no network, however it is opened.
    policy = get(manager, "/sandbox.html").headers["Content-Security-Policy"]
    assert "sandbox allow-scripts;" in policy
    assert "allow-same-origin" not in policy
    assert "default-src 'none'" in policy
    assert "connect-src" not in policy
    assert get(manager, "/nerdamer.js").status == 200


def test_preview_is_closed(manager):
    # HTML that a model wrote shows in this page: its own scripts run, with no origin and no network.
    offline = get(manager, "/preview.html")
    assert offline.status == 200
    policy = offline.headers["Content-Security-Policy"]
    assert policy.startswith("sandbox allow-scripts;")
    assert "allow-same-origin" not in policy
    assert "default-src 'none'" in policy
    assert "connect-src 'none'" in policy
    assert "https:" not in policy
    assert "frame-ancestors 'self'" in policy
    # After the user allows the internet for one preview: files from https sites only, never http or this computer.
    online = get(manager, "/preview.html?net=1").headers["Content-Security-Policy"]
    assert online.startswith("sandbox allow-scripts;")
    assert "allow-same-origin" not in online
    assert "script-src 'unsafe-inline' 'unsafe-eval' https:;" in online
    assert "connect-src https:;" in online
    assert "http:" not in online
    assert "'self'" not in online.replace("frame-ancestors 'self'", "")


def test_unknown_file_is_not_the_ui(manager):
    # A path that is not a file of the UI goes on to the API, so it never gets a page of the UI.
    index = get(manager, "/").body
    for path in ("/missing.js", "/%2e%2e/index.html", "/_app/../../index.html", "/next/../api/application"):
        assert get(manager, path).body != index, path
    assert get(manager, "/missing.js").status != 200


def test_old_addresses_go_to_the_ui(manager):
    # Saved links to /next/ and to the old UI keep working. The part after # stays in the browser.
    for path, target in (("/next", "/"), ("/next/", "/"), ("/next?x=1", "/?x=1"), ("/next/preview.html?net=1", "/preview.html?net=1"),
                         ("/next/_app/immutable/a.js", "/_app/immutable/a.js"),
                         ("/legacy", "/"), ("/legacy/", "/"), ("/legacy/?x=1", "/?x=1")):
        response = get(manager, path)
        assert response.status == 308, path
        assert response.headers["Location"] == target, path
    # Never to another site: //host would leave the manager.
    for old in ("/next", "/legacy"):
        location = get(manager, old + "//example.com/x").headers["Location"]
        assert location == "/example.com/x", location
    # Only the whole name counts.
    assert get(manager, "/legacy-notes").status != 308


def test_service_worker_of_the_old_ui_is_retired(manager):
    # The old UI had a service worker at / and then at /legacy/, with a copy of its page. Its update removes the copy and itself.
    for path in ("/sw.js", "/legacy/sw.js"):
        response = get(manager, path)
        assert response.status == 200, path
        assert response.headers["Content-Type"].startswith("text/javascript")
        assert response.headers["Cache-Control"] == "no-cache"
        assert "skipWaiting" in response.text and "unregister()" in response.text and "caches.delete" in response.text


def test_legacy_conversations_backup(manager):
    dump = [{"conv": {"id": "c1", "name": "Old"}, "messages": [{"id": "m1", "convId": "c1", "role": "user", "content": "hi"}]}]
    body = json.dumps(dump, ensure_ascii=False)
    response = send(manager, "POST", "/api/legacy-ui/backup?part=2", body, {"Content-Type": "application/json"})
    assert response.status == 200, response.text
    result = json.loads(response.text)
    assert result["conversations"] == 1
    assert result["bytes"] == len(body.encode("utf-8"))
    assert re.fullmatch(r"legacy-ui-conversations-[0-9_-]+-2\.json", result["name"]), result["name"]
    path = Path(result["path"])
    assert path.parent == Path(manager.state_dir) / "backups" == Path(result["folder"])
    assert json.loads(path.read_text(encoding="utf-8")) == dump
    assert not list(path.parent.glob("*.partial"))
    # Only a JSON list, and only from the manager's own pages.
    assert send(manager, "POST", "/api/legacy-ui/backup", "{}", {"Content-Type": "application/json"}).status == 400
    assert send(manager, "POST", "/api/legacy-ui/backup", "not json", {"Content-Type": "application/json"}).status == 400
    other = send(manager, "POST", "/api/legacy-ui/backup", body, {"Content-Type": "application/json", "Origin": "https://example.com"})
    assert other.status == 403
