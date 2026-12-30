# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The tools the model uses in the new UI (/api/tools), the MCP servers behind them (/api/mcp) and the working folder."""
import json
import re
import shutil
import subprocess
import sys
import time
import urllib.parse
from pathlib import Path

import pytest

from harness import Manager, NO_WINDOW, wait_until
from test_conversations import Events, chat

HERE = Path(__file__).parent
SDK = HERE.parents[1] / "spark-ui" / "node_modules" / "@modelcontextprotocol" / "sdk"
NODE = shutil.which("node")


def quoted(*parts):
    return " ".join(f'"{part}"' for part in parts)


@pytest.fixture
def tools(manager):
    """Sets the choices of the Tools screen, and puts everything back at the end."""

    initial = manager.api("GET", "/api/ui-preferences")["values"]["tools"]

    def choose(**values):
        chosen = {
            "version": 1,
            "builtin": {"computer": True, "conversations": True, **values.get("builtin", {})},
            "folder": {"enabled": True, "read": True, **values.get("folder", {})},
            "behavior": {"mcp": True, **values.get("behavior", {})},
        }
        manager.api("POST", "/api/ui-preferences", {"values": {"tools": chosen}})

    choose()
    yield choose
    for server in manager.api("GET", "/api/mcp")["servers"]:
        manager.api("DELETE", f"/api/mcp/servers/{server['id']}")
    manager.api("POST", "/api/ui-preferences", {"values": {"tools": initial}})


def names(manager):
    return {tool["name"]: tool for tool in manager.api("GET", "/api/tools")["tools"]}


def built_in(manager):
    return {name: tool for name, tool in names(manager).items() if tool["source"] == "builtin"}


def call(manager, name, arguments=None, status=200, **extra):
    answer = manager.call("POST", "/api/tools/call", {"name": name, "arguments": arguments or {}, **extra})
    assert answer.status_code == status, answer.text
    return answer.json()


def connected(manager, server_id):
    def current():
        server = next(item for item in manager.api("GET", "/api/mcp")["servers"] if item["id"] == server_id)
        assert server["status"] != "error", server
        return server

    wait_until(lambda: current()["status"] == "connected", 60, "the MCP server connects")
    return current()


def test_built_in_tools(manager, tools, models):
    listed = built_in(manager)
    assert set(listed) == {"computer_status", "search_conversations"}
    for tool in listed.values():
        assert tool["permission"] == "always" and tool["kind"] == "read"
        assert tool["definition"]["function"]["name"] == tool["name"]

    assert call(manager, "current_time", status=404)["reason"] == "off"

    state = json.loads(call(manager, "computer_status")["text"])
    assert state["memory"]["total_gb"] > 0 and state["drive"]["free_gb"] > 0 and state["engine"]["state"] == "ready"
    assert {model["name"]: model["status"] for model in state["models"]}[models.agent] == "loaded"

    tools(builtin={"conversations": False})
    assert call(manager, "search_conversations", {"query": "x"}, status=404)["reason"] == "off"
    tools(builtin={"conversations": True, "time": False})
    assert set(built_in(manager)) == {"computer_status", "search_conversations"}
    created = manager.api("POST", "/api/conversations", chat("גינה", "מתי שותלים עגבניות?"))
    try:
        found = json.loads(call(manager, "search_conversations", {"query": "עגבניות"})["text"])
        assert found["conversations"][0]["title"] == "גינה" and "עגבניות" in found["conversations"][0]["excerpts"][0]["text"]
        assert "No earlier" in call(manager, "search_conversations", {"query": "עגבניות"}, conversation=created["id"])["text"]
    finally:
        manager.api("DELETE", f"/api/conversations/{created['id']}")
        manager.api("DELETE", f"/api/conversations/{created['id']}?permanent=1")


def test_new_profile_tools_are_off(manager):
    listed = manager.api("GET", "/api/tools")
    assert listed["tools"] == [] and listed["folder"]["default"] is True
    assert manager.api("GET", "/api/workspace/files?q=a")["files"] == []
    assert call(manager, "current_time", approved=True, status=404)["reason"] == "off"
    prefs = manager.api("GET", "/api/ui-preferences")["values"]["tools"]
    assert prefs["builtin"] == {"computer": False, "conversations": False, "math": False, "javascript": "block"}
    assert prefs["behavior"]["mcp"] is False
    command = quoted(sys.executable, HERE / "fake_mcp_server.py")
    server = manager.api("POST", "/api/mcp/servers", {"name": "Paused", "kind": "stdio", "command": command})
    try:
        current = manager.api("GET", "/api/mcp")["servers"][0]
        assert current["attempted"] == 0
        assert manager.api("GET", "/api/tools")["tools"] == []
    finally:
        manager.api("DELETE", f"/api/mcp/servers/{server['id']}")


