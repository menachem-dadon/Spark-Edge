// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "mcp-client.h"
#include "child-process.h"
#include <algorithm>
#include <atomic>
#include <cctype>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
#if defined(_WIN32)
#    ifndef NOMINMAX
#        define NOMINMAX
#    endif
#    include <windows.h>
#    include <winhttp.h>
#endif
#ifndef SPARKMOE_VERSION
#    define SPARKMOE_VERSION "test"
#endif

namespace sparkmoe {
using json = nlohmann::ordered_json;
using steady = std::chrono::steady_clock;
using milliseconds = std::chrono::milliseconds;

void sse_parser::feed(const char * bytes, size_t size) {
    for (size_t i = 0; i < size; ++i) {
        const char c = bytes[i];
        // A line ends with CR LF, LF or CR.
        if (c == '\n' && after_return) {
            after_return = false;
            continue;
        }
        after_return = c == '\r';
        if (c == '\n' || c == '\r') line();
        else current += c;
    }
}

void sse_parser::line() {
    if (current.empty()) {
        if (has_data) handler(name.empty() ? "message" : name, data);
        name.clear();
        data.clear();
        has_data = false;
        return;
    }
    const size_t colon = current.find(':');
    const std::string field = current.substr(0, colon);
    std::string value = colon == std::string::npos ? "" : current.substr(colon + 1);
    if (!value.empty() && value[0] == ' ') value.erase(0, 1);
    if (field == "event") name = value;
    if (field == "data") {
        if (has_data) data += '\n';
        data += value;
        has_data = true;
    }
    current.clear();
}

namespace {
constexpr const char * protocol_version = "2025-06-18";
// Enough for a large resource or picture, and small enough to keep the manager safe.
constexpr size_t max_reply = 64 * 1024 * 1024;

std::string lower(std::string text) {
    std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return text;
}

bool starts_with(const std::string & text, const std::string & beginning) { return text.rfind(beginning, 0) == 0; }

std::string shortened(const std::string & text, size_t size) {
    if (text.size() <= size) return text;
    // Does not cut a UTF-8 character in two.
    while (size && (static_cast<unsigned char>(text[size]) & 0xC0) == 0x80) --size;
    return text.substr(0, size) + "...";
}

std::string text_of(const json & value) { return value.dump(-1, ' ', false, json::error_handler_t::replace); }

#if defined(_WIN32)
bool crack_http_url(const std::wstring & address, URL_COMPONENTS & parts) {
    parts.dwStructSize = sizeof(parts);
    parts.dwHostNameLength = parts.dwUrlPathLength = parts.dwExtraInfoLength = parts.dwUserNameLength = parts.dwPasswordLength = DWORD(-1);
    return WinHttpCrackUrl(address.c_str(), static_cast<DWORD>(address.size()), 0, &parts) && parts.dwHostNameLength
        && (parts.nScheme == INTERNET_SCHEME_HTTP || parts.nScheme == INTERNET_SCHEME_HTTPS);
}
#endif

// "https://host:port" of an address.
std::string origin_of(const std::string & url) {
    const size_t scheme = url.find("://");
    return url.substr(0, url.find_first_of("/?#", scheme == std::string::npos ? 0 : scheme + 3));
}

// Where a path or an address from the server leads, or an empty string when it leaves the host.
std::string same_origin(const std::string & url, const std::string & target) {
    if (target.empty()) return {};
    const std::string origin = origin_of(url);
    if (starts_with(target, "//")) return {};
    if (target[0] == '/') return origin + target;
    if (target.find("://") != std::string::npos) return target == origin || starts_with(target, origin + "/") ? target : std::string();
    const std::string base = url.substr(0, url.find_first_of("?#"));
    return base.size() > origin.size() ? base.substr(0, base.rfind('/') + 1) + target : origin + "/" + target;
}

struct http_reply {
    int status = 0;
    std::string type;
    std::string session;
};

#if defined(_WIN32)
std::wstring wide(const std::string & value) {
    if (value.empty()) return {};
    const int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
    if (size <= 0) throw mcp_error("protocol", "The address or a header has characters that cannot be read.");
    std::wstring result(static_cast<size_t>(size), L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), size);
    return result;
}

std::string narrow(const std::wstring & value) {
    if (value.empty()) return {};
    const int size = WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), nullptr, 0, nullptr, nullptr);
    std::string result(static_cast<size_t>(size), '\0');
    WideCharToMultiByte(CP_UTF8, 0, value.data(), static_cast<int>(value.size()), result.data(), size, nullptr, nullptr);
    return result;
}

