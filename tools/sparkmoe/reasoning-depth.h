// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once

#include <nlohmann/json.hpp>

#include <string>

namespace sparkmoe {

using depth_json = nlohmann::ordered_json;

// What a chat template can do with thinking, in the words of chat_template_caps in /props. The engine reads the template with the same
// code, so a model that is not loaded gives the same answer. Throws when the template cannot be read.
depth_json template_thinking(const std::string & source);

// A name of a level that a setting may hold: the templates use short words such as "high" and "xhigh".
bool valid_level(const std::string & level);

// The level of this model for a saved one: "off", a level of its template, or one of low, medium, high and max. Empty for a model that
// does not think. own: the thinking settings of the model ("chat_reasoning"). levelOf of the window (reasoning.ts) gives the same.
std::string model_level(const depth_json & caps, const depth_json & own, const std::string & saved);

// A program that says nothing about thinking gets the depth that was saved for the model. general: the chat settings of the window, for
// the budgets that the model has none of its own for. Returns false when the request stays as it is.
bool add_saved_depth(depth_json & body, bool messages, const depth_json & caps, const depth_json & own, const depth_json & general, const std::string & saved);

} // namespace sparkmoe
