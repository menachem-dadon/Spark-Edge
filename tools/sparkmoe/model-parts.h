// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// Finds what a model of the library misses on Hugging Face: the file (mmproj) that adds sight or hearing, and the sampling values
// that its maker recommends.
#pragma once
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <filesystem>
#include <functional>
#include <map>
#include <mutex>
#include <set>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>
#include <nlohmann/json.hpp>

namespace sparkmoe {
using part_json = nlohmann::ordered_json;

// Reads at most this many bytes from the start of an address of Hugging Face. It throws not_there for an address that does not
// exist or that needs an account, and another error when the network failed.
using part_reader = std::function<std::string(const std::string & url, uint64_t limit)>;
struct not_there : std::runtime_error {
    using std::runtime_error::runtime_error;
};

// What to look for: {architecture, width, params, names, repo}, or null for a model that has its part, that is not for a chat, or
// whose architecture has no such part in this engine.
part_json part_wish(const part_json & model);

// Checks the start of an mmproj file against the width of a model: {vision, audio}, or null when the file does not fit. bytes is
// the size of the whole file. cut tells that the text ends before the header does.
part_json part_abilities(const std::string & start, uint64_t bytes, int64_t width, bool & cut);

// {url, file, sha256, size_bytes, vision, audio, repo}, or null when Hugging Face has no part that fits.
part_json find_part(const part_json & wish, const part_reader & read);

// What to look for: {names, repo, base_repos, architecture, params}, or null for a model that needs no search: it is not for a
// chat, its file has the values, or this program knows them.
part_json values_wish(const part_json & model);

// The sampling values that the maker published with the model (generation_config.json): {repo, values}, or null.
part_json find_values(const part_json & wish, const part_reader & read);

// What Hugging Face has for the models of the library: parts and recommended sampling values. Several searches run at the same
// time. The answers stay on the disk by the file and not by its place, so a model is searched once, also after it moves.
class model_parts {
public:
    model_parts(std::filesystem::path file, part_reader read);
    ~model_parts();
    model_parts(const model_parts &) = delete;
    model_parts & operator=(const model_parts &) = delete;
    // The part that is known for the model now, or null.
    part_json known(const part_json & model) const;
    // {source, repo, values}: the sampling values that the maker recommends, or null. source is "file", "list" or "hub".
    part_json values(const part_json & model) const;
    // Starts a search for every model of the list that misses an answer. A model with "shared_folder" gets no part, as an mmproj
    // joins every model of its folder. A search that failed waits longer after each failure, and now ends that wait. Returns how
    // many searches wait or run.
    size_t search(const part_json & models, bool now = false);
    // Forgets the answers for one model and searches again.
    size_t search_again(const part_json & model);
    size_t searching() const;
    bool searching(const part_json & model) const;
    // When a search that failed is due, in Unix seconds, or 0.
    int64_t retry_at() const;
    void wait() const;
    void stop();
private:
    struct answer {
        int64_t checked = 0;
        // A search that found nothing is an answer too: it has a null.
        bool has_part = false, has_values = false;
        part_json part, values;
    };
    struct task {
        std::string key;
        part_json part, values;
    };
    struct failure {
        int count = 0;
        int64_t next = 0;
    };
    bool queue_locked(const part_json & model, bool now);
    void start_locked();
    void work();
    void save_locked();
    std::filesystem::path file_;
    part_reader read_;
    mutable std::mutex mutex_;
    mutable std::condition_variable idle_;
    std::map<std::string, answer> answers_;
    std::map<std::string, failure> failed_;
    std::deque<task> waiting_;
    std::set<std::string> running_;
    std::vector<std::thread> workers_;
    size_t active_ = 0;
    bool stopping_ = false;
};
}
