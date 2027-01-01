// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "reasoning-depth.h"

#include "chat.h"

#include <algorithm>
#include <cctype>
#include <cstdlib>
#include <utility>
#include <vector>

namespace sparkmoe {

namespace {

bool flag(const depth_json & values, const char * key) {
    return values.is_object() && values.contains(key) && values[key] == true;
}

std::string text(const depth_json & values, const char * key) {
    return values.is_object() && values.contains(key) && values[key].is_string() ? values[key].get<std::string>() : std::string();
}

std::vector<std::string> words(const depth_json & values, const char * key) {
    std::vector<std::string> result;
    if (!values.is_object() || !values.contains(key) || !values[key].is_array()) return result;
    for (const auto & value : values[key]) if (value.is_string()) result.push_back(value.get<std::string>());
    return result;
}

bool has(const std::vector<std::string> & list, const std::string & value) {
    return std::find(list.begin(), list.end(), value) != list.end();
}

// The levels that the template takes by name. Without them the depth is a budget of tokens.
std::vector<std::string> native_levels(const depth_json & caps, const depth_json & own) {
    const bool chosen = own.is_object() && own.contains("levels") && own["levels"].is_array();
    const auto rejected = words(caps, "reasoning_effort_rejected");
    std::vector<std::string> result;
    for (const auto & level : chosen ? words(own, "levels") : words(caps, "reasoning_effort_levels")) {
        if (level == "model" || level == "off" || level == "none" || level == "no_think" || level == text(own, "off")) continue;
        if (!has(rejected, level) && !has(result, level)) result.push_back(level);
    }
    return result;
}

// The request already says how to think, in one of the ways that its protocol has.
bool says_depth(const depth_json & body) {
    for (const char * key : {"reasoning_effort", "thinking_budget_tokens", "reasoning_budget_tokens"}) {
        if (body.contains(key) && !body[key].is_null()) return true;
    }
    if (body.contains("chat_template_kwargs")) {
        const auto & values = body["chat_template_kwargs"];
        if (values.is_object() && (values.contains("enable_thinking") || values.contains("reasoning_effort"))) return true;
    }
    if (body.contains("reasoning") && !text(body["reasoning"], "effort").empty()) return true;
    if (body.contains("output_config") && !text(body["output_config"], "effort").empty()) return true;
    if (body.contains("thinking")) {
        const auto type = text(body["thinking"], "type");
        if (type == "enabled" || type == "disabled") return true;
    }
    return body.contains("extra_params") && body["extra_params"].is_object() && says_depth(body["extra_params"]);
}

}

depth_json template_thinking(const std::string & source) {
    // a model without a template gets a general one of the engine, which does not think
    if (source.empty()) return {{"supports_thinking", false}};
    const auto templates = common_chat_templates_init(nullptr, source);
    auto result = depth_json::parse(common_chat_templates_get_caps(templates.get()).dump());
    result["supports_thinking"] = common_chat_templates_support_enable_thinking(templates.get());
    return result;
}

bool valid_level(const std::string & level) {
    return !level.empty() && level.size() <= 64 && std::all_of(level.begin(), level.end(), [](unsigned char c) {
        return std::isalnum(c) || c == '_' || c == '-' || c == '.';
    });
}

std::string model_level(const depth_json & caps, const depth_json & own, const std::string & saved) {
    const auto native = native_levels(caps, own);
    const bool thinks = flag(caps, "supports_thinking") || flag(caps, "supports_thinking_toggle") || !words(caps, "reasoning_effort_levels").empty();
    if (!thinks && native.empty()) return {};
    if (saved == "off" || saved == "none" || saved == "no_think") return "off";
    const std::vector<std::string> levels = native.empty() ? std::vector<std::string>{"low", "medium", "high", "max"} : native;
    if (has(levels, saved)) return saved;
    // the closest level that the model has, and the lower one of two that are as close
    static const std::vector<std::string> order = {"minimal", "low", "medium", "high", "xhigh", "max"};
    const auto wanted = std::find(order.begin(), order.end(), saved);
    std::string best;
    long distance = 0;
    if (wanted != order.end()) {
        for (auto item = order.begin(); item != order.end(); ++item) {
            if (!has(levels, *item)) continue;
            const long far = std::labs(static_cast<long>(item - wanted));
            if (best.empty() || far < distance) { best = *item; distance = far; }
        }
    }
    return best.empty() ? levels.back() : best;
}

bool add_saved_depth(depth_json & body, bool messages, const depth_json & caps, const depth_json & own, const depth_json & general, const std::string & saved) {
    if (saved.empty() || saved == "default" || says_depth(body)) return false;
    const auto level = model_level(caps, own, saved);
    if (level.empty()) return false;
    const auto section = [&](const char * name) -> depth_json & {
        if (!body.contains(name) || !body[name].is_object()) body[name] = depth_json::object();
        return body[name];
    };
    const auto set_effort = [&](const std::string & value) {
        if (messages) section("output_config")["effort"] = value;
        else body["reasoning_effort"] = value;
    };
    const auto set_budget = [&](int64_t tokens) {
        // no budget is what the engine does without this field
        if (messages && tokens >= 0) body["thinking"] = {{"type", "enabled"}, {"budget_tokens", tokens}};
        else if (!messages) body["thinking_budget_tokens"] = tokens;
    };
    if (level == "off") {
        if (flag(caps, "supports_thinking_toggle")) section("chat_template_kwargs")["enable_thinking"] = false;
        else if (!text(own, "off").empty()) set_effort(text(own, "off"));
        else set_budget(0);
        return true;
    }
    if (has(native_levels(caps, own), level)) {
        set_effort(level);
        return true;
    }
    section("chat_template_kwargs")["enable_thinking"] = true;
    // the defaults of the window (settings.ts)
    static const std::pair<const char *, std::pair<const char *, int64_t>> budgets[] = {
        {"low", {"reasoningLow", 512}}, {"medium", {"reasoningMedium", 2048}}, {"high", {"reasoningHigh", 8192}}, {"max", {"reasoningMax", -1}},
    };
    for (const auto & [name, usual] : budgets) {
        if (level != name) continue;
        int64_t tokens = usual.second;
        if (general.is_object() && general.contains(usual.first) && general[usual.first].is_number_integer()) tokens = general[usual.first].get<int64_t>();
        if (own.is_object() && own.contains("tokens") && own["tokens"].is_object() && own["tokens"].contains(name) && own["tokens"][name].is_number_integer()) {
            tokens = own["tokens"][name].get<int64_t>();
        }
        set_budget(tokens);
    }
    return true;
}

} // namespace sparkmoe
