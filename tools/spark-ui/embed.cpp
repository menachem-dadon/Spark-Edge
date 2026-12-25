// spark-ui-embed: writes spark-ui.cpp and spark-ui.h, which keep the built files of the
// Spark Edge UI (tools/spark-ui) as C arrays, so SparkMoE can serve them.
//
// Based on the former tools/ui/embed.cpp of llama.cpp (MIT license). The names start with spark_ui_,
// so they do not clash with the UI library of llama-server.
//
// Usage:
//   spark-ui-embed <out_cpp> <out_h> [<asset_dir>]
//
// Every regular file under <asset_dir> is embedded. Its name is the path from <asset_dir>,
// with forward slashes (for example "_app/immutable/bundle.HASH.js"). Without <asset_dir>,
// or when the folder does not exist, the table is empty and SparkMoE reports that the UI is
// not part of the build.

#include <inttypes.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>

#include <algorithm>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

static const char * mime_from_ext(const std::string & name) {
    const auto dot = name.rfind('.');
    if (dot == std::string::npos) return "application/octet-stream";
    const std::string e = name.substr(dot + 1);
    if (e == "html")  return "text/html; charset=utf-8";
    if (e == "css")   return "text/css; charset=utf-8";
    if (e == "js")    return "text/javascript; charset=utf-8";
    // The PDF reader runs its worker from an .mjs file, which must be served as JavaScript.
    if (e == "mjs")   return "text/javascript; charset=utf-8";
    if (e == "json")  return "application/json";
    if (e == "svg")   return "image/svg+xml";
    if (e == "png")   return "image/png";
    if (e == "jpg" || e == "jpeg") return "image/jpeg";
    if (e == "ico")   return "image/x-icon";
    if (e == "woff2") return "font/woff2";
    if (e == "woff")  return "font/woff";
    if (e == "ttf")   return "font/ttf";
    if (e == "txt")   return "text/plain; charset=utf-8";
    return "application/octet-stream";
}

// FNV-1a. It only tells versions apart for the ETag header. It is not a security hash.
static uint64_t fnv_hash(const std::vector<unsigned char> & data) {
    uint64_t hash = 0xcbf29ce484222325ULL;
    for (unsigned char b : data) {
        hash ^= b;
        hash *= 0x100000001b3ULL;
    }
    return hash;
}

static bool read_file(const std::filesystem::path & path, std::vector<unsigned char> & out) {
    std::ifstream f(path, std::ios::binary | std::ios::ate);
    if (!f) {
        fprintf(stderr, "spark-ui-embed: cannot open %s\n", path.string().c_str());
        return false;
    }
    const auto size = f.tellg();
    if (size < 0) return false;
    f.seekg(0);
    out.resize(static_cast<size_t>(size));
    return size == 0 || static_cast<bool>(f.read(reinterpret_cast<char *>(out.data()), size));
}

static void append_bytes_hex(std::string & out, const std::vector<unsigned char> & bytes) {
    static const char hex[] = "0123456789abcdef";
    out.reserve(out.size() + bytes.size() * 5);
    for (unsigned char b : bytes) {
        out += '0';
        out += 'x';
        out += hex[b >> 4];
        out += hex[b & 0xf];
        out += ',';
    }
}

// Writes only when the content changed, so the library is compiled again only after a new UI build.
static bool write_if_different(const std::string & path, const std::string & content) {
    {
        std::ifstream f(path, std::ios::binary);
        if (f) {
            const std::string existing((std::istreambuf_iterator<char>(f)), std::istreambuf_iterator<char>());
            if (existing == content) return true;
        }
    }
    std::ofstream out(path, std::ios::binary | std::ios::trunc);
    if (!out) {
        fprintf(stderr, "spark-ui-embed: cannot write %s\n", path.c_str());
        return false;
    }
    out.write(content.data(), static_cast<std::streamsize>(content.size()));
    return out.good();
}

static std::string fmt(const char * pattern, ...) {
    char tmp[1024];
    va_list ap;
    va_start(ap, pattern);
    const int n = vsnprintf(tmp, sizeof(tmp), pattern, ap);
    va_end(ap);
    return n > 0 ? std::string(tmp, static_cast<size_t>(std::min(n, static_cast<int>(sizeof(tmp)) - 1))) : std::string();
}

// The names go into C string literals. The build output has only these characters.
static bool safe_name(const std::string & name) {
    if (name.empty() || name.size() > 512) return false;
    return std::all_of(name.begin(), name.end(), [](char c) {
        return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '.' || c == '_' || c == '-' || c == '/';
    });
}

