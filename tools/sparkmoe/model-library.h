// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once

#include <filesystem>
#include <map>
#include <stdexcept>
#include <string>
#include <vector>
#include <nlohmann/json.hpp>

namespace sparkmoe {
using library_json = nlohmann::ordered_json;
using model_files = std::map<std::filesystem::path, std::pair<std::filesystem::file_time_type, uintmax_t>>;
model_files model_directory_snapshot(const std::filesystem::path & path);
bool is_draft_model(const library_json & model);
// The file (mmproj) that adds hearing and sight to a model that has none: {url, file, sha256, size_bytes, vision, audio}, or null.
// Known for Gemma 4 E2B and E4B. model-parts.h looks for the parts of the other models.
library_json hearing_part(const library_json & model);
// The same file has the same key in every folder: its size and a hash of its start. A model that was not read yet has its path in it.
std::string model_key(const library_json & model);
// "embedding" or "rerank" for a model that compares texts and cannot chat, else an empty string.
std::string model_purpose(const library_json & model);
library_json discover_models(const std::filesystem::path & path);
library_json inspect_model(const std::filesystem::path & path);
// The chat template stored in a GGUF file, or an empty string.
std::string model_chat_template(const std::filesystem::path & path);
std::string model_slug(const std::string & name);
// The name shown for a model: from the GGUF metadata first, else from the file name, else from the download folder.
std::string clean_model_name(const library_json & metadata, const std::string & file_stem, const std::string & repo);
// The repository name of a download folder ("models--org--repo" or "repo-GGUF"), or an empty string.
std::string repo_of_path(const std::filesystem::path & path);
// "owner/name" of the repository that a model came from, or an empty string.
std::string source_repo_of_path(const std::filesystem::path & path);
// The owner of the repository of a download folder, or an empty string.
std::string owner_of_path(const std::filesystem::path & path);
// Whether a file is a part of a model (mmproj) and not a model, as the engine tells it by the name.
bool projector_file(const std::string & file_name);
// The quantization label in a file name, such as Q4_K_M, or an empty string.
std::string quant_of_name(const std::string & file_name);
// The quantization label of a GGUF general.file_type value, or an empty string.
std::string quant_of_file_type(int64_t file_type);
// The file name of a model without ".gguf" and without the "-00001-of-0000N" part suffix.
std::string model_file_stem(const std::filesystem::path & path);
// An empty string when the engine accepts draft as a draft model for target, else the reason.
std::string draft_vocab_mismatch(const std::filesystem::path & target, const std::filesystem::path & draft);
// The maker of a downloaded model, from the note a download leaves in its folder, or an empty string.
library_json source_of_path(const std::filesystem::path & path);
// The image of that maker, saved next to the model by the download, or an empty path.
std::filesystem::path maker_image_of(const std::filesystem::path & path);
constexpr size_t maker_image_limit = 512 * 1024;
// When a model came to this computer, in Unix milliseconds: the newest creation or change of its files. 0 when they are not there.
int64_t files_added_ms(const std::vector<std::filesystem::path> & files);
// Another program holds a file that has to go.
struct file_in_use : std::runtime_error {
    explicit file_in_use(const std::string & file) : std::runtime_error("Another program uses the file " + file + "."), file(file) {}
    std::string file;
};
// Files that are deleted together, or not at all. The constructor opens every one of them for deletion and throws
// file_in_use when another program uses one. commit() deletes them; without it they all stay.
class file_removal {
public:
    explicit file_removal(const std::vector<std::filesystem::path> & files);
    ~file_removal();
    file_removal(const file_removal &) = delete;
    file_removal & operator=(const file_removal &) = delete;
    void commit();
private:
    void release(bool remove);
    std::vector<std::filesystem::path> files;
    std::vector<void *> handles;
};
// Removes what a download left next to a model that is deleted now: the note about its source and the image of its maker, and the
// folder when nothing else is in it. A folder without that note belongs to the user and stays as it is.
void remove_download_leftovers(const std::filesystem::path & folder);
void atomic_write(const std::filesystem::path & path, const std::string & content, bool backup = true);
}
