// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The depth of thinking that was saved for a model: what it is for each kind of chat template, and what a request says for it.
#include "reasoning-depth.h"

#include <cstdio>
#include <fstream>
#include <iterator>
#include <stdexcept>
#include <string>

using sparkmoe::depth_json;

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

static std::string read(const std::string & path) {
    std::ifstream input(path, std::ios::binary);
    if (!input) throw std::runtime_error("cannot read " + path);
    return {std::istreambuf_iterator<char>(input), std::istreambuf_iterator<char>()};
}

static depth_json thinking_of(const std::string & name) {
    return sparkmoe::template_thinking(read(std::string(SPARKMOE_TEMPLATES) + "/" + name));
}

int main() {
    const auto file = depth_json::parse(read(std::string(SPARKMOE_TESTS) + "/reasoning-cases.json"));
    for (const auto & row : file["cases"]) {
        const auto & caps = file["models"][row["model"].get<std::string>()];
        const auto own = row.value("own", depth_json::object()), general = row.value("general", depth_json::object());
        const auto saved = row["saved"].get<std::string>();
        const auto level = sparkmoe::model_level(caps, own, saved);
        depth_json body = depth_json::object();
        const bool added = sparkmoe::add_saved_depth(body, false, caps, own, general, saved);
        if (level != row["level"] || nlohmann::json(body) != nlohmann::json(row["body"]) || added == level.empty()) {
            std::fprintf(stderr, "%s\n  gave \"%s\" and %s\n", row.dump().c_str(), level.c_str(), body.dump().c_str());
            ++failures;
        }
    }

    const auto & caps = file["models"]["switch"];
    const auto & levels = file["models"]["three"];
    const depth_json none = depth_json::object();
    // the words of a request win over the saved depth, in each protocol
    for (const char * text : {R"({"reasoning_effort":"low"})", R"({"thinking_budget_tokens":5})", R"({"reasoning_budget_tokens":5})", R"({"chat_template_kwargs":{"enable_thinking":false}})",
            R"({"chat_template_kwargs":{"reasoning_effort":"low"}})", R"({"reasoning":{"effort":"low"}})", R"({"output_config":{"effort":"low"}})", R"({"thinking":{"type":"enabled","budget_tokens":5}})",
            R"({"thinking":{"type":"disabled"}})", R"({"extra_params":{"thinking_budget_tokens":5}})"}) {
        const auto before = depth_json::parse(text);
        auto body = before;
        CHECK(!sparkmoe::add_saved_depth(body, false, caps, none, none, "high"));
        CHECK(body == before);
    }
    // these say nothing about the depth, and the other template values stay
    for (const char * text : {R"({"reasoning_effort":null})", R"({"reasoning":{"summary":"auto"}})", R"({"thinking":{"type":"adaptive"}})", R"({"chat_template_kwargs":{"name":1}})"}) {
        auto body = depth_json::parse(text);
        CHECK(sparkmoe::add_saved_depth(body, false, caps, none, none, "low"));
        CHECK(body["thinking_budget_tokens"] == 512 && body["chat_template_kwargs"]["enable_thinking"] == true);
        if (std::string(text).find("name") != std::string::npos) CHECK(body["chat_template_kwargs"]["name"] == 1);
    }
    // nothing was saved
    for (const char * saved : {"", "default"}) {
        depth_json body = none;
        CHECK(!sparkmoe::add_saved_depth(body, false, caps, none, none, saved) && body.empty());
    }
    // the Messages protocol has fields of its own, and the engine reads only those
    {
        depth_json body = none;
        CHECK(sparkmoe::add_saved_depth(body, true, caps, none, none, "high"));
        CHECK(body.dump() == R"({"chat_template_kwargs":{"enable_thinking":true},"thinking":{"type":"enabled","budget_tokens":8192}})");
        body = none;
        CHECK(sparkmoe::add_saved_depth(body, true, caps, none, none, "max"));
        CHECK(body.dump() == R"({"chat_template_kwargs":{"enable_thinking":true}})");
        body = none;
        CHECK(sparkmoe::add_saved_depth(body, true, levels, none, none, "high"));
        CHECK(body.dump() == R"({"output_config":{"effort":"high"}})");
    }

    // what the engine says about the templates of real models
    const auto qwen = thinking_of("Qwen-Qwen3-0.6B.jinja"), oss = thinking_of("openai-gpt-oss-120b.jinja"), gemma = thinking_of("google-gemma-2-2b-it.jinja");
    CHECK(qwen["supports_thinking"] == true && qwen["supports_thinking_toggle"] == true && qwen["reasoning_effort_levels"].empty());
    CHECK(sparkmoe::model_level(qwen, none, "high") == "high");
    CHECK(oss["reasoning_effort_levels"].size() >= 3);
    // this template takes every name, so each level is one of its own, and "none" turns the thinking off
    for (const auto & level : oss["reasoning_effort_levels"]) CHECK(sparkmoe::model_level(oss, none, level.get<std::string>()) == (level == "none" ? "off" : level.get<std::string>()));
    CHECK(sparkmoe::model_level(gemma, none, "high").empty());
    CHECK(sparkmoe::template_thinking("")["supports_thinking"] == false);
    bool refused = false;
    try { sparkmoe::template_thinking("{% if %}{{"); } catch (const std::exception &) { refused = true; }
    CHECK(refused);

    CHECK(sparkmoe::valid_level("xhigh") && sparkmoe::valid_level("no_think") && !sparkmoe::valid_level("") && !sparkmoe::valid_level("a\nb") && !sparkmoe::valid_level(std::string(65, 'a')));

    if (failures) { std::fprintf(stderr, "%d checks failed\n", failures); return 1; }
    std::printf("all checks passed\n");
    return 0;
}
