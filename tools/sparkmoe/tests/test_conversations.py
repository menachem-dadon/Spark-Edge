# SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
# Required Notice: Copyright (c) 2026 SparkMoE contributors.

"""Conversations of the new UI kept by the manager (/api/conversations, /api/attachments), and resuming an answer
that is still being written through the manager (/v1/streams/lookup, /v1/stream). The prompt library (/api/prompts) and
the projects (/api/projects) too."""
import ctypes
import json
import os
import sys
import threading
import urllib.parse
import uuid
from pathlib import Path

import pytest
import requests

sys.path.insert(0, str(Path(__file__).parent))
from harness import Manager, wait_until  # noqa: E402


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


def test_search_counts_messages_and_reads_points_and_file_names(manager):
    body = chat("ברכות", "מה זה שָׁלוֹם?")
    body["messages"][0]["extra"] = [{"type": "text", "name": "מילון-ברכות.txt", "text": "x"}]
    body["messages"][1]["content"] = "שלום הוא ברכה. שלום!"
    body["forked_from"] = "some-other-conversation"
    cid = manager.api("POST", "/api/conversations", body)["id"]

    def find(text, trash=""):
        found = manager.api("GET", f"/api/conversations?q={urllib.parse.quote(text)}{trash}")["conversations"]
        return next((item for item in found if item["id"] == cid), None)

    try:
        hit = find("שלום")
        assert hit["match"] == "message" and hit["matches"] == 2 and hit["message"] == "m1" and "שָׁלוֹם" in hit["snippet"]
        assert hit["forked_from"] == "some-other-conversation"
        assert find("שָׁלוֹם")["matches"] == 2
        hit = find("מילון")
        assert hit["match"] == "file" and hit["matches"] == 1 and hit["snippet"] == "מילון-ברכות.txt"
        hit = find("ברכות")
        assert hit["match"] == "name" and hit["matches"] == 1
        manager.api("DELETE", f"/api/conversations/{cid}")
        assert find("שלום") is None and find("שלום", "&trash=1")["matches"] == 2
    finally:
        manager.call("DELETE", f"/api/conversations/{cid}?permanent=1")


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


def test_the_recycle_bin_can_be_emptied(manager):
    page = manager.call("POST", "/api/attachments", data=b"page", headers={"Content-Type": "image/png", "X-File-Name": "page.png"}).json()["id"]
    body = chat("עם מסמך", "?")
    body["messages"][0]["extra"] = [{"type": "pdf", "name": "a.pdf", "pages": [page]}]
    kept = manager.api("POST", "/api/conversations", body)["id"]
    gone = [manager.api("POST", "/api/conversations", body)["id"] for _ in range(2)]
    for item in gone:
        manager.api("DELETE", f"/api/conversations/{item}")
    assert manager.api("POST", "/api/conversations/empty-trash", {})["deleted"] >= 2
    assert manager.api("GET", "/api/conversations?trash=1")["conversations"] == []
    # The page of the document stays for the conversation that is still in the list, and goes with it.
    assert status(manager, "GET", f"/api/attachments/{page}") == 200
    manager.api("DELETE", f"/api/conversations/{kept}?permanent=1")
    assert status(manager, "GET", f"/api/attachments/{page}") == 404
    assert manager.call("POST", "/api/conversations/empty-trash", {}, headers={"Origin": "http://evil.example"}).status_code == 403


