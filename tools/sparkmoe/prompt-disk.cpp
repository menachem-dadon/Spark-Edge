// SPDX-License-Identifier: MIT
// The disk tier of the prompt cache: states that leave RAM stay on the SSD, also across restarts.

#include "server-api.h"
#include "../server/server-common.h"
#include "../server/server-slot-sched.h"
#include "build-info.h"
#include "common.h"
#include "llama.h"
#include "log.h"
#include "speculative.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <deque>
#include <filesystem>
#include <fstream>
#include <list>
#include <mutex>
#include <sstream>
#include <thread>

#if defined(_WIN32)
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#elif defined(__linux__)
#include <sys/syscall.h>
#include <unistd.h>
#else
#include <unistd.h>
#endif

namespace fs = std::filesystem;

namespace {

// the same appendix layout as a slot save file, so an entry is also a valid slot file
constexpr uint32_t ckpt_magic     = 0x504b4353; // "SCKP"
constexpr uint32_t ckpt_version   = 1;
constexpr uint32_t draft_magic    = 0x54464453; // "SDFT"
constexpr uint32_t draft_version  = 1;
constexpr uint32_t footer_magic   = 0x43444553; // "SEDC"
constexpr uint32_t footer_version = 1;
constexpr uint32_t footer_fixed   = 4 + 8 + 8 + 4 + 4 + 4; // version, key, payload end, count, size, magic
// a state buffer starts with this magic and the seq id, a state file has neither
constexpr uint32_t buffer_magic   = 0xaf143cd8;
constexpr size_t   buffer_head    = 4 + 4;

// a shorter prompt is cheaper to compute again than to keep
constexpr size_t min_tokens = 64;
// free disk space that the tier does not use
constexpr uint64_t disk_reserve = 8ull << 30;
// evicted entries that wait for the writer, in bytes, before an eviction waits
constexpr uint64_t max_pending = 2ull << 30;
// the time the exit save can take: the router stops a model after its stop-timeout
constexpr int64_t flush_budget_ms = 20000;
// a temporary file older than this is left over from a stopped process
constexpr auto stale_tmp_age = std::chrono::minutes(10);

using checkpoint_list = std::list<std::shared_ptr<const common_prompt_checkpoint>>;

std::string utf8_string(const fs::path & path) {
#if defined(__cpp_lib_char8_t)
    const auto text = path.u8string();
    return std::string(text.begin(), text.end());
#else
    return path.u8string();
#endif
}

fs::path utf8_path(const std::string & text) {
#if defined(__cpp_lib_char8_t)
    return fs::path(std::u8string(text.begin(), text.end()));
#else
    return fs::u8path(text);
#endif
}

uint64_t fnv1a(const std::string & text) {
    uint64_t hash = 1469598103934665603ull;
    for (const unsigned char c : text) {
        hash ^= c;
        hash *= 1099511628211ull;
    }
    return hash;
}

std::string hex64(uint64_t value) {
    char text[17];
    snprintf(text, sizeof(text), "%016llx", (unsigned long long) value);
    return text;
}

// the token prefix that a text-only entry shares with a prompt
size_t common_prefix(const llama_tokens & entry, const server_tokens & tokens) {
    const size_t n = std::min(entry.size(), tokens.size());
    size_t i = 0;
    while (i < n && tokens[i] != LLAMA_TOKEN_NULL && entry[i] == tokens[i]) {
        ++i;
    }
    return i;
}

// get_tokens() asserts on the tokens of a model with an mmproj, also when they hold only text
bool has_media(const server_tokens & tokens) {
    for (size_t i = 0; i < tokens.size(); ++i) {
        if (tokens[i] == LLAMA_TOKEN_NULL) {
            return true;
        }
    }
    return false;
}

// only text prompts without adapters, long enough to be worth a read
bool is_worth_keeping(const server_prompt & prompt) {
    return prompt.tokens.size() >= min_tokens && prompt.lora.empty() && !has_media(prompt.tokens);
}

void put(std::ostream & out, const void * data, size_t size) {
    out.write(static_cast<const char *>(data), static_cast<std::streamsize>(size));
}

template <typename T>
void put_value(std::ostream & out, const T & value) {
    put(out, &value, sizeof(value));
}

void put_buffer(std::ostream & out, const uint8_t * data, uint64_t size) {
    put_value(out, size);
    if (size > 0) {
        put(out, data, size);
    }
}

bool get(std::istream & in, void * data, size_t size) {
    return static_cast<bool>(in.read(static_cast<char *>(data), static_cast<std::streamsize>(size)));
}

template <typename T>
bool get_value(std::istream & in, T & value) {
    return get(in, &value, sizeof(value));
}

// the size field may be corrupted: check it against the bytes left before the allocation
template <typename Buffer>
bool get_buffer(std::istream & in, uint64_t end, Buffer & buffer) {
    uint64_t size = 0;
    if (!get_value(in, size)) {
        return false;
    }
    const auto at = static_cast<uint64_t>(in.tellg());
    if (at > end || size > end - at) {
        return false;
    }
    buffer.resize(size);
    return size == 0 || get(in, buffer.data(), size);
}

// the checkpoints, the draft state and the footer that follow the llama state payload
void put_tail(std::ostream & out, uint64_t key, uint64_t payload_end, const checkpoint_list & checkpoints,
        const uint8_t * draft, size_t draft_size, const std::vector<uint8_t> & spec) {
    put_value(out, ckpt_magic);
    put_value(out, ckpt_version);
    put_value(out, static_cast<uint32_t>(checkpoints.size()));
    for (const auto & ckpt : checkpoints) {
        put_value(out, ckpt->n_tokens);
        put_value(out, ckpt->pos_min);
        put_value(out, ckpt->pos_max);
        put_buffer(out, ckpt->data_tgt.data(), ckpt->data_tgt.size());
        put_buffer(out, ckpt->data_dft.data(), ckpt->data_dft.size());
        put_buffer(out, ckpt->data_spec.data(), ckpt->data_spec.size());
    }

    put_value(out, draft_magic);
    put_value(out, draft_version);
    put_buffer(out, draft, draft_size);
    put_buffer(out, spec.data(), spec.size());

    const uint32_t footer_size = footer_fixed + 8 * static_cast<uint32_t>(checkpoints.size());
    put_value(out, footer_version);
    put_value(out, key);
    put_value(out, payload_end);
    put_value(out, static_cast<uint32_t>(checkpoints.size()));
    for (const auto & ckpt : checkpoints) {
        put_value(out, static_cast<int64_t>(ckpt->n_tokens));
    }
    put_value(out, footer_size);
    put_value(out, footer_magic);
}

uint64_t tail_size(const checkpoint_list & checkpoints, size_t draft_size, size_t spec_size) {
    uint64_t size = 12 + 8 + 8 + 8 + 8 + draft_size + spec_size + footer_fixed;
    for (const auto & ckpt : checkpoints) {
        size += 8 + 4 + 4 + 24 + ckpt->size() + 8;
    }
    return size;
}

// lower I/O and memory priority, so the writes do not slow the expert reads from the same drive
void set_background_priority() {
#if defined(_WIN32)
    SetThreadPriority(GetCurrentThread(), THREAD_MODE_BACKGROUND_BEGIN);
#elif defined(__linux__)
    // IOPRIO_WHO_PROCESS with 0 is this thread, class 3 is idle
    syscall(SYS_ioprio_set, 1, 0, 3 << 13);
#endif
}

// the pages of a restored file are not needed again, so they leave the file cache before the model pages
struct low_memory_priority {
#if defined(_WIN32) && _WIN32_WINNT >= 0x0602
    MEMORY_PRIORITY_INFORMATION old{};
    bool changed = false;

