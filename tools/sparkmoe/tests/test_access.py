# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Access keys (S-02), the API for other computers (S-03) and the port of the application."""
import http.client
import json
import socket

import pytest
import requests

from harness import free_port, wait_until


def bearer(key):
    return {"Authorization": f"Bearer {key}"}


def ask(base, model, headers=None, route="/v1/chat/completions", timeout=60):
    body = {"model": model, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 4, "temperature": 0}
    return requests.post(base + route, json=body, headers=headers, timeout=timeout)


@pytest.fixture
def access(isolated):
    """Cancels every key at the end, which also closes the network access."""
    yield isolated
    for key in isolated.api("GET", "/api/access")["keys"]:
        isolated.api("POST", "/api/access/keys/remove", {"id": key["id"]})


def test_keys(access, models):
    assert access.api("GET", "/api/access") == {"keys": [], "network": {"enabled": False, "listening": False, "urls": []}}
    assert ask(access.base, models.agent).status_code == 200, "without keys every local program may use the API"

    name = "לפטופ"
    made = access.call("POST", "/api/access/keys", {"name": name})
    assert made.status_code == 200 and made.headers["Cache-Control"] == "no-store"
    made = made.json()
    key = made["key"]
    assert key.startswith("sk-spark-") and len(key) == 49
    listed = access.api("GET", "/api/access")["keys"]
    assert [row["name"] for row in listed] == [name] and listed[0]["last_used_ms"] is None
    assert key not in json.dumps(listed) and listed[0]["hint"].endswith(key[-4:])
    assert key not in (access.state_dir / "access-keys.json").read_text(encoding="utf-8")

    refused = ask(access.base, models.agent)
    assert refused.status_code == 401 and refused.json()["error"]["type"] == "authentication_error"
    assert ask(access.base, models.agent, bearer("sk-spark-wrong")).status_code == 401
    assert ask(access.base, models.agent, {"x-api-key": "wrong"}, "/v1/messages").json()["type"] == "error"
    assert requests.get(access.base + "/v1/models", timeout=10).status_code == 401
    assert requests.get(access.base + "/health", timeout=10).status_code == 200
    assert ask(access.base, models.agent, bearer(key)).status_code == 200
    assert ask(access.base, models.agent, {"x-api-key": key}, "/v1/messages").status_code == 200
    # the pages of the application need no key
    assert ask(access.base, models.agent, {"Origin": access.base}).status_code == 200
    assert ask(access.base, models.agent, {"Sec-Fetch-Site": "same-origin"}).status_code == 200
    assert ask(access.base, models.agent, {"Origin": "http://evil.example"}).status_code == 403
    assert access.api("GET", "/api/access")["keys"][0]["last_used_ms"]
    assert any(row["source"]["name"] == name for row in access.api("GET", "/api/requests?limit=20")["requests"])

    assert access.call("POST", "/api/access/keys", {"name": " "}).status_code == 400
    assert access.call("POST", "/api/access/keys", {"name": "x"}, headers={"Origin": "http://evil.example"}).status_code == 403
    assert access.call("POST", "/api/access/keys/remove", {"id": "missing"}).status_code == 400
    removed = access.api("POST", "/api/access/keys/remove", {"id": made["id"]})
    assert removed["access"]["keys"] == []
    assert ask(access.base, models.agent, bearer(key)).status_code == 200, "the last key is gone, so no key is needed"


def raw_status(port, method, path, headers):
    """Sends the path as it is, also one that a client library would clean first."""
    connection = http.client.HTTPConnection("127.0.0.2", port, timeout=10)
    try:
        connection.request(method, path, headers=headers)
        return connection.getresponse().status
    finally:
        connection.close()


