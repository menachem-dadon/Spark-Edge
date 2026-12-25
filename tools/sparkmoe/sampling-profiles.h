// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "conversations.h"

namespace sparkmoe {
// Named sets of sampling values for the chat. Two kinds, in one JSON file:
// - A profile of the user: {id, name, values, created_at, revision}. A setting that it does not name keeps the value of the engine.
// - What the user saved for one model, by the key of its file (model_key): {own, name, values, revision}. With own false the values
//   are changes over the ones that the maker recommends, so removing the record brings those back. With own true the user made the
//   profile of the model, and nothing that comes later replaces it.
// Each one has a revision against overwrites from another window, as prompts have. A refused request throws conversation_error.
class sampling_profile_store {
public:
    explicit sampling_profile_store(const std::filesystem::path & data);
    ~sampling_profile_store();

    // {profiles, models: {key: record}, revision}, profiles in the order of their names.
    nlohmann::ordered_json list() const;
    // A new profile. One that comes back after a deletion brings its id and its time.
    nlohmann::ordered_json create(const nlohmann::ordered_json & profile);
    // revision must be the one the window read, or the save is refused (409).
    nlohmann::ordered_json save(const std::string & id, const nlohmann::ordered_json & profile, int64_t revision);
    void remove(const std::string & id);
    // revision is 0 for a model that has no record yet. A null record removes it.
    nlohmann::ordered_json save_model(const std::string & key, const nlohmann::ordered_json & record, int64_t revision);

    // Grows by one on every change, so a window can tell that its list is out of date.
    int64_t revision() const;

    static constexpr size_t max_profiles = 500;

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
