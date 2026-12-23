// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>
#include <stdexcept>
#include <string>
#include <utility>
#include <vector>

// The sound that goes to speech recognition, shared by the manager and the voice helper.
namespace sparkmoe {
// Speech recognition reads one channel at this rate, and the window records it so.
constexpr int voice_rate = 16000;

// The samples of a WAV file with one channel of 16 bits at voice_rate. Throws on any other file.
inline std::vector<int16_t> read_voice_wav(const std::string & data) {
    const auto number = [&](size_t at, size_t bytes) {
        uint32_t value = 0;
        for (size_t i = 0; i < bytes; ++i) value |= uint32_t(static_cast<unsigned char>(data[at + i])) << (8 * i);
        return value;
    };
    if (data.size() < 12 || data.compare(0, 4, "RIFF") != 0 || data.compare(8, 4, "WAVE") != 0) throw std::runtime_error("The recording is not a WAV file.");
    bool format = false;
    for (size_t at = 12; at + 8 <= data.size();) {
        const size_t body = at + 8;
        const size_t size = std::min<size_t>(number(at + 4, 4), data.size() - body);
        if (data.compare(at, 4, "fmt ") == 0) {
            if (size < 16 || number(body, 2) != 1 || number(body + 2, 2) != 1 || number(body + 4, 4) != uint32_t(voice_rate) || number(body + 14, 2) != 16) {
                throw std::runtime_error("The recording must have one channel of 16 bits at 16000 Hz.");
            }
            format = true;
        } else if (data.compare(at, 4, "data") == 0) {
            if (!format) break;
            std::vector<int16_t> samples(size / 2);
            for (size_t i = 0; i < samples.size(); ++i) samples[i] = static_cast<int16_t>(number(body + 2 * i, 2));
            return samples;
        }
        at = body + size + (size & 1);
    }
    throw std::runtime_error("The recording has no sound data.");
}

// The mean level of a stretch of sound, 0 to 1.
inline float voice_level(const float * samples, size_t count) {
    double sum = 0;
    for (size_t i = 0; i < count; ++i) sum += double(samples[i]) * samples[i];
    return count ? static_cast<float>(std::sqrt(sum / double(count))) : 0.0f;
}

// Whisper writes words that nobody said when it gets silence, so silence never reaches it.
inline bool has_sound(const float * samples, size_t count) {
    constexpr size_t window = voice_rate / 20;
    for (size_t at = 0; at < count; at += window) {
        if (voice_level(samples + at, std::min(window, count - at)) > 0.003f) return true;
    }
    return false;
}

// Whisper hears 30 seconds at a time. A longer recording is cut at its quietest moments, so no word is cut in two.
// The result is the start and the length of each piece.
inline std::vector<std::pair<size_t, size_t>> voice_pieces(const float * samples, size_t count, size_t longest) {
    constexpr size_t window = voice_rate / 10, step = voice_rate / 50;
    std::vector<std::pair<size_t, size_t>> pieces;
    size_t start = 0;
    while (count - start > longest) {
        size_t cut = start + longest;
        float quietest = 2.0f;
        for (size_t at = start + longest / 2; at + window <= start + longest; at += step) {
            const float level = voice_level(samples + at, window);
            if (level < quietest) {
                quietest = level;
                cut = at + window / 2;
            }
        }
        pieces.emplace_back(start, cut - start);
        start = cut;
    }
    if (count > start) pieces.emplace_back(start, count - start);
    return pieces;
}
}