std::string response_header(HINTERNET request, DWORD which, const wchar_t * name = WINHTTP_HEADER_NAME_BY_INDEX) {
    DWORD size = 0;
    WinHttpQueryHeaders(request, which, name, nullptr, &size, nullptr);
    if (!size || size > 65536) return {};
    std::wstring value(size / sizeof(wchar_t), L'\0');
    if (!WinHttpQueryHeaders(request, which, name, value.data(), &size, nullptr)) return {};
    value.resize(size / sizeof(wchar_t));
    return narrow(value);
}

[[noreturn]] void network_failure(DWORD code) {
    const std::string number = " (Windows error " + std::to_string(code) + ").";
    switch (code) {
        case ERROR_WINHTTP_CANNOT_CONNECT: throw mcp_error("refused", "Nothing answers at this address" + number);
        case ERROR_WINHTTP_NAME_NOT_RESOLVED: throw mcp_error("name", "The host name was not found" + number);
        case ERROR_WINHTTP_TIMEOUT: throw mcp_error("timeout", "The server did not answer in time" + number);
        case ERROR_WINHTTP_SECURE_FAILURE: throw mcp_error("certificate", "The certificate of the server is not trusted" + number);
        case ERROR_WINHTTP_INVALID_SERVER_RESPONSE: throw mcp_error("protocol", "The address did not answer as a web server" + number);
        default: throw mcp_error("network", "The connection failed" + number);
    }
}

