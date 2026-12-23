// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// A refused conversation request: the HTTP status to answer with, and a message for the user.
class conversation_error : public std::runtime_error {
public:
    conversation_error(int status, const std::string & message) : std::runtime_error(message), status(status) {}
    int status;
};

// The ids of conversations, attached files and prompts. They become file names, so only letters, digits, "-" and "_" are allowed.
bool valid_record_id(const std::string & id);
std::string new_record_id();

// Text to search for, and where it is. Upper and lower case ASCII letters are the same, and Hebrew points (niqqud) do not count,
// so a word written without them finds the same word with them.
std::string fold_search(const std::string & text);
struct text_match {
    size_t at = std::string::npos;
    size_t length = 0;
    explicit operator bool() const { return at != std::string::npos; }
};
// needle went through fold_search. The place and the length are in the text as it is.
text_match find_folded(const std::string & text, const std::string & needle, size_t from = 0);

// A text of a conversation that a search looks in: the text of a message, or the name of a file attached to it.
struct conversation_text {
    std::string message;
    std::string role;
    bool file = false;
    std::string text;
};

// The conversations of the new UI, kept by the manager so every window sees the same ones (decision H3 of the UI plan).
// One JSON file per conversation, written atomically, with a revision against overwrites from another window.
// Deleting moves a conversation to the recycle bin; files attached to messages are kept in their own folder.
class conversation_store {
public:
    explicit conversation_store(const std::filesystem::path & data);
    ~conversation_store();

    // Summaries, newest first. trash lists the recycle bin instead. query searches the names, the messages and the names of the
    // attached files: match tells where it was found first (name, message or file), matches counts the messages that have it,
    // and message and snippet show the first of them.
    nlohmann::ordered_json list(const std::string & query = "", bool trash = false) const;
    // Every conversation that is not in the recycle bin, with the texts to search in. visit must not call the store.
    void each_text(const std::function<void(const nlohmann::ordered_json & summary, const std::vector<conversation_text> & texts)> & visit) const;
    nlohmann::ordered_json get(const std::string & id) const;
    // A new conversation. An imported one may bring its own id and times.
    nlohmann::ordered_json create(const nlohmann::ordered_json & conversation);
    // Replaces the messages and settings. revision must be the one the window read, or the save is refused (409).
    nlohmann::ordered_json save(const std::string & id, const nlohmann::ordered_json & conversation, int64_t revision);
    // Renames, pins or moves to a project (an empty project takes it out), without touching the messages or the time of the last change.
    nlohmann::ordered_json update(const std::string & id, const nlohmann::ordered_json & changes, int64_t revision);
    // Takes every conversation out of a project that is deleted, also in the recycle bin. Returns how many were in it.
    size_t leave_project(const std::string & project);
    // To the recycle bin, or, for one already there with permanent, deleted with the files only it uses.
    void remove(const std::string & id, bool permanent);
    nlohmann::ordered_json restore(const std::string & id);
    // Deletes for good what is in the recycle bin longer than this number of days. 0 keeps everything. Returns how many went.
    size_t clean_trash(int64_t days);
    size_t empty_trash();

    nlohmann::ordered_json add_attachment(const std::string & name, const std::string & mime, const std::string & bytes);
    struct attachment {
        std::string name;
        std::string mime;
        std::string bytes;
    };
    attachment read_attachment(const std::string & id) const;

    // Writes the conversations that are not in the recycle bin, with their files, in the format of the export of the new UI,
    // so the import of the UI reads it back. Returns how many conversations the file has.
    // more: records of other kinds for the end of the file.
    size_t backup(const std::filesystem::path & file, const std::vector<nlohmann::ordered_json> & more = {}) const;
    // Copies the files as they are, with the recycle bin, to a new folder. A folder that exists is a finished copy and stays.
    // Returns false when there is nothing to copy.
    bool copy_to(const std::filesystem::path & folder) const;
    // Deletes every conversation, also in the recycle bin, and every attached file.
    void remove_all();

    // Grows by one on every change, so a window can tell that its list is out of date.
    int64_t revision() const;

    // The space that the conversations (with the recycle bin) and their attached files take on the drive.
    uint64_t bytes() const;

    // Limits, so one request cannot fill the drive or the memory.
    static constexpr size_t max_conversation_bytes = 64ull * 1024 * 1024;
    static constexpr size_t max_attachment_bytes = 64ull * 1024 * 1024;

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
