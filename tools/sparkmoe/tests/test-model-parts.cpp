// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The search for the part (mmproj) of a model that is here without it, with an imitation of Hugging Face.
#include "model-parts.h"
#include "model-library.h"
#include "ggml.h"
#include "gguf.h"
#include <atomic>
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <map>
#include <mutex>
#include <string>
#include <thread>

using json = nlohmann::ordered_json;
static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

struct mmproj {
    std::string architecture = "clip", type = "gemma3";
    uint32_t width = 2560;
    bool vision = true, audio = false;
    // MiniCPM-V has its width only in the shape of a tensor.
    int64_t resampler = 0;
    std::string padding;
};

// The start of an mmproj file, up to its first tensor data, and how many bytes the whole file has.
static std::pair<std::string, uint64_t> header(const mmproj & file) {
    const ggml_init_params memory{ggml_tensor_overhead() * 4, nullptr, true};
    ggml_context * tensors = ggml_init(memory);
    gguf_context * gguf = gguf_init_empty();
    gguf_set_val_str(gguf, "general.architecture", file.architecture.c_str());
    gguf_set_val_str(gguf, "clip.projector_type", file.type.c_str());
    if (!file.padding.empty()) gguf_set_val_str(gguf, "general.description", file.padding.c_str());
    if (file.vision) {
        gguf_set_val_bool(gguf, "clip.has_vision_encoder", true);
        gguf_set_val_u32(gguf, "clip.vision.projection_dim", file.width);
    }
    if (file.audio) {
        gguf_set_val_bool(gguf, "clip.has_audio_encoder", true);
        gguf_set_val_u32(gguf, "clip.audio.projection_dim", file.width);
    }
    ggml_tensor * tensor = file.resampler ? ggml_new_tensor_2d(tensors, GGML_TYPE_F32, 8, file.resampler) : ggml_new_tensor_1d(tensors, GGML_TYPE_F32, 1024);
    ggml_set_name(tensor, file.resampler ? "resampler.proj.weight" : "v.position_embd.weight");
    gguf_add_tensor(gguf, tensor);
    std::string data(gguf_get_meta_size(gguf), '\0');
    gguf_get_meta_data(gguf, data.data());
    const uint64_t bytes = data.size() + ggml_nbytes(tensor);
    gguf_free(gguf);
    ggml_free(tensors);
    return {data, bytes};
}

// Hugging Face with a few repositories. It counts the requests, and how many were open at the same time.
struct hub {
    struct repo {
        std::string architecture = "gemma3";
        uint64_t total = 3880000000;
        std::vector<std::string> bases;
        std::map<std::string, mmproj> parts;
        bool gated = false, hashes = true, half = false;
    };
    std::map<std::string, repo> repos;
    std::atomic<int> requests{0}, open{0}, most{0};
    std::atomic<bool> broken{false};
    std::chrono::milliseconds pause{0};
    std::mutex mutex;
    std::vector<std::string> asked;

    json row(const std::string & id, bool blobs) const {
        const auto & entry = repos.at(id);
        json files = json::array({{{"rfilename", "README.md"}}, {{"rfilename", "Model-Q4_K_M.gguf"}}});
        for (const auto & [name, part] : entry.parts) {
            json file = {{"rfilename", name}};
            if (blobs) {
                file["size"] = header(part).second / (entry.half ? 2 : 1);
                if (entry.hashes) file["lfs"] = {{"sha256", std::string(64, 'a')}};
            }
            files.push_back(file);
        }
        json base = json::array();
        for (const auto & name : entry.bases) base.push_back(name);
        return {{"id", id}, {"sha", std::string(40, 'b')}, {"gated", entry.gated ? json("manual") : json(false)}, {"siblings", files},
            {"gguf", {{"architecture", entry.architecture}, {"total", entry.total}}}, {"cardData", {{"base_model", base}}}};
    }

    std::string answer(const std::string & url, uint64_t limit) {
        if (broken) throw std::runtime_error("no network");
        const std::string api = "https://huggingface.co/api/models", site = "https://huggingface.co/";
        if (url.rfind(api + "?", 0) == 0) {
            CHECK(url.find("limit=20") != std::string::npos && url.find("sort=downloads") != std::string::npos);
            json rows = json::array();
            const std::string by_base = "base_model:quantized:";
            const auto base = url.find(by_base), search = url.find("search=");
            for (const auto & [id, entry] : repos) {
                if (base != std::string::npos) {
                    const auto from = base + by_base.size();
                    const auto wanted = url.substr(from, url.find('&', from) - from);
                    if (std::find(entry.bases.begin(), entry.bases.end(), wanted) == entry.bases.end()) continue;
                } else {
                    const auto wanted = url.substr(search + 7, url.find('&', search) - search - 7);
                    if (id.find(wanted) == std::string::npos) continue;
                }
                rows.push_back(row(id, false));
            }
            return rows.dump();
        }
        if (url.rfind(api + "/", 0) == 0) {
            const auto id = url.substr(api.size() + 1, url.find('?') - api.size() - 1);
            if (!repos.count(id)) throw sparkmoe::not_there("404");
            return row(id, url.find("blobs=true") != std::string::npos).dump();
        }
        const auto place = url.find("/resolve/" + std::string(40, 'b') + "/");
        CHECK(place != std::string::npos);
        return header(repos.at(url.substr(site.size(), place - site.size())).parts.at(url.substr(place + 50))).first.substr(0, limit);
    }