// The connections of one MCP server, so requests that follow each other reuse them.
struct http_pool {
    std::mutex mutex;
    HINTERNET session = nullptr;
    ~http_pool() { if (session) WinHttpCloseHandle(session); }
    HINTERNET open(bool local) {
        std::lock_guard<std::mutex> lock(mutex);
        if (session) return session;
        session = WinHttpOpen(L"Spark Edge", local ? WINHTTP_ACCESS_TYPE_NO_PROXY : WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
        if (!session) network_failure(GetLastError());
        // The caller limits the whole time, so a long answer or an open stream is fine here.
        WinHttpSetTimeouts(session, 15000, 15000, 30000, 0);
        DWORD never = 0xFFFFFFFF;
        WinHttpSetOption(session, WINHTTP_OPTION_RECEIVE_RESPONSE_TIMEOUT, &never, sizeof(never));
        return session;
    }
};

// One HTTP request. abort() may be called from another thread, and makes run() throw.
class http_exchange {
public:
    explicit http_exchange(std::shared_ptr<http_pool> pool) : pool(std::move(pool)) {}
    ~http_exchange() {
        abort();
        if (connection) WinHttpCloseHandle(connection);
    }
    void abort() {
        std::lock_guard<std::mutex> lock(mutex);
        aborted = true;
        if (request) WinHttpCloseHandle(request);
        request = nullptr;
    }
    // head may stop the reading by returning false, and so may body.
    void run(const std::string & method, std::string url, const std::string & headers, const std::string & content,
            const std::function<bool(const http_reply &)> & head, const std::function<bool(const char *, size_t)> & body) {
        for (int hop = 0; hop < 4; ++hop) {
            const std::wstring address = wide(url);
            URL_COMPONENTS parts{};
            if (!crack_http_url(address, parts)) throw mcp_error("protocol", "The address is not valid. It begins with http:// or https://.");
            if (parts.dwUserNameLength) throw mcp_error("protocol", "Write the credentials in the Authorization field, not in the address.");
            const std::wstring host(parts.lpszHostName, parts.dwHostNameLength);
            std::wstring path = std::wstring(parts.lpszUrlPath, parts.dwUrlPathLength) + std::wstring(parts.lpszExtraInfo, parts.dwExtraInfoLength);
            const size_t fragment = path.find(L'#');
            if (fragment != std::wstring::npos) path.resize(fragment);
            const std::string name = lower(narrow(host));
            const bool local = name == "localhost" || name == "[::1]" || name == "::1" || starts_with(name, "127.");
            if (!connection) connection = WinHttpConnect(pool->open(local), host.c_str(), parts.nPort, 0);
            if (!connection) network_failure(GetLastError());
            const std::wstring verb = wide(method);
            HINTERNET handle = WinHttpOpenRequest(connection, verb.c_str(), path.c_str(), nullptr, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, parts.nScheme == INTERNET_SCHEME_HTTPS ? WINHTTP_FLAG_SECURE : 0);
            if (!handle) network_failure(GetLastError());
            {
                std::lock_guard<std::mutex> lock(mutex);
                if (request) WinHttpCloseHandle(request);
                request = handle;
                if (aborted) {
                    WinHttpCloseHandle(request);
                    request = nullptr;
                    throw mcp_error("cancelled", "The request was stopped.");
                }
            }
            // The credentials go only to this address: no automatic redirects and no Windows sign-in.
            DWORD feature = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES;
            WinHttpSetOption(handle, WINHTTP_OPTION_DISABLE_FEATURE, &feature, sizeof(feature));
            DWORD sign_in = WINHTTP_AUTOLOGON_SECURITY_LEVEL_HIGH;
            WinHttpSetOption(handle, WINHTTP_OPTION_AUTOLOGON_POLICY, &sign_in, sizeof(sign_in));
            const std::wstring extra = wide(headers);
            if (!WinHttpSendRequest(handle, extra.c_str(), static_cast<DWORD>(extra.size()), content.empty() ? nullptr : const_cast<char *>(content.data()),
                    static_cast<DWORD>(content.size()), static_cast<DWORD>(content.size()), 0) || !WinHttpReceiveResponse(handle, nullptr)) fail();
            DWORD status = 0, size = sizeof(status);
            if (!WinHttpQueryHeaders(handle, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, nullptr, &status, &size, nullptr)) fail();
            if (status == 307 || status == 308) {
                // Many servers move /mcp to /mcp/. Anything that leaves the host is refused.
                const std::string location = response_header(handle, WINHTTP_QUERY_LOCATION);
                const std::string next = same_origin(url, location);
                if (next.empty()) throw mcp_error("http", "The server sends to another address: " + shortened(location, 200));
                url = next;
                continue;
            }
            http_reply reply;
            reply.status = static_cast<int>(status);
            reply.type = lower(response_header(handle, WINHTTP_QUERY_CONTENT_TYPE));
            reply.session = response_header(handle, WINHTTP_QUERY_CUSTOM, L"Mcp-Session-Id");
            if (!head(reply)) return;
            std::vector<char> buffer(65536);
            while (true) {
                // Asks first, so that an event of a stream arrives at once and not when the buffer is full.
                DWORD available = 0, received = 0;
                if (!WinHttpQueryDataAvailable(handle, &available)) fail();
                if (!available) return;
                if (!WinHttpReadData(handle, buffer.data(), std::min<DWORD>(available, static_cast<DWORD>(buffer.size())), &received)) fail();
                if (!received || !body(buffer.data(), received)) return;
            }
        }
        throw mcp_error("http", "The server sends from one address to another without end.");
    }

private:
    [[noreturn]] void fail() {
        const DWORD code = GetLastError();
        {
            std::lock_guard<std::mutex> lock(mutex);
            if (aborted) throw mcp_error("cancelled", "The request was stopped.");
        }
        network_failure(code);
    }
    std::shared_ptr<http_pool> pool;
    std::mutex mutex;
    HINTERNET connection = nullptr, request = nullptr;
    bool aborted = false;
};
#else
struct http_pool {};
class http_exchange {
public:
    explicit http_exchange(std::shared_ptr<http_pool>) {}
    void abort() {}
    void run(const std::string &, const std::string &, const std::string &, const std::string &,
            const std::function<bool(const http_reply &)> &, const std::function<bool(const char *, size_t)> &) {
        throw mcp_error("network", "An MCP server at an address needs the Windows desktop build.");
    }
};
#endif
}

