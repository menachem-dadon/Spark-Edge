# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Conversations of the new UI kept by the manager (/api/conversations, /api/attachments), and resuming an answer
that is still being written through the manager (/v1/streams/lookup, /v1/stream)."""
import json
import sys
import threading
import urllib.parse
import uuid
from pathlib import Path

import requests

sys.path.insert(0, str(Path(__file__).parent))
from harness import wait_until  # noqa: E402


def chat(name, question, attachment=None):
    user = {"id": "m1", "role": "user", "content": question, "parent": None, "children": ["m2"]}
    if attachment:
        user["extra"] = [{"type": "image", "name": "a.png", "attachment": attachment}]
    answer = {"id": "m2", "role": "assistant", "content": "תשובה", "parent": "m1", "children": []}
    return {"name": name, "messages": [user, answer], "current": "m2"}


def answer_text(stream):
    """The answer text in a chat completion stream."""
    text = ""
    for line in stream.decode("utf-8").splitlines():
        if line.startswith("data:") and line[5:].strip() not in ("", "[DONE]"):
            chunk = json.loads(line[5:])
            for choice in chunk.get("choices", []):
                text += (choice.get("delta") or {}).get("content") or ""
    return text


def status(manager, method, route, body=None, **kwargs):
    return manager.call(method, route, body, **kwargs).status_code


class Events:
    """Reads /api/events on a thread and keeps the latest value of each topic."""

    def __init__(self, manager):
        self.response = manager.call("GET", "/api/events", headers={"Accept": "text/event-stream"}, stream=True, timeout=30)
        self.latest = {}
        self.lock = threading.Lock()
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        name, data = None, []
        try:
            for raw in self.response.iter_lines(decode_unicode=False):
                line = raw.decode("utf-8")
                if line == "" and name is not None:
                    with self.lock:
                        self.latest[name] = json.loads("\n".join(data))
                    name, data = None, []
                elif line.startswith("event:"):
                    name = line[6:].strip()
                elif line.startswith("data:"):
                    data.append(line[5:].strip())
        except (requests.RequestException, AttributeError, ValueError):
            pass

    def get(self, topic):
        with self.lock:
            return self.latest.get(topic)

    def close(self):
        self.response.close()


def test_conversations_save_with_revisions_and_search(manager):
    created = manager.api("POST", "/api/conversations", chat("תכנון זיכרון", "How much memory for 32K?"))
    cid = created["id"]
    assert len(cid) == 32 and created["revision"] == 1 and created["created_at"] > 0
    stored = manager.api("GET", f"/api/conversations/{cid}")
    assert stored["messages"][1]["content"] == "תשובה" and stored["current"] == "m2"

    changed = chat("תכנון זיכרון", "How much memory for 64K?")
    saved = manager.api("PUT", f"/api/conversations/{cid}", {**changed, "revision": 1})
    assert saved["revision"] == 2
    # A window that read revision 1 cannot overwrite the newer save.
    assert status(manager, "PUT", f"/api/conversations/{cid}", {**changed, "revision": 1}) == 409
    assert status(manager, "PUT", f"/api/conversations/{cid}", changed) == 400

    renamed = manager.api("PATCH", f"/api/conversations/{cid}", {"name": "זיכרון", "pinned": True, "revision": 2})
    assert renamed["name"] == "זיכרון" and renamed["pinned"] is True and renamed["messages"] == 2

    found = manager.api("GET", "/api/conversations?q=64k")["conversations"]
    assert [item["id"] for item in found] == [cid]
    assert found[0]["match"] == "message" and "64K" in found[0]["snippet"]
    by_name = manager.api("GET", "/api/conversations?q=" + urllib.parse.quote("זיכרון"))["conversations"]
    assert by_name[0]["id"] == cid and by_name[0]["match"] == "name"
    listed = manager.api("GET", "/api/conversations")
    assert listed["revision"] > 0 and any(item["id"] == cid for item in listed["conversations"])


def test_conversations_refuse_bad_input(manager):
    bad_messages = [
        [{"id": "../x", "role": "user", "content": ""}],
        [{"id": "a", "role": "robot", "content": ""}],
        [{"id": "a", "role": "user"}],
        [{"id": "a", "role": "user", "content": "", "parent": "missing"}],
        [{"id": "a", "role": "user", "content": ""}, {"id": "a", "role": "user", "content": ""}],
    ]
    for messages in bad_messages:
        assert status(manager, "POST", "/api/conversations", {"messages": messages}) == 400, messages
    assert status(manager, "POST", "/api/conversations", {"current": "missing"}) == 400
    assert manager.call("POST", "/api/conversations", data=b"{not json").status_code == 400
    assert status(manager, "GET", "/api/conversations/" + uuid.uuid4().hex) == 404
    assert status(manager, "GET", "/api/conversations/..%5Cconfig") in (400, 404)
    assert manager.call("GET", "/api/conversations", headers={"Origin": "http://evil.example"}).status_code == 403


def test_imported_conversations_keep_their_ids_and_times(manager):
    old_id = str(uuid.uuid4())
    imported = manager.api("POST", "/api/conversations", {"id": old_id, "name": "Python", "created_at": 1000, "updated_at": 2000, "messages": []})
    assert imported["id"] == old_id and imported["created_at"] == 1000 and imported["updated_at"] == 2000
    # Importing twice is refused, so a second window does not duplicate the conversation.
    assert status(manager, "POST", "/api/conversations", {"id": old_id}) == 409


def test_showing_another_version_is_not_activity(manager):
    """The version of an answer that is shown is saved, but only a change of the messages moves the conversation in the list."""
    old_id = str(uuid.uuid4())
    body = chat("Python", "Which list is faster?")
    body["messages"][0]["children"].append("m3")
    body["messages"].append({"id": "m3", "role": "assistant", "content": "Another answer", "parent": "m1", "children": []})
    manager.api("POST", "/api/conversations", {**body, "id": old_id, "created_at": 1000, "updated_at": 2000})
    newer = manager.api("POST", "/api/conversations", chat("newer", "Hello"))["id"]

    def order():
        ids = [item["id"] for item in manager.api("GET", "/api/conversations")["conversations"]]
        return ids.index(newer) < ids.index(old_id)

    body["current"] = "m3"
    shown = manager.api("PUT", f"/api/conversations/{old_id}", {**body, "revision": 1})
    assert shown["updated_at"] == 2000 and shown["revision"] == 2
    assert manager.api("GET", f"/api/conversations/{old_id}")["current"] == "m3"
    assert order()
    body["messages"].append({"id": "m4", "role": "user", "content": "And now?", "parent": "m3", "children": []})
    asked = manager.api("PUT", f"/api/conversations/{old_id}", {**body, "revision": 2})
    assert asked["updated_at"] > 2000 and not order()
    for item in (old_id, newer):
        manager.call("DELETE", f"/api/conversations/{item}?permanent=1")


def test_recycle_bin_and_attached_files(manager):
    name = "צילום מסך.png"
    upload = manager.call("POST", "/api/attachments", data=b"\x89PNG\r\n\x1a\n\x00\x01",
                          headers={"Content-Type": "image/png", "X-File-Name": urllib.parse.quote(name)})
    assert upload.status_code == 200, upload.text
    meta = upload.json()
    assert meta["name"] == name and meta["mime"] == "image/png" and meta["size"] == 10
    file = manager.call("GET", f"/api/attachments/{meta['id']}")
    assert file.status_code == 200 and file.content == b"\x89PNG\r\n\x1a\n\x00\x01"
    assert file.headers["Content-Type"] == "image/png" and file.headers["X-Content-Type-Options"] == "nosniff"
    assert manager.call("POST", "/api/attachments", data=b"", headers={"X-File-Name": "empty.txt"}).status_code == 400

    cid = manager.api("POST", "/api/conversations", chat("עם תמונה", "?", meta["id"]))["id"]
    manager.api("DELETE", f"/api/conversations/{cid}")
    assert status(manager, "GET", f"/api/conversations/{cid}") == 404
    assert cid not in {item["id"] for item in manager.api("GET", "/api/conversations")["conversations"]}
    bin_items = manager.api("GET", "/api/conversations?trash=1")["conversations"]
    assert any(item["id"] == cid and item["deleted_at"] > 0 for item in bin_items)
    # The file stays while the conversation is in the recycle bin.
    assert status(manager, "GET", f"/api/attachments/{meta['id']}") == 200

    restored = manager.api("POST", f"/api/conversations/{cid}/restore")
    assert restored["name"] == "עם תמונה"
    assert manager.api("GET", f"/api/conversations/{cid}")["messages"][0]["extra"][0]["attachment"] == meta["id"]

    manager.api("DELETE", f"/api/conversations/{cid}?permanent=1")
    assert cid not in {item["id"] for item in manager.api("GET", "/api/conversations?trash=1")["conversations"]}
    assert status(manager, "GET", f"/api/attachments/{meta['id']}") == 404
    assert status(manager, "POST", f"/api/conversations/{cid}/restore") == 404


def test_every_window_hears_about_changes(manager):
    events = Events(manager)
    try:
        wait_until(lambda: events.get("conversations") is not None, 10, "conversations topic")
        before = events.get("conversations")["revision"]
        manager.api("POST", "/api/conversations", chat("live", "hello"))
        wait_until(lambda: events.get("conversations")["revision"] > before, 10, "a newer conversations revision")
    finally:
        events.close()


def test_an_answer_can_be_resumed_through_the_manager(manager, models):
    conversation = "resume-" + uuid.uuid4().hex
    body = {"model": models.agent, "messages": [{"role": "user", "content": "ABC"}], "max_tokens": 8, "stream": True}
    with manager.call("POST", "/v1/chat/completions", body, headers={"X-Conversation-Id": conversation}, stream=True, timeout=120) as response:
        assert response.status_code == 200
        streamed = b"".join(response.iter_content(chunk_size=None))
    assert b"[DONE]" in streamed
    sessions = manager.api("POST", "/v1/streams/lookup", {"conversation_ids": [conversation]})
    assert len(sessions) == 1 and sessions[0]["conversation_id"] == conversation and sessions[0]["is_done"] is True
    assert sessions[0]["total_bytes"] > 0
    replay = manager.call("GET", "/v1/stream?conv_id=" + urllib.parse.quote(conversation) + "&from=0", timeout=60)
    assert replay.status_code == 200 and b"[DONE]" in replay.content
    assert answer_text(replay.content) == answer_text(streamed)
    # Ids the window does not know stay hidden, and a stop for a finished answer is harmless.
    assert manager.api("POST", "/v1/streams/lookup", {"conversation_ids": ["someone-else"]}) == []
    assert status(manager, "DELETE", "/v1/stream?conv_id=" + urllib.parse.quote(conversation)) == 204
