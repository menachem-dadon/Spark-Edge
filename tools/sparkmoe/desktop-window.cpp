// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "desktop-window.h"

#if defined(_WIN32) && defined(SPARKMOE_WEBVIEW2)

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <windowsx.h>
#include <shellapi.h>
#include <commctrl.h>
#include <dwmapi.h>
#include <WebView2.h>
#include <WebView2EnvironmentOptions.h>
#include <wrl.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <condition_variable>
#include <fstream>
#include <mutex>
#include <optional>
#include <sstream>
#include <thread>
#include <utility>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace sparkmoe {

struct desktop_window::implementation {
    static constexpr UINT show_message = WM_APP + 10;
    static constexpr UINT stop_message = WM_APP + 11;
    static constexpr UINT recover_message = WM_APP + 12;
    static constexpr UINT page_message = WM_APP + 13;
    static constexpr UINT move_message = WM_APP + 14;
    static constexpr UINT toggle_message = WM_APP + 15;
    static constexpr UINT_PTR startup_timer = 1;
    static constexpr UINT_PTR away_timer = 2;
    static constexpr const wchar_t * main_class_name = L"SparkMoE.Desktop";
    static constexpr const wchar_t * quick_class_name = L"SparkMoE.QuickAsk";
    static constexpr const wchar_t * edge_class_name = L"SparkMoE.DesktopEdge";
    using create_environment_fn = HRESULT (STDAPICALLTYPE *)(PCWSTR, PCWSTR, ICoreWebView2EnvironmentOptions *, ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *);
    using runtime_version_fn = HRESULT (STDAPICALLTYPE *)(PCWSTR, LPWSTR *);

    options config;
    std::thread thread;
    std::atomic<HWND> window{nullptr};
    std::atomic<bool> stop_requested{false};
    mutable std::mutex mutex;
    std::condition_variable condition;
    bool initialized = false;
    bool ready = false;
    bool ever_ready = false;
    bool failed = false;
    bool recovered = false;
    bool custom_frame = false;
    // An invisible strip over the top of the page. It lets the top edge resize the window while the page reaches that edge.
    HWND top_edge = nullptr;
    bool reveal_pending = false;
    // The Windows 11 Mica material is behind the page. Only the UI asks for it, not the old UI.
    bool mica = false;
    // The theme the page asked for: -1 follows Windows, 0 is light, 1 is dark.
    int page_theme = -1;
    // The small window stays open while the user works in another program: it holds a text or an answer.
    bool keep_open = false;
    // The user moved the small window or changed its size, so it comes back to the same place.
    bool placed = false;
    std::wstring pending_route;   // guarded by mutex
    HMODULE loader = nullptr;
    create_environment_fn create_environment = nullptr;
    ComPtr<ICoreWebView2Environment> environment;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> webview;
    ComPtr<ICoreWebView2Settings> settings;
    std::shared_ptr<int> callbacks;
    std::wstring url;
    std::wstring origin;
    std::wstring next_origin;     // guarded by mutex: the address after a change of the port

    void log(const std::string & message) const {
        if (config.log) {
            config.log("desktop: " + message);
        }
    }

    void complete(bool success) {
        std::lock_guard<std::mutex> lock(mutex);
        ready = success;
        initialized = true;
        condition.notify_all();
    }

    void fail(const char * stage, HRESULT result) {
        if (failed || stop_requested) {
            return;
        }
        failed = true;
        std::ostringstream message;
        message << stage << " failed HRESULT=0x" << std::hex << static_cast<unsigned long>(result);
        log(message.str());
        complete(false);
        if (ever_ready && config.browser_fallback) {
            config.browser_fallback();
        }
        PostMessageW(window.load(), stop_message, 0, 0);
    }

    static std::wstring origin_of(int port) { return L"http://127.0.0.1:" + std::to_wstring(port); }

    // The part of an address after one of the two origins of the manager. Empty when the address is not the manager's.
    std::optional<std::wstring> manager_path(const std::wstring & candidate) const {
        std::wstring next;
        {
            std::lock_guard<std::mutex> lock(mutex);
            next = next_origin;
        }
        for (const auto & own : {origin, next}) {
            if (own.empty() || candidate.compare(0, own.size(), own) != 0) continue;
            const auto path = candidate.substr(own.size());
            if (path.empty() || path[0] == L'/' || path[0] == L'?' || path[0] == L'#') return path;
        }
        return std::nullopt;
    }

    bool trusted(const std::wstring & candidate) const { return manager_path(candidate).has_value(); }

    static bool external(const std::wstring & candidate) {
        return candidate.compare(0, 8, L"https://") == 0 || candidate.compare(0, 7, L"http://") == 0;
    }

    // True for an address of the UI: every page of the manager but the old UI under /legacy/.
    bool new_ui(const std::wstring & candidate) const {
        const auto path = manager_path(candidate);
        if (!path) return false;
        const std::wstring prefix = L"/legacy";
        const bool legacy = path->compare(0, prefix.size(), prefix) == 0 &&
            (path->size() == prefix.size() || (*path)[prefix.size()] == L'/' || (*path)[prefix.size()] == L'?' || (*path)[prefix.size()] == L'#');
        return !legacy;
    }

