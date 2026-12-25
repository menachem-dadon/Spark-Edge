// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "api-errors.h"
#include "httplib.h"
#include <functional>
#include <memory>
#include <optional>

namespace sparkmoe {
struct admission {
    std::shared_ptr<void> lease;   // released when the response is finished
    int port;                      // the router port after admission
};

// Follows one request. Every call comes from the transfer thread.
struct proxy_observer {
    virtual ~proxy_observer() = default;
    virtual void head(int status, bool events) = 0;
    virtual void data(const char * bytes, size_t size) = 0;
    // The request did not start, or its answer ended in the middle.
    virtual void refused(const spark_error & error) = 0;
    // completed: the engine sent the whole answer. cancelled: the client closed the connection first. The request still has its lease.
    virtual void finish(bool completed, bool cancelled) = 0;
};

struct proxy_options {
    // Called on the transfer thread before anything is sent upstream, so keepalive covers the wait. stopped() turns true once the client is gone. Throw spark_error to refuse the request.
    std::function<admission(const std::function<bool()> & stopped)> admit;
    std::optional<api_kind> api;   // generation route: errors are sent in the shape of this protocol
    // Text of the SSE keepalive comments, such as "spark-edge status=loading model=X progress=42". Called on the response thread; empty sends a bare comment.
    std::function<std::string()> status;
    bool stream = false;
    int keepalive_seconds = 0;     // 0: wait for upstream headers without sending anything
    int read_timeout_seconds = 600;
    std::shared_ptr<proxy_observer> observer;
    // Why an answer ended in the middle. Without it the reason is a crash.
    std::function<spark_error()> cut;
};

// The old UI (tools/ui) under /legacy/, for one version after wave UI-9. Returns false for a path that is not one of its files.
bool serve_legacy_ui(const httplib::Request & request, httplib::Response & response);
// The UI (tools/spark-ui) under /, and a redirect from /next/. Returns false for a path that is not one of its files.
bool serve_spark_ui(const httplib::Request & request, httplib::Response & response);
void proxy_request(const httplib::Request & request, httplib::Response & response, int port, const proxy_options & options = {});
}
