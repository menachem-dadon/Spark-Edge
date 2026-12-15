// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#pragma once

#include <filesystem>
#include <functional>
#include <stdexcept>
#include <string>
#include <nlohmann/json.hpp>

namespace sparkmoe {

struct connection_context {
    std::filesystem::path data_directory;
    nlohmann::ordered_json models = nlohmann::ordered_json::array();
    std::string api_base_url = "http://127.0.0.1:18080/v1";
    // The local credential of a connector. Called only when an agent needs it, and never part of an answer to the UI.
    std::function<std::string(const std::string & connector)> credential;
    // Model ID for background requests (titles, summaries); empty without a background model.
    std::string background_model;
    // Starts loading the model. It does not wait: the first request waits for the load.
    std::function<void(const std::string &)> start_model;
};

// A refusal that the UI explains in the user's language by its code.
struct connection_error : std::runtime_error {
    connection_error(std::string code, const std::string & message) : std::runtime_error(message), code(std::move(code)) {}
    std::string code;
};

// The shown name of a connector, such as "Claude Code".
std::string connector_name(const std::string & id);
// The API that a connector uses: chat, responses or messages. Throws for an unknown connector.
std::string connector_protocol(const std::string & id);

nlohmann::ordered_json connections_dispatch(const std::string & action,
    const nlohmann::ordered_json & input, const connection_context & context);

}
