// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "model-parts.h"
#include "model-library.h"
#include "sampling-values.h"
#include "gguf.h"
#include "../mtmd/mtmd-impl.h"
#include <algorithm>
#include <chrono>
#include <cstring>
#include <fstream>
#include <memory>
#include <regex>

namespace sparkmoe {
using json = part_json;
namespace {
constexpr size_t most_answers = 2000;
constexpr uint64_t listing_limit = 8 * 1024 * 1024;
constexpr size_t searches_at_once = 6;
// How many repositories and files are opened for one model. They come in the order of their use, so the first one mostly fits.
constexpr int most_repositories = 3;
constexpr int most_files = 4;

// The language models that a part exists for in this engine (conversion/*.py, the classes that write an mmproj).
const std::set<std::string> & seeing_architectures() {
    static const std::set<std::string> names = {
        "bailingmoe3", "chatglm", "clef-omni", "cogvlm", "cohere2", "cohere2moe", "command-r", "deepseek2", "deepseek2-ocr", "deepseek4",
        "deepseek41", "dots1", "dots3note", "ernie4_5", "ernie4_5-moe", "exaone-moe", "exaone4", "gemma3", "gemma3n", "gemma4", "glm4",
        "glm4moe", "glm5-next", "granite", "granitehybrid", "granitemoe", "hunyuan-dense", "hunyuan-moe", "hunyuan_vl", "hy_v4_flash",
        "inkling2", "inkling2_loop", "internlm2", "kimi-k3", "kimi-k31", "kimi-linear", "lfm2", "lfm2moe", "lfm3", "llama", "llama4",
        "mimo2", "minicpm", "minicpm3", "minicpm5_moe", "minimax-m3", "mistral3", "mistral4", "muse-glimmer", "muse-spark", "nemotron_h",
        "nemotron_h_moe", "paddleocr", "phi3", "qwen2", "qwen2vl", "qwen3", "qwen35", "qwen35moe", "qwen3moe", "qwen3vl", "qwen3vlmoe",
        "qwen4exp", "sensenova_u1", "smollm3", "step35"};
    return names;
}

int64_t unix_now() {
    return std::chrono::duration_cast<std::chrono::seconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

std::string lower(std::string text) {
    std::transform(text.begin(), text.end(), text.begin(), [](unsigned char c) { return static_cast<char>(c < 128 ? std::tolower(c) : c); });
    return text;
}

// Letters and digits only, in lower case, so "Qwen3-VL-4B" and "qwen3vl 4b" are the same name.
std::string name_key(const std::string & text) {
    std::string key;
    for (unsigned char c : text) if (c >= 128 || std::isalnum(c)) key.push_back(static_cast<char>(c < 128 ? std::tolower(c) : c));
    return key;
}

std::string text_of(const json & object, const char * key) {
    if (!object.is_object()) return {};
    const auto found = object.find(key);
    return found != object.end() && found->is_string() ? found->get<std::string>() : std::string();
}

int64_t number_of(const json & object, const char * key) {
    if (!object.is_object()) return 0;
    const auto found = object.find(key);
    return found != object.end() && found->is_number_integer() ? found->get<int64_t>() : 0;
}

json member(const json & object, const char * key) {
    if (!object.is_object()) return nullptr;
    const auto found = object.find(key);
    return found != object.end() ? *found : json(nullptr);
}

bool valid_repo(const std::string & repo) {
    static const std::regex pattern("[A-Za-z0-9_-][A-Za-z0-9_.-]*/[A-Za-z0-9_-][A-Za-z0-9_.-]*");
    return repo.size() <= 180 && std::regex_match(repo, pattern) && repo.find("..") == std::string::npos;
}

std::string encoded(const std::string & text) {
    static const char hex[] = "0123456789ABCDEF";
    std::string result;
    for (unsigned char c : text) {
        if (c < 128 && (std::isalnum(c) || c == '-' || c == '_' || c == '.')) result += static_cast<char>(c);
        else { result += '%'; result += hex[c >> 4]; result += hex[c & 15]; }
    }
    return result;
}

// The name of a model without the words of its file: "gemma-3-4b-it-UD-Q4_K_XL" is "gemma-3-4b-it".
std::string plain_name(std::string name) {
    static const std::regex end(R"([-_. ](?:gguf|i1|imat|imatrix|ud|(?:ud-)?(?:i?q[1-8](?:_[0-9])?(?:_k)?(?:_[a-z]{1,3})?|bf16|f16|f32|mxfp4(?:_moe)?|tq[12]_0))$)", std::regex::icase);
    for (std::smatch match; std::regex_search(name, match, end);) name.resize(static_cast<size_t>(match.position()));
    return name;
}

// A repository can carry the name of the first owner: "google_gemma-3-4b-it-GGUF".
bool same_name(const std::string & repo, const std::vector<std::string> & keys) {
    const auto name = plain_name(repo.substr(repo.find('/') + 1));
    const auto owner = name.find('_');
    for (const auto & key : keys) {
        if (name_key(name) == key || (owner != std::string::npos && name_key(name.substr(owner + 1)) == key)) return true;
    }
    return false;
}

std::vector<std::string> bases_of(const json & row) {
    std::vector<std::string> result;
    auto base = member(member(row, "cardData"), "base_model");
    if (base.is_string()) base = json::array({base});
    if (base.is_array()) {
        for (const auto & item : base) if (item.is_string() && valid_repo(item.get<std::string>()) && result.size() < 2) result.push_back(item.get<std::string>());
    }
    return result;
}

// The one format of Mistral 3 has two names in GGUF files.
std::string family(const std::string & architecture) {
    return architecture == "mistral3" ? "llama" : architecture;
}

// The same language model: its architecture, and its number of weights. The number changes a little between converters, as some
// leave out a layer that only guesses ahead (MTP).
bool same_model(const json & row, const json & wish) {
    const auto gguf = member(row, "gguf");
    if (family(text_of(gguf, "architecture")) != family(text_of(wish, "architecture"))) return false;
    const auto theirs = static_cast<double>(number_of(gguf, "total")), ours = static_cast<double>(number_of(wish, "params"));
    return theirs <= 0 || ours <= 0 || std::abs(theirs - ours) <= 0.06 * std::max(theirs, ours);
}

bool open_to_all(const json & row) {
    const auto gated = member(row, "gated");
    return gated.is_null() || (gated.is_boolean() && !gated.get<bool>());
}

bool has_part(const json & row) {
    const auto files = member(row, "siblings");
    return files.is_array() && std::any_of(files.begin(), files.end(), [](const json & file) { return projector_file(text_of(file, "rfilename")); });
}

// The small file that loses nothing comes first, then the full one. 32 bits take twice the room for the same answers.
int preference(const std::string & file) {
    const auto quant = quant_of_name(file);
    if (quant == "Q8_0") return 0;
    if (quant == "F16") return 1;
    if (quant == "BF16") return 2;
    if (quant.empty()) return 3;
    return quant == "F32" ? 5 : 4;
}

json part_of_repo(const std::string & repo, const json & wish, const part_reader & read, json * card = nullptr) {
    const auto row = json::parse(read("https://huggingface.co/api/models/" + repo + "?blobs=true", listing_limit));
    if (card) *card = row;
    const auto revision = text_of(row, "sha");
    static const std::regex commit("[0-9a-f]{40}"), hash("[0-9a-f]{64}"), path("[A-Za-z0-9_./+-]+\\.gguf");
    if (!open_to_all(row) || !std::regex_match(revision, commit)) return nullptr;
    struct offer { std::string name, sha256; uint64_t bytes; };
    std::vector<offer> offers;
    for (const auto & file : member(row, "siblings")) {
        const auto name = text_of(file, "rfilename"), sha256 = text_of(member(file, "lfs"), "sha256");
        const auto bytes = number_of(file, "size");
        // Without the hash of Hugging Face the file cannot be checked after the download, so it is not offered.
        if (!projector_file(name) || name.find("..") != std::string::npos || !std::regex_match(name, path) || !std::regex_match(sha256, hash) || bytes <= 0) continue;
        offers.push_back({name, sha256, static_cast<uint64_t>(bytes)});
    }
    std::stable_sort(offers.begin(), offers.end(), [](const offer & left, const offer & right) { return preference(left.name) < preference(right.name); });
    int opened = 0;
    for (const auto & item : offers) {
        if (++opened > most_files) break;
        const auto url = "https://huggingface.co/" + repo + "/resolve/" + revision + "/" + item.name;
        json abilities = nullptr;
        for (const uint64_t limit : {uint64_t(256) << 10, uint64_t(4) << 20}) {
            bool cut = false;
            abilities = part_abilities(read(url, limit), item.bytes, number_of(wish, "width"), cut);
            if (!cut) break;
        }
        if (abilities.is_null()) continue;
        return {{"url", url}, {"file", item.name.substr(item.name.rfind('/') + 1)}, {"sha256", item.sha256}, {"size_bytes", item.bytes},
            {"vision", abilities["vision"]}, {"audio", abilities["audio"]}, {"repo", repo}};
    }
    return nullptr;
}

// The names of a wish, for same_name.
std::vector<std::string> name_keys(const json & wish) {
    std::vector<std::string> keys;
    for (const auto & name : wish["names"]) keys.push_back(name_key(name.get<std::string>()));
    return keys;
}

// The names that a repository of this model can have: from its file, and from the settings in it.
json model_names(const json & model) {
    json names = json::array();
    for (const auto & text : {model_file_stem(std::filesystem::u8path(text_of(model, "path"))), text_of(member(model, "metadata"), "name")}) {
        const auto name = plain_name(text);
        const bool known = std::any_of(names.begin(), names.end(), [&](const json & other) { return name_key(other.get<std::string>()) == name_key(name); });
        // A name such as "model" would find everything.
        if (name_key(name).size() >= 5 && name.size() <= 120 && name_key(name) != "model" && !known) names.push_back(name);
    }
    return names;
}

json listing(const std::string & query, const part_reader & read) {
    const auto rows = json::parse(read("https://huggingface.co/api/models?" + query + "&sort=downloads&direction=-1&limit=20"
        "&expand%5B%5D=siblings&expand%5B%5D=gguf&expand%5B%5D=gated&expand%5B%5D=cardData", listing_limit));
    return rows.is_array() ? rows : json::array();
}
}

json part_wish(const json & model) {
    if (!text_of(model, "mmproj").empty() || !model_purpose(model).empty() || is_draft_model(model)) return nullptr;
    const auto metadata = member(model, "metadata");
    const auto architecture = text_of(metadata, "architecture");
    const auto width = number_of(metadata, "embedding_length");
    if (width <= 0 || !seeing_architectures().count(architecture)) return nullptr;
    const auto names = model_names(model);
    const auto repo = source_repo_of_path(std::filesystem::u8path(text_of(model, "path")));
    if (names.empty() && !valid_repo(repo)) return nullptr;
    return {{"architecture", architecture}, {"width", width}, {"params", number_of(metadata, "params") + number_of(metadata, "ple_params")},
        {"names", names}, {"repo", valid_repo(repo) ? repo : std::string()}};
}

json part_abilities(const std::string & start, uint64_t bytes, int64_t width, bool & cut) {
    struct source { const std::string & data; bool past = false; } from{start};
    const auto read = [](void * user, void * output, uint64_t offset, size_t length) -> size_t {
        auto & data = *static_cast<source *>(user);
        if (offset > data.data.size() || length > data.data.size() - offset) { data.past = true; return 0; }
        std::memcpy(output, data.data.data() + offset, length);
        return length;
    };
    cut = false;
    if (start.compare(0, 4, "GGUF") != 0) return nullptr;
    const gguf_init_params params{true, nullptr};
    const std::unique_ptr<gguf_context, decltype(&gguf_free)> file(gguf_init_from_callback(read, &from, 0, bytes, params), gguf_free);
    if (!file) { cut = from.past; return nullptr; }
    const auto text = [&](const std::string & key) -> std::string {
        const int64_t id = gguf_find_key(file.get(), key.c_str());
        return id >= 0 && gguf_get_kv_type(file.get(), id) == GGUF_TYPE_STRING ? gguf_get_val_str(file.get(), id) : "";
    };
    const auto yes = [&](const char * key) {
        const int64_t id = gguf_find_key(file.get(), key);
        return id >= 0 && gguf_get_kv_type(file.get(), id) == GGUF_TYPE_BOOL && gguf_get_val_bool(file.get(), id);
    };
    if (text("general.architecture") != "clip") return nullptr;
    // A file that ends before its last tensor would fail only when the model loads.
    for (int64_t i = 0; i < gguf_get_n_tensors(file.get()); ++i) {
        if (gguf_get_data_offset(file.get()) + gguf_get_tensor_offset(file.get(), i) + gguf_get_tensor_size(file.get(), i) > bytes) return nullptr;
    }
    const auto fits = [&](const char * kind) {
        auto type = text(std::string("clip.") + kind + ".projector_type");
        if (type.empty()) type = text("clip.projector_type");
        if (type.empty() || projector_type_from_string(type) == PROJECTOR_TYPE_UNKNOWN) return false;
        const int64_t id = gguf_find_key(file.get(), (std::string("clip.") + kind + ".projection_dim").c_str());
        int64_t made = id >= 0 && gguf_get_kv_type(file.get(), id) == GGUF_TYPE_UINT32 ? int64_t(gguf_get_val_u32(file.get(), id)) : 0;
        if (made == 0) {
            // MiniCPM-V leaves the width out, and its last tensor has it.
            const int64_t tensor = gguf_find_tensor(file.get(), "resampler.proj.weight");
            if (tensor >= 0) made = gguf_get_tensor_ne(file.get(), tensor)[1];
        }
        return made == width;
    };
    const bool vision = yes("clip.has_vision_encoder"), audio = yes("clip.has_audio_encoder");
    // The engine loads both halves of a file, so one that does not fit spoils the other.
    if ((!vision && !audio) || (vision && !fits("vision")) || (audio && !fits("audio"))) return nullptr;
    return {{"vision", vision}, {"audio", audio}};
}

json find_part(const json & wish, const part_reader & read) {
    std::set<std::string> opened;
    std::vector<std::string> bases;
    const auto open = [&](const std::string & repo, json * card = nullptr) -> json {
        if (!valid_repo(repo) || !opened.insert(repo).second) return nullptr;
        try { return part_of_repo(repo, wish, read, card); } catch (const not_there &) { return nullptr; }
    };
    const auto add_bases = [&](const json & row) {
        for (const auto & base : bases_of(row)) if (bases.size() < 2 && std::find(bases.begin(), bases.end(), base) == bases.end()) bases.push_back(base);
    };
    // The repository that the file came from.
    const auto repo = text_of(wish, "repo");
    if (!repo.empty()) {
        json card;
        auto part = open(repo, &card);
        if (!part.is_null()) return part;
        add_bases(card);
    }
    // Repositories with the name of the model.
    const auto keys = name_keys(wish);
    if (bases.empty()) {
        for (const auto & name : wish["names"]) {
            bool found = false;
            int tried = 0;
            for (const auto & row : listing("filter=gguf&search=" + encoded(name.get<std::string>()), read)) {
                const auto id = text_of(row, "id");
                const auto from = bases_of(row);
                const bool named = same_name(id, keys) || std::any_of(from.begin(), from.end(), [&](const std::string & base) { return same_name(base, keys); });
                if (!named || !same_model(row, wish)) continue;
                found = true;
                if (has_part(row) && open_to_all(row) && tried++ < most_repositories) {
                    auto part = open(id);
                    if (!part.is_null()) return part;
                }
                // Only the row with the name of the model itself tells what the model was made from.
                add_bases(row);
            }
            if (found) break;
        }
    }
    // Other copies of the same model. A model that someone trained further can take the part of the model it came from.
    for (int step = 0; step < 2 && !bases.empty(); ++step) {
        const auto now = bases;
        for (const auto & base : now) {
            const auto wanted = name_key(plain_name(base.substr(base.find('/') + 1)));
            int tried = 0;
            for (const auto & row : listing("filter=gguf,base_model:quantized:" + base, read)) {
                const auto id = text_of(row, "id");
                // A repository can name several models it was mixed from, and the part belongs to only one of them.
                if (!has_part(row) || !open_to_all(row) || !same_model(row, wish) || name_key(id).find(wanted) == std::string::npos) continue;
                if (tried++ >= most_repositories) break;
                auto part = open(id);
                if (!part.is_null()) return part;
            }
        }
        if (step) break;
        bases.clear();
        for (const auto & base : now) {
            try {
                add_bases(json::parse(read("https://huggingface.co/api/models/" + base + "?expand%5B%5D=cardData", listing_limit)));
            } catch (const not_there &) {}
        }
        bases.erase(std::remove_if(bases.begin(), bases.end(), [&](const std::string & base) { return std::find(now.begin(), now.end(), base) != now.end(); }), bases.end());
    }
    return nullptr;
}

namespace {
// Models without generation_config.json. The values come from the card of each model, read by a person: the set for general use with
// thinking, as this program turns thinking on when the template can.
json listed_values(const json & model) {
    const auto metadata = member(model, "metadata");
    if (text_of(metadata, "architecture") != "qwen35") return nullptr;
    const json qwen = {{"temperature", 1.0}, {"top_k", 20}, {"top_p", 0.95}, {"min_p", 0.0}, {"repeat_penalty", 1.0}, {"presence_penalty", 1.5}};
    const auto names = model_names(model);
    for (const char * repo : {"Qwen/Qwen3.5-0.8B", "Qwen/Qwen3.5-2B", "Qwen/Qwen3.5-4B", "Qwen/Qwen3.5-9B"}) {
        for (const auto & name : names) if (name_key(std::string(repo).substr(5)) == name_key(name.get<std::string>())) return {{"repo", repo}, {"values", qwen}};
    }
    return nullptr;
}

bool has_file(const json & row, const std::string & wanted) {
    const auto files = member(row, "siblings");
    return files.is_array() && std::any_of(files.begin(), files.end(), [&](const json & file) { return text_of(file, "rfilename") == wanted; });
}

// The answers of one search, so the values do not ask again what the part asked.
part_reader remembering(const part_reader & read) {
    const auto seen = std::make_shared<std::map<std::string, std::string>>();
    return [seen, &read](const std::string & url, uint64_t limit) {
        const auto key = url + "|" + std::to_string(limit);
        const auto found = seen->find(key);
        return found != seen->end() ? found->second : seen->emplace(key, read(url, limit)).first->second;
    };
}
}

json values_wish(const json & model) {
    if (!model_purpose(model).empty() || is_draft_model(model)) return nullptr;
    const auto metadata = member(model, "metadata");
    if (text_of(metadata, "architecture").empty() || !member(metadata, "sampling").empty() || !listed_values(model).is_null()) return nullptr;
    const auto names = model_names(model);
    const auto repo = source_repo_of_path(std::filesystem::u8path(text_of(model, "path")));
    auto bases = member(metadata, "base_repos");
    if (!bases.is_array()) bases = json::array();
    if (names.empty() && !valid_repo(repo)) return nullptr;
    return {{"names", names}, {"repo", valid_repo(repo) ? repo : std::string()}, {"base_repos", bases}, {"architecture", metadata["architecture"]},
        {"params", number_of(metadata, "params") + number_of(metadata, "ple_params")}};
}

json find_values(const json & wish, const part_reader & read) {
    const std::string file = "generation_config.json";
    const auto keys = name_keys(wish);
    std::set<std::string> opened;
    const auto card = [&](const std::string & repo) -> json {
        try { return json::parse(read("https://huggingface.co/api/models/" + repo + "?blobs=true", listing_limit)); } catch (const not_there &) { return nullptr; }
    };
    const auto values_of = [&](const std::string & repo, const json & row) -> json {
        static const std::regex commit("[0-9a-f]{40}");
        const auto revision = text_of(row, "sha");
        if (!open_to_all(row) || !has_file(row, file) || !std::regex_match(revision, commit)) return nullptr;
        std::string text;
        try { text = read("https://huggingface.co/" + repo + "/resolve/" + revision + "/" + file, 64 * 1024); } catch (const not_there &) { return nullptr; }
        const auto config = json::parse(text, nullptr, false);
        if (!config.is_object()) return nullptr;
        json found = json::object();
        for (const auto & [from, to] : std::initializer_list<std::pair<const char *, const char *>>{{"temperature", "temperature"}, {"top_k", "top_k"}, {"top_p", "top_p"}, {"min_p", "min_p"},
                {"typical_p", "typ_p"}, {"repetition_penalty", "repeat_penalty"}, {"presence_penalty", "presence_penalty"}, {"frequency_penalty", "frequency_penalty"}}) {
            if (config.contains(from)) found[to] = config[from];
        }
        const auto values = clean_sampling(found);
        return values.empty() ? json(nullptr) : json{{"repo", repo}, {"values", values}};
    };
    const auto open = [&](const std::string & repo) -> json {
        return valid_repo(repo) && opened.insert(repo).second ? values_of(repo, card(repo)) : json(nullptr);
    };
    std::vector<std::string> bases;
    const auto add_base = [&](const std::string & base) {
        if (bases.size() < 2 && valid_repo(base) && std::find(bases.begin(), bases.end(), base) == bases.end()) bases.push_back(base);
    };
    // The repository that the file came from, and the model that it was made from.
    const auto repo = text_of(wish, "repo");
    if (!repo.empty()) {
        opened.insert(repo);
        const auto row = card(repo);
        auto found = values_of(repo, row);
        if (!found.is_null()) return found;
        for (const auto & base : bases_of(row)) add_base(base);
    }
    // Repositories with the name of the model.
    if (bases.empty()) {
        for (const auto & name : wish["names"]) {
            for (const auto & row : listing("filter=gguf&search=" + encoded(name.get<std::string>()), read)) {
                const auto from = bases_of(row);
                const auto named = std::find_if(from.begin(), from.end(), [&](const std::string & base) { return same_name(base, keys); });
                if ((named == from.end() && !same_name(text_of(row, "id"), keys)) || !same_model(row, wish)) continue;
                if (named != from.end()) add_base(*named);
                else for (const auto & base : from) add_base(base);
            }
            if (!bases.empty()) break;
        }
    }
    // The file can name the model that it was made from, or only the one that its maker started from. The name tells which.
    for (const auto & base : wish["base_repos"]) if (base.is_string() && same_name(base.get<std::string>(), keys)) add_base(base.get<std::string>());
    for (const auto & base : bases) {
        auto found = open(base);
        if (!found.is_null()) return found;
    }
    // The maker asks for an account. A copy with the same name has the same file.
    for (const auto & base : bases) {
        const std::vector<std::string> name = {name_key(plain_name(base.substr(base.find('/') + 1)))};
        int tried = 0;
        for (const auto & row : listing("search=" + encoded(base.substr(base.find('/') + 1)), read)) {
            const auto id = text_of(row, "id");
            const auto from = bases_of(row);
            if (!same_name(id, name) || std::find(from.begin(), from.end(), base) == from.end() || !has_file(row, file) || !open_to_all(row)) continue;
            if (tried++ >= most_repositories) break;
            auto found = open(id);
            if (!found.is_null()) return found;
        }
    }
    return nullptr;
}

model_parts::model_parts(std::filesystem::path file, part_reader read) : file_(std::move(file)), read_(std::move(read)) {
    std::ifstream input(file_, std::ios::binary);
    if (!input) return;
    const auto saved = json::parse(input, nullptr, false);
    const auto models = member(saved, "models");
    if (!models.is_object()) return;
    static const std::regex hash("[0-9a-f]{64}");
    for (const auto & [key, row] : models.items()) {
        answer value;
        value.checked = number_of(row, "checked");
        value.part = member(row, "part");
        value.values = member(row, "values");
        const bool whole = text_of(value.part, "url").rfind("https://huggingface.co/", 0) == 0 && std::regex_match(text_of(value.part, "sha256"), hash) &&
            number_of(value.part, "size_bytes") > 0 && member(value.part, "vision").is_boolean() && member(value.part, "audio").is_boolean() &&
            projector_file(text_of(value.part, "file"));
        value.has_part = row.is_object() && row.contains("part") && (value.part.is_null() || whole);
        if (value.values.is_object()) {
            const auto values = clean_sampling(member(value.values, "values"));
            const auto repo = text_of(value.values, "repo");
            value.has_values = !values.empty() && valid_repo(repo);
            value.values = {{"repo", repo}, {"values", values}};
        } else value.has_values = row.is_object() && row.contains("values") && value.values.is_null();
        if (!value.has_part) value.part = nullptr;
        if (!value.has_values) value.values = nullptr;
        if (value.checked > 0 && (value.has_part || value.has_values)) answers_[key] = std::move(value);
    }
}

model_parts::~model_parts() { stop(); }

json model_parts::known(const json & model) const {
    if (!text_of(model, "mmproj").empty()) return nullptr;
    const auto fixed = hearing_part(model);
    if (fixed.is_object()) return fixed;
    std::lock_guard<std::mutex> lock(mutex_);
    const auto found = answers_.find(model_key(model));
    return found == answers_.end() ? json(nullptr) : found->second.part;
}

json model_parts::values(const json & model) const {
    if (!model_purpose(model).empty() || is_draft_model(model)) return nullptr;
    const auto own = member(member(model, "metadata"), "sampling");
    if (own.is_object() && !own.empty()) return {{"source", "file"}, {"repo", nullptr}, {"values", own}};
    const auto listed = listed_values(model);
    if (listed.is_object()) return {{"source", "list"}, {"repo", listed["repo"]}, {"values", listed["values"]}};
    std::lock_guard<std::mutex> lock(mutex_);
    const auto found = answers_.find(model_key(model));
    if (found == answers_.end() || !found->second.values.is_object()) return nullptr;
    return {{"source", "hub"}, {"repo", found->second.values["repo"]}, {"values", found->second.values["values"]}};
}

// Puts a model in the line when it misses an answer. Returns whether an answer moved to the key of the file.
bool model_parts::queue_locked(const json & model, bool now) {
    const auto key = model_key(model);
    if (running_.count(key)) return false;
    auto answered = answers_.find(key);
    bool moved = false;
    if (answered == answers_.end()) {
        // Earlier versions kept the answer by the place of the file.
        const auto old = answers_.find(text_of(model, "path") + "|" + std::to_string(number_of(model, "size_bytes")));
        if (old != answers_.end()) {
            auto value = std::move(old->second);
            answers_.erase(old);
            answered = answers_.emplace(key, std::move(value)).first;
            moved = true;
        }
    }
    const bool part = answered == answers_.end() || !answered->second.has_part, values = answered == answers_.end() || !answered->second.has_values;
    if (!part && !values) return moved;
    const auto failed = failed_.find(key);
    if (!now && failed != failed_.end() && unix_now() < failed->second.next) return moved;
    task next{key, nullptr, nullptr};
    if (part && !hearing_part(model).is_object() && !(model.contains("shared_folder") && model["shared_folder"] == true)) next.part = part_wish(model);
    if (values) next.values = values_wish(model);
    if (next.part.is_null() && next.values.is_null()) return moved;
    running_.insert(key);
    waiting_.push_back(std::move(next));
    return moved;
}

void model_parts::start_locked() {
    while (active_ < std::min(searches_at_once, running_.size())) {
        ++active_;
        workers_.emplace_back([this]() { work(); });
    }
}

size_t model_parts::search(const json & models, bool now) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) return 0;
    if (active_ == 0) {
        for (auto & worker : workers_) worker.join();
        workers_.clear();
    }
    bool moved = false;
    for (const auto & model : models) moved = queue_locked(model, now) || moved;
    if (moved) { try { save_locked(); } catch (const std::exception &) {} }
    start_locked();
    return running_.size();
}