def test_the_prompt_library(manager):
    def prompt(name, shortcut, **more):
        return {"name": name, "shortcut": shortcut, "kind": "writing", "text": "הסבר את {{נושא}}", **more}

    assert manager.api("GET", "/api/prompts") == {"prompts": [], "revision": 1, "examples": True}
    listed = manager.api("POST", "/api/prompts/examples", [prompt("סיכום", "סיכום"), prompt("קוד", "קוד", kind="code")])
    assert [item["name"] for item in listed["prompts"]] == ["סיכום", "קוד"] and listed["examples"] is False
    assert len(manager.api("POST", "/api/prompts/examples", [prompt("Summary", "sum")])["prompts"]) == 2
    mine = manager.api("POST", "/api/prompts", prompt("מייל", "מייל"))
    assert mine["revision"] == 1 and mine["example"] is False
    assert manager.api("GET", "/api/prompts")["prompts"][0]["id"] == mine["id"]
    # A shortcut opens one prompt, so another one cannot take it.
    refused = manager.call("POST", "/api/prompts", prompt("אחר", "קוד"))
    assert refused.status_code == 422 and "קוד" in refused.json()["error"]
    route = f"/api/prompts/{mine['id']}"
    assert manager.api("PUT", route, {**prompt("מייל קצר", "מייל"), "revision": 1})["revision"] == 2
    assert status(manager, "PUT", route, {**prompt("מייל ארוך", "מייל"), "revision": 1}) == 409
    assert status(manager, "PUT", route, prompt("מייל ארוך", "מייל")) == 400
    assert status(manager, "POST", "/api/prompts", prompt("", "x")) == 400
    assert manager.call("POST", "/api/prompts", data=b"{not json").status_code == 400
    assert manager.call("GET", "/api/prompts", headers={"Origin": "http://evil.example"}).status_code == 403
    before = manager.api("GET", "/api/prompts")["prompts"]
    manager.api("DELETE", route)
    assert status(manager, "DELETE", route) == 404
    manager.api("POST", "/api/prompts", before[0])
    assert [item["id"] for item in manager.api("GET", "/api/prompts")["prompts"]] == [item["id"] for item in before]


def test_projects(manager):
    assert manager.api("GET", "/api/projects") == {"projects": [], "revision": 1}
    project = manager.api("POST", "/api/projects", {"name": "גינה", "instructions": "לענות בקצרה.", "model": ""})
    route = f"/api/projects/{project['id']}"
    listed = manager.api("POST", f"{route}/files", {"name": "מדריך.txt", "size": 900, "text": "שרך אוהב צל"})
    assert [(item["name"], item["chars"], "text" in item) for item in listed["files"]] == [("מדריך.txt", 11, False)]
    assert manager.api("GET", route)["files"][0]["text"] == "שרך אוהב צל"
    # Two windows: the one that is behind gets 409 and changes nothing.
    assert manager.api("PATCH", route, {"instructions": "בקצרה", "revision": 2})["revision"] == 3
    assert status(manager, "PATCH", route, {"instructions": "באריכות", "revision": 2}) == 409
    assert status(manager, "PATCH", route, {"instructions": "באריכות"}) == 400
    assert status(manager, "POST", "/api/projects", {"name": " "}) == 400
    assert status(manager, "GET", "/api/projects/nothing") == 404
    assert manager.call("POST", "/api/projects", data=b"{not json").status_code == 400
    assert manager.call("GET", "/api/projects", headers={"Origin": "http://evil.example"}).status_code == 403

    inside = manager.api("POST", "/api/conversations", {**chat("שרך", "כמה מים?"), "project": project["id"]})
    outside = manager.api("POST", "/api/conversations", {**chat("אחר", "מה?"), "project": "nothing"})
    assert inside["project"] == project["id"] and "project" not in outside
    chat_route = f"/api/conversations/{outside['id']}"
    assert status(manager, "PATCH", chat_route, {"project": "nothing", "revision": 1}) == 404
    assert manager.api("PATCH", chat_route, {"project": project["id"], "revision": 1})["project"] == project["id"]
    assert "project" not in manager.api("PATCH", chat_route, {"project": "", "revision": 2})

    assert manager.api("DELETE", f"{route}/files/{listed['files'][0]['id']}")["files"] == []
    assert manager.api("DELETE", route) == {"ok": True, "conversations": 1}
    assert status(manager, "DELETE", route) == 404
    kept = manager.api("GET", f"/api/conversations/{inside['id']}")
    assert "project" not in kept and len(kept["messages"]) == 2
    for item in (inside, outside):
        manager.api("DELETE", f"/api/conversations/{item['id']}?permanent=1")


def lock_file(path):
    """Holds a file open so that no other program can read it. Returns the handle."""
    create = ctypes.windll.kernel32.CreateFileW
    create.restype = ctypes.c_void_p
    handle = create(str(path), 0x80000000, 0, None, 3, 0, None)
    assert handle not in (None, ctypes.c_void_p(-1).value)
    return handle


