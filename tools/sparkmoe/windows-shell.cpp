// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
#include "windows-shell.h"
#include <algorithm>
#include <cctype>

#if defined(_WIN32)
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <propsys.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <winrt/Windows.Data.Xml.Dom.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.UI.Notifications.h>
#include <wrl/client.h>
using Microsoft::WRL::ComPtr;
#endif

namespace sparkmoe {

std::optional<hotkey> parse_hotkey(const std::string & text) {
    // MOD_ALT, MOD_CONTROL, MOD_SHIFT and MOD_WIN of Windows, in the order that people write them.
    static const struct { const char * name; unsigned flag; } modifiers[] = {{"Ctrl", 2}, {"Alt", 1}, {"Shift", 4}, {"Win", 8}};
    const auto same = [](const std::string & a, const std::string & b) {
        return a.size() == b.size() && std::equal(a.begin(), a.end(), b.begin(), [](unsigned char x, unsigned char y) { return std::tolower(x) == std::tolower(y); });
    };
    hotkey result;
    std::string name;
    for (size_t start = 0; start <= text.size();) {
        const auto plus = std::min(text.find('+', start), text.size());
        const auto part = text.substr(start, plus - start);
        start = plus + 1;
        if (part.empty() || !name.empty()) return std::nullopt; // the key itself is last
        const auto modifier = std::find_if(std::begin(modifiers), std::end(modifiers), [&](const auto & item) { return same(part, item.name); });
        if (modifier != std::end(modifiers)) {
            if (result.modifiers & modifier->flag) return std::nullopt;
            result.modifiers |= modifier->flag;
        } else if (part.size() == 1 && std::isalnum(static_cast<unsigned char>(part[0]))) {
            result.key = static_cast<unsigned>(std::toupper(static_cast<unsigned char>(part[0])));
            name = std::string(1, static_cast<char>(result.key));
        } else if (same(part, "Space")) {
            result.key = 0x20;
            name = "Space";
        } else if (part.size() <= 3 && std::toupper(static_cast<unsigned char>(part[0])) == 'F' && std::all_of(part.begin() + 1, part.end(), [](unsigned char c) { return std::isdigit(c); })) {
            const int number = std::atoi(part.c_str() + 1);
            if (number < 1 || number > 24) return std::nullopt;
            result.key = 0x70 + number - 1;
            name = "F" + std::to_string(number);
        } else return std::nullopt;
    }
    // Shift alone writes capital letters.
    if (name.empty() || !(result.modifiers & (1 | 2 | 8))) return std::nullopt;
    for (const auto & item : modifiers) if (result.modifiers & item.flag) result.text += std::string(item.name) + "+";
    result.text += name;
    return result;
}

#if defined(_WIN32)

namespace {
std::wstring program_path() {
    std::wstring path(32768, L'\0');
    path.resize(GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size())));
    return path;
}

ComPtr<IShellLinkW> link_to(const std::wstring & program, const jump_item & item) {
    ComPtr<IShellLinkW> link;
    ComPtr<IPropertyStore> properties;
    if (FAILED(CoCreateInstance(CLSID_ShellLink, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&link))) || FAILED(link.As(&properties))) return nullptr;
    link->SetPath(program.c_str());
    link->SetArguments(item.arguments.c_str());
    link->SetIconLocation(program.c_str(), 0);
    static const PROPERTYKEY title_key = {{0xF29F85E0, 0x4FF9, 0x1068, {0xAB, 0x91, 0x08, 0x00, 0x2B, 0x27, 0xB3, 0xD9}}, 2}; // PKEY_Title
    PROPVARIANT title{};
    title.vt = VT_LPWSTR;
    title.pwszVal = const_cast<wchar_t *>(item.title.c_str()); // the store makes its own copy
    if (FAILED(properties->SetValue(title_key, title)) || FAILED(properties->Commit())) return nullptr;
    return link;
}

std::wstring arguments_of(IShellLinkW * link) {
    wchar_t text[1024]{};
    return SUCCEEDED(link->GetArguments(text, ARRAYSIZE(text))) ? text : L"";
}
}

