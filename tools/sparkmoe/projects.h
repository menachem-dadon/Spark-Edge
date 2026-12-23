// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "conversations.h"

namespace sparkmoe {
// The projects of the new UI: conversations about one subject, with the same instructions, files and model.
// A conversation keeps the id of its project; the project does not list its conversations.
// One JSON file per project. Of each file only its name and its text are kept, as this is all that the model gets.
// A refused request throws conversation_error, with the HTTP status and a message for the user.
class project_store {
public:
    explicit project_store(const std::filesystem::path & data);
    ~project_store();

    // {projects, revision}, by the time they were created, newest last. The files come without their text: chars tells how long it is.
    nlohmann::ordered_json list() const;
    bool has(const std::string & id) const;
    // One project, with the text of its files.
    nlohmann::ordered_json get(const std::string & id) const;
    // A new project. One from a backup brings its id, its times and its files.
    nlohmann::ordered_json create(const nlohmann::ordered_json & project);
    // Changes the name, the instructions or the model. revision must be the one the window read, or the save is refused (409).
    nlohmann::ordered_json update(const std::string & id, const nlohmann::ordered_json & changes, int64_t revision);
    // Files come and go one at a time, so two windows that add files never lose one.
    nlohmann::ordered_json add_file(const std::string & id, const nlohmann::ordered_json & file);
    nlohmann::ordered_json remove_file(const std::string & id, const std::string & file);
    void remove(const std::string & id);
    // Every project with the text of its files, for the backup.
    std::vector<nlohmann::ordered_json> all() const;

    // Grows by one on every change, so a window can tell that its list is out of date.
    int64_t revision() const;

    static constexpr size_t max_projects = 500;
    static constexpr size_t max_files = 200;
    static constexpr size_t max_instructions_bytes = 256 * 1024;
    static constexpr size_t max_project_bytes = 32ull * 1024 * 1024;

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
