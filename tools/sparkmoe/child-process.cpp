// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "child-process.h"
#include <algorithm>
#include <atomic>
#include <cctype>
#include <mutex>
#include <stdexcept>
#include <thread>
#if defined(_WIN32)
#    ifndef NOMINMAX
#        define NOMINMAX
#    endif
#    include <windows.h>
#else
#    include <cerrno>
#    include <csignal>
#    include <cstdlib>
#    include <fcntl.h>
#    include <sys/wait.h>
#    include <unistd.h>
#endif

namespace sparkmoe {
std::vector<std::string> split_command(const std::string & text) {
    std::vector<std::string> result;
    std::string current;
    bool quoted = false, started = false;
    for (size_t i = 0; i < text.size(); ++i) {
        const char c = text[i];
        // A Windows path has no quotes, so in "D:\\My files\\" the last one ends the path.
        const bool path = quoted && ((current.size() > 2 && current[1] == ':' && current[2] == '\\') || current.rfind("\\\\", 0) == 0);
        if (c == '\\' && !path && i + 1 < text.size() && text[i + 1] == '"') {
            current += '"';
            started = true;
            ++i;
        } else if (c == '"') {
            quoted = !quoted;
            started = true;
        } else if (!quoted && (c == ' ' || c == '\t' || c == '\r' || c == '\n')) {
            if (started) result.push_back(current);
            current.clear();
            started = false;
        } else {
            current += c;
            started = true;
        }
    }
    if (started) result.push_back(current);
    return result;
}

std::string join_command(const std::vector<std::string> & arguments) {
    std::string text;
    for (const auto & argument : arguments) {
        if (!text.empty()) text += ' ';
        const bool quote = argument.empty() || argument.find_first_of(" \t\r\n") != std::string::npos;
        if (quote) text += '"';
        for (const char c : argument) {
            if (c == '"') text += '\\';
            text += c;
        }
        if (quote) text += '"';
    }
    return text;
}

namespace {
// Cuts the output into lines. A line longer than this is dropped, so a program cannot fill the memory.
constexpr size_t max_line = 32 * 1024 * 1024;

class line_reader {
public:
    explicit line_reader(std::function<void(std::string &&)> handler) : handler(std::move(handler)) {}
    void feed(const char * data, size_t size) {
        for (size_t begin = 0; begin < size;) {
            const char * end = std::find(data + begin, data + size, '\n');
            const size_t count = static_cast<size_t>(end - (data + begin));
            if (!dropping && line.size() + count <= max_line) line.append(data + begin, count);
            else dropping = true;
            if (end == data + size) return;
            begin += count + 1;
            finish();
        }
    }
    void finish() {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (!dropping && !line.empty() && handler) handler(std::move(line));
        line.clear();
        dropping = false;
    }

private:
    std::function<void(std::string &&)> handler;
    std::string line;
    bool dropping = false;
};

#if defined(_WIN32)
std::wstring wide(const std::string & value) {
    if (value.empty()) return {};
    const int size = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), nullptr, 0);
    if (size <= 0) throw std::runtime_error("The command has characters that cannot be read.");
    std::wstring result(static_cast<size_t>(size), L'\0');
    MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, value.data(), static_cast<int>(value.size()), result.data(), size);
    return result;
}

// One argument as the C runtime of the program reads it back.
std::wstring quote_argument(const std::wstring & argument) {
    if (!argument.empty() && argument.find_first_of(L" \t\n\v\"") == std::wstring::npos) return argument;
    std::wstring result = L"\"";
    size_t slashes = 0;
    for (const wchar_t c : argument) {
        if (c == L'\\') {
            ++slashes;
            continue;
        }
        result.append(c == L'"' ? slashes * 2 + 1 : slashes, L'\\');
        slashes = 0;
        result += c;
    }
    result.append(slashes * 2, L'\\');
    return result + L'"';
}