    void open_external(const std::wstring & candidate) {
        if (external(candidate)) {
            ShellExecuteW(window.load(), L"open", candidate.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        }
    }

    void resize() {
        if (controller) {
            RECT bounds{};
            GetClientRect(window.load(), &bounds);
            controller->put_Bounds(bounds);
            controller->NotifyParentWindowPositionChanged();
        }
        place_top_edge();
    }

    // The height of the top resize border, as Windows gives it to a normal window.
    static int resize_border(HWND hwnd) {
        const UINT dpi = GetDpiForWindow(hwnd);
        return GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
    }

    // True when the page reaches the top edge of the window, as in a window that is not maximized.
    bool page_at_top(HWND hwnd) const { return custom_frame && (top_edge || config.quick) && !IsZoomed(hwnd); }

    void place_top_edge() {
        const HWND hwnd = window.load();
        if (!top_edge) return;
        if (!page_at_top(hwnd) || IsIconic(hwnd)) {
            ShowWindow(top_edge, SW_HIDE);
            return;
        }
        RECT client{};
        GetClientRect(hwnd, &client);
        // Above the page in the order of windows, so the strip gets the mouse first.
        SetWindowPos(top_edge, HWND_TOP, 0, 0, client.right, resize_border(hwnd), SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }

    void create_top_edge(HWND hwnd, HINSTANCE instance) {
        WNDCLASSEXW definition{sizeof(definition)};
        definition.lpfnWndProc = edge_proc;
        definition.hInstance = instance;
        definition.lpszClassName = edge_class_name;
        RegisterClassExW(&definition);
        // Layered with no bitmap: nothing is drawn, yet the strip still gets the mouse. Windows 8 and later allow it for a child window.
        top_edge = CreateWindowExW(WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP, edge_class_name, L"", WS_CHILD,
            0, 0, 0, 0, hwnd, nullptr, instance, nullptr);
        if (top_edge && !SetLayeredWindowAttributes(top_edge, 0, 255, LWA_ALPHA)) {
            DestroyWindow(top_edge);
            top_edge = nullptr;
        }
        if (!top_edge) log("top edge strip unavailable; the window keeps a border on top");
    }

    // The strip answers as the top border of the window and hands the clicks to the window, which then resizes as usual.
    static LRESULT CALLBACK edge_proc(HWND edge, UINT message, WPARAM wparam, LPARAM lparam) {
        switch (message) {
            case WM_NCHITTEST: {
                POINT point{GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
                ScreenToClient(edge, &point);
                RECT area{};
                GetClientRect(edge, &area);
                const int corner = 2 * area.bottom;
                if (point.x < corner) return HTTOPLEFT;
                if (point.x >= area.right - corner) return HTTOPRIGHT;
                return HTTOP;
            }
            case WM_NCLBUTTONDOWN:
            case WM_NCLBUTTONDBLCLK:
                return SendMessageW(GetParent(edge), message, wparam, lparam);
            default:
                return DefWindowProcW(edge, message, wparam, lparam);
        }
    }

    void reveal_when_visible() {
        const HWND hwnd = window.load();
        if (!reveal_pending || !webview || !IsWindowVisible(hwnd) || IsIconic(hwnd)) return;
        const HRESULT result = webview->ExecuteScript(
            IsZoomed(hwnd)
                ? L"document.documentElement.dataset.maximized = 'true'; window.dispatchEvent(new Event('spark-edge-visible'));"
                : L"window.dispatchEvent(new Event('spark-edge-visible'));", nullptr);
        if (SUCCEEDED(result)) reveal_pending = false;
    }

    // Calls DwmSetWindowAttribute from dwmapi.dll, which is loaded only when it is needed.
    HRESULT set_window_attribute(DWORD attribute, const void * value, DWORD size) const {
        HMODULE dwm = LoadLibraryExW(L"dwmapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (!dwm) return HRESULT_FROM_WIN32(GetLastError());
        using set_attribute_fn = HRESULT (WINAPI *)(HWND, DWORD, LPCVOID, DWORD);
        auto set_attribute = reinterpret_cast<set_attribute_fn>(GetProcAddress(dwm, "DwmSetWindowAttribute"));
        const HRESULT result = set_attribute ? set_attribute(window.load(), attribute, value, size) : E_NOTIMPL;
        FreeLibrary(dwm);
        return result;
    }

    void theme() {
        BOOL dark = page_theme == 1;
        if (page_theme < 0) {
            DWORD light = 1;
            DWORD size = sizeof(light);
            RegGetValueW(HKEY_CURRENT_USER, L"Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", L"AppsUseLightTheme", RRF_RT_REG_DWORD, nullptr, &light, &size);
            dark = light == 0;
        }
        set_window_attribute(20, &dark, sizeof(dark));   // DWMWA_USE_IMMERSIVE_DARK_MODE
    }

    // Puts Mica behind the page, or takes it away. Mica needs Windows 11 22H2. On older versions the page keeps its own background.
    void backdrop(bool on) {
        const HWND hwnd = window.load();
        const DWORD type = on ? 2 : 0;   // DWMSBT_MAINWINDOW (Mica) or DWMSBT_AUTO
        const bool applied = SUCCEEDED(set_window_attribute(38, &type, sizeof(type))) && on;   // DWMWA_SYSTEMBACKDROP_TYPE
        if (!applied && !mica) return;
        HMODULE dwm = LoadLibraryExW(L"dwmapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        if (dwm) {
            // Blur behind with an empty region makes the transparent pixels of the window see-through, with no blur.
            // Extending the frame would do the same, but then Windows draws its own caption buttons under the page.
            using blur_behind_fn = HRESULT (WINAPI *)(HWND, const DWM_BLURBEHIND *);
            auto blur_behind = reinterpret_cast<blur_behind_fn>(GetProcAddress(dwm, "DwmEnableBlurBehindWindow"));
            HRGN empty = applied ? CreateRectRgn(0, 0, -1, -1) : nullptr;
            DWM_BLURBEHIND blur{};
            blur.dwFlags = applied ? DWM_BB_ENABLE | DWM_BB_BLURREGION : DWM_BB_ENABLE;
            blur.fEnable = applied;
            blur.hRgnBlur = empty;
            if (blur_behind) blur_behind(hwnd, &blur);
            if (empty) DeleteObject(empty);
            FreeLibrary(dwm);
        }
        ComPtr<ICoreWebView2Controller2> transparent;
        if (controller && SUCCEEDED(controller.As(&transparent))) {
            // A transparent page background lets Mica show where the page has no background of its own.
            transparent->put_DefaultBackgroundColor(applied ? COREWEBVIEW2_COLOR{0, 0, 0, 0} : COREWEBVIEW2_COLOR{255, 255, 255, 255});
        }
        mica = applied;
        if (applied && webview) webview->ExecuteScript(L"document.documentElement.dataset.backdrop = 'mica'", nullptr);
        InvalidateRect(hwnd, nullptr, TRUE);
    }

    std::filesystem::path placement_file() const {
        return config.user_data_directory.parent_path() / "window-placement.txt";
    }

    void save_placement() {
        WINDOWPLACEMENT placement{sizeof(placement)};
        if (GetWindowPlacement(window.load(), &placement)) {
            std::ofstream output(placement_file());
            RECT r = placement.rcNormalPosition;
            MONITORINFO monitor{sizeof(monitor)};
            if (GetMonitorInfoW(MonitorFromWindow(window.load(), MONITOR_DEFAULTTONEAREST), &monitor)) {
                OffsetRect(&r, monitor.rcWork.left - monitor.rcMonitor.left, monitor.rcWork.top - monitor.rcMonitor.top);
            }
            output << r.left << ' ' << r.top << ' ' << r.right << ' ' << r.bottom << ' ' << (placement.showCmd == SW_SHOWMAXIMIZED || (placement.flags & WPF_RESTORETOMAXIMIZED)) << ' ' << GetDpiForWindow(window.load());
        }
    }

    int restore_placement() {
        RECT r{};
        int maximized = 0;
        UINT saved_dpi = 96;
        std::ifstream input(placement_file());
        if (!(input >> r.left >> r.top >> r.right >> r.bottom >> maximized >> saved_dpi) || r.right <= r.left || r.bottom <= r.top || saved_dpi < 48 || saved_dpi > 768) {
            return SW_SHOWNORMAL;
        }
        MONITORINFO monitor{sizeof(monitor)};
        if (!GetMonitorInfoW(MonitorFromRect(&r, MONITOR_DEFAULTTONEAREST), &monitor)) {
            return SW_SHOWNORMAL;
        }
        const RECT & work = monitor.rcWork;
        SetWindowPos(window.load(), nullptr, work.left, work.top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        const UINT dpi = GetDpiForWindow(window.load());
        const auto scaled_width = (static_cast<long long>(r.right) - r.left) * dpi / saved_dpi;
        const auto scaled_height = (static_cast<long long>(r.bottom) - r.top) * dpi / saved_dpi;
        const int width = static_cast<int>(std::clamp<long long>(scaled_width, std::min<LONG>(MulDiv(720, dpi, 96), work.right - work.left), work.right - work.left));
        const int height = static_cast<int>(std::clamp<long long>(scaled_height, std::min<LONG>(MulDiv(480, dpi, 96), work.bottom - work.top), work.bottom - work.top));
        const int left = std::clamp<LONG>(r.left, work.left, work.right - width);
        const int top = std::clamp<LONG>(r.top, work.top, work.bottom - height);
        SetWindowPos(window.load(), nullptr, left, top, width, height, SWP_NOZORDER | SWP_NOACTIVATE);
        return maximized ? SW_SHOWMAXIMIZED : SW_SHOWNORMAL;
    }

    // Shows the small window in the upper middle of the screen that the user works on.
    void show_quick() {
        const HWND hwnd = window.load();
        POINT cursor{};
        GetCursorPos(&cursor);
        MONITORINFO monitor{sizeof(monitor)};
        const HMONITOR screen = MonitorFromPoint(cursor, MONITOR_DEFAULTTONEAREST);
        const bool stays = IsWindowVisible(hwnd) || (placed && MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST) == screen);
        if (!stays && GetMonitorInfoW(screen, &monitor)) {
            const RECT & work = monitor.rcWork;
            // On the other screen first, as the size follows its scale.
            SetWindowPos(hwnd, nullptr, work.left, work.top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
            const UINT dpi = GetDpiForWindow(hwnd);
            const int width = std::min<int>(MulDiv(680, dpi, 96), work.right - work.left);
            const int height = std::min<int>(MulDiv(540, dpi, 96), work.bottom - work.top);
            SetWindowPos(hwnd, nullptr, work.left + (work.right - work.left - width) / 2, work.top + (work.bottom - work.top - height) / 3, width, height, SWP_NOZORDER | SWP_NOACTIVATE);
        }
        reveal_pending = true;
        ShowWindow(hwnd, SW_SHOW);
        SetForegroundWindow(hwnd);
        reveal_when_visible();
        if (controller) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }

    // What the page of the small window asks, apart from the commands of every window.
    void quick_command(const std::wstring & command) {
        const std::wstring open = L"quick:open:";
        if (command == L"quick:keep:on") keep_open = true;
        else if (command == L"quick:keep:off") keep_open = false;
        // Nothing runs in it and nobody looked at it for a while, so it gives its memory back.
        else if (command == L"quick:end") PostMessageW(window.load(), stop_message, 0, 0);
        else if (command.compare(0, open.size(), open) == 0) {
            const auto place = command.substr(open.size());
            const bool plain = std::all_of(place.begin(), place.end(), [](wchar_t c) { return c > 32 && c < 127 && c != L'\\'; });
            if (!plain || place.size() > 512 || place.compare(0, 2, L"#/") != 0) return;
            ShowWindow(window.load(), SW_HIDE);
            std::string route = "/";
            for (const wchar_t c : place) route += static_cast<char>(c);
            if (config.open_main) config.open_main(route);
        }
    }

    void close_webview() {
        callbacks.reset();
        settings.Reset();
        webview.Reset();
        if (controller) {
            controller->Close();
            controller.Reset();
        }
        environment.Reset();
    }

    HRESULT configure_webview() {
        HRESULT result = controller->get_CoreWebView2(&webview);
        if (FAILED(result)) {
            return result;
        }
        result = webview->get_Settings(&settings);
        if (FAILED(result)) {
            return result;
        }
        result = settings->put_AreHostObjectsAllowed(FALSE);
        if (FAILED(result)) { return result; }
        ComPtr<ICoreWebView2Settings9> non_client;
        custom_frame = SUCCEEDED(settings.As(&non_client)) &&
            SUCCEEDED(non_client->put_IsNonClientRegionSupportEnabled(TRUE));
        const bool messages = custom_frame || config.quick;
        result = settings->put_IsWebMessageEnabled(messages);
        if (FAILED(result)) { return result; }
        settings->put_AreDevToolsEnabled(FALSE);
        settings->put_IsStatusBarEnabled(FALSE);
        // A sideways swipe on the touchpad must not leave the screen, as it does in a browser.
        ComPtr<ICoreWebView2Settings6> gestures;
        if (SUCCEEDED(settings.As(&gestures))) { gestures->put_IsSwipeNavigationEnabled(FALSE); }
        const std::weak_ptr<int> lifetime = callbacks;
        EventRegistrationToken token{};
        if (messages) {
            result = webview->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
                [this, lifetime](ICoreWebView2 *, ICoreWebView2WebMessageReceivedEventArgs * args) -> HRESULT {
                    if (lifetime.expired()) { return S_OK; }
                    LPWSTR source = nullptr;
                    args->get_Source(&source);
                    const bool allowed = source && trusted(source);
                    CoTaskMemFree(source);
                    LPWSTR message = nullptr;
                    if (allowed && SUCCEEDED(args->TryGetWebMessageAsString(&message)) && message) {
                        const std::wstring command(message);
                        const HWND hwnd = window.load();
                        if (config.quick) quick_command(command);
                        if (command == L"window:minimize") PostMessageW(hwnd, WM_SYSCOMMAND, SC_MINIMIZE, 0);
                        if (command == L"window:toggle-maximize") PostMessageW(hwnd, WM_SYSCOMMAND, IsZoomed(hwnd) ? SC_RESTORE : SC_MAXIMIZE, 0);
                        if (command == L"window:close") PostMessageW(hwnd, WM_CLOSE, 0, 0);
                        if (command == L"window:backdrop:mica") backdrop(true);
                        // Settings > Appearance turned Mica off: the page paints its own background.
                        if (command == L"window:backdrop:none" && mica) backdrop(false);
                        if (command == L"window:theme:light" || command == L"window:theme:dark") {
                            page_theme = command == L"window:theme:dark" ? 1 : 0;
                            theme();
                        }
                    }
                    CoTaskMemFree(message);
                    return S_OK;
                }).Get(), &token);
            if (FAILED(result)) { return result; }
        }
        SetWindowPos(window.load(), nullptr, 0, 0, 0, 0,
            SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        result = webview->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs * args) -> HRESULT {
            if (lifetime.expired()) { return S_OK; }
            LPWSTR raw = nullptr;
            args->get_Uri(&raw);
            const std::wstring candidate = raw ? raw : L"";
            CoTaskMemFree(raw);
            if (!trusted(candidate)) {
                args->put_Cancel(TRUE);
                BOOL user_initiated = FALSE;
                args->get_IsUserInitiated(&user_initiated);
                if (user_initiated) { open_external(candidate); }
                log("blocked navigation outside manager origin");
            } else if (new_ui(candidate)) {
                // The UI has a right-click menu of its own (wave UI-8.2), so the window shows none of Edge.
                settings->put_AreDefaultContextMenusEnabled(FALSE);
            } else {
                settings->put_AreDefaultContextMenusEnabled(TRUE);
                // Mica and the theme belong to the page of the UI. The old UI uses the plain window.
                if (mica) backdrop(false);
                if (page_theme >= 0) { page_theme = -1; theme(); }
            }
            return S_OK;
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        result = webview->add_FrameNavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs * args) -> HRESULT {
            if (lifetime.expired()) { return S_OK; }
            LPWSTR raw = nullptr;
            args->get_Uri(&raw);
            if (!raw || !trusted(raw)) { args->put_Cancel(TRUE); }
            CoTaskMemFree(raw);
            return S_OK;
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        result = webview->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs * args) -> HRESULT {
            args->put_Handled(TRUE);
            if (lifetime.expired()) { return S_OK; }
            LPWSTR raw = nullptr;
            BOOL user_initiated = FALSE;
            args->get_IsUserInitiated(&user_initiated);
            args->get_Uri(&raw);
            if (raw && user_initiated) {
                if (trusted(raw)) { webview->Navigate(raw); } else { open_external(raw); }
            }
            CoTaskMemFree(raw);
            return S_OK;
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        result = webview->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2PermissionRequestedEventArgs * args) -> HRESULT {
            if (lifetime.expired()) { return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY); }
            LPWSTR raw = nullptr;
            BOOL user_initiated = FALSE;
            COREWEBVIEW2_PERMISSION_KIND kind{};
            args->get_Uri(&raw);
            args->get_IsUserInitiated(&user_initiated);
            args->get_PermissionKind(&kind);
            const bool own = raw && trusted(raw) && user_initiated;
            CoTaskMemFree(raw);
            // The press on the microphone button of our page is the consent. The question of WebView2 would come on top of it, and
            // a "Block" there could not be taken back, as this window has no site settings. The setting of Windows still counts.
            if (own && kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE) { return args->put_State(COREWEBVIEW2_PERMISSION_STATE_ALLOW); }
            if (own && kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ) { return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DEFAULT); }
            // Not kept: a request without a press must not close the microphone for the next press.
            ComPtr<ICoreWebView2PermissionRequestedEventArgs3> saved;
            if (SUCCEEDED(args->QueryInterface(IID_PPV_ARGS(&saved)))) { saved->put_SavesInProfile(FALSE); }
            return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        ComPtr<ICoreWebView2_4> downloads;
        result = webview.As(&downloads);
        if (FAILED(result)) { return result; }
        result = downloads->add_DownloadStarting(Callback<ICoreWebView2DownloadStartingEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2DownloadStartingEventArgs * args) -> HRESULT {
            if (lifetime.expired()) { return args->put_Cancel(TRUE); }
            ComPtr<ICoreWebView2DownloadOperation> operation;
            LPWSTR raw = nullptr;
            if (FAILED(args->get_DownloadOperation(&operation)) || FAILED(operation->get_Uri(&raw))) {
                return args->put_Cancel(TRUE);
            }
            const std::wstring candidate = raw ? raw : L"";
            CoTaskMemFree(raw);
            if (!trusted(candidate) && !(candidate.compare(0, 5, L"blob:") == 0 && trusted(candidate.substr(5)))) {
                return args->put_Cancel(TRUE);
            }
            return args->put_Handled(FALSE);
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        result = webview->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs * args) -> HRESULT {
            if (lifetime.expired()) { return S_OK; }
            BOOL success = FALSE;
            args->get_IsSuccess(&success);
            if (success) {
                KillTimer(window.load(), startup_timer);
                if (!ever_ready && config.quick) {
                    show_quick();
                } else if (!ever_ready) {
                    ShowWindow(window.load(), restore_placement());
                    SetForegroundWindow(window.load());
                }
                reveal_pending = true;
                reveal_when_visible();
                ever_ready = true;
                complete(true);
                log("navigation ready");
            } else {
                COREWEBVIEW2_WEB_ERROR_STATUS status{};
                args->get_WebErrorStatus(&status);
                if (status != COREWEBVIEW2_WEB_ERROR_STATUS_OPERATION_CANCELED) {
                    fail("navigation", HRESULT_FROM_WIN32(ERROR_CONNECTION_ABORTED));
                }
            }
            return S_OK;
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        result = webview->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *) -> HRESULT {
            if (lifetime.expired()) { return S_OK; }
            if (recovered) {
                fail("webview process", E_FAIL);
            } else {
                recovered = true;
                complete(false);
                log("webview process failed; recreating once");
                PostMessageW(window.load(), recover_message, 0, 0);
            }
            return S_OK;
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        resize();
        result = controller->put_IsVisible(IsWindowVisible(window.load()) && !IsIconic(window.load()));
        if (FAILED(result)) { return result; }
        return webview->AddScriptToExecuteOnDocumentCreated(
            custom_frame ? L"if (window.top === window) {window.sparkEdgeNative = true; window.sparkEdgeFrame = true;}"
                         : L"if (window.top === window) window.sparkEdgeNative = true;",
            Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
                [this, lifetime](HRESULT status, PCWSTR) -> HRESULT {
                    if (lifetime.expired()) { return S_OK; }
                    if (SUCCEEDED(status)) status = webview->Navigate(url.c_str());
                    if (FAILED(status)) fail("startup navigation", status);
                    return S_OK;
                }).Get());
    }

    void initialize_webview() {
        if (stop_requested) { return; }
        callbacks = std::make_shared<int>(0);
        const std::weak_ptr<int> lifetime = callbacks;
        auto environment_options = Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
        if (!environment_options) { fail("environment options", E_OUTOFMEMORY); return; }
        environment_options->put_ReleaseChannels(COREWEBVIEW2_RELEASE_CHANNELS_STABLE);
        SetTimer(window.load(), startup_timer, 20000, nullptr);
        const HRESULT result = create_environment(nullptr, config.user_data_directory.c_str(), environment_options.Get(),
            Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([this, lifetime](HRESULT status, ICoreWebView2Environment * created) -> HRESULT {
                if (lifetime.expired()) { return S_OK; }
                if (FAILED(status) || !created) { fail("environment", FAILED(status) ? status : E_FAIL); return S_OK; }
                environment = created;
                const HRESULT requested = environment->CreateCoreWebView2Controller(window.load(), Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([this, lifetime](HRESULT controller_status, ICoreWebView2Controller * created_controller) -> HRESULT {
                    if (lifetime.expired()) { return S_OK; }
                    if (FAILED(controller_status) || !created_controller) { fail("controller", FAILED(controller_status) ? controller_status : E_FAIL); return S_OK; }
                    controller = created_controller;
                    const HRESULT configured = configure_webview();
                    if (FAILED(configured)) { fail("configuration", configured); }
                    return S_OK;
                }).Get());
                if (FAILED(requested)) { fail("controller request", requested); }
                return S_OK;
            }).Get());
        if (FAILED(result)) { fail("environment request", result); }
    }

    static LRESULT CALLBACK window_proc(HWND hwnd, UINT message, WPARAM wparam, LPARAM lparam) {
        auto * self = reinterpret_cast<implementation *>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        if (message == WM_NCCREATE) {
            self = static_cast<implementation *>(reinterpret_cast<CREATESTRUCTW *>(lparam)->lpCreateParams);
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
            self->window.store(hwnd);
        }
        if (!self) { return DefWindowProcW(hwnd, message, wparam, lparam); }
        switch (message) {
            case move_message: {
                // The manager serves another port now. A page that did not move by itself goes there with its place in the UI.
                const std::wstring previous = self->origin;
                self->origin = origin_of(static_cast<int>(wparam));
                {
                    std::lock_guard<std::mutex> lock(self->mutex);
                    self->next_origin.clear();
                }
                if (self->webview && previous != self->origin) {
                    LPWSTR raw = nullptr;
                    self->webview->get_Source(&raw);
                    const std::wstring current = raw ? raw : L"";
                    CoTaskMemFree(raw);
                    if (current.compare(0, previous.size(), previous) == 0) self->webview->Navigate((self->origin + current.substr(previous.size())).c_str());
                }
                return 0;
            }
            case page_message: {
                std::wstring route;
                {
                    std::lock_guard<std::mutex> lock(self->mutex);
                    route.swap(self->pending_route);
                }
                if (self->webview && !route.empty()) {
                    LPWSTR raw = nullptr;
                    self->webview->get_Source(&raw);
                    const std::wstring current = raw ? raw : L"";
                    CoTaskMemFree(raw);
                    const std::wstring target = self->origin + route;
                    const bool place = route.find(L'#') != std::wstring::npos && current != target;
                    if (place || self->new_ui(current) != self->new_ui(target)) self->webview->Navigate(target.c_str());
                }
                [[fallthrough]];
            }
            case show_message:
                if (self->config.quick) {
                    self->show_quick();
                    return 0;
                }
                ShowWindow(hwnd, IsIconic(hwnd) ? SW_RESTORE : SW_SHOW);
                SetForegroundWindow(hwnd);
                self->reveal_when_visible();
                if (self->controller) { self->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); }
                return 0;
            case toggle_message:
                if (IsWindowVisible(hwnd) && GetForegroundWindow() == hwnd) ShowWindow(hwnd, SW_HIDE);
                else self->show_quick();
                return 0;
            case WM_ACTIVATE:
                if (self->config.quick) {
                    if (LOWORD(wparam) == WA_INACTIVE) SetTimer(hwnd, away_timer, 150, nullptr);
                    else KillTimer(hwnd, away_timer);
                }
                break;
            case WM_EXITSIZEMOVE:
                self->placed = true;
                break;
            case WM_NCCALCSIZE:
                if (self->custom_frame && wparam) {
                    auto & client = reinterpret_cast<NCCALCSIZE_PARAMS *>(lparam)->rgrc[0];
                    const LONG top = client.top;
                    DefWindowProcW(hwnd, message, wparam, lparam);
                    // Not maximized, the page starts at the top edge, as in Windows 11, and the strip keeps that edge resizable.
                    // Maximized, the window reaches past the screen by its border, so the page starts below the border.
                    client.top = self->page_at_top(hwnd) ? top : top + resize_border(hwnd);
                    return 0;
                }
                break;
            case WM_NCHITTEST:
                if (self->custom_frame && !IsZoomed(hwnd)) {
                    POINT point{GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
                    ScreenToClient(hwnd, &point);
                    if (point.y < 0) {
                        RECT client{};
                        GetClientRect(hwnd, &client);
                        if (point.x < 0) return HTTOPLEFT;
                        if (point.x >= client.right) return HTTOPRIGHT;
                        return HTTOP;
                    }
                }
                break;
            case WM_SIZE:
                self->reveal_when_visible();
                if (self->custom_frame && self->webview && self->ever_ready && wparam != SIZE_MINIMIZED) {
                    self->webview->ExecuteScript(wparam == SIZE_MAXIMIZED
                        ? L"document.documentElement.dataset.maximized = 'true'"
                        : L"delete document.documentElement.dataset.maximized", nullptr);
                }
                if (self->controller) { self->controller->put_IsVisible(wparam != SIZE_MINIMIZED && IsWindowVisible(hwnd)); }
                self->resize();
                return 0;
            case WM_SHOWWINDOW:
                if (self->controller) { self->controller->put_IsVisible(wparam != 0 && !IsIconic(hwnd)); }
                break;
            case WM_MOVE:
                self->resize();
                return 0;
            case WM_SETFOCUS:
                if (self->controller) { self->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); }
                return 0;
            case WM_GETMINMAXINFO: {
                auto * bounds = reinterpret_cast<MINMAXINFO *>(lparam);
                const UINT dpi = GetDpiForWindow(hwnd);
                bounds->ptMinTrackSize = self->config.quick ? POINT{MulDiv(460, dpi, 96), MulDiv(320, dpi, 96)} : POINT{MulDiv(720, dpi, 96), MulDiv(480, dpi, 96)};
                MONITORINFO monitor{sizeof(monitor)};
                if (GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &monitor)) {
                    bounds->ptMinTrackSize.x = std::min(bounds->ptMinTrackSize.x, monitor.rcWork.right - monitor.rcWork.left);
                    bounds->ptMinTrackSize.y = std::min(bounds->ptMinTrackSize.y, monitor.rcWork.bottom - monitor.rcWork.top);
                }
                return 0;
            }
            case WM_DPICHANGED: {
                const auto * bounds = reinterpret_cast<RECT *>(lparam);
                SetWindowPos(hwnd, nullptr, bounds->left, bounds->top, bounds->right - bounds->left, bounds->bottom - bounds->top, SWP_NOZORDER | SWP_NOACTIVATE);
                self->resize();
                return 0;
            }
            case WM_SETTINGCHANGE:
                self->theme();
                break;
            case WM_ERASEBKGND:
                if (self->mica) {
                    // With Mica, black has no alpha and is see-through.
                    RECT client{};
                    GetClientRect(hwnd, &client);
                    FillRect(reinterpret_cast<HDC>(wparam), &client, static_cast<HBRUSH>(GetStockObject(BLACK_BRUSH)));
                    return 1;
                }
                break;
            case WM_TIMER:
                if (wparam == startup_timer) { self->fail("startup timeout", HRESULT_FROM_WIN32(ERROR_TIMEOUT)); }
                if (wparam == away_timer) {
                    KillTimer(hwnd, away_timer);
                    // A dialog that chooses a file belongs to this window.
                    if (!self->keep_open && GetAncestor(GetForegroundWindow(), GA_ROOTOWNER) != hwnd) ShowWindow(hwnd, SW_HIDE);
                }
                return 0;
            case recover_message:
                self->close_webview();
                self->initialize_webview();
                return 0;
            case WM_QUERYENDSESSION:
                return TRUE;
            case WM_ENDSESSION:
                if (wparam && self->config.request_shutdown) { self->config.request_shutdown(); }
                return 0;
            case WM_CLOSE:
                if (self->config.quick) {
                    ShowWindow(hwnd, SW_HIDE);
                    return 0;
                }
                if (self->config.keep_in_background && self->config.keep_in_background()) {
                    self->save_placement();
                    ShowWindow(hwnd, SW_HIDE);
                    if (self->config.hidden_to_tray) self->config.hidden_to_tray();
                    return 0;
                }
                if (self->config.has_active_requests && self->config.has_active_requests() && MessageBoxW(hwnd, self->config.use_hebrew && self->config.use_hebrew() ? L"בקשה עדיין פעילה. לצאת מ־Spark Edge ולהפסיק אותה?" : L"A request is still running. Exit Spark Edge and stop it?", L"Spark Edge", MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2) != IDYES) {
                    return 0;
                }
                if (self->config.request_shutdown) { self->config.request_shutdown(); }
                [[fallthrough]];
            case stop_message:
                self->stop_requested.store(true);
                if (self->ever_ready && !self->config.quick) { self->save_placement(); }
                self->close_webview();
                DestroyWindow(hwnd);
                return 0;
            case WM_DESTROY:
                self->window.store(nullptr);
                PostQuitMessage(0);
                return 0;
            default:
                break;
        }
        return DefWindowProcW(hwnd, message, wparam, lparam);
    }

