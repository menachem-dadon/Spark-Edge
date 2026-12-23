// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// Speech recognition in the manager: the recordings it takes, how a long one is cut, and the downloads of the speech
// models. test_voice.py runs the helper process.
#include "voice.h"

#include "downloads.h"
#include "model-library.h"
#include "voice-audio.h"

#include <atomic>
#include <chrono>
#include <cstdio>
#include <fstream>
#include <mutex>
#include <thread>

using namespace sparkmoe;
namespace fs = std::filesystem;

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

static std::string number(uint32_t value, int bytes) {
    std::string text;
    for (int i = 0; i < bytes; ++i) text += static_cast<char>(value >> (8 * i));
    return text;
}

static std::string wav(const std::string & sound, int channels = 1, int rate = voice_rate, int bits = 16, const std::string & extra = "") {
    const auto format = number(1, 2) + number(channels, 2) + number(rate, 4) + number(rate * channels * bits / 8, 4) + number(channels * bits / 8, 2) + number(bits, 2);
    const auto body = "WAVEfmt " + number(16, 4) + format + extra + "data" + number(uint32_t(sound.size()), 4) + sound;
    return "RIFF" + number(uint32_t(body.size()), 4) + body;
}

static bool refused(const std::string & data) {
    try {
        read_voice_wav(data);
        return false;
    } catch (const std::exception &) { return true; }
}

static void recordings() {
    const auto samples = read_voice_wav(wav(std::string("\x01\x00\xff\xff\x00\x80", 6)));
    CHECK(samples.size() == 3 && samples[0] == 1 && samples[1] == -1 && samples[2] == -32768);
    // Another part before the sound, with an odd length.
    CHECK(read_voice_wav(wav(std::string(4, 'a'), 1, voice_rate, 16, "LIST" + number(3, 4) + std::string("abc\0", 4))).size() == 2);
    CHECK(refused(""));
    CHECK(refused("RIFF"));
    CHECK(refused(wav("aaaa", 2)));
    CHECK(refused(wav("aaaa", 1, 44100)));
    CHECK(refused(wav("aaaa", 1, voice_rate, 8)));
    CHECK(refused("RIFF" + number(4, 4) + "WAVE"));
    // A length that is larger than the file does not read past its end.
    auto cut = wav(std::string(8, 'a'));
    cut.resize(cut.size() - 4);
    CHECK(read_voice_wav(cut).size() == 2);
}

static void pieces() {
    std::vector<float> sound(size_t(70) * voice_rate, 0.2f);
    CHECK(has_sound(sound.data(), sound.size()));
    // Two short silences: at 20 and at 45 seconds.
    for (const size_t second : {20, 45}) std::fill_n(sound.begin() + second * voice_rate, voice_rate / 2, 0.0f);
    const auto parts = voice_pieces(sound.data(), sound.size(), size_t(28) * voice_rate);
    CHECK(parts.size() == 3);
    size_t next = 0;
    for (const auto & [start, count] : parts) {
        CHECK(start == next && count <= size_t(28) * voice_rate);
        next = start + count;
    }
    CHECK(next == sound.size());
    CHECK(parts.size() == 3 && parts[1].first > size_t(20) * voice_rate && parts[1].first < size_t(20) * voice_rate + voice_rate / 2);
    CHECK(parts.size() == 3 && parts[2].first > size_t(45) * voice_rate && parts[2].first < size_t(45) * voice_rate + voice_rate / 2);
    CHECK(voice_pieces(sound.data(), 100, size_t(28) * voice_rate).size() == 1);
    CHECK(voice_pieces(sound.data(), 0, size_t(28) * voice_rate).empty());
    const std::vector<float> silence(voice_rate, 0.0005f);
    CHECK(!has_sound(silence.data(), silence.size()));
}

static nlohmann::ordered_json row(const voice_center & voice) { return voice.status()["models"][0]; }

template <typename T> static bool wait_for(T && ready) {
    for (int i = 0; i < 500; ++i) {
        if (ready()) return true;
        std::this_thread::sleep_for(std::chrono::milliseconds(10));
    }
    return false;
}

static std::string read(const fs::path & path) {
    std::ifstream input(path, std::ios::binary);
    return {std::istreambuf_iterator<char>(input), {}};
}

