// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "voice.h"

#include "child-process.h"
#include "downloads.h"
#include "voice-audio.h"

#include <algorithm>
#include <chrono>
#include <condition_variable>
#include <fstream>
#include <map>
#include <mutex>
#include <optional>
#include <thread>

namespace sparkmoe {
namespace {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;
using clock = std::chrono::steady_clock;

constexpr uint64_t mib = 1024 * 1024;

voice_model whisper_model(const std::string & size, const std::string & name, const std::string & revision,
        const std::pair<uint64_t, std::string> & encoder, const std::pair<uint64_t, std::string> & decoder) {
    const auto page = "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-" + size;
    const auto file = page + "/resolve/" + revision + "/" + size;
    return {"whisper-" + size, name, "whisper", {}, "OpenAI", "MIT", page, {
        {"encoder.int8.onnx", file + "-encoder.int8.onnx", encoder.second, encoder.first},
        {"decoder.int8.onnx", file + "-decoder.int8.onnx", decoder.second, decoder.first},
        {"tokens.txt", file + "-tokens.txt", "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126", 816730}}};
}
}

uint64_t voice_model::size() const {
    uint64_t total = 0;
    for (const auto & file : files) total += file.size;
    return total;
}

const std::vector<voice_model> & voice_catalog() {
    static const std::string ivrit = "https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he";
    static const std::string ivrit_file = ivrit + "/resolve/ee769a2a13b887f91572eec349458bfb0fe79e7a/sherpa-onnx/";
    static const std::vector<voice_model> models = {
        {"ivrit-zipformer", "ivrit.ai Zipformer 66M", "zipformer", {"he"}, "ivrit.ai", "CC-BY-4.0", ivrit, {
            {"encoder.int8.onnx", ivrit_file + "encoder.int8.onnx", "6c6febcb74a09435315a1d872a6539f6e7fc2c333533f14c74edc0e85c49ffcd", 70478964},
            {"decoder.int8.onnx", ivrit_file + "decoder.int8.onnx", "feb03e7c8aa761593a9284a6fa1e91259be3702de75f630062256c1a59c5a906", 1049105},
            {"joiner.int8.onnx", ivrit_file + "joiner.int8.onnx", "1d2c6d8e6dabc5eb52de52e95718e9bdfbffbfe7ead3808fb5ffd74e83bd9cae", 771805},
            {"tokens.txt", ivrit_file + "tokens.txt", "e4ebb5e72a6aeef47437a55fa2308ebbedb7c51c557de7a89bf965c23ea9af4a", 17086}}},
        whisper_model("tiny", "Whisper tiny", "65176e2deb88badc814a94058666cadccc29b61c",
            {12937772, "d24fb083ae3b1041fc24e97971d60e280c9342201fbb67b0ab428a8b4a51a434"},
            {89855401, "d2fece8dd42771f1df975c6c0445770d0c292bf7547c2cae04a6c0cc57540925"}),
        whisper_model("base", "Whisper base", "bb53ee204431c90d314c1cc08d28d23e5b7927cc",
            {29120534, "0b8fb1304b6109976038efff5ace81720e00386f3ff6b54ee8c75291ca0a1e11"},
            {130672026, "9759d217388a01b3a4c7c15533201067b48ae819c4daafc8624e64b9409dc02d"}),
        whisper_model("small", "Whisper small", "8f3c18b358db4d1f2fc1eae49d75cd20989e4309",
            {112442483, "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9"},
            {262226114, "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee"}),
        whisper_model("turbo", "Whisper large-v3 turbo", "2ca6ff69fc878651b770880507669577ac41c2ff",
            {674716297, "b02dcdf54f348741e93fe732b67d933c8dcb6735655f710640143081db38878b"},
            {361080764, "20accd02388482eb3a46bd615631adfdc85e1eb2c7db9ea3f02a40ffe6b81547"})};
    return models;
}

struct voice_center::impl {
    // One download of one model.
    struct job {
        std::thread worker;
        bool running = false, stop = false, discard = false;
        uint64_t bytes = 0;
        std::string error;
    };
    // The helper process with one model.
    struct helper {
        std::string model;
        std::optional<json> started;
        std::map<int64_t, json> answers;
        bool ended = false;
        std::unique_ptr<child_process> program;
    };