    low_memory_priority() {
        MEMORY_PRIORITY_INFORMATION low{};
        low.MemoryPriority = MEMORY_PRIORITY_LOW;
        changed = GetThreadInformation(GetCurrentThread(), ThreadMemoryPriority, &old, sizeof(old)) &&
            SetThreadInformation(GetCurrentThread(), ThreadMemoryPriority, &low, sizeof(low));
    }

    ~low_memory_priority() {
        if (changed) {
            SetThreadInformation(GetCurrentThread(), ThreadMemoryPriority, &old, sizeof(old));
        }
    }
#else
    low_memory_priority() {}
#endif
};

unsigned long process_id() {
#if defined(_WIN32)
    return GetCurrentProcessId();
#else
    return static_cast<unsigned long>(getpid());
#endif
}

struct disk_entry {
    fs::path path;
    llama_tokens tokens;
    std::vector<int64_t> checkpoints; // the token count of each checkpoint
    uint64_t bytes = 0;
    bool busy = false; // being restored
};

struct pending_state {
    server_prompt_cache_state state;
    uint64_t bytes = 0;
};

class prompt_disk_tier : public server_prompt_cache_tier {
public:
    prompt_disk_tier(const common_params & params, llama_context * ctx_tgt, llama_context * ctx_dft, common_speculative * spec,
            bool has_mtmd, bool needs_checkpoints, int32_t n_ctx_slot)
        : ctx_tgt(ctx_tgt), ctx_dft(ctx_dft), spec(spec), has_mtmd(has_mtmd), needs_checkpoints(needs_checkpoints),
          n_ctx_slot(n_ctx_slot), n_ctx_checkpoints(params.n_ctx_checkpoints), budget(params.prompt_cache_disk_bytes),
          root(utf8_path(params.prompt_cache_disk_path)) {
        const std::string text = describe(params);
        key = fnv1a(text);
        directory = root / hex64(key);

        std::error_code ec;
        fs::create_directories(directory, ec);
        if (ec) {
            throw std::runtime_error("cannot create " + utf8_string(directory) + ": " + ec.message());
        }
        if (!fs::exists(directory / "model.txt", ec)) {
            std::ofstream(directory / "model.txt", std::ios::binary) << text;
        }
        scan();

        writer = std::thread([this]() { write_loop(); });
    }

