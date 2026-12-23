// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <nlohmann/json.hpp>
#include <deque>
#include <mutex>
#include <string>
#include <utility>
#include <vector>

namespace sparkmoe {

// What Windows asked for when it started the program (jump list, .gguf file, Explorer menu, spark-edge:// link), from the arguments after the program name:
// {"action": "show" | "new-chat" | "quick-ask" | "model" + "id" | "file" + "path" | "add" + "path" | "link" + "url"}.
// Anything that is not one exact request only shows the window, so a quote inside a link cannot add a request.
nlohmann::ordered_json launch_request(const std::vector<std::string> & arguments);

// What a spark-edge:// link asks for: "show", "new-chat", "quick-ask" or "route" + "route". A link comes from any web page, so it only opens a screen.
nlohmann::ordered_json link_request(const std::string & url);

// The link that opens an address of the UI such as "/#/models", or only the window for an empty one.
std::string route_link(const std::string & route);

// Requests that wait for the window. The window gets only a token in its address and takes the request once with it.
// A path in the address itself would let a web page make the manager open a file.
class launch_box {
public:
    std::string put(nlohmann::ordered_json request);
    // Null when there is no such request.
    nlohmann::ordered_json take(const std::string & token);

private:
    static constexpr size_t max_waiting = 16;
    std::mutex mutex;
    std::deque<std::pair<std::string, nlohmann::ordered_json>> waiting;
};

}