    options settings;
    mutable std::mutex mutex;
    std::condition_variable changed;
    std::map<std::string, job> jobs;
    std::shared_ptr<helper> current;
    // One recording at a time. Taken before mutex.
    std::mutex use;
    int64_t sequence = 0;
    clock::time_point last_used = clock::now();
    bool closing = false;
    std::thread idle;

    explicit impl(options given) : settings(std::move(given)) {
        idle = std::thread([this]() { watch(); });
    }
    ~impl() {
        {
            std::lock_guard<std::mutex> lock(mutex);
            closing = true;
            for (auto & [id, row] : jobs) row.stop = true;
            if (current) current->ended = true;
        }
        changed.notify_all();
        for (auto & [id, row] : jobs) if (row.worker.joinable()) row.worker.join();
        idle.join();
        stop_helper();
    }

    void log(const std::string & line) const { if (settings.log) settings.log(line); }

    const voice_model & model(const std::string & id) const {
        for (const auto & item : settings.catalog) if (item.id == id) return item;
        throw voice_error(404, "voice-unknown", "There is no speech model with this name.");
    }
    fs::path folder(const voice_model & item) const { return settings.folder / item.id; }
    bool installed(const voice_model & item) const {
        return std::all_of(item.files.begin(), item.files.end(), [&](const voice_file & file) {
            std::error_code error;
            return fs::file_size(folder(item) / file.name, error) == file.size && !error;
        });
    }

    // Ends the helper when nobody spoke for a while.
    void watch() {
        std::unique_lock<std::mutex> lock(mutex);
        while (!closing) {
            const auto end = last_used + std::chrono::seconds(settings.idle_seconds);
            if (!current) changed.wait(lock);
            else if (clock::now() < end) changed.wait_until(lock, end);
            else {
                lock.unlock();
                // A recording that is being read now keeps the helper.
                if (std::unique_lock<std::mutex> turn(use, std::try_to_lock); turn) {
                    stop_helper();
                    log("The speech model left the memory after a time without use");
                } else {
                    std::this_thread::sleep_for(std::chrono::seconds(1));
                }
                lock.lock();
            }
        }
    }

    // The process ends outside the lock, as its last lines need it.
    void stop_helper() {
        std::shared_ptr<helper> old;
        {
            std::lock_guard<std::mutex> lock(mutex);
            old.swap(current);
        }
        if (old) old->program.reset();
    }

    // The helper with this model, loaded. use is taken.
    std::shared_ptr<helper> load(const voice_model & item) {
        {
            std::lock_guard<std::mutex> lock(mutex);
            last_used = clock::now();
            if (current && current->model == item.id && !current->ended) return current;
        }
        if (settings.helper.empty()) throw voice_error(501, "voice-unavailable", "This build of Spark Edge has no speech recognition.");
        if (!installed(item)) throw voice_error(409, "voice-missing", "The speech model is not on this computer yet.");
        stop_helper();
        // The files stay in memory while the model works, and it needs some room to think (measured: 100 to 130 MB).
        const uint64_t need = item.size() + 150 * mib;
        const uint64_t free = settings.free_memory ? settings.free_memory() : 0;
        if (free && free < need + 256 * mib) throw voice_error(503, "voice-memory", "There is not enough free memory for this speech model.");
        const auto next = std::make_shared<helper>();
        next->model = item.id;
        const std::weak_ptr<helper> weak = next;
        child_process::options program;
        program.arguments = settings.helper;
        const auto threads = std::clamp(std::thread::hardware_concurrency() / 2, 1u, item.family == "whisper" ? 4u : 2u);
        for (const auto & value : {std::string("--family"), item.family, std::string("--folder"), folder(item).u8string(), std::string("--threads"), std::to_string(threads)}) program.arguments.push_back(value);
        program.directory = folder(item);
        program.on_output = [this, weak](std::string && line) {
            const auto self = weak.lock();
            const auto message = json::parse(line, nullptr, false);
            if (!self || !message.is_object()) return;
            {
                std::lock_guard<std::mutex> lock(mutex);
                if (message.contains("id") && message["id"].is_number_integer()) self->answers[message["id"].get<int64_t>()] = message;
                else self->started = message;
            }
            changed.notify_all();
        };
        program.on_end = [this, weak]() {
            {
                std::lock_guard<std::mutex> lock(mutex);
                if (const auto self = weak.lock()) self->ended = true;
            }
            changed.notify_all();
        };
        const auto begun = clock::now();
        try {
            next->program = std::make_unique<child_process>(std::move(program));
        } catch (const std::exception & error) {
            log(std::string("Speech recognition did not start: ") + error.what());
            throw voice_error(500, "voice-failed", "Speech recognition did not start.");
        }
        bool ready;
        {
            std::unique_lock<std::mutex> lock(mutex);
            current = next;
            changed.wait_for(lock, std::chrono::seconds(120), [&]() { return next->started || next->ended || closing; });
            ready = next->started && next->started->value("ready", false) && !closing;
            last_used = clock::now();
        }
        if (!ready) {
            stop_helper();
            log("The speech model " + item.id + " did not load");
            throw voice_error(500, "voice-failed", "The speech model did not load.");
        }
        log("The speech model " + item.id + " loaded in " + std::to_string(std::chrono::duration_cast<std::chrono::milliseconds>(clock::now() - begun).count()) + " ms");
        return next;
    }

