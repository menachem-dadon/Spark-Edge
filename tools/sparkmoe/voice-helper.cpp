// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

// Speech to text for the manager, in a process of its own: its memory goes back to Windows when it ends, and a failure
// here does not stop Spark Edge. It reads recordings from its input and writes one JSON line for each. It opens only the
// files of its model, and never the network.
//   spark-edge-voice --family zipformer|whisper|transducer --folder <model folder> --threads <n>
// Input: a line {"id": 1, "samples": 16000, "language": "he"}, then the samples (16 bits, one channel, 16000 Hz).
// Output: {"ready": true} or {"error": "..."} after the start, then {"id": 1, "text": "...", "language": "he"} for each.

#include "voice-audio.h"

#include <cstdio>
#include <cstdlib>
#include <iostream>
#include <memory>

#include <nlohmann/json.hpp>
#include "sherpa-onnx/c-api/c-api.h"

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#endif

using json = nlohmann::json;

namespace {
// 28 seconds and not 30, as Whisper needs some room at the end of a piece.
constexpr size_t longest_piece = size_t(28) * sparkmoe::voice_rate;

struct heard {
    std::string text, language;
};

class recognizer {
public:
    virtual ~recognizer() = default;
    virtual heard listen(const std::vector<float> & samples, const std::string & language) = 0;
};

// The Hebrew model of ivrit.ai. It reads a recording of any length.
class zipformer : public recognizer {
public:
    zipformer(const std::string & folder, int threads) {
        const auto encoder = folder + "/encoder.int8.onnx", decoder = folder + "/decoder.int8.onnx", joiner = folder + "/joiner.int8.onnx", tokens = folder + "/tokens.txt";
        SherpaOnnxOnlineRecognizerConfig config{};
        config.feat_config.sample_rate = sparkmoe::voice_rate;
        config.feat_config.feature_dim = 80;
        config.model_config.transducer.encoder = encoder.c_str();
        config.model_config.transducer.decoder = decoder.c_str();
        config.model_config.transducer.joiner = joiner.c_str();
        config.model_config.tokens = tokens.c_str();
        config.model_config.num_threads = threads;
        config.model_config.provider = "cpu";
        config.decoding_method = "greedy_search";
        engine.reset(SherpaOnnxCreateOnlineRecognizer(&config));
        if (!engine) throw std::runtime_error("The speech model did not load.");
    }

    heard listen(const std::vector<float> & samples, const std::string &) override {
        const std::unique_ptr<const SherpaOnnxOnlineStream, decltype(&SherpaOnnxDestroyOnlineStream)> stream(
            SherpaOnnxCreateOnlineStream(engine.get()), SherpaOnnxDestroyOnlineStream);
        // The model works in pieces of 1.28 seconds, and the last words come out only when a whole piece follows them.
        const std::vector<float> silence(sparkmoe::voice_rate * 3 / 2);
        SherpaOnnxOnlineStreamAcceptWaveform(stream.get(), sparkmoe::voice_rate, samples.data(), static_cast<int32_t>(samples.size()));
        SherpaOnnxOnlineStreamAcceptWaveform(stream.get(), sparkmoe::voice_rate, silence.data(), static_cast<int32_t>(silence.size()));
        SherpaOnnxOnlineStreamInputFinished(stream.get());
        while (SherpaOnnxIsOnlineStreamReady(engine.get(), stream.get())) SherpaOnnxDecodeOnlineStream(engine.get(), stream.get());
        const std::unique_ptr<const SherpaOnnxOnlineRecognizerResult, decltype(&SherpaOnnxDestroyOnlineRecognizerResult)> result(
            SherpaOnnxGetOnlineStreamResult(engine.get(), stream.get()), SherpaOnnxDestroyOnlineRecognizerResult);
        return {result && result->text ? result->text : "", "he"};
    }

private:
    std::unique_ptr<const SherpaOnnxOnlineRecognizer, decltype(&SherpaOnnxDestroyOnlineRecognizer)> engine{nullptr, SherpaOnnxDestroyOnlineRecognizer};
};

// What a model that gets a whole piece at once says about a recording.
// more: what this model needs to know about a piece.
heard listen_in_pieces(const SherpaOnnxOfflineRecognizer * engine, const std::vector<float> & samples, const std::string & language, void (*more)(const SherpaOnnxOfflineStream *)) {
    heard all;
    for (const auto & [start, count] : sparkmoe::voice_pieces(samples.data(), samples.size(), longest_piece)) {
        if (!sparkmoe::has_sound(samples.data() + start, count)) continue;
        const std::unique_ptr<const SherpaOnnxOfflineStream, decltype(&SherpaOnnxDestroyOfflineStream)> stream(
            SherpaOnnxCreateOfflineStream(engine), SherpaOnnxDestroyOfflineStream);
        if (more) more(stream.get());
        SherpaOnnxAcceptWaveformOffline(stream.get(), sparkmoe::voice_rate, samples.data() + start, static_cast<int32_t>(count));
        SherpaOnnxDecodeOfflineStream(engine, stream.get());
        const std::unique_ptr<const SherpaOnnxOfflineRecognizerResult, decltype(&SherpaOnnxDestroyOfflineRecognizerResult)> result(
            SherpaOnnxGetOfflineStreamResult(stream.get()), SherpaOnnxDestroyOfflineRecognizerResult);
        if (!result || !result->text) continue;
        std::string text = result->text;
        text.erase(0, text.find_first_not_of(" \n\t"));
        if (text.empty()) continue;
        if (!all.text.empty()) all.text += ' ';
        all.text += text;
        if (all.language.empty()) all.language = !language.empty() ? language : result->lang ? result->lang : "";
    }
    return all;
}

// A transducer that gets a whole piece at once, in one language: TinyASR of Telegram.
class transducer : public recognizer {
public:
    transducer(const std::string & folder, int threads) {
        const auto encoder = folder + "/encoder.int8.onnx", decoder = folder + "/decoder.int8.onnx", joiner = folder + "/joiner.int8.onnx", tokens = folder + "/tokens.txt";
        SherpaOnnxOfflineRecognizerConfig config{};
        config.feat_config.sample_rate = sparkmoe::voice_rate;
        config.feat_config.feature_dim = 80;
        config.model_config.transducer.encoder = encoder.c_str();
        config.model_config.transducer.decoder = decoder.c_str();
        config.model_config.transducer.joiner = joiner.c_str();
        config.model_config.tokens = tokens.c_str();
        config.model_config.num_threads = threads;
        config.model_config.provider = "cpu";
        config.decoding_method = "greedy_search";
        engine.reset(SherpaOnnxCreateOfflineRecognizer(&config));
        if (!engine) throw std::runtime_error("The speech model did not load.");
    }