size_t model_parts::search_again(const json & model) {
    std::lock_guard<std::mutex> lock(mutex_);
    if (stopping_) return 0;
    const auto key = model_key(model);
    if (!running_.count(key)) {
        // The old answer stays until the new one comes, so a search without a network loses nothing.
        const auto found = answers_.find(key);
        if (found != answers_.end()) found->second.has_part = found->second.has_values = false;
        queue_locked(model, true);
        start_locked();
    }
    return running_.size();
}

void model_parts::work() {
    std::unique_lock<std::mutex> lock(mutex_);
    while (!stopping_ && !waiting_.empty()) {
        const auto next = std::move(waiting_.front());
        waiting_.pop_front();
        lock.unlock();
        const auto read = remembering(read_);
        json part = nullptr, values = nullptr;
        bool part_done = next.part.is_object(), values_done = next.values.is_object(), whole = true;
        if (part_done) { try { part = find_part(next.part, read); } catch (const std::exception &) { part_done = whole = false; } }
        // Without a network the second search would only wait for another failure.
        if (values_done && !whole) values_done = false;
        if (values_done) { try { values = find_values(next.values, read); } catch (const std::exception &) { values_done = whole = false; } }
        lock.lock();
        running_.erase(next.key);
        if (part_done || values_done) {
            auto & answer = answers_[next.key];
            answer.checked = unix_now();
            if (part_done) { answer.has_part = true; answer.part = std::move(part); }
            if (values_done) { answer.has_values = true; answer.values = std::move(values); }
            try { save_locked(); } catch (const std::exception &) {}
        }
        if (whole) failed_.erase(next.key);
        else {
            static const int64_t waits[] = {60, 5 * 60, 30 * 60, 2 * 60 * 60, 6 * 60 * 60, 24 * 60 * 60};
            auto & failure = failed_[next.key];
            failure.next = unix_now() + waits[std::min<size_t>(failure.count, std::size(waits) - 1)];
            ++failure.count;
        }
    }
    --active_;
    idle_.notify_all();
}