bool valid_mcp_http_url(const std::string & url) {
    const auto scheme_end = url.find("://");
    if (scheme_end == std::string::npos) return false;
    const auto scheme = lower(url.substr(0, scheme_end));
    if (scheme != "http" && scheme != "https") return false;
    const size_t start = scheme_end + 3;
    const auto host = url.substr(start, url.find_first_of("/?#", start) - start);
    if (host.empty() || host.find('@') != std::string::npos || url.find('\\') != std::string::npos) return false;
#if defined(_WIN32)
    URL_COMPONENTS parts{};
    return crack_http_url(wide(url), parts) && !parts.dwUserNameLength && !parts.dwPasswordLength;
#else
    return true;
#endif
}

struct mcp_client::impl {
    mcp_address address;
    handlers events;
    enum class transport { program, http, old_sse };
    std::atomic<transport> kind{transport::program};

    mutable std::mutex mutex;
    std::condition_variable changed;
    struct slot {
        bool done = false;
        json message;
        std::string reason, detail;
    };
    std::map<int64_t, slot *> waiting;
    int64_t next_id = 1;
    bool closed = false;
    std::string closed_reason, closed_detail;

    // Messages that no caller waits for, and everything a program gets, go out on one thread. A program that does not read
    // its input, or a slow server, cannot block a caller this way.
    std::deque<std::string> outgoing;
    std::thread writer;
    std::unique_ptr<child_process> program;

    std::shared_ptr<http_pool> pool = std::make_shared<http_pool>();
    std::string session, version, post_url;
    std::vector<std::weak_ptr<http_exchange>> exchanges;
    std::shared_ptr<http_exchange> stream;
    std::thread listener;

    void log(const std::string & level, const std::string & text) const {
        if (events.log) events.log(level, shortened(text, 2000));
    }

    void end(const std::string & reason, const std::string & detail) {
        std::vector<std::shared_ptr<http_exchange>> open;
        bool first;
        {
            std::lock_guard<std::mutex> lock(mutex);
            first = !closed;
            if (first) {
                closed = true;
                closed_reason = reason;
                closed_detail = detail;
            }
            for (const auto & item : exchanges) if (auto exchange = item.lock()) open.push_back(std::move(exchange));
        }
        changed.notify_all();
        for (const auto & exchange : open) exchange->abort();
        if (first && reason != "closed" && events.ended) events.ended();
    }

