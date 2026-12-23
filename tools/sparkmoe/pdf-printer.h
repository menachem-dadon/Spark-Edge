// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#pragma once

#include <filesystem>
#include <functional>
#include <string>

namespace sparkmoe {

// Prints one page of the manager to a PDF file, in the browser of the window (WebView2) but with nothing on the screen.
// The page gets no scripts and cannot go to another address.
struct pdf_job {
    std::string url;
    // The same folder as the window, so both use one browser.
    std::filesystem::path user_data_directory;
    std::filesystem::path output;
    std::function<bool()> cancelled;
};

enum class pdf_result { done, cancelled, unavailable, failed };

// Waits until the file is ready. A job that did not finish leaves no file.
pdf_result print_pdf(const pdf_job & job, std::string & error);

}