// The full path of a program: as given, or from PATH with the usual extensions, so "npx" finds npx.cmd.
std::wstring find_program(const std::wstring & name) {
    std::vector<std::wstring> extensions;
    wchar_t list[4096];
    const DWORD length = GetEnvironmentVariableW(L"PATHEXT", list, 4096);
    std::wstring known = length && length < 4096 ? std::wstring(list, length) : L".COM;.EXE;.BAT;.CMD";
    for (size_t begin = 0; begin <= known.size();) {
        const size_t end = std::min(known.find(L';', begin), known.size());
        if (end > begin) extensions.push_back(known.substr(begin, end - begin));
        begin = end + 1;
    }
    // Without an extension, npm puts a Unix script next to npx.cmd, so the extensions come first.
    if (std::filesystem::path(name).has_extension()) extensions.insert(extensions.begin(), L"");
    else extensions.push_back(L"");
    std::wstring found(32768, L'\0');
    for (const auto & extension : extensions) {
        const DWORD size = SearchPathW(nullptr, name.c_str(), extension.empty() ? nullptr : extension.c_str(), static_cast<DWORD>(found.size()), found.data(), nullptr);
        if (size && size < found.size()) return found.substr(0, size);
    }
    return {};
}

// The environment of the manager with the given values, as CreateProcess wants it. Names ignore letter case.
std::wstring environment_block(const std::map<std::string, std::string> & values) {
    std::map<std::wstring, std::wstring, std::function<bool(const std::wstring &, const std::wstring &)>> all(
        [](const std::wstring & a, const std::wstring & b) { return CompareStringOrdinal(a.c_str(), -1, b.c_str(), -1, TRUE) == CSTR_LESS_THAN; });
    if (LPWCH block = GetEnvironmentStringsW()) {
        for (const wchar_t * entry = block; *entry; entry += wcslen(entry) + 1) {
            const std::wstring text = entry;
            // A name can begin with "=" (the current folder of a drive).
            const size_t equals = text.find(L'=', 1);
            if (equals != std::wstring::npos) all[text.substr(0, equals)] = text.substr(equals + 1);
        }
        FreeEnvironmentStringsW(block);
    }
    for (const auto & [name, value] : values) all[wide(name)] = wide(value);
    std::wstring result;
    for (const auto & [name, value] : all) result += name + L'=' + value + L'\0';
    return result + L'\0';
}

struct handle {
    HANDLE value = nullptr;
    ~handle() { close(); }
    void close() {
        if (value && value != INVALID_HANDLE_VALUE) CloseHandle(value);
        value = nullptr;
    }
};
#endif
}

#if defined(_WIN32)
struct child_process::impl {
    options settings;
    handle process, job, input, output, error;
    std::thread reader, error_reader;
    std::mutex write_mutex;
    std::atomic<bool> ended{false};

    static void read_all(HANDLE pipe, line_reader & lines) {
        char buffer[16384];
        DWORD received = 0;
        // A program that writes nothing to the pipe gives a read of 0 bytes, and that is not the end.
        while (ReadFile(pipe, buffer, sizeof(buffer), &received, nullptr)) lines.feed(buffer, received);
        lines.finish();
    }
};

