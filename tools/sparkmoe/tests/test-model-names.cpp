// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// Model names from GGUF metadata and file names, quantization labels, repository folders, the draft vocabulary check, the
// parameter counts and what a model is for.
#include "model-library.h"
#include "ggml.h"
#include "gguf.h"
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <memory>
#include <string>
#include <vector>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

#define CHECK_NAME(metadata, stem, repo, expected) \
    do { \
        const auto actual = sparkmoe::clean_model_name(metadata, stem, repo); \
        if (actual != (expected)) { std::fprintf(stderr, "%s:%d: name of %s is \"%s\", expected \"%s\"\n", __FILE__, __LINE__, stem, actual.c_str(), expected); ++failures; } \
    } while (0)

using sparkmoe::library_json;

static void write_vocab(const std::filesystem::path & path, const std::vector<std::string> & tokens, const char * type, int bos, bool add_bos) {
    std::unique_ptr<gguf_context, decltype(&gguf_free)> file(gguf_init_empty(), gguf_free);
    gguf_set_val_str(file.get(), "general.architecture", "llama");
    gguf_set_val_str(file.get(), "tokenizer.ggml.model", type);
    std::vector<const char *> texts;
    for (const auto & token : tokens) texts.push_back(token.c_str());
    gguf_set_arr_str(file.get(), "tokenizer.ggml.tokens", texts.data(), texts.size());
    gguf_set_val_u32(file.get(), "tokenizer.ggml.bos_token_id", static_cast<uint32_t>(bos));
    gguf_set_val_bool(file.get(), "tokenizer.ggml.add_bos_token", add_bos);
    CHECK(gguf_write_to_file(file.get(), path.u8string().c_str(), false));
}

// A model with a per-layer embedding table, experts in its second and third layers, and an MTP layer after them.
static void write_weights(const std::filesystem::path & path, const char * purpose_key, int purpose, const std::vector<uint32_t> & used, bool with_keys, int part) {
    std::unique_ptr<gguf_context, decltype(&gguf_free)> file(gguf_init_empty(), gguf_free);
    if (with_keys) {
        gguf_set_val_str(file.get(), "general.architecture", "test");
        gguf_set_val_u32(file.get(), "test.block_count", 4);
        gguf_set_val_u32(file.get(), "test.nextn_predict_layers", 1);
        gguf_set_val_u32(file.get(), "test.expert_count", 8);
        if (used.size() == 1) gguf_set_val_u32(file.get(), "test.expert_used_count", used[0]);
        else gguf_set_arr_data(file.get(), "test.expert_used_count", GGUF_TYPE_UINT32, used.data(), used.size());
        if (purpose_key) gguf_set_val_u32(file.get(), purpose_key, static_cast<uint32_t>(purpose));
        if (part) gguf_set_val_u16(file.get(), "split.count", 2);
    }
    std::unique_ptr<ggml_context, decltype(&ggml_free)> weights(ggml_init({1024 * 1024, nullptr, false}), ggml_free);
    auto add = [&](const char * name, int64_t count) {
        ggml_tensor * tensor = ggml_new_tensor_1d(weights.get(), GGML_TYPE_F32, count);
        std::memset(tensor->data, 0, ggml_nbytes(tensor));
        ggml_set_name(tensor, name);
        gguf_add_tensor(file.get(), tensor);
    };
    if (part != 2) {
        add("token_embd.weight", 100);
        add("per_layer_token_embd.weight", 5000);
        add("blk.0.ffn_up.weight", 60);
        add("blk.1.ffn_up_exps.weight", 800);
    }
    if (part != 1) {
        add("blk.1.attn_q.weight", 40);
        add("blk.2.ffn_up_exps.weight", 1600);
        add("blk.3.ffn_up_exps.weight", 2400);
        add("blk.3.nextn.eh_proj.weight", 70);
    }
    CHECK(gguf_write_to_file(file.get(), path.u8string().c_str(), false));
}

static uint64_t count_of(const library_json & metadata, const char * key) { return metadata.at(key).get<uint64_t>(); }

