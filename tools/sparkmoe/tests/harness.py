# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Run an isolated Spark Edge manager: own data folder, own ports, no tray or browser."""
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import time
import urllib.parse

import requests

EXE = ".exe" if os.name == "nt" else ""
NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0


class ManagerExited(Exception):
    pass


def free_port(exclude=()):
    while True:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        if port not in exclude:
            return port


def generate_fixtures(bin_dir, folder):
    subprocess.run([str(Path(bin_dir) / ("test-moe-regression" + EXE)), "--fixtures-only"], cwd=folder,
                   check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def fixture_path(*folders):
    """PATH for a manager with a user folder of its own: the given folders, Node.js and Windows. The other programs of this
    computer, such as the agents of the user, stay out of it, so the manager never finds or runs them."""
    system = os.environ.get("SystemRoot", r"C:\Windows")
    node = shutil.which("node")
    windows = [os.path.join(system, "System32"), system, os.path.join(system, "System32", "Wbem"),
               os.path.join(system, "System32", "WindowsPowerShell", "v1.0")]
    return os.pathsep.join([*map(str, folders), *([os.path.dirname(node)] if node else []), *windows])


def wait_until(condition, seconds, what):
    deadline = time.monotonic() + seconds
    while True:
        try:
            if condition():
                return
        except (requests.RequestException, RuntimeError):
            pass
        if time.monotonic() > deadline:
            raise TimeoutError(f"timed out after {seconds} s: {what}")
        time.sleep(0.2)


class Manager:
    # the managers that run now, so a stopped test run can end them
    running = set()

    def __init__(self, bin_dir, state_dir, log_path, env=None):
        self.bin_dir = Path(bin_dir)
        self.state_dir = Path(state_dir)
        self.log_path = Path(log_path)
        self.env = env or {}
        self.port = free_port()
        self.router_port = free_port({self.port})
        self.base = f"http://127.0.0.1:{self.port}"
        self.proc = None
        self.log = None

    def call(self, method, route, body=None, data=None, headers=None, timeout=120, stream=False):
        if body is not None:
            data = json.dumps(body).encode()
        merged = {"Content-Type": "application/json", **(headers or {})}
        # No shared session: tests send requests from several threads.
        return requests.request(method, self.base + route, data=data, headers=merged, timeout=timeout, stream=stream)

    def api(self, method, route, body=None, timeout=120):
        response = self.call(method, route, body, timeout=timeout)
        if response.status_code >= 300:
            raise RuntimeError(f"{method} {route}: HTTP {response.status_code}: {response.text}")
        return response.json()

    def start(self, model_dir, models_max=2):
        env = {k: v for k, v in os.environ.items() if not k.startswith("LLAMA_ARG_")}
        env.update(SPARKMOE_NO_BROWSER="1", SPARKMOE_NO_TRAY="1", SPARKMOE_DATA_DIR=str(self.state_dir),
                   SPARKMOE_MANAGER_PORT=str(self.port), SPARKMOE_SERVER_PORT=str(self.router_port),
                   # The daily check for a new version never asks GitHub during tests.
                   SPARKMOE_NO_UPDATE_CHECK="1",
                   # the default working folder of the tools, instead of Documents
                   SPARKMOE_DEFAULT_WORK_DIR=str(self.state_dir.parent / (self.state_dir.name + "-work")))
        env.update(self.env)
        # None removes a variable, for a start on the saved ports
        env = {key: value for key, value in env.items() if value is not None}
        self.log_path.parent.mkdir(parents=True, exist_ok=True)
        self.log = log = self.log_path.open("ab")
        self.proc = proc = subprocess.Popen([str(self.bin_dir / ("SparkMoE" + EXE))], cwd=self.bin_dir, env=env,
                                            stdout=log, stderr=log, creationflags=NO_WINDOW)
        Manager.running.add(self)
        config = {}

        def started():
            if proc.poll() is not None:
                raise ManagerExited(f"manager exited with code {proc.returncode}, see {self.log_path}")
            config.update(self.api("GET", "/api/config", timeout=2))
            return True

        wait_until(started, 30, "manager start")
        config.update(model_directory=str(model_dir), models_max=models_max)
        self.api("POST", "/api/config", config)
        self.api("POST", "/api/library", {"path": str(model_dir)})
        self.api("POST", "/api/restart", {})
        wait_until(lambda: self.api("GET", "/api/status", timeout=5)["server_ready"], 60, "router start")

    def model_id_for(self, path):
        target = os.path.normcase(os.path.abspath(path))
        for model in self.api("GET", "/api/library")["models"]:
            if os.path.normcase(os.path.abspath(model.get("path", ""))) == target:
                return model["id"]
        raise RuntimeError(f"model file is not in the library: {path}")

    def configure(self, model_id, **changes):
        current = self.api("GET", "/api/model-profile?" + urllib.parse.urlencode({"model": model_id}))
        profile = {**current["profile"], **changes}
        self.api("POST", "/api/model-profile", {"model": model_id, "profile": profile, "revision": current["revision"]})

    def model_status(self, model_id):
        for model in self.api("GET", "/models", timeout=5)["data"]:
            if model["id"] == model_id:
                return model["status"]["value"]
        return None

    def load(self, model_id, seconds=120):
        self.api("POST", "/models/load", {"model": model_id}, timeout=seconds)
        wait_until(lambda: self.model_status(model_id) == "loaded", seconds, f"load {model_id}")

    def stop(self):
        if self.proc is None:
            return
        for route in ("/api/stop", "/api/shutdown"):
            try:
                self.call("POST", route, {}, timeout=15)
            except requests.RequestException:
                pass
        try:
            self.proc.wait(timeout=15)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()
        Manager.running.discard(self)
        self.proc = None
        if self.log is not None:
            self.log.close()
            self.log = None


def sse_events(response):
    """Return (event name or None, parsed data) pairs; data is the string "[DONE]" for the OpenAI end marker."""
    return parse_sse(response.iter_lines())


def parse_sse(lines):
    events, name = [], None
    for raw in lines:
        line = raw.decode("utf-8")
        if line.startswith("event:"):
            name = line[6:].strip()
        elif line.startswith("data:"):
            data = line[5:].strip()
            events.append((name, data if data == "[DONE]" else json.loads(data)))
            name = None
    return events
