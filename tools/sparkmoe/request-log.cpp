// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "request-log.h"
#include "api-errors.h"
#include <algorithm>
#include <chrono>
#include <cmath>
#include <ctime>
#include <fstream>
#include <map>
#include <set>
#include <sstream>

namespace sparkmoe {
using json = nlohmann::ordered_json;

namespace {
constexpr size_t max_entries = 1000;
constexpr int64_t keep_ms = 30LL * 24 * 60 * 60 * 1000;
// A source without a running request counts as connected for this long.
constexpr int64_t connected_ms = 5LL * 60 * 1000;
constexpr size_t max_body = 16 * 1024 * 1024;

int64_t wall_ms() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
}

// The start of the local day.
int64_t midnight_ms(int64_t now) {
    const std::time_t value = static_cast<std::time_t>(now / 1000);
    std::tm day{};
#if defined(_WIN32)
    localtime_s(&day, &value);
#else
    localtime_r(&value, &day);
#endif
    day.tm_hour = day.tm_min = day.tm_sec = 0;
    day.tm_isdst = -1;
    return static_cast<int64_t>(std::mktime(&day)) * 1000;
}

double number(const json & value, const char * key) {
    if (!value.is_object()) return 0;
    const auto found = value.find(key);
    return found != value.end() && found->is_number() ? found->get<double>() : 0;
}

std::string text(const json & value, const char * key) {
    if (!value.is_object()) return {};
    const auto found = value.find(key);
    return found != value.end() && found->is_string() ? found->get<std::string>() : std::string();
}

const json & member(const json & value, const char * key) {
    static const json none;
    if (!value.is_object()) return none;
    const auto found = value.find(key);
    return found == value.end() ? none : *found;
}

int named_calls(const json & calls) {
    int count = 0;
    for (const auto & call : calls.is_array() ? calls : json::array()) if (!text(member(call, "function"), "name").empty()) ++count;
    return count;
}

int typed_items(const json & items, const std::string & type) {
    int count = 0;
    for (const auto & item : items.is_array() ? items : json::array()) if (text(item, "type") == type) ++count;
    return count;
}
}

request_source source_from_headers(const std::string & user_agent, const std::string & originator, bool background) {
    const auto lower = [](std::string value) {
        std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        return value;
    };
    const std::string agent = lower(user_agent);
    const std::string origin = lower(originator);
    const auto has = [&](const char * part) { return agent.find(part) != std::string::npos || origin.find(part) != std::string::npos; };
    // The pages of the app are the only browser pages that the origin check lets in.
    if (agent.rfind("mozilla/", 0) == 0 && !has("claude") && !has("codex") && !has("electron")) return {background ? "helper" : "chat", "", "", false};
    static const struct { const char * part; const char * id; const char * name; } agents[] = {
        {"claude-cli", "claude-code", "Claude Code"}, {"claude-code", "claude-code", "Claude Code"},
        {"codex desktop", "codex-desktop", "Codex Desktop"}, {"codex_desktop", "codex-desktop", "Codex Desktop"}, {"codex", "codex", "Codex CLI"},
        {"opencode", "opencode", "OpenCode"}, {"openclaw", "openclaw", "OpenClaw"}, {"smarti", "smartiai", "SmartiAI"}, {"continue", "continue", "Continue"},
    };
    for (const auto & known : agents) if (has(known.part)) return {"agent", known.id, known.name, false};
    static const struct { const char * part; const char * name; } programs[] = {
        {"openai/python", "Python (openai)"}, {"anthropic/python", "Python (anthropic)"}, {"python", "Python"}, {"openai/js", "JavaScript (openai)"},
        {"anthropic/js", "JavaScript (anthropic)"}, {"curl/", "curl"}, {"powershell", "PowerShell"}, {"postman", "Postman"},
    };
    for (const auto & known : programs) if (has(known.part)) return {"api", "", known.name, false};
    std::string name;
    for (const unsigned char c : user_agent) {
        if (c == '/' || name.size() >= 40) break;
        if (std::isalnum(c) || c == ' ' || c == '-' || c == '_' || c == '.') name += static_cast<char>(c);
    }
    return {"api", "", name, false};
}