bool write_jump_list(const std::wstring & app_id, const std::wstring & recent_title, const std::vector<jump_item> & recent, const std::vector<jump_item> & tasks) {
    ComPtr<ICustomDestinationList> list;
    if (FAILED(CoCreateInstance(CLSID_DestinationList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&list))) || FAILED(list->SetAppID(app_id.c_str()))) return false;
    UINT slots = 0;
    ComPtr<IObjectArray> removed;
    if (FAILED(list->BeginList(&slots, IID_PPV_ARGS(&removed)))) return false;
    // Windows refuses the whole category when it holds a line that the user removed.
    std::vector<std::wstring> refused;
    UINT count = 0;
    removed->GetCount(&count);
    for (UINT index = 0; index < count; ++index) {
        ComPtr<IShellLinkW> link;
        if (SUCCEEDED(removed->GetAt(index, IID_PPV_ARGS(&link)))) refused.push_back(arguments_of(link.Get()));
    }
    const auto program = program_path();
    const auto collect = [&](const std::vector<jump_item> & items, size_t most) {
        ComPtr<IObjectCollection> links;
        if (FAILED(CoCreateInstance(CLSID_EnumerableObjectCollection, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&links)))) return links;
        for (const auto & item : items) {
            if (most == 0) break;
            if (std::find(refused.begin(), refused.end(), item.arguments) != refused.end()) continue;
            if (const auto link = link_to(program, item)) { links->AddObject(link.Get()); --most; }
        }
        return links;
    };
    // The category is refused too when the user turned recent items off in Windows. The tasks still show.
    const auto recent_links = collect(recent, slots);
    if (recent_links && SUCCEEDED(recent_links->GetCount(&count)) && count > 0) list->AppendCategory(recent_title.c_str(), recent_links.Get());
    const auto task_links = collect(tasks, tasks.size());
    if (task_links) list->AddUserTasks(task_links.Get());
    return SUCCEEDED(list->CommitList());
}

bool show_toast(const std::wstring & app_id, const std::wstring & title, const std::wstring & text, const std::string & link) {
    using namespace winrt::Windows::UI::Notifications;
    // Windows takes a notice of every name, but shows only those of a program in the start menu.
    ComPtr<IShellItem> program;
    if (FAILED(SHCreateItemFromParsingName((L"shell:AppsFolder\\" + app_id).c_str(), nullptr, IID_PPV_ARGS(&program)))) return false;
    try {
        winrt::Windows::Data::Xml::Dom::XmlDocument page;
        page.LoadXml(L"<toast activationType=\"protocol\"><visual><binding template=\"ToastGeneric\"><text/><text/></binding></visual></toast>");
        page.DocumentElement().SetAttribute(L"launch", winrt::to_hstring(link));
        const auto lines = page.GetElementsByTagName(L"text");
        lines.Item(0).InnerText(title);
        lines.Item(1).InnerText(text);
        ToastNotificationManager::CreateToastNotifier(app_id).Show(ToastNotification(page));
        return true;
    } catch (const winrt::hresult_error &) {
        return false;
    }
}

struct taskbar_bar::implementation {
    ComPtr<ITaskbarList3> list;
    HWND window = nullptr;
    taskbar_progress shown;
};

taskbar_bar::taskbar_bar() : impl(std::make_unique<implementation>()) {}
taskbar_bar::~taskbar_bar() = default;

void taskbar_bar::show(void * window, const taskbar_progress & progress) {
    const HWND target = static_cast<HWND>(window);
    const bool active = progress.state != taskbar_progress::mode::none;
    if (!target || (!active && impl->shown == progress && impl->window == target)) return;
    if (!impl->list && (FAILED(CoCreateInstance(CLSID_TaskbarList, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&impl->list))) || FAILED(impl->list->HrInit()))) {
        impl->list.Reset();
        return;
    }
    // Written again each time while it is active: a window that comes back from the notification area gets a new button, with no bar.
    if (progress.state == taskbar_progress::mode::value) {
        impl->list->SetProgressState(target, TBPF_NORMAL);
        impl->list->SetProgressValue(target, static_cast<ULONGLONG>(progress.value * 1000), 1000);
    } else impl->list->SetProgressState(target, active ? TBPF_INDETERMINATE : TBPF_NOPROGRESS);
    impl->window = target;
    impl->shown = progress;
}

#else

bool write_jump_list(const std::wstring &, const std::wstring &, const std::vector<jump_item> &, const std::vector<jump_item> &) { return false; }
bool show_toast(const std::wstring &, const std::wstring &, const std::wstring &, const std::string &) { return false; }
struct taskbar_bar::implementation {};
taskbar_bar::taskbar_bar() = default;
taskbar_bar::~taskbar_bar() = default;
void taskbar_bar::show(void *, const taskbar_progress &) {}

#endif

}