    // Brings the files of a model one after the other. A file is in its place only after its hash was right.
    void fetch_files(const voice_model & item) {
        const auto place = folder(item);
        fs::create_directories(place);
        const auto stopped = [&]() {
            std::lock_guard<std::mutex> lock(mutex);
            return jobs[item.id].stop;
        };
        uint64_t before = 0;
        for (const auto & file : item.files) {
            const auto target = place / file.name;
            const auto partial = place / (file.name + ".partial");
            std::error_code error;
            const auto report = [&](uint64_t bytes) {
                std::lock_guard<std::mutex> lock(mutex);
                jobs[item.id].bytes = before + bytes;
            };
            if (fs::file_size(target, error) == file.size && !error) {
                before += file.size;
                report(0);
                continue;
            }
            uint64_t have = fs::file_size(partial, error);
            if (error || have > file.size) have = 0;
            const auto space = fs::space(place, error);
            if (!error && space.available < item.size() - before - have + 64 * mib) throw voice_error(507, "voice-disk", "There is not enough free disk space for this speech model.");
            if (have < file.size) {
                std::ofstream output;
                settings.fetch(file.url, have, [&](uint64_t start) {
                    // A server that does not go on from the middle sends the whole file again.
                    have = start;
                    output.open(partial, std::ios::binary | (start ? std::ios::app : std::ios::trunc));
                    if (!output) throw std::runtime_error("Cannot write the speech model.");
                    report(have);
                }, [&](const char * bytes, size_t count) {
                    if (stopped()) return false;
                    if (have + count > file.size) throw std::runtime_error("The file of the speech model is larger than it should be.");
                    if (!output.write(bytes, static_cast<std::streamsize>(count))) throw std::runtime_error("Cannot save the speech model. Check the free disk space.");
                    have += count;
                    report(have);
                    return true;
                });
                output.close();
            }
            if (stopped()) return;
            if (have != file.size) throw std::runtime_error("The download was interrupted.");
            const auto hash = file_sha256(partial, [&](uint64_t) { return !stopped(); });
            if (hash.empty()) return;
            if (hash != file.sha256) {
                fs::remove(partial, error);
                throw voice_error(502, "voice-hash", "The file that came in is not the right one, so it was deleted.");
            }
            fs::rename(partial, target);
            before += file.size;
        }
    }

