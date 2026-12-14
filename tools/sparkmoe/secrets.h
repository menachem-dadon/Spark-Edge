// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <string>

namespace sparkmoe {
// Encrypts a secret for the current Windows user (DPAPI), so a copy of the settings folder does not give it away.
// Both throw when this is not possible: on another computer, for another user, or outside the Windows build.
std::string protect_secret(const std::string & value);
std::string unprotect_secret(const std::string & value);
// The same as text, to keep inside a JSON file.
std::string seal_secret(const std::string & value);
std::string open_secret(const std::string & sealed);
}
