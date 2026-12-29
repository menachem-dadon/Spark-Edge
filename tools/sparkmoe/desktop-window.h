// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#pragma once

#include <filesystem>
#include <functional>
#include <memory>
#include <string>

namespace sparkmoe {

class desktop_window {
public:
    // The color of the window until its page is there, and where the page did not draw yet: --bg of the two themes in
    // tools/spark-ui/src/lib/design-system/tokens.ts.
    static constexpr unsigned light_background = 0xF3F5F8;
    static constexpr unsigned dark_background = 0x0F1218;

    struct options {
        std::string url;
        std::filesystem::path user_data_directory;
        // The theme before the page tells its own: -1 follows Windows, 0 is light, 1 is dark.
        int theme = -1;
        // The user asked the app for less motion. The setting of Windows counts too.
        bool reduced_motion = false;
        std::function<bool()> keep_in_background;
        std::function<bool()> use_hebrew;
        std::function<bool()> has_active_requests;
        std::function<void()> request_shutdown;
        std::function<void(const std::string &)> log;
        std::function<void()> browser_fallback;
        // The window went to the notification area instead of closing.
        std::function<void()> hidden_to_tray;
        // The small window over all the other programs. It has no button on the taskbar, closing hides it, and it goes away by itself after a while.
        bool quick = false;
        // The small window asks to go on with a page, for example "/#/chat/1", in the main window.
        std::function<void(const std::string &)> open_main;
    };

    desktop_window();
    ~desktop_window();
    desktop_window(const desktop_window &) = delete;
    desktop_window & operator=(const desktop_window &) = delete;

    // Call start and stop from the owner thread. Callbacks must not join this window's thread.
    bool start(options config);
    // The same in two steps, so the user sees the window at once: prepare shows it with the mark and starts WebView2 before the
    // manager can answer, and open gives it the page and waits for it. The url of the options is not used.
    void prepare(options config);
    bool open(const std::string & url);
    bool show();
    // Shows the window with a page of the manager. For "/" an open page stays as it is, so its state is kept.
    // A route with a place in the UI, for example "/#/models", always goes there.
    bool show_page(const std::string & route);
    // The shortcut of the small window: shows it, or hides it when the user works in it.
    bool toggle();
    // The manager is about to serve another port: pages may go there already.
    void allow_port(int port);
    // The manager serves this port now. The open page goes there too.
    void move_to_port(int port);
    void stop();
    void * native_handle() const;

private:
    struct implementation;
    std::unique_ptr<implementation> impl_;
};

}