    ~prompt_disk_tier() override {
        {
            std::lock_guard<std::mutex> lock(mutex);
            stop = true;
        }
        jobs_changed.notify_all();
        if (writer.joinable()) {
            writer.join();
        }
    }

    uint64_t pending() const {
        return pending_bytes.load(std::memory_order_relaxed);
    }

    void evict(server_prompt_cache_state && state) override {
        if (!is_worth_keeping(state.prompt)) {
            return;
        }
        const uint64_t bytes = state.size();
        std::unique_lock<std::mutex> lock(mutex);
        job_done.wait(lock, [&]() { return jobs.empty() || pending() + bytes <= max_pending; });
        pending_bytes += bytes;
        jobs.push_back({ std::move(state), bytes });
        jobs_changed.notify_one();
    }

    void save_slot(int32_t id_slot, const server_prompt & prompt) override {
        if (!is_worth_keeping(prompt) || is_contained(prompt.tokens)) {
            return;
        }
        std::lock_guard<std::mutex> io(io_mutex);
        write_slot(id_slot, prompt);
    }

    bool has_better(const server_prompt_cache & cache, const server_prompt & prompt, const server_tokens & tokens_new,
            const std::vector<common_adapter_lora_info> & lora_new) const override {
        const size_t base = baseline(cache, prompt, tokens_new, lora_new);
        std::lock_guard<std::mutex> lock(mutex);
        return find(tokens_new, lora_new, base) != nullptr;
    }

    bool load(const server_prompt_cache & cache, server_prompt & prompt, const server_tokens & tokens_new,
            const std::vector<common_adapter_lora_info> & lora_new, int32_t id_slot) override {
        const size_t base = baseline(cache, prompt, tokens_new, lora_new);
        disk_entry * entry = nullptr;
        fs::path path;
        {
            std::lock_guard<std::mutex> lock(mutex);
            entry = find(tokens_new, lora_new, base);
            if (!entry) {
                return false;
            }
            entry->busy = true;
            path = entry->path;
        }

        const int64_t t_start = ggml_time_us();
        const bool restored = restore(path, prompt, id_slot);

        std::lock_guard<std::mutex> lock(mutex);
        entry->busy = false;
        if (!restored) {
            // keep the file: it can fit a larger context in a later run
            SRV_WRN("prompt disk cache: cannot restore %s, the prompt is computed again\n", utf8_string(path).c_str());
            remove_entry(entry, false);
            return false;
        }
        std::error_code ec;
        fs::last_write_time(path, fs::file_time_type::clock::now(), ec);
        SRV_INF("prompt disk cache: restored %zu tokens (%.1f MiB) into slot %d in %.0f ms\n", prompt.tokens.size(),
                entry->bytes / (1024.0 * 1024.0), id_slot, (ggml_time_us() - t_start) / 1000.0);
        return true;
    }

    void flush(const server_prompt_cache & cache, const std::vector<server_slot_info> & slots) override {
        const int64_t t_start = ggml_time_ms();
        {
            std::unique_lock<std::mutex> lock(mutex);
            job_done.wait(lock, [&]() { return jobs.empty() && !writing; });
        }
        std::lock_guard<std::mutex> io(io_mutex);
        // an active slot can be between two decodes, only an idle slot matches its tokens
        for (const auto & slot : slots) {
            if (ggml_time_ms() - t_start > flush_budget_ms) {
                return;
            }
            if (!slot.is_processing && slot.prompt && is_worth_keeping(*slot.prompt) && !is_contained(slot.prompt->tokens)) {
                write_slot(slot.id, *slot.prompt);
            }
        }
        for (auto it = cache.states.rbegin(); it != cache.states.rend(); ++it) {
            if (ggml_time_ms() - t_start > flush_budget_ms) {
                return;
            }
            if (is_worth_keeping(it->prompt) && !is_contained(it->prompt.tokens)) {
                write_state(*it);
            }
        }
    }

private:
    llama_context * ctx_tgt;
    llama_context * ctx_dft;
    common_speculative * spec;
    const bool has_mtmd;
    const bool needs_checkpoints;
    const int32_t n_ctx_slot;
    const int32_t n_ctx_checkpoints;
    const uint64_t budget;