def test_old_profile_materializes_partial_tool_settings_once(bin_dir_option, tmp_path):
    profile = tmp_path / "profile"
    models = tmp_path / "models"
    profile.mkdir()
    models.mkdir()
    config = profile / "config.json"
    config.write_text(json.dumps({"version": 2, "defaults_revision": 5, "ui": {"theme": "dark", "tools": {
        "builtin": {"time": False, "javascript": "ask", "attachments": False},
        "folder": {"read": False, "write": True},
        "behavior": {"mcp": False},
    }}}), encoding="utf-8")
    for _ in range(2):
        instance = Manager(bin_dir_option, profile, tmp_path / "manager.log")
        try:
            instance.start(models)
            ui = instance.api("GET", "/api/ui-preferences")["values"]
            assert ui["theme"] == "dark"
            assert ui["tools"]["version"] == 1
            assert ui["tools"]["builtin"] == {"javascript": "ask", "computer": True, "conversations": True, "math": True}
            assert ui["tools"]["folder"] == {"read": False, "write": True, "enabled": True}
            assert ui["tools"]["behavior"]["mcp"] is False
            assert json.loads(config.read_text(encoding="utf-8"))["ui"]["tools"] == ui["tools"]
        finally:
            instance.stop()


def test_tools_refuse_other_pages(manager):
    """Tools start programs, so a page from the engine port or from the web cannot use them."""
    engine = manager.api("GET", "/api/status")["port"]
    for origin in ("https://example.com", f"http://127.0.0.1:{engine}"):
        for method, route in (("GET", "/api/mcp"), ("GET", "/api/tools"), ("POST", "/api/tools/call"), ("POST", "/api/mcp/servers"), ("GET", "/api/workspace/file?path=a")):
            assert manager.call(method, route, {} if method == "POST" else None, headers={"Origin": origin}).status_code == 403, (origin, route)
    assert manager.call("POST", "/api/tools/call", data=b"{broken").status_code == 400