    sparkmoe::part_reader reader() {
        return [this](const std::string & url, uint64_t limit) {
            ++requests;
            const int now = ++open;
            { std::lock_guard<std::mutex> lock(mutex); asked.push_back(url); most = std::max<int>(most, now); }
            std::this_thread::sleep_for(pause);
            struct done { std::atomic<int> & open; ~done() { --open; } } done{open};
            return answer(url, limit);
        };
    }
};

static json model(const std::string & file, const std::string & architecture = "gemma3", int64_t width = 2560, uint64_t params = 3880000000) {
    return {{"path", "C:/models/" + file + "/" + file + ".gguf"}, {"size_bytes", 1000}, {"mmproj", ""},
        {"metadata", {{"architecture", architecture}, {"embedding_length", width}, {"params", params}, {"name", nullptr}}}};
}

static void abilities() {
    bool cut = false;
    const auto check = [&](const mmproj & file, int64_t width = 2560) {
        const auto [data, bytes] = header(file);
        return sparkmoe::part_abilities(data, bytes, width, cut);
    };
    CHECK(check({}) == json({{"vision", true}, {"audio", false}}));
    CHECK(check({"clip", "qwen2.5o", 2560, true, true}) == json({{"vision", true}, {"audio", true}}));
    CHECK(check({"clip", "ultravox", 2560, false, true}) == json({{"vision", false}, {"audio", true}}));
    // Of a model with another width, of another kind of file, of a type that this engine does not have, and with nothing in it.
    CHECK(check({}, 1152).is_null() && !cut);
    CHECK(check({"llama"}).is_null());
    CHECK(check({"clip", "from_the_future"}).is_null());
    CHECK(check({"clip", "gemma3", 2560, false, false}).is_null());
    CHECK(check({"clip", "resampler", 0, true, false, 2560}) == json({{"vision", true}, {"audio", false}}));
    CHECK(check({"clip", "resampler", 0, true, false, 4096}).is_null());
    const auto [data, bytes] = header({});
    CHECK(sparkmoe::part_abilities(data.substr(0, data.size() / 2), bytes, 2560, cut).is_null() && cut);
    // The file on the server is shorter than its tensors.
    CHECK(sparkmoe::part_abilities(data, bytes - 100, 2560, cut).is_null() && !cut);
    CHECK(sparkmoe::part_abilities("<html>not found</html>", 100, 2560, cut).is_null() && !cut);
    CHECK(sparkmoe::part_abilities("", 0, 2560, cut).is_null() && !cut);
}

static void wishes() {
    auto wish = sparkmoe::part_wish(model("gemma-3-4b-it-UD-Q4_K_XL"));
    CHECK(wish["names"] == json::array({"gemma-3-4b-it"}) && wish["width"] == 2560 && wish["repo"] == "");
    CHECK(sparkmoe::part_wish(model("Qwen3-VL-4B-Instruct.i1-Q4_K_M", "qwen3vl"))["names"] == json::array({"Qwen3-VL-4B-Instruct"}));
    auto named = model("model-f16");
    CHECK(sparkmoe::part_wish(named).is_null());
    named["metadata"]["name"] = "Gemma 3 4b It";
    CHECK(sparkmoe::part_wish(named)["names"] == json::array({"Gemma 3 4b It"}));
    // It has its part, the engine has none for it, it guesses ahead for another model, or it compares texts.
    auto other = model("gemma-3-4b-it");
    other["mmproj"] = "C:/models/mmproj.gguf";
    CHECK(sparkmoe::part_wish(other).is_null());
    CHECK(sparkmoe::part_wish(model("Falcon-7B", "falcon")).is_null());
    CHECK(sparkmoe::part_wish(model("Qwen3.8-27B-DFlash2", "dflash")).is_null());
    other = model("Qwen3-Embedding-4B", "qwen3");
    other["metadata"]["pooling_type"] = 3;
    CHECK(sparkmoe::part_wish(other).is_null());
    other = {{"path", "C:/models/broken.gguf"}, {"metadata", json::object()}};
    CHECK(sparkmoe::part_wish(other).is_null());
}

static json find(hub & site, const json & model) {
    return sparkmoe::find_part(sparkmoe::part_wish(model), site.reader());
}

