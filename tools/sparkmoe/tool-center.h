// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "conversations.h"
#include "mcp-hub.h"
#include <chrono>
#include <filesystem>
#include <functional>
#include <memory>
#include <string>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// The choices of the Tools screen, kept in the UI preferences under "tools". Missing or wrong values get the defaults.
struct tool_settings {
    bool computer = false;
    // it reads only the conversations on this computer
    bool conversations = false;
    bool time = false;
    std::filesystem::path folder;
    bool folder_enabled = false;
    // The implicit working folder, used when an enabled profile has no chosen path.
    bool folder_default = false;
    bool folder_read = false;
    bool folder_write = false;
    bool folder_shell = false;
    int mention_depth = 4;
    bool mcp = false;
    bool approve_changes = true;
    // 0: a tool call of an MCP server has no time limit, the stop button still ends it
    int timeout_seconds = 60;
    static nlohmann::ordered_json initialize(nlohmann::ordered_json saved, bool existing_profile);
    static tool_settings from(const nlohmann::ordered_json & saved);
};

// "ask", "always" or "block" after the general rule: an action that changes something asks even when its tool is always allowed.
std::string effective_permission(const std::string & chosen, const std::string & kind, bool approve_changes);

// The full path of a file or folder that a tool may touch. Throws tool_error when it is outside the working folder, also through
// "..", a link or a junction.
std::filesystem::path path_in_folder(const std::filesystem::path & folder, const std::string & path);

// Every tool the manager runs for the model in a conversation: the built-in ones, the ones for the working folder, and the tools of the
// MCP servers. Permissions are checked here, so a page that skips the question gets a refusal and not an action.
class tool_center {
public:
    using json = nlohmann::ordered_json;
    struct options {
        std::function<json()> settings;
        // The state of the computer and the engine, for the model.
        std::function<json()> computer;
        // The llama-server that comes with the manager. It runs the folder tools in a process of its own, so the models keep running.
        std::filesystem::path engine;
        std::function<void(const std::string &)> log;
        // The working folder when the user chose none. It is made the first time a tool needs it.
        std::filesystem::path default_folder;
    };
    tool_center(options settings, mcp_hub & servers, conversation_store & conversations);
    ~tool_center();
    tool_center(const tool_center &) = delete;
    tool_center & operator=(const tool_center &) = delete;

    tool_settings settings() const;
    // The tools that are on, with the definition the model gets.
    json list();
    // Runs a tool: {name, arguments, conversation, approved}. Answers {text, error, attachments, milliseconds}.
    json call(const json & request, const mcp_client::cancel_check & cancelled = {});
    // Files and folders of the working folder whose name or path has the text, for "@" in the composer.
    json files(const std::string & text);
    conversation_store::attachment read_file(const std::string & path);

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
