// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "model-artwork.h"

#include <cstdint>
#include <memory>
#include <stdexcept>
#include <string_view>

#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define STBI_ONLY_PNG
#define STBI_NO_STDIO
#define STBI_MAX_DIMENSIONS 384
#include "stb/stb_image.h"

namespace sparkmoe {

std::string clean_model_artwork(const std::string & bytes) {
    const std::string_view signature("\x89PNG\r\n\x1a\n", 8);
    if (bytes.size() > model_artwork_limit || bytes.compare(0, signature.size(), signature) != 0) {
        throw std::runtime_error("Invalid model image");
    }
    std::string result(signature);
    bool ended = false;
    for (size_t at = signature.size(); bytes.size() - at >= 12;) {
        uint32_t length = 0;
        for (size_t i = 0; i < 4; ++i) length = (length << 8) | static_cast<unsigned char>(bytes[at + i]);
        if (length > bytes.size() - at - 12) throw std::runtime_error("Truncated model image");
        const std::string_view type(bytes.data() + at + 4, 4);
        if (type == "IHDR" || type == "PLTE" || type == "IDAT" || type == "IEND" || type == "tRNS") {
            result.append(bytes, at, length + 12);
        }
        at += length + 12;
        if (type == "IEND") {
            ended = length == 0 && at == bytes.size();
            break;
        }
    }
    int width = 0, height = 0;
    const auto * input = reinterpret_cast<const stbi_uc *>(result.data());
    if (!ended || !stbi_info_from_memory(input, static_cast<int>(result.size()), &width, &height, nullptr) ||
        width < 1 || height < 1 || width > STBI_MAX_DIMENSIONS || height > STBI_MAX_DIMENSIONS) {
        throw std::runtime_error("Invalid model image dimensions");
    }
    const std::unique_ptr<stbi_uc, decltype(&stbi_image_free)> decoded(
        stbi_load_from_memory(input, static_cast<int>(result.size()), &width, &height, nullptr, STBI_rgb_alpha), stbi_image_free);
    if (!decoded) throw std::runtime_error("Unreadable model image");
    return result;
}

}
