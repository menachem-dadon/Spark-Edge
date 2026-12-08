# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""The Claude Code connector settings with a real Claude Code (A-10).

Claude Code sends its requests to a local mock Anthropic server, not to a model. Set SPARK_EDGE_CLAUDE_CODE to the
claude executable to run it; it does not use the Claude Code settings or account of this computer.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
from typing import cast

import pytest

CLAUDE_CODE = os.environ.get("SPARK_EDGE_CLAUDE_CODE", "")
pytestmark = pytest.mark.skipif(not CLAUDE_CODE, reason="set SPARK_EDGE_CLAUDE_CODE to the claude executable")
# Variables that Windows programs need; the rest of this environment stays out of the Claude Code process.
SYSTEM_VARIABLES = ("PATH", "PATHEXT", "SYSTEMROOT", "WINDIR", "COMSPEC", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
                    "APPDATA", "LOCALAPPDATA", "HOME")


def reply(model, stream):
    message = {"id": "msg_mock", "type": "message", "role": "assistant", "model": model, "content": [], "stop_reason": None,
               "stop_sequence": None, "usage": {"input_tokens": 10, "output_tokens": 1}}
    if not stream:
        return "application/json", json.dumps({**message, "content": [{"type": "text", "text": "OK"}], "stop_reason": "end_turn"})
    events = [("message_start", {"type": "message_start", "message": message}),
              ("content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
              ("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": "OK"}}),
              ("content_block_stop", {"type": "content_block_stop", "index": 0}),
              ("message_delta", {"type": "message_delta", "delta": {"stop_reason": "end_turn", "stop_sequence": None}, "usage": {"output_tokens": 1}}),
              ("message_stop", {"type": "message_stop"})]
    return "text/event-stream", "".join(f"event: {name}\ndata: {json.dumps(data)}\n\n" for name, data in events)


class MockAnthropic(ThreadingHTTPServer):
    def __init__(self):
        self.requests = []
        self.lock = threading.Lock()
        super().__init__(("127.0.0.1", 0), MockHandler)


class MockHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        pass

    def send(self, content_type, text, status=200):
        data = text.encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.send("application/json", json.dumps({"type": "error", "error": {"type": "not_found_error", "message": "not found"}}), 404)

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        server = cast(MockAnthropic, self.server)
        with server.lock:
            server.requests.append({"path": self.path, "headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
        if "count_tokens" in self.path:
            self.send("application/json", json.dumps({"input_tokens": 100}))
            return
        self.send(*reply(body.get("model", ""), bool(body.get("stream"))))


@pytest.fixture
def mock_anthropic():
    server = MockAnthropic()
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield server
    finally:
        server.shutdown()
        server.server_close()


def system_text(body):
    system = body.get("system", "")
    return system if isinstance(system, str) else "".join(block.get("text", "") for block in system)


def test_claude_code_uses_connector_settings(manager, models, mock_anthropic):
    preview = manager.api("POST", "/api/connections/preview", {"connector": "claude-code", "model_id": models.agent, "experimental": True})
    environment = {name: os.environ[name] for name in SYSTEM_VARIABLES if name in os.environ}
    environment.update(preview["environment"])
    # The fixture context (256 tokens) is too small for Claude Code; use the values of a 64K model.
    environment.update(CLAUDE_CODE_MAX_CONTEXT_TOKENS="65536", CLAUDE_CODE_MAX_OUTPUT_TOKENS="16384",
                       ANTHROPIC_BASE_URL=f"http://127.0.0.1:{mock_anthropic.server_address[1]}", ANTHROPIC_AUTH_TOKEN="sparkmoe-local")
    outputs = []
    with tempfile.TemporaryDirectory(prefix="spark-edge-claude-code-", ignore_cleanup_errors=True) as folder:
        environment["CLAUDE_CONFIG_DIR"] = str(Path(folder) / "config")
        project = Path(folder) / "project"
        project.mkdir()
        for prompt in ("Say OK.", "Answer with one word."):
            run = subprocess.run([CLAUDE_CODE, "-p", prompt, "--model", models.agent], cwd=project, env=environment,
                                 stdin=subprocess.DEVNULL, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=180)
            assert run.returncode == 0, run.stderr
            outputs.append(run.stdout + run.stderr)
    assert not any("assumes a context window" in output for output in outputs)
    requests = [item for item in mock_anthropic.requests if item["path"].startswith("/v1/messages") and "count_tokens" not in item["path"]]
    assert requests, "Claude Code sent no request"
    for item in requests:
        assert item["headers"].get("authorization") == "Bearer sparkmoe-local" and "x-api-key" not in item["headers"]
        assert item["body"]["model"] == models.agent
        assert not system_text(item["body"]).startswith("x-anthropic-billing-header")
    # Both conversations start with the same system prompt and tools, so the prompt cache can reuse them.
    turns = [(system_text(item["body"]), json.dumps(item["body"]["tools"], sort_keys=True)) for item in requests if item["body"].get("tools")]
    assert len(turns) >= 2 and len(set(turns)) == 1, "the system prompt or the tools differ between conversations"