child_process::child_process(options settings) : state(std::make_unique<impl>()) {
    state->settings = std::move(settings);
    const auto & arguments = state->settings.arguments;
    if (arguments.empty()) throw std::runtime_error("The command is empty.");
    const std::wstring program = find_program(wide(arguments[0]));
    if (program.empty()) throw program_missing("The program '" + arguments[0] + "' was not found. Check that it is installed.");
    std::wstring extension = std::filesystem::path(program).extension().wstring();
    std::transform(extension.begin(), extension.end(), extension.begin(), towlower);
    const bool script = extension == L".cmd" || extension == L".bat";
    std::wstring command = quote_argument(program);
    for (size_t i = 1; i < arguments.size(); ++i) command += L' ' + quote_argument(wide(arguments[i]));
    std::wstring application = program;
    if (script) {
        // /d skips AutoRun, and /s removes only the outer quotes.
        wchar_t shell[MAX_PATH];
        const DWORD length = GetSystemDirectoryW(shell, MAX_PATH);
        application = std::wstring(shell, length) + L"\\cmd.exe";
        command = quote_argument(application) + L" /d /s /c \"" + command + L"\"";
    }

    SECURITY_ATTRIBUTES inherit{sizeof(inherit), nullptr, TRUE};
    handle child_input, child_output, child_error;
    if (!CreatePipe(&child_input.value, &state->input.value, &inherit, 0) || !CreatePipe(&state->output.value, &child_output.value, &inherit, 0) ||
            !CreatePipe(&state->error.value, &child_error.value, &inherit, 0)) throw std::runtime_error("Cannot connect to a new program.");
    for (const HANDLE ours : {state->input.value, state->output.value, state->error.value}) SetHandleInformation(ours, HANDLE_FLAG_INHERIT, 0);

    // Only these three handles pass to the program, so programs started at the same time do not hold each other's pipes.
    HANDLE passed[] = {child_input.value, child_output.value, child_error.value};
    SIZE_T size = 0;
    InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
    std::vector<char> storage(size);
    const auto attributes = reinterpret_cast<LPPROC_THREAD_ATTRIBUTE_LIST>(storage.data());
    if (!InitializeProcThreadAttributeList(attributes, 1, 0, &size)) throw std::runtime_error("Cannot prepare a new program.");
    UpdateProcThreadAttribute(attributes, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, passed, sizeof(passed), nullptr, nullptr);

    STARTUPINFOEXW startup{};
    startup.StartupInfo.cb = sizeof(startup);
    startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
    startup.StartupInfo.hStdInput = child_input.value;
    startup.StartupInfo.hStdOutput = child_output.value;
    startup.StartupInfo.hStdError = child_error.value;
    startup.lpAttributeList = attributes;
    std::wstring environment = environment_block(state->settings.environment);
    const std::wstring directory = state->settings.directory.wstring();
    PROCESS_INFORMATION process{};
    const BOOL created = CreateProcessW(application.c_str(), command.data(), nullptr, nullptr, TRUE,
        CREATE_NO_WINDOW | CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT, environment.data(),
        directory.empty() ? nullptr : directory.c_str(), &startup.StartupInfo, &process);
    const DWORD failure = created ? 0 : GetLastError();
    DeleteProcThreadAttributeList(attributes);
    if (!created) throw std::runtime_error("Cannot start '" + arguments[0] + "' (Windows error " + std::to_string(failure) + ").");
    state->process.value = process.hProcess;
    handle thread{process.hThread};
    state->job.value = CreateJobObjectW(nullptr, nullptr);
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!state->job.value || !SetInformationJobObject(state->job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits)) || !AssignProcessToJobObject(state->job.value, process.hProcess)) {
        TerminateProcess(process.hProcess, 1);
        throw std::runtime_error("Cannot limit the new program to Spark Edge.");
    }
    ResumeThread(process.hThread);
    impl * const self = state.get();
    state->error_reader = std::thread([self]() {
        line_reader lines(self->settings.on_error);
        impl::read_all(self->error.value, lines);
    });
    state->reader = std::thread([self]() {
        line_reader lines(self->settings.on_output);
        impl::read_all(self->output.value, lines);
        self->ended = true;
        if (self->settings.on_end) self->settings.on_end();
    });
}

void child_process::stop() {
    // Ends the whole tree. That closes the pipes, so the readers and a blocked write return.
    if (state->job.value) TerminateJobObject(state->job.value, 1);
}

child_process::~child_process() {
    stop();
    if (state->reader.joinable()) state->reader.join();
    if (state->error_reader.joinable()) state->error_reader.join();
}

bool child_process::write(const std::string & data) {
    std::lock_guard<std::mutex> lock(state->write_mutex);
    for (size_t sent = 0; sent < data.size();) {
        DWORD written = 0;
        if (!WriteFile(state->input.value, data.data() + sent, static_cast<DWORD>(data.size() - sent), &written, nullptr)) return false;
        sent += written;
    }
    return true;
}

