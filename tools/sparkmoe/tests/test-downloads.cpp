// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The download check (SHA-256 of a file), quant names from file names, and the protected account token.
#include "downloads.h"
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

int main() {
    const auto folder = std::filesystem::temp_directory_path() / "spark-edge-test-downloads";
    std::filesystem::create_directories(folder);
    const auto file = folder / "sample.bin";
    {
        std::ofstream output(file, std::ios::binary);
        output << "abc";
    }
    CHECK(sparkmoe::file_sha256(file) == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    {
        std::ofstream output(file, std::ios::binary | std::ios::trunc);
    }
    CHECK(sparkmoe::file_sha256(file) == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    // 40 MiB of zeros: progress is reported, and a stop request gives an empty result.
    {
        std::ofstream output(file, std::ios::binary | std::ios::trunc);
        const std::string block(1 << 20, '\0');
        for (int i = 0; i < 40; ++i) output << block;
    }
    uint64_t last = 0;
    int calls = 0;
    const auto full = sparkmoe::file_sha256(file, [&](uint64_t bytes) { last = bytes; ++calls; return true; });
    CHECK(full.size() == 64);
    CHECK(last == 40ull << 20);
    CHECK(calls >= 2);
    CHECK(sparkmoe::file_sha256(file, [](uint64_t) { return false; }).empty());
    bool missing = false;
    try { sparkmoe::file_sha256(folder / "missing.bin"); } catch (const std::exception &) { missing = true; }
    CHECK(missing);

    CHECK(sparkmoe::quant_label("Qwen3-30B-A3B-Q4_K_M.gguf") == "Q4_K_M");
    CHECK(sparkmoe::quant_label("Qwen3.5-35B-A3B-UD-IQ4_NL.gguf") == "UD-IQ4_NL");
    CHECK(sparkmoe::quant_label("gemma-3-12b-it-q8_0.gguf") == "Q8_0");
    CHECK(sparkmoe::quant_label("model-BF16-00001-of-00003.gguf") == "BF16");
    CHECK(sparkmoe::quant_label("Q4_K_M/model-Q4_K_M-00001-of-00002.gguf") == "Q4_K_M");
    CHECK(sparkmoe::quant_label("DeepSeek-IQ2_XXS.gguf") == "IQ2_XXS");
    CHECK(sparkmoe::quant_label("mmproj-model-f16.gguf") == "F16");
    CHECK(sparkmoe::quant_label("plain-model.gguf").empty());

#if defined(_WIN32)
    const std::string secret = "hf_TestTokenValue0123456789";
    const auto sealed = sparkmoe::protect_secret(secret);
    CHECK(!sealed.empty());
    CHECK(sealed.find(secret) == std::string::npos);
    CHECK(sparkmoe::unprotect_secret(sealed) == secret);
    bool rejected = false;
    try { sparkmoe::unprotect_secret("not a protected value"); } catch (const std::exception &) { rejected = true; }
    CHECK(rejected);
#endif

    std::error_code error;
    std::filesystem::remove_all(folder, error);
    if (failures) std::fprintf(stderr, "%d check(s) failed\n", failures);
    return failures ? 1 : 0;
}