    fs::path root;
    fs::path directory;
    uint64_t key = 0;
    uint64_t n_files = 0;

    // the index and the job queue
    mutable std::mutex mutex;
    // one file write at a time, from the writer or the server thread
    std::mutex io_mutex;
    std::list<disk_entry> entries;
    std::deque<pending_state> jobs;
    std::condition_variable jobs_changed;
    std::condition_variable job_done;
    std::atomic<uint64_t> pending_bytes{0};
    bool writing = false;
    bool stop = false;
    std::thread writer;

    static std::string describe(const common_params & params) {
        std::ostringstream text;
        text << "Spark Edge prompt disk cache 1\n";
        text << "build " << llama_build_number() << ' ' << llama_commit() << '\n';
        const auto file = [&](const char * name, const std::string & path) {
            std::error_code ec;
            const fs::path file_path = utf8_path(path);
            const auto size = fs::file_size(file_path, ec);
            const auto time = fs::last_write_time(file_path, ec);
            text << name << ' ' << path << ' ' << (ec ? 0 : size) << ' ' << (ec ? 0 : time.time_since_epoch().count()) << '\n';
        };
        file("model", params.model.path);
        if (!params.speculative.draft.mparams.path.empty()) {
            file("draft", params.speculative.draft.mparams.path);
        }
        text << "kv " << ggml_type_name(params.cache_type_k) << ' ' << ggml_type_name(params.cache_type_v)
             << " flash_attn " << static_cast<int>(params.flash_attn_type) << " swa_full " << params.swa_full << '\n';
        text << "rope " << params.rope_freq_base << ' ' << params.rope_freq_scale << ' ' << static_cast<int>(params.rope_scaling_type)
             << " yarn " << params.yarn_ext_factor << ' ' << params.yarn_attn_factor << ' ' << params.yarn_beta_fast << ' '
             << params.yarn_beta_slow << ' ' << params.yarn_orig_ctx << '\n';
        return text.str();
    }

    // the prefix that the slot or the best RAM entry already gives
    static size_t baseline(const server_prompt_cache & cache, const server_prompt & prompt, const server_tokens & tokens_new,
            const std::vector<common_adapter_lora_info> & lora_new) {
        int lcp = 0;
        cache.find_better(prompt, tokens_new, lora_new, lcp);
        return static_cast<size_t>(std::max(0, lcp));
    }

    // the tokens that the entry can give: a model that cannot cut its state needs a checkpoint at or before the cut
    size_t usable(const disk_entry & entry, size_t n_common) const {
        if (!needs_checkpoints || n_common == entry.tokens.size()) {
            return n_common;
        }
        int64_t best = 0;
        for (const int64_t n : entry.checkpoints) {
            if (n <= static_cast<int64_t>(n_common)) {
                best = std::max(best, n);
            }
        }
        return static_cast<size_t>(best);
    }

    // the entry with the most usable tokens, if they pay for the read; mutex held
    disk_entry * find(const server_tokens & tokens_new, const std::vector<common_adapter_lora_info> & lora_new, size_t base) const {
        // entries hold no adapter state
        if (lora_should_clear_cache({}, lora_new)) {
            return nullptr;
        }
        const disk_entry * best = nullptr;
        size_t best_usable = 0;
        for (const auto & entry : entries) {
            if (entry.busy || entry.tokens.size() > static_cast<size_t>(n_ctx_slot)) {
                continue;
            }
            const size_t n = usable(entry, common_prefix(entry.tokens, tokens_new));
            // about 2 MiB of reading for each token not computed, and never less than a short prompt
            const size_t gain_needed = std::max<size_t>(min_tokens, static_cast<size_t>(entry.bytes >> 21));
            if (n < base + gain_needed || n <= best_usable) {
                continue;
            }
            best = &entry;
            best_usable = n;
        }
        return const_cast<disk_entry *>(best);
    }

