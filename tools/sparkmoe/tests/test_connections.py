# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Agent connections (/api/connections) with a user folder of their own: the list, the settings of other programs, the start and the test."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
from urllib.parse import urlsplit

import pytest
import requests

from harness import wait_until

pytestmark = pytest.mark.skipif(os.name != "nt", reason="agents start only on Windows")

# An npm launcher as npm writes it.
SHIM = '@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\NAME\\cli.mjs" %*\r\n'
SCRIPT = """import { renameSync, writeFileSync } from 'node:fs';
const file = FILE;
writeFileSync(file + '.part', JSON.stringify({ arguments: process.argv.slice(2), environment: process.env, folder: process.cwd() }));
renameSync(file + '.part', file);
"""


@pytest.fixture(scope="module")
def programs(isolated):
    """Claude Code and OpenClaw as npm programs. Both only write down how they were started.

    A later PATH folder has a native program with the same name, as a real install of this computer can have."""
    folder = isolated.home / "bin"
    for name in ("claude", "openclaw"):
        package = folder / "node_modules" / name
        package.mkdir(parents=True)
        (package / "package.json").write_text(json.dumps({"name": name, "version": "9.8.7"}), encoding="utf-8")
        (package / "cli.mjs").write_text(SCRIPT.replace("FILE", json.dumps(str(folder / f"{name}.json"))), encoding="utf-8")
        (folder / f"{name}.cmd").write_text(SHIM.replace("NAME", name), encoding="utf-8")
        (isolated.home / "bin-later" / f"{name}.exe").write_bytes(b"not a program")
    return folder


def fixture_connector(isolated, programs, connector):
    """The connector as the manager lists it. Stops the test when the program is not the fixture, so a test never starts a real program of this computer."""
    row = next(item for item in isolated.api("GET", "/api/connections")["connectors"] if item["id"] == connector)
    found = os.path.normcase(os.path.normpath(row["executable"]))
    if os.path.dirname(found) != os.path.normcase(os.path.normpath(str(programs))):
        pytest.fail(f"{connector} was found outside the test folder: {row['executable']}")
    return row


def test_list(isolated, programs):
    listed = isolated.api("GET", "/api/connections")
    by_id = {item["id"]: item for item in listed["connectors"]}
    assert list(by_id) == ["claude-code", "codex", "smartiai", "continue", "opencode", "openclaw", "codex-desktop",
                           "claude-desktop", "opencode-desktop", "aider", "pi", "cline", "kilo-code", "goose", "hermes-agent"]
    # an earlier PATH folder wins, also over a native program in a later one
    for connector in ("claude-code", "openclaw"):
        assert fixture_connector(isolated, programs, connector)["executable"].endswith(".cmd")
    claude = by_id["claude-code"]
    assert claude["installed"] and claude["version"] == "9.8.7" and claude["support"] == "experimental"
    assert by_id["openclaw"]["installed"] and not by_id["openclaw"]["project"]
    assert not by_id["smartiai"]["installed"] and by_id["smartiai"]["support"] == "supported"
    assert by_id["codex-desktop"]["support"] == "manual" and not by_id["codex-desktop"]["launch_supported"]
    # the official site of Hermes Agent, also for its settings guide
    assert {urlsplit(by_id["hermes-agent"][key]).hostname for key in ("install_url", "setup_url")} == {"hermesagent.com"}
    assert all(item["install_url"].startswith("https://") for item in by_id.values())
    assert listed["api_base_url"] == isolated.base + "/v1"


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_native_program_says_its_version(isolated, programs):
    """A native program in PATH answers --version, and the list keeps only the number. Node.js plays Codex CLI here: its
    file properties have a fourth number (22.12.0.0) that the version it prints does not have."""
    node = shutil.which("node")
    printed = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=30, check=True).stdout.strip()
    program = programs / "codex.exe"
    shutil.copyfile(node, program)
    try:
        assert fixture_connector(isolated, programs, "codex")["version"] == printed.removeprefix("v")
    finally:
        program.unlink()


