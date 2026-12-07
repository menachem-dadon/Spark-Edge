// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// Error envelopes and translation of llama-server errors, including cases the contract tests cannot produce: busy statuses and error events in the middle of a stream.
#include "api-errors.h"
#include <cstdio>
#include <string>

using sparkmoe::api_kind;
using json = nlohmann::ordered_json;

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

static json event_data(const std::string & event) {
    const auto start = event.find("data: ");
    return start == std::string::npos ? json() : json::parse(event.substr(start + 6), nullptr, false);
}

int main() {
    const auto exceeded = sparkmoe::upstream_error(400,
        R"({"error":{"code":400,"message":"request exceeds the context","type":"exceed_context_size_error","n_prompt_tokens":300,"n_ctx":256}})");
    CHECK(exceeded.code == "SE-CTX-EXCEEDED");
    CHECK(std::string(exceeded.what()) == "prompt is too long: 300 tokens > 256 maximum");
    const auto openai = json::parse(sparkmoe::api_error_body(api_kind::openai, exceeded));
    CHECK(openai["error"]["type"] == "invalid_request_error" && openai["error"]["code"] == "context_length_exceeded");
    CHECK(openai["error"]["n_ctx"] == 256 && openai["error"]["spark_edge_code"] == "SE-CTX-EXCEEDED");

    httplib::Response starting;
    sparkmoe::send_api_error(starting, api_kind::openai, sparkmoe::spark_error("SE-ENGINE-STARTING"));
    CHECK(starting.status == 503 && starting.get_header_value("Retry-After") == "5");
    httplib::Response overloaded;
    sparkmoe::send_api_error(overloaded, api_kind::anthropic, sparkmoe::spark_error("SE-ENGINE-STARTING"));
    const auto anthropic = json::parse(overloaded.body);
    CHECK(overloaded.status == 529 && anthropic["type"] == "error" && anthropic["error"]["type"] == "overloaded_error");

    CHECK(sparkmoe::upstream_error(500, R"({"error":{"code":500,"message":"model name=m failed to load","type":"server_error"}})").code == "SE-LOAD-FAILED");
    CHECK(sparkmoe::upstream_error(503, R"({"error":{"code":503,"message":"Loading model","type":"unavailable_error"}})").code == "SE-BUSY-UNAVAILABLE");
    const auto gateway = sparkmoe::upstream_error(502, "Bad Gateway");
    CHECK(gateway.code == "SE-ENGINE-ERROR" && std::string(gateway.what()) == "Bad Gateway");

    const auto not_found = sparkmoe::spark_error("SE-REQ-MODEL-NOT-FOUND", json{{"model", "m"}});
    CHECK(std::string(not_found.what()) == "The model 'm' is not in the Spark Edge library.");
    CHECK(std::string(sparkmoe::spark_error("SE-CTX-EXCEEDED").what()) == "prompt is too long: {n_prompt_tokens} tokens > {n_ctx} maximum");

    const std::string delta = "event: content_block_delta\ndata: {\"type\":\"content_block_delta\",\"delta\":{\"text\":\"an error\"}}\n\n";
    CHECK(sparkmoe::translate_sse_event(api_kind::anthropic, delta) == delta);
    const auto anthropic_event = sparkmoe::translate_sse_event(api_kind::anthropic,
        "event: error\ndata: {\"code\":500,\"message\":\"decode failed\",\"type\":\"server_error\"}\n\n");
    CHECK(anthropic_event.rfind("event: error\n", 0) == 0);
    const auto anthropic_data = event_data(anthropic_event);
    CHECK(anthropic_data["type"] == "error" && anthropic_data["error"]["type"] == "api_error" && anthropic_data["error"]["message"] == "decode failed");
    CHECK(sparkmoe::translate_sse_event(api_kind::anthropic, anthropic_event) == anthropic_event);

    const std::string chunk = "data: {\"choices\":[{\"delta\":{\"content\":\"error\"}}]}\n\n";
    CHECK(sparkmoe::translate_sse_event(api_kind::openai, chunk) == chunk);
    const auto openai_event = sparkmoe::translate_sse_event(api_kind::openai,
        "data: {\"error\":{\"code\":400,\"message\":\"m\",\"type\":\"exceed_context_size_error\",\"n_prompt_tokens\":9,\"n_ctx\":8}}\n\n");
    CHECK(event_data(openai_event)["error"]["code"] == "context_length_exceeded");
    const auto crashed = sparkmoe::sse_error_event(api_kind::openai, sparkmoe::spark_error("SE-ENGINE-CRASHED"));
    CHECK(crashed.rfind("data: {\"error\":", 0) == 0 && crashed.size() > 2 && crashed.substr(crashed.size() - 2) == "\n\n");

    if (failures) {
        std::fprintf(stderr, "%d checks failed\n", failures);
        return 1;
    }
    std::puts("api errors: ok");
    return 0;
}