    bool is_contained(const server_tokens & tokens) const {
        std::lock_guard<std::mutex> lock(mutex);
        for (const auto & entry : entries) {
            if (entry.tokens.size() >= tokens.size() && common_prefix(entry.tokens, tokens) == tokens.size()) {
                return true;
            }
        }
        return false;
    }

    // mutex held
    void remove_entry(disk_entry * entry, bool delete_file) {
        if (delete_file) {
            std::error_code ec;
            fs::remove(entry->path, ec);
        }
        entries.remove_if([&](const disk_entry & e) { return &e == entry; });
    }

    // read the footer and the tokens of an entry file
    bool read_index(const fs::path & path, disk_entry & entry) const {
        std::ifstream in(path, std::ios::binary | std::ios::ate);
        if (!in) {
            return false;
        }
        const auto size = static_cast<uint64_t>(in.tellg());
        uint32_t footer_size = 0;
        uint32_t magic = 0;
        if (size < 12 + footer_fixed || !in.seekg(static_cast<std::streamoff>(size - 8)) ||
                !get_value(in, footer_size) || !get_value(in, magic) ||
                magic != footer_magic || footer_size < footer_fixed || footer_size > size - 12) {
            return false;
        }
        uint32_t version = 0;
        uint64_t file_key = 0;
        uint64_t payload_end = 0;
        uint32_t count = 0;
        if (!in.seekg(static_cast<std::streamoff>(size - footer_size)) || !get_value(in, version) || !get_value(in, file_key) ||
                !get_value(in, payload_end) || !get_value(in, count) || version != footer_version || file_key != key ||
                footer_size != footer_fixed + 8ull * count || payload_end > size - footer_size) {
            return false;
        }
        entry.checkpoints.resize(count);
        for (auto & n : entry.checkpoints) {
            if (!get_value(in, n)) {
                return false;
            }
        }
        uint32_t seq_magic = 0;
        uint32_t seq_version = 0;
        uint32_t n_packed = 0;
        if (!in.seekg(0) || !get_value(in, seq_magic) || !get_value(in, seq_version) || !get_value(in, n_packed) ||
                seq_magic != LLAMA_STATE_SEQ_MAGIC || seq_version != LLAMA_STATE_SEQ_VERSION ||
                12 + 4ull * n_packed > payload_end) {
            return false;
        }
        llama_tokens packed(n_packed);
        if (n_packed > 0 && !get(in, packed.data(), 4ull * n_packed)) {
            return false;
        }
        try {
            const server_tokens tokens = server_tokens::deserialize(packed, false);
            if (has_media(tokens)) {
                return false;
            }
            entry.tokens = tokens.get_tokens();
        } catch (const std::exception &) {
            return false;
        }
        entry.path = path;
        entry.bytes = size;
        return true;
    }

    // index the entries of this model, drop broken files and the temporary files of stopped processes
    void scan() {
        std::error_code ec;
        const auto now = fs::file_time_type::clock::now();
        for (const auto & item : fs::directory_iterator(directory, ec)) {
            const auto & path = item.path();
            if (path.extension() == ".tmp") {
                std::error_code tec;
                const auto time = fs::last_write_time(path, tec);
                if (!tec && now - time > stale_tmp_age) {
                    fs::remove(path, tec);
                }
                continue;
            }
            if (path.extension() != ".spc") {
                continue;
            }
            disk_entry entry;
            if (read_index(path, entry)) {
                entries.push_back(std::move(entry));
            } else {
                SRV_WRN("prompt disk cache: removing unreadable entry %s\n", utf8_string(path).c_str());
                std::error_code rec;
                fs::remove(path, rec);
            }
        }
        uint64_t bytes = 0;
        for (const auto & entry : entries) {
            bytes += entry.bytes;
        }
        SRV_INF("prompt disk cache: %zu entries, %.1f MiB in %s (limit %.0f MiB)\n", entries.size(), bytes / (1024.0 * 1024.0),
                utf8_string(directory).c_str(), budget / (1024.0 * 1024.0));
    }

