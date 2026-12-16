# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The move to port 7272 (wave UI-8.1): a saved 18080 and 8080 move once, a port that the user chose stays,
and the settings that Spark Edge wrote for other programs get the new address."""
import json
import os
import socket
import tempfile
from pathlib import Path

import pytest

from harness import Manager, free_port, generate_fixtures

pytestmark = pytest.mark.skipif(os.name != "nt", reason="the connectors and the ports are checked on Windows")

AGENT = "test-dense-regression"
NEW_PORT = 7272
# the saved ports, as the window uses them
SAVED = {"SPARKMOE_MANAGER_PORT": None, "SPARKMOE_SERVER_PORT": None}


def port_taken(port):
    with socket.socket() as probe:
        return probe.connect_ex(("127.0.0.1", port)) == 0


@pytest.fixture(scope="module")
def place(bin_dir_option):
    with tempfile.TemporaryDirectory(prefix="spark-edge-\u05e4\u05d5\u05e8\u05d8\u05d9\u05dd-", ignore_cleanup_errors=True) as folder:
        root = Path(folder)
        models = root / "models"
        home = root / "home"
        models.mkdir()
        generate_fixtures(bin_dir_option, models)
        for name in ("AppData/Roaming", "AppData/Local", "Programs", "bin"):
            (home / name).mkdir(parents=True)
        env = dict(USERPROFILE=str(home), APPDATA=str(home / "AppData" / "Roaming"), LOCALAPPDATA=str(home / "AppData" / "Local"),
                   ProgramFiles=str(home / "Programs"), SMARTI_DATA_DIR=str(home / "smarti"), OPENCLAW_CONFIG_PATH=str(home / "openclaw.json"),
                   PATH=str(home / "bin") + os.pathsep + os.environ["PATH"])
        # OpenClaw as an npm program that does nothing
        package = home / "bin" / "node_modules" / "openclaw"
        package.mkdir(parents=True)
        (package / "package.json").write_text(json.dumps({"name": "openclaw", "version": "9.8.7"}), encoding="utf-8")
        (package / "cli.mjs").write_text("", encoding="utf-8")
        (home / "bin" / "openclaw.cmd").write_text('@ECHO off\r\n"%dp0%\\node_modules\\openclaw\\cli.mjs" %*\r\n', encoding="utf-8")
        (home / "openclaw.json").write_text(json.dumps({"gateway": {"port": 18789}}), encoding="utf-8")
        yield root, models, home, env, bin_dir_option


def manager(place, port=None, saved_ports=False):
    root, models, home, env, bin_dir = place
    instance = Manager(bin_dir, root / "manager-state", root / "manager.log", {**env, **(SAVED if saved_ports else {})})
    if port:
        instance.port = port
        instance.base = f"http://127.0.0.1:{port}"
    instance.models = models
    instance.home = home
    return instance


def saved_config(place):
    return json.loads((place[0] / "manager-state" / "config.json").read_text(encoding="utf-8"))


def write_config(place, change):
    path = place[0] / "manager-state" / "config.json"
    config = json.loads(path.read_text(encoding="utf-8"))
    change(config)
    path.write_text(json.dumps(config, indent=2), encoding="utf-8")


def openclaw_url(place):
    return json.loads((place[2] / "openclaw.json").read_text(encoding="utf-8"))["models"]["providers"]["sparkedge"]["baseUrl"]


def test_saved_old_ports_move_once_and_connections_follow(place):
    if port_taken(NEW_PORT):
        pytest.skip(f"another program uses port {NEW_PORT}")
    first = manager(place)
    try:
        first.start(first.models, models_max=1)
        first.api("POST", "/api/connections/configure", {"connector": "openclaw", "model_id": AGENT})
        assert openclaw_url(place) == first.base + "/v1"
    finally:
        first.stop()

    def old_version(config):
        config["defaults_revision"] = 4
        config["router"]["manager_port"] = 18080
        config["router"]["port"] = 8080
        config["application"].pop("port_notice", None)
    write_config(place, old_version)

    moved = manager(place, NEW_PORT, saved_ports=True)
    try:
        moved.start(moved.models, models_max=1)
        config = moved.api("GET", "/api/config")
        assert config["manager_port"] == NEW_PORT and config["port"] == 0
        assert moved.api("GET", "/api/status")["port"] != 8080
        assert moved.api("GET", "/api/application")["port_notice"] == 18080
        # the settings of OpenClaw have the new address, and the window does not ask to save the connection again
        assert openclaw_url(place) == f"http://127.0.0.1:{NEW_PORT}/v1"
        assert [row["outdated"] for row in moved.api("GET", "/api/connections")["connections"]] == [False]
        revision = moved.api("GET", "/api/application")["revision"]
        assert "port_notice" not in moved.api("POST", "/api/application", {"port_notice": 0, "revision": revision})
        refused = moved.call("POST", "/api/application", {"port_notice": 5, "revision": moved.api("GET", "/api/application")["revision"]})
        assert refused.status_code == 400
    finally:
        moved.stop()
    saved = saved_config(place)
    assert saved["defaults_revision"] == 5 and saved["router"]["manager_port"] == NEW_PORT and "port_notice" not in saved["application"]

    again = manager(place, NEW_PORT, saved_ports=True)
    try:
        again.start(again.models, models_max=1)
        assert "port_notice" not in again.api("GET", "/api/application")
    finally:
        again.stop()


def test_a_port_the_user_chose_stays(place):
    chosen = free_port({NEW_PORT, 18080})

    def old_version(config):
        config["defaults_revision"] = 4
        config["router"]["manager_port"] = chosen
        config["application"].pop("port_notice", None)
    if not (place[0] / "manager-state" / "config.json").exists():
        first = manager(place)
        try:
            first.start(first.models, models_max=1)
        finally:
            first.stop()
    write_config(place, old_version)
    kept = manager(place, chosen, saved_ports=True)
    try:
        kept.start(kept.models, models_max=1)
        assert kept.api("GET", "/api/config")["manager_port"] == chosen
        assert "port_notice" not in kept.api("GET", "/api/application")
    finally:
        kept.stop()
