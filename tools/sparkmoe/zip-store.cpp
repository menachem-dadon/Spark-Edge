// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "zip-store.h"
#include <array>
#include <cstdint>
#include <ctime>
#include <stdexcept>

namespace sparkmoe {
namespace {
uint32_t crc32(const std::string & data) {
    static const auto table = []() {
        std::array<uint32_t, 256> values{};
        for (uint32_t i = 0; i < 256; ++i) {
            uint32_t value = i;
            for (int bit = 0; bit < 8; ++bit) value = (value >> 1) ^ (value & 1 ? 0xEDB88320u : 0u);
            values[i] = value;
        }
        return values;
    }();
    uint32_t crc = 0xFFFFFFFFu;
    for (const unsigned char c : data) crc = (crc >> 8) ^ table[(crc ^ c) & 0xFF];
    return crc ^ 0xFFFFFFFFu;
}

void put(std::string & out, uint64_t value, int bytes) {
    for (int i = 0; i < bytes; ++i) out.push_back(static_cast<char>((value >> (8 * i)) & 0xFF));
}

char folded(char c) {
    return c >= 'A' && c <= 'Z' ? static_cast<char>(c - 'A' + 'a') : c;
}
}

std::string zip_store(const std::vector<std::pair<std::string, std::string>> & files) {
    const std::time_t now = std::time(nullptr);
    std::tm day{};
#if defined(_WIN32)
    localtime_s(&day, &now);
#else
    localtime_r(&now, &day);
#endif
    const uint32_t stamp = (static_cast<uint32_t>(day.tm_year - 80) << 25) | (static_cast<uint32_t>(day.tm_mon + 1) << 21) | (static_cast<uint32_t>(day.tm_mday) << 16) |
        (static_cast<uint32_t>(day.tm_hour) << 11) | (static_cast<uint32_t>(day.tm_min) << 5) | (static_cast<uint32_t>(day.tm_sec) / 2);
    std::string out, directory;
    for (const auto & [name, content] : files) {
        const uint64_t offset = out.size();
        std::string fields;
        put(fields, 20, 2);             // version that can read it
        put(fields, 0x0800, 2);         // the name is UTF-8
        put(fields, 0, 2);              // stored without compression
        put(fields, stamp, 4);
        put(fields, crc32(content), 4);
        put(fields, content.size(), 4);
        put(fields, content.size(), 4);
        put(fields, name.size(), 2);
        put(fields, 0, 2);
        put(out, 0x04034B50, 4);
        out += fields + name + content;
        put(directory, 0x02014B50, 4);
        put(directory, 20, 2);
        directory += fields;
        put(directory, 0, 2);           // comment
        put(directory, 0, 2);           // disk
        put(directory, 0, 2);           // internal attributes
        put(directory, 0, 4);           // external attributes
        put(directory, offset, 4);
        directory += name;
        if (out.size() > 0xFFFFFFFFull) throw std::runtime_error("The archive is too large.");
    }
    const uint64_t start = out.size();
    out += directory;
    put(out, 0x06054B50, 4);
    put(out, 0, 4);
    put(out, files.size(), 2);
    put(out, files.size(), 2);
    put(out, directory.size(), 4);
    put(out, start, 4);
    put(out, 0, 2);
    return out;
}

std::string hide_folder(const std::string & text, const std::string & folder, const std::string & name) {
    if (folder.empty()) return text;
    const auto slash = [](char c) { return c == '/' || c == '\\'; };
    std::string out;
    out.reserve(text.size());
    for (size_t at = 0; at < text.size();) {
        size_t end = at, part = 0;
        while (part < folder.size() && end < text.size()) {
            if (slash(folder[part])) {
                if (!slash(text[end])) break;
                // a backslash is doubled inside JSON, and some programs write more
                while (end < text.size() && slash(text[end])) ++end;
                while (part < folder.size() && slash(folder[part])) ++part;
                continue;
            }
            if (folded(folder[part]) != folded(text[end])) break;
            ++part;
            ++end;
        }
        if (part == folder.size()) {
            out += name;
            at = end;
        } else {
            out.push_back(text[at++]);
        }
    }
    return out;
}
}