bool child_process::running() const { return !state->ended; }
#else
struct child_process::impl {
    options settings;
    pid_t pid = -1;
    int input = -1, output = -1, error = -1;
    std::thread reader, error_reader;
    std::mutex write_mutex;
    std::atomic<bool> ended{false};

    static void read_all(int pipe, line_reader & lines) {
        char buffer[16384];
        ssize_t received;
        while ((received = read(pipe, buffer, sizeof(buffer))) > 0) lines.feed(buffer, static_cast<size_t>(received));
        lines.finish();
    }
};

child_process::child_process(options settings) : state(std::make_unique<impl>()) {
    state->settings = std::move(settings);
    if (state->settings.arguments.empty()) throw std::runtime_error("The command is empty.");
    // The new process tells through "failed" why the program did not start. A start that works closes it.
    int in[2], out[2], err[2], failed[2];
    if (pipe(in) || pipe(out) || pipe(err) || pipe(failed)) throw std::runtime_error("Cannot connect to a new program.");
    fcntl(failed[1], F_SETFD, FD_CLOEXEC);
    std::vector<char *> arguments;
    for (auto & argument : state->settings.arguments) arguments.push_back(argument.data());
    arguments.push_back(nullptr);
    const std::string directory = state->settings.directory.string();
    signal(SIGPIPE, SIG_IGN);
    state->pid = fork();
    if (state->pid < 0) throw std::runtime_error("Cannot start '" + state->settings.arguments[0] + "'.");
    if (state->pid == 0) {
        setpgid(0, 0);
        dup2(in[0], 0);
        dup2(out[1], 1);
        dup2(err[1], 2);
        for (int fd = 3; fd < 1024; ++fd) if (fd != failed[1]) close(fd);
        for (const auto & [name, value] : state->settings.environment) setenv(name.c_str(), value.c_str(), 1);
        int reason = ENOTDIR;
        if (directory.empty() || !chdir(directory.c_str())) {
            execvp(arguments[0], arguments.data());
            reason = errno;
        }
        [[maybe_unused]] const ssize_t told = ::write(failed[1], &reason, sizeof(reason));
        _exit(127);
    }
    setpgid(state->pid, state->pid);
    close(in[0]);
    close(out[1]);
    close(err[1]);
    close(failed[1]);
    int reason = 0;
    ssize_t received;
    do received = read(failed[0], &reason, sizeof(reason)); while (received < 0 && errno == EINTR);
    close(failed[0]);
    if (received > 0) {
        for (const int fd : {in[1], out[0], err[0]}) close(fd);
        waitpid(state->pid, nullptr, 0);
        const auto & program = state->settings.arguments[0];
        if (reason == ENOENT) throw program_missing("The program '" + program + "' was not found. Check that it is installed.");
        throw std::runtime_error("Cannot start '" + program + "' (error " + std::to_string(reason) + ").");
    }
    state->input = in[1];
    state->output = out[0];
    state->error = err[0];
    impl * const self = state.get();
    state->error_reader = std::thread([self]() {
        line_reader lines(self->settings.on_error);
        impl::read_all(self->error, lines);
    });
    state->reader = std::thread([self]() {
        line_reader lines(self->settings.on_output);
        impl::read_all(self->output, lines);
        self->ended = true;
        if (self->settings.on_end) self->settings.on_end();
    });
}

void child_process::stop() {
    if (state->pid > 0) kill(-state->pid, SIGKILL);
}

child_process::~child_process() {
    stop();
    if (state->reader.joinable()) state->reader.join();
    if (state->error_reader.joinable()) state->error_reader.join();
    if (state->pid > 0) waitpid(state->pid, nullptr, 0);
    for (const int fd : {state->input, state->output, state->error}) if (fd >= 0) close(fd);
}

bool child_process::write(const std::string & data) {
    std::lock_guard<std::mutex> lock(state->write_mutex);
    for (size_t sent = 0; sent < data.size();) {
        const ssize_t written = ::write(state->input, data.data() + sent, data.size() - sent);
        if (written <= 0) return false;
        sent += static_cast<size_t>(written);
    }
    return true;
}

bool child_process::running() const { return !state->ended; }
#endif
}