    void run() {
        const HRESULT apartment = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
        if (FAILED(apartment)) { fail("COM apartment", apartment); return; }
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        std::error_code error;
        std::filesystem::create_directories(config.user_data_directory, error);
        if (error) {
            fail("user data directory", HRESULT_FROM_WIN32(error.value()));
            CoUninitialize();
            return;
        }
        wchar_t executable[32768]{};
        const DWORD length = GetModuleFileNameW(nullptr, executable, ARRAYSIZE(executable));
        if (length > 0 && length < ARRAYSIZE(executable)) {
            const auto path = std::filesystem::path(executable).parent_path() / L"WebView2Loader.dll";
            loader = LoadLibraryExW(path.c_str(), nullptr, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
        }
        auto version = loader ? reinterpret_cast<runtime_version_fn>(GetProcAddress(loader, "GetAvailableCoreWebView2BrowserVersionString")) : nullptr;
        create_environment = loader ? reinterpret_cast<create_environment_fn>(GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions")) : nullptr;
        LPWSTR runtime = nullptr;
        const HRESULT runtime_result = version ? version(nullptr, &runtime) : HRESULT_FROM_WIN32(ERROR_MOD_NOT_FOUND);
        const bool available = SUCCEEDED(runtime_result) && runtime && *runtime && create_environment;
        CoTaskMemFree(runtime);
        if (available && !stop_requested) {
            WNDCLASSEXW definition{sizeof(definition)};
            definition.lpfnWndProc = window_proc;
            definition.hInstance = GetModuleHandleW(nullptr);
            const wchar_t * class_name = config.quick ? quick_class_name : main_class_name;
            // Each size from its own frame, so the taskbar and Alt+Tab show a sharp icon. The class keeps them until the process ends.
            if (!config.quick && FAILED(LoadIconWithScaleDown(definition.hInstance, MAKEINTRESOURCEW(101), GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), &definition.hIcon))) {
                definition.hIcon = LoadIconW(definition.hInstance, MAKEINTRESOURCEW(101));
            }
            if (!config.quick && FAILED(LoadIconWithScaleDown(definition.hInstance, MAKEINTRESOURCEW(101), GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), &definition.hIconSm))) {
                definition.hIconSm = LoadIconW(definition.hInstance, MAKEINTRESOURCEW(101));
            }
            definition.hCursor = LoadCursorW(nullptr, MAKEINTRESOURCEW(32512));
            definition.hbrBackground = reinterpret_cast<HBRUSH>(COLOR_WINDOW + 1);
            definition.lpszClassName = class_name;
            RegisterClassExW(&definition);
            const HWND hwnd = CreateWindowExW(config.quick ? WS_EX_TOPMOST | WS_EX_TOOLWINDOW : 0, class_name, L"Spark Edge", config.quick ? WS_POPUP | WS_THICKFRAME : WS_OVERLAPPEDWINDOW,
                CW_USEDEFAULT, CW_USEDEFAULT, 1200, 800, nullptr, nullptr, definition.hInstance, this);
            if (hwnd) {
                if (config.quick) {
                    const DWORD round = 2;
                    set_window_attribute(33, &round, sizeof(round));   // DWMWA_WINDOW_CORNER_PREFERENCE
                } else create_top_edge(hwnd, definition.hInstance);
                theme();
                initialize_webview();
                if (stop_requested) { PostMessageW(hwnd, stop_message, 0, 0); }
                MSG message{};
                while (GetMessageW(&message, nullptr, 0, 0) > 0) {
                    TranslateMessage(&message);
                    DispatchMessageW(&message);
                }
            } else {
                fail("window creation", HRESULT_FROM_WIN32(GetLastError()));
            }
            UnregisterClassW(class_name, definition.hInstance);
            UnregisterClassW(edge_class_name, definition.hInstance);
        } else {
            fail("Runtime detection", FAILED(runtime_result) ? runtime_result : E_FAIL);
            log("WebView2 loader or Runtime unavailable; use browser fallback");
        }
        close_webview();
        complete(false);
        CoUninitialize();
        if (loader) { FreeLibrary(loader); loader = nullptr; }
    }
};

