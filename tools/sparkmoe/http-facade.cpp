// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "http-facade.h"
#include "ui.h"
#include "spark-ui.h"
#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <deque>
#include <mutex>
#include <thread>
#include <utility>

namespace sparkmoe {
namespace {
// The address after a prefix, for a redirect: always one leading slash, so it cannot point to another site.
std::string redirect_target(const std::string & target, size_t prefix_size, const std::string & base) {
    std::string rest = target.size() > prefix_size ? target.substr(prefix_size) : "";
    const auto start = rest.find_first_not_of("/\\");
    return base + (start == std::string::npos ? "" : rest.substr(start));
}

// Before wave UI-9 the old UI was at / with a service worker that kept a copy of it. This one takes its place:
// it removes the copy and itself, and loads the open pages again from the manager.
const char * const retired_service_worker = R"js(self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
	event.waitUntil((async () => {
		for (const key of await caches.keys()) if (!key.includes('/legacy/')) await caches.delete(key);
		await self.registration.unregister();
		for (const client of await self.clients.matchAll({ type: 'window' })) client.navigate(client.url);
	})());
});
)js";
}

bool serve_legacy_ui(const httplib::Request & request, httplib::Response & response) {
    if (request.path == "/legacy") {
        response.status = 308;
        response.set_header("Location", redirect_target(request.target, 7, "/legacy/"));
        return true;
    }
    static const std::string prefix = "/legacy/";
    if (request.path.compare(0, prefix.size(), prefix) != 0) return false;
    const std::string name = request.path.size() == prefix.size() ? "index.html" : request.path.substr(prefix.size());
    const auto * asset = llama_ui_find_asset(name);
    if (!asset) return false;
    const bool refresh = name == "index.html" || name == "sw.js" || name.find("manifest") != std::string::npos || name == "version.json";
    response.set_header("Cache-Control", refresh ? "no-cache" : "public, max-age=31536000, immutable");
    response.set_header("ETag", asset->etag);
    response.set_header("X-Content-Type-Options", "nosniff");
    response.set_header("Referrer-Policy", "same-origin");
    if (name == "index.html") {
        response.set_header("Cross-Origin-Embedder-Policy", "require-corp");
        response.set_header("Cross-Origin-Opener-Policy", "same-origin");
    }
    if (request.get_header_value("If-None-Match") == asset->etag) { response.status = 304; return true; }
    if (llama_ui_use_gzip()) {
        if (request.get_header_value("Accept-Encoding").find("gzip") == std::string::npos) {
            response.status = 406;
            response.set_content("This interface requires gzip support.", "text/plain");
            return true;
        }
        response.set_header("Content-Encoding", "gzip");
        response.set_header("Vary", "Accept-Encoding");
    }
    response.set_content(reinterpret_cast<const char *>(asset->data), asset->size, asset->type);
    return true;
}

const char * const preview_policy_offline = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";
const char * const preview_policy_online = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; media-src data: blob: https:; connect-src https:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'";

bool serve_spark_ui(const httplib::Request & request, httplib::Response & response) {
    // Saved addresses from before wave UI-9, when the UI was under /next/.
    if (request.path == "/next" || request.path.compare(0, 6, "/next/") == 0) {
        response.status = 308;
        response.set_header("Location", redirect_target(request.target, 5, "/"));
        return true;
    }
    if (request.path == "/sw.js") {
        response.set_header("Cache-Control", "no-cache");
        response.set_content(retired_service_worker, "text/javascript; charset=utf-8");
        return true;
    }
    // The routes of the UI are after the # in the address, so every file has an exact name.
    // Any other path is the API, so it goes on to the next handler.
    const std::string name = request.path == "/" ? "index.html" : request.path.substr(1);
    const auto * asset = spark_ui_find_asset(name);
    if (!asset) {
        if (request.path != "/") return false;
        response.status = 404;
        response.set_content("The interface is not part of this build.", "text/plain; charset=utf-8");
        return true;
    }
    response.set_header("X-Content-Type-Options", "nosniff");
    response.set_header("Referrer-Policy", "same-origin");
    // Files under _app/immutable have a hash in the name and never change. The others can change with the next build.
    const bool immutable = name.compare(0, 15, "_app/immutable/") == 0;
    response.set_header("Cache-Control", immutable ? "public, max-age=31536000, immutable" : "no-cache");
    response.set_header("ETag", asset->etag);
    if (name == "index.html") response.set_header("X-Frame-Options", "DENY");
    // The closed box for code that a model wrote: no origin, no network and no files, also when someone opens its address directly.
    if (name == "sandbox.html") {
        response.set_header("Content-Security-Policy", "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; frame-ancestors 'self'");
    }
    // The preview of HTML that a model wrote: its own scripts and styles run, with no origin and no network.
    // With ?net=1 (the user allowed it for one preview) it may load files from https sites, never from this computer.
    if (name == "preview.html") {
        response.set_header("Content-Security-Policy", request.has_param("net") ? preview_policy_online : preview_policy_offline);
    }
    if (request.get_header_value("If-None-Match") == asset->etag) { response.status = 304; return true; }
    response.set_content(reinterpret_cast<const char *>(asset->data), asset->size, asset->type);
    return true;
}

