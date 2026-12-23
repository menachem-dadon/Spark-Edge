// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

namespace sparkmoe {
// A refused request: the HTTP status, a code that the window has a text for, and a message in English.
class voice_error : public std::runtime_error {
public:
    voice_error(int status, const std::string & code, const std::string & message) : std::runtime_error(message), status(status), code(code) {}
    const int status;
    const std::string code;
};

struct voice_file {
    std::string name, url, sha256;
    uint64_t size;
};

struct voice_model {
    std::string id, name, family;
    // Empty: many languages.
    std::vector<std::string> languages;
    std::string credit, license, page;
    std::vector<voice_file> files;
    uint64_t size() const;
};

// The speech models that Spark Edge offers. Every file has a fixed revision and hash.
const std::vector<voice_model> & voice_catalog();

// Speech to text on this computer: the speech models (download, remove), and the helper process that runs one of them.
class voice_center {
public:
    struct options {
        // The models are in a folder of their own for each one.
        std::filesystem::path folder;
        // The helper program and its first arguments. Empty: this build has no speech recognition.
        std::vector<std::string> helper;
        std::vector<voice_model> catalog = voice_catalog();
        int idle_seconds = 300;
        std::function<uint64_t()> free_memory;
        std::function<void(const std::string &)> log;
        // Reads a file from the given byte on: start gets the byte that the answer begins at, and body returns false to stop.
        std::function<void(const std::string & url, uint64_t offset, const std::function<void(uint64_t)> & start, const std::function<bool(const char *, size_t)> & body)> fetch;
    };
    explicit voice_center(options settings);
    ~voice_center();

    // {available, loaded, models: [{id, name, languages, size_bytes, installed, downloading, downloaded_bytes, error, ...}]}
    nlohmann::ordered_json status() const;
    // Starts a download, or goes on with one that stopped in the middle.
    void download(const std::string & id);
    // Stops a download and deletes what came in.
    void cancel(const std::string & id);
    void remove(const std::string & id);
    // Loads a model, so the first recording does not wait for it.
    void prepare(const std::string & id);
    // {text, language, model, ms}. wav: one channel of 16 bits at 16000 Hz. language: two letters, or empty to let the model find it.
    nlohmann::ordered_json transcribe(const std::string & id, const std::string & wav, const std::string & language);
    // Ends the helper process and gives its memory back.
    void unload();

    static constexpr int longest_seconds = 10 * 60;

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
