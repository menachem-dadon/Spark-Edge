// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "model-library.h"
#include "sampling-values.h"
#include "preset.h"
#include "gguf.h"

#include <algorithm>
#include <cctype>
#include <fstream>
#include <limits>
#include <memory>
#include <regex>
#include <set>
#include <stdexcept>
#include <vector>
#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#else
#include <sys/stat.h>
#endif

namespace sparkmoe {
void atomic_write(const std::filesystem::path & path, const std::string & content, bool backup) {
    const auto pending = std::filesystem::path(path.native() + std::filesystem::path(".pending").native());
    {
        std::ofstream output(pending, std::ios::binary | std::ios::trunc);
        if (!output || !output.write(content.data(), static_cast<std::streamsize>(content.size())).flush()) {
            throw std::runtime_error("Cannot save settings. Check free space and folder permissions.");
        }
    }
    if (backup && std::filesystem::exists(path)) {
        std::filesystem::copy_file(path, std::filesystem::path(path.native() + std::filesystem::path(".bak").native()),
            std::filesystem::copy_options::overwrite_existing);
    }
#if defined(_WIN32)
    if (!MoveFileExW(pending.c_str(), path.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        throw std::runtime_error("Cannot replace the settings file.");
    }
#else
    std::filesystem::rename(pending, path);
#endif
}

int64_t files_added_ms(const std::vector<std::filesystem::path> & files) {
    int64_t newest = 0;
    for (const auto & file : files) {
#if defined(_WIN32)
        WIN32_FILE_ATTRIBUTE_DATA data{};
        if (!GetFileAttributesExW(file.c_str(), GetFileExInfoStandard, &data)) continue;
        // A copied file keeps the old time of its last change, and a downloaded one is created before it is whole.
        for (const auto & time : {data.ftCreationTime, data.ftLastWriteTime}) {
            const int64_t ticks = (static_cast<int64_t>(time.dwHighDateTime) << 32) | time.dwLowDateTime;
            newest = std::max(newest, ticks / 10000 - 11644473600000LL);
        }
#else
        struct stat data{};
        if (stat(file.c_str(), &data) == 0) newest = std::max(newest, static_cast<int64_t>(data.st_mtime) * 1000);
#endif
    }
    return newest;
}

file_removal::file_removal(const std::vector<std::filesystem::path> & list) : files(list) {
#if defined(_WIN32)
    for (const auto & file : files) {
        const auto attributes = GetFileAttributesW(file.c_str());
        if (attributes != INVALID_FILE_ATTRIBUTES && (attributes & FILE_ATTRIBUTE_READONLY)) SetFileAttributesW(file.c_str(), attributes & ~FILE_ATTRIBUTE_READONLY);
        HANDLE handle = INVALID_HANDLE_VALUE;
        // a virus scanner or the search of Windows holds a file only for a moment
        for (int attempt = 0; attempt < 15; ++attempt) {
            handle = CreateFileW(file.c_str(), DELETE, 0, nullptr, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, nullptr);
            if (handle != INVALID_HANDLE_VALUE || GetLastError() != ERROR_SHARING_VIOLATION) break;
            Sleep(200);
        }
        FILE_DISPOSITION_INFO remove{TRUE};
        if (handle != INVALID_HANDLE_VALUE) handles.push_back(handle);
        if (handle == INVALID_HANDLE_VALUE || !SetFileInformationByHandle(handle, FileDispositionInfo, &remove, sizeof(remove))) {
            release(false);
            throw file_in_use(file.filename().u8string());
        }
    }
#endif
}

file_removal::~file_removal() { release(false); }

void file_removal::commit() {
    release(true);
#if !defined(_WIN32)
    std::error_code error;
    for (const auto & file : files) std::filesystem::remove(file, error);
#endif
}

void file_removal::release(bool remove) {
#if defined(_WIN32)
    for (auto * handle : handles) {
        FILE_DISPOSITION_INFO stay{FALSE};
        if (!remove) SetFileInformationByHandle(handle, FileDispositionInfo, &stay, sizeof(stay));
        CloseHandle(handle);
    }
#else
    (void) remove;
#endif
    handles.clear();
}

void remove_download_leftovers(const std::filesystem::path & folder) {
    std::error_code error;
    if (!std::filesystem::is_regular_file(folder / ".spark-edge-source.json", error)) return;
    std::vector<std::filesystem::path> own;
    for (std::filesystem::directory_iterator entry(folder, error), end; !error && entry != end; entry.increment(error)) {
        const auto name = entry->path().filename().u8string();
        const auto extension = entry->path().extension().u8string();
        // the version mark of a finished file, or one of the two hidden files of a download
        if (name.rfind(".spark-edge-", 0) == 0 || extension == ".etag") own.push_back(entry->path());
        else return;
    }
    if (error) return;
    for (const auto & file : own) std::filesystem::remove(file, error);
    std::filesystem::remove(folder, error);
}

std::string model_slug(const std::string & name) {
    std::string result;
    for (unsigned char c : name) {
        if (c < 128 && std::isalnum(c)) result.push_back(static_cast<char>(std::tolower(c)));
        else if ((c == '.' || c == '_' || c == '-') && !result.empty()) result.push_back(c == '_' ? '-' : c);
        else if (!result.empty() && result.back() != '-') result.push_back('-');
        if (result.size() >= 72) break;
    }
    while (!result.empty() && (result.back() == '-' || result.back() == '.')) result.pop_back();
    return result.empty() ? "model" : result;
}

namespace {
std::string lower_ascii(std::string text) {
    std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return text;
}

std::string string_of(const library_json & metadata, const char * key) {
    if (!metadata.is_object()) return {};
    const auto found = metadata.find(key);
    if (found == metadata.end() || !found->is_string()) return {};
    return found->get<std::string>();
}

// Letters and digits only, in lower case: "30B-A3B" and "30b a3b" give the same key.
std::string name_key(const std::string & text) {
    std::string key;
    for (unsigned char c : text) if (c >= 128 || std::isalnum(c)) key.push_back(static_cast<char>(c < 128 ? std::tolower(c) : c));
    return key;
}

bool contains_key(const std::string & text, const std::string & part) {
    const auto key = name_key(part);
    return !key.empty() && name_key(text).find(key) != std::string::npos;
}

// A model size such as 4B, 0.8B, 176M, 8x7B, 35B-A3B or E4B, between separators.
const std::regex & size_pattern() {
    static const std::regex pattern(R"((^|[-_. ])((?:\d+x)?\d+(?:\.\d+)?[bmt](?:[-_ ]a\d+(?:\.\d+)?b)?|e\d+(?:\.\d+)?b)(?=$|[-_. ]))", std::regex::icase);
    return pattern;
}

// "35b-a3b" becomes "35B A3B", "8X7B" becomes "8x7B".
std::string normal_size(std::string size) {
    for (auto & c : size) {
        if (c == '-' || c == '_') c = ' ';
        else c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
    }
    const auto times = size.find('X');
    if (times != std::string::npos && times > 0 && std::isdigit(static_cast<unsigned char>(size[times - 1]))) size[times] = 'x';
    return size;
}

std::string size_in(const std::string & text) {
    std::smatch match;
    return std::regex_search(text, match, size_pattern()) ? normal_size(match[2].str()) : std::string();
}

bool number_run(const std::string & text) {
    return !text.empty() && std::all_of(text.begin(), text.end(), [](unsigned char c) { return std::isdigit(c) || c == '.'; }) &&
        std::isdigit(static_cast<unsigned char>(text.front()));
}

// Hyphens and underscores become spaces. A hyphen between two plain numbers stays, as in a date or a version (2024-05).
std::string spaced(const std::string & text) {
    auto is_separator = [](char c) { return c == '-' || c == '_' || c == ' '; };
    std::string result;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        if (c != '-' && c != '_') { result.push_back(c); continue; }
        size_t left = i, right = i + 1;
        while (left > 0 && !is_separator(text[left - 1])) --left;
        while (right < text.size() && !is_separator(text[right])) ++right;
        const bool keep = c == '-' && number_run(text.substr(left, i - left)) && number_run(text.substr(i + 1, right - i - 1));
        result.push_back(keep ? '-' : ' ');
    }
    return result;
}

// Words that most chat models have, so they do not help to tell models apart.
bool generic_word(const std::string & word) {
    const auto key = lower_ascii(word);
    return key == "it" || key == "instruct" || key == "chat" || key == "gguf" || key == "ud" || key == "hf";
}

const std::regex & quant_pattern() {
    static const std::regex pattern(R"((?:^|[-_.])((?:UD-)?(?:I?Q[1-8](?:_[0-9])?(?:_K)?(?:_[A-Z]{1,3})?|BF16|F16|F32|MXFP4(?:_MOE)?|TQ[12]_0))(?=[-_.]|$))", std::regex::icase);
    return pattern;
}

// Drops quantization labels and generic words, splits on spaces and writes sizes in upper case.
std::string tidy_words(const std::string & text) {
    static const std::regex size_word(R"(((?:\d+x)?\d+(?:\.\d+)?[bmt]|a\d+(?:\.\d+)?b|e\d+(?:\.\d+)?b))", std::regex::icase);
    std::string result, word;
    auto flush = [&]() {
        if (word.empty()) return;
        if (!generic_word(word)) {
            if (std::regex_match(word, size_word)) word = normal_size(word);
            if (!result.empty()) result.push_back(' ');
            result += word;
        }
        word.clear();
    };
    for (const char c : spaced(std::regex_replace(text, quant_pattern(), ""))) {
        if (c == ' ' || c == '\t') flush();
        else word.push_back(c);
    }
    flush();
    return result;
}

// A stem that says nothing about the model, such as "model" or "ggml-model-f16".
bool generic_stem(const std::string & name) {
    const auto key = name_key(tidy_words(name));
    if (key.empty() || key == "model" || key == "ggmlmodel") return true;
    return std::none_of(key.begin(), key.end(), [](unsigned char c) { return std::isalpha(c); });
}
}

std::string quant_of_name(const std::string & file_name) {
    std::string found;
    const auto base = std::filesystem::u8path(file_name).filename().u8string();
    for (std::sregex_iterator match(base.begin(), base.end(), quant_pattern()), end; match != end; ++match) found = (*match)[1].str();
    std::transform(found.begin(), found.end(), found.begin(), [](unsigned char c) { return static_cast<char>(std::toupper(c)); });
    return found;
}

std::string quant_of_file_type(int64_t file_type) {
    static const std::map<int64_t, const char *> names = {{0, "F32"}, {1, "F16"}, {2, "Q4_0"}, {3, "Q4_1"}, {7, "Q8_0"}, {8, "Q5_0"}, {9, "Q5_1"},
        {10, "Q2_K"}, {11, "Q3_K_S"}, {12, "Q3_K_M"}, {13, "Q3_K_L"}, {14, "Q4_K_S"}, {15, "Q4_K_M"}, {16, "Q5_K_S"}, {17, "Q5_K_M"}, {18, "Q6_K"},
        {19, "IQ2_XXS"}, {20, "IQ2_XS"}, {21, "Q2_K_S"}, {22, "IQ3_XS"}, {23, "IQ3_XXS"}, {24, "IQ1_S"}, {25, "IQ4_NL"}, {26, "IQ3_S"},
        {27, "IQ3_M"}, {28, "IQ2_S"}, {29, "IQ2_M"}, {30, "IQ4_XS"}, {31, "IQ1_M"}, {32, "BF16"}, {36, "TQ1_0"}, {37, "TQ2_0"},
        {38, "MXFP4_MOE"}, {39, "NVFP4"}, {40, "Q1_0"}, {41, "Q2_0"}, {42, "F8_E4M3"}};
    const auto found = names.find(file_type);
    return found == names.end() ? std::string() : found->second;
}

std::string model_file_stem(const std::filesystem::path & path) {
    const auto stem = path.stem().u8string();
    const auto shard = stem.rfind("-00001-of-");
    return shard == std::string::npos ? stem : stem.substr(0, shard);
}

namespace {
std::string without_gguf(const std::string & name) {
    const auto key = lower_ascii(name);
    if (key.size() > 5 && (key.compare(key.size() - 5, 5, "-gguf") == 0 || key.compare(key.size() - 5, 5, "_gguf") == 0)) return name.substr(0, name.size() - 5);
    return name;
}

// "owner/name" of the repository a model came from: the note a download leaves in its folder, a Hugging Face cache
// folder (models--owner--name), or a folder named like the repository (owner/name-GGUF).
std::pair<std::string, std::string> repository_of(const std::filesystem::path & path) {
    std::error_code error;
    const auto note = path.parent_path() / ".spark-edge-source.json";
    if (std::filesystem::is_regular_file(note, error)) {
        std::ifstream input(note, std::ios::binary);
        const auto source = library_json::parse(input, nullptr, false);
        const auto repo = source.is_object() ? source.value("repo", std::string()) : std::string();
        const auto slash = repo.find('/');
        if (slash != std::string::npos && slash > 0 && slash + 1 < repo.size()) return {repo.substr(0, slash), repo.substr(slash + 1)};
    }
    for (auto folder = path.parent_path(); !folder.empty() && folder != folder.root_path(); folder = folder.parent_path()) {
        const auto name = folder.filename().u8string();
        if (name.rfind("models--", 0) != 0) continue;
        const auto last = name.rfind("--");
        if (last > 8) return {name.substr(8, last - 8), name.substr(last + 2)};
        return {};
    }
    const auto parent = path.parent_path();
    const auto name = parent.filename().u8string();
    if (without_gguf(name) == name) return {};
    const auto owner = parent.parent_path();
    return {owner.empty() || owner == owner.root_path() ? std::string() : owner.filename().u8string(), name};
}
}

std::string repo_of_path(const std::filesystem::path & path) {
    return without_gguf(repository_of(path).second);
}

std::string source_repo_of_path(const std::filesystem::path & path) {
    const auto [owner, name] = repository_of(path);
    return owner.empty() || name.empty() ? std::string() : owner + "/" + name;
}

bool projector_file(const std::string & file_name) {
    const auto slash = file_name.find_last_of("/\\");
    return lower_ascii(file_name.substr(slash == std::string::npos ? 0 : slash + 1)).find("mmproj") != std::string::npos;
}

std::string owner_of_path(const std::filesystem::path & path) {
    return repository_of(path).first;
}

library_json source_of_path(const std::filesystem::path & path) {
    std::error_code error;
    const auto note = path.parent_path() / ".spark-edge-source.json";
    if (!std::filesystem::is_regular_file(note, error)) return {};
    std::ifstream input(note, std::ios::binary);
    const auto source = library_json::parse(input, nullptr, false);
    if (!source.is_object()) return {};
    const auto maker = source.value("maker", library_json(nullptr));
    static const std::regex account(R"([A-Za-z0-9][A-Za-z0-9_.-]{0,95})");
    if (!maker.is_string()) return {};
    const auto name = maker.get<std::string>();
    if (!std::regex_match(name, account) || name.find("..") != std::string::npos) return {};
    return source;
}

std::filesystem::path maker_image_of(const std::filesystem::path & path) {
    for (const char * type : {"png", "jpg", "webp"}) {
        std::error_code error;
        const auto image = path.parent_path() / (std::string(".spark-edge-maker.") + type);
        if (!std::filesystem::is_regular_file(image, error)) continue;
        const auto size = std::filesystem::file_size(image, error);
        if (!error && size > 0 && size <= maker_image_limit) return image;
    }
    return {};
}

std::string clean_model_name(const library_json & metadata, const std::string & file_stem, const std::string & repo) {
    const auto basename = string_of(metadata, "basename");
    const auto general = string_of(metadata, "name");
    std::string name;
    std::vector<std::string> extras;
    if (!basename.empty()) {
        name = tidy_words(basename);
        for (const char * key : {"finetune", "version"}) {
            const auto part = tidy_words(string_of(metadata, key));
            if (!part.empty()) extras.push_back(part);
        }
    }
    if (name.empty() && !general.empty()) name = tidy_words(general);
    if (name.empty() && !generic_stem(file_stem)) name = tidy_words(file_stem);
    if (name.empty() && !repo.empty()) name = tidy_words(repo);
    if (name.empty()) name = tidy_words(file_stem);
    if (name.empty()) return file_stem;

    // The size is part of the name: people know models as "Qwen3.5 4B".
    std::string size = normal_size(string_of(metadata, "size_label"));
    for (const auto & source : {general, file_stem, repo}) {
        if (!size.empty()) break;
        size = size_in(source);
    }
    if (!size.empty() && size_in(name).empty() && !contains_key(name, size)) name += " " + size;
    for (const auto & part : extras) if (!contains_key(name, part)) name += " " + part;

    // gpt-oss keeps its hyphen, it is a part of the name.
    static const std::regex gpt_oss(R"(\bgpt oss\b)", std::regex::icase);
    name = std::regex_replace(name, gpt_oss, "gpt-oss");
    if (!name.empty() && name[0] >= 'a' && name[0] <= 'z' && lower_ascii(name).rfind("gpt", 0) != 0) name[0] = static_cast<char>(name[0] - 'a' + 'A');
    if (name.size() > 160) name.resize(160);
    return name;
}

namespace {
struct vocab_info {
    std::string type;
    std::vector<std::string> tokens;
    int64_t bos = -1, eos = -1;
    int add_bos = -1, add_eos = -1;
};

vocab_info read_vocab(const std::filesystem::path & path) {
    const gguf_init_params params{true, nullptr};
    std::unique_ptr<gguf_context, decltype(&gguf_free)> metadata(gguf_init_from_file(path.u8string().c_str(), params), gguf_free);
    if (!metadata) throw std::runtime_error("Cannot read model metadata. Check that every model file is complete.");
    vocab_info vocab;
    const auto * context = metadata.get();
    const int64_t type = gguf_find_key(context, "tokenizer.ggml.model");
    if (type >= 0 && gguf_get_kv_type(context, type) == GGUF_TYPE_STRING) vocab.type = gguf_get_val_str(context, type);
    const int64_t tokens = gguf_find_key(context, "tokenizer.ggml.tokens");
    if (tokens >= 0 && gguf_get_kv_type(context, tokens) == GGUF_TYPE_ARRAY && gguf_get_arr_type(context, tokens) == GGUF_TYPE_STRING) {
        const size_t count = gguf_get_arr_n(context, tokens);
        vocab.tokens.reserve(count);
        for (size_t i = 0; i < count; ++i) vocab.tokens.emplace_back(gguf_get_arr_str(context, tokens, i));
    }
    auto number = [&](const char * key) -> int64_t {
        const int64_t id = gguf_find_key(context, key);
        if (id < 0) return -1;
        if (gguf_get_kv_type(context, id) == GGUF_TYPE_UINT32) return gguf_get_val_u32(context, id);
        if (gguf_get_kv_type(context, id) == GGUF_TYPE_INT32) return gguf_get_val_i32(context, id);
        return -1;
    };
    auto flag = [&](const char * key) -> int {
        const int64_t id = gguf_find_key(context, key);
        return id >= 0 && gguf_get_kv_type(context, id) == GGUF_TYPE_BOOL ? (gguf_get_val_bool(context, id) ? 1 : 0) : -1;
    };
    vocab.bos = number("tokenizer.ggml.bos_token_id");
    vocab.eos = number("tokenizer.ggml.eos_token_id");
    vocab.add_bos = flag("tokenizer.ggml.add_bos_token");
    vocab.add_eos = flag("tokenizer.ggml.add_eos_token");
    return vocab;
}
}

// The same rules as common_speculative_are_compatible in the engine: the same tokenizer kind, the same start and end
// tokens, at most 128 tokens more or less, and the same token texts from id 5 on.
std::string draft_vocab_mismatch(const std::filesystem::path & target, const std::filesystem::path & draft) {
    const auto main = read_vocab(target);
    const auto other = read_vocab(draft);
    if (main.tokens.empty() || other.tokens.empty()) return "A model file has no vocabulary.";
    if (main.type != other.type) return "The tokenizer kinds are different.";
    if (main.add_bos != other.add_bos || (main.add_bos == 1 && main.bos != other.bos)) return "The start tokens are different.";
    if (main.add_eos != other.add_eos || (main.add_eos == 1 && main.eos != other.eos)) return "The end tokens are different.";
    const size_t larger = std::max(main.tokens.size(), other.tokens.size()), smaller = std::min(main.tokens.size(), other.tokens.size());
    if (larger - smaller > 128) return "The vocabulary sizes are too different.";
    for (size_t i = 5; i < smaller; ++i) if (main.tokens[i] != other.tokens[i]) return "The vocabularies are different.";
    return {};
}

namespace {
// How the weights of a model divide. Only the first part of a split model has these keys, and its other parts follow them.
struct weight_layout {
    int64_t first_mtp_layer = std::numeric_limits<int64_t>::max();
    std::vector<int64_t> experts, used;     // one number for the whole model, or one for each layer

