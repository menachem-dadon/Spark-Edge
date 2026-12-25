// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "api-errors.h"
#include "errors-json.h"
#include <utility>

namespace sparkmoe {
namespace {
using json = nlohmann::ordered_json;

const json & entry_for(const std::string & code) {
    static const json catalog = json::parse(spark_edge_errors_json);
    static const json unknown = {{"http", 500}, {"openai_type", "server_error"}, {"anthropic_type", "api_error"}, {"en", "Unexpected error."}};
    const auto entry = catalog.find(code);
    return entry == catalog.end() ? unknown : *entry;
}

std::string fill(const std::string & text, const json & params) {
    std::string result;
    size_t position = 0;
    while (position < text.size()) {
        const auto open = text.find('{', position);
        const auto close = open == std::string::npos ? std::string::npos : text.find('}', open);
        if (close == std::string::npos) break;
        result.append(text, position, open - position);
        const auto value = params.find(text.substr(open + 1, close - open - 1));
        if (value == params.end()) result.append(text, open, close - open + 1);
        else result += value->is_string() ? value->get<std::string>() : value->dump();
        position = close + 1;
    }
    if (position < text.size()) result.append(text, position, std::string::npos);
    return result;
}

std::string text_field(const json & object, const char * key) {
    if (!object.is_object()) return {};
    const auto value = object.find(key);
    return value != object.end() && value->is_string() ? value->get<std::string>() : std::string();
}

int code_field(const json & object) {
    if (!object.is_object()) return 500;
    const auto value = object.find("code");
    return value != object.end() && value->is_number_integer() ? value->get<int>() : 500;
}

spark_error error_from(const json & error, int status) {
    std::string message = text_field(error, "message");
    if (message.empty() && error.is_string()) message = error.get<std::string>();
    if (message.empty()) message = "The model server returned HTTP " + std::to_string(status) + ".";
    const auto type = text_field(error, "type");
    if (type == "exceed_context_size_error") {
        json params = json::object();
        for (const char * key : {"n_prompt_tokens", "n_ctx"}) if (error.contains(key)) params[key] = error[key];
        return params.size() == 2 ? spark_error("SE-CTX-EXCEEDED", params) : spark_error("SE-CTX-EXCEEDED", message);
    }
    // A model that was asked to stop ends its running answers with this.
    if (message == "server is shutting down") return spark_error("SE-ENGINE-STOPPED");
    static const std::pair<const char *, const char *> by_type[] = {
        {"invalid_request_error", "SE-REQ-INVALID"},
        {"authentication_error", "SE-AUTH-INVALID-KEY"},
        {"permission_error", "SE-AUTH-PERMISSION"},
        {"not_found_error", "SE-REQ-NOT-FOUND"},
        {"not_supported_error", "SE-REQ-NOT-SUPPORTED"},
        {"unavailable_error", "SE-BUSY-UNAVAILABLE"},
    };
    for (const auto & [name, code] : by_type) if (type == name) return spark_error(code, message);
    // The router reports these as plain server errors.
    if (message.find("failed to load") != std::string::npos) return spark_error("SE-LOAD-FAILED", {{"detail", message}});
    if (message.find("model limit reached") != std::string::npos) return spark_error("SE-BUSY-LIMIT", {{"detail", message}});
    static const std::pair<int, const char *> by_status[] = {
        {400, "SE-REQ-INVALID"}, {401, "SE-AUTH-INVALID-KEY"}, {403, "SE-AUTH-PERMISSION"},
        {404, "SE-REQ-NOT-FOUND"}, {501, "SE-REQ-NOT-SUPPORTED"}, {503, "SE-BUSY-UNAVAILABLE"},
    };
    for (const auto & [code_status, code] : by_status) if (status == code_status) return spark_error(code, message);
    return spark_error("SE-ENGINE-ERROR", message);
}

json error_object(api_kind kind, const spark_error & error) {
    const auto & entry = entry_for(error.code);
    json object = kind == api_kind::anthropic
        ? json{{"type", entry.value("anthropic_type", "api_error")}, {"message", error.what()}}
        : json{{"message", error.what()}, {"type", entry.value("openai_type", "server_error")}, {"param", nullptr}, {"code", entry.value("openai_code", error.code)}};
    object["spark_edge_code"] = error.code;
    for (const auto & item : error.params.items()) if (!object.contains(item.key())) object[item.key()] = item.value();
    return object;
}
}

spark_error::spark_error(const std::string & code, nlohmann::ordered_json params)
    : spark_error(code, fill(entry_for(code).value("en", code), params), params) {}

spark_error::spark_error(const std::string & code, const std::string & message, nlohmann::ordered_json details)
    : std::runtime_error(message), code(code), params(details.is_object() ? std::move(details) : json::object()) {}

api_kind api_kind_for(const std::string & path) {
    return path.rfind("/v1/messages", 0) == 0 ? api_kind::anthropic : api_kind::openai;
}

std::string api_error_body(api_kind kind, const spark_error & error) {
    auto object = error_object(kind, error);
    const json body = kind == api_kind::anthropic ? json{{"type", "error"}, {"error", std::move(object)}} : json{{"error", std::move(object)}};
    return body.dump(-1, ' ', false, json::error_handler_t::replace);
}

void send_api_error(httplib::Response & response, api_kind kind, const spark_error & error) {
    const auto & entry = entry_for(error.code);
    const char * status_key = kind == api_kind::anthropic && entry.contains("anthropic_http") ? "anthropic_http" : "http";
    response.status = entry.value(status_key, 500);
    if (entry.contains("retry_after")) response.set_header("Retry-After", std::to_string(entry["retry_after"].get<int>()));
    response.set_content(api_error_body(kind, error), "application/json; charset=utf-8");
}

std::string sse_error_event(api_kind kind, const spark_error & error) {
    return (kind == api_kind::anthropic ? "event: error\ndata: " : "data: ") + api_error_body(kind, error) + "\n\n";
}

spark_error upstream_error(int status, const std::string & body) {
    const auto parsed = json::parse(body, nullptr, false);
    if (parsed.is_object() && parsed.contains("error")) return error_from(parsed["error"], status);
    return error_from(parsed.is_discarded() ? json(body.substr(0, 1000)) : parsed, status);
}

std::string translate_sse_event(api_kind kind, const std::string & event) {
    if (event.find("error") == std::string::npos) return event;
    std::string name, data;
    size_t position = 0;
    while (position < event.size()) {
        auto end = event.find('\n', position);
        if (end == std::string::npos) end = event.size();
        std::string line = event.substr(position, end - position);
        if (!line.empty() && line.back() == '\r') line.pop_back();
        const auto value = [&](size_t prefix) { return line.substr(line.size() > prefix && line[prefix] == ' ' ? prefix + 1 : prefix); };
        if (line.rfind("event:", 0) == 0) name = value(6);
        else if (line.rfind("data:", 0) == 0) data += value(5);
        position = end + 1;
    }
    const auto payload = json::parse(data, nullptr, false);
    if (!payload.is_object()) return event;
    if (kind == api_kind::anthropic) {
        // An event already in the Anthropic shape has "type": "error".
        if (name != "error" || payload.contains("error")) return event;
        return sse_error_event(kind, error_from(payload, code_field(payload)));
    }
    if (!payload.contains("error")) return event;
    const auto & error = payload["error"];
    return sse_error_event(kind, error_from(error, code_field(error)));
}
}
