// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "secrets.h"
#include <stdexcept>
#if defined(_WIN32)
#    ifndef NOMINMAX
#        define NOMINMAX
#    endif
#    include <windows.h>
#    include <wincrypt.h>
#endif

namespace sparkmoe {
std::string protect_secret(const std::string & value) {
#if defined(_WIN32)
    DATA_BLOB input{static_cast<DWORD>(value.size()), reinterpret_cast<BYTE *>(const_cast<char *>(value.data()))};
    DATA_BLOB output{};
    if (!CryptProtectData(&input, L"Spark Edge", nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)) throw std::runtime_error("Cannot protect the secret for this Windows user.");
    std::string result(reinterpret_cast<const char *>(output.pbData), output.cbData);
    LocalFree(output.pbData);
    return result;
#else
    (void) value;
    throw std::runtime_error("Saving a secret needs the Windows desktop build.");
#endif
}

std::string unprotect_secret(const std::string & value) {
#if defined(_WIN32)
    DATA_BLOB input{static_cast<DWORD>(value.size()), reinterpret_cast<BYTE *>(const_cast<char *>(value.data()))};
    DATA_BLOB output{};
    if (!CryptUnprotectData(&input, nullptr, nullptr, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &output)) throw std::runtime_error("Cannot read the saved secret. Enter it again.");
    std::string result(reinterpret_cast<const char *>(output.pbData), output.cbData);
    SecureZeroMemory(output.pbData, output.cbData);
    LocalFree(output.pbData);
    return result;
#else
    (void) value;
    throw std::runtime_error("Saving a secret needs the Windows desktop build.");
#endif
}

std::string seal_secret(const std::string & value) {
    static const char digits[] = "0123456789abcdef";
    std::string text;
    for (const unsigned char c : protect_secret(value)) {
        text += digits[c >> 4];
        text += digits[c & 15];
    }
    return text;
}

std::string open_secret(const std::string & sealed) {
    const auto digit = [](char c) -> int {
        if (c >= '0' && c <= '9') return c - '0';
        if (c >= 'a' && c <= 'f') return c - 'a' + 10;
        throw std::runtime_error("Cannot read the saved secret. Enter it again.");
    };
    if (sealed.size() % 2) throw std::runtime_error("Cannot read the saved secret. Enter it again.");
    std::string bytes;
    for (size_t i = 0; i < sealed.size(); i += 2) bytes += static_cast<char>(digit(sealed[i]) * 16 + digit(sealed[i + 1]));
    return unprotect_secret(bytes);
}
}
