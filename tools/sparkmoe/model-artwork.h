// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#pragma once

#include <string>

namespace sparkmoe {

constexpr size_t model_artwork_limit = 1024 * 1024;

// Validate a small PNG made by the UI and discard optional chunks that can carry metadata.
std::string clean_model_artwork(const std::string & bytes);

}
