// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "httplib.h"
#include <nlohmann/json.hpp>
#include <stdexcept>
#include <string>

namespace sparkmoe {
enum class api_kind { openai, anthropic };

// An error defined in errors.json. Params fill {name} placeholders in its message and are added to the error object of the response.
class spark_error : public std::runtime_error {
public:
    explicit spark_error(const std::string & code, nlohmann::ordered_json params = nlohmann::ordered_json::object());
    spark_error(const std::string & code, const std::string & message, nlohmann::ordered_json details = nlohmann::ordered_json::object());
    spark_error(const std::string & code, const char * message) : spark_error(code, std::string(message)) {}
    std::string code;
    nlohmann::ordered_json params;
};

api_kind api_kind_for(const std::string & path);
void send_api_error(httplib::Response & response, api_kind kind, const spark_error & error);
std::string api_error_body(api_kind kind, const spark_error & error);
std::string sse_error_event(api_kind kind, const spark_error & error);
// Maps an error response of llama-server to a Spark Edge error.
spark_error upstream_error(int status, const std::string & body);
// Returns one complete SSE event, with an upstream error event rewritten for the protocol.
std::string translate_sse_event(api_kind kind, const std::string & event);
}
