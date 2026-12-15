// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <cstdint>
#include <filesystem>
#include <memory>
#include <stdexcept>
#include <string>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// A refused conversation request: the HTTP status to answer with, and a message for the user.
class conversation_error : public std::runtime_error {
public:
    conversation_error(int status, const std::string & message) : std::runtime_error(message), status(status) {}
    int status;
};

// The conversations of the new UI, kept by the manager so every window sees the same ones (decision H3 of the UI plan).
// One JSON file per conversation, written atomically, with a revision against overwrites from another window.
// Deleting moves a conversation to the recycle bin; files attached to messages are kept in their own folder.
class conversation_store {
public:
    explicit conversation_store(const std::filesystem::path & data);
    ~conversation_store();

    // Summaries, newest first. query searches names and message text; trash lists the recycle bin instead.
    nlohmann::ordered_json list(const std::string & query = "", bool trash = false) const;
    nlohmann::ordered_json get(const std::string & id) const;
    // A new conversation. An imported one may bring its own id and times.
    nlohmann::ordered_json create(const nlohmann::ordered_json & conversation);
    // Replaces the messages and settings. revision must be the one the window read, or the save is refused (409).
    nlohmann::ordered_json save(const std::string & id, const nlohmann::ordered_json & conversation, int64_t revision);
    // Renames or pins, without touching the messages or the time of the last change.
    nlohmann::ordered_json update(const std::string & id, const nlohmann::ordered_json & changes, int64_t revision);
    // To the recycle bin, or, for one already there with permanent, deleted with the files only it uses.
    void remove(const std::string & id, bool permanent);
    nlohmann::ordered_json restore(const std::string & id);

    nlohmann::ordered_json add_attachment(const std::string & name, const std::string & mime, const std::string & bytes);
    struct attachment {
        std::string name;
        std::string mime;
        std::string bytes;
    };
    attachment read_attachment(const std::string & id) const;

    // Writes the conversations that are not in the recycle bin, with their files, in the format of the export of the new UI,
    // so the import of the UI reads it back. Returns how many conversations the file has.
    size_t backup(const std::filesystem::path & file) const;
    // Deletes every conversation, also in the recycle bin, and every attached file.
    void remove_all();

    // Grows by one on every change, so a window can tell that its list is out of date.
    int64_t revision() const;

    // The space that the conversations (with the recycle bin) and their attached files take on the drive.
    uint64_t bytes() const;

    // Limits, so one request cannot fill the drive or the memory.
    static constexpr size_t max_conversation_bytes = 64ull * 1024 * 1024;
    static constexpr size_t max_attachment_bytes = 64ull * 1024 * 1024;
    // Conversations in the recycle bin longer than this are deleted when the manager starts.
    static constexpr int64_t trash_days = 30;

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