    // remove the least recently used entries of every model until `bytes` fit; io_mutex held
    bool make_room(uint64_t bytes) {
        if (bytes > budget) {
            return false;
        }
        struct file_info {
            fs::path path;
            uint64_t size;
            fs::file_time_type time;
        };
        std::vector<file_info> files;
        uint64_t total = 0;
        std::error_code ec;
        for (const auto & dir : fs::directory_iterator(root, ec)) {
            std::error_code dec;
            if (!dir.is_directory(dec)) {
                continue;
            }
            for (const auto & item : fs::directory_iterator(dir.path(), dec)) {
                std::error_code fec;
                if (item.path().extension() != ".spc") {
                    continue;
                }
                const uint64_t size = item.file_size(fec);
                const auto time = item.last_write_time(fec);
                if (!fec) {
                    files.push_back({ item.path(), size, time });
                    total += size;
                }
            }
        }
        std::sort(files.begin(), files.end(), [](const file_info & a, const file_info & b) { return a.time < b.time; });
        for (const auto & file : files) {
            if (total + bytes <= budget) {
                break;
            }
            std::lock_guard<std::mutex> lock(mutex);
            const auto it = std::find_if(entries.begin(), entries.end(), [&](const disk_entry & e) { return e.path == file.path; });
            if (it != entries.end() && it->busy) {
                continue;
            }
            std::error_code rec;
            if (fs::remove(file.path, rec)) {
                total -= file.size;
                if (it != entries.end()) {
                    entries.erase(it);
                }
            }
        }
        if (total + bytes > budget) {
            return false;
        }
        const auto space = fs::space(directory, ec);
        return !ec && space.available >= bytes + disk_reserve;
    }

    fs::path next_name() {
        // wall clock: the names stay unique after a restart
        const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch());
        return directory / (hex64(static_cast<uint64_t>(now.count())) + "-" + std::to_string(process_id()) + "-" +
                std::to_string(++n_files));
    }

    // move the finished file into the index and drop the entries it contains; io_mutex held
    void publish(const fs::path & tmp, const fs::path & path, const server_tokens & tokens, const checkpoint_list & checkpoints) {
        std::error_code ec;
        fs::rename(tmp, path, ec);
        if (ec) {
            fs::remove(tmp, ec);
            return;
        }
        disk_entry entry;
        entry.path = path;
        entry.tokens = tokens.get_text_tokens();
        for (const auto & ckpt : checkpoints) {
            entry.checkpoints.push_back(ckpt->n_tokens);
        }
        entry.bytes = fs::file_size(path, ec);

        std::lock_guard<std::mutex> lock(mutex);
        for (auto it = entries.begin(); it != entries.end();) {
            if (!it->busy && it->tokens.size() <= entry.tokens.size() && common_prefix(it->tokens, tokens) == it->tokens.size()) {
                std::error_code rec;
                fs::remove(it->path, rec);
                it = entries.erase(it);
            } else {
                ++it;
            }
        }
        SRV_INF("prompt disk cache: kept %zu tokens (%.1f MiB) in %s\n", entry.tokens.size(), entry.bytes / (1024.0 * 1024.0),
                utf8_string(path.filename()).c_str());
        entries.push_back(std::move(entry));
    }

    // an entry that left RAM: the state is already in memory; io_mutex held
    void write_state(const server_prompt_cache_state & state) {
        std::vector<char> packed;
        try {
            packed = state.prompt.tokens.serialize();
        } catch (const std::exception &) {
            return;
        }
        const auto & main = state.data.main;
        const auto & draft = state.data.drft;
        uint32_t magic = 0;
        if (main.size() <= buffer_head) {
            return;
        }
        std::memcpy(&magic, main.data(), sizeof(magic));
        if (magic != buffer_magic) {
            return;
        }
        const uint64_t payload_end = 12 + packed.size() + main.size() - buffer_head;
        if (!make_room(payload_end + tail_size(state.prompt.checkpoints, draft.size(), 0))) {
            return;
        }
        const fs::path base = next_name();
        const fs::path tmp = fs::path(base).concat(".tmp");
        {
            std::ofstream out(tmp, std::ios::binary | std::ios::trunc);
            put_value(out, static_cast<uint32_t>(LLAMA_STATE_SEQ_MAGIC));
            put_value(out, static_cast<uint32_t>(LLAMA_STATE_SEQ_VERSION));
            put_value(out, static_cast<uint32_t>(packed.size() / sizeof(llama_token)));
            put(out, packed.data(), packed.size());
            put(out, main.data() + buffer_head, main.size() - buffer_head);
            put_tail(out, key, payload_end, state.prompt.checkpoints, draft.data(), draft.size(), {});
            out.flush();
            if (!out) {
                SRV_WRN("prompt disk cache: cannot write %s\n", utf8_string(tmp).c_str());
                out.close();
                std::error_code ec;
                fs::remove(tmp, ec);
                return;
            }
        }
        publish(tmp, fs::path(base).concat(".spc"), state.prompt.tokens, state.prompt.checkpoints);
    }