def test_working_folder(manager, tools, tmp_path):
    work = tmp_path / "עבודה"
    (work / "src").mkdir(parents=True)
    (work / "src" / "main.py").write_text("print('needle')\n", encoding="utf-8")
    (work / "קרא אותי.txt").write_text("שלום\n", encoding="utf-8")
    (tmp_path / "secret.txt").write_text("outside", encoding="utf-8")
    folder = {"path": str(work)}

    tools(folder=folder)
    assert manager.api("GET", "/api/tools")["folder"] == {"path": str(work), "exists": True, "default": False, "error": ""}
    listed = names(manager)
    assert {"read_file", "file_glob_search", "grep_search", "read_media"} <= set(listed)
    assert not {"write_file", "edit_file", "exec_shell_command", "background_task"} & set(listed)
    assert "שלום" in call(manager, "read_file", {"path": "קרא אותי.txt"})["text"]
    assert "main.py" in call(manager, "file_glob_search", {"path": ".", "include": "*.py"})["text"]
    assert "needle" in call(manager, "grep_search", {"path": ".", "pattern": "needle"})["text"]
    assert call(manager, "read_file", {"path": "missing.txt"})["error"] is True
    for path in ("../secret.txt", str(tmp_path / "secret.txt"), "C:\\Windows\\win.ini", "\\\\localhost\\c$\\Windows\\win.ini"):
        assert call(manager, "read_file", {"path": path}, status=403)["reason"] == "outside", path
    assert call(manager, "grep_search", {"path": "..", "pattern": "outside"}, status=403)["reason"] == "outside"
    # A tool that is off stays off, also with an approval.
    assert call(manager, "write_file", {"path": "a.txt", "content": "x"}, status=404, approved=True)["reason"] == "off"

    tools(folder={**folder, "write": True, "shell": True})
    listed = names(manager)
    assert listed["write_file"]["permission"] == "ask" and listed["write_file"]["kind"] == "files"
    assert listed["exec_shell_command"]["permission"] == "ask" and listed["exec_shell_command"]["kind"] == "act"
    assert call(manager, "write_file", {"path": "new/a.txt", "content": "one"}, status=409)["reason"] == "approval"
    assert not (work / "new").exists()
    assert call(manager, "write_file", {"path": "new/a.txt", "content": "one\n"}, approved=True)["error"] is False
    assert (work / "new" / "a.txt").read_text(encoding="utf-8") == "one\n"
    assert call(manager, "write_file", {"path": "../b.txt", "content": "x"}, status=403, approved=True)["reason"] == "outside"
    assert call(manager, "exec_shell_command", {"description": "x", "command": "echo hi"}, status=409)["reason"] == "approval"
    assert "עבודה" not in call(manager, "exec_shell_command", {"description": "x", "command": "Get-ChildItem -Name"}, approved=True)["text"]
    assert "main.py" in call(manager, "exec_shell_command", {"description": "x", "command": "Get-ChildItem src -Name"}, approved=True)["text"]

    # A background command belongs to its conversation.
    started = call(manager, "exec_shell_command", {"description": "x", "command": "echo ('be' + 'gin'); Start-Sleep 30", "background": True, "background_after_seconds": 1}, approved=True, conversation="one")
    task = re.search(r"as task (\d+)", started["text"])
    assert task, started

    # PowerShell needs more than a second to start on a busy computer.
    def wrote():
        return "begin" in started["text"] or "begin" in call(manager, "background_task", {"action": "output", "task_id": int(task[1])}, conversation="one")["text"]

    wait_until(wrote, 20, "the output of the background command")
    mine = call(manager, "background_task", {"action": "list"}, conversation="one")
    other = call(manager, "background_task", {"action": "list"}, conversation="two")
    assert mine["text"] != other["text"], (mine, other)

    # Without the rule, a change needs no approval.
    tools(folder={**folder, "write": True}, behavior={"approve_changes": False})
    assert names(manager)["write_file"]["permission"] == "always"
    assert call(manager, "write_file", {"path": "c.txt", "content": "x"})["error"] is False

    tools(folder={"path": str(tmp_path / "gone")})
    assert manager.api("GET", "/api/tools")["folder"]["exists"] is False
    assert "read_file" not in names(manager)


def test_text_for_the_model_is_english(manager, tools, tmp_path):
    """The tool definitions and the answers of the tools go to the model in English, also when the window is in Hebrew (wave UI-8.1).
    Names of folders and files belong to the user and are left out of the check."""
    hebrew = re.compile("[\u0590-\u05ff]")
    assert manager.api("GET", "/api/application")["locale"] == "he"
    work = tmp_path / "work"
    work.mkdir()
    tools(folder={"path": str(work), "write": True, "shell": True}, builtin={"conversations": True})
    definitions = json.dumps([tool["definition"] for tool in manager.api("GET", "/api/tools")["tools"]], ensure_ascii=False)
    assert not hebrew.search(definitions)
    answers = [call(manager, "read_file", {"path": "../outside.txt"}, status=403), call(manager, "read_file", {"path": "missing.txt"}),
               call(manager, "search_conversations", {"query": "nothing-like-this"}),
               call(manager, "write_file", {"path": "a.txt", "content": "x"}, status=409), call(manager, "no_such_tool", status=404)]
    for answer in answers:
        text = json.dumps(answer, ensure_ascii=False)
        for own in (str(work), str(tmp_path), str(manager.state_dir)):
            text = text.replace(json.dumps(own, ensure_ascii=False)[1:-1], "")
        assert not hebrew.search(text), answer


