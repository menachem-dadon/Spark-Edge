// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

#include "pdf-printer.h"

#if defined(_WIN32) && defined(SPARKMOE_WEBVIEW2)

#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#include <WebView2.h>
#include <WebView2EnvironmentOptions.h>
#include <wrl.h>

#include <chrono>
#include <memory>
#include <optional>
#include <sstream>
#include <thread>

using Microsoft::WRL::Callback;
using Microsoft::WRL::ComPtr;

namespace sparkmoe {
namespace {

// A book of conversations takes minutes. A browser that hangs must still end.
constexpr auto start_limit = std::chrono::seconds(30);
constexpr auto print_limit = std::chrono::minutes(15);

using create_environment_fn = HRESULT (STDAPICALLTYPE *)(PCWSTR, PCWSTR, ICoreWebView2EnvironmentOptions *, ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler *);
using runtime_version_fn = HRESULT (STDAPICALLTYPE *)(PCWSTR, LPWSTR *);

struct printer {
    const pdf_job & job;
    std::string & error;
    std::wstring url;
    std::optional<pdf_result> result;
    bool printing = false;
    // The handlers of the browser can still run while it closes.
    std::shared_ptr<int> callbacks = std::make_shared<int>(0);
    ComPtr<ICoreWebView2Environment> environment;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> webview;

    void finish(pdf_result value) { if (!result) result = value; }

    void fail(const char * stage, HRESULT status) {
        if (result) return;
        std::ostringstream text;
        text << stage << " failed HRESULT=0x" << std::hex << static_cast<unsigned long>(status);
        error = text.str();
        finish(pdf_result::failed);
    }

    void print() {
        ComPtr<ICoreWebView2_7> printable;
        ComPtr<ICoreWebView2Environment6> maker;
        ComPtr<ICoreWebView2PrintSettings> settings;
        HRESULT status = webview.As(&printable);
        if (SUCCEEDED(status)) status = environment.As(&maker);
        if (SUCCEEDED(status)) status = maker->CreatePrintSettings(&settings);
        if (FAILED(status)) { finish(pdf_result::unavailable); return; }
        // A4, in inches. The margins and the page numbers come from the page itself (@page).
        settings->put_PageWidth(8.27);
        settings->put_PageHeight(11.69);
        settings->put_ShouldPrintBackgrounds(TRUE);
        settings->put_ShouldPrintHeaderAndFooter(FALSE);
        printing = true;
        const std::weak_ptr<int> lifetime = callbacks;
        status = printable->PrintToPdf(job.output.c_str(), settings.Get(), Callback<ICoreWebView2PrintToPdfCompletedHandler>([this, lifetime](HRESULT code, BOOL success) -> HRESULT {
            if (lifetime.expired()) return S_OK;
            if (FAILED(code) || !success) fail("print", FAILED(code) ? code : E_FAIL);
            else finish(pdf_result::done);
            return S_OK;
        }).Get());
        if (FAILED(status)) fail("print request", status);
    }

