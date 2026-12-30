// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <string>
#include <nlohmann/json.hpp>

namespace sparkmoe {
void https_download(const std::string & url, const std::function<void(const char *, size_t)> & consume);

// Reads a file from the given byte on. start gets the byte that the answer really begins at (0 when the server sends the
// whole file again), and body returns false to stop.
void https_read(const std::string & url, uint64_t offset, const std::function<void(uint64_t)> & start, const std::function<bool(const char *, size_t)> & body);

// The SHA-256 of a file as lowercase hex. progress gets the bytes read so far; it returns false to stop,
// and then the result is empty.
std::string file_sha256(const std::filesystem::path & path, const std::function<bool(uint64_t)> & progress = {});

// The quantization name in a GGUF file name, such as Q4_K_M or UD-IQ4_NL, or an empty string.
std::string quant_label(const std::string & filename);

// The maker of the model of a Hugging Face repository: the owner of base_model on the model card (model is the answer
// of /api/models/<repo>), else the owner of the repository. Empty when neither is a valid account name.
std::string download_maker(const nlohmann::ordered_json & model, const std::string & repo);
// The model that the files of a repository are another version of, as Hugging Face found it: "Qwen/Qwen3-4B". Empty when the
// repository has a model of its own, also one that was trained further.
std::string quantized_from(const nlohmann::ordered_json & model);

// Encrypts a secret for the current Windows user (DPAPI), and decrypts it.
std::string protect_secret(const std::string & value);
std::string unprotect_secret(const std::string & value);

class downloads {
public:
    downloads(const std::filesystem::path & data, std::function<void(const std::filesystem::path &)> imported);
    ~downloads();
    nlohmann::ordered_json dispatch(const std::string & action, const nlohmann::ordered_json & input);
    // Downloads a part of a model that is already here (model-parts.h), into the folder of the model.
    void add_part(const nlohmann::ordered_json & part, const std::filesystem::path & model);
    // Reads at most this many bytes from the start of an address of Hugging Face, with the account of the user (part_reader).
    std::string read(const std::string & url, uint64_t limit);
    // Whether the user lets this program go to Hugging Face.
    bool connected() const;
private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