desktop_window::desktop_window() : impl_(std::make_unique<implementation>()) {}
desktop_window::~desktop_window() { stop(); }

bool desktop_window::start(options config) {
    stop();
    impl_ = std::make_unique<implementation>();
    impl_->config = std::move(config);
    const std::string prefix = "http://127.0.0.1:";
    if (impl_->config.url.compare(0, prefix.size(), prefix) != 0) {
        impl_->log("invalid manager URL");
        return false;
    }
    const auto end = impl_->config.url.find('/', prefix.size());
    const auto port = impl_->config.url.substr(prefix.size(), end == std::string::npos ? end : end - prefix.size());
    if (port.empty() || port.size() > 5 || port.find_first_not_of("0123456789") != std::string::npos || std::stoi(port) < 1 || std::stoi(port) > 65535) {
        impl_->log("invalid manager URL");
        return false;
    }
    impl_->url.assign(impl_->config.url.begin(), impl_->config.url.end());
    impl_->origin = L"http://127.0.0.1:" + std::wstring(port.begin(), port.end());
    impl_->thread = std::thread([this]() { impl_->run(); });
    std::unique_lock<std::mutex> lock(impl_->mutex);
    const bool signaled = impl_->condition.wait_for(lock, std::chrono::seconds(25), [this]() { return impl_->initialized; });
    const bool ready = signaled && impl_->ready;
    lock.unlock();
    if (!ready) { stop(); }
    return ready;
}

