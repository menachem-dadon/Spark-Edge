// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "mcp-client.h"
#include <chrono>
#include <filesystem>
#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// A refused request about tools or MCP servers: the HTTP status to answer with, a reason the UI has a text for, and the details.
class tool_error : public std::runtime_error {
public:
    tool_error(int status, std::string reason, const std::string & detail) : std::runtime_error(detail), status(status), reason(std::move(reason)) {}
    int status;
    std::string reason;
};

// What a tool does, for the mark beside it and for "ask before every action that changes something":
// "read" changes nothing, "files" changes files, "act" acts outside this computer or in the name of the user, and "unknown" when the
// server does not say and the name does not tell. Everything except "read" counts as a change.
std::string mcp_tool_kind(const nlohmann::ordered_json & tool, bool remote);

// The MCP servers the user added. The manager connects to them, so every window shares one connection, and the page itself
// needs no access to other addresses. Each server has its own thread, which connects again when the connection is lost.
class mcp_hub {
public:
    using json = nlohmann::ordered_json;
    struct options {
        // The servers are kept in mcp.json here. Values of environment variables and headers are encrypted in it.
        std::filesystem::path data;
        // Where programs start.
        std::filesystem::path home;
        // Something in list() changed. Called on any thread, with no lock held.
        std::function<void()> changed;
        std::function<void(const std::string &)> log;
        std::function<bool()> enabled;
        // How long to wait for a server to answer a tool call; 0 means no limit (connecting keeps one).
        std::function<std::chrono::milliseconds()> timeout;
        std::chrono::milliseconds retry = std::chrono::seconds(30);
        // The first start of a program may download it.
        std::chrono::milliseconds program_start = std::chrono::seconds(120);
    };
    explicit mcp_hub(options settings);
    ~mcp_hub();
    mcp_hub(const mcp_hub &) = delete;
    mcp_hub & operator=(const mcp_hub &) = delete;

    // Connects the servers that are on. Until the first call nothing runs, so a manager that nobody looks at starts no program.
    void start();
    // Every server with its state, tools, resources, templates and prompts. Never with a secret value.
    json list() const;
    json connection_log(const std::string & id) const;

    json add(const json & input);
    json update(const std::string & id, const json & input);
    void remove(const std::string & id);
    // Brings back a server removed since the manager started.
    json restore(const std::string & id);
    // Adds the servers of an "mcpServers" file, turned off, so no program of the file runs before the user saw it.
    json import(const json & input);
    // The servers in the "mcpServers" format of import(). The values of variables and headers are there only when values is true,
    // for a settings export that the user asked to include secrets in. Otherwise their names come with empty values.
    json export_servers(bool values) const;
    // Connects once without saving. With the id of a saved server, values left as null are taken from it.
    json test(const json & input, const mcp_client::cancel_check & cancelled = {});
    json refresh(const std::string & id);

    // Requests of the user. They throw tool_error.
    json read_resource(const std::string & id, const std::string & uri, const mcp_client::cancel_check & cancelled = {});
    json get_prompt(const std::string & id, const std::string & name, const json & arguments, const mcp_client::cancel_check & cancelled = {});
    json complete(const std::string & id, const json & parameters);

    // The tools of the connected servers, for the model: {server, server_name, name, title, description, kind, permission, schema}.
    json tools() const;
    // The raw answer of tools/call. Permissions are the caller's job.
    json call(const std::string & id, const std::string & tool, const json & arguments, const mcp_client::cancel_check & cancelled = {});

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