struct request_log::entry {
    uint64_t id = 0;
    request_info info;
    std::string state = "queued"; // queued, loading, reading, writing, done, stopped, error
    std::string error;
    int64_t started = 0, admitted = 0, loaded = 0, first = 0, ended = 0;
    bool was_loaded = true;
    bool shared = false; // another request ran on the model at the same time
    double prompt_total = 0, cached = 0, processed = 0, output = 0;
    double prompt_ms = 0, generation_ms = 0;
    bool exact = false; // the engine sent its own numbers
    int tools = 0;
    std::optional<uint64_t> drive_from, drive_bytes;
    json saved; // a row read from the file

    bool active() const { return ended == 0 && saved.is_null(); }

    json to_json(int64_t now) const {
        if (!saved.is_null()) return saved;
        const double until = static_cast<double>(ended ? ended : now);
        double queue = until - static_cast<double>(started), load = 0, prompt = 0, writing = 0;
        if (admitted) {
            writing = exact && generation_ms > 0 ? generation_ms : first ? until - static_cast<double>(first) : 0;
            const double before = (first ? static_cast<double>(first) : ended ? until - writing : until) - static_cast<double>(admitted);
            if (!was_loaded) load = loaded ? static_cast<double>(loaded - admitted) : std::max(0.0, before - prompt_ms);
            prompt = prompt_ms > 0 ? std::min(prompt_ms, std::max(0.0, before)) : std::max(0.0, before - load);
            if (!was_loaded && !loaded && prompt_ms <= 0) prompt = 0;
            queue = static_cast<double>(admitted - started) + std::max(0.0, before - load - prompt);
        }
        const auto whole = [](double value) { return static_cast<int64_t>(std::llround(std::max(0.0, value))); };
        json row = {
            {"id", id}, {"request_id", info.request_id}, {"started_ms", started}, {"state", state},
            {"source", {{"kind", info.source.kind}, {"id", info.source.id}, {"name", info.source.name}, {"network", info.source.network}}},
            {"protocol", info.protocol}, {"model", info.model}, {"conversation", info.conversation}, {"stream", info.stream},
            {"queue_ms", whole(queue)}, {"load_ms", whole(load)}, {"prompt_ms", whole(prompt)}, {"generation_ms", whole(writing)},
            {"duration_ms", whole(until - static_cast<double>(started))},
            {"input_tokens", whole(prompt_total)}, {"cached_tokens", whole(cached)}, {"processed_tokens", whole(processed)}, {"output_tokens", whole(output)},
            {"tokens_per_second", writing >= 100 && output > 0 ? json(std::round(output * 10000.0 / writing) / 10.0) : json(nullptr)},
            {"tool_calls", tools}, {"drive_bytes", drive_bytes && !shared ? json(*drive_bytes) : json(nullptr)}, {"error", error},
        };
        return row;
    }
};

request_log::request_log(std::filesystem::path path) : file(std::move(path)) {
    std::ifstream input(file, std::ios::binary);
    const int64_t oldest = wall_ms() - keep_ms;
    size_t lines = 0;
    for (std::string line; std::getline(input, line);) {
        ++lines;
        auto row = json::parse(line, nullptr, false);
        if (!row.is_object() || !row.contains("source") || !row["source"].is_object() || number(row, "started_ms") < static_cast<double>(oldest)) continue;
        // An answer that the app connected to again has two rows. The newer one counts. Other work of the conversation can start in the
        // same millisecond, but it has another source.
        const auto again = std::find_if(entries.begin(), entries.end(), [&](const auto & other) {
            return number(other->saved, "started_ms") == number(row, "started_ms") && !text(row, "conversation").empty() &&
                text(other->saved, "conversation") == text(row, "conversation") && member(other->saved, "source") == member(row, "source");
        });
        if (again != entries.end()) entries.erase(again);
        auto item = std::make_shared<entry>();
        item->id = next_id++;
        row["id"] = item->id;
        item->started = static_cast<int64_t>(number(row, "started_ms"));
        item->saved = std::move(row);
        entries.push_back(std::move(item));
        if (entries.size() > max_entries) entries.pop_front();
    }
    input.close();
    if (lines <= entries.size()) return;
    // Old rows leave the file once per start.
    const auto next = std::filesystem::path(file.native() + std::filesystem::path(".tmp").native());
    {
        std::ofstream output(next, std::ios::binary | std::ios::trunc);
        for (const auto & item : entries) output << item->saved.dump(-1, ' ', false, json::error_handler_t::replace) << '\n';
        if (!output) return;
    }
    std::error_code ignored;
    std::filesystem::rename(next, file, ignored);
}

request_log::~request_log() = default;