def test_manual_detection_rechecks_a_missing_path(isolated, tmp_path):
    executable = tmp_path / "hermes.exe"
    executable.write_bytes(b"fixture for detection only")
    body = {"connector": "hermes-agent", "path": str(executable)}
    assert isolated.api("POST", "/api/connections/detect-path", body)["ok"]

    def entry():
        return next(row for row in isolated.api("GET", "/api/connections")["connectors"] if row["id"] == "hermes-agent")

    installed = entry()
    assert installed["detection"] == "installed" and not installed["launch_supported"]
    assert installed["installations"][0]["source"] == "manual"
    executable.unlink()
    assert entry()["detection"] == "missing"
    assert isolated.api("POST", "/api/connections/detect-path", {**body, "path": ""})["ok"]
    assert "selected_path" not in entry()


def test_preview_and_saved_connection(isolated, programs, models, tmp_path):
    body = {"connector": "claude-code", "model_id": models.agent, "project_dir": str(tmp_path), "experimental": True,
            "launch_arguments": '--permission-mode plan "a b"'}
    preview = isolated.api("POST", "/api/connections/preview", body)
    assert preview["arguments"] == ["--model", models.agent, "--permission-mode", "plan", "a b"]
    assert preview["environment"]["ANTHROPIC_BASE_URL"] == isolated.base
    files = {item["name"]: item["content"] for item in preview["files"]}
    assert "--permission-mode plan" in files["launch.cmd"] and str(tmp_path) in files["launch.cmd"]
    assert "sk-spark" not in json.dumps(preview)
    assert "experimental" in preview["notes"] and len(preview["notes"]) == len(preview["warnings"])

    saved = isolated.api("POST", "/api/connections/configure", body)["connection"]
    assert saved["launch_arguments"] == body["launch_arguments"] and saved["last_launch_ms"] is None
    edited = isolated.api("POST", "/api/connections/configure", {**body, "id": saved["id"], "launch_arguments": ""})["connection"]
    assert edited["id"] == saved["id"]
    listed = isolated.api("GET", "/api/connections")["connections"]
    assert [item["launch_arguments"] for item in listed] == [""] and listed[0]["outdated"] is False
    removed = isolated.api("POST", "/api/connections/remove", {"id": saved["id"]})
    assert removed["removed"] and not isolated.api("GET", "/api/connections")["connections"]

    for change, code in (({"model_id": "missing"}, "model-missing"), ({"project_dir": str(tmp_path / "none")}, "folder-missing"),
                         ({"launch_arguments": '"open'}, "arguments-invalid")):
        refused = isolated.call("POST", "/api/connections/preview", {**body, **change})
        assert refused.status_code == 400 and refused.json()["code"] == code