struct asset_entry {
    std::string           name;
    std::filesystem::path path;
    size_t                size = 0;
};

int main(int argc, char ** argv) {
    if (argc < 3 || argc > 4) {
        fprintf(stderr, "usage: %s <out_cpp> <out_h> [<asset_dir>]\n", argv[0]);
        return 1;
    }
    const std::string out_cpp = argv[1];
    const std::string out_h   = argv[2];
    const std::filesystem::path dir = argc == 4 ? std::filesystem::path(argv[3]) : std::filesystem::path();

    std::vector<asset_entry> assets;
    std::error_code ec;
    if (!dir.empty() && std::filesystem::is_directory(dir, ec)) {
        for (std::filesystem::recursive_directory_iterator it(dir, ec), end; !ec && it != end; it.increment(ec)) {
            if (!it->is_regular_file()) continue;
            const std::string name = it->path().lexically_relative(dir).generic_string();
            if (!safe_name(name)) {
                fprintf(stderr, "spark-ui-embed: unexpected file name: %s\n", name.c_str());
                return 1;
            }
            assets.push_back({ name, it->path(), 0 });
        }
        if (ec) {
            fprintf(stderr, "spark-ui-embed: cannot read %s: %s\n", dir.string().c_str(), ec.message().c_str());
            return 1;
        }
        // The order of a folder listing is not fixed. Sort it for the same output on every build.
        std::sort(assets.begin(), assets.end(), [](const asset_entry & a, const asset_entry & b) { return a.name < b.name; });
        const bool has_index = std::any_of(assets.begin(), assets.end(), [](const asset_entry & a) { return a.name == "index.html"; });
        if (!assets.empty() && !has_index) {
            fprintf(stderr, "spark-ui-embed: %s has no index.html. Run npm run build in tools/spark-ui again.\n", dir.string().c_str());
            return 1;
        }
    } else if (!dir.empty()) {
        printf("spark-ui-embed: %s does not exist. SparkMoE is built without the new UI.\n", dir.string().c_str());
    }

    std::string h =
        "#pragma once\n\n"
        "#include <cstddef>\n"
        "#include <string>\n\n"
        "struct spark_ui_asset {\n"
        "    const char *          name;\n"
        "    const unsigned char * data;\n"
        "    std::size_t           size;\n"
        "    const char *          etag;\n"
        "    const char *          type;\n"
        "};\n\n"
        "// The file with this name, or nullptr.\n"
        "const spark_ui_asset * spark_ui_find_asset(const std::string & name);\n"
        "// 0 when SparkMoE was built without the new UI.\n"
        "std::size_t spark_ui_asset_count();\n";

    std::string cpp = "#include \"spark-ui.h\"\n\n";
    for (size_t i = 0; i < assets.size(); i++) {
        std::vector<unsigned char> bytes;
        if (!read_file(assets[i].path, bytes)) return 1;
        if (bytes.empty()) {
            fprintf(stderr, "spark-ui-embed: empty file: %s\n", assets[i].name.c_str());
            return 1;
        }
        cpp += fmt("static const unsigned char asset_%zu_data[] = {", i);
        append_bytes_hex(cpp, bytes);
        cpp += "};\n";
        cpp += fmt("static const char asset_%zu_etag[] = \"\\\"0x%016" PRIx64 "\\\"\";\n\n", i, fnv_hash(bytes));
        assets[i].size = bytes.size();
    }
    if (assets.empty()) {
        cpp +=
            "const spark_ui_asset * spark_ui_find_asset(const std::string &) { return nullptr; }\n"
            "std::size_t spark_ui_asset_count() { return 0; }\n";
    } else {
        cpp += "static const spark_ui_asset g_assets[] = {\n";
        for (size_t i = 0; i < assets.size(); i++) {
            cpp += fmt("    { \"%s\", asset_%zu_data, %zu, asset_%zu_etag, \"%s\" },\n",
                       assets[i].name.c_str(), i, assets[i].size, i, mime_from_ext(assets[i].name));
        }
        cpp += "};\n\n";
        cpp +=
            "const spark_ui_asset * spark_ui_find_asset(const std::string & name) {\n"
            "    for (const auto & asset : g_assets) {\n"
            "        if (name == asset.name) return &asset;\n"
            "    }\n"
            "    return nullptr;\n"
            "}\n"
            "std::size_t spark_ui_asset_count() { return sizeof(g_assets) / sizeof(g_assets[0]); }\n";
    }

    const bool ok = write_if_different(out_h, h) && write_if_different(out_cpp, cpp);
    if (ok) printf("spark-ui-embed: %zu files\n", assets.size());
    return ok ? 0 : 1;
}