static void searches() {
    {
        // The file that is small and exact comes before the others, from the first repository that has the name.
        hub site;
        site.repos["ggml-org/gemma-3-4b-it-GGUF"].parts = {{"mmproj-F32.gguf", {}}, {"mmproj-F16.gguf", {}}, {"sub/mmproj-Q8_0.gguf", {}}};
        const auto part = find(site, model("gemma-3-4b-it-Q4_K_M"));
        CHECK(part["url"] == "https://huggingface.co/ggml-org/gemma-3-4b-it-GGUF/resolve/" + std::string(40, 'b') + "/sub/mmproj-Q8_0.gguf");
        CHECK(part["file"] == "mmproj-Q8_0.gguf" && part["sha256"] == std::string(64, 'a') && part["vision"] == true && part["audio"] == false);
        CHECK(part["size_bytes"] == header({}).second && site.requests == 3);
    }
    {
        // A name that only begins the same, another size, another architecture, a gated one, and one without a hash are not taken.
        hub site;
        site.repos["a/gemma-3-4b-it-abliterated-GGUF"].parts = {{"mmproj-F16.gguf", {}}};
        site.repos["b/gemma-3-4b-it-GGUF"] = {"gemma3", 12000000000, {}, {{"mmproj-F16.gguf", {}}}};
        site.repos["c/gemma-3-4b-it-GGUF"] = {"qwen3", 3880000000, {}, {{"mmproj-F16.gguf", {}}}};
        site.repos["d/gemma-3-4b-it-GGUF"].parts = {{"mmproj-F16.gguf", {}}};
        site.repos["d/gemma-3-4b-it-GGUF"].gated = true;
        site.repos["e/gemma-3-4b-it-GGUF"].parts = {{"mmproj-F16.gguf", {}}};
        site.repos["e/gemma-3-4b-it-GGUF"].hashes = false;
        CHECK(find(site, model("gemma-3-4b-it-Q4_K_M")).is_null());
        // A part of another width in the same repository gives way to the one that fits.
        mmproj small;
        small.width = 1152;
        site.repos["f/google_gemma-3-4b-it-GGUF"].parts = {{"mmproj-1b-Q8_0.gguf", small}, {"mmproj-4b-F16.gguf", {}}};
        CHECK(find(site, model("gemma-3-4b-it-Q4_K_M"))["file"] == "mmproj-4b-F16.gguf");
    }
    {
        // The header is longer than the first piece.
        hub site;
        mmproj large;
        large.padding = std::string(600000, 'x');
        site.repos["a/gemma-3-4b-it-GGUF"].parts = {{"mmproj-F16.gguf", large}};
        CHECK(find(site, model("gemma-3-4b-it-Q4_K_M"))["vision"] == true);
    }
    {
        // The copy that is here comes from a repository without the part. Another copy of the same model has it.
        hub site;
        site.repos["x/gemma-3-4b-it-GGUF"].bases = {"google/gemma-3-4b-it"};
        site.repos["y/google_gemma-3-4b-it-GGUF"].bases = {"google/gemma-3-4b-it"};
        site.repos["y/google_gemma-3-4b-it-GGUF"].parts = {{"mmproj-F16.gguf", {}}};
        CHECK(find(site, model("gemma-3-4b-it-Q4_K_M"))["repo"] == "y/google_gemma-3-4b-it-GGUF");
        // A model that someone trained further takes the part of the model it came from.
        site.repos["z/Mine-4B-GGUF"].bases = {"z/Mine-4B"};
        site.repos["z/Mine-4B"].bases = {"google/gemma-3-4b-it"};
        CHECK(find(site, model("Mine-4B-Q4_K_M"))["repo"] == "y/google_gemma-3-4b-it-GGUF");
    }
    {
        // A text model stays without a part, also when a mix of it with a seeing model has one.
        hub site;
        site.repos["x/LFM2.5-2.6B-GGUF"] = {"lfm2", 2600000000, {"x/LFM2.5-2.6B"}, {}};
        site.repos["y/LFM2.5-VL-3B-Mix-GGUF"] = {"lfm2", 2697000000, {"x/LFM2.5-VL-3B", "x/LFM2.5-2.6B"}, {{"mmproj-F16.gguf", {"clip", "lfm2", 2048}}}};
        CHECK(find(site, model("LFM2.5-2.6B-Q4_K_M", "lfm2", 2048, 2600000000)).is_null());
    }
    {
        // The repository of the note in the folder is asked first, and one request tells what is in it.
        const auto folder = std::filesystem::temp_directory_path() / "spark-edge-test-parts" / "download-1";
        std::filesystem::create_directories(folder);
        { std::ofstream note(folder / ".spark-edge-source.json", std::ios::binary); note << R"({"repo":"me/Renamed-GGUF"})"; }
        hub site;
        site.repos["me/Renamed-GGUF"].parts = {{"mmproj-BF16.gguf", {}}};
        auto here = model("whatever-Q4_K_M");
        here["path"] = (folder / "whatever-Q4_K_M.gguf").u8string();
        CHECK(find(site, here)["repo"] == "me/Renamed-GGUF" && site.requests == 2);
        // A folder that only looks like a repository: the name of the model is searched.
        site.repos["other/whatever-GGUF"].parts = {{"mmproj-F16.gguf", {}}};
        site.repos.erase("me/Renamed-GGUF");
        CHECK(find(site, here)["repo"] == "other/whatever-GGUF");
        std::filesystem::remove_all(folder.parent_path());
    }
}

