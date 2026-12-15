// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "event-hub.h"
#include <algorithm>
#include <memory>

namespace sparkmoe {
using json = nlohmann::ordered_json;
using steady = std::chrono::steady_clock;

event_hub::event_hub(size_t max_subscribers, std::chrono::seconds keepalive) : max_subscribers_(max_subscribers), keepalive_(keepalive) {}

bool event_hub::publish(const std::string & name, const json & value) {
    std::lock_guard<std::mutex> lock(mutex_);
    auto & item = topics_[name];
    if (item.sequence != 0 && item.value == value) return false;
    item.value = value;
    item.sequence = ++sequence_;
    changed_.notify_all();
    return true;
}

bool event_hub::subscribe(httplib::Response & response) {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        if (stopping_ || subscribers_ >= max_subscribers_) return false;
        ++subscribers_;
    }
    struct cursor {
        uint64_t sent = 0;
        bool started = false;
    };
    auto position = std::make_shared<cursor>();
    response.status = 200;
    response.set_header("Cache-Control", "no-cache");
    response.set_header("X-Content-Type-Options", "nosniff");
    response.set_chunked_content_provider("text/event-stream", [this, position](size_t, httplib::DataSink & sink) {
        std::string text;
        {
            std::unique_lock<std::mutex> lock(mutex_);
            if (!position->started) {
                // The browser waits 2 seconds before it connects again.
                text = "retry: 2000\n\n";
                position->started = true;
            } else {
                const auto deadline = steady::now() + keepalive_;
                while (!stopping_ && sequence_ == position->sent && steady::now() < deadline) {
                    changed_.wait_until(lock, std::min(deadline, steady::now() + std::chrono::milliseconds(500)));
                    if (!sink.is_writable()) return false;
                }
            }
            if (stopping_) {
                lock.unlock();
                sink.done();
                return true;
            }
            for (const auto & [name, item] : topics_) {
                if (item.sequence <= position->sent) continue;
                text += "id: " + std::to_string(item.sequence) + "\nevent: " + name + "\ndata: " +
                    item.value.dump(-1, ' ', false, json::error_handler_t::replace) + "\n\n";
            }
            position->sent = sequence_;
        }
        // A comment line keeps the connection open when nothing changed.
        if (text.empty()) text = ": keepalive\n\n";
        return sink.write(text.data(), text.size());
    }, [this](bool) {
        std::lock_guard<std::mutex> lock(mutex_);
        --subscribers_;
        // Without subscribers the values get old. The next subscriber waits for fresh ones.
        if (subscribers_ == 0) topics_.clear();
    });
    return true;
}

size_t event_hub::subscribers() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return subscribers_;
}

void event_hub::stop() {
    std::lock_guard<std::mutex> lock(mutex_);
    stopping_ = true;
    changed_.notify_all();
}

void event_hub::resume() {
    std::lock_guard<std::mutex> lock(mutex_);
    stopping_ = false;
}

bool event_hub::stopped() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return stopping_;
}
}
