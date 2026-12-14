# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""A small MCP server over standard input and output, for the contract tests of the tools."""
import json
import os
import sys

TOOLS = [
    {"name": "read_note", "title": "Read a note", "description": "Reads one note.", "annotations": {"readOnlyHint": True},
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]}},
    {"name": "delete_note", "description": "Deletes one note.", "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}}},
    {"name": "secret", "inputSchema": {"type": "object"}},
]


def result(method, params):
    if method == "initialize":
        return {"protocolVersion": params["protocolVersion"], "capabilities": {"tools": {}, "resources": {}, "prompts": {}},
                "serverInfo": {"name": "notes", "version": "1.0"}}
    if method == "tools/list":
        return {"tools": TOOLS}
    if method == "resources/list":
        return {"resources": [{"uri": "note:///1", "name": "פתק ראשון", "mimeType": "text/plain"}]}
    if method == "resources/templates/list":
        return {"resourceTemplates": [{"uriTemplate": "note:///{id}", "name": "note"}]}
    if method == "resources/read":
        return {"contents": [{"uri": params["uri"], "mimeType": "text/plain", "text": "תוכן"}]}
    if method == "prompts/list":
        return {"prompts": [{"name": "summary", "arguments": [{"name": "id", "required": True}]}]}
    if method == "prompts/get":
        return {"messages": [{"role": "user", "content": {"type": "text", "text": "Sum up note " + params["arguments"]["id"]}}]}
    if method == "tools/call":
        text = os.environ.get("NOTES_KEY", "") if params["name"] == "secret" else json.dumps(params["arguments"], ensure_ascii=False)
        return {"content": [{"type": "text", "text": text}]}
    raise KeyError(method)


sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")
for line in sys.stdin:
    message = json.loads(line)
    if "id" not in message:
        continue
    reply = {"jsonrpc": "2.0", "id": message["id"]}
    try:
        reply["result"] = result(message["method"], message.get("params") or {})
    except KeyError:
        reply["error"] = {"code": -32601, "message": "Method not found"}
    print(json.dumps(reply, ensure_ascii=False), flush=True)