    static int64_t at(const std::vector<int64_t> & values, int64_t layer) {
        if (values.empty()) return 0;
        return values.size() == 1 || layer < 0 ? values.front() : layer < int64_t(values.size()) ? values[layer] : 0;
    }
    // The part of these expert weights that one token uses.
    uint64_t active(uint64_t count, int64_t layer) const {
        const int64_t total = at(experts, layer), each = at(used, layer);
        return total > 0 && each > 0 && each < total ? count / uint64_t(total) * uint64_t(each) : count;
    }
};

// The layer number in a tensor name such as "blk.12.ffn_up.weight", or -1.
int64_t tensor_layer(const std::string & name) {
    if (name.rfind("blk.", 0) != 0) return -1;
    int64_t layer = -1;
    for (size_t i = 4; i < name.size() && i < 10 && name[i] >= '0' && name[i] <= '9'; ++i) layer = std::max<int64_t>(layer, 0) * 10 + (name[i] - '0');
    return layer;
}

// Tells one file from another without reading all of it (FNV-1a of the start). The start holds the name and the settings of the model.
std::string file_fingerprint(std::ifstream & input) {
    std::string start(256 * 1024, '\0');
    input.clear();
    input.seekg(0);
    input.read(start.data(), static_cast<std::streamsize>(start.size()));
    start.resize(static_cast<size_t>(input.gcount()));
    uint64_t hash = 14695981039346656037ull;
    for (unsigned char c : start) hash = (hash ^ c) * 1099511628211ull;
    char text[17];
    std::snprintf(text, sizeof(text), "%016llx", static_cast<unsigned long long>(hash));
    return text;
}

library_json inspect_file(const std::filesystem::path & path, weight_layout & layout) {
    library_json result = library_json::object();
    std::ifstream input(path, std::ios::binary);
    char magic[4]{};
    uint32_t version = 0;
    uint64_t tensors = 0, keys = 0;
    input.read(magic, 4).read(reinterpret_cast<char *>(&version), 4)
        .read(reinterpret_cast<char *>(&tensors), 8).read(reinterpret_cast<char *>(&keys), 8);
    if (!input || std::string(magic, 4) != "GGUF" || version < 2 || version > 3 || tensors > 1000000 || keys > 1000000) {
        throw std::runtime_error("The file does not contain a supported GGUF model.");
    }
    const gguf_init_params params{true, nullptr};
    std::unique_ptr<gguf_context, decltype(&gguf_free)> metadata(gguf_init_from_file(path.u8string().c_str(), params), gguf_free);
    if (!metadata) throw std::runtime_error("Cannot read model metadata. Check that every model file is complete.");
    auto value = [&](const std::string & key) -> library_json {
        const int64_t id = gguf_find_key(metadata.get(), key.c_str());
        if (id < 0) return nullptr;
        switch (gguf_get_kv_type(metadata.get(), id)) {
            case GGUF_TYPE_STRING: return std::string(gguf_get_val_str(metadata.get(), id));
            case GGUF_TYPE_UINT16: return gguf_get_val_u16(metadata.get(), id);
            case GGUF_TYPE_UINT8: return gguf_get_val_u8(metadata.get(), id);
            case GGUF_TYPE_UINT32: return gguf_get_val_u32(metadata.get(), id);
            case GGUF_TYPE_UINT64: return gguf_get_val_u64(metadata.get(), id);
            case GGUF_TYPE_INT32: return gguf_get_val_i32(metadata.get(), id);
            case GGUF_TYPE_FLOAT32: return gguf_get_val_f32(metadata.get(), id);
            case GGUF_TYPE_BOOL: return gguf_get_val_bool(metadata.get(), id);
            default: return nullptr;
        }
    };
    // A setting that is one number for the whole model, or an array with one for each layer.
    auto numbers = [&](const std::string & key) {
        std::vector<int64_t> list;
        const int64_t id = gguf_find_key(metadata.get(), key.c_str());
        if (id < 0) return list;
        if (gguf_get_kv_type(metadata.get(), id) != GGUF_TYPE_ARRAY) {
            const auto single = value(key);
            if (single.is_number_integer()) list.push_back(single.get<int64_t>());
            return list;
        }
        const auto type = gguf_get_arr_type(metadata.get(), id);
        if (type != GGUF_TYPE_UINT32 && type != GGUF_TYPE_INT32) return list;
        const void * data = gguf_get_arr_data(metadata.get(), id);
        for (size_t i = 0; i < gguf_get_arr_n(metadata.get(), id); ++i) {
            list.push_back(type == GGUF_TYPE_UINT32 ? int64_t(static_cast<const uint32_t *>(data)[i]) : int64_t(static_cast<const int32_t *>(data)[i]));
        }
        return list;
    };
    result["architecture"] = value("general.architecture");
    result["name"] = value("general.name");
    result["file_type"] = value("general.file_type");
    for (const char * key : {"basename", "size_label", "finetune", "version", "organization"}) result[key] = value(std::string("general.") + key);
    std::string quant = quant_of_name(path.filename().u8string());
    if (quant.empty() && result["file_type"].is_number_integer()) quant = quant_of_file_type(result["file_type"].get<int64_t>());
    result["quant"] = quant.empty() ? library_json(nullptr) : library_json(quant);
    // Enough of the vocabulary to find draft models quickly; draft_vocab_mismatch makes the full check.
    {
        const int64_t tokens = gguf_find_key(metadata.get(), "tokenizer.ggml.tokens");
        result["vocab_type"] = value("tokenizer.ggml.model");
        result["vocab_size"] = tokens >= 0 && gguf_get_kv_type(metadata.get(), tokens) == GGUF_TYPE_ARRAY ? library_json(gguf_get_arr_n(metadata.get(), tokens)) : library_json(nullptr);
    }
    const auto arch = result["architecture"].is_string() ? result["architecture"].get<std::string>() : "";
    for (const auto & entry : {"context_length", "embedding_length", "embedding_length_out", "block_count", "expert_count", "expert_used_count", "attention.head_count", "attention.head_count_kv", "attention.key_length", "attention.value_length", "pooling_type"}) {
        result[entry] = value(arch + "." + entry);
    }
    result["split_count"] = value("split.count");
    result["fingerprint"] = file_fingerprint(input);
    // The values that the maker recommends, from generation_config.json at the time of the conversion.
    {
        library_json values = library_json::object();
        for (const auto & [from, to] : std::initializer_list<std::pair<const char *, const char *>>{{"temp", "temperature"}, {"top_k", "top_k"}, {"top_p", "top_p"},
                {"min_p", "min_p"}, {"xtc_probability", "xtc_probability"}, {"xtc_threshold", "xtc_threshold"}, {"penalty_repeat", "repeat_penalty"}, {"penalty_last_n", "repeat_last_n"}}) {
            const auto number = value(std::string("general.sampling.") + from);
            if (!number.is_null()) values[to] = number;
        }
        result["sampling"] = clean_sampling(values);
    }
    // The repositories that the file says it was made from.
    {
        library_json repos = library_json::array();
        for (int i = 0; i < 4; ++i) {
            const auto url = value("general.base_model." + std::to_string(i) + ".repo_url");
            const std::string site = "https://huggingface.co/";
            if (url.is_string() && url.get<std::string>().rfind(site, 0) == 0) repos.push_back(url.get<std::string>().substr(site.size()));
        }
        result["base_repos"] = repos;
    }
    // The speculative decoding type a draft file runs with, as the engine finds it (src/models/dflash.cpp).
    if (arch == "eagle3") result["draft_variant"] = "draft-eagle3";
    else if (arch == "dflash") {
        if (gguf_find_tensor(metadata.get(), "markov_w1.weight") >= 0) result["draft_variant"] = "draft-dspark";
        else if (gguf_find_tensor(metadata.get(), "selector_hidden.weight") >= 0) result["draft_variant"] = "draft-dflash2";
        else if (gguf_find_key(metadata.get(), "lilicorr.hidden_size") >= 0) result["draft_variant"] = "draft-lilicorr";
        else result["draft_variant"] = "draft-dflash";
    }
    // A model with a next-token prediction layer can use MTP.
    const auto nextn = value(arch + ".nextn_predict_layers");
    result["supports_mtp"] = nextn.is_number_integer() && nextn.get<int64_t>() > 0;
    if (!arch.empty()) {
        layout = {};
        layout.experts = numbers(arch + ".expert_count");
        layout.used = numbers(arch + ".expert_used_count");
        // The MTP layers are the last ones. A file with nothing else is a draft file, and all of it counts.
        const auto blocks = result["block_count"];
        if (result["supports_mtp"].get<bool>() && blocks.is_number_integer() && blocks.get<int64_t>() > nextn.get<int64_t>()) {
            layout.first_mtp_layer = blocks.get<int64_t>() - nextn.get<int64_t>();
        }
    }
    // The chat template tells which message kinds the model knows.
    const auto chat_template = value("tokenizer.chat_template");
    result["has_chat_template"] = chat_template.is_string();
    result["supports_tools"] = nullptr;
    result["supports_reasoning"] = nullptr;
    if (chat_template.is_string()) {
        const auto text = chat_template.get<std::string>();
        result["supports_tools"] = text.find("tools") != std::string::npos || text.find("tool_call") != std::string::npos;
        result["supports_reasoning"] = text.find("<think>") != std::string::npos || text.find("enable_thinking") != std::string::npos ||
            text.find("reasoning_content") != std::string::npos || text.find("thinking") != std::string::npos;
    }
    uint64_t expert_bytes = 0, resident_bytes = 0, streamed_bytes = 0, param_count = 0, expert_params = 0;
    uint64_t active_expert_params = 0, ple_params = 0, mtp_params = 0;
    bool main_layers = false;
    const auto file_size = std::filesystem::file_size(path);
    for (int64_t i = 0; i < gguf_get_n_tensors(metadata.get()); ++i) {
        const std::string name = gguf_get_tensor_name(metadata.get(), i);
        const uint64_t end = gguf_get_data_offset(metadata.get()) + gguf_get_tensor_offset(metadata.get(), i) + gguf_get_tensor_size(metadata.get(), i);
        if (end > file_size) throw std::runtime_error("The model file is incomplete. Download it again or resume the download.");
        const auto type = gguf_get_tensor_type(metadata.get(), i);
        const size_t type_size = type >= 0 && type < GGML_TYPE_COUNT ? ggml_type_size(type) : 0;
        const uint64_t count = type_size ? gguf_get_tensor_size(metadata.get(), i) / type_size * uint64_t(ggml_blck_size(type)) : 0;
        // The published size of a model leaves out its per-layer embedding table and its MTP layers, so each has a number of its own.
        const int64_t layer = tensor_layer(name);
        main_layers = main_layers || (layer >= 0 && layer < layout.first_mtp_layer);
        if (name == "per_layer_token_embd.weight") ple_params += count;
        else if (layer >= layout.first_mtp_layer) mtp_params += count;
        else {
            param_count += count;
            if (name.find("_exps.") != std::string::npos || name.find("_chexps.") != std::string::npos) {
                expert_params += count;
                active_expert_params += layout.active(count, layer);
            }
        }
        if (name.find("_exps.") != std::string::npos) expert_bytes += gguf_get_tensor_size(metadata.get(), i);
        // qwen4exp reads the rows of this table from disk through a small cache; discover_models checks the architecture
        else if (name == "per_layer_token_embd.weight") streamed_bytes += gguf_get_tensor_size(metadata.get(), i);
        else resident_bytes += gguf_get_tensor_size(metadata.get(), i);
    }
    result["expert_bytes"] = expert_bytes;
    result["resident_bytes"] = resident_bytes;
    result["streamed_bytes"] = streamed_bytes;
    result["params"] = param_count;
    result["expert_params"] = expert_params;
    // Used for each token: the shared weights, and the share of the experts that a token uses.
    result["active_params"] = param_count - expert_params + active_expert_params;
    result["ple_params"] = ple_params;
    result["mtp_params"] = mtp_params;
    // A file with MTP layers and no others runs only with its model, never as a draft model of its own. The first part of a split model can hold any layers.
    const auto blocks = result["block_count"], parts = result["split_count"];
    const bool split = parts.is_number_integer() && parts.get<int64_t>() > 1;
    result["mtp_only"] = result["supports_mtp"].get<bool>() && !split && (!main_layers || (blocks.is_number_integer() && blocks.get<int64_t>() <= nextn.get<int64_t>()));
    return result;
}
}

library_json inspect_model(const std::filesystem::path & path) {
    weight_layout layout;
    return inspect_file(path, layout);
}

std::string model_chat_template(const std::filesystem::path & path) {
    const gguf_init_params params{true, nullptr};
    std::unique_ptr<gguf_context, decltype(&gguf_free)> metadata(gguf_init_from_file(path.u8string().c_str(), params), gguf_free);
    if (!metadata) throw std::runtime_error("Cannot read model metadata. Check that every model file is complete.");
    const int64_t id = gguf_find_key(metadata.get(), "tokenizer.chat_template");
    if (id < 0 || gguf_get_kv_type(metadata.get(), id) != GGUF_TYPE_STRING) return {};
    return gguf_get_val_str(metadata.get(), id);
}

model_files model_directory_snapshot(const std::filesystem::path & path) {
    model_files files;
    if (path.empty()) return files;
    std::error_code error;
    std::filesystem::recursive_directory_iterator entry(path, std::filesystem::directory_options::skip_permission_denied, error);
    const std::filesystem::recursive_directory_iterator end;
    while (entry != end) {
        auto extension = entry->path().extension().u8string();
        std::transform(extension.begin(), extension.end(), extension.begin(),
            [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (extension == ".gguf" && entry->is_regular_file(error) && !error) {
            const auto modified = entry->last_write_time(error);
            if (!error) {
                const auto size = entry->file_size(error);
                if (!error) files.emplace(entry->path(), std::make_pair(modified, size));
            }
        }
        error.clear();
        entry.increment(error);
    }
    return files;
}

std::string model_key(const library_json & model) {
    const auto metadata = model.value("metadata", library_json::object());
    const auto print = metadata.is_object() ? metadata.value("fingerprint", library_json(nullptr)) : library_json(nullptr);
    const auto size = model.value("size_bytes", library_json(nullptr));
    return (print.is_string() ? print.get<std::string>() : model.value("path", std::string())) + "|" + (size.is_number_integer() ? std::to_string(size.get<int64_t>()) : "0");
}

std::string model_purpose(const library_json & model) {
    const auto metadata = model.value("metadata", library_json::object());
    if (!metadata.is_object()) return {};
    const auto architecture = metadata.value("architecture", library_json(nullptr));
    const auto pooling = metadata.value("pooling_type", library_json(nullptr));
    // LLAMA_POOLING_TYPE_RANK, then MEAN, CLS and LAST. A chat model has no pooling type.
    if (pooling == 4) return "rerank";
    if (pooling == 1 || pooling == 2 || pooling == 3) return "embedding";
    static const std::set<std::string> encoders = {"bert", "modern-bert", "nomic-bert", "nomic-bert-moe", "neo-bert", "jina-bert-v2",
        "jina-bert-v3", "eurobert", "gemma-embedding", "gemma-embedding2", "llama-embed", "t5encoder"};
    return architecture.is_string() && encoders.count(architecture.get<std::string>()) ? "embedding" : "";
}

bool is_draft_model(const library_json & model) {
    const auto metadata = model.value("metadata", library_json::object());
    const auto architecture = metadata.is_object() ? metadata.value("architecture", library_json(nullptr)) : library_json(nullptr);
    if (architecture == "dflash" || architecture == "dspark" || architecture == "lilicorr" || architecture == "eagle3") return true;
    // The MTP file of Gemma 4 has an architecture of its own: gemma4-assistant.
    if (architecture == "gemma4-assistant") return true;

    const auto name = std::filesystem::u8path(model.value("path", std::string{})).stem().u8string();
    static const std::regex draft_name(
        R"((^|[-_. ])(dspark|dflash2?|lilicorr|eagle3)([-_. ]|$)|^mtp[-_. ]|[-_. ]mtp$)",
        std::regex::icase);
    return std::regex_search(name, draft_name);
}

// What a projector (mmproj) lets its model take. A file that does not say reads images, as every one of them once did.
static library_json projector_abilities(const std::filesystem::path & path) {
    const gguf_init_params params{true, nullptr};
    const std::unique_ptr<gguf_context, decltype(&gguf_free)> metadata(gguf_init_from_file(path.u8string().c_str(), params), gguf_free);
    const auto has = [&](const char * key) {
        const int64_t id = metadata ? gguf_find_key(metadata.get(), key) : -1;
        return id >= 0 && gguf_get_kv_type(metadata.get(), id) == GGUF_TYPE_BOOL && gguf_get_val_bool(metadata.get(), id);
    };
    const bool audio = has("clip.has_audio_encoder");
    return {{"vision", !audio || has("clip.has_vision_encoder")}, {"audio", audio}};
}

library_json hearing_part(const library_json & model) {
    if (!model.value("mmproj", std::string()).empty()) return nullptr;
    const auto metadata = model.value("metadata", library_json::object());
    if (metadata.value("architecture", library_json(nullptr)) != "gemma4") return nullptr;
    const auto width = metadata.value("embedding_length", library_json(nullptr));
    const auto part = [](const std::string & size, const std::string & revision, const std::string & sha256, uint64_t bytes) -> library_json {
        const auto file = "mmproj-gemma-4-" + size + "-it-Q8_0.gguf";
        return {{"url", "https://huggingface.co/ggml-org/gemma-4-" + size + "-it-GGUF/resolve/" + revision + "/" + file}, {"file", file}, {"sha256", sha256}, {"size_bytes", bytes},
            {"vision", true}, {"audio", true}};
    };
    if (width == 1536) return part("E2B", "2a8538c2e2d4687953a86c422c7c623cfd022880", "042cc2561806cd3b5cb5efb25cab76911e3100c43cc09d854904f921924b1429", 557368096);
    if (width == 2560) return part("E4B", "8903cb408c7df39cde2ed15fac397e6d7be92951", "9257f21a0f5358204b4a612cff83fad2e56412f4f607f0049331ce60c0cf9d34", 559874848);
    return nullptr;
}

library_json discover_models(const std::filesystem::path & source) {
    const auto path = std::filesystem::weakly_canonical(source);
    const bool single = std::filesystem::is_regular_file(path);
    if (!single && !std::filesystem::is_directory(path)) throw std::runtime_error("Select a readable GGUF file or model folder.");
    common_preset_context context(LLAMA_EXAMPLE_SERVER);
    const auto presets = context.load_from_models_dir((single ? path.parent_path() : path).u8string());
    library_json result = library_json::array();
    for (const auto & item : presets) {
        std::string model, projector, draft;
        item.second.get_option("LLAMA_ARG_MODEL", model);
        item.second.get_option("LLAMA_ARG_MMPROJ", projector);
        item.second.get_option("LLAMA_ARG_SPEC_DRAFT_MODEL", draft);
        const auto model_path = std::filesystem::weakly_canonical(std::filesystem::u8path(model));
        if (single && model_path != path) continue;
        library_json entry = {{"path", model_path.u8string()}, {"legacy_ids", {item.first}},
            {"display_name", model_path.stem().u8string()}, {"favorite", false}, {"available", true},
            {"size_bytes", std::filesystem::file_size(model_path)}, {"mmproj", projector}, {"mtp_model", draft}};
        const std::string stem = model_path.stem().u8string();
        const auto shard = stem.rfind("-00001-of-");
        // The id comes from the file name, so it does not change when the shown name gets better.
        entry["id"] = model_slug(model_file_stem(model_path));
        try {
            weight_layout layout;
            auto metadata = inspect_file(model_path, layout);
            entry["files"] = library_json::array({model_path.u8string()});
            const auto split = metadata.value("split_count", library_json(nullptr));
            if (split.is_number_integer() && split.get<int>() > 1) {
                const int count = split.get<int>();
                if (count > 99999 || shard == std::string::npos) throw std::runtime_error("The split model filename is invalid.");
                uint64_t bytes = entry["size_bytes"].get<uint64_t>();
                for (int part = 2; part <= count; ++part) {
                    char suffix[32];
                    std::snprintf(suffix, sizeof(suffix), "-%05d-of-%05d.gguf", part, count);
                    const auto file = model_path.parent_path() / std::filesystem::u8path(stem.substr(0, shard) + suffix);
                    if (!std::filesystem::is_regular_file(file)) throw std::runtime_error("A model part is missing. Add all GGUF parts to the same folder.");
                    const auto part_metadata = inspect_file(file, layout);
                    for (const char * key : {"resident_bytes", "expert_bytes", "streamed_bytes", "params", "expert_params", "active_params", "ple_params", "mtp_params"}) {
                        metadata[key] = metadata[key].get<uint64_t>() + part_metadata[key].get<uint64_t>();
                    }
                    bytes += std::filesystem::file_size(file);
                    entry["files"].push_back(file.u8string());
                }
                entry["size_bytes"] = bytes;
            }
            // only qwen4exp streams the per-layer embedding table, other models keep it with the resident weights
            // They read one row of it for each token, so Windows can take back the memory of the rest: table_bytes.
            if (metadata["architecture"] != "qwen4exp") {
                metadata["table_bytes"] = metadata["streamed_bytes"];
                metadata["resident_bytes"] = metadata["resident_bytes"].get<uint64_t>() + metadata["streamed_bytes"].get<uint64_t>();
                metadata["streamed_bytes"] = 0;
            }
            if (!projector.empty()) {
                entry["projector"] = projector_abilities(std::filesystem::u8path(projector));
                metadata["resident_bytes"] = metadata["resident_bytes"].get<uint64_t>() + std::filesystem::file_size(std::filesystem::u8path(projector));
            }
            entry["metadata"] = std::move(metadata);
        }
        catch (const std::exception & error) { entry["metadata"] = library_json::object(); entry["error"] = error.what(); entry["available"] = false; }
        if (entry["metadata"].is_object()) {
            auto & metadata = entry["metadata"];
            if (!metadata.contains("quant") || metadata["quant"].is_null()) {
                const auto quant = quant_of_name(model_path.filename().u8string());
                metadata["quant"] = quant.empty() ? library_json(nullptr) : library_json(quant);
            }
            const auto owner = owner_of_path(model_path);
            if (!owner.empty()) metadata["repo_owner"] = owner;
            const auto source = source_of_path(model_path);
            if (source.is_object()) {
                metadata["maker"] = source["maker"];
                const auto relation = source.value("relation", library_json(nullptr));
                if (relation == "quantized" || relation == "finetune" || relation == "adapter" || relation == "merge") metadata["source_relation"] = relation;
                for (const auto & [from, to] : std::initializer_list<std::pair<const char *, const char *>>{{"repo", "source_repo"}, {"base", "source_base"}}) {
                    const auto text = source.value(from, library_json(nullptr));
                    if (text.is_string() && text.get<std::string>().size() <= 200) metadata[to] = text;
                }
            }
        }
        entry["maker_image"] = !maker_image_of(model_path).empty();
        std::vector<std::filesystem::path> files;
        for (const auto & file : entry.value("files", library_json::array({model_path.u8string()}))) files.push_back(std::filesystem::u8path(file.get<std::string>()));
        entry["added_ms"] = files_added_ms(files);
        entry["auto_name"] = clean_model_name(entry["metadata"], model_file_stem(model_path), repo_of_path(model_path));
        entry["display_name"] = entry["auto_name"];
        entry["name_custom"] = false;
        result.push_back(std::move(entry));
    }
    if (single && result.empty()) throw std::runtime_error("Select the first GGUF part, or select the folder containing all parts.");
    return result;
}
}
