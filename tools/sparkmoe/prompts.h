// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "conversations.h"

namespace sparkmoe {
// The prompt library of the new UI: texts that the user writes once and puts in the message box with "/" and a shortcut.
// One JSON file. Each prompt has a revision against overwrites from another window, as conversations have.
// A refused request throws conversation_error, with the HTTP status and a message for the user.
class prompt_store {
public:
    explicit prompt_store(const std::filesystem::path & data);
    ~prompt_store();

    // {prompts, revision, examples}, newest first. examples: the examples of the window are not here yet (add_examples).
    nlohmann::ordered_json list() const;
    // The examples, in the language of the window that asks first. They come in once, so a deleted example stays deleted.
    nlohmann::ordered_json add_examples(const nlohmann::ordered_json & prompts);
    // A new prompt. One that comes back after a deletion brings its id and its time.
    nlohmann::ordered_json create(const nlohmann::ordered_json & prompt);
    // revision must be the one the window read, or the save is refused (409).
    nlohmann::ordered_json save(const std::string & id, const nlohmann::ordered_json & prompt, int64_t revision);
    void remove(const std::string & id);

    // Grows by one on every change, so a window can tell that its list is out of date.
    int64_t revision() const;

    static constexpr size_t max_prompts = 1000;
    static constexpr size_t max_text_bytes = 256 * 1024;

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