@pytest.mark.skipif(os.name != "nt", reason="a file that cannot be read is made with a Windows lock")
def test_the_first_start_keeps_a_copy_before_the_bin_is_cleaned(bin_dir_option, tmp_path):
    state = tmp_path / "manager-state"
    trash = state / "conversations" / "trash"
    files = state / "attachments"
    models = tmp_path / "models"
    for folder in (trash, files, models):
        folder.mkdir(parents=True)
    # Conversations of the version before: a kept one, and one that is in the recycle bin for years.
    kept = {"id": "kept", "created_at": 1, "updated_at": 1, "revision": 1, **chat("kept", "hello", "picture")}
    old = {"id": "old", "created_at": 1, "updated_at": 1, "revision": 1, "deleted_at": 1000, **chat("old", "hello")}
    (state / "conversations" / "kept.json").write_text(json.dumps(kept), encoding="utf-8")
    (trash / "old.json").write_text(json.dumps(old), encoding="utf-8")
    (files / "picture").write_bytes(b"\x89PNG")
    (files / "picture.json").write_text(json.dumps({"id": "picture", "name": "a.png", "mime": "image/png", "size": 4}), encoding="utf-8")
    copy = state / "before-ui-11"

    def bin_ids(instance):
        return [item["id"] for item in instance.api("GET", "/api/conversations?trash=1")["conversations"]]

    handle = lock_file(files / "picture")
    instance = Manager(bin_dir_option, state, tmp_path / "manager.log")
    try:
        instance.start(models)
        # The picture could not be copied, so nothing in the bin is deleted by itself, and the window can tell why.
        copied = instance.api("GET", "/api/application")["copy_status"]
        assert copied["done"] is False and copied["error"] and not copy.exists()
        assert bin_ids(instance) == ["old"]
        ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(handle))
        handle = None
        # Any change of the settings wakes the daily jobs, which try again.
        instance.api("POST", "/api/application", {"trash_days": 90})
        wait_until(lambda: instance.api("GET", "/api/application")["copy_status"]["done"], 15, "the copy")
        copied = instance.api("GET", "/api/application")["copy_status"]
        assert Path(copied["folder"]) == copy and copied["error"] == ""
        assert json.loads((copy / "conversations" / "kept.json").read_text(encoding="utf-8")) == kept
        assert json.loads((copy / "conversations" / "trash" / "old.json").read_text(encoding="utf-8")) == old
        assert (copy / "attachments" / "picture").read_bytes() == b"\x89PNG" and (copy / "attachments" / "picture.json").exists()
        assert instance.api("POST", "/api/reveal", {"path": str(copy)})["ok"] is True
        instance.stop()
        # The next start cleans the bin by the days in the settings, and leaves the copy as it was.
        instance.start(models)
        assert bin_ids(instance) == [] and not (trash / "old.json").exists()
        assert (copy / "conversations" / "trash" / "old.json").exists()
        # "Always": nothing goes by itself.
        instance.api("POST", "/api/application", {"trash_days": 0})
        instance.stop()
        (trash / "old.json").write_text(json.dumps(old), encoding="utf-8")
        instance.start(models)
        assert bin_ids(instance) == ["old"]
        # Settings of a newer version are not read: the program starts, and the bin stays as it is.
        instance.api("POST", "/api/application", {"trash_days": 7})
        instance.stop()
        (trash / "old.json").write_text(json.dumps(old), encoding="utf-8")
        config = json.loads((state / "config.json").read_text(encoding="utf-8"))
        config.pop("maintenance", None)
        (state / "config.json").write_text(json.dumps({**config, "version": 999}), encoding="utf-8")
        with pytest.raises(RuntimeError, match="newer Spark Edge"):
            instance.start(models)
        assert bin_ids(instance) == ["old"]
    finally:
        if handle:
            ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(handle))
        instance.stop()


def test_every_window_hears_about_changes(manager):
    events = Events(manager)
    try:
        wait_until(lambda: events.get("conversations") is not None and events.get("prompts") is not None, 10, "conversations and prompts topics")
        before = events.get("conversations")["revision"]
        manager.api("POST", "/api/conversations", chat("live", "hello"))
        wait_until(lambda: events.get("conversations")["revision"] > before, 10, "a newer conversations revision")
        before = events.get("prompts")["revision"]
        manager.api("POST", "/api/prompts", {"name": "live", "shortcut": "live", "kind": "code", "text": "hello"})
        wait_until(lambda: events.get("prompts")["revision"] > before, 10, "a newer prompts revision")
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