std::unique_ptr<request_log::tracker> request_log::start(request_info info) {
    auto row = std::make_shared<entry>();
    row->info = std::move(info);
    row->started = wall_ms();
    std::lock_guard<std::mutex> lock(mutex);
    row->id = next_id++;
    for (const auto & other : entries) {
        if (!other->active() || other->info.model != row->info.model) continue;
        other->shared = row->shared = true;
    }
    entries.push_back(row);
    if (entries.size() > max_entries) {
        const auto old = std::find_if(entries.begin(), entries.end(), [](const auto & item) { return !item->active(); });
        if (old != entries.end()) entries.erase(old);
    }
    ++revision;
    return std::make_unique<tracker>(*this, row);
}

std::unique_ptr<request_log::tracker> request_log::reattach(const std::string & conversation) {
    if (conversation.empty()) return nullptr;
    std::lock_guard<std::mutex> lock(mutex);
    const auto found = std::find_if(entries.rbegin(), entries.rend(), [&](const auto & item) {
        return item->saved.is_null() && item->info.conversation == conversation && item->info.source.kind == "chat";
    });
    if (found == entries.rend() || (*found)->active() || (*found)->state != "stopped") return nullptr;
    return std::make_unique<tracker>(*this, *found);
}

void request_log::observe(const std::string & model, bool loaded, bool writing) {
    const int64_t now = wall_ms();
    std::lock_guard<std::mutex> lock(mutex);
    for (const auto & row : entries) {
        if (!row->active() || !row->admitted || row->info.model != model) continue;
        if (row->state == "loading" && loaded) {
            row->loaded = now;
            row->state = "reading";
        }
        // The answer of a request without streaming comes in one piece, so only the engine knows that it is being written.
        if (row->state == "reading" && writing && !row->info.stream && !row->shared) {
            row->first = now;
            row->state = "writing";
        }
    }
}

json request_log::live() const {
    const int64_t now = wall_ms(), midnight = midnight_ms(now);
    std::lock_guard<std::mutex> lock(mutex);
    size_t today = 0;
    json active = json::array(), connected = json::array();
    std::set<std::string> seen;
    for (auto item = entries.rbegin(); item != entries.rend(); ++item) {
        const auto & row = **item;
        // The preparation is a part of the answer before it, so it does not count as a request of its own.
        if (row.started >= midnight && (row.saved.is_null() ? row.info.source.kind : text(member(row.saved, "source"), "kind")) != "prepare") ++today;
        if (row.active()) active.push_back(row.to_json(now));
    }
    for (const bool running : {true, false}) {
        for (auto item = entries.rbegin(); item != entries.rend(); ++item) {
            const auto & row = **item;
            if (row.active() != running) continue;
            const json source = row.saved.is_null() ? json{{"kind", row.info.source.kind}, {"id", row.info.source.id}, {"name", row.info.source.name}, {"network", row.info.source.network}} : member(row.saved, "source");
            const int64_t last = row.active() ? now : row.saved.is_null() ? row.ended : row.started + static_cast<int64_t>(number(row.saved, "duration_ms"));
            if (now - last > connected_ms || in_background(text(source, "kind"))) continue;
            if (!seen.insert(source.dump()).second) continue;
            connected.push_back({{"source", source}, {"request", row.active() ? json(row.id) : json(nullptr)}, {"last_ms", row.active() ? json(nullptr) : json(last)}});
        }
    }
    return {{"revision", revision}, {"today", today}, {"active", active}, {"connected", connected}};
}

json request_log::list(size_t limit) const {
    const int64_t now = wall_ms();
    std::lock_guard<std::mutex> lock(mutex);
    json rows = json::array();
    for (auto item = entries.rbegin(); item != entries.rend() && rows.size() < limit; ++item) rows.push_back((*item)->to_json(now));
    return {{"revision", revision}, {"requests", rows}};
}

void request_log::store(entry & row) {
    std::ofstream output(file, std::ios::binary | std::ios::app);
    output << row.to_json(row.ended).dump(-1, ' ', false, json::error_handler_t::replace) << '\n';
}