int main() {
    const library_json none = library_json::object();

    // From the metadata: the base name, the size, and a finetune or version that tells models apart.
    CHECK_NAME((library_json{{"basename", "Qwen3.5"}, {"size_label", "4B"}}), "Qwen3.5-4B-UD-Q4_K_XL", "", "Qwen3.5 4B");
    CHECK_NAME((library_json{{"name", "Qwen3-30B-A3B-Instruct-2507"}, {"basename", "Qwen3"}, {"size_label", "30B-A3B"}, {"finetune", "Instruct"}, {"version", "2507"}}),
        "Qwen3-30B-A3B-Instruct-2507-Q4_K_M", "", "Qwen3 30B A3B 2507");
    CHECK_NAME((library_json{{"name", "Qwen3-30B-A3B-Thinking-2507"}, {"basename", "Qwen3"}, {"size_label", "30B-A3B"}, {"finetune", "Thinking"}, {"version", "2507"}}),
        "Qwen3-30B-A3B-Thinking-2507-Q4_K_M", "", "Qwen3 30B A3B Thinking 2507");
    CHECK_NAME((library_json{{"name", "Gemma 3 12b It"}, {"basename", "gemma-3"}, {"size_label", "12B"}, {"finetune", "it"}}), "gemma-3-12b-it-Q4_K_M", "", "Gemma 3 12B");
    // general.name without a base name, and a name without a size: the size comes from the file name.
    CHECK_NAME((library_json{{"name", "Qwen3.5-35B-A3B"}}), "Qwen3.5-35B-A3B-Q4_K_M", "", "Qwen3.5 35B A3B");
    CHECK_NAME((library_json{{"name", "Phi 4 mini"}}), "Phi-4-mini-3.8B-Q4_K_M", "", "Phi 4 mini 3.8B");
    CHECK_NAME((library_json{{"name", "SparkMoE deterministic test fixture"}}), "test-dense-regression", "", "SparkMoE deterministic test fixture");

    // Only the file name: sizes such as 35B-A3B, E4B, 0.8B and 176M.
    CHECK_NAME(none, "Qwen3.5-35B-A3B-Q4_K_M", "", "Qwen3.5 35B A3B");
    CHECK_NAME(none, "gemma-3n-E4B-it-Q4_K_M", "", "Gemma 3n E4B");
    CHECK_NAME(none, "Qwen3.5-0.8B-Q8_0", "", "Qwen3.5 0.8B");
    CHECK_NAME(none, "tiny-ranker-176M-F16", "", "Tiny ranker 176M");
    CHECK_NAME(none, "SmolLM2-135M-Instruct-Q8_0", "", "SmolLM2 135M");
    CHECK_NAME(none, "Mixtral-8x7B-Instruct-v0.1-Q4_K_M", "", "Mixtral 8x7B v0.1");
    CHECK_NAME(none, "Llama-3.2-1B-Instruct-Q4_K_M", "", "Llama 3.2 1B");
    CHECK_NAME(none, "Llama-2-7b-chat-hf-Q4_0", "", "Llama 2 7B");
    CHECK_NAME(none, "DeepSeek-R1-0528-Qwen3-8B-UD-Q4_K_XL", "", "DeepSeek R1 0528 Qwen3 8B");
    // gpt-oss keeps its hyphen and its lower case; a hyphen between plain numbers stays.
    CHECK_NAME(none, "gpt-oss-20b-mxfp4", "", "gpt-oss 20B");
    CHECK_NAME(none, "Model-2024-05-01-7B", "", "Model 2024-05-01 7B");
    // A file name that says nothing: the repository name.
    CHECK_NAME(none, "model-Q4_K_M", "Qwen3-4B", "Qwen3 4B");
    CHECK_NAME(none, "ggml-model-f16", "Llama-3.1-8B-Instruct", "Llama 3.1 8B");
    // A size only in the repository name.
    CHECK_NAME((library_json{{"name", "Granite Micro"}}), "granite-micro-Q4_K_M", "granite-micro-3B", "Granite Micro 3B");

    CHECK(sparkmoe::quant_of_name("Qwen3-30B-A3B-UD-Q4_K_XL.gguf") == "UD-Q4_K_XL");
    CHECK(sparkmoe::quant_of_name("gemma-3-12b-it-q8_0.gguf") == "Q8_0");
    CHECK(sparkmoe::quant_of_name("model.gguf").empty());
    CHECK(sparkmoe::quant_of_file_type(15) == "Q4_K_M");
    CHECK(sparkmoe::quant_of_file_type(32) == "BF16");
    CHECK(sparkmoe::quant_of_file_type(1024).empty());
    CHECK(sparkmoe::model_file_stem(std::filesystem::u8path("D:/m/Qwen3-Q4_K_M-00001-of-00003.gguf")) == "Qwen3-Q4_K_M");

    // Repository folders: a Hugging Face cache, a folder named like the repository, and the note of a download.
    CHECK(sparkmoe::repo_of_path(std::filesystem::u8path("C:/hf/models--unsloth--Qwen3-4B-GGUF/snapshots/abc/model-Q4_K_M.gguf")) == "Qwen3-4B");
    CHECK(sparkmoe::owner_of_path(std::filesystem::u8path("C:/hf/models--unsloth--Qwen3-4B-GGUF/snapshots/abc/model-Q4_K_M.gguf")) == "unsloth");
    CHECK(sparkmoe::repo_of_path(std::filesystem::u8path("D:/Models/bartowski/Llama-3.2-1B-GGUF/x.gguf")) == "Llama-3.2-1B");
    CHECK(sparkmoe::owner_of_path(std::filesystem::u8path("D:/Models/bartowski/Llama-3.2-1B-GGUF/x.gguf")) == "bartowski");
    CHECK(sparkmoe::repo_of_path(std::filesystem::u8path("D:/Models/x.gguf")).empty());
    const auto folder = std::filesystem::temp_directory_path() / "spark-edge-test-model-names";
    std::filesystem::remove_all(folder);
    std::filesystem::create_directories(folder / "download-1");
    {
        std::ofstream note(folder / "download-1" / ".spark-edge-source.json", std::ios::binary);
        note << R"({"repo":"Qwen/Qwen3-8B-GGUF"})";
    }
    CHECK(sparkmoe::repo_of_path(folder / "download-1" / "model.gguf") == "Qwen3-8B");
    CHECK(sparkmoe::owner_of_path(folder / "download-1" / "model.gguf") == "Qwen");

    // The draft vocabulary check follows the engine: the same kind and start token, up to 128 tokens more, the same texts.
    std::vector<std::string> tokens;
    for (int i = 0; i < 300; ++i) tokens.push_back("t" + std::to_string(i));
    auto longer = tokens;
    for (int i = 0; i < 100; ++i) longer.push_back("x" + std::to_string(i));
    auto changed = tokens;
    changed[42] = "other";
    auto special = tokens;
    special[2] = "special";
    write_vocab(folder / "main.gguf", tokens, "gpt2", 1, false);
    write_vocab(folder / "same.gguf", tokens, "gpt2", 1, false);
    write_vocab(folder / "longer.gguf", longer, "gpt2", 1, false);
    write_vocab(folder / "special.gguf", special, "gpt2", 1, false);
    write_vocab(folder / "changed.gguf", changed, "gpt2", 1, false);
    write_vocab(folder / "kind.gguf", tokens, "llama", 1, false);
    write_vocab(folder / "bos.gguf", tokens, "gpt2", 1, true);
    auto much_longer = tokens;
    for (int i = 0; i < 200; ++i) much_longer.push_back("y" + std::to_string(i));
    write_vocab(folder / "much-longer.gguf", much_longer, "gpt2", 1, false);
    CHECK(sparkmoe::draft_vocab_mismatch(folder / "main.gguf", folder / "same.gguf").empty());
    CHECK(sparkmoe::draft_vocab_mismatch(folder / "main.gguf", folder / "longer.gguf").empty());
    CHECK(sparkmoe::draft_vocab_mismatch(folder / "main.gguf", folder / "special.gguf").empty());
    CHECK(!sparkmoe::draft_vocab_mismatch(folder / "main.gguf", folder / "changed.gguf").empty());
    CHECK(!sparkmoe::draft_vocab_mismatch(folder / "main.gguf", folder / "kind.gguf").empty());
    CHECK(!sparkmoe::draft_vocab_mismatch(folder / "main.gguf", folder / "bos.gguf").empty());
    CHECK(!sparkmoe::draft_vocab_mismatch(folder / "main.gguf", folder / "much-longer.gguf").empty());
    // The parameter counts: the per-layer table and the MTP layer are not part of the size, and only the used experts are active.
    write_weights(folder / "moe.gguf", nullptr, 0, {2}, true, 0);
    const auto moe = sparkmoe::inspect_model(folder / "moe.gguf");
    CHECK(count_of(moe, "params") == 2600);
    CHECK(count_of(moe, "expert_params") == 2400);
    CHECK(count_of(moe, "active_params") == 200 + 600);
    CHECK(count_of(moe, "ple_params") == 5000);
    CHECK(count_of(moe, "mtp_params") == 2470);
    CHECK(moe["supports_mtp"] == true);
    CHECK(moe["mtp_only"] == false);
    CHECK(sparkmoe::is_draft_model({{"path", "gemma-4-E2B-it.gguf"}, {"metadata", {{"architecture", "gemma4-assistant"}}}}));
    CHECK(!sparkmoe::is_draft_model({{"path", "gemma-4-E2B-it.gguf"}, {"metadata", {{"architecture", "gemma4"}}}}));
    // The memory plan still counts every weight.
    CHECK(count_of(moe, "expert_bytes") == 4 * 4800);
    CHECK(count_of(moe, "streamed_bytes") == 4 * 5000);
    CHECK(count_of(moe, "resident_bytes") == 4 * 270);
    // One number of used experts for each layer.
    write_weights(folder / "layers.gguf", nullptr, 0, {0, 2, 4, 8}, true, 0);
    CHECK(count_of(sparkmoe::inspect_model(folder / "layers.gguf"), "active_params") == 200 + 200 + 800);
    // The second part of a split model has no keys: it follows the first one.
    std::filesystem::create_directories(folder / "split");
    write_weights(folder / "split" / "split-00001-of-00002.gguf", nullptr, 0, {2}, true, 1);
    write_weights(folder / "split" / "split-00002-of-00002.gguf", nullptr, 0, {2}, false, 2);
    const auto split = sparkmoe::discover_models(folder / "split");
    CHECK(split.size() == 1);
    if (split.size() == 1) {
        CHECK(!split[0].contains("error"));
        for (const char * key : {"params", "expert_params", "active_params", "ple_params", "mtp_params", "expert_bytes"}) CHECK(split[0]["metadata"][key] == moe[key]);
    }

    // Models that compare texts and cannot chat: by the pooling type, or by the kind of model.
    write_weights(folder / "embedding.gguf", "test.pooling_type", 3, {2}, true, 0);
    write_weights(folder / "rerank.gguf", "test.pooling_type", 4, {2}, true, 0);
    CHECK(sparkmoe::model_purpose({{"metadata", moe}}).empty());
    CHECK(sparkmoe::model_purpose({{"metadata", sparkmoe::inspect_model(folder / "embedding.gguf")}}) == "embedding");
    CHECK(sparkmoe::model_purpose({{"metadata", sparkmoe::inspect_model(folder / "rerank.gguf")}}) == "rerank");
    for (const char * kind : {"bert", "nomic-bert", "jina-bert-v3", "gemma-embedding", "gemma-embedding2", "t5encoder"}) CHECK(sparkmoe::model_purpose({{"metadata", {{"architecture", kind}}}}) == "embedding");
    for (const char * kind : {"llama", "qwen35", "gemma4", "pangu-embedded", "dream", "llada"}) CHECK(sparkmoe::model_purpose({{"metadata", {{"architecture", kind}, {"pooling_type", nullptr}}}}).empty());
    CHECK(sparkmoe::model_purpose(library_json::object()).empty());
    std::filesystem::remove_all(folder);

    if (failures) std::fprintf(stderr, "%d checks failed\n", failures);
    return failures ? 1 : 0;
}
