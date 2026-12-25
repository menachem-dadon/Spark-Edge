// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once

#include <cmath>
#include <stdexcept>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// A sampling setting that a profile can hold, by the name that the chat uses, and the values it takes.
struct sampling_rule {
    const char * key;
    bool whole;
    double low, high;
};

inline const std::vector<sampling_rule> & sampling_rules() {
    static const std::vector<sampling_rule> rules = {
        {"temperature", false, 0, 5}, {"top_k", true, 0, 1000000}, {"top_p", false, 0, 1}, {"min_p", false, 0, 1}, {"typ_p", false, 0, 1},
        {"repeat_penalty", false, 0, 10}, {"repeat_last_n", true, -1, 1000000}, {"presence_penalty", false, -10, 10}, {"frequency_penalty", false, -10, 10},
        {"dry_multiplier", false, 0, 10}, {"dry_base", false, 1, 10}, {"dry_allowed_length", true, 0, 1000}, {"dry_penalty_last_n", true, -1, 1000000},
        {"xtc_probability", false, 0, 1}, {"xtc_threshold", false, 0, 1}, {"dynatemp_range", false, 0, 5}, {"dynatemp_exponent", false, 0, 10},
        {"seed", true, -1, 4294967295.0}};
    return rules;
}

// The value as a profile holds it, or null when it does not fit the setting.
inline nlohmann::ordered_json sampling_value(const std::string & key, const nlohmann::ordered_json & value) {
    if (key == "samplers") return value.is_string() && value.get<std::string>().size() <= 400 ? value : nlohmann::ordered_json(nullptr);
    if (!value.is_number()) return nullptr;
    for (const auto & rule : sampling_rules()) {
        if (key != rule.key) continue;
        const double number = value.get<double>();
        if (!std::isfinite(number) || number < rule.low || number > rule.high) return nullptr;
        if (rule.whole) return number == std::floor(number) ? nlohmann::ordered_json(static_cast<int64_t>(number)) : nlohmann::ordered_json(nullptr);
        // 0.95 of a model file is a float32, and it would show as 0.949999988.
        return std::round(number * 1e6) / 1e6;
    }
    return nullptr;
}

// Only the settings that a profile can hold, with values that fit. strict refuses the others, else they are left out.
inline nlohmann::ordered_json clean_sampling(const nlohmann::ordered_json & values, bool strict = false) {
    auto result = nlohmann::ordered_json::object();
    if (!values.is_object()) {
        if (strict) throw std::invalid_argument("Send the values as a JSON object.");
        return result;
    }
    for (const auto & [key, value] : values.items()) {
        auto kept = sampling_value(key, value);
        if (!kept.is_null()) result[key] = std::move(kept);
        else if (strict) throw std::invalid_argument("The value of " + key.substr(0, 60) + " does not fit.");
    }
    return result;
}
}
