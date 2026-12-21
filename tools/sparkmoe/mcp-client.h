// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <chrono>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

namespace sparkmoe {
bool valid_mcp_http_url(const std::string & url);
// Why an MCP server did not answer. The UI has a text for each reason; what() holds the details.
class mcp_error : public std::runtime_error {
public:
    // reason is one of: missing (the program is not installed), start (it did not start), ended (it stopped), refused (nothing
    // listens at the address), name (unknown host), certificate, network, auth (the server wants other credentials), http (another
    // HTTP status), timeout, cancelled, session (the server forgot this connection), protocol (not an MCP answer),
    // remote (the server answered with an error).
    mcp_error(std::string reason, const std::string & detail) : std::runtime_error(detail), reason(std::move(reason)) {}
    std::string reason;
};

struct mcp_address {
    // A program on this computer (stdio), or, when url is not empty, a server at an address (streamable HTTP, or the older SSE).
    std::vector<std::string> command;
    std::map<std::string, std::string> environment;
    std::filesystem::path directory;
    std::string url;
    std::map<std::string, std::string> headers;
};

// One connection to an MCP server (Model Context Protocol, JSON-RPC 2.0). Safe to use from several threads.
class mcp_client {
public:
    using json = nlohmann::ordered_json;
    using cancel_check = std::function<bool()>;
    struct handlers {
        // A line for the connection log: level is info, out, error or stderr.
        std::function<void(const std::string & level, const std::string & text)> log;
        // A message the server sent on its own, such as notifications/tools/list_changed.
        std::function<void(const std::string & method)> notification;
        // The connection ended by itself. Do not destroy the client here.
        std::function<void()> ended;
    };

    mcp_client(mcp_address address, handlers events);
    ~mcp_client();
    mcp_client(const mcp_client &) = delete;
    mcp_client & operator=(const mcp_client &) = delete;

    // Starts the program or reaches the address, and agrees on the protocol. Returns the answer to "initialize".
    json connect(std::chrono::milliseconds timeout, const cancel_check & cancelled = {});
    // Sends a request and waits for its result. Throws mcp_error.
    json call(const std::string & method, const json & parameters, std::chrono::milliseconds timeout, const cancel_check & cancelled = {});
    // Reads a whole list that comes in pages, such as tools/list with the items in "tools".
    json list(const std::string & method, const std::string & items, std::chrono::milliseconds timeout);
    // Makes every waiting call fail, now and later. Safe from any thread.
    void close();
    bool alive() const;

private:
    struct impl;
    std::unique_ptr<impl> state;
};

// Cuts a text/event-stream into events. Each event is its name ("message" when it has none) and its data.
class sse_parser {
public:
    explicit sse_parser(std::function<void(const std::string & name, const std::string & data)> handler) : handler(std::move(handler)) {}
    void feed(const char * data, size_t size);

private:
    void line();
    std::function<void(const std::string &, const std::string &)> handler;
    std::string current, name, data;
    bool has_data = false;
    bool after_return = false;
};
}
