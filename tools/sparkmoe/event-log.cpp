// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "event-log.h"
#include <algorithm>
#include <cctype>
#include <chrono>
#include <cstdio>
#include <ctime>
#include <fstream>
#include <map>
#include <utility>
#include <vector>

namespace sparkmoe {
using json = nlohmann::ordered_json;

namespace {
constexpr const char * level_names[] = {"error", "warn", "info", "debug", "trace"};
const std::string file_prefix = "spark-edge-";
// A search reads at most this much of the newest files.
constexpr uint64_t max_search = 32ULL * 1024 * 1024;

std::tm utc(std::time_t value) {
    std::tm result{};
#if defined(_WIN32)
    gmtime_s(&result, &value);
#else
    gmtime_r(&value, &result);
#endif
    return result;
}

// Such as 2026-11-23T10:15:02.331Z.
std::string timestamp() {
    const auto now = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
    const auto day = utc(static_cast<std::time_t>(now / 1000));
    char text[40];
    std::snprintf(text, sizeof(text), "%04d-%02d-%02dT%02d:%02d:%02d.%03dZ", day.tm_year + 1900, day.tm_mon + 1, day.tm_mday, day.tm_hour, day.tm_min, day.tm_sec, static_cast<int>(now % 1000));
    return text;
}

// The local day, as in the names of the files.
std::string today() {
    const std::time_t now = std::time(nullptr);
    std::tm day{};
#if defined(_WIN32)
    localtime_s(&day, &now);
#else
    localtime_r(&now, &day);
#endif
    char text[24];
    std::snprintf(text, sizeof(text), "%04d%02d%02d", day.tm_year + 1900, day.tm_mon + 1, day.tm_mday);
    return text;
}

// The day and the number of a file name such as spark-edge-20261123-2.jsonl. No value for another file.
std::optional<std::pair<std::string, int>> parse_name(const std::filesystem::path & path) {
    if (path.extension() != ".jsonl") return std::nullopt;
    const auto stem = path.stem().u8string();
    const std::string name(stem.begin(), stem.end());
    if (name.compare(0, file_prefix.size(), file_prefix) != 0) return std::nullopt;
    const auto rest = name.substr(file_prefix.size());
    if (rest.size() < 8 || !std::all_of(rest.begin(), rest.begin() + 8, [](unsigned char c) { return std::isdigit(c) != 0; })) return std::nullopt;
    if (rest.size() == 8) return std::pair(rest, 1);
    const auto number = rest.substr(9);
    if (rest[8] != '-' || number.empty() || number.size() > 6 || !std::all_of(number.begin(), number.end(), [](unsigned char c) { return std::isdigit(c) != 0; })) return std::nullopt;
    return std::pair(rest.substr(0, 8), std::stoi(number));
}

std::string lower(std::string value) {
    std::transform(value.begin(), value.end(), value.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return value;
}

std::string text(const json & value, const char * key) {
    const auto found = value.find(key);
    return found != value.end() && found->is_string() ? found->get<std::string>() : std::string();
}
}

const char * log_level_name(log_level level) {
    return level_names[static_cast<int>(level)];
}

std::optional<log_level> log_level_from(const std::string & name) {
    for (int i = 0; i < 5; ++i) if (name == level_names[i]) return static_cast<log_level>(i);
    return std::nullopt;
}

event_log::event_log(std::filesystem::path path, limits values) : folder(std::move(path)), settings(values) {
    std::error_code ignored;
    std::filesystem::create_directories(folder, ignored);
    writer = std::thread([this]() { run(); });
}

event_log::~event_log() {
    {
        std::lock_guard<std::mutex> lock(mutex);
        stopping = true;
    }
    wakeup.notify_all();
    writer.join();
}

void event_log::set_limits(uint64_t total_bytes, int days) {
    {
        std::lock_guard<std::mutex> lock(mutex);
        settings.total_bytes = total_bytes;
        settings.days = std::max(1, days);
        clean_asked = true;
    }
    wakeup.notify_all();
}

void event_log::write(log_level level, const std::string & component, const std::string & event, const std::string & message, json fields) {
    if (!enabled(level)) return;
    json row = {{"ts", timestamp()}, {"lvl", log_level_name(level)}, {"cmp", component}, {"evt", event}};
    if (!message.empty()) row["msg"] = message;
    if (fields.is_object()) for (auto & [key, value] : fields.items()) if (!value.is_null()) row[key] = std::move(value);
    line({}, row.dump(-1, ' ', false, json::error_handler_t::replace));
    ++written;
}

void event_log::line(const std::filesystem::path & file, std::string value) {
    {
        std::lock_guard<std::mutex> lock(mutex);
        if (queue.size() >= settings.queue) { ++dropped; return; }
        queue.push_back({file, std::move(value)});
    }
    wakeup.notify_one();
}

bool event_log::flush(int milliseconds) {
    std::unique_lock<std::mutex> lock(mutex);
    return idle.wait_for(lock, std::chrono::milliseconds(milliseconds), [&]() { return queue.empty() && !writing; });
}

void event_log::run() {
    std::unique_lock<std::mutex> lock(mutex);
    for (;;) {
        wakeup.wait(lock, [&]() { return stopping || clean_asked || !queue.empty(); });
        if (queue.empty() && stopping) return;
        auto items = std::exchange(queue, {});
        const auto lost = std::exchange(dropped, 0);
        const bool old_files = std::exchange(clean_asked, false);
        writing = true;
        lock.unlock();
        if (lost) {
            items.push_back({{}, json{{"ts", timestamp()}, {"lvl", "warn"}, {"cmp", "log"}, {"evt", "log.dropped"}, {"msg", std::to_string(lost) + " log lines were dropped because the drive was too slow"}, {"count", lost}}.dump()});
        }
        // A full drive must not end the application.
        try {
            write_items(items);
            if (old_files) clean();
        } catch (const std::exception &) {}
        lock.lock();
        writing = false;
        if (queue.empty()) idle.notify_all();
    }
}

void event_log::write_items(const std::deque<item> & items) {
    std::map<std::filesystem::path, std::string> texts;
    std::string events;
    const auto write_events = [&]() {
        if (events.empty()) return;
        const auto file = current_file(events.size());
        std::ofstream output(file, std::ios::binary | std::ios::app);
        output << events;
        open_size += events.size();
        events.clear();
    };
    for (const auto & next : items) {
        if (next.file.empty()) {
            events += next.text + '\n';
            // so one file does not grow far over its limit
            if (events.size() >= 1024 * 1024) write_events();
        } else {
            texts[next.file] += next.text + '\n';
        }
    }
    write_events();
    for (const auto & [file, content] : texts) {
        std::ofstream output(file, std::ios::binary | std::ios::app);
        output << content;
    }
}

// The file for the next lines. A new day or a full file starts another one.
std::filesystem::path event_log::current_file(size_t more) {
    uint64_t limit;
    {
        std::lock_guard<std::mutex> lock(mutex);
        limit = settings.file_bytes;
    }
    const auto day = today();
    int number = 1;
    if (open_day != day) {
        for (const auto & file : files()) if (const auto name = parse_name(file); name && name->first == day) number = std::max(number, name->second);
    } else if (open_size == 0 || open_size + more <= limit) {
        return open_file;
    } else {
        number = parse_name(open_file)->second + 1;
    }
    const auto path_of = [&](int value) { return folder / (file_prefix + day + (value > 1 ? "-" + std::to_string(value) : "") + ".jsonl"); };
    std::error_code error;
    auto size = std::filesystem::file_size(path_of(number), error);
    if (error) size = 0;
    if (size > 0 && size + more > limit) {
        ++number;
        size = 0;
    }
    open_day = day;
    open_file = path_of(number);
    open_size = size;
    clean();
    return open_file;
}

std::vector<std::filesystem::path> event_log::files() const {
    std::vector<std::pair<std::pair<std::string, int>, std::filesystem::path>> found;
    std::error_code error;
    for (std::filesystem::directory_iterator it(folder, error), end; !error && it != end; it.increment(error)) {
        if (const auto name = parse_name(it->path())) found.push_back({*name, it->path()});
    }
    std::sort(found.rbegin(), found.rend());
    std::vector<std::filesystem::path> result;
    for (auto & [name, path] : found) result.push_back(std::move(path));
    return result;
}

// Deletes files that are too old, and the oldest ones when all of them take too much room. The file of now stays.
void event_log::clean() {
    limits values;
    {
        std::lock_guard<std::mutex> lock(mutex);
        values = settings;
    }
    const auto oldest = std::filesystem::file_time_type::clock::now() - std::chrono::hours(24 * values.days);
    // the open file may still grow to its full size
    uint64_t total = std::min(values.file_bytes, values.total_bytes);
    for (const auto & file : files()) {
        if (file == open_file) continue;
        std::error_code error;
        const auto size = std::filesystem::file_size(file, error);
        if (error) continue;
        total += size;
        const auto time = std::filesystem::last_write_time(file, error);
        if ((!error && time < oldest) || total > values.total_bytes) {
            if (std::filesystem::remove(file, error)) total -= size;
        }
    }
}

json event_log::read(const query & filter) {
    flush();
    const auto wanted = lower(filter.text);
    json rows = json::array();
    uint64_t left = max_search;
    bool complete = true;
    for (const auto & file : files()) {
        if (rows.size() >= filter.limit || left == 0) { complete = false; break; }
        std::ifstream input(file, std::ios::binary | std::ios::ate);
        if (!input) continue;
        const auto size = static_cast<uint64_t>(std::max<std::streamoff>(0, input.tellg()));
        const auto part = std::min(size, left);
        std::string content(static_cast<size_t>(part), '\0');
        input.seekg(static_cast<std::streamoff>(size - part));
        input.read(content.data(), static_cast<std::streamsize>(part));
        content.resize(static_cast<size_t>(input.gcount()));
        left -= part;
        if (part < size) complete = false;
        for (size_t end = content.size(); end > 0;) {
            // a line that the search cut at its start is not JSON, so it is left out below
            const auto before = end >= 2 ? content.rfind('\n', end - 2) : std::string::npos;
            const size_t start = before == std::string::npos ? 0 : before + 1;
            const auto line = content.substr(start, end - start);
            end = start;
            // cheap checks first: most lines are not what a search wants
            if (!filter.request.empty() && line.find(filter.request) == std::string::npos) continue;
            if (!wanted.empty() && lower(line).find(wanted) == std::string::npos) continue;
            const auto row = json::parse(line, nullptr, false);
            if (!row.is_object()) continue;
            const auto level = log_level_from(text(row, "lvl"));
            if (!level || *level > filter.level) continue;
            if (!filter.component.empty() && text(row, "cmp") != filter.component) continue;
            if (!filter.model.empty() && text(row, "model") != filter.model) continue;
            if (!filter.request.empty() && text(row, "rid") != filter.request) continue;
            if (rows.size() >= filter.limit) { complete = false; break; }
            rows.push_back(row);
        }
    }
    return {{"revision", revision()}, {"events", rows}, {"complete", complete}};
}
}