    // a live slot: the state streams from the context to the file; io_mutex held
    void write_slot(int32_t id_slot, const server_prompt & prompt) {
        std::vector<char> packed;
        try {
            packed = prompt.tokens.serialize();
        } catch (const std::exception &) {
            return;
        }
        std::vector<uint8_t> draft;
        std::vector<uint8_t> spec_state;
        if (ctx_dft) {
            draft.resize(llama_state_seq_get_size_ext(ctx_dft, id_slot, LLAMA_STATE_SEQ_FLAGS_NONE));
            if (llama_state_seq_get_data_ext(ctx_dft, draft.data(), draft.size(), id_slot, LLAMA_STATE_SEQ_FLAGS_NONE) != draft.size()) {
                draft.clear();
            }
        }
        if (spec) {
            common_speculative_get_state(spec, id_slot, spec_state);
        }
        const uint64_t main_size = llama_state_seq_get_size_ext(ctx_tgt, id_slot, LLAMA_STATE_SEQ_FLAGS_NONE);
        if (!make_room(12 + packed.size() + main_size + tail_size(prompt.checkpoints, draft.size(), spec_state.size()))) {
            return;
        }
        const fs::path base = next_name();
        const fs::path tmp = fs::path(base).concat(".tmp");
        const auto fail = [&]() {
            SRV_WRN("prompt disk cache: cannot write %s\n", utf8_string(tmp).c_str());
            std::error_code ec;
            fs::remove(tmp, ec);
        };
        const int64_t t_start = ggml_time_us();
        size_t payload_end = 0;
        {
            low_memory_priority priority;
            payload_end = llama_state_seq_save_file(ctx_tgt, utf8_string(tmp).c_str(), id_slot,
                    reinterpret_cast<const llama_token *>(packed.data()), packed.size() / sizeof(llama_token));
        }
        if (payload_end == 0) {
            fail();
            return;
        }
        {
            std::ofstream out(tmp, std::ios::binary | std::ios::app);
            put_tail(out, key, payload_end, prompt.checkpoints, draft.data(), draft.size(), spec_state);
            out.flush();
            if (!out) {
                out.close();
                fail();
                return;
            }
        }
        SRV_INF("prompt disk cache: wrote slot %d in %.0f ms\n", id_slot, (ggml_time_us() - t_start) / 1000.0);
        publish(tmp, fs::path(base).concat(".spc"), prompt.tokens, prompt.checkpoints);
    }

    void write_loop() {
        set_background_priority();
        while (true) {
            pending_state job;
            {
                std::unique_lock<std::mutex> lock(mutex);
                jobs_changed.wait(lock, [&]() { return stop || !jobs.empty(); });
                if (jobs.empty()) {
                    return;
                }
                job = std::move(jobs.front());
                jobs.pop_front();
                writing = true;
            }
            if (!is_contained(job.state.prompt.tokens)) {
                std::lock_guard<std::mutex> io(io_mutex);
                write_state(job.state);
            }
            job.state = {};
            {
                std::lock_guard<std::mutex> lock(mutex);
                pending_bytes -= job.bytes;
                writing = false;
            }
            job_done.notify_all();
        }
    }

    // read the checkpoints and the draft state that follow the llama state payload
    bool read_tail(const fs::path & path, uint64_t payload_end, int32_t id_slot, checkpoint_list & checkpoints,
            std::vector<uint8_t> & draft, std::vector<uint8_t> & spec_state) const {
        std::ifstream in(path, std::ios::binary | std::ios::ate);
        if (!in) {
            return false;
        }
        const auto end = static_cast<uint64_t>(in.tellg());
        uint32_t magic = 0;
        uint32_t version = 0;
        uint32_t count = 0;
        if (!in.seekg(static_cast<std::streamoff>(payload_end)) || !get_value(in, magic) || !get_value(in, version) ||
                !get_value(in, count) || magic != ckpt_magic || version != ckpt_version) {
            return false;
        }
        std::list<std::shared_ptr<common_prompt_checkpoint>> list;
        for (uint32_t i = 0; i < count; ++i) {
            auto ckpt = std::make_shared<common_prompt_checkpoint>();
            ckpt->id_task = -1;
            if (!get_value(in, ckpt->n_tokens) || !get_value(in, ckpt->pos_min) || !get_value(in, ckpt->pos_max) ||
                    !get_buffer(in, end, ckpt->data_tgt) || !get_buffer(in, end, ckpt->data_dft) ||
                    !get_buffer(in, end, ckpt->data_spec) || ckpt->data_tgt.empty()) {
                return false;
            }
            list.push_back(std::move(ckpt));
            // keep the first checkpoint, it ends the shared prefix
            if (n_ctx_checkpoints > 0 && list.size() > static_cast<size_t>(n_ctx_checkpoints)) {
                list.erase(list.size() > 1 ? std::next(list.begin()) : list.begin());
            }
        }
        if (!get_value(in, magic) || !get_value(in, version) || magic != draft_magic || version != draft_version ||
                !get_buffer(in, end, draft) || !get_buffer(in, end, spec_state)) {
            return false;
        }
        if (n_ctx_checkpoints == 0) {
            list.clear();
        }
        // the draft data must fit the draft context of this run: load one checkpoint as a test
        if (!list.empty() && !list.back()->data_dft.empty()) {
            bool fits = false;
            if (ctx_dft) {
                fits = list.back()->load_dft(ctx_dft, id_slot, LLAMA_STATE_SEQ_FLAGS_PARTIAL_ONLY);
                llama_memory_seq_rm(llama_get_memory(ctx_dft), id_slot, -1, -1);
            }
            if (!fits) {
                for (auto & ckpt : list) {
                    ckpt->clear_dft();
                }
            }
        }
        checkpoints.assign(list.begin(), list.end());
        return true;
    }

