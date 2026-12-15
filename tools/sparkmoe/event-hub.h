// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "httplib.h"
#include <nlohmann/json.hpp>
#include <chrono>
#include <condition_variable>
#include <cstdint>
#include <map>
#include <mutex>
#include <string>

namespace sparkmoe {
// Live state for the UI as Server-Sent Events (GET /api/events).
// Each topic keeps its latest value. A new subscriber gets every topic, then only the topics that change.
class event_hub {
public:
    explicit event_hub(size_t max_subscribers = 8, std::chrono::seconds keepalive = std::chrono::seconds(15));
    // Stores the value of a topic. Subscribers get it only when it differs from the stored value. Returns true when it changed.
    bool publish(const std::string & topic, const nlohmann::ordered_json & value);
    // Starts the event stream on the response. Returns false, and changes nothing, when the hub is full or stopped.
    bool subscribe(httplib::Response & response);
    size_t subscribers() const;
    // Ends every stream. Call before the HTTP server stops, because an open stream keeps a server thread busy.
    void stop();
    // Lets new streams start again, after the HTTP server moved to another port.
    void resume();
    bool stopped() const;

private:
    struct topic {
        nlohmann::ordered_json value;
        uint64_t sequence = 0;
    };
    mutable std::mutex mutex_;
    std::condition_variable changed_;
    std::map<std::string, topic> topics_;
    uint64_t sequence_ = 0;
    size_t subscribers_ = 0;
    const size_t max_subscribers_;
    const std::chrono::seconds keepalive_;
    bool stopping_ = false;
};
}
