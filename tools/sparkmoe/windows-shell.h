// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#pragma once
#include "desktop-notices.h"
#include <memory>
#include <optional>
#include <string>
#include <vector>

namespace sparkmoe {

// A shortcut that works in every program, as RegisterHotKey takes it.
struct hotkey {
    unsigned modifiers = 0;
    unsigned key = 0;
    std::string text; // the same shortcut in one fixed form, such as "Ctrl+Shift+Space"
};

// Empty when the text is not a shortcut that may be taken from the other programs: Ctrl, Alt or Win with a letter, a digit, a function key or Space.
std::optional<hotkey> parse_hotkey(const std::string & text);

// One line of the menu of the taskbar button (jump list).
struct jump_item {
    std::wstring title;
    std::wstring arguments;
    bool operator==(const jump_item & other) const { return title == other.title && arguments == other.arguments; }
};

// Writes the jump list of the program. Call from a thread with COM. Without rights or outside Windows it returns false.
bool write_jump_list(const std::wstring & app_id, const std::wstring & recent_title, const std::vector<jump_item> & recent, const std::vector<jump_item> & tasks);

// Shows a notice of Windows with the name and icon of the program (toast). A click opens the link.
// False when the program is not in the start menu, such as a copy that was not installed. Call from a thread with COM.
bool show_toast(const std::wstring & app_id, const std::wstring & title, const std::wstring & text, const std::string & link);

// The bar on the taskbar button of a window. Use it from one thread with COM.
class taskbar_bar {
public:
    taskbar_bar();
    ~taskbar_bar();
    void show(void * window, const taskbar_progress & progress);

private:
    struct implementation;
    std::unique_ptr<implementation> impl;
};

}
