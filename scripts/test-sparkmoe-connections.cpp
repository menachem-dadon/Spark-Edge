// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.

// Standalone harness: the target test-sparkmoe-connections, or this file with tools/sparkmoe/model-library.cpp, tools/sparkmoe/child-process.cpp and vendor/ on the include path.
#include "../tools/sparkmoe/connections.cpp"

#include <iostream>
#if defined(_WIN32)
#include <shellapi.h>
#endif

namespace {
using json = nlohmann::ordered_json;
namespace fs = std::filesystem;

void require(bool result, const char * message) {
    if (!result) { throw std::runtime_error(message); }
}

template <typename Function> void rejects(Function function, const char * message) {
    try { function(); }
    catch (const std::exception &) { return; }
    throw std::runtime_error(message);
}

std::string contents(const json & preview, const std::string & name) {
    for (const auto & file : preview.at("files")) {
        if (file.at("name") == name) { return file.at("content").get<std::string>(); }
    }
    throw std::runtime_error("Expected preview file is missing");
}

std::string code_of(const std::function<void()> & call) {
    try { call(); }
    catch (const sparkmoe::connection_error & error) { return error.code; }
    return {};
}

json read(const fs::path & path) {
    std::ifstream file(path, std::ios::binary);
    return json::parse(file);
}

void write(const fs::path & path, const std::string & text) {
    fs::create_directories(path.parent_path());
    std::ofstream(path, std::ios::binary) << text;
}

// Every folder of the user that a connector reads points to the fixtures, so the real settings of other programs are never touched.
void set_env(const char * name, const fs::path & value) {
#if defined(_WIN32)
    _wputenv_s(fs::u8path(name).c_str(), value.c_str());
#else
    setenv(name, value.c_str(), 1);
#endif
}
}