    void fail(int64_t id, const std::string & reason, const std::string & detail) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            const auto found = waiting.find(id);
            // A closed connection has its own reason.
            if (closed || found == waiting.end() || found->second->done || !found->second->reason.empty()) return;
            found->second->reason = reason;
            found->second->detail = detail;
        }
        changed.notify_all();
    }

    bool answered(int64_t id) const {
        std::lock_guard<std::mutex> lock(mutex);
        const auto found = waiting.find(id);
        return found == waiting.end() || found->second->done;
    }

    void receive_text(const std::string & text) {
        const json message = json::parse(text, nullptr, false);
        if (message.is_discarded()) log("error", "Not a JSON message: " + shortened(text, 400));
        else if (message.is_array()) for (const auto & item : message) receive(item);
        else receive(message);
    }

    void receive(const json & message) {
        if (!message.is_object()) return;
        const bool has_id = message.contains("id") && !message["id"].is_null();
        if (message.contains("method") && message["method"].is_string()) {
            const std::string method = message["method"];
            if (!has_id) {
                if (method == "notifications/message") log("info", text_of(message.value("params", json::object())));
                if (events.notification) events.notification(method);
                return;
            }
            // Spark Edge offers servers only the life sign. Any other request is refused the way the protocol wants.
            json answer = {{"jsonrpc", "2.0"}, {"id", message["id"]}};
            if (method == "ping") answer["result"] = json::object();
            else answer["error"] = {{"code", -32601}, {"message", "Method not found"}};
            send_later(text_of(answer));
            return;
        }
        if (!has_id) return;
        int64_t id = -1;
        if (message["id"].is_number_integer()) id = message["id"].get<int64_t>();
        else if (message["id"].is_string()) {
            try { id = std::stoll(message["id"].get<std::string>()); } catch (const std::exception &) { return; }
        }
        {
            std::lock_guard<std::mutex> lock(mutex);
            const auto found = waiting.find(id);
            if (found == waiting.end() || found->second->done) return;
            found->second->done = true;
            found->second->message = message;
        }
        changed.notify_all();
    }

    void send_later(const std::string & text) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            if (closed || outgoing.size() > 10000) return;
            outgoing.push_back(text);
        }
        changed.notify_all();
    }

    void write_messages() {
        std::unique_lock<std::mutex> lock(mutex);
        while (true) {
            changed.wait(lock, [this]() { return closed || !outgoing.empty(); });
            if (closed) return;
            const std::string text = std::move(outgoing.front());
            outgoing.pop_front();
            lock.unlock();
            if (program) {
                // A program that closed its input also closes its output, and that ends the connection.
                program->write(text + "\n");
            } else {
                try { post(text, -1, milliseconds(10000)); }
                catch (const std::exception & error) { log("error", error.what()); }
            }
            lock.lock();
        }
    }

    std::string http_headers(bool with_content) const {
        std::string text = with_content ? "Content-Type: application/json\r\nAccept: application/json, text/event-stream\r\n" : "Accept: text/event-stream\r\n";
        std::lock_guard<std::mutex> lock(mutex);
        if (!session.empty()) text += "Mcp-Session-Id: " + session + "\r\n";
        if (!version.empty()) text += "MCP-Protocol-Version: " + version + "\r\n";
        for (const auto & [name, value] : address.headers) text += name + ": " + value + "\r\n";
        return text;
    }

    std::shared_ptr<http_exchange> open_exchange() {
        auto exchange = std::make_shared<http_exchange>(pool);
        std::lock_guard<std::mutex> lock(mutex);
        if (closed) throw mcp_error(closed_reason, closed_detail);
        exchanges.erase(std::remove_if(exchanges.begin(), exchanges.end(), [](const auto & item) { return item.expired(); }), exchanges.end());
        exchanges.push_back(exchange);
        return exchange;
    }

    // Posts one message, with nobody else to watch the time.
    void post(const std::string & text, int64_t id, milliseconds limit) {
        const auto exchange = open_exchange();
        std::mutex watch_mutex;
        std::condition_variable watch_changed;
        bool finished = false;
        std::thread watch([&]() {
            std::unique_lock<std::mutex> lock(watch_mutex);
            if (!watch_changed.wait_for(lock, limit, [&]() { return finished; })) exchange->abort();
        });
        struct stop_watch {
            std::function<void()> action;
            ~stop_watch() { action(); }
        } stop{[&]() {
            {
                std::lock_guard<std::mutex> lock(watch_mutex);
                finished = true;
            }
            watch_changed.notify_all();
            watch.join();
        }};
        post(text, id, *exchange);
    }

    // Posts one message and reads the answers that come back on the same connection. id is the request it belongs to, or -1.
    void post(const std::string & text, int64_t id, http_exchange & exchange) {
        http_reply reply;
        std::string content, target;
        size_t total = 0;
        bool had_session;
        const bool old_kind = kind == transport::old_sse;
        {
            std::lock_guard<std::mutex> lock(mutex);
            had_session = !session.empty();
            target = old_kind ? post_url : address.url;
        }
        sse_parser parser([&](const std::string & name, const std::string & data) { if (name == "message") receive_text(data); });
        exchange.run("POST", target, http_headers(true), text, [&](const http_reply & head) {
            reply = head;
            if (head.status < 400 && !head.session.empty()) {
                std::lock_guard<std::mutex> lock(mutex);
                session = head.session;
            }
            return true;
        }, [&](const char * bytes, size_t size) {
            total += size;
            if (total > max_reply) throw mcp_error("protocol", "The answer of the server is too large.");
            if (reply.status < 400 && starts_with(reply.type, "text/event-stream")) {
                parser.feed(bytes, size);
                return id < 0 || !answered(id);
            }
            content.append(bytes, size);
            return true;
        });
        if (reply.status == 401 || reply.status == 403) throw mcp_error("auth", "HTTP " + std::to_string(reply.status) + ". " + shortened(content, 300));
        if (reply.status == 404 && had_session) throw mcp_error("session", "The server forgot this connection.");
        if (reply.status >= 300) {
            // Some servers send the error of the request with an HTTP error status.
            const json body = json::parse(content, nullptr, false);
            if (id >= 0 && body.is_object() && body.contains("error") && body.contains("id") && body["id"] == id) receive(body);
            else throw mcp_error("http", "HTTP " + std::to_string(reply.status) + ". " + shortened(content, 300));
        } else if (!old_kind && reply.status != 202 && content.find_first_not_of(" \t\r\n") != std::string::npos) {
            receive_text(content);
        }
    }

    // The older transport (HTTP with SSE, protocol 2024-11-05) sends every answer on one long GET, and its first event says where to
    // post. With the newer one, the same GET only brings notifications, and a server may refuse it.
    void listen(bool old_kind) {
        try {
            sse_parser parser([&](const std::string & name, const std::string & data) {
                if (name == "message") receive_text(data);
                if (name != "endpoint" || !old_kind) return;
                const std::string target = same_origin(address.url, data);
                if (target.empty()) throw mcp_error("protocol", "The server sends to another address: " + shortened(data, 200));
                {
                    std::lock_guard<std::mutex> lock(mutex);
                    post_url = target;
                }
                changed.notify_all();
            });
            stream->run("GET", address.url, http_headers(false), "", [&](const http_reply & reply) {
                if (reply.status == 401 || reply.status == 403) throw mcp_error("auth", "HTTP " + std::to_string(reply.status) + ".");
                if (reply.status != 200 || !starts_with(reply.type, "text/event-stream")) throw mcp_error("http", "HTTP " + std::to_string(reply.status) + ".");
                return true;
            }, [&](const char * bytes, size_t size) {
                parser.feed(bytes, size);
                return true;
            });
            if (old_kind) end("ended", "The server closed the connection.");
        } catch (const mcp_error & error) {
            if (old_kind) end(error.reason, error.what());
        } catch (const std::exception & error) {
            if (old_kind) end("network", error.what());
        }
    }

    json call(const std::string & method, const json & parameters, milliseconds timeout, const cancel_check & cancelled) {
        const auto deadline = steady::now() + timeout;
        slot place;
        int64_t id;
        {
            std::lock_guard<std::mutex> lock(mutex);
            if (closed) throw mcp_error(closed_reason, closed_detail);
            id = next_id++;
            waiting[id] = &place;
        }
        json message = {{"jsonrpc", "2.0"}, {"id", id}, {"method", method}};
        if (!parameters.is_null()) message["params"] = parameters;
        const std::string text = text_of(message);
        log("out", method == "tools/call" && parameters.contains("name") && parameters["name"].is_string() ? method + " " + parameters["name"].get<std::string>() : method);

        std::shared_ptr<http_exchange> exchange;
        std::thread worker;
        const auto leave = [&]() {
            if (exchange) exchange->abort();
            if (worker.joinable()) worker.join();
            std::lock_guard<std::mutex> lock(mutex);
            waiting.erase(id);
        };
        try {
            if (kind == transport::program) send_later(text);
            else {
                exchange = open_exchange();
                worker = std::thread([this, text, id, exchange]() {
                    try {
                        post(text, id, *exchange);
                        // With the older transport the answer comes on the other connection.
                        if (kind == transport::http) fail(id, "protocol", "The server closed the connection without an answer.");
                    } catch (const mcp_error & error) {
                        fail(id, error.reason, error.what());
                    } catch (const std::exception & error) {
                        fail(id, "network", error.what());
                    }
                });
            }
            while (true) {
                bool late = false;
                {
                    std::unique_lock<std::mutex> lock(mutex);
                    const auto now = steady::now();
                    changed.wait_until(lock, std::min(deadline, now + milliseconds(100)), [&]() { return closed || place.done || !place.reason.empty(); });
                    if (place.done || !place.reason.empty()) break;
                    if (closed) throw mcp_error(closed_reason, closed_detail);
                    late = steady::now() >= deadline;
                }
                if (!late && !(cancelled && cancelled())) continue;
                if (method != "initialize") {
                    send_later(text_of({{"jsonrpc", "2.0"}, {"method", "notifications/cancelled"}, {"params", {{"requestId", id}, {"reason", late ? "timeout" : "stopped by the user"}}}}));
                }
                if (late) throw mcp_error("timeout", "The server did not answer within " + std::to_string((timeout.count() + 999) / 1000) + " seconds.");
                throw mcp_error("cancelled", "The request was stopped.");
            }
        } catch (const std::exception & error) {
            leave();
            log("error", method + ": " + error.what());
            throw;
        }
        leave();
        if (!place.done) {
            log("error", method + ": " + place.detail);
            if (place.reason == "session") end("session", place.detail);
            throw mcp_error(place.reason, place.detail);
        }
        if (place.message.contains("error") && !place.message["error"].is_null()) {
            const json & error = place.message["error"];
            const std::string detail = error.is_object() && error.contains("message") && error["message"].is_string() ? error["message"].get<std::string>() : text_of(error);
            log("error", method + ": " + detail);
            throw mcp_error("remote", detail);
        }
        return place.message.value("result", json::object());
    }
};