def test_other_computers(access, models):
    other = f"http://127.0.0.2:{access.port}"
    with pytest.raises(requests.ConnectionError):
        requests.get(other + "/v1/models", timeout=3)
    assert access.call("POST", "/api/access/network", {"enabled": True}).status_code == 400, "the network needs a key"
    made = access.api("POST", "/api/access/keys", {"name": "phone"})
    key = made["key"]
    opened = access.api("POST", "/api/access/network", {"enabled": True})["access"]["network"]
    assert opened["enabled"] and opened["listening"]
    assert all(url.endswith(f":{access.port}/v1") for url in opened["urls"])

    assert requests.get(other + "/v1/models", timeout=10).status_code == 401
    assert requests.get(other + "/v1/models", headers=bearer(key), timeout=10).json()["data"]
    assert ask(other, models.agent, bearer(key)).status_code == 200
    assert ask(other, models.agent, {"x-api-key": key}, "/v1/messages").status_code == 200
    row = access.api("GET", "/api/requests?limit=1")["requests"][0]
    assert row["source"]["network"] is True and row["source"]["name"] == "phone"
    # a page of another site gets no permission header
    answer = requests.get(other + "/v1/models", headers={**bearer(key), "Origin": access.base}, timeout=10)
    assert "Access-Control-Allow-Origin" not in answer.headers
    # nothing that manages the application is there, also with a key
    for method, route in (("GET", "/api/config"), ("GET", "/api/access"), ("GET", "/api/conversations"), ("POST", "/api/conversations/empty-trash"), ("GET", "/api/prompts"), ("GET", "/api/projects"), ("GET", "/api/compare"), ("POST", "/api/compare"), ("GET", "/api/voice"), ("POST", "/api/voice/transcribe"), ("POST", "/api/voice/models/download"), ("POST", "/api/export/pdf"), ("GET", "/export/" + "0" * 32), ("POST", "/api/shutdown"), ("GET", "/legacy/"), ("GET", "/"), ("GET", "/next/"), ("GET", "/slots"),
                          ("GET", "/metrics"), ("POST", "/models/unload"), ("GET", "/sparkmoe/v1/paging"), ("GET", "/v1/stream"), ("POST", "/tools"),
                          ("GET", "/v1/../api/config"), ("GET", "/v1/%2e%2e/api/config"), ("GET", f"/connect/{key}/v1/models")):
        assert raw_status(access.port, method, route, {**bearer(key), "Origin": access.base}) == 404, (method, route)
        assert raw_status(access.port, method, route, {"Origin": access.base}) == 401, (method, route)

    access.api("POST", "/api/access/keys/remove", {"id": made["id"]})
    assert access.api("GET", "/api/access")["network"] == {"enabled": False, "listening": False, "urls": []}
    with pytest.raises(requests.ConnectionError):
        requests.get(other + "/v1/models", timeout=3)


def ready(base):
    return requests.get(base + "/api/status", timeout=5).json()["server_ready"]


def test_port_of_the_application(access, models):
    """A new port is used after a restart from the window, without closing the application."""
    old = access.base
    key = access.api("POST", "/api/access/keys", {"name": "port"})["key"]
    access.api("POST", "/api/access/network", {"enabled": True})
    assert access.api("GET", "/api/config")["manager_port"] == access.port
    for port in (80, 70000):
        assert access.call("POST", "/api/config", {"manager_port": port}).status_code == 400
    with socket.socket() as busy:
        busy.bind(("127.0.0.1", 0))
        busy.listen()
        assert access.call("POST", "/api/config", {"manager_port": busy.getsockname()[1]}).status_code == 200
        assert access.api("GET", "/api/status")["pending"] is True
        refused = access.call("POST", "/api/restart", {})
        assert refused.status_code == 409 and refused.json()["code"] == "port-in-use"
        assert ready(access.base), "a refused restart stops nothing"
    new = free_port({access.port, access.router_port})
    access.api("POST", "/api/config", {"manager_port": new})
    assert access.api("POST", "/api/restart", {})["manager_port"] == new
    base = f"http://127.0.0.1:{new}"
    wait_until(lambda: ready(base), 60, "the new port")
    with pytest.raises(requests.ConnectionError):
        requests.get(old + "/api/status", timeout=3)
    access.port, access.base = new, base
    assert access.api("GET", "/api/status")["pending"] is False
    assert json.loads((access.state_dir / "endpoint.json").read_text(encoding="utf-8")) == {"port": new}
    moved = requests.get(f"http://127.0.0.2:{new}/v1/models", headers=bearer(key), timeout=10)
    assert moved.status_code == 200, "the network access moves too"
    events = requests.get(base + "/api/events", stream=True, timeout=10)
    assert events.status_code == 200 and next(events.iter_lines())
    events.close()
    assert ask(base, models.agent, bearer(key), timeout=120).status_code == 200


def test_automatic_port_of_the_engine(access):
    access.api("POST", "/api/config", {"port": 0})
    assert access.api("GET", "/api/config")["port"] == 0
    access.api("POST", "/api/restart", {})
    wait_until(lambda: ready(access.base), 60, "router start")
    status = access.api("GET", "/api/status")
    assert status["port"] > 0 and status["port"] != access.port and status["pending"] is False
    assert requests.get(f"http://127.0.0.1:{status['port']}/health", timeout=5).ok
    access.api("POST", "/api/restart", {})
    wait_until(lambda: ready(access.base), 60, "router start")
    assert access.api("GET", "/api/status")["port"] == status["port"], "the same port again while it is free"
    assert access.call("POST", "/api/config", {"port": access.port}).status_code == 400