static void library() {
    const auto file = std::filesystem::temp_directory_path() / "spark-edge-test-parts.json";
    std::filesystem::remove(file);
    hub site;
    site.pause = std::chrono::milliseconds(20);
    json models = json::array();
    for (int i = 0; i < 24; ++i) {
        const auto name = "Seeing-" + std::to_string(100 + i) + "-4B";
        models.push_back(model(name + "-Q4_K_M"));
        if (i % 2 == 0) site.repos["org/" + name + "-GGUF"].parts = {{"mmproj-F16.gguf", {}}};
    }
    models.push_back(model("Falcon-7B", "falcon"));
    {
        sparkmoe::model_parts parts(file, "1.0", site.reader());
        CHECK(parts.search(models) == 24 && parts.known(models[0]).is_null());
        CHECK(parts.search(models) <= 24);
        parts.wait();
        CHECK(parts.searching() == 0 && site.most > 1 && site.most <= 6);
        CHECK(parts.known(models[0])["file"] == "mmproj-F16.gguf" && parts.known(models[1]).is_null() && parts.known(models[24]).is_null());
        const int asked = site.requests;
        CHECK(parts.search(models) == 0 && site.requests == asked);
        // The part is here now.
        auto joined = models[0];
        joined["mmproj"] = "C:/models/mmproj-F16.gguf";
        CHECK(parts.known(joined).is_null());
    }
    {
        // The next start knows every answer. A new version asks again only about the models that had none.
        const int asked = site.requests;
        sparkmoe::model_parts parts(file, "1.0", site.reader());
        CHECK(parts.known(models[0]).is_object() && parts.search(models) == 0 && site.requests == asked);
        sparkmoe::model_parts newer(file, "1.1", site.reader());
        CHECK(newer.search(models) == 12 && newer.known(models[0]).is_object());
        newer.wait();
    }
    {
        // Without a network nothing is written down, and the search does not start again at once.
        std::filesystem::remove(file);
        site.broken = true;
        sparkmoe::model_parts parts(file, "1.0", site.reader());
        CHECK(parts.search(models) == 24);
        parts.wait();
        const int asked = site.requests;
        CHECK(parts.search(models) == 0 && site.requests == asked && !std::filesystem::exists(file));
        site.broken = false;
    }
    {
        // A file that was damaged is as no file, and an entry that points elsewhere is not used.
        { std::ofstream output(file, std::ios::binary); output << "{\"models\":"; }
        CHECK(sparkmoe::model_parts(file, "1.0", site.reader()).known(models[0]).is_null());
        const json part = {{"url", "https://example.com/x/mmproj.gguf"}, {"file", "mmproj.gguf"}, {"sha256", std::string(64, 'a')}, {"size_bytes", 5}, {"vision", true}, {"audio", false}};
        const auto key = models[0]["path"].get<std::string>() + "|1000";
        { std::ofstream output(file, std::ios::binary); output << json({{"models", {{key, {{"checked", 1900000000}, {"release", "1.0"}, {"part", part}}}}}}).dump(); }
        CHECK(sparkmoe::model_parts(file, "1.0", site.reader()).known(models[0]).is_null());
    }
    {
        // The end does not wait for the models that no one asked about yet.
        site.pause = std::chrono::milliseconds(50);
        std::filesystem::remove(file);
        const int before = site.requests;
        sparkmoe::model_parts parts(file, "1.0", site.reader());
        parts.search(models);
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
        parts.stop();
        CHECK(site.requests - before < 30 && parts.search(models) == 0);
    }
    // Gemma 4 E2B needs no search.
    sparkmoe::model_parts parts(file, "1.0", site.reader());
    const auto gemma = model("gemma-4-E2B-it-Q4_K_M", "gemma4", 1536);
    CHECK(parts.known(gemma)["audio"] == true && parts.known(gemma)["vision"] == true && parts.search(json::array({gemma})) == 0);
    std::filesystem::remove(file);
}

int main() {
    abilities();
    wishes();
    searches();
    library();
    if (failures) return 1;
    std::puts("model parts: ok");
    return 0;
}