mcp_client::mcp_client(mcp_address address, handlers events) : state(std::make_unique<impl>()) {
    state->address = std::move(address);
    state->events = std::move(events);
    state->kind = state->address.url.empty() ? impl::transport::program : impl::transport::http;
}

mcp_client::~mcp_client() {
    // Says goodbye to a server that keeps a session, without waiting long for it.
    std::string session;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        if (!state->closed && state->kind == impl::transport::http) session = state->session;
    }
    if (!session.empty()) {
        auto exchange = std::make_shared<http_exchange>(state->pool);
        const std::string headers = state->http_headers(false), url = state->address.url;
        std::atomic<bool> done{false};
        std::thread goodbye([&]() {
            try { exchange->run("DELETE", url, headers, "", [](const http_reply &) { return false; }, [](const char *, size_t) { return false; }); } catch (const std::exception &) {}
            done = true;
        });
        for (int i = 0; i < 50 && !done; ++i) std::this_thread::sleep_for(milliseconds(10));
        exchange->abort();
        goodbye.join();
    }
    state->end("closed", "The connection is closed.");
    // Ends the program first, so a write that waits for it returns. The writer still uses the object until it is joined.
    if (state->program) state->program->stop();
    if (state->writer.joinable()) state->writer.join();
    if (state->listener.joinable()) state->listener.join();
    state->program.reset();
}