// Reads the numbers of one event, or of a whole answer. The text in it is looked at, never kept.
void request_log::parse(entry & row, const std::string & content, bool event) {
    const auto value = json::parse(content, nullptr, false);
    if (!value.is_object()) return;
    if (member(value, "error").is_object()) {
        row.error = upstream_error(static_cast<int>(number(value["error"], "code")), content).code;
        return;
    }
    const auto & progress = member(value, "prompt_progress");
    if (progress.is_object()) {
        row.prompt_total = number(progress, "total");
        row.cached = number(progress, "cache");
        row.processed = number(progress, "processed");
        row.prompt_ms = number(progress, "time_ms");
    }
    const auto & timings = member(value, "timings");
    if (timings.is_object() && timings.contains("predicted_n")) {
        row.exact = true;
        row.cached = number(timings, "cache_n");
        row.processed = row.prompt_total = row.cached + number(timings, "prompt_n");
        row.prompt_ms = number(timings, "prompt_ms");
        row.output = number(timings, "predicted_n");
        row.generation_ms = number(timings, "predicted_ms");
    }
    const std::string type = text(value, "type");
    const auto & choices = member(value, "choices");
    const json & choice = choices.is_array() && !choices.empty() ? choices[0] : json();
    if (!event) {
        // an answer without timings still says how many tokens it used
        const auto & usage = member(value, "usage");
        if (!row.exact && usage.is_object()) {
            row.output = number(usage, usage.contains("output_tokens") ? "output_tokens" : "completion_tokens");
            row.prompt_total = number(usage, usage.contains("input_tokens") ? "input_tokens" : "prompt_tokens");
        }
        row.tools = named_calls(member(member(choice, "message"), "tool_calls")) + typed_items(member(value, "content"), "tool_use") + typed_items(member(value, "output"), "function_call");
        return;
    }
    const auto & delta = member(choice, "delta");
    row.tools += named_calls(member(delta, "tool_calls"));
    if (type == "response.output_item.added" && text(member(value, "item"), "type") == "function_call") ++row.tools;
    if (type == "content_block_start" && text(member(value, "content_block"), "type") == "tool_use") ++row.tools;
    const bool ends_with_delta = type.size() > 6 && type.compare(type.size() - 6, 6, ".delta") == 0;
    const bool token = ends_with_delta || type == "content_block_delta" || !text(choice, "text").empty() || !text(delta, "content").empty() ||
        !text(delta, "reasoning_content").empty() || !member(delta, "tool_calls").is_null() || (type.empty() && choices.is_null() && !text(value, "content").empty());
    if (!token) return;
    if (!timings.is_object()) row.output += 1;
    if (!row.first) {
        row.first = wall_ms();
        row.state = "writing";
    }
}

void request_log::tracker::admitted(bool loaded) {
    std::lock_guard<std::mutex> lock(log.mutex);
    row->admitted = wall_ms();
    row->was_loaded = loaded;
    row->state = loaded ? "reading" : "loading";
}

void request_log::tracker::drive_start(uint64_t bytes) {
    std::lock_guard<std::mutex> lock(log.mutex);
    row->drive_from = bytes;
}

void request_log::tracker::drive_end(uint64_t bytes) {
    std::lock_guard<std::mutex> lock(log.mutex);
    if (row->drive_from && bytes >= *row->drive_from) row->drive_bytes = bytes - *row->drive_from;
}

void request_log::tracker::head(int value, bool is_events) {
    std::lock_guard<std::mutex> lock(log.mutex);
    status = value;
    events = is_events;
    // The engine still has the answer: it starts again from its first word.
    if (row->ended && status < 400) {
        row->ended = row->first = 0;
        row->output = 0;
        row->tools = 0;
        row->state = "reading";
        ++log.revision;
    }
}

void request_log::tracker::data(const char * bytes, size_t size) {
    if (status >= 400 || !events) {
        if (buffer.size() + size <= max_body) buffer.append(bytes, size);
        return;
    }
    std::lock_guard<std::mutex> lock(log.mutex);
    buffer.append(bytes, size);
    size_t start = 0;
    for (auto end = buffer.find('\n'); end != std::string::npos; end = buffer.find('\n', start)) {
        if (buffer.compare(start, 5, "data:") == 0) {
            const auto line = buffer.substr(start + 5, end - start - 5);
            if (line.find('{') != std::string::npos) log.parse(*row, line, true);
        }
        start = end + 1;
    }
    buffer.erase(0, start);
    if (buffer.size() > max_body) buffer.clear();
}

void request_log::tracker::refused(const std::string & code) {
    std::lock_guard<std::mutex> lock(log.mutex);
    row->error = code;
}