@pytest.mark.parametrize("connector", ["smartiai", "openclaw"])
def test_settings_of_other_programs(isolated, programs, models, connector):
    path, before = {
        "smartiai": (isolated.home / "smarti" / "smarti_settings.json", {"api_mode": "gemini", "theme": "dark"}),
        "openclaw": (isolated.home / "openclaw.json", {"gateway": {"port": 18789}}),
    }[connector]
    body = {"connector": connector, "model_id": models.agent}
    missing = isolated.call("POST", "/api/connections/configure", body)
    assert missing.status_code == 400 and missing.json()["code"] == "settings-missing"
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps(before), encoding="utf-8")
    answer = isolated.api("POST", "/api/connections/configure", body)
    assert "sk-spark-local-" not in json.dumps(answer)
    now = json.loads(path.read_text(encoding="utf-8"))
    token = re.search(r"sk-spark-local-[0-9A-Za-z]{40}", json.dumps(now)).group()
    for file in [*(isolated.state_dir / "connections").rglob("*"), isolated.state_dir / "access-keys.json"]:
        assert not file.is_file() or token not in file.read_text(encoding="utf-8"), file

    # The credential works also when a key is required, and the request list knows the program.
    key = isolated.api("POST", "/api/access/keys", {"name": "other"})["id"]
    try:
        if connector == "smartiai":
            # it sends the same fixed word to every local server
            url, headers = now["local_server_url"], {"Authorization": "Bearer lm-studio"}
        else:
            url, headers = now["models"]["providers"]["sparkedge"]["baseUrl"], {"Authorization": f"Bearer {token}"}
        assert url.startswith(isolated.base)
        request = {"model": models.agent, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 2}
        assert requests.get(url + "/models", headers=headers, timeout=10).json()["data"]
        assert requests.post(url + "/chat/completions", json=request, headers=headers, timeout=60).status_code == 200
        assert requests.post(isolated.base + "/connect/wrong/v1/chat/completions", json=request, timeout=10).status_code == 401
        assert isolated.api("GET", "/api/requests?limit=1")["requests"][0]["source"]["id"] == connector
    finally:
        isolated.api("POST", "/api/access/keys/remove", {"id": key})
    isolated.api("POST", "/api/connections/remove", {"id": answer["connection"]["id"]})
    assert json.loads(path.read_text(encoding="utf-8")) == before


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_launch(isolated, programs, models, tmp_path):
    """The agent gets its own credential and opens in the project folder."""
    body = {"connector": "claude-code", "model_id": models.agent, "project_dir": str(tmp_path), "experimental": True, "launch_arguments": "--permission-mode plan"}
    fixture_connector(isolated, programs, "claude-code")
    saved = isolated.api("POST", "/api/connections/configure", body)["connection"]
    before = time.time() * 1000
    answer = isolated.api("POST", "/api/connections/launch", {"id": saved["id"]})
    assert answer["launched"] and answer["pid"]
    record = Path(programs) / "claude.json"
    wait_until(record.exists, 20, "the agent starts")
    run = json.loads(record.read_text(encoding="utf-8"))
    assert run["arguments"] == ["--model", models.agent, "--permission-mode", "plan"]
    assert os.path.normcase(run["folder"]) == os.path.normcase(str(tmp_path))
    assert run["environment"]["ANTHROPIC_AUTH_TOKEN"].startswith("sk-spark-local-")
    assert run["environment"]["ANTHROPIC_BASE_URL"] == isolated.base
    listed = {item["id"]: item for item in isolated.api("GET", "/api/connections")["connections"]}
    assert listed[saved["id"]]["last_launch_ms"] >= before - 1000
    isolated.api("POST", "/api/connections/remove", {"id": saved["id"]})
    assert isolated.call("POST", "/api/connections/launch", {"id": saved["id"]}).status_code == 400


def test_connection_check_asks_the_model(isolated, models):
    """The model of the fixtures has random weights, so it cannot call a tool. The question is real: it is in the request list, with the connector as its source."""
    for connector, protocol in (("claude-code", "messages"), ("codex", "responses"), ("continue", "chat")):
        answer = isolated.api("POST", "/api/connections/test", {"connector": connector, "model_id": models.agent}, timeout=180)
        row = isolated.api("GET", "/api/requests?limit=1")["requests"][0]
        assert row["source"]["id"] == connector and row["protocol"] == protocol, row
        assert answer["ms"] >= 0
        if answer["ok"]:
            assert isinstance(answer["tool_called"], bool) and row["state"] == "done"
        else:
            assert answer["error"]["code"] == row["error"] and answer["error"]["message"]
    missing = isolated.api("POST", "/api/connections/test", {"connector": "codex", "model_id": "missing"})
    assert missing["ok"] is False and missing["error"]["code"].startswith("SE-")
    assert isolated.call("POST", "/api/connections/test", {"connector": "none", "model_id": models.agent}).status_code == 400
    assert isolated.call("POST", "/api/connections/test", {"connector": "codex"}).status_code == 400
