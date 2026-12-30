// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The download check (SHA-256 of a file), quant names from file names, the maker of a model, and the protected
// account token.
#include "downloads.h"
#include "model-library.h"
#include <chrono>
#include <cstdio>
#include <cstdlib>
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

    // The maker is the owner of the original model on the model card, not the one who made the GGUF files.
    using json = nlohmann::ordered_json;
    CHECK(sparkmoe::download_maker(json{{"cardData", {{"base_model", "Qwen/Qwen3-4B"}}}}, "unsloth/Qwen3-4B-GGUF") == "Qwen");
    CHECK(sparkmoe::download_maker(json{{"cardData", {{"base_model", json::array({"google/gemma-3-4b-it", "x/y"})}}}}, "bartowski/gemma-GGUF") == "google");
    CHECK(sparkmoe::download_maker(json::object(), "SomeLab/Model-GGUF") == "SomeLab");
    CHECK(sparkmoe::download_maker(json{{"cardData", {{"base_model", "no-owner"}}}}, "SomeLab/Model-GGUF") == "SomeLab");
    CHECK(sparkmoe::download_maker(json{{"cardData", {{"base_model", "../evil/x"}}}}, "a/b") == "a");
    CHECK(sparkmoe::download_maker(json::object(), "bad name/x").empty());
    // What the files are another version of. A model that was trained further is a model of its own.
    CHECK(sparkmoe::quantized_from(json{{"tags", json::array({"gguf", 7, "base_model:Qwen/Qwen3-4B", "base_model:quantized:Qwen/Qwen3-4B"})}}) == "Qwen/Qwen3-4B");
    CHECK(sparkmoe::quantized_from(json{{"tags", json::array({"base_model:finetune:Qwen/Qwen3-4B"})}}).empty());
    CHECK(sparkmoe::quantized_from(json{{"tags", json::array({"base_model:quantized:../evil/x", "base_model:quantized:a/.."})}}).empty());
    CHECK(sparkmoe::quantized_from(json{{"tags", nullptr}}).empty() && sparkmoe::quantized_from(json::array()).empty());

    // The library reads the maker from the note of the folder, and the image of the maker next to the model.
    const auto model = folder / "Model-Q4_K_M.gguf";
    CHECK(sparkmoe::source_of_path(model).empty());
    CHECK(sparkmoe::maker_image_of(model).empty());
    { std::ofstream note(folder / ".spark-edge-source.json", std::ios::binary); note << R"({"repo":"a/b","maker":"SomeLab","relation":"quantized"})"; }
    CHECK(sparkmoe::source_of_path(model).at("maker") == "SomeLab");
    CHECK(sparkmoe::source_of_path(model).at("relation") == "quantized");
    { std::ofstream note(folder / ".spark-edge-source.json", std::ios::binary | std::ios::trunc); note << R"({"repo":"a/b","maker":"../x"})"; }
    CHECK(sparkmoe::source_of_path(model).empty());
    { std::ofstream image(folder / ".spark-edge-maker.webp", std::ios::binary); image << "RIFF0000WEBPVP8 "; }
    CHECK(sparkmoe::maker_image_of(model) == folder / ".spark-edge-maker.webp");
    { std::ofstream image(folder / ".spark-edge-maker.webp", std::ios::binary | std::ios::trunc); image << std::string(sparkmoe::maker_image_limit + 1, 'x'); }
    CHECK(sparkmoe::maker_image_of(model).empty());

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
    // A finished download does not stop a second one: the file is here, or it was deleted since. The folder of new downloads is
    // a file in this test, so they fail before they reach the network.
    {
        const auto data = folder / "state";
        std::filesystem::create_directories(data);
        const auto here = data / "here.gguf";
        const auto blocked = data / "blocked";
        { std::ofstream(here) << "x"; std::ofstream(blocked) << "x"; }
        const std::string address = "https://huggingface.co/owner/name/resolve/main/";
        const auto job = [&](int id, const std::string & file, const char * status, const std::filesystem::path & path) {
            return json{{"id", "download-" + std::to_string(id)}, {"url", address + file}, {"filename", file}, {"status", status}, {"path", path.u8string()}};
        };
        json jobs = json::array({job(1, "here.gguf", "completed", here), job(2, "gone.gguf", "completed", data / "gone.gguf"), job(3, "waits.gguf", "paused", {})});
        for (int id = 4; id <= 256; ++id) jobs.push_back(job(id, "old-" + std::to_string(id) + ".gguf", "completed", data / "gone.gguf"));
        { std::ofstream output(data / "downloads.json"); output << json{{"sequence", 256}, {"options", {{"directory", blocked.u8string()}}}, {"jobs", jobs}}.dump(); }
        sparkmoe::downloads downloads(data, [](const std::filesystem::path &) {});
        const auto known = downloads.dispatch("add", {{"url", address + "here.gguf"}});
        CHECK(known.value("here", "") == here.u8string());
        CHECK(known["jobs"].size() == 256);
        const auto again = downloads.dispatch("add", {{"url", address + "gone.gguf"}});
        CHECK(!again.contains("here"));
        CHECK(again["jobs"].size() == 256);
        CHECK(again["jobs"].back()["id"] == "download-257");
        CHECK(again["jobs"].back()["url"] == address + "gone.gguf");
        // a full list gives up its oldest finished download, and never one that waits
        const auto next = downloads.dispatch("add", {{"url", address + "new.gguf"}});
        CHECK(next["jobs"].size() == 256);
        CHECK(next["jobs"][0]["id"] == "download-3");
        bool twice = false;
        try { downloads.dispatch("add", {{"url", address + "waits.gguf"}}); } catch (const std::exception &) { twice = true; }
        CHECK(twice);
    }

    // Files that are deleted together: all of them, or none when one is in use.
    {
        const auto place = folder / "download-1";
        std::filesystem::create_directories(place);
        const auto first = place / "one.gguf", second = place / "two.gguf";
        { std::ofstream(first) << "1"; std::ofstream(second) << "2"; std::ofstream(place / ".spark-edge-source.json") << "{}"; std::ofstream(place / "one.gguf.etag") << "x"; }
        const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
        CHECK(std::abs(sparkmoe::files_added_ms({first, second}) - now) < 60000);
        CHECK(sparkmoe::files_added_ms({place / "none.gguf"}) == 0);
        // a copy of an old file came now
        std::filesystem::last_write_time(first, std::filesystem::file_time_type::clock::now() - std::chrono::hours(1000));
#if defined(_WIN32)
        CHECK(std::abs(sparkmoe::files_added_ms({first}) - now) < 60000);
        {
            std::ifstream reader(second);
            std::string name;
            try { sparkmoe::file_removal removal({first, second}); removal.commit(); } catch (const sparkmoe::file_in_use & problem) { name = problem.file; }
            CHECK(name == "two.gguf");
        }
#endif
        CHECK(std::filesystem::exists(first) && std::filesystem::exists(second));
        { sparkmoe::file_removal removal({first, second}); }
        CHECK(std::filesystem::exists(first) && std::filesystem::exists(second));
        std::filesystem::permissions(second, std::filesystem::perms::owner_write | std::filesystem::perms::group_write | std::filesystem::perms::others_write, std::filesystem::perm_options::remove);
        { sparkmoe::file_removal removal({first, second}); removal.commit(); }
        CHECK(!std::filesystem::exists(first) && !std::filesystem::exists(second));
        // the folder of a download goes with its last model, and one with anything else in it stays
        { std::ofstream(place / "notes.txt") << "mine"; }
        sparkmoe::remove_download_leftovers(place);
        CHECK(std::filesystem::exists(place / ".spark-edge-source.json") && std::filesystem::exists(place / "notes.txt"));
        std::filesystem::remove(place / "notes.txt");
        sparkmoe::remove_download_leftovers(place);
        CHECK(!std::filesystem::exists(place));
        std::filesystem::create_directories(place);
        sparkmoe::remove_download_leftovers(place);
        CHECK(std::filesystem::exists(place));
    }

    std::filesystem::remove_all(folder, error);
    if (failures) std::fprintf(stderr, "%d check(s) failed\n", failures);
    return failures ? 1 : 0;
}
