# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Settings and hardware of wave UI-7: /api/hardware, the drive test, process priority, memory for Windows,
the backup of conversations, old logs, engines, the update check, About, settings export, import and reset,
and deletion of all conversations. A manager of its own runs with an empty home folder and no network for updates."""
import io
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import zipfile
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent))
from conftest import AGENT_MODEL  # noqa: E402
from harness import Manager, generate_fixtures, wait_until  # noqa: E402

WINDOWS = os.name == "nt"


@pytest.fixture(scope="module")
def settings(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-הגדרות-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        home = root / "home"
        downloads = root / "downloads"
        models.mkdir()
        downloads.mkdir()
        generate_fixtures(bin_dir_option, models)
        for name in ("AppData/Roaming", "AppData/Local", "Programs", "bin"):
            (home / name).mkdir(parents=True)
        env = dict(USERPROFILE=str(home), APPDATA=str(home / "AppData" / "Roaming"), LOCALAPPDATA=str(home / "AppData" / "Local"),
                   ProgramFiles=str(home / "Programs"), SMARTI_DATA_DIR=str(home / "smarti"), OPENCLAW_CONFIG_PATH=str(home / "openclaw.json"),
                   SPARKMOE_DOWNLOADS_DIR=str(downloads),
                   # Nothing listens on port 1, so every request for releases fails at once and nothing leaves the computer.
                   SPARKMOE_RELEASES_URL="https://127.0.0.1:1/releases")
        instance = Manager(bin_dir_option, root / "manager-state", root / "manager.log", env)
        instance.root = root
        instance.downloads = downloads
        instance.models = models
        try:
            instance.start(models, models_max=1)
            yield instance
        finally:
            instance.stop()


def application(manager):
    return manager.api("GET", "/api/application")


def save_application(manager, **changes):
    return manager.api("POST", "/api/application", changes)


def status(manager, method, route, body=None):
    return manager.call(method, route, body).status_code


def test_hardware_describes_this_computer(settings):
    hardware = settings.api("GET", "/api/hardware")
    assert hardware["cpu"]["threads"] >= 1
    assert hardware["cpu"]["cores"] >= 1
    assert isinstance(hardware["cpu"]["isa"], list)
    assert hardware["memory"]["total_mib"] > 0
    assert 0 < hardware["memory"]["available_mib"] <= hardware["memory"]["total_mib"]
    assert isinstance(hardware["gpus"], list)
    for gpu in hardware["gpus"]:
        assert gpu["vendor"] in ("nvidia", "amd", "intel", "qualcomm", "other")
        assert gpu["dedicated_mib"] >= 0
    drive = hardware["drive"]
    assert drive["kind"] in ("nvme", "ssd", "hdd", "unknown")
    assert drive["total_bytes"] >= drive["free_bytes"] > 0
    assert drive["folder"]
    if WINDOWS:
        assert hardware["os"]["name"].startswith("Windows")
        assert len(drive["root"]) >= 3 and drive["root"][1] == ":"
    assert hardware["engine_backend"] == "cpu"
    assert hardware["gpu_in_use"] is False


def test_drive_test_measures_and_cleans_up(settings):
    # Two tests at the same moment: the drive test takes seconds, so one runs and the other is refused.
    barrier = threading.Barrier(2)
    answers = []

    def measure():
        barrier.wait()
        answers.append(settings.call("POST", "/api/hardware/measure", {}, timeout=120))

    workers = [threading.Thread(target=measure) for _ in range(2)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    assert sorted(answer.status_code for answer in answers) == [200, 409], [answer.text for answer in answers]
    first = next(answer for answer in answers if answer.status_code == 200)
    speed = first.json()["drive"]["speed"]
    # The test models are small, so the manager writes a test file of its own and deletes it after.
    assert speed["source"] in ("model", "test-file")
    assert speed["bytes_per_second"] > 0
    assert speed["bytes"] > 0 and speed["elapsed_ms"] > 0
    assert speed["measured_ms"] > 0
    leftovers = [path for path in settings.models.rglob("*") if path.name.startswith(".spark-edge-drive-test")]
    assert leftovers == []
    # The result is kept for the next start and the next window.
    assert settings.api("GET", "/api/hardware")["drive"]["speed"]["measured_ms"] == speed["measured_ms"]


def test_new_application_settings_have_defaults_and_checks(settings):
    current = application(settings)
    # Above normal by default, so the engine keeps its speed next to other programs.
    assert current["process_priority"] == "high"
    assert current["memory_reserve_mib"] == 0
    assert current["memory_reserve_auto_mib"] >= 1024
    assert current["backup_enabled"] is False
    assert current["backup_directory"] == ""
    assert current["log_retention_days"] == 7
    assert current["trash_days"] == 30
    assert current["copy_status"]["done"] is True and current["copy_status"]["folder"] == ""
    assert current["log_content"] is False
    assert current["update_check"] is True
    assert current["backup_status"]["last_ms"] == 0
    assert current["update_status"]["current"]
    for hidden in ("engine_id", "previous_engine_id", "engine_choice"):
        assert hidden not in current
    for bad in ({"process_priority": "realtime"}, {"memory_reserve_mib": 100}, {"memory_reserve_mib": 10 ** 7}, {"memory_reserve_mib": "2048"},
                {"log_retention_days": 5}, {"trash_days": 1}, {"trash_days": "7"}, {"trash_days": -7}, {"log_content": "yes"}, {"update_check": 1}, {"backup_directory": "relative/folder"},
                {"backup_directory": str(settings.root / "missing")}, {"backup_enabled": True}, {"default_model": "not-in-the-library"},
                {"keepalive_seconds": 601}, {"locale": "fr"}):
        response = settings.call("POST", "/api/application", bad)
        assert response.status_code == 400, (bad, response.text)
        assert response.json()["error"]
    saved = save_application(settings, memory_reserve_mib=2048, log_retention_days=30, default_model=AGENT_MODEL)
    assert saved["memory_reserve_mib"] == 2048
    assert saved["log_retention_days"] == 30
    assert saved["default_model"] == AGENT_MODEL
    # A save from a window that did not see the last change is refused, and changes nothing.
    stale = settings.call("POST", "/api/application", {"revision": saved["revision"] - 1, "log_retention_days": 3})
    assert stale.status_code == 409
    assert application(settings)["log_retention_days"] == 30
    save_application(settings, memory_reserve_mib=0, log_retention_days=7, default_model="")


@pytest.mark.skipif(not WINDOWS, reason="process priority classes are a Windows feature")
def test_high_priority_reaches_the_engine(settings):
    pid = settings.api("GET", "/api/status")["pid"]
    assert pid

    def priority():
        command = f"(Get-Process -Id {pid}).PriorityClass.ToString()"
        return subprocess.run(["powershell", "-NoProfile", "-Command", command], capture_output=True, text=True, timeout=30).stdout.strip()

    # High is the default, so the engine starts above normal; a change applies without a restart.
    wait_until(lambda: priority() == "AboveNormal", 15, "above normal priority at the start")
    try:
        save_application(settings, process_priority="normal")
        wait_until(lambda: priority() == "Normal", 15, "normal priority")
    finally:
        save_application(settings, process_priority="high")
    wait_until(lambda: priority() == "AboveNormal", 15, "above normal priority")


def test_backup_writes_a_conversation_file_and_keeps_seven(settings):
    folder = settings.root / "גיבויים"
    folder.mkdir()
    # Older backups: the manager keeps the newest seven.
    for day in range(1, 9):
        (folder / f"spark-edge-backup-200001{day:02d}-000000.jsonl").write_text("{}\n", encoding="utf-8")
    created = settings.api("POST", "/api/conversations", {"name": "גיבוי", "messages": [
        {"id": "m1", "role": "user", "content": "hello", "parent": None, "children": []}], "current": "m1"})
    settings.api("POST", "/api/prompts", {"name": "הנחיה", "shortcut": "הנחיה", "kind": "writing", "text": "סכם את הטקסט"})
    project = settings.api("POST", "/api/projects", {"name": "גינה", "instructions": "", "model": "", "files": [{"name": "א.txt", "text": "שרך"}]})
    try:
        save_application(settings, backup_directory=str(folder), backup_enabled=True)
        wait_until(lambda: application(settings)["backup_status"]["file"], 30, "backup")
        backup = application(settings)["backup_status"]
        assert backup["error"] == ""
        assert backup["running"] is False
        path = Path(backup["file"])
        assert path.parent == folder
        lines = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
        assert lines[0] == {"type": "spark-edge-conversations", "version": 1}
        names = [line["conversation"]["name"] for line in lines if line["type"] == "conversation"]
        assert "גיבוי" in names
        assert [line["prompt"]["name"] for line in lines if line["type"] == "prompt"] == ["הנחיה"]
        assert [(line["project"]["name"], line["project"]["files"][0]["text"]) for line in lines if line["type"] == "project"] == [("גינה", "שרך")]
        assert all("revision" not in line.get("conversation", {}) for line in lines)
        kept = sorted(entry.name for entry in folder.glob("spark-edge-backup-*.jsonl"))
        assert len(kept) == 7
        assert path.name in kept
        assert "spark-edge-backup-20000101-000000.jsonl" not in kept
        assert not list(folder.glob("*.partial"))
        # Spark Edge can show the folder and the file that it wrote.
        assert settings.api("POST", "/api/reveal", {"path": str(folder)})["ok"] is True
        assert settings.api("POST", "/api/reveal", {"path": str(path)})["ok"] is True
        # The folder cannot go while the backup is on.
        assert status(settings, "POST", "/api/application", {"backup_directory": ""}) == 400
    finally:
        save_application(settings, backup_enabled=False, backup_directory="")
        settings.call("DELETE", "/api/conversations/" + created["id"])
        settings.call("DELETE", "/api/projects/" + project["id"])


def test_old_logs_are_deleted(settings):
    logs = settings.root / "manager-state" / "logs"
    old = logs / "session-20000101-000000.log"
    old.write_text("old\n", encoding="utf-8")
    week_ago = time.time() - 8 * 24 * 3600
    os.utime(old, (week_ago, week_ago))
    recent = logs / "session-20000102-000000.log"
    recent.write_text("recent\n", encoding="utf-8")
    other = logs / "notes.txt"
    other.write_text("kept\n", encoding="utf-8")
    try:
        # A changed setting wakes the daily jobs at once.
        save_application(settings, log_retention_days=3)
        wait_until(lambda: not old.exists(), 30, "old log removal")
        assert recent.exists()
        assert other.exists()
        current = settings.api("GET", "/api/log-sessions")
        assert any(session["current"] for session in current["sessions"])
    finally:
        save_application(settings, log_retention_days=7)


def test_engines_report_choice_and_hardware_fit(settings):
    engines = settings.api("GET", "/api/engines")
    assert engines["choice"] == "auto"
    assert engines["active"] == ""
    assert engines["automatic"] == ""
    assert engines["bundled"]["backend"] == "cpu"
    assert len(engines["bundled"]["commit"]) == 40
    assert engines["installed"] == []
    # Without a network answer the catalog check fails with a message, and nothing is kept.
    failed = settings.call("GET", "/api/engines?check=1")
    assert failed.status_code == 502
    assert failed.json()["error"]
    assert "available" not in settings.api("GET", "/api/engines")
    # The automatic choice is the built-in engine here, which already runs: no restart.
    pid = settings.api("GET", "/api/status")["pid"]
    applied = settings.api("POST", "/api/engines/apply", {"id": "auto"})
    assert applied == {"active": "", "choice": "auto"}
    assert settings.api("GET", "/api/status")["pid"] == pid
    assert status(settings, "POST", "/api/engines/apply", {"id": "cuda-" + "0" * 40}) == 400


def test_update_check_reports_a_failure(settings):
    response = settings.call("POST", "/api/updates/check", {})
    assert response.status_code == 502
    update = response.json()
    assert update["error"]
    assert update["available"] is False
    assert update["current"] == settings.api("GET", "/api/about")["version"]
    assert update["checked_ms"] > 0
    assert application(settings)["update_status"]["checked_ms"] == update["checked_ms"]


def test_about(settings):
    about = settings.api("GET", "/api/about")
    assert about["version"]
    assert len(about["engine_commit"]) == 40
    assert about["licenses"] is None or Path(about["licenses"]).is_dir()


def mcp_server(manager, name, secret):
    return manager.api("POST", "/api/mcp/servers", {"name": name, "kind": "stdio", "command": 'node "server one.js" --flag',
                                                     "environment": {"TOKEN": secret}, "enabled": False})


def test_settings_export_keeps_secrets_out_unless_asked(settings):
    secret = "very-secret-value-סוד"
    server = mcp_server(settings, "פתקים", secret)
    key = settings.api("POST", "/api/access/keys", {"name": "export"})
    try:
        settings.api("POST", "/api/ui-preferences", {"values": {"theme": "dark", "chatImport": {"at": 1}}})
        plain = settings.api("POST", "/api/settings/export", {})
        assert Path(plain["path"]).parent == settings.downloads
        assert plain["name"] == "spark-edge-settings.json"
        text = Path(plain["path"]).read_text(encoding="utf-8")
        assert secret not in text
        assert key["key"] not in text
        exported = json.loads(text)
        assert exported["type"] == "spark-edge-settings" and exported["version"] == 1
        assert "keys" not in exported
        assert exported["ui"]["theme"] == "dark"
        # What belongs to this computer stays here.
        assert "chatImport" not in exported["ui"]
        for local in ("backup_directory", "backup_enabled", "engine_id", "last_loaded_model"):
            assert local not in exported["application"]
        assert set(exported["server"]) == {"models_max", "models_autoload", "prompt_disk_cache", "prompt_disk_cache_gib"}
        entry = exported["mcp"]["mcpServers"]["פתקים"]
        assert entry["command"] == "node"
        assert entry["args"] == ["server one.js", "--flag"]
        assert entry["env"] == {"TOKEN": ""}
        # A second export does not replace the first one.
        assert settings.api("POST", "/api/settings/export", {})["name"] == "spark-edge-settings (2).json"
        full = json.loads(Path(settings.api("POST", "/api/settings/export", {"include_secrets": True})["path"]).read_text(encoding="utf-8"))
        assert full["mcp"]["mcpServers"]["פתקים"]["env"] == {"TOKEN": secret}
        assert full["keys"]["huggingface_token"] == ""
        rows = full["keys"]["access_keys"]
        assert [row["id"] for row in rows] == [key["id"]]
        assert len(rows[0]["sha256"]) == 64
        # The key itself is never in the file, only its digest.
        assert key["key"] not in json.dumps(full)
        assert settings.api("POST", "/api/reveal", {"path": plain["path"]})["ok"] is True
    finally:
        settings.call("DELETE", "/api/mcp/servers/" + server["id"])
        settings.api("POST", "/api/access/keys/remove", {"id": key["id"]})
        settings.api("POST", "/api/ui-preferences", {"values": {"theme": None, "chatImport": None}})


def test_settings_import_shows_changes_before_it_applies_them(settings):
    save_application(settings, keepalive_seconds=45, process_priority="high")
    settings.api("POST", "/api/ui-preferences", {"values": {"theme": "dark", "level": "advanced"}})
    secret = "imported-secret"
    server = mcp_server(settings, "kept", secret)
    path = Path(settings.api("POST", "/api/settings/export", {"include_secrets": True})["path"])
    settings.call("DELETE", "/api/mcp/servers/" + server["id"])
    mcp_server(settings, "kept", "other")
    save_application(settings, keepalive_seconds=60, process_priority="normal")
    settings.api("POST", "/api/ui-preferences", {"values": {"theme": "light"}})
    try:
        preview = settings.api("POST", "/api/settings/import", {"path": str(path)})
        assert preview["name"] == path.name
        assert preview["secrets"] is True
        assert preview["token"]
        changes = {(change["group"], change["key"]): change for change in preview["changes"]}
        assert ("application", "keepalive_seconds") in changes, preview
        assert changes[("application", "keepalive_seconds")]["from"] == 60
        assert changes[("application", "keepalive_seconds")]["to"] == 45
        assert changes[("application", "process_priority")]["to"] == "high"
        assert changes[("ui", "theme")]["to"] == "dark"
        assert ("ui", "level") not in changes
        # A server with the same name stays as it is.
        assert {"group": "mcp", "key": "kept"} in [{k: row[k] for k in ("group", "key")} for row in preview["skipped"]]
        # Nothing changed yet.
        assert application(settings)["keepalive_seconds"] == 60
        result = settings.api("POST", "/api/settings/import/apply", {"token": preview["token"]})
        assert result["restart"] is False
        current = application(settings)
        assert current["keepalive_seconds"] == 45
        assert current["process_priority"] == "high"
        assert settings.api("GET", "/api/ui-preferences")["values"]["theme"] == "dark"
        # A preview applies once.
        assert status(settings, "POST", "/api/settings/import/apply", {"token": preview["token"]}) == 409
    finally:
        save_application(settings, keepalive_seconds=30, process_priority="high")
        settings.api("POST", "/api/ui-preferences", {"values": {"theme": None, "level": None}})
        for row in settings.api("GET", "/api/mcp")["servers"]:
            settings.call("DELETE", "/api/mcp/servers/" + row["id"])


def test_settings_import_refuses_other_files(settings):
    other = settings.root / "other.json"
    for content in ("not json", json.dumps({"type": "something"}), json.dumps({"type": "spark-edge-settings", "version": 9})):
        other.write_text(content, encoding="utf-8")
        response = settings.call("POST", "/api/settings/import", {"path": str(other)})
        assert response.status_code == 400
        assert response.json()["error"]
    assert status(settings, "POST", "/api/settings/import", {"path": "relative.json"}) == 400
    assert status(settings, "POST", "/api/settings/import/apply", {"token": "wrong"}) == 409


def test_log_content_stays_out_of_the_diagnostics(manager, models):
    marker = "PINEAPPLE-UI7-MARKER"
    manager.api("POST", "/api/application", {"log_content": True})
    try:
        manager.api("POST", "/v1/chat/completions", {"model": models.agent, "max_tokens": 2,
                                                     "messages": [{"role": "user", "content": marker}]})
        wait_until(lambda: marker in manager.call("GET", "/api/logs").text, 30, "content in the log")
    finally:
        manager.api("POST", "/api/application", {"log_content": False})
    bundle = manager.call("GET", "/api/diagnostics/bundle")
    assert bundle.status_code == 200
    with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
        for name in archive.namelist():
            assert marker not in archive.read(name).decode("utf-8", "replace"), name


def test_delete_all_conversations_needs_the_word(settings):
    settings.api("POST", "/api/conversations", {"name": "one", "messages": []})
    assert status(settings, "POST", "/api/conversations/delete-all", {}) == 400
    assert settings.api("GET", "/api/conversations")["conversations"]
    assert settings.api("POST", "/api/conversations/delete-all", {"confirm": "delete-all"})["ok"] is True
    assert settings.api("GET", "/api/conversations")["conversations"] == []


def test_settings_reset_keeps_what_is_not_a_setting(settings):
    settings.api("POST", "/api/ui-preferences", {"values": {"theme": "dark", "onboarding": "done"}})
    save_application(settings, keepalive_seconds=90, locale="en", process_priority="normal")
    key = settings.api("POST", "/api/access/keys", {"name": "stays"})
    try:
        assert status(settings, "POST", "/api/settings/reset", {}) == 400
        result = settings.api("POST", "/api/settings/reset", {"confirm": "reset"})
        assert result["ok"] is True
        current = application(settings)
        assert current["keepalive_seconds"] == 30
        assert current["process_priority"] == "high"
        # The language stays, so the window does not change under the user.
        assert current["locale"] == "en"
        values = settings.api("GET", "/api/ui-preferences")["values"]
        assert "theme" not in values
        assert values["onboarding"] == "done"
        assert [row["id"] for row in settings.api("GET", "/api/access")["keys"]] == [key["id"]]
        # The model folder stays.
        assert settings.api("GET", "/api/config")["model_directory"] == str(settings.models)
    finally:
        settings.api("POST", "/api/access/keys/remove", {"id": key["id"]})
        save_application(settings, locale="he")