def test_files_for_mentions(manager, tools, tmp_path):
    # Without a chosen folder, @ finds the files of the default one: "Spark Edge" in Documents (here a test folder).
    default = manager.api("GET", "/api/tools")["folder"]
    assert default["default"] is True and default["exists"] is True, default
    (Path(default["path"]) / "plan for tomorrow.md").write_text("x", encoding="utf-8")
    # An earlier test can have asked for the files of this folder, and a list stays for 5 seconds.
    wait_until(lambda: manager.api("GET", "/api/workspace/files?q=plan")["files"], 10, "the new file in the list")
    found = manager.api("GET", "/api/workspace/files?q=plan")
    assert found["default"] is True and [item["path"] for item in found["files"]] == ["plan for tomorrow.md"]
    assert "read_file" in names(manager) and names(manager)["read_file"]["permission"] == "always"
    (tmp_path / "docs" / "deep").mkdir(parents=True)
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "notes.js").write_text("x", encoding="utf-8")
    (tmp_path / "docs" / "notes.md").write_text("# פתק", encoding="utf-8")
    (tmp_path / "docs" / "deep" / "notes.txt").write_text("x", encoding="utf-8")
    tools(folder={"path": str(tmp_path), "depth": 2})
    found = manager.api("GET", "/api/workspace/files?q=NOTES")
    assert [item["path"] for item in found["files"]] == ["docs/notes.md"]
    assert [(item["path"], item["folder"]) for item in manager.api("GET", "/api/workspace/files?q=docs")["files"]] == [("docs", True), ("docs/deep", True), ("docs/notes.md", False)]
    tools(folder={"path": str(tmp_path), "depth": 4})
    assert len(manager.api("GET", "/api/workspace/files?q=notes")["files"]) == 2
    file = manager.call("GET", "/api/workspace/file?path=" + urllib.parse.quote("docs/notes.md"))
    assert file.content.decode("utf-8") == "# פתק" and file.headers["X-Content-Type-Options"] == "nosniff"
    assert manager.call("GET", "/api/workspace/file?path=" + urllib.parse.quote("../x")).status_code == 403
    assert manager.call("GET", "/api/workspace/file?path=docs").status_code == 404


def test_mcp_server_on_this_computer(manager, tools):
    command = quoted(sys.executable, HERE / "fake_mcp_server.py")
    events = Events(manager)
    try:
        added = manager.api("POST", "/api/mcp/servers", {"name": "פתקים", "kind": "stdio", "command": command, "environment": {"NOTES_KEY": "very secret"}})
        server = connected(manager, added["id"])
        wait_until(lambda: (events.get("mcp") or {"servers": [{}]})["servers"][0].get("status") == "connected", 10, "the windows hear about the server")
    finally:
        events.close()
    assert server["environment"] == ["NOTES_KEY"] and "very secret" not in json.dumps(server)
    assert [(tool["name"], tool["kind"], tool["permission"]) for tool in server["tools"]] == [("read_note", "read", "ask"), ("delete_note", "act", "ask"), ("secret", "unknown", "ask")]
    assert server["resources"][0]["name"] == "פתק ראשון" and server["templates"][0]["uriTemplate"] == "note:///{id}"
    route = f"/api/mcp/servers/{server['id']}"
    assert manager.api("POST", f"{route}/resource", {"uri": "note:///1"})["contents"][0]["text"] == "תוכן"
    assert manager.api("POST", f"{route}/prompt", {"name": "summary", "arguments": {"id": "4"}})["messages"][0]["content"]["text"] == "Sum up note 4"
    assert any("Connected" in line["text"] for line in manager.api("GET", f"{route}/log")["lines"])

    assert call(manager, "read_note", {"id": "א"}, status=409)["reason"] == "approval"
    assert json.loads(call(manager, "read_note", {"id": "א"}, approved=True)["text"]) == {"id": "א"}
    manager.api("PATCH", route, {"permissions": {"read_note": "always", "delete_note": "always", "secret": "block"}})
    stale = manager.call("PATCH", route, {"enabled": False, "revision": server["revision"]})
    assert stale.status_code == 409 and stale.json()["reason"] == "conflict"
    assert call(manager, "read_note", {"id": "1"})["error"] is False
    assert call(manager, "delete_note", {"id": "1"}, status=409)["reason"] == "approval"
    assert call(manager, "secret", approved=True, status=403)["reason"] == "blocked"
    manager.api("PATCH", route, {"permissions": {"secret": "ask"}})
    assert call(manager, "secret", approved=True)["text"] == "very secret"

    # The file of the manager does not show the secret either.
    saved = (manager.state_dir / "mcp.json").read_text(encoding="utf-8")
    assert "פתקים" in saved and "very secret" not in saved

    # Turned off for all conversations, the server stays connected and its tools go.
    tools(behavior={"mcp": False})
    assert "read_note" not in names(manager)
    assert manager.call("POST", f"{route}/resource", {"uri": "note:///1"}).json()["reason"] == "off"
    tools()
    manager.api("PATCH", route, {"enabled": False})
    assert "read_note" not in names(manager)
    manager.api("DELETE", route)
    assert manager.call("PATCH", route, {"enabled": True}).status_code == 404
    assert manager.api("POST", f"{route}/restore", {})["name"] == "פתקים"