    heard listen(const std::vector<float> & samples, const std::string & language) override {
        return listen_in_pieces(engine.get(), samples, language, nullptr);
    }

private:
    std::unique_ptr<const SherpaOnnxOfflineRecognizer, decltype(&SherpaOnnxDestroyOfflineRecognizer)> engine{nullptr, SherpaOnnxDestroyOfflineRecognizer};
};

// The Whisper family: many languages, 30 seconds at a time.
class whisper : public recognizer {
public:
    whisper(const std::string & folder, int threads) :
            encoder(folder + "/encoder.int8.onnx"), decoder(folder + "/decoder.int8.onnx"), tokens(folder + "/tokens.txt") {
        config.feat_config.sample_rate = sparkmoe::voice_rate;
        config.feat_config.feature_dim = 80;
        config.model_config.whisper.encoder = encoder.c_str();
        config.model_config.whisper.decoder = decoder.c_str();
        config.model_config.whisper.language = current.c_str();
        config.model_config.whisper.task = "transcribe";
        config.model_config.tokens = tokens.c_str();
        config.model_config.num_threads = threads;
        config.model_config.provider = "cpu";
        config.decoding_method = "greedy_search";
        engine.reset(SherpaOnnxCreateOfflineRecognizer(&config));
        if (!engine) throw std::runtime_error("The speech model did not load.");
    }

    heard listen(const std::vector<float> & samples, const std::string & language) override {
        if (language != current) {
            current = language;
            config.model_config.whisper.language = current.c_str();
            SherpaOnnxOfflineRecognizerSetConfig(engine.get(), &config);
        }
        // The default of 6 tokens for a second of speech is enough for English, and cuts sentences in Hebrew.
        return listen_in_pieces(engine.get(), samples, language, [](const SherpaOnnxOfflineStream * stream) { SherpaOnnxOfflineStreamSetOption(stream, "max_tokens_per_second", "30"); });
    }

private:
    std::string encoder, decoder, tokens, current;
    SherpaOnnxOfflineRecognizerConfig config{};
    std::unique_ptr<const SherpaOnnxOfflineRecognizer, decltype(&SherpaOnnxDestroyOfflineRecognizer)> engine{nullptr, SherpaOnnxDestroyOfflineRecognizer};
};

void answer(const json & line) {
    const auto text = line.dump(-1, ' ', false, json::error_handler_t::replace) + "\n";
    std::fwrite(text.data(), 1, text.size(), stdout);
    std::fflush(stdout);
}
}

int main(int argc, char ** argv) {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
    // A failure ends the process without a window of Windows on the screen.
    SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX | SEM_NOOPENFILEERRORBOX);
#endif
    std::string family, folder;
    int threads = 2;
    for (int i = 1; i + 1 < argc; i += 2) {
        const std::string name = argv[i];
        if (name == "--family") family = argv[i + 1];
        else if (name == "--folder") folder = argv[i + 1];
        else if (name == "--threads") threads = std::clamp(std::atoi(argv[i + 1]), 1, 16);
    }
    std::unique_ptr<recognizer> model;
    try {
        if (family == "zipformer") model = std::make_unique<zipformer>(folder, threads);
        else if (family == "whisper") model = std::make_unique<whisper>(folder, threads);
        else if (family == "transducer") model = std::make_unique<transducer>(folder, threads);
        else throw std::runtime_error("Unknown kind of speech model.");
    } catch (const std::exception & error) {
        answer({{"error", error.what()}});
        return 1;
    }
    answer({{"ready", true}});
    for (std::string line; std::getline(std::cin, line);) {
        json reply;
        try {
            const auto request = json::parse(line);
            reply["id"] = request.at("id");
            const auto count = request.at("samples").get<size_t>();
            std::vector<int16_t> sound(count);
            if (!std::cin.read(reinterpret_cast<char *>(sound.data()), static_cast<std::streamsize>(count * 2))) return 0;
            std::vector<float> samples(count);
            std::transform(sound.begin(), sound.end(), samples.begin(), [](int16_t value) { return value / 32768.0f; });
            const auto result = model->listen(samples, request.value("language", ""));
            reply["text"] = result.text;
            reply["language"] = result.language;
        } catch (const std::exception & error) {
            reply["error"] = error.what();
        }
        answer(reply);
    }
    return 0;
}