namespace {
using steady = std::chrono::steady_clock;

struct transfer {
    explicit transfer(int read_timeout_seconds) : read_timeout_seconds(read_timeout_seconds) {}
    ~transfer() {
        httplib::Client * target;
        { std::lock_guard<std::mutex> lock(mutex); cancelled = true; target = client.get(); }
        changed.notify_all();
        if (target) target->stop();
        if (worker.joinable()) worker.join();
    }
    void cancel(std::unique_lock<std::mutex> & lock) {
        cancelled = true;
        const auto target = client.get();
        changed.notify_all();
        lock.unlock();
        if (target) target->stop();
    }
    // Call with mutex held. The client is created only after admission, which may change the router port; it lives until the transfer ends so cancel can stop it from any thread.
    httplib::Client * connect(int port) {
        if (cancelled) return nullptr;
        client = std::make_unique<httplib::Client>("127.0.0.1", port);
        client->set_connection_timeout(2);
        client->set_read_timeout(read_timeout_seconds);
        client->set_write_timeout(60);
        client->set_decompress(false);
        return client.get();
    }
    const int read_timeout_seconds;
    std::unique_ptr<httplib::Client> client;
    std::optional<spark_error> refused;   // the request did not start, or its answer ended in the middle
    std::mutex mutex;
    std::condition_variable changed;
    std::deque<std::string> chunks;
    size_t queued = 0;
    httplib::Response head;
    bool headers_ready = false, done = false, cancelled = false, failed = false;
    std::string partial_event;
    std::string tail;   // the end of the answer after its last whole event, only for the worker
    std::thread worker;
    std::shared_ptr<void> lease;
};

std::string lower_case(std::string name) {
    std::transform(name.begin(), name.end(), name.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return name;
}

bool hop_header(const std::string & header) {
    const auto name = lower_case(header);
    return name == "host" || name == "connection" || name == "transfer-encoding" || name == "content-length" ||
        name == "keep-alive" || name == "upgrade" || name == "proxy-authorization" || name == "proxy-authenticate" || name == "te" || name == "trailer";
}

// When a model process ends in the middle of an answer, the router ends the answer as usual and writes this text after what it already sent.
const std::string router_cut_text = "proxy error: ";

// A whole answer ends with a whole event, so this text in the tail cannot come from the model.
bool cut_by_router(const transfer & state, bool events) {
    if (state.head.status >= 400) return state.tail.compare(0, router_cut_text.size(), router_cut_text) == 0;
    return events && state.tail.find(router_cut_text) != std::string::npos;
}

// Error bodies are small; stop collecting at 64 KiB in case one is not.
template <typename Gone>
bool wait_for_body(transfer & state, std::unique_lock<std::mutex> & lock, Gone gone) {
    while (!state.done && state.queued < 65536) {
        state.changed.wait_for(lock, std::chrono::milliseconds(100));
        if (gone()) { state.cancel(lock); return false; }
    }
    return true;
}

std::string take_body(transfer & state) {
    std::string body;
    for (const auto & chunk : state.chunks) body += chunk;
    state.chunks.clear();
    state.queued = 0;
    state.changed.notify_all();
    return body;
}

// The answer has an error status and its body is complete. Call with mutex held.
spark_error answer_error(transfer & state) {
    const auto body = take_body(state);
    return state.refused ? *state.refused : upstream_error(state.head.status, body);
}

std::string complete_events(transfer & state, api_kind api, const std::string & chunk) {
    state.partial_event += chunk;
    std::string output;
    size_t start = 0;
    for (auto end = state.partial_event.find("\n\n"); end != std::string::npos; end = state.partial_event.find("\n\n", start)) {
        output += translate_sse_event(api, state.partial_event.substr(start, end + 2 - start));
        start = end + 2;
    }
    state.partial_event.erase(0, start);
    return output;
}

bool finish(httplib::DataSink & sink, const std::string & data) {
    if (!data.empty() && !sink.write(data.data(), data.size())) return false;
    sink.done();
    return true;
}

// Sends the next upstream chunk; with an API, SSE error events are rewritten and an upstream failure ends the stream with an error event.
bool forward_chunk(transfer & state, std::optional<api_kind> api, bool events, httplib::DataSink & sink) {
    std::string chunk;
    bool failed;
    {
        std::unique_lock<std::mutex> lock(state.mutex);
        while (state.chunks.empty() && !state.done && !state.cancelled) {
            state.changed.wait_for(lock, std::chrono::milliseconds(100));
            if (!sink.is_writable()) { state.cancel(lock); return false; }
        }
        if (state.cancelled) return false;
        failed = state.chunks.empty() && state.failed;
        if (!state.chunks.empty()) {
            chunk = std::move(state.chunks.front());
            state.chunks.pop_front();
            state.queued -= chunk.size();
            state.changed.notify_all();
        } else if (!failed) {
            return finish(sink, std::exchange(state.partial_event, {}));
        }
    }
    if (failed) return events && finish(sink, sse_error_event(*api, state.refused.value_or(spark_error("SE-ENGINE-CRASHED"))));
    if (events) chunk = complete_events(state, *api, chunk);
    return chunk.empty() || sink.write(chunk.data(), chunk.size());
}

// Starts a 200 response before upstream answers and sends whitespace (JSON) or SSE comments with the wait status until it does, the first one at once since the delay has passed. An upstream error then goes into the body in the shape of the protocol.
void send_with_keepalive(const std::shared_ptr<transfer> & state, httplib::Response & outgoing, api_kind api, bool stream, std::chrono::seconds delay,
        std::function<std::string()> status) {
    const auto interval = std::min(delay, std::chrono::seconds(5));
    outgoing.status = 200;
    outgoing.set_header("Cache-Control", "no-cache");
    outgoing.set_chunked_content_provider(stream ? "text/event-stream" : "application/json; charset=utf-8", [state, api, stream, interval, status = std::move(status), first = true](size_t, httplib::DataSink & sink) mutable {
        const auto error_body = [&](const spark_error & error) { return stream ? sse_error_event(api, error) : api_error_body(api, error); };
        std::unique_lock<std::mutex> lock(state->mutex);
        const auto deadline = steady::now() + (first ? std::chrono::seconds(0) : interval);
        first = false;
        while (!state->headers_ready && !state->done && !state->cancelled && steady::now() < deadline) {
            state->changed.wait_for(lock, std::chrono::milliseconds(100));
            if (!sink.is_writable()) { state->cancel(lock); return false; }
        }
        if (state->cancelled) return false;
        if (!state->headers_ready && !state->done) {
            lock.unlock();
            std::string filler = " ";
            if (stream) {
                std::string text;
                // the status is informative only
                try { if (status) text = status(); } catch (const std::exception &) {}
                filler = text.empty() ? ":\n\n" : ": " + text + "\n\n";
            }
            return sink.write(filler.data(), filler.size());
        }
        if (!state->headers_ready) {
            const auto error = state->refused.value_or(spark_error("SE-ENGINE-UNAVAILABLE"));
            lock.unlock();
            return finish(sink, error_body(error));
        }
        if (state->head.status >= 400) {
            if (!wait_for_body(*state, lock, [&]() { return !sink.is_writable(); })) return false;
            const auto error = answer_error(*state);
            lock.unlock();
            return finish(sink, error_body(error));
        }
        lock.unlock();
        return forward_chunk(*state, api, stream, sink);
    });
}
}

void proxy_request(const httplib::Request & incoming, httplib::Response & outgoing, int port, const proxy_options & options) {
    const auto state = std::make_shared<transfer>(options.read_timeout_seconds);
    httplib::Request request;
    request.method = incoming.method;
    request.path = incoming.target.empty() ? incoming.path : incoming.target;
    request.body = incoming.body;
    for (const auto & header : incoming.headers) if (!hop_header(header.first)) request.headers.insert(header);
    request.headers.erase("Accept-Encoding");
    request.headers.emplace("Accept-Encoding", "identity");
    const auto observer = options.observer;
    request.response_handler = [raw = state.get(), observer](const httplib::Response & response) {
        if (observer) observer->head(response.status, response.get_header_value("Content-Type").rfind("text/event-stream", 0) == 0);
        std::lock_guard<std::mutex> lock(raw->mutex);
        raw->head.status = response.status;
        raw->head.headers = response.headers;
        raw->headers_ready = true;
        raw->changed.notify_all();
        return !raw->cancelled;
    };
    request.content_receiver = [raw = state.get(), observer, api = options.api](const char * data, size_t size, uint64_t, uint64_t) {
        if (observer) observer->data(data, size);
        if (api) {
            raw->tail.append(data, size);
            if (const auto end = raw->tail.rfind("\n\n"); end != std::string::npos) raw->tail.erase(0, end + 2);
            if (raw->tail.size() > 65536) raw->tail.erase(4096, raw->tail.size() - 8192);
        }
        std::unique_lock<std::mutex> lock(raw->mutex);
        raw->changed.wait(lock, [&]() { return raw->cancelled || raw->queued < 1048576; });
        if (raw->cancelled) return false;
        raw->chunks.emplace_back(data, size);
        raw->queued += size;
        raw->changed.notify_all();
        return true;
    };
    state->worker = std::thread([raw = state.get(), request = std::move(request), port, admit = options.admit, observer, api = options.api, cut = options.cut]() {
        int target_port = port;
        std::optional<spark_error> refused;
        if (admit) {
            try {
                auto admitted = admit([raw]() { std::lock_guard<std::mutex> lock(raw->mutex); return raw->cancelled; });
                std::lock_guard<std::mutex> lock(raw->mutex);
                raw->lease = std::move(admitted.lease);
                target_port = admitted.port;
            } catch (const spark_error & error) {
                refused = error;
            } catch (const std::exception & error) {
                refused = spark_error("SE-REQ-INVALID", std::string(error.what()));
            }
        }
        httplib::Client * client = nullptr;
        bool cancelled = false;
        {
            std::lock_guard<std::mutex> lock(raw->mutex);
            cancelled = raw->cancelled;
            if (!refused) client = raw->connect(target_port);
        }
        if (!client) {
            if (observer) {
                if (refused && !cancelled) observer->refused(*refused);
                observer->finish(refused && !cancelled, cancelled || !refused);
            }
            std::lock_guard<std::mutex> lock(raw->mutex);
            raw->refused = std::move(refused);
            raw->done = true;
            raw->changed.notify_all();
            return;
        }
        const auto result = client->send(request);
        bool completed = static_cast<bool>(result);
        {
            std::lock_guard<std::mutex> lock(raw->mutex);
            cancelled = raw->cancelled;
            if (completed && api && cut_by_router(*raw, raw->head.get_header_value("Content-Type").rfind("text/event-stream", 0) == 0)) completed = false;
        }
        const bool not_connected = !result && (result.error() == httplib::Error::Connection || result.error() == httplib::Error::ConnectionTimeout);
        if (api && !completed && !cancelled && !not_connected) {
            refused = cut ? cut() : spark_error("SE-ENGINE-CRASHED");
            if (observer) observer->refused(*refused);
        }
        if (observer) observer->finish(completed, cancelled);
        std::lock_guard<std::mutex> lock(raw->mutex);
        raw->refused = std::move(refused);
        if (result && !raw->headers_ready) {
            // An answer without a body (204, such as the engine's answer to "stop this stream"):
            // httplib does not call the response handler for it, so take the status from the result.
            raw->head.status = result->status;
            raw->head.headers = result->headers;
            raw->headers_ready = true;
        }
        raw->done = true;
        raw->failed = !completed;
        raw->changed.notify_all();
    });
    const auto api = options.api;
    const auto keepalive = std::chrono::seconds(api ? options.keepalive_seconds : 0);
    const auto started = steady::now();
    {
        std::unique_lock<std::mutex> lock(state->mutex);
        while (!state->headers_ready && !state->done) {
            state->changed.wait_for(lock, std::chrono::milliseconds(100));
            if (incoming.is_connection_closed()) { state->cancel(lock); return; }
            if (keepalive.count() > 0 && steady::now() - started >= keepalive) {
                lock.unlock();
                send_with_keepalive(state, outgoing, *api, options.stream, keepalive, options.status);
                return;
            }
        }
        if (!state->headers_ready) {
            if (api) {
                send_api_error(outgoing, *api, state->refused.value_or(spark_error("SE-ENGINE-UNAVAILABLE")));
            } else {
                outgoing.status = 503;
                outgoing.set_content(R"({"error":{"message":"The model server is unavailable. Open Spark Edge to start it.","type":"server_unavailable"}})", "application/json");
            }
            return;
        }
        if (api && state->head.status >= 400) {
            if (!wait_for_body(*state, lock, [&]() { return incoming.is_connection_closed(); })) return;
            send_api_error(outgoing, *api, answer_error(*state));
            return;
        }
        outgoing.status = state->head.status;
        for (const auto & header : state->head.headers) if (!hop_header(header.first) && lower_case(header.first) != "x-request-id") outgoing.headers.insert(header);
        if (state->head.status == 204 || state->head.status == 304) return;
    }
    const auto content_type = state->head.get_header_value("Content-Type", "application/octet-stream");
    const bool events = api && content_type.rfind("text/event-stream", 0) == 0;
    outgoing.set_chunked_content_provider(content_type, [state, api, events](size_t, httplib::DataSink & sink) {
        return forward_chunk(*state, api, events, sink);
    });
}
}