bool desktop_window::show() {
    std::lock_guard<std::mutex> lock(impl_->mutex);
    const HWND hwnd = impl_->window.load();
    return impl_->ready && hwnd && PostMessageW(hwnd, implementation::show_message, 0, 0);
}

bool desktop_window::show_page(const std::string & route) {
    if (route.empty() || route[0] != '/' || route.find_first_of("\r\n\\") != std::string::npos) return false;
    std::lock_guard<std::mutex> lock(impl_->mutex);
    const HWND hwnd = impl_->window.load();
    if (!impl_->ready || !hwnd) return false;
    impl_->pending_route.assign(route.begin(), route.end());
    return PostMessageW(hwnd, implementation::page_message, 0, 0) != 0;
}

bool desktop_window::toggle() {
    std::lock_guard<std::mutex> lock(impl_->mutex);
    const HWND hwnd = impl_->window.load();
    return impl_->ready && hwnd && PostMessageW(hwnd, implementation::toggle_message, 0, 0);
}

void desktop_window::allow_port(int port) {
    std::lock_guard<std::mutex> lock(impl_->mutex);
    impl_->next_origin = implementation::origin_of(port);
}

void desktop_window::move_to_port(int port) {
    const HWND hwnd = impl_->window.load();
    if (hwnd) PostMessageW(hwnd, implementation::move_message, static_cast<WPARAM>(port), 0);
}

void desktop_window::stop() {
    impl_->stop_requested.store(true);
    const HWND hwnd = impl_->window.load();
    if (hwnd) { PostMessageW(hwnd, implementation::stop_message, 0, 0); }
    if (impl_->thread.joinable()) { impl_->thread.join(); }
}

void * desktop_window::native_handle() const { return impl_->window.load(); }

}

#else

namespace sparkmoe {
struct desktop_window::implementation {};
desktop_window::desktop_window() : impl_(std::make_unique<implementation>()) {}
desktop_window::~desktop_window() = default;
bool desktop_window::start(options) { return false; }
bool desktop_window::show() { return false; }
bool desktop_window::show_page(const std::string &) { return false; }
bool desktop_window::toggle() { return false; }
void desktop_window::allow_port(int) {}
void desktop_window::move_to_port(int) {}
void desktop_window::stop() {}
void * desktop_window::native_handle() const { return nullptr; }
}

#endif
