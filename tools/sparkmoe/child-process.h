// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include <filesystem>
#include <functional>
#include <map>
#include <memory>
#include <stdexcept>
#include <string>
#include <vector>

namespace sparkmoe {
// Splits a command as it is typed: spaces divide it, "double quotes" keep spaces, \" is a quote, and any other \ stays,
// so Windows paths need no escaping.
std::vector<std::string> split_command(const std::string & text);
std::string join_command(const std::vector<std::string> & arguments);

// The program of a command is not on this computer.
class program_missing : public std::runtime_error {
public:
    using std::runtime_error::runtime_error;
};

// A program the manager runs and talks to through its input and output. It ends, with every program it started,
// when the object is destroyed or the manager ends.
class child_process {
public:
    struct options {
        std::vector<std::string> arguments;
        // Added to the environment of the manager.
        std::map<std::string, std::string> environment;
        std::filesystem::path directory;
        // Called on another thread for each line, without its line end.
        std::function<void(std::string &&)> on_output;
        std::function<void(std::string &&)> on_error;
        // Called once on another thread when the output ends, normally because the program ended.
        std::function<void()> on_end;
    };
    // Throws when the program cannot start.
    explicit child_process(options settings);
    ~child_process();
    child_process(const child_process &) = delete;
    child_process & operator=(const child_process &) = delete;

    // Writes to the input of the program. False when it no longer reads.
    bool write(const std::string & data);
    bool running() const;
    // Ends the program and everything it started. Safe from any thread; a write that waits returns false.
    void stop();

private:
    struct impl;
    std::unique_ptr<impl> state;
};
}