    void run_download(const voice_model & item) {
        std::string failure;
        try {
            fetch_files(item);
        } catch (const voice_error & error) {
            failure = error.code;
        } catch (const std::exception & error) {
            log(std::string("The download of the speech model ") + item.id + " stopped: " + error.what());
            failure = "voice-network";
        }
        bool discard;
        {
            std::lock_guard<std::mutex> lock(mutex);
            discard = jobs[item.id].discard;
        }
        if (discard) {
            std::error_code error;
            fs::remove_all(folder(item), error);
        }
        std::lock_guard<std::mutex> lock(mutex);
        auto & row = jobs[item.id];
        row.running = false;
        row.bytes = discard ? 0 : row.bytes;
        row.error = row.stop ? "" : failure;
    }
};

voice_center::voice_center(options settings) : state(std::make_unique<impl>(std::move(settings))) {
    if (!state->settings.fetch) state->settings.fetch = https_read;
}
voice_center::~voice_center() = default;

json voice_center::status() const {
    json models = json::array();
    std::lock_guard<std::mutex> lock(state->mutex);
    for (const auto & item : state->settings.catalog) {
        const auto found = state->jobs.find(item.id);
        const bool known = found != state->jobs.end(), running = known && found->second.running;
        models.push_back({{"id", item.id}, {"name", item.name}, {"languages", item.languages}, {"size_bytes", item.size()},
            {"installed", !running && state->installed(item)}, {"downloading", running}, {"downloaded_bytes", known ? found->second.bytes : 0},
            {"error", known ? found->second.error : ""}, {"credit", item.credit}, {"license", item.license}, {"page", item.page}});
    }
    return {{"available", !state->settings.helper.empty()}, {"loaded", state->current && state->current->started ? state->current->model : ""}, {"models", models}};
}

void voice_center::download(const std::string & id) {
    const auto & item = state->model(id);
    std::thread old;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        auto & row = state->jobs[id];
        if (row.running || state->closing) return;
        old = std::move(row.worker);
        row = {};
        row.running = true;
    }
    if (old.joinable()) old.join();
    std::lock_guard<std::mutex> lock(state->mutex);
    state->jobs[id].worker = std::thread([this, &item]() { state->run_download(item); });
}

void voice_center::cancel(const std::string & id) {
    state->model(id);
    std::lock_guard<std::mutex> lock(state->mutex);
    auto & row = state->jobs[id];
    if (row.running) row.stop = row.discard = true;
}

void voice_center::remove(const std::string & id) {
    const auto & item = state->model(id);
    std::lock_guard<std::mutex> turn(state->use);
    bool loaded;
    {
        std::lock_guard<std::mutex> lock(state->mutex);
        if (state->jobs[id].running) throw voice_error(409, "voice-busy", "The speech model is being downloaded.");
        state->jobs[id].error.clear();
        loaded = state->current && state->current->model == id;
    }
    if (loaded) state->stop_helper();
    std::error_code error;
    fs::remove_all(state->folder(item), error);
    if (error) throw voice_error(500, "voice-failed", "The speech model was not deleted: " + error.message());
}

void voice_center::prepare(const std::string & id) {
    const auto & item = state->model(id);
    std::lock_guard<std::mutex> turn(state->use);
    state->load(item);
}

json voice_center::transcribe(const std::string & id, const std::string & wav, const std::string & language) {
    const auto & item = state->model(id);
    if (language.size() > 8 || !std::all_of(language.begin(), language.end(), [](char c) { return c >= 'a' && c <= 'z'; })) throw voice_error(400, "voice-request", "The language is a code such as he or en.");
    std::vector<int16_t> samples;
    try {
        samples = read_voice_wav(wav);
    } catch (const std::exception & error) {
        throw voice_error(400, "voice-request", error.what());
    }
    const double seconds = double(samples.size()) / voice_rate;
    if (seconds > longest_seconds) throw voice_error(413, "voice-long", "The recording is longer than 10 minutes.");
    std::lock_guard<std::mutex> turn(state->use);
    const auto helper = state->load(item);
    const auto begun = clock::now();
    const auto number = ++state->sequence;
    auto request = json{{"id", number}, {"samples", samples.size()}, {"language", language}}.dump() + "\n";
    request.append(reinterpret_cast<const char *>(samples.data()), samples.size() * 2);
    helper->program->write(request);
    std::optional<json> answer;
    {
        std::unique_lock<std::mutex> lock(state->mutex);
        // A slow computer with a large model: up to ten times the length of the recording.
        state->changed.wait_for(lock, std::chrono::seconds(60 + int(seconds * 10)), [&]() { return helper->answers.count(number) || helper->ended; });
        if (const auto found = helper->answers.find(number); found != helper->answers.end()) {
            answer = std::move(found->second);
            helper->answers.erase(found);
        }
        state->last_used = clock::now();
    }
    if (!answer || !answer->contains("text")) {
        // The next recording starts with a new process.
        state->stop_helper();
        state->log("Speech recognition stopped in the middle of a recording");
        throw voice_error(500, "voice-failed", "Speech recognition stopped in the middle. Try again.");
    }
    return {{"text", (*answer)["text"]}, {"language", answer->value("language", "")}, {"model", id},
        {"ms", std::chrono::duration_cast<std::chrono::milliseconds>(clock::now() - begun).count()}};
}

void voice_center::unload() {
    std::lock_guard<std::mutex> turn(state->use);
    state->stop_helper();
}
}