void model_parts::save_locked() {
    // An answer of a model that is not here stays, as its drive can come back. Only the oldest ones make room.
    while (answers_.size() > most_answers) {
        answers_.erase(std::min_element(answers_.begin(), answers_.end(), [](const auto & left, const auto & right) { return left.second.checked < right.second.checked; }));
    }
    json models = json::object();
    for (const auto & [key, value] : answers_) {
        json row = {{"checked", value.checked}};
        if (value.has_part || value.part.is_object()) row["part"] = value.part;
        if (value.has_values || value.values.is_object()) row["values"] = value.values;
        models[key] = std::move(row);
    }
    atomic_write(file_, json({{"models", models}}).dump(1), false);
}

size_t model_parts::searching() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return running_.size();
}

bool model_parts::searching(const json & model) const {
    std::lock_guard<std::mutex> lock(mutex_);
    return running_.count(model_key(model)) > 0;
}

int64_t model_parts::retry_at() const {
    std::lock_guard<std::mutex> lock(mutex_);
    int64_t next = 0;
    for (const auto & [key, failure] : failed_) if (!running_.count(key) && (!next || failure.next < next)) next = failure.next;
    return next;
}

void model_parts::wait() const {
    std::unique_lock<std::mutex> lock(mutex_);
    idle_.wait(lock, [this]() { return active_ == 0; });
}

void model_parts::stop() {
    {
        std::lock_guard<std::mutex> lock(mutex_);
        stopping_ = true;
        waiting_.clear();
    }
    for (auto & worker : workers_) if (worker.joinable()) worker.join();
}
}
