// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// Finds the file (mmproj) that adds sight or hearing to a model that is here without it, on Hugging Face.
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

// The parts of all the models of the library. Several searches run at the same time, and the answers stay on the disk, so the
// next start asks only for what is new.
class model_parts {
public:
    // release is the version of this program: a new one can know parts that the old one did not.
    model_parts(std::filesystem::path file, std::string release, part_reader read);
    ~model_parts();
    model_parts(const model_parts &) = delete;
    model_parts & operator=(const model_parts &) = delete;
    // The part that is known for the model now, or null.
    part_json known(const part_json & model) const;
    // Starts a search for every model of the list that has no fresh answer. Returns how many searches wait or run.
    size_t search(const part_json & models);
    size_t searching() const;
    void wait() const;
    void stop();
private:
    struct answer {
        int64_t checked = 0;
        std::string release;
        part_json part;
    };
    struct task {
        std::string key;
        part_json wish;
    };
    static std::string key_of(const part_json & model);
    void work();
    void save_locked();
    std::filesystem::path file_;
    std::string release_;
    part_reader read_;
    mutable std::mutex mutex_;
    mutable std::condition_variable idle_;
    std::map<std::string, answer> answers_;
    std::map<std::string, int64_t> failed_;
    std::deque<task> waiting_;
    std::set<std::string> running_;
    std::vector<std::thread> workers_;
    size_t active_ = 0;
    bool stopping_ = false;
};
}