int main(int argc, char ** argv) {
    try {
        const auto root = argc > 1 ? fs::absolute(fs::u8path(argv[1])) : fs::temp_directory_path() / ("sparkmoe-connections-" + sparkmoe::unique_suffix());
        fs::create_directories(root / "project & symbols $()");
        set_env("USERPROFILE", root / "home");
        set_env("APPDATA", root / "home" / "roaming");
        set_env("LOCALAPPDATA", root / "home" / "local");
        set_env("ProgramFiles", root / "home" / "programs");
        set_env("SMARTI_DATA_DIR", root / "home" / "smarti");
        set_env("OPENCLAW_CONFIG_PATH", root / "home" / "openclaw.json");
        // An empty PATH: the agent list asks the programs it finds for their version, and the real agents of this computer
        // must never start.
        fs::create_directories(root / "path");
        set_env("PATH", root / "path");
        sparkmoe::connection_context context;
        context.data_directory = root;
        const std::string key = "sk-spark-local-testkeyneverwritten";
        context.credential = [&](const std::string &) { return key; };
        context.models = {
            {{"id", "qwen3.5-coder"}, {"display_name", "Qwen \"Coder\"\nmodel_provider = evil"}, {"favorite", true}, {"context_length", 32768}, {"supports_tools", true}},
            {{"id", "other-model"}, {"display_name", "Other"}, {"favorite", true}, {"context_length", nullptr}, {"supports_tools", nullptr}},
            {{"id", "not-favorite"}, {"favorite", false}}
        };
        auto call = [&](const std::string & action, const json & body) { return sparkmoe::connections_dispatch(action, body, context); };
        json body = {{"connector", "codex"}, {"model_id", "qwen3.5-coder"}, {"project_dir", (root / "project & symbols $()").u8string()}};
        const auto codex = call("preview", body);
        require(!fs::exists(root / "connections"), "Preview wrote persistent connection files");
        const auto toml = contents(codex, "provider.toml");
        require(toml.find("wire_api = \"responses\"") != std::string::npos, "Codex wire API is incorrect");
        require(toml.find("requires_openai_auth = false") != std::string::npos, "Codex may inherit account authentication");
        require(toml.find(key) == std::string::npos, "Provider export contains a secret");
        require(codex.at("arguments").back() == body.at("project_dir"), "Project directory arguments were modified");
        require(codex.dump().find("dangerously") == std::string::npos, "Preview weakens agent permissions");
        require(json::parse(contents(codex, "models.json")).at("models").size() == 1, "Default export includes unrelated models");

        body["include_favorites"] = true;
        body["connector"] = "opencode";
        auto preview = call("preview", body);
        const auto opencode = json::parse(contents(preview, "opencode.json"));
        const auto providers = opencode.contains("provider") ? opencode.at("provider") : opencode.at("providers");
        require(providers.at("sparkmoe").at("models").size() == 2, "Favourite export is incorrect");
        require(providers.at("sparkmoe").at("models").at("qwen3.5-coder").at("limit").at("context") == 32768, "Known context is missing");
        require(!providers.at("sparkmoe").at("models").at("other-model").contains("limit"), "Unknown context was invented");
        require(opencode.dump().find(key) == std::string::npos, "OpenCode export contains a secret");

        body["connector"] = "continue";
        preview = call("preview", body);
        const auto yaml = contents(preview, "config.yaml");
        require(yaml.find("capabilities: [tool_use]") != std::string::npos, "Continue tool support is missing");
        require(yaml.find("${{ secrets.SPARKMOE_API_KEY }}") != std::string::npos, "Continue must use a secret reference");
        require(!preview.at("launch_supported").get<bool>(), "Continue export falsely claims launch support");
        body["connector"] = "claude-code";
        rejects([&] { call("configure", body); }, "Claude Code configured without experimental opt-in");
        body["experimental"] = true;
        preview = call("preview", body);
        require(preview.at("environment").at("ANTHROPIC_CUSTOM_MODEL_OPTION") == body.at("model_id"), "Claude connector spoofs a model identity");
        require(preview.at("environment").at("ANTHROPIC_BASE_URL") == "http://127.0.0.1:7272", "Anthropic base URL is incorrect");
        require(preview.at("environment").at("ANTHROPIC_DEFAULT_SONNET_MODEL") == body.at("model_id"), "Claude Code offers a favourite with an unknown context size");
        context.models[1]["context_length"] = 65536;
        const auto offered = call("preview", body).at("environment");
        require(offered.at("ANTHROPIC_DEFAULT_SONNET_MODEL") == "other-model" && offered.at("ANTHROPIC_DEFAULT_SONNET_MODEL_NAME") == "Other", "Claude Code does not offer the favourite");
        require(offered.at("ANTHROPIC_DEFAULT_OPUS_MODEL") == body.at("model_id"), "Claude Code offers the same favourite twice");
        context.models[1]["context_length"] = nullptr;

        body["connector"] = "continue";
        const auto saved = call("configure", body);
        const auto id = saved.at("connection").at("id").get<std::string>();
        require(fs::is_regular_file(root / "connections" / id / "config.yaml"), "Connection was not saved");
        body["id"] = id;
        body["include_favorites"] = false;
        const auto updated = call("configure", body);
        require(fs::is_regular_file(fs::u8path(updated.at("backup_path").get<std::string>()) / "config.yaml"), "Update backup is missing");
        require(call("list", json::object()).at("connections").size() == 1, "Connection list is incorrect");
        const auto removed = call("remove", {{"id", id}});
        require(!fs::exists(root / "connections" / id), "Removed connection is still active");
        require(fs::is_regular_file(fs::u8path(removed.at("backup_path").get<std::string>()) / "connection.json"), "Removed connection cannot be restored");
        rejects([&] { call("remove", {{"id", "../outside"}}); }, "Path traversal was accepted");
        body.erase("id");
        body["model_id"] = "..";
        rejects([&] { call("preview", body); }, "Invalid model ID was accepted");
        body["model_id"] = "missing";
        rejects([&] { call("preview", body); }, "Missing model was accepted");
        body["model_id"] = "qwen3.5-coder";
        body["project_dir"] = "relative/path";
        rejects([&] { call("preview", body); }, "Relative project directory was accepted");
        body["project_dir"] = std::string("bad\npath");
        rejects([&] { call("preview", body); }, "Control characters in project directory were accepted");
        rejects([&] { call("preview", json::array()); }, "Non-object request was accepted");

        // SmartiAI: three values in its own settings file, and back.
        json request = {{"connector", "smartiai"}, {"model_id", "qwen3.5-coder"}};
        preview = call("preview", request);
        require(preview.at("notes").dump().find("settings-missing") != std::string::npos, "Missing SmartiAI settings are not reported");
        require(code_of([&] { call("configure", request); }) == "settings-missing", "SmartiAI was configured without its settings");
        const auto smarti = root / "home" / "smarti" / "smarti_settings.json";
        const json smarti_before = {{"api_mode", "gemini"}, {"theme", "dark"}, {"selected_local_model", ""}, {"gemini_key", "dpapi:abc"}};
        write(smarti, smarti_before.dump(4));
        preview = call("preview", request);
        require(preview.dump().find(key) == std::string::npos, "SmartiAI preview contains a secret");
        require(read(smarti) == smarti_before, "Preview changed the SmartiAI settings");
        auto connection = call("configure", request).at("connection");
        require(connection.value("project_dir", "x").empty() && !connection.contains("settings"), "SmartiAI record is incorrect");
        require(read(smarti).at("api_mode") == "local" && read(smarti).at("selected_local_model") == "qwen3.5-coder", "SmartiAI settings were not written");
        require(read(smarti).at("local_server_url") == "http://127.0.0.1:7272/connect/" + key + "/v1", "SmartiAI address is incorrect");
        require(read(smarti).at("gemini_key") == "dpapi:abc" && read(smarti).at("theme") == "dark", "Other SmartiAI settings were lost");
        require(read(smarti.parent_path() / "smarti_settings.before-spark-edge.json") == smarti_before, "SmartiAI backup is missing");
        request["model_id"] = "other-model";
        require(call("configure", request).at("connection").at("id") == connection.at("id"), "SmartiAI has two connections");
        context.api_base_url = "http://127.0.0.1:18081/v1";
        bool outdated = false;
        const auto listed = call("list", json::object());
        for (const auto & row : listed.at("connections")) { outdated = outdated || row.at("outdated").get<bool>(); }
        require(outdated, "A new port is not reported");
        context.api_base_url = "http://127.0.0.1:7272/v1";
        auto changed = read(smarti);
        changed["theme"] = "light";
        write(smarti, changed.dump(4));
        call("remove", {{"id", connection.at("id")}});
        auto expected = smarti_before;
        expected["theme"] = "light";
        require(read(smarti) == expected, "SmartiAI settings did not return");

        // OpenClaw: a provider and the default model. A file with comments is not changed.
        request = {{"connector", "openclaw"}, {"model_id", "qwen3.5-coder"}, {"include_favorites", true}};
        const auto openclaw = root / "home" / "openclaw.json";
        write(openclaw, "{ // my settings\n  agents: {} }");
        require(code_of([&] { call("configure", request); }) == "settings-unreadable", "OpenClaw settings with comments were accepted");
        const json openclaw_before = {{"gateway", {{"port", 18789}}}, {"agents", {{"defaults", {{"model", {{"primary", "openai/gpt-5"}, {"fallbacks", {"x/y"}}}}, {"models", {{"openai/gpt-5", json::object()}}}}}}}};
        write(openclaw, openclaw_before.dump(2));
        preview = call("configure", request);
        require(preview.dump().find(key) == std::string::npos, "OpenClaw answer contains a secret");
        const auto claw = read(openclaw);
        require(claw.at("models").at("mode") == "merge" && claw.at("models").at("providers").at("sparkedge").at("apiKey") == key, "OpenClaw provider is incorrect");
        require(claw.at("models").at("providers").at("sparkedge").at("models").size() == 2, "OpenClaw favourites are missing");
        require(claw.at("agents").at("defaults").at("model").at("primary") == "sparkedge/qwen3.5-coder", "OpenClaw default model is incorrect");
        require(claw.at("agents").at("defaults").at("model").at("fallbacks").size() == 1, "OpenClaw fallbacks were lost");
        require(claw.at("agents").at("defaults").at("models").contains("sparkedge/qwen3.5-coder"), "OpenClaw does not allow the model");
        call("remove", {{"id", preview.at("connection").at("id")}});
        require(read(openclaw) == openclaw_before, "OpenClaw settings did not return");

        // Extra launch arguments come after ours, and the script shows the same start.
        require(sparkmoe::split_arguments("--a \"b c\"  --d=\"e\" \\\"f") == std::vector<std::string>({"--a", "b c", "--d=e", "\"f"}), "Launch arguments are split incorrectly");
        require(code_of([&] { sparkmoe::split_arguments("\"open"); }) == "arguments-invalid", "An open quotation mark was accepted");
        require(code_of([&] { call("preview", {{"connector", "codex"}, {"model_id", "missing"}}); }) == "model-missing", "Missing model has no code");

#if defined(_WIN32)
        // npm programs: Spark Edge runs the script with node, or the native program, and not through cmd.exe.
        const auto bin = root / "npm bin";
        write(bin / "node.exe", "x");
        write(bin / "node_modules" / "tool" / "package.json", R"({"version":"4.5.6"})");
        write(bin / "node_modules" / "tool" / "cli.mjs", "x");
        write(bin / "tool.cmd", "@ECHO off\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\tool\\cli.mjs\" %*\r\n");
        const auto tool = sparkmoe::installed_program(bin / "tool.cmd");
        require(tool.version == "4.5.6" && tool.executable.filename() == "node.exe" && tool.prefix.size() == 1, "npm program is not recognized");
        write(bin / "other.cmd", "echo something else");
        require(sparkmoe::installed_program(bin / "other.cmd").executable.empty(), "An unknown script would run");
        write(root / "home" / "local" / "Programs" / "SmartiAI" / "SmartiAI.exe", "x");
        write(root / "home" / "local" / "Programs" / "SmartiAI" / "release_manifest.json", "\xEF\xBB\xBF{\"version\":\"0.87.0\"}");
        require(sparkmoe::inspect_connector("smartiai").info.at("version") == "0.87.0", "SmartiAI version is missing");
        write(root / "home" / ".vscode" / "extensions" / "continue.continue-1.3.4-win32-x64" / "package.json", R"({"publisher":"Continue","name":"continue","version":"1.3.4"})");
        require(sparkmoe::inspect_connector("continue").info.at("host") == "VS Code" && sparkmoe::inspect_connector("continue").info.at("version") == "1.3.4", "Continue extension is not found");

        const std::vector<std::wstring> arguments = {L"", L"a b", L"quote\"value", L"C:\\folder with space\\", L"amp & percent % dollar $()", L"slashes\\\\\"quote"};
        std::wstring command = L"test.exe";
        for (const auto & argument : arguments) { command += L' ' + sparkmoe::quote_argument(argument); }
        int count = 0;
        wchar_t ** parsed = CommandLineToArgvW(command.c_str(), &count);
        require(parsed && count == static_cast<int>(arguments.size()) + 1, "Windows argv count mismatch");
        for (size_t i = 0; i < arguments.size(); ++i) { require(parsed[i + 1] == arguments[i], "Windows argument quoting changed a value"); }
        LocalFree(parsed);
#endif
        for (const auto & entry : fs::recursive_directory_iterator(root / "connections")) {
            if (!entry.is_regular_file()) { continue; }
            std::ifstream file(entry.path(), std::ios::binary);
            const std::string text((std::istreambuf_iterator<char>(file)), {});
            require(text.find(key) == std::string::npos, "Saved connection contains a secret");
        }
        std::cout << "Connections config, escaping, backup, removal, validation and secret isolation checks passed.\nFixtures: " << root.u8string() << '\n';
        return 0;
    } catch (const std::exception & error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