    HRESULT configure() {
        HRESULT status = controller->get_CoreWebView2(&webview);
        if (FAILED(status)) return status;
        ComPtr<ICoreWebView2Settings> settings;
        status = webview->get_Settings(&settings);
        if (FAILED(status)) return status;
        status = settings->put_IsScriptEnabled(FALSE);
        if (FAILED(status)) return status;
        settings->put_AreHostObjectsAllowed(FALSE);
        settings->put_IsWebMessageEnabled(FALSE);
        settings->put_AreDevToolsEnabled(FALSE);
        const std::weak_ptr<int> lifetime = callbacks;
        EventRegistrationToken token{};
        status = webview->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs * args) -> HRESULT {
            LPWSTR raw = nullptr;
            args->get_Uri(&raw);
            if (lifetime.expired() || !raw || url != raw) args->put_Cancel(TRUE);
            CoTaskMemFree(raw);
            return S_OK;
        }).Get(), &token);
        if (FAILED(status)) return status;
        status = webview->add_FrameNavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>([](ICoreWebView2 *, ICoreWebView2NavigationStartingEventArgs * args) -> HRESULT {
            return args->put_Cancel(TRUE);
        }).Get(), &token);
        if (FAILED(status)) return status;
        status = webview->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>([](ICoreWebView2 *, ICoreWebView2NewWindowRequestedEventArgs * args) -> HRESULT {
            return args->put_Handled(TRUE);
        }).Get(), &token);
        if (FAILED(status)) return status;
        status = webview->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2ProcessFailedEventArgs *) -> HRESULT {
            if (!lifetime.expired()) fail("browser process", E_FAIL);
            return S_OK;
        }).Get(), &token);
        if (FAILED(status)) return status;
        // The load of a page ends after its pictures arrived.
        status = webview->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>([this, lifetime](ICoreWebView2 *, ICoreWebView2NavigationCompletedEventArgs * args) -> HRESULT {
            if (lifetime.expired() || printing) return S_OK;
            BOOL success = FALSE;
            args->get_IsSuccess(&success);
            if (success) print();
            else fail("page", HRESULT_FROM_WIN32(ERROR_CONNECTION_ABORTED));
            return S_OK;
        }).Get(), &token);
        if (FAILED(status)) return status;
        const RECT bounds{0, 0, 800, 1130};
        controller->put_Bounds(bounds);
        return webview->Navigate(url.c_str());
    }

    void start(create_environment_fn create) {
        auto options = Microsoft::WRL::Make<CoreWebView2EnvironmentOptions>();
        if (!options) { fail("options", E_OUTOFMEMORY); return; }
        // The options must be those of the window, as both share one browser.
        options->put_ReleaseChannels(COREWEBVIEW2_RELEASE_CHANNELS_STABLE);
        const std::weak_ptr<int> lifetime = callbacks;
        const HRESULT status = create(nullptr, job.user_data_directory.c_str(), options.Get(),
            Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([this, lifetime](HRESULT code, ICoreWebView2Environment * created) -> HRESULT {
                if (lifetime.expired()) return S_OK;
                if (FAILED(code) || !created) { fail("environment", FAILED(code) ? code : E_FAIL); return S_OK; }
                environment = created;
                const HRESULT requested = environment->CreateCoreWebView2Controller(HWND_MESSAGE, Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>([this, lifetime](HRESULT made, ICoreWebView2Controller * value) -> HRESULT {
                    if (lifetime.expired()) {
                        if (value) value->Close();
                        return S_OK;
                    }
                    if (FAILED(made) || !value) { fail("controller", FAILED(made) ? made : E_FAIL); return S_OK; }
                    controller = value;
                    const HRESULT configured = configure();
                    if (FAILED(configured)) fail("configuration", configured);
                    return S_OK;
                }).Get());
                if (FAILED(requested)) fail("controller request", requested);
                return S_OK;
            }).Get());
        if (FAILED(status)) fail("environment request", status);
    }

    void run() {
        const HRESULT apartment = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
        if (FAILED(apartment)) { fail("COM apartment", apartment); return; }
        wchar_t executable[32768]{};
        HMODULE loader = nullptr;
        const DWORD length = GetModuleFileNameW(nullptr, executable, ARRAYSIZE(executable));
        if (length > 0 && length < ARRAYSIZE(executable)) {
            const auto path = std::filesystem::path(executable).parent_path() / L"WebView2Loader.dll";
            loader = LoadLibraryExW(path.c_str(), nullptr, LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
        }
        const auto version = loader ? reinterpret_cast<runtime_version_fn>(GetProcAddress(loader, "GetAvailableCoreWebView2BrowserVersionString")) : nullptr;
        const auto create = loader ? reinterpret_cast<create_environment_fn>(GetProcAddress(loader, "CreateCoreWebView2EnvironmentWithOptions")) : nullptr;
        LPWSTR runtime = nullptr;
        const bool available = version && create && SUCCEEDED(version(nullptr, &runtime)) && runtime && *runtime;
        CoTaskMemFree(runtime);
        if (available) {
            start(create);
            loop();
        } else {
            finish(pdf_result::unavailable);
        }
        callbacks.reset();
        webview.Reset();
        if (controller) controller->Close();
        controller.Reset();
        environment.Reset();
        // Closing the browser sends messages to this thread.
        MSG message{};
        while (PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) DispatchMessageW(&message);
        CoUninitialize();
        if (loader) FreeLibrary(loader);
    }

    void loop() {
        const auto began = std::chrono::steady_clock::now();
        while (!result) {
            if (job.cancelled && job.cancelled()) { finish(pdf_result::cancelled); return; }
            const std::chrono::steady_clock::duration limit = webview ? std::chrono::seconds(print_limit) : start_limit;
            if (std::chrono::steady_clock::now() - began > limit) {
                fail("print time", HRESULT_FROM_WIN32(ERROR_TIMEOUT));
                return;
            }
            MsgWaitForMultipleObjectsEx(0, nullptr, 100, QS_ALLINPUT, MWMO_INPUTAVAILABLE);
            MSG message{};
            while (!result && PeekMessageW(&message, nullptr, 0, 0, PM_REMOVE)) {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
    }
};

}

pdf_result print_pdf(const pdf_job & job, std::string & error) {
    std::error_code ignored;
    std::filesystem::create_directories(job.user_data_directory, ignored);
    printer worker{job, error};
    worker.url.assign(job.url.begin(), job.url.end());   // the manager's own address, ASCII only
    // The browser needs a thread with a message loop of its own.
    std::thread thread([&]() { worker.run(); });
    thread.join();
    const auto result = worker.result.value_or(pdf_result::failed);
    if (result != pdf_result::done) {
        // The browser lets go of the file a moment after it closed.
        for (int attempt = 0; attempt < 20 && std::filesystem::exists(job.output, ignored) && !std::filesystem::remove(job.output, ignored); ++attempt) Sleep(100);
    }
    return result;
}

}

#else

namespace sparkmoe {
pdf_result print_pdf(const pdf_job &, std::string &) { return pdf_result::unavailable; }
}

#endif