    bool restore(const fs::path & path, server_prompt & prompt, int32_t id_slot) {
        const auto clear = [&]() {
            llama_memory_seq_rm(llama_get_memory(ctx_tgt), id_slot, -1, -1);
            if (ctx_dft) {
                llama_memory_seq_rm(llama_get_memory(ctx_dft), id_slot, -1, -1);
            }
            prompt.clear();
            return false;
        };
        low_memory_priority priority;
        const std::string file = utf8_string(path);
        size_t n_packed = 0;
        // this call reads only the header, so the slot is not changed yet (a cleared file fails here)
        if (llama_state_seq_load_file(ctx_tgt, file.c_str(), id_slot, nullptr, 0, &n_packed) == 0) {
            return false;
        }
        llama_tokens packed(std::max<size_t>(1, n_packed));
        const size_t payload_end = llama_state_seq_load_file(ctx_tgt, file.c_str(), id_slot, packed.data(), packed.size(), &n_packed);
        if (payload_end == 0) {
            return clear();
        }
        packed.resize(n_packed);

        server_tokens tokens;
        try {
            tokens = server_tokens::deserialize(packed, has_mtmd);
        } catch (const std::exception &) {
            return clear();
        }
        if (tokens.size() > static_cast<size_t>(n_ctx_slot) || !tokens.validate(ctx_tgt)) {
            return clear();
        }

        checkpoint_list checkpoints;
        std::vector<uint8_t> draft;
        std::vector<uint8_t> spec_state;
        if (!read_tail(path, payload_end, id_slot, checkpoints, draft, spec_state)) {
            return clear();
        }
        // the draft starts empty unless the file holds a draft state that fits the draft context
        if (ctx_dft) {
            llama_memory_seq_rm(llama_get_memory(ctx_dft), id_slot, -1, -1);
            if (!draft.empty() && llama_state_seq_set_data_ext(ctx_dft, draft.data(), draft.size(), id_slot, LLAMA_STATE_SEQ_FLAGS_NONE) != draft.size()) {
                llama_memory_seq_rm(llama_get_memory(ctx_dft), id_slot, -1, -1);
            }
        }
        if (spec && !spec_state.empty()) {
            common_speculative_set_state(spec, id_slot, spec_state);
        }

        prompt.tokens = std::move(tokens);
        prompt.checkpoints = std::move(checkpoints);
        prompt.lora.clear();
        return true;
    }
};

} // namespace

void sparkmoe_attach_prompt_disk(server_prompt_cache & cache, const common_params & params, llama_context * ctx_tgt, llama_context * ctx_dft,
        common_speculative * spec, bool has_mtmd, bool needs_checkpoints, int32_t n_ctx_slot) {
    if (params.prompt_cache_disk_path.empty() || params.prompt_cache_disk_bytes == 0) {
        return;
    }
    try {
        auto tier = std::make_unique<prompt_disk_tier>(params, ctx_tgt, ctx_dft, spec, has_mtmd, needs_checkpoints, n_ctx_slot);
        // the entries that wait for the writer are still in memory
        auto * disk = tier.get();
        cache.on_resize = [previous = std::move(cache.on_resize), disk](size_t bytes) {
            if (previous) {
                previous(bytes + disk->pending());
            }
        };
        cache.tier = std::move(tier);
    } catch (const std::exception & error) {
        SRV_WRN("prompt disk cache is off: %s\n", error.what());
    }
}
