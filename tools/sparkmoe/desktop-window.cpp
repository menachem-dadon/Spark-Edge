// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "desktop-window.h"
#include "startup-mark.h"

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
#include <string_view>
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
    static constexpr UINT open_message = WM_APP + 16;
    static constexpr UINT cleared_message = WM_APP + 17;
    static constexpr UINT_PTR startup_timer = 1;
    static constexpr UINT_PTR away_timer = 2;
    static constexpr UINT_PTR picture_timer = 3;
    static constexpr UINT_PTR clear_timer = 4;
    static constexpr UINT_PTR cleared_timer = 5;
    // The title bar and its three buttons, as the page draws them (Titlebar.svelte), in points.
    static constexpr int title_height = 44;
    static constexpr int button_width = 46;
    static constexpr std::wstring_view maximize_at = L"window:maximize-at:";
    static constexpr std::wstring_view mark_at = L"window:mark-at:";
    // The square that the mark is drawn in, in points. The mark itself is 4/5 of its height.
    static constexpr int mark_width = 112;
    // The start ends when the mark has drawn itself and the page is on the screen. Then the mark gets smaller on its way to its place in
    // the page, and the page comes around it a little later. In milliseconds.
    static constexpr int move_ms = 520;
    static constexpr int page_delay_ms = 120;
    static constexpr int page_ms = 380;
    // Without a place in the page the mark and the cover only clear. With less motion too, and shortly.
    static constexpr int clear_ms = 280;
    static constexpr int short_clear_ms = 100;
    static constexpr const wchar_t * main_class_name = L"SparkMoE.Desktop";
    static constexpr const wchar_t * quick_class_name = L"SparkMoE.QuickAsk";
    static constexpr const wchar_t * edge_class_name = L"SparkMoE.DesktopEdge";
    static constexpr const wchar_t * picture_class_name = L"SparkMoE.DesktopPicture";
    static constexpr const wchar_t * maximize_class_name = L"SparkMoE.DesktopMaximize";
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
    // An invisible strip over the maximize button that the page draws. Windows 11 opens its window layouts (Snap Layouts) over a part of
    // the window that answers as the maximize button, and a page cannot answer that.
    HWND maximize_strip = nullptr;
    RECT maximize_place{};        // in pixels of the page. Empty: the page draws no such button.
    bool maximize_hover = false;
    bool maximize_pressed = false;
    bool reveal_pending = false;
    // The Windows 11 Mica material is behind the page. Only the UI asks for it, not the old UI.
    bool mica = false;
    // The page asked for Mica before it took its place. Both come together.
    bool mica_due = false;
    // The theme of the page: -1 follows Windows, 0 is light, 1 is dark.
    int page_theme = -1;
    unsigned background = 0;
    HBRUSH background_brush = nullptr;
    // The window shows before its page, with the mark in the middle. page_drawn: the page took its place.
    std::atomic<bool> early{false};
    bool page_drawn = false;
    // The mark that draws itself, and under it a cover, which hides the page until the mark is done. Each is a layer over the window
    // with a transparency of its own. A thread draws them: this one is busy with WebView2 just then.
    HWND mark = nullptr;
    HWND cover = nullptr;
    std::thread painter;
    std::mutex painter_mutex;
    std::condition_variable painter_wakeup;
    bool painter_ends = false;    // guarded by painter_mutex
    int mark_size = 0;            // guarded by painter_mutex, in pixels
    bool mark_dark = false;       // guarded by painter_mutex
    RECT mark_goal{};             // guarded by painter_mutex: where the page draws the mark, in pixels. Empty: nowhere.
    bool page_shown = false;      // guarded by painter_mutex: the page is on the screen, under the cover
    bool start_ends = false;      // guarded by painter_mutex: the mark is on its way
    // The page hides its own mark until the one of the start stands there.
    bool mark_hidden = false;
    std::chrono::steady_clock::time_point mark_start;
    // WebView2 waits for the address of the page.
    bool page_ready = false;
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
    std::wstring first_page;      // guarded by mutex: what open() asks for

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

    void open_external(const std::wstring & candidate) {
        if (external(candidate)) {
            ShellExecuteW(window.load(), L"open", candidate.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        }
    }

    void resize() {
        if (controller) {
            RECT bounds{};
            GetClientRect(window.load(), &bounds);
            // Until the page has its first picture it draws beside the window, so the icon and the buttons stay.
            if (waits_for_page()) OffsetRect(&bounds, bounds.right, 0);
            controller->put_Bounds(bounds);
            controller->NotifyParentWindowPositionChanged();
        }
        place_strips();
    }

    // The height of the top resize border, as Windows gives it to a normal window.
    static int resize_border(HWND hwnd) {
        const UINT dpi = GetDpiForWindow(hwnd);
        return GetSystemMetricsForDpi(SM_CYSIZEFRAME, dpi) + GetSystemMetricsForDpi(SM_CXPADDEDBORDER, dpi);
    }

    // True when the page reaches the top edge of the window, as in a window that is not maximized.
    bool page_at_top(HWND hwnd) const { return custom_frame && (top_edge || config.quick) && !IsZoomed(hwnd); }

    // The top edge comes last, so it lies over the button too and goes on resizing the window there.
    void place_strips() {
        place_maximize();
        place_top_edge();
    }

    void place_maximize() {
        const HWND hwnd = window.load();
        if (!maximize_strip) return;
        if (IsRectEmpty(&maximize_place) || waits_for_page() || IsIconic(hwnd)) {
            ShowWindow(maximize_strip, SW_HIDE);
            hover_maximize(false);
            return;
        }
        SetWindowPos(maximize_strip, HWND_TOP, maximize_place.left, maximize_place.top, maximize_place.right - maximize_place.left,
            maximize_place.bottom - maximize_place.top, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        // The button moves away from the mouse when the window changes its size, and Windows says so only when the mouse moves.
        POINT mouse{};
        RECT area{};
        if (maximize_hover && GetCursorPos(&mouse) && GetWindowRect(maximize_strip, &area) && !PtInRect(&area, mouse)) hover_maximize(false);
    }

    // The page paints the button, so it hears when the mouse is over it.
    void hover_maximize(bool on) {
        if (!on) maximize_pressed = false;
        if (on == maximize_hover) return;
        maximize_hover = on;
        if (on) {
            TRACKMOUSEEVENT leave{sizeof(leave), TME_LEAVE | TME_NONCLIENT, maximize_strip, 0};
            TrackMouseEvent(&leave);
        }
        if (webview) {
            webview->ExecuteScript(on ? L"document.documentElement.dataset.maximizeHover = 'true'" : L"delete document.documentElement.dataset.maximizeHover", nullptr);
        }
    }

    // The place of the button, as "left,top,right,bottom", or anything else when the page draws none.
    void read_maximize_place(const std::wstring & text) {
        RECT place{};
        if (swscanf_s(text.c_str(), L"%ld,%ld,%ld,%ld", &place.left, &place.top, &place.right, &place.bottom) != 4) place = {};
        maximize_place = place;
        place_strips();
    }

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

    static HWND create_strip(HWND hwnd, HINSTANCE instance, const wchar_t * name, WNDPROC procedure) {
        WNDCLASSEXW definition{sizeof(definition)};
        definition.lpfnWndProc = procedure;
        definition.hInstance = instance;
        definition.lpszClassName = name;
        RegisterClassExW(&definition);
        // Layered with no bitmap: nothing is drawn, yet the strip still gets the mouse. Windows 8 and later allow it for a child window.
        const HWND strip = CreateWindowExW(WS_EX_LAYERED | WS_EX_NOREDIRECTIONBITMAP, name, L"", WS_CHILD,
            0, 0, 0, 0, hwnd, nullptr, instance, nullptr);
        if (strip && !SetLayeredWindowAttributes(strip, 0, 255, LWA_ALPHA)) {
            DestroyWindow(strip);
            return nullptr;
        }
        return strip;
    }

    void create_strips(HWND hwnd, HINSTANCE instance) {
        top_edge = create_strip(hwnd, instance, edge_class_name, edge_proc);
        if (!top_edge) log("top edge strip unavailable; the window keeps a border on top");
        maximize_strip = create_strip(hwnd, instance, maximize_class_name, maximize_proc);
        if (!maximize_strip) log("maximize strip unavailable; the button works without window layouts");
    }

    // Pixels for a layer: 32 bits, the top row first.
    struct bitmap {
        HDC context = CreateCompatibleDC(nullptr);
        HBITMAP handle = nullptr;
        HGDIOBJ previous = nullptr;
        uint32_t * pixels = nullptr;
        int width;
        int height;

        bitmap(int wide, int high) : width(wide), height(high) {
            BITMAPINFO info{};
            info.bmiHeader.biSize = sizeof(info.bmiHeader);
            info.bmiHeader.biWidth = width;
            info.bmiHeader.biHeight = -height;
            info.bmiHeader.biPlanes = 1;
            info.bmiHeader.biBitCount = 32;
            void * bits = nullptr;
            handle = CreateDIBSection(context, &info, DIB_RGB_COLORS, &bits, nullptr, 0);
            pixels = static_cast<uint32_t *>(bits);
            if (handle) previous = SelectObject(context, handle);
        }
        ~bitmap() {
            if (previous) SelectObject(context, previous);
            if (handle) DeleteObject(handle);
            DeleteDC(context);
        }
        bitmap(const bitmap &) = delete;
        bitmap & operator=(const bitmap &) = delete;

        bool put_on(HWND layer) const {
            SIZE size{width, height};
            POINT origin{};
            BLENDFUNCTION blend{AC_SRC_OVER, 0, 255, AC_SRC_ALPHA};
            return pixels && UpdateLayeredWindow(layer, nullptr, nullptr, &size, context, &origin, 0, &blend, ULW_ALPHA);
        }
    };

    // A layer over the window. The mouse goes through it.
    HWND create_layer(const RECT & place) const {
        const HWND layer = CreateWindowExW(WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE, picture_class_name, L"", WS_CHILD,
            place.left, place.top, place.right - place.left, place.bottom - place.top, window.load(), nullptr, GetModuleHandleW(nullptr), nullptr);
        if (layer) SetWindowPos(layer, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        return layer;
    }

    // Less motion: the setting of the app, or the one of Windows.
    bool less_motion() const {
        BOOL animations = TRUE;
        SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &animations, 0);
        return config.reduced_motion || !animations;
    }

    RECT mark_place(int size) const {
        RECT client{};
        GetClientRect(window.load(), &client);
        const int left = (client.right - size) / 2;
        const int top = (client.bottom - size) / 2;
        return {left, top, left + size, top + size};
    }

    // The mark starts to draw itself, once in the life of the program. Without it the window shows the icon.
    void start_mark() {
        const int size = MulDiv(mark_width, GetDpiForWindow(window.load()), 96);
        WNDCLASSEXW definition{sizeof(definition)};
        definition.lpfnWndProc = DefWindowProcW;
        definition.hInstance = GetModuleHandleW(nullptr);
        definition.lpszClassName = picture_class_name;
        RegisterClassExW(&definition);
        mark = create_layer(mark_place(size));
        if (!mark) {
            log("the mark of the start is unavailable; the window shows the icon");
            return;
        }
        mark_size = size;
        mark_dark = background == dark_background;
        const bool still = less_motion();
        mark_start = std::chrono::steady_clock::now() - (still ? std::chrono::seconds(60) : std::chrono::seconds(0));
        ShowWindow(mark, SW_SHOWNOACTIVATE);
        painter = std::thread([this]() { paint_mark(); });
    }

    // The window has another size, scale or theme.
    void place_mark() {
        if (!mark) return;
        const int size = MulDiv(mark_width, GetDpiForWindow(window.load()), 96);
        const RECT place = mark_place(size);
        {
            std::lock_guard<std::mutex> lock(painter_mutex);
            if (start_ends) return;
            SetWindowPos(mark, HWND_TOP, place.left, place.top, size, size, SWP_NOACTIVATE);
            mark_size = size;
            mark_dark = background == dark_background;
        }
        painter_wakeup.notify_all();
        if (cover) paint_cover();
    }

    bool start_is_ending() {
        std::lock_guard<std::mutex> lock(painter_mutex);
        return start_ends;
    }

    double mark_seconds() const { return std::chrono::duration<double>(std::chrono::steady_clock::now() - mark_start).count(); }

    // Waits for the next picture of the screen, so every step shows once.
    struct screen_clock {
        HMODULE dwm = LoadLibraryExW(L"dwmapi.dll", nullptr, LOAD_LIBRARY_SEARCH_SYSTEM32);
        HRESULT (WINAPI * flush)() = dwm ? reinterpret_cast<HRESULT (WINAPI *)()>(GetProcAddress(dwm, "DwmFlush")) : nullptr;
        ~screen_clock() { if (dwm) FreeLibrary(dwm); }
        void wait() const {
            const auto before = std::chrono::steady_clock::now();
            if (!flush || FAILED(flush()) || std::chrono::steady_clock::now() - before < std::chrono::milliseconds(2)) Sleep(8);
        }
    };

    // On the painter's thread. It works only while the mark moves.
    void paint_mark() {
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_HIGHEST);
        const screen_clock clock;
        std::optional<startup_mark> drawing;
        std::optional<bitmap> picture;
        std::vector<uint32_t> pixels;
        bool dark = false;
        bool whole = false;
        while (true) {
            {
                std::unique_lock<std::mutex> lock(painter_mutex);
                const auto changed = [&]() { return !drawing || drawing->size() != mark_size || dark != mark_dark; };
                if (whole) painter_wakeup.wait(lock, [&]() { return painter_ends || page_shown || changed(); });
                if (painter_ends) return;
                if (changed()) {
                    dark = mark_dark;
                    const int size = mark_size;
                    lock.unlock();
                    drawing.emplace(size, dark);
                    picture.emplace(size, size);
                }
            }
            const double seconds = mark_seconds();
            drawing->draw(seconds, pixels);
            if (!picture->pixels) return;
            std::copy(pixels.begin(), pixels.end(), picture->pixels);
            picture->put_on(mark);
            whole = seconds >= startup_mark::duration;
            if (!whole) {
                clock.wait();
                continue;
            }
            {
                std::lock_guard<std::mutex> lock(painter_mutex);
                if (painter_ends) return;
                // Another size or color came in the middle of this picture, or the page is not there yet.
                if (drawing->size() != mark_size || dark != mark_dark || !page_shown) continue;
                start_ends = true;
            }
            end_start(pixels, drawing->size(), clock);
            return;
        }
    }

    static BLENDFUNCTION blend_of(double part) {
        return {AC_SRC_OVER, 0, static_cast<BYTE>(std::clamp(part, 0.0, 1.0) * 255 + 0.5), AC_SRC_ALPHA};
    }

    // The mark goes to its place in the page, and the page comes around it. On the painter's thread.
    void end_start(const std::vector<uint32_t> & picture, int size, const screen_clock & clock) {
        RECT goal{};
        {
            std::lock_guard<std::mutex> lock(painter_mutex);
            goal = mark_goal;
        }
        const bool still = less_motion();
        const bool moves = !still && !IsRectEmpty(&goal);
        const double time = moves ? move_ms : still ? short_clear_ms : clear_ms;
        const double page_start = moves ? page_delay_ms : 0;
        const double page_time = moves ? page_ms : time;
        const RECT from = mark_place(size);
        const bitmap field(size + 2, size + 2);
        std::vector<uint32_t> pixels;
        const auto start = std::chrono::steady_clock::now();
        double passed = 0;
        while (passed < time) {
            {
                std::lock_guard<std::mutex> lock(painter_mutex);
                if (painter_ends) return;
            }
            passed = std::min(time, std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count());
            // Slow at both ends.
            const double seen = std::clamp((passed - page_start) / page_time, 0.0, 1.0);
            BLENDFUNCTION covered = blend_of(1 - seen * seen * (3 - 2 * seen));
            UpdateLayeredWindow(cover, nullptr, nullptr, nullptr, nullptr, nullptr, 0, &covered, ULW_ALPHA);
            if (moves && field.pixels) {
                const double part = movement(0.3, 0, 0.1, 1, passed / time);
                const double side = size + (goal.right - goal.left - size) * part;
                const double left = from.left + (goal.left - from.left) * part;
                const double top = from.top + (goal.top - from.top) * part;
                // The layer stands on whole pixels, and the picture in it between them.
                POINT corner{static_cast<LONG>(std::floor(left)), static_cast<LONG>(std::floor(top))};
                SIZE room{static_cast<LONG>(std::ceil(side)) + 1, static_cast<LONG>(std::ceil(side)) + 1};
                room.cx = room.cy = std::min<LONG>(room.cx, field.width);
                draw_resized(picture, size, left - corner.x, top - corner.y, side, pixels, room.cx);
                for (int y = 0; y < room.cy; ++y) std::copy_n(&pixels[static_cast<size_t>(y) * room.cx], room.cx, &field.pixels[static_cast<size_t>(y) * field.width]);
                POINT origin{};
                BLENDFUNCTION whole = blend_of(1);
                UpdateLayeredWindow(mark, nullptr, &corner, &room, field.context, &origin, 0, &whole, ULW_ALPHA);
            } else {
                UpdateLayeredWindow(mark, nullptr, nullptr, nullptr, nullptr, nullptr, 0, &covered, ULW_ALPHA);
            }
            if (passed < time) clock.wait();
        }
        PostMessageW(window.load(), cleared_message, 0, 0);
    }

    void stop_painter() {
        {
            std::lock_guard<std::mutex> lock(painter_mutex);
            painter_ends = true;
        }
        painter_wakeup.notify_all();
        if (painter.joinable()) {
            // A layer belongs to this thread, and Windows can ask it something while the painter moves that layer. So it answers as it waits.
            const HANDLE thread = painter.native_handle();
            MSG message{};
            while (MsgWaitForMultipleObjects(1, &thread, FALSE, INFINITE, QS_SENDMESSAGE) == WAIT_OBJECT_0 + 1) PeekMessageW(&message, nullptr, 0, 0, PM_NOREMOVE | PM_QS_SENDMESSAGE);
        }
        if (painter.joinable()) painter.join();
        painter_ends = page_shown = start_ends = false;
    }

    // Nothing of the start is left over the window.
    void end_pictures() {
        stop_painter();
        KillTimer(window.load(), clear_timer);
        KillTimer(window.load(), cleared_timer);
        show_page_mark(false);
        for (HWND * layer : {&mark, &cover}) {
            if (*layer) DestroyWindow(*layer);
            *layer = nullptr;
        }
    }

    // The page comes under a cover that looks like the window before it. The mark goes on over the cover.
    void cover_window() {
        const HWND hwnd = window.load();
        RECT client{};
        GetClientRect(hwnd, &client);
        if (mark && IsWindowVisible(hwnd) && !IsIconic(hwnd) && client.right > 0 && client.bottom > 0) {
            cover = create_layer(client);
            if (cover) SetWindowPos(cover, mark, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            if (cover && paint_cover()) {
                ShowWindow(cover, SW_SHOWNOACTIVATE);
                return;
            }
        }
        end_pictures();
    }

    bool paint_cover() {
        RECT client{};
        GetClientRect(window.load(), &client);
        const bitmap picture(client.right, client.bottom);
        if (!picture.pixels) return false;
        FillRect(picture.context, &client, background_brush);
        paint_early(picture.context);
        GdiFlush();
        // GDI knows nothing of transparency.
        const size_t count = static_cast<size_t>(client.right) * client.bottom;
        for (size_t index = 0; index < count; ++index) picture.pixels[index] |= 0xFF000000;
        return picture.put_on(cover);
    }

    // The page under the cover is on the screen. The start ends as soon as the mark has drawn itself.
    void clear_cover() {
        KillTimer(window.load(), clear_timer);
        if (!cover) return;
        {
            std::lock_guard<std::mutex> lock(painter_mutex);
            page_shown = true;
        }
        painter_wakeup.notify_all();
    }

    // The mark of the start stands where the page has its own, so the page shows it. The page answers when it is on the screen, and only
    // then the one of the start goes.
    void hand_over_mark() {
        if (mark_hidden) {
            SetTimer(window.load(), cleared_timer, 300, nullptr);
            show_page_mark(true);
        } else {
            end_pictures();
        }
    }

    void show_page_mark(bool answers) {
        if (!std::exchange(mark_hidden, false) || !webview) return;
        std::wstring script = L"delete document.documentElement.dataset.markComes;";
        if (answers) script += L"requestAnimationFrame(() => requestAnimationFrame(() => chrome.webview.postMessage('window:mark-shown')));";
        webview->ExecuteScript(script.c_str(), nullptr);
    }

    // Where the page draws the mark, as "left,top,right,bottom".
    void read_mark_place(const std::wstring & text) {
        RECT place{};
        if (swscanf_s(text.c_str(), L"%ld,%ld,%ld,%ld", &place.left, &place.top, &place.right, &place.bottom) != 4) place = {};
        std::lock_guard<std::mutex> lock(painter_mutex);
        mark_goal = place;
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

    static LRESULT CALLBACK maximize_proc(HWND strip, UINT message, WPARAM wparam, LPARAM lparam) {
        const HWND hwnd = GetParent(strip);
        auto * self = reinterpret_cast<implementation *>(GetWindowLongPtrW(hwnd, GWLP_USERDATA));
        switch (message) {
            case WM_NCHITTEST:
                return HTMAXBUTTON;
            case WM_NCMOUSEMOVE:
                if (self) self->hover_maximize(true);
                break;
            case WM_NCMOUSELEAVE:
                if (self) self->hover_maximize(false);
                break;
            // Windows would draw an old button of its own here until the mouse is up.
            case WM_NCLBUTTONDOWN:
            case WM_NCLBUTTONDBLCLK:
                if (self) self->maximize_pressed = true;
                return 0;
            case WM_NCLBUTTONUP:
                if (self && std::exchange(self->maximize_pressed, false)) SendMessageW(hwnd, WM_SYSCOMMAND, IsZoomed(hwnd) ? SC_RESTORE : SC_MAXIMIZE, 0);
                return 0;
            case WM_NCRBUTTONDOWN:
            case WM_NCRBUTTONUP:
                return 0;
        }
        return DefWindowProcW(strip, message, wparam, lparam);
    }

    void reveal_when_visible() {
        const HWND hwnd = window.load();
        if (!reveal_pending || !webview || !IsWindowVisible(hwnd) || IsIconic(hwnd)) return;
        std::wstring script = IsZoomed(hwnd) ? L"document.documentElement.dataset.maximized = 'true';" : L"";
        // Under the cover of the start the page is there at once. Without it the page comes by itself.
        if (cover && !less_motion()) {
            mark_hidden = true;
            script += L"document.documentElement.dataset.markComes = '';";
        }
        script += cover ? L"window.dispatchEvent(new CustomEvent('spark-edge-visible', {detail: 'covered'}));" : L"window.dispatchEvent(new CustomEvent('spark-edge-visible'));";
        if (SUCCEEDED(webview->ExecuteScript(script.c_str(), nullptr))) reveal_pending = false;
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
        const unsigned color = dark ? dark_background : light_background;
        if (background_brush && color == background) return;
        if (background_brush) DeleteObject(background_brush);
        background = color;
        background_brush = CreateSolidBrush(RGB(color >> 16 & 255, color >> 8 & 255, color & 255));
        page_background();
        place_mark();
        InvalidateRect(window.load(), nullptr, TRUE);
    }

    // What shows where the page did not draw yet, such as the new edge of a window that grows. With Mica nothing covers it.
    void page_background() {
        ComPtr<ICoreWebView2Controller2> page;
        if (!controller || FAILED(controller.As(&page))) return;
        const auto part = [&](int shift) { return static_cast<BYTE>(background >> shift & 255); };
        page->put_DefaultBackgroundColor(mica ? COREWEBVIEW2_COLOR{0, 0, 0, 0} : COREWEBVIEW2_COLOR{255, part(16), part(8), part(0)});
    }

    // The window is there at once, in its last place, while the manager and WebView2 start. Its frame is already the one that the
    // page draws, so nothing of it changes later.
    void show_early() {
        const HWND hwnd = window.load();
        early = custom_frame = true;
        SetWindowPos(hwnd, nullptr, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        const int state = restore_placement();
        start_mark();
        ShowWindow(hwnd, state);
        SetForegroundWindow(hwnd);
        UpdateWindow(hwnd);
    }

    bool waits_for_page() const { return early && !page_drawn; }

    void show_controller() {
        const HWND hwnd = window.load();
        if (controller) controller->put_IsVisible(IsWindowVisible(hwnd) && !IsIconic(hwnd));
    }

    // The page takes its place under the cover.
    void page_took_over() {
        if (!waits_for_page()) return;
        const HWND hwnd = window.load();
        KillTimer(hwnd, picture_timer);
        cover_window();
        page_drawn = true;
        theme();
        // The page says when it is on the screen. One that does not answer shows too.
        if (cover) SetTimer(hwnd, clear_timer, 1000, nullptr);
        reveal_pending = true;
        reveal_when_visible();
        resize();
        if (mica_due) backdrop(true);
        InvalidateRect(hwnd, nullptr, TRUE);
        if (controller && GetForegroundWindow() == hwnd) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }

    // The place of a window button before the page draws it: 0 closes, 1 fills the screen, 2 hides. In Hebrew they stand on the left.
    RECT button_place(int index) const {
        const HWND hwnd = window.load();
        const UINT dpi = GetDpiForWindow(hwnd);
        const int width = MulDiv(button_width, dpi, 96);
        RECT client{};
        GetClientRect(hwnd, &client);
        const int left = config.use_hebrew && config.use_hebrew() ? index * width : client.right - (index + 1) * width;
        return {left, 0, left + width, MulDiv(title_height, dpi, 96)};
    }

    int button_at(POINT point) const {
        for (int index = 0; index < 3; ++index) {
            const RECT place = button_place(index);
            if (PtInRect(&place, point)) return index;
        }
        return -1;
    }

    // The window buttons, until the page is there, and the icon in the middle when the mark cannot draw itself.
    void paint_early(HDC context) {
        const HWND hwnd = window.load();
        const UINT dpi = GetDpiForWindow(hwnd);
        RECT client{};
        GetClientRect(hwnd, &client);
        const int size = MulDiv(64, dpi, 96);
        HICON icon = nullptr;
        if (!mark && SUCCEEDED(LoadIconWithScaleDown(GetModuleHandleW(nullptr), MAKEINTRESOURCEW(101), size, size, &icon))) {
            DrawIconEx(context, (client.right - size) / 2, (client.bottom - size) / 2, icon, size, size, 0, nullptr, DI_NORMAL);
            DestroyIcon(icon);
        }
        const HFONT font = CreateFontW(-MulDiv(10, dpi, 96), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, L"Segoe MDL2 Assets");
        const HGDIOBJ previous = SelectObject(context, font);
        SetBkMode(context, TRANSPARENT);
        SetTextColor(context, background == dark_background ? RGB(0xED, 0xF0, 0xF7) : RGB(0x25, 0x2B, 0x36));
        const wchar_t * signs[] = {L"\uE8BB", IsZoomed(hwnd) ? L"\uE923" : L"\uE922", L"\uE921"};
        for (int index = 0; index < 3; ++index) {
            RECT place = button_place(index);
            DrawTextW(context, signs[index], 1, &place, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
        }
        SelectObject(context, previous);
        DeleteObject(font);
    }

    // Opens the first page when both are there: its address, and a WebView2 that can draw it.
    void go() {
        if (!page_ready || url.empty()) return;
        const HRESULT status = webview->Navigate(url.c_str());
        if (FAILED(status)) fail("startup navigation", status);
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
        mica = applied;
        page_background();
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
        // The UI has a right-click menu of its own (wave UI-8.2), so the window shows none of Edge.
        settings->put_AreDefaultContextMenusEnabled(FALSE);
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
                        if (command.rfind(maximize_at, 0) == 0) read_maximize_place(command.substr(maximize_at.size()));
                        if (command == L"window:drawn") {
                            if (waits_for_page()) {
                                page_took_over();
                            } else {
                                // It came after the time of the picture.
                                reveal_pending = true;
                                reveal_when_visible();
                            }
                        }
                        if (command.rfind(mark_at, 0) == 0) read_mark_place(command.substr(mark_at.size()));
                        if (command == L"window:shown") clear_cover();
                        if (command == L"window:mark-shown") end_pictures();
                        if (command == L"window:backdrop:mica") {
                            if (waits_for_page()) mica_due = true;
                            else backdrop(true);
                        }
                        // Settings > Appearance turned Mica off: the page paints its own background.
                        if (command == L"window:backdrop:none" && mica) backdrop(false);
                        if (command == L"window:theme:light" || command == L"window:theme:dark") {
                            page_theme = command == L"window:theme:dark" ? 1 : 0;
                            // In its first start a page says light until it reads the settings. The icon keeps the saved theme.
                            if (!waits_for_page()) theme();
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
            }
            return S_OK;
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        // A new page says again where its button is.
        result = webview->add_ContentLoading(Callback<ICoreWebView2ContentLoadingEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2ContentLoadingEventArgs *) -> HRESULT {
            if (lifetime.expired()) { return S_OK; }
            read_maximize_place({});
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
                } else if (waits_for_page()) {
                    // The page says when it has its first picture. One that never says it shows as it is.
                    SetTimer(window.load(), picture_timer, 3000, nullptr);
                } else if (!ever_ready && !early) {
                    ShowWindow(window.load(), restore_placement());
                    SetForegroundWindow(window.load());
                }
                if (!waits_for_page()) {
                    reveal_pending = true;
                    reveal_when_visible();
                }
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
                if (!url.empty()) complete(false);
                log("webview process failed; recreating once");
                PostMessageW(window.load(), recover_message, 0, 0);
            }
            return S_OK;
        }).Get(), &token);
        if (FAILED(result)) { return result; }
        resize();
        page_background();
        show_controller();
        std::wstring script = L"if (window.top === window) {window.sparkEdgeNative = true;";
        if (custom_frame) script += L" window.sparkEdgeFrame = true;";
        // The page starts light until its own code runs. The first page of a dark window is dark from its first picture.
        if (waits_for_page() && background == dark_background) {
            script += L" try { if (!sessionStorage.getItem('spark-ui.drawn')) new MutationObserver((list, own) => {"
                      L" const root = document.documentElement; if (root) { root.dataset.theme = 'dark'; own.disconnect(); }"
                      L" }).observe(document, {childList: true}); } catch {}";
        }
        script += L"}";
        return webview->AddScriptToExecuteOnDocumentCreated(script.c_str(),
            Callback<ICoreWebView2AddScriptToExecuteOnDocumentCreatedCompletedHandler>(
                [this, lifetime](HRESULT status, PCWSTR) -> HRESULT {
                    if (lifetime.expired()) { return S_OK; }
                    if (FAILED(status)) { fail("startup script", status); return S_OK; }
                    page_ready = true;
                    go();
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
        // Scroll bars that always stand in their place. The ones that float over the page cannot be dragged while they rest.
        environment_options->put_ScrollBarStyle(COREWEBVIEW2_SCROLLBAR_STYLE_DEFAULT);
        page_ready = false;
        // Before that the manager still starts, which takes as long as it takes.
        if (!url.empty()) SetTimer(window.load(), startup_timer, 20000, nullptr);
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
            case open_message: {
                {
                    std::lock_guard<std::mutex> lock(self->mutex);
                    if (!self->url.empty() || self->first_page.empty()) return 0;
                    self->url = self->first_page;
                }
                self->origin = self->url.substr(0, self->url.find(L'/', 7));
                SetTimer(hwnd, startup_timer, 20000, nullptr);
                self->go();
                return 0;
            }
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
                    if (place || !self->trusted(current)) self->webview->Navigate(target.c_str());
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
                if (self->waits_for_page()) {
                    // Until the page is there, its title bar moves the window and holds the buttons.
                    POINT point{GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
                    ScreenToClient(hwnd, &point);
                    const LRESULT place = DefWindowProcW(hwnd, message, wparam, lparam);
                    if (place != HTCLIENT || point.y >= MulDiv(title_height, GetDpiForWindow(hwnd), 96) || self->button_at(point) >= 0) return place;
                    return HTCAPTION;
                }
                break;
            case WM_LBUTTONUP:
                if (self->waits_for_page()) {
                    const int button = self->button_at({GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)});
                    if (button == 0) PostMessageW(hwnd, WM_CLOSE, 0, 0);
                    if (button == 1) PostMessageW(hwnd, WM_SYSCOMMAND, IsZoomed(hwnd) ? SC_RESTORE : SC_MAXIMIZE, 0);
                    if (button == 2) PostMessageW(hwnd, WM_SYSCOMMAND, SC_MINIMIZE, 0);
                    return 0;
                }
                break;
            case WM_PAINT:
                if (self->waits_for_page()) {
                    PAINTSTRUCT paint{};
                    self->paint_early(BeginPaint(hwnd, &paint));
                    EndPaint(hwnd, &paint);
                    return 0;
                }
                break;
            case WM_SIZE:
                if (self->waits_for_page()) {
                    InvalidateRect(hwnd, nullptr, TRUE);
                    if (wparam != SIZE_MINIMIZED) self->place_mark();
                } else if (self->cover) {
                    // While the mark is on its way, the pictures have the old size and the page is there already.
                    if (wparam == SIZE_MINIMIZED || self->start_is_ending()) self->end_pictures();
                    else self->place_mark();
                }
                self->reveal_when_visible();
                if (self->custom_frame && self->webview && self->ever_ready && wparam != SIZE_MINIMIZED) {
                    self->webview->ExecuteScript(wparam == SIZE_MAXIMIZED
                        ? L"document.documentElement.dataset.maximized = 'true'"
                        : L"delete document.documentElement.dataset.maximized", nullptr);
                }
                self->show_controller();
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
                if (self->background_brush) {
                    RECT client{};
                    GetClientRect(hwnd, &client);
                    FillRect(reinterpret_cast<HDC>(wparam), &client, self->background_brush);
                    return 1;
                }
                break;
            case WM_TIMER:
                if (wparam == startup_timer) { self->fail("startup timeout", HRESULT_FROM_WIN32(ERROR_TIMEOUT)); }
                if (wparam == picture_timer) { self->page_took_over(); }
                if (wparam == clear_timer) { self->clear_cover(); }
                if (wparam == cleared_timer) { self->end_pictures(); }
                if (wparam == away_timer) {
                    KillTimer(hwnd, away_timer);
                    // A dialog that chooses a file belongs to this window.
                    if (!self->keep_open && GetAncestor(GetForegroundWindow(), GA_ROOTOWNER) != hwnd) ShowWindow(hwnd, SW_HIDE);
                }
                return 0;
            case cleared_message:
                self->hand_over_mark();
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
                self->end_pictures();
                self->close_webview();
                DestroyWindow(hwnd);
                return 0;
            case WM_DESTROY:
                self->end_pictures();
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
        // 123 is the first WebView2 whose page can draw the frame of the window (ICoreWebView2Settings9). With an older one the
        // window waits for the page, as its frame can still change.
        const bool page_draws_frame = available && _wtoi(runtime) >= 123;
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
            definition.lpszClassName = class_name;
            RegisterClassExW(&definition);
            const HWND hwnd = CreateWindowExW(config.quick ? WS_EX_TOPMOST | WS_EX_TOOLWINDOW : 0, class_name, L"Spark Edge", config.quick ? WS_POPUP | WS_THICKFRAME : WS_OVERLAPPEDWINDOW,
                CW_USEDEFAULT, CW_USEDEFAULT, 1200, 800, nullptr, nullptr, definition.hInstance, this);
            if (hwnd) {
                if (config.quick) {
                    const DWORD round = 2;
                    set_window_attribute(33, &round, sizeof(round));   // DWMWA_WINDOW_CORNER_PREFERENCE
                } else create_strips(hwnd, definition.hInstance);
                page_theme = config.theme;
                theme();
                if (page_draws_frame && !config.quick && !stop_requested) show_early();
                initialize_webview();
                // open() may have come before the window was there
                PostMessageW(hwnd, open_message, 0, 0);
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
            UnregisterClassW(maximize_class_name, definition.hInstance);
            UnregisterClassW(picture_class_name, definition.hInstance);
        } else {
            fail("Runtime detection", FAILED(runtime_result) ? runtime_result : E_FAIL);
            log("WebView2 loader or Runtime unavailable; use browser fallback");
        }
        close_webview();
        complete(false);
        if (background_brush) { DeleteObject(background_brush); background_brush = nullptr; }
        CoUninitialize();
        if (loader) { FreeLibrary(loader); loader = nullptr; }
    }
};

desktop_window::desktop_window() : impl_(std::make_unique<implementation>()) {}
desktop_window::~desktop_window() { stop(); }

bool desktop_window::start(options config) {
    const std::string url = config.url;
    prepare(std::move(config));
    return open(url);
}

void desktop_window::prepare(options config) {
    stop();
    impl_ = std::make_unique<implementation>();
    impl_->config = std::move(config);
    impl_->thread = std::thread([this]() { impl_->run(); });
}

bool desktop_window::open(const std::string & url) {
    const std::string prefix = "http://127.0.0.1:";
    const auto end = url.find('/', prefix.size());
    const auto port = url.compare(0, prefix.size(), prefix) == 0 ? url.substr(prefix.size(), end == std::string::npos ? end : end - prefix.size()) : std::string();
    if (port.empty() || port.size() > 5 || port.find_first_not_of("0123456789") != std::string::npos || std::stoi(port) < 1 || std::stoi(port) > 65535) {
        impl_->log("invalid manager URL");
        stop();
        return false;
    }
    if (!impl_->thread.joinable()) return false;
    {
        std::lock_guard<std::mutex> lock(impl_->mutex);
        impl_->first_page.assign(url.begin(), url.end());
    }
    if (const HWND hwnd = impl_->window.load()) PostMessageW(hwnd, implementation::open_message, 0, 0);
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
    // A window that shows before its page comes to the front as well.
    const bool there = impl_->ready || (impl_->early && !impl_->initialized);
    return there && hwnd && PostMessageW(hwnd, implementation::show_message, 0, 0);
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
void desktop_window::prepare(options) {}
bool desktop_window::open(const std::string &) { return false; }
bool desktop_window::show() { return false; }
bool desktop_window::show_page(const std::string &) { return false; }
bool desktop_window::toggle() { return false; }
void desktop_window::allow_port(int) {}
void desktop_window::move_to_port(int) {}
void desktop_window::stop() {}
void * desktop_window::native_handle() const { return nullptr; }
}

#endif