void request_log::tracker::finish(bool completed, bool cancelled) {
    std::lock_guard<std::mutex> lock(log.mutex);
    if (row->ended) return;
    if (status >= 400 && row->error.empty()) row->error = upstream_error(status, buffer).code;
    else if (status < 400 && !events && !buffer.empty()) log.parse(*row, buffer, false);
    buffer.clear();
    if (row->error.empty() && !completed && !cancelled) row->error = "SE-ENGINE-CRASHED";
    row->ended = wall_ms();
    row->state = cancelled && !completed ? "stopped" : row->error.empty() ? "done" : "error";
    if (row->state == "stopped") row->error.clear();
    ++log.revision;
    // An answer that the app can connect to again may end twice. The file keeps both rows, and the newer one is the right one.
    log.store(*row);
}

json request_log::tracker::result() const {
    std::lock_guard<std::mutex> lock(log.mutex);
    return row->to_json(row->ended ? row->ended : wall_ms());
}

std::string request_log::tracker::summary() const {
    std::lock_guard<std::mutex> lock(log.mutex);
    const auto value = row->to_json(wall_ms());
    const auto & source = row->info.source;
    std::ostringstream line;
    line << "Request " << row->state << ": " << (source.name.empty() ? source.kind : source.name) << ", " << row->info.model << ", "
        << value["input_tokens"] << " prompt tokens (" << value["cached_tokens"] << " from cache), " << value["output_tokens"] << " tokens";
    if (value["tokens_per_second"].is_number()) line << ", " << value["tokens_per_second"] << " tok/s";
    if (value["drive_bytes"].is_number()) line << ", drive read " << value["drive_bytes"].get<uint64_t>() / (1024 * 1024) << " MB";
    if (!row->error.empty()) line << ", " << row->error;
    return line.str();
}

uint64_t activity_history::clears() const {
    std::lock_guard<std::mutex> lock(mutex);
    return clear_count;
}

void activity_history::add(const std::string & model, int64_t now_ms, const delta & value, uint64_t clears_at_start) {
    std::lock_guard<std::mutex> lock(mutex);
    if (clears_at_start != clear_count) return;
    const int64_t slot = now_ms / step_ms;
    auto & series = models[model];
    auto & sum = series[slot];
    sum.ms += value.ms;
    sum.tokens += value.tokens;
    sum.write_ms += value.write_ms;
    sum.prompt_tokens += value.prompt_tokens;
    sum.prompt_ms += value.prompt_ms;
    sum.drive_bytes += value.drive_bytes;
    sum.hits += value.hits;
    sum.lookups += value.lookups;
    sum.wait_ms += value.wait_ms;
    sum.busy_ms += value.busy_ms;
    // One more than the points, as the running step is not shown yet.
    while (!series.empty() && series.begin()->first < slot - points) series.erase(series.begin());
}

void activity_history::clear() {
    std::lock_guard<std::mutex> lock(mutex);
    models.clear();
    ++clear_count;
}

json activity_history::to_json(int64_t now_ms) const {
    std::lock_guard<std::mutex> lock(mutex);
    const int64_t last = now_ms / step_ms - 1;
    json rows = json::object();
    const auto round1 = [](double value) { return std::round(value * 10.0) / 10.0; };
    for (const auto & [model, series] : models) {
        json write = json::array(), read = json::array(), drive = json::array(), hits = json::array(), lookups = json::array(), wait = json::array(), busy = json::array();
        bool any = false;
        for (int64_t slot = last - points + 1; slot <= last; ++slot) {
            const auto found = series.find(slot);
            const bool known = found != series.end() && found->second.ms > 0;
            any = any || known;
            const delta value = known ? found->second : delta{};
            write.push_back(value.write_ms > 0 && value.tokens > 0 ? json(round1(value.tokens * 1000.0 / value.write_ms)) : json(nullptr));
            read.push_back(value.prompt_ms > 0 && value.prompt_tokens > 0 ? json(round1(value.prompt_tokens * 1000.0 / value.prompt_ms)) : json(nullptr));
            drive.push_back(known ? json(std::llround(value.drive_bytes * 1000.0 / value.ms)) : json(nullptr));
            hits.push_back(std::llround(value.hits));
            lookups.push_back(std::llround(value.lookups));
            wait.push_back(std::llround(std::min(value.wait_ms, value.busy_ms)));
            busy.push_back(std::llround(value.busy_ms));
        }
        if (any) rows[model] = {{"write", write}, {"read", read}, {"drive", drive}, {"hits", hits}, {"lookups", lookups}, {"wait_ms", wait}, {"busy_ms", busy}};
    }
    return {{"step_ms", step_ms}, {"points", points}, {"end_ms", (last + 1) * step_ms}, {"models", rows}};
}
}