def test_mcp_mistakes_are_told(manager, tools):
    missing = manager.api("POST", "/api/mcp/test", {"kind": "stdio", "command": "spark-edge-no-such-program --x"})
    assert (missing["ok"], missing["reason"]) == (False, "missing")
    ended = manager.api("POST", "/api/mcp/test", {"kind": "stdio", "command": quoted(sys.executable, "-c", "raise SystemExit(3)")})
    assert (ended["ok"], ended["reason"]) == (False, "ended")
    refused = manager.api("POST", "/api/mcp/test", {"kind": "http", "url": "http://127.0.0.1:9/mcp"})
    assert (refused["ok"], refused["reason"]) == (False, "refused")
    for body, reason in (({"name": "", "kind": "stdio", "command": "x"}, "name"), ({"name": "x", "kind": "http", "url": "ftp://x"}, "url"), ({"name": "x", "kind": "pigeon"}, "kind")):
        answer = manager.call("POST", "/api/mcp/servers", body)
        assert answer.status_code == 400 and answer.json()["reason"] == reason
    imported = manager.api("POST", "/api/mcp/import", {"mcpServers": {"one": {"command": "npx", "args": ["-y", "a package"]}, "two": {}}})
    assert [item["name"] for item in imported["added"]] == ["one"] and imported["skipped"][0]["reason"] == "command"
    # A program from a file does not start before the user saw it.
    server = manager.api("GET", "/api/mcp")["servers"][0]
    assert server["command"] == 'npx -y "a package"' and server["enabled"] is False and server["status"] == "off"


@pytest.mark.skipif(not NODE or not SDK.is_dir(), reason="needs node and the packages of tools/spark-ui")
@pytest.mark.parametrize("mode", ["stdio", "http", "sse"])
def test_official_mcp_library(manager, tools, mode):
    """The client works with a server that the official library made, in each of the three kinds of connection."""
    command = [NODE, str(HERE / "mcp-sdk-server.mjs"), str(SDK), mode]
    web = None
    try:
        if mode == "stdio":
            source = {"kind": "stdio", "command": quoted(*command)}
        else:
            web = subprocess.Popen(command, stdout=subprocess.PIPE, text=True, creationflags=NO_WINDOW)
            source = {"kind": "http", "url": f"http://127.0.0.1:{int(web.stdout.readline())}/mcp"}
        tested = manager.api("POST", "/api/mcp/test", source)
        assert tested["ok"] and (tested["tools"], tested["resources"], tested["templates"], tested["prompts"]) == (3, 1, 1, 1), tested
        server = connected(manager, manager.api("POST", "/api/mcp/servers", {"name": "sdk", **source})["id"])
        assert server["info"]["name"] == "sdk-server"
        assert call(manager, "add", {"a": 2, "b": 3}, approved=True)["text"] == "5"
        wrong = manager.call("POST", "/api/tools/call", {"name": "add", "arguments": {"a": "x"}, "approved": True})
        assert wrong.status_code == 502 or wrong.json()["error"] is True
        route = f"/api/mcp/servers/{server['id']}"
        assert manager.api("POST", f"{route}/resource", {"uri": "user://dana"})["contents"][0]["text"] == "user dana"
        assert manager.api("POST", f"{route}/prompt", {"name": "review", "arguments": {"code": "x"}})["messages"][0]["content"]["text"] == "Review x"
        tools(behavior={"timeout": 1})
        begin = time.monotonic()
        assert call(manager, "wait", approved=True, status=504)["reason"] == "timeout"
        assert time.monotonic() - begin < 5
        tools()
        # A tool that appears later arrives without a refresh.
        assert call(manager, "more", approved=True)["text"] == "added"
        wait_until(lambda: "later" in names(manager), 10, "the new tool arrives")
        assert call(manager, "later", approved=True)["text"] == "late"
    finally:
        if web:
            web.kill()
            web.wait()
