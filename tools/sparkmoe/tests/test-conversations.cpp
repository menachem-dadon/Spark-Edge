// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The conversation store of the new UI: saving with revisions, search, the recycle bin and attached files.
#include "conversations.h"
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

static int failures = 0;

#define CHECK(condition) \
    do { if (!(condition)) { std::fprintf(stderr, "%s:%d: CHECK(%s) failed\n", __FILE__, __LINE__, #condition); ++failures; } } while (0)

using json = nlohmann::ordered_json;

// The HTTP status a call is refused with, or 0 when it works.
template <typename F> static int status_of(F && call) {
    try {
        call();
        return 0;
    } catch (const sparkmoe::conversation_error & error) {
        return error.status;
    }
}

static json chat(const std::string & name, const std::string & question, const std::string & attachment = "") {
    json user = {{"id", "m1"}, {"role", "user"}, {"content", question}, {"parent", nullptr}, {"children", {"m2"}}};
    if (!attachment.empty()) user["extra"] = json::array({{{"type", "image"}, {"name", "a.png"}, {"attachment", attachment}}});
    json answer = {{"id", "m2"}, {"role", "assistant"}, {"content", "\xd7\xaa\xd7\xa9\xd7\x95\xd7\x91\xd7\x94"}, {"parent", "m1"}, {"children", json::array()}};
    return {{"name", name}, {"messages", {user, answer}}, {"current", "m2"}};
}

int main() {
    const auto folder = std::filesystem::temp_directory_path() / "spark-edge-test-conversations";
    std::filesystem::remove_all(folder);
    std::filesystem::create_directories(folder);
    {
        sparkmoe::conversation_store store(folder);
        CHECK(store.list()["conversations"].empty());
        CHECK(store.bytes() == 0);
        const auto start = store.revision();

        const auto first = store.create(chat("\xd7\xaa\xd7\x9b\xd7\xa0\xd7\x95\xd7\x9f \xd7\x96\xd7\x99\xd7\x9b\xd7\xa8\xd7\x95\xd7\x9f", "How much memory for 32K?"));
        const auto id = first["id"].get<std::string>();
        CHECK(id.size() == 32);
        CHECK(first["revision"] == 1);
        CHECK(store.revision() > start);
        CHECK(std::filesystem::exists(folder / "conversations" / (id + ".json")));
        CHECK(store.get(id)["messages"].size() == 2);
        CHECK(store.bytes() == std::filesystem::file_size(folder / "conversations" / (id + ".json")));

        // A save with the revision the window read works once; the same revision again is refused.
        auto changed = chat("\xd7\xaa\xd7\x9b\xd7\xa0\xd7\x95\xd7\x9f \xd7\x96\xd7\x99\xd7\x9b\xd7\xa8\xd7\x95\xd7\x9f", "How much memory for 64K?");
        CHECK(store.save(id, changed, 1)["revision"] == 2);
        CHECK(status_of([&] { store.save(id, changed, 1); }) == 409);
        CHECK(store.get(id)["messages"][0]["content"] == "How much memory for 64K?");

        // Rename and pin keep the messages.
        const auto renamed = store.update(id, {{"name", "\xd7\x96\xd7\x99\xd7\x9b\xd7\xa8\xd7\x95\xd7\x9f"}, {"pinned", true}}, 2);
        CHECK(renamed["name"] == "\xd7\x96\xd7\x99\xd7\x9b\xd7\xa8\xd7\x95\xd7\x9f" && renamed["pinned"] == true && renamed["messages"] == 2);

        // Search by name, and by message text with a snippet; ASCII ignores case.
        const auto imported = store.create({{"id", "old-uuid-1"}, {"name", "Python"}, {"updated_at", 1000}, {"messages", json::array()}});
        CHECK(imported["id"] == "old-uuid-1" && imported["updated_at"] == 1000);
        CHECK(status_of([&] { store.create({{"id", "old-uuid-1"}}); }) == 409);
        auto found = store.list("64k")["conversations"];
        CHECK(found.size() == 1 && found[0]["match"] == "message" && found[0]["snippet"].get<std::string>().find("64K") != std::string::npos);
        CHECK(store.list("\xd7\x96\xd7\x99\xd7\x9b\xd7\xa8\xd7\x95\xd7\x9f")["conversations"][0]["match"] == "name");
        // Newest first.
        const auto all = store.list()["conversations"];
        CHECK(all.size() == 2 && all[0]["id"] == id && all[1]["id"] == "old-uuid-1");

        // Showing another version of an answer, or a changed setting, is saved but is not activity: the date and the place in the list stay.
        auto versions = chat("Python", "Which list is faster?");
        versions["messages"].push_back({{"id", "m3"}, {"role", "assistant"}, {"content", "Another answer"}, {"parent", "m1"}, {"children", json::array()}});
        versions["messages"][0]["children"].push_back("m3");
        const auto old = store.create([&] { auto value = versions; value["id"] = "old-uuid-2"; value["updated_at"] = 2000; return value; }());
        CHECK(old["updated_at"] == 2000);
        versions["current"] = "m3";
        const auto browsed = store.save("old-uuid-2", versions, 1);
        CHECK(browsed["updated_at"] == 2000 && browsed["revision"] == 2 && store.get("old-uuid-2")["current"] == "m3");
        versions["settings"] = {{"reasoning", "high"}};
        CHECK(store.save("old-uuid-2", versions, 2)["updated_at"] == 2000);
        CHECK(store.list()["conversations"][0]["id"] == id);
        versions["messages"].push_back({{"id", "m4"}, {"role", "user"}, {"content", "And now?"}, {"parent", "m3"}, {"children", json::array()}});
        CHECK(store.save("old-uuid-2", versions, 3)["updated_at"] > 2000);
        CHECK(store.list()["conversations"][0]["id"] == "old-uuid-2");
        store.remove("old-uuid-2", true);

        // Bad input is refused before anything is written.
        CHECK(status_of([&] { store.create({{"messages", json::array({{{"id", "../x"}, {"role", "user"}, {"content", ""}}})}}); }) == 400);
        CHECK(status_of([&] { store.create({{"messages", json::array({{{"id", "a"}, {"role", "robot"}, {"content", ""}}})}}); }) == 400);
        CHECK(status_of([&] { store.create({{"messages", json::array({{{"id", "a"}, {"role", "user"}, {"content", ""}, {"parent", "missing"}}})}}); }) == 400);
        CHECK(status_of([&] { store.create({{"current", "missing"}}); }) == 400);
        CHECK(status_of([&] { store.get("..\\config"); }) == 400);
        CHECK(status_of([&] { store.get("nothing"); }) == 404);

        // Attached files, kept while a conversation in the list or the recycle bin uses them.
        const auto file = store.add_attachment("a.png", "image/png", std::string("\x89PNG", 4));
        const auto file_id = file["id"].get<std::string>();
        CHECK(file["size"] == 4 && file["mime"] == "image/png");
        CHECK(store.read_attachment(file_id).bytes == std::string("\x89PNG", 4));
        CHECK(status_of([&] { store.add_attachment("empty.txt", "text/plain", ""); }) == 400);
        CHECK(status_of([&] { store.read_attachment("nothing"); }) == 404);
        const auto with_file = store.create(chat("\xd7\xa2\xd7\x9d \xd7\xaa\xd7\x9e\xd7\x95\xd7\xa0\xd7\x94", "\xd7\x9e\xd7\x94 \xd7\x91\xd7\xaa\xd7\x9e\xd7\x95\xd7\xa0\xd7\x94?", file_id));
        const auto with_file_id = with_file["id"].get<std::string>();

        // Delete to the recycle bin, restore, and delete for good.
        store.remove(with_file_id, false);
        CHECK(store.list()["conversations"].size() == 2);
        CHECK(store.list("", true)["conversations"].size() == 1);
        CHECK(status_of([&] { store.get(with_file_id); }) == 404);
        CHECK(store.restore(with_file_id)["name"] == "\xd7\xa2\xd7\x9d \xd7\xaa\xd7\x9e\xd7\x95\xd7\xa0\xd7\x94");
        CHECK(store.list()["conversations"].size() == 3);
        store.remove(with_file_id, true);
        CHECK(store.list("", true)["conversations"].empty());
        CHECK(status_of([&] { store.read_attachment(file_id); }) == 404);
        CHECK(status_of([&] { store.restore(with_file_id); }) == 404);
    }
    {
        // A new start reads the same conversations, and empties the recycle bin of old ones.
        sparkmoe::conversation_store store(folder);
        const auto all = store.list()["conversations"];
        CHECK(all.size() == 2);
        store.remove(all[1]["id"].get<std::string>(), false);
        const auto trashed = folder / "conversations" / "trash" / (all[1]["id"].get<std::string>() + ".json");
        auto stored = json::parse(std::ifstream(trashed));
        stored["deleted_at"] = 1;
        std::ofstream(trashed, std::ios::trunc) << stored.dump();
    }
    {
        sparkmoe::conversation_store store(folder);
        CHECK(store.list("", true)["conversations"].empty());
        CHECK(store.list()["conversations"].size() == 1);
    }
    std::filesystem::remove_all(folder);
    if (failures) std::fprintf(stderr, "%d checks failed\n", failures);
    return failures ? 1 : 0;
}