json mcp_client::connect(milliseconds timeout, const cancel_check & cancelled) {
    const auto deadline = steady::now() + timeout;
    const auto left = [&]() { return std::max(milliseconds(1), std::chrono::duration_cast<milliseconds>(deadline - steady::now())); };
    impl * const self = state.get();
    if (self->kind == impl::transport::program) {
        if (self->address.command.empty()) throw mcp_error("missing", "The command is empty.");
        child_process::options options;
        options.arguments = self->address.command;
        options.environment = self->address.environment;
        options.directory = self->address.directory;
        options.on_output = [self](std::string && line) { self->receive_text(line); };
        options.on_error = [self](std::string && line) { self->log("stderr", line); };
        options.on_end = [self]() { self->end("ended", "The program stopped."); };
        self->log("info", "Starting " + self->address.command[0]);
        try {
            self->program = std::make_unique<child_process>(std::move(options));
        } catch (const program_missing & error) {
            throw mcp_error("missing", error.what());
        } catch (const std::exception & error) {
            throw mcp_error("start", error.what());
        }
    } else {
        self->log("info", "Connecting to " + self->address.url);
    }
    self->writer = std::thread([self]() { self->write_messages(); });

    const json hello = {{"protocolVersion", protocol_version}, {"capabilities", json::object()},
        {"clientInfo", {{"name", "spark-edge"}, {"title", "Spark Edge"}, {"version", SPARKMOE_VERSION}}}};
    json result;
    try {
        result = call("initialize", hello, left(), cancelled);
    } catch (const mcp_error & error) {
        // A server from before 2025 answers the POST with an HTTP error, and waits for a GET.
        if (self->kind != impl::transport::http || error.reason != "http") throw;
        self->log("info", "Trying the older connection (SSE)");
        self->stream = self->open_exchange();
        self->kind = impl::transport::old_sse;
        self->listener = std::thread([self]() { self->listen(true); });
        {
            std::unique_lock<std::mutex> lock(self->mutex);
            self->changed.wait_until(lock, deadline, [self]() { return self->closed || !self->post_url.empty(); });
            // The first error says more than the one of the second try.
            if (self->post_url.empty()) throw;
        }
        result = call("initialize", hello, left(), cancelled);
    }
    if (!result.is_object() || !result.contains("protocolVersion") || !result["protocolVersion"].is_string()) throw mcp_error("protocol", "The answer is not from an MCP server.");
    {
        std::lock_guard<std::mutex> lock(self->mutex);
        self->version = result["protocolVersion"];
    }
    const std::string ready = text_of({{"jsonrpc", "2.0"}, {"method", "notifications/initialized"}});
    if (self->kind == impl::transport::program) self->send_later(ready);
    else {
        // The server must know before the next request, so this one does not wait its turn in the background.
        try { self->post(ready, -1, std::min(left(), milliseconds(10000))); }
        catch (const mcp_error & error) { self->log("error", std::string("notifications/initialized: ") + error.what()); }
    }
    if (self->kind == impl::transport::http) {
        self->stream = self->open_exchange();
        self->listener = std::thread([self]() { self->listen(false); });
    }
    self->log("info", "Connected, protocol " + result["protocolVersion"].get<std::string>());
    return result;
}

json mcp_client::call(const std::string & method, const json & parameters, milliseconds timeout, const cancel_check & cancelled) {
    return state->call(method, parameters, timeout, cancelled);
}

json mcp_client::list(const std::string & method, const std::string & items, milliseconds timeout) {
    json all = json::array();
    json parameters = json::object();
    for (int page = 0; page < 100 && all.size() < 5000; ++page) {
        const json result = call(method, parameters, timeout);
        if (!result.is_object()) break;
        if (result.contains(items) && result[items].is_array()) for (const auto & item : result[items]) if (item.is_object()) all.push_back(item);
        if (!result.contains("nextCursor") || !result["nextCursor"].is_string() || result["nextCursor"].get_ref<const std::string &>().empty()) break;
        parameters["cursor"] = result["nextCursor"];
    }
    return all;
}

void mcp_client::close() { state->end("closed", "The connection is closed."); }

bool mcp_client::alive() const {
    std::lock_guard<std::mutex> lock(state->mutex);
    return !state->closed;
}
}