static void model_downloads() {
    const auto folder = fs::temp_directory_path() / fs::u8path(u8"spark-edge-test-voice \u05e7\u05d5\u05dc");
    fs::remove_all(folder);
    fs::create_directories(folder);
    const std::string first(100000, 'a'), second = "tokens";
    const auto hash = [&](const std::string & text) {
        const auto path = folder / "hash";
        std::ofstream(path, std::ios::binary) << text;
        const auto result = file_sha256(path);
        fs::remove(path);
        return result;
    };
    voice_model model{"small", "Small", "whisper", {}, "Maker", "MIT", "page", {
        {"encoder.int8.onnx", "first", hash(first), first.size()}, {"tokens.txt", "second", hash(second), second.size()}}};
    std::mutex mutex;
    std::vector<std::pair<std::string, uint64_t>> asked;
    std::atomic<int> mode{0};
    voice_center::options options;
    options.folder = folder;
    options.catalog = {model};
    options.fetch = [&](const std::string & url, uint64_t offset, const auto & start, const auto & body) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            asked.emplace_back(url, offset);
        }
        auto text = url == "first" ? first : second;
        if (mode == 1 && url == "first") text[5] = 'x';
        if (mode == 3) offset = 0;
        start(offset);
        for (size_t at = offset; at < text.size(); at += 10000) {
            if (mode == 2 && at >= 50000) throw std::runtime_error("the network is gone");
            if (!body(text.data() + at, std::min<size_t>(10000, text.size() - at))) return;
        }
    };
    {
        voice_center voice(options);
        CHECK(voice.status()["available"] == false);
        CHECK(row(voice)["installed"] == false && row(voice)["size_bytes"] == first.size() + second.size());
        // The network stops in the middle: the part stays, and the next try goes on from it.
        mode = 2;
        voice.download("small");
        CHECK(wait_for([&]() { return row(voice)["downloading"] == false; }));
        CHECK(row(voice)["error"] == "voice-network" && row(voice)["installed"] == false);
        CHECK(fs::file_size(folder / "small" / "encoder.int8.onnx.partial") == 50000);
        mode = 0;
        voice.download("small");
        CHECK(wait_for([&]() { return row(voice)["installed"] == true; }));
        CHECK(row(voice)["error"] == "" && row(voice)["downloaded_bytes"] == first.size() + second.size());
        CHECK(asked.size() == 3 && asked[1].second == 50000 && asked[2] == std::make_pair(std::string("second"), uint64_t(0)));
        CHECK(read(folder / "small" / "encoder.int8.onnx") == first && !fs::exists(folder / "small" / "encoder.int8.onnx.partial"));
        voice.remove("small");
        CHECK(row(voice)["installed"] == false && !fs::exists(folder / "small"));
        // Another file under the same address is deleted.
        mode = 1;
        voice.download("small");
        CHECK(wait_for([&]() { return row(voice)["downloading"] == false; }));
        CHECK(row(voice)["error"] == "voice-hash" && !fs::exists(folder / "small" / "encoder.int8.onnx") && !fs::exists(folder / "small" / "encoder.int8.onnx.partial"));
        // A server that sends the whole file again, and not the rest.
        mode = 2;
        voice.download("small");
        CHECK(wait_for([&]() { return row(voice)["downloading"] == false; }));
        mode = 3;
        voice.download("small");
        CHECK(wait_for([&]() { return row(voice)["installed"] == true; }));
        CHECK(read(folder / "small" / "encoder.int8.onnx") == first);
        voice.remove("small");
        const auto code = [](const auto & action) {
            try { action(); } catch (const voice_error & error) { return error.code; }
            return std::string();
        };
        CHECK(code([&]() { voice.download("other"); }) == "voice-unknown");
        CHECK(code([&]() { voice.prepare("small"); }) == "voice-unavailable");
        CHECK(code([&]() { voice.transcribe("small", "no sound", "he"); }) == "voice-request");
        CHECK(code([&]() { voice.transcribe("small", wav("aaaa"), "../he"); }) == "voice-request");
        CHECK(code([&]() { voice.transcribe("small", wav(std::string(size_t(601) * voice_rate * 2, '\0')), "he"); }) == "voice-long");
    }
    // A stop in the middle leaves nothing, and closing Spark Edge in the middle keeps the part.
    std::atomic<bool> reading{false};
    options.fetch = [&](const std::string &, uint64_t offset, const auto & start, const auto & body) {
        start(offset);
        reading = true;
        while (body(first.data(), 1)) std::this_thread::sleep_for(std::chrono::milliseconds(1));
    };
    {
        voice_center voice(options);
        voice.download("small");
        CHECK(wait_for([&]() { return reading.load(); }));
        CHECK(row(voice)["downloading"] == true);
        voice.cancel("small");
        CHECK(wait_for([&]() { return row(voice)["downloading"] == false; }));
        CHECK(row(voice)["error"] == "" && row(voice)["downloaded_bytes"] == 0 && !fs::exists(folder / "small"));
        reading = false;
        voice.download("small");
        CHECK(wait_for([&]() { return reading.load() && row(voice)["downloaded_bytes"] > 0; }));
    }
    CHECK(fs::exists(folder / "small" / "encoder.int8.onnx.partial"));
    fs::remove_all(folder);
}

static void catalog() {
    for (const auto & model : voice_catalog()) {
        CHECK(!model.credit.empty() && !model.license.empty() && model.size() > 1000000);
        for (const auto & file : model.files) {
            CHECK(file.url.rfind("https://huggingface.co/", 0) == 0 && file.url.find("/resolve/main/") == std::string::npos);
            CHECK(file.sha256.size() == 64 && file.size > 0);
        }
    }
}

static void hearing() {
    nlohmann::ordered_json model = {{"mmproj", ""}, {"metadata", {{"architecture", "gemma4"}, {"embedding_length", 1536}}}};
    CHECK(hearing_part(model)["file"] == "mmproj-gemma-4-E2B-it-Q8_0.gguf");
    model["metadata"]["embedding_length"] = 2560;
    CHECK(hearing_part(model)["file"] == "mmproj-gemma-4-E4B-it-Q8_0.gguf");
    model["metadata"]["embedding_length"] = 2816;
    CHECK(hearing_part(model).is_null());
    model = {{"mmproj", "mmproj.gguf"}, {"metadata", {{"architecture", "gemma4"}, {"embedding_length", 1536}}}};
    CHECK(hearing_part(model).is_null());
    model = {{"mmproj", ""}, {"metadata", {{"architecture", nullptr}}}};
    CHECK(hearing_part(model).is_null());
}

int main() {
    recordings();
    pieces();
    model_downloads();
    catalog();
    hearing();
    if (failures) return 1;
    std::puts("voice: ok");
    return 0;
}
