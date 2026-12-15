// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <string>
#include <utility>
#include <vector>

namespace sparkmoe {
// A ZIP archive without compression. Each file is a UTF-8 name and its content. The total must stay under 4 GB.
std::string zip_store(const std::vector<std::pair<std::string, std::string>> & files);
// Replaces a folder in a text with a short name, in the ways a path is written: either slash, doubled backslashes as in JSON, any letter case.
std::string hide_folder(const std::string & text, const std::string & folder, const std::string & name);
}
