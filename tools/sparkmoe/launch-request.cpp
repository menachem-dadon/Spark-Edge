// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "launch-request.h"
#include <algorithm>
#include <cctype>
#include <cstdio>
#include <map>
#include <random>

using json = nlohmann::ordered_json;

namespace sparkmoe {
namespace {
std::string lower(std::string text) {
    std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return text;
}

bool ends_with(const std::string & text, const std::string & end) {
    return text.size() >= end.size() && text.compare(text.size() - end.size(), end.size(), end) == 0;
}

// The names of screens, conversations and models in an address of the UI.
bool plain_name(const std::string & text) {
    return !text.empty() && text.size() <= 128 && std::all_of(text.begin(), text.end(), [](unsigned char c) {
        return (c < 128 && std::isalnum(c)) || c == '-' || c == '_' || c == '.';
    });
}
}

json launch_request(const std::vector<std::string> & arguments) {
    const json show = {{"action", "show"}};
    if (arguments.empty() || arguments.size() > 2) return show;
    const auto & name = arguments[0];
    if (arguments.size() == 1) {
        if (name == "--new-chat") return {{"action", "new-chat"}};
        if (name == "--quick-ask") return {{"action", "quick-ask"}};
        // "Open with" and a file dropped on the program give only the path.
        if (name[0] != '-' && ends_with(lower(name), ".gguf")) return {{"action", "file"}, {"path", name}};
        return show;
    }
    const auto & value = arguments[1];
    if (value.empty()) return show;
    if (name == "--model") return {{"action", "model"}, {"id", value}};
    if (name == "--open") return {{"action", "file"}, {"path", value}};
    if (name == "--add") return {{"action", "add"}, {"path", value}};
    if (name == "--link") return {{"action", "link"}, {"url", value}};
    return show;
}

json link_request(const std::string & url) {
    const json show = {{"action", "show"}};
    const std::string scheme = "spark-edge:";
    if (url.size() > 512 || lower(url.substr(0, scheme.size())) != scheme) return show;
    auto path = url.substr(scheme.size());
    path = path.substr(0, path.find_first_of("?#"));
    path.erase(0, path.find_first_not_of('/'));
    while (!path.empty() && path.back() == '/') path.pop_back();
    const auto slash = path.find('/');
    // Browsers write the first part of an address in lower case.
    const auto screen = lower(path.substr(0, slash));
    const auto place = slash == std::string::npos ? std::string() : path.substr(slash + 1);
    if (screen == "new" && place.empty()) return {{"action", "new-chat"}};
    if (screen == "quick" && place.empty()) return {{"action", "quick-ask"}};
    // The screens of the UI, and whether one takes a place in it (a conversation, a model, a tab).
    static const std::map<std::string, bool> screens = {{"chat", true}, {"models", true}, {"discover", true}, {"tools", true}, {"agents", true},
        {"activity", true}, {"settings", true}, {"server", false}};
    const auto found = screens.find(screen);
    if (found == screens.end() || (!place.empty() && (!found->second || !plain_name(place)))) return show;
    return {{"action", "route"}, {"route", "/#/" + screen + (place.empty() ? "" : "/" + place)}};
}

std::string route_link(const std::string & route) {
    return "spark-edge://" + (route.empty() ? std::string() : route.substr(3));
}

std::string launch_box::put(json request) {
    std::random_device source;
    std::string token;
    for (int part = 0; part < 4; ++part) {
        char hex[9];
        std::snprintf(hex, sizeof(hex), "%08x", static_cast<unsigned>(source()));
        token += hex;
    }
    std::lock_guard<std::mutex> lock(mutex);
    waiting.emplace_back(token, std::move(request));
    if (waiting.size() > max_waiting) waiting.pop_front();
    return token;
}

json launch_box::take(const std::string & token) {
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = std::find_if(waiting.begin(), waiting.end(), [&](const auto & item) { return item.first == token; });
    if (found == waiting.end()) return nullptr;
    json request = std::move(found->second);
    waiting.erase(found);
    return request;
}

}
