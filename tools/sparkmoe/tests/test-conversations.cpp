// SPDX-License-Identifier: PolyForm-Noncommercial-1.0.0
// Required Notice: Copyright (c) 2026 SparkMoE contributors.
// The conversation store of the new UI: saving with revisions, search, the recycle bin and attached files. The prompt library, the projects and the sampling profiles too.
#include "conversations.h"
#include "projects.h"
#include "prompts.h"
#include "sampling-profiles.h"
#include <chrono>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>
#include <thread>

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

static json message(const std::string & id, const char * role, const std::string & text, const json & parent, const json & children = json::array()) {
    return {{"id", id}, {"role", role}, {"content", text}, {"parent", parent}, {"children", children}};
}

static void test_folded_search() {
    // "shalom" and "shabbat" with points: they are found without them, and the points belong to the match.
    const std::string shalom = "\xd7\xa9\xd7\x81\xd6\xb8\xd7\x9c\xd7\x95\xd6\xb9\xd7\x9d", plain = "\xd7\xa9\xd7\x9c\xd7\x95\xd7\x9d";
    CHECK(sparkmoe::fold_search(shalom) == plain);
    CHECK(sparkmoe::fold_search("ABC \xd7\x90\xd6\xbe\xd7\x91") == "abc \xd7\x90\xd6\xbe\xd7\x91"); // the hyphen (U+05BE) is text
    const auto found = sparkmoe::find_folded("Say " + shalom + "!", plain);
    CHECK(found.at == 4 && found.length == shalom.size());
    CHECK(sparkmoe::find_folded(plain, sparkmoe::fold_search(shalom)).length == plain.size());
    CHECK(!sparkmoe::find_folded("Say", "says"));
    CHECK(!sparkmoe::find_folded("Say", ""));
    CHECK(sparkmoe::find_folded("aab aAb", "ab", 3).at == 5);
}

static void test_search_results(const std::filesystem::path & folder) {
    std::filesystem::create_directories(folder);
    sparkmoe::conversation_store store(folder);
    json asked = message("q", "user", "How do I water a Fern?", nullptr, {"a1", "a2"});
    asked["extra"] = json::array({{{"type", "pdf"}, {"name", "fern-guide.pdf"}}, {{"type", "text"}, {"name", "notes.txt"}}});
    const json first = store.create({{"name", "Garden"}, {"forked_from", "source"}, {"messages", {asked, message("a1", "assistant", "A fern likes shade. FERN!", "q"), message("a2", "assistant", "Every day.", "q")}}, {"current", "a2"}});
    CHECK(store.list()["conversations"][0]["forked_from"] == "source");
    // Each message counts once, also one that is not in the shown version of the conversation.
    auto found = store.list("fern")["conversations"];
    CHECK(found.size() == 1 && found[0]["match"] == "message" && found[0]["matches"] == 2 && found[0]["message"] == "q");
    found = store.list("notes.TXT")["conversations"];
    CHECK(found.size() == 1 && found[0]["match"] == "file" && found[0]["matches"] == 1 && found[0]["snippet"] == "notes.txt");
    found = store.list("garden")["conversations"];
    CHECK(found.size() == 1 && found[0]["match"] == "name" && !found[0].contains("matches") && !found[0].contains("message"));
    // The kept texts follow every change.
    json changed = first;
    changed["name"] = "Fern care";
    changed["messages"][2]["content"] = "Water the fern on Mondays.";
    store.save(first["id"], changed, 1);
    found = store.list("fern")["conversations"];
    CHECK(found.size() == 1 && found[0]["match"] == "name" && found[0]["matches"] == 3);
    int seen = 0;
    store.each_text([&](const json & summary, const std::vector<sparkmoe::conversation_text> & texts) {
        ++seen;
        CHECK(summary["name"] == "Fern care" && texts.size() == 5 && texts[1].file && texts[1].text == "fern-guide.pdf" && texts[1].role == "user");
    });
    CHECK(seen == 1);
    store.remove(first["id"], false);
    CHECK(store.list("fern")["conversations"].empty() && store.list("mondays", true)["conversations"].size() == 1);
    store.remove(first["id"], true);
    CHECK(store.list("fern", true)["conversations"].empty());
}

static void test_recycle_bin(const std::filesystem::path & folder) {
    std::filesystem::create_directories(folder);
    sparkmoe::conversation_store store(folder);
    CHECK(!store.copy_to(folder / "copy") && !std::filesystem::exists(folder / "copy"));
    const auto add_file = [&](const std::string & name) { return store.add_attachment(name, "image/png", name)["id"].get<std::string>(); };
    const auto has_file = [&](const std::string & id) { return status_of([&] { store.read_attachment(id); }) == 0; };
    const auto document = add_file("a.pdf"), page1 = add_file("page1"), page2 = add_file("page2"), shared = add_file("shared");
    const auto with_pages = [&](const std::string & name, const json & pages) {
        json asked = message("q", "user", "?", nullptr);
        asked["extra"] = json::array({{{"type", "pdf"}, {"name", "a.pdf"}, {"attachment", document}, {"pages", pages}}});
        return store.create({{"name", name}, {"messages", {asked}}, {"current", "q"}})["id"].get<std::string>();
    };
    const auto one = with_pages("one", {page1, shared}), two = with_pages("two", {page2, shared}), three = with_pages("three", {shared});

    // The pages of a PDF file go with the last conversation that uses them, and not before it.
    store.remove(one, true);
    CHECK(!has_file(page1) && has_file(page2) && has_file(shared) && has_file(document));

    // By days: only what is there longer, and never without a number of days.
    const auto age = [&](const std::string & id, int64_t days) {
        const auto path = folder / "conversations" / "trash" / (id + ".json");
        json stored;
        std::ifstream(path) >> stored;
        stored["deleted_at"] = stored["deleted_at"].get<int64_t>() - days * 24 * 60 * 60 * 1000;
        std::ofstream(path, std::ios::trunc) << stored.dump();
    };
    store.remove(two, false);
    store.remove(three, false);
    age(two, 8);
    {
        sparkmoe::conversation_store later(folder);
        CHECK(later.list("", true)["conversations"].size() == 2);
        CHECK(later.clean_trash(0) == 0 && later.clean_trash(30) == 0);

        // The copy has the list, the recycle bin and the files, and stays as it was made.
        CHECK(later.copy_to(folder / "copy"));
        CHECK(std::filesystem::exists(folder / "copy" / "conversations" / "trash" / (two + ".json")) && std::filesystem::exists(folder / "copy" / "attachments" / page2));
        CHECK(!std::filesystem::exists(folder / "copy.partial"));

        CHECK(later.clean_trash(7) == 1);
        CHECK(later.list("", true)["conversations"].size() == 1);
        CHECK(!has_file(page2) && has_file(shared) && has_file(document));
        CHECK(later.copy_to(folder / "copy") && std::filesystem::exists(folder / "copy" / "attachments" / page2));
        // A folder that cannot be made: the caller hears about it.
        std::ofstream(folder / "file") << "x";
        bool failed = false;
        try { later.copy_to(folder / "file" / "copy"); } catch (const std::exception &) { failed = true; }
        CHECK(failed);

        const auto before = later.revision();
        CHECK(later.empty_trash() == 1 && later.revision() > before);
        CHECK(later.empty_trash() == 0);
        CHECK(!has_file(shared) && !has_file(document));
    }
}

// The lists are in the order of milliseconds, and a fast drive writes two records in one.
static void next_moment() {
    std::this_thread::sleep_for(std::chrono::milliseconds(2));
}

static void test_prompts(const std::filesystem::path & folder) {
    std::filesystem::create_directories(folder);
    const auto prompt = [](const std::string & name, const std::string & shortcut) { return json{{"name", name}, {"shortcut", shortcut}, {"kind", "writing"}, {"text", "Explain {{topic}}"}}; };
    std::string kept;
    {
        sparkmoe::prompt_store store(folder);
        CHECK(store.list()["examples"] == true && store.list()["prompts"].empty());
        const auto examples = store.add_examples({prompt("First", "first"), prompt("Second", "second")});
        CHECK(examples["examples"] == false && examples["prompts"].size() == 2 && examples["prompts"][0]["name"] == "First" && examples["prompts"][0]["example"] == true);
        // Another window with other examples changes nothing.
        CHECK(store.add_examples(json::array({prompt("Third", "third")}))["prompts"].size() == 2);

        next_moment();
        const auto mine = store.create(prompt("Mine", "\xd7\x9e\xd7\x99\xd7\x99\xd7\x9c"));
        kept = mine["id"];
        CHECK(mine["revision"] == 1 && mine["example"] == false && store.list()["prompts"].size() == 3);
        // One shortcut for one prompt, in any case and with or without points.
        CHECK(status_of([&] { store.create(prompt("Other", "FIRST")); }) == 422);
        CHECK(status_of([&] { store.save(kept, prompt("Mine", "second"), 1); }) == 422);
        CHECK(store.save(kept, prompt("Mine", "mail"), 1)["revision"] == 2);
        CHECK(status_of([&] { store.save(kept, prompt("Mine", "mail"), 1); }) == 409);
        CHECK(status_of([&] { store.save("missing", prompt("Mine", "x"), 1); }) == 404);
        for (const auto & bad : {prompt("", "x"), prompt("x", ""), prompt("x", "two words"), prompt("x", "/x"), json{{"name", "x"}, {"shortcut", "x"}, {"kind", "writing"}, {"text", " "}},
                 json{{"name", "x"}, {"shortcut", "x"}, {"kind", "other"}, {"text", "x"}}, json{{"name", 1}}, json::array()}) {
            CHECK(status_of([&] { store.create(bad); }) == 400);
        }
        // A deletion that is undone brings the prompt back to its place.
        const auto first = store.list()["prompts"][1];
        CHECK(first["name"] == "First");
        store.remove(first["id"]);
        CHECK(status_of([&] { store.remove(first["id"]); }) == 404);
        CHECK(store.create(first)["id"] == first["id"]);
        CHECK(store.list()["prompts"][1] == first);
        CHECK(status_of([&] { store.create(first); }) == 409);
        // An example that the user changed is a prompt of the user.
        CHECK(store.save(first["id"], prompt("First", "first"), 1)["example"] == false);
    }
    {
        sparkmoe::prompt_store store(folder);
        const auto listed = store.list();
        CHECK(listed["prompts"].size() == 3 && listed["examples"] == false && listed["prompts"][0]["id"] == kept && listed["prompts"][0]["revision"] == 2);
    }
    std::ofstream(folder / "prompts.json", std::ios::trunc) << "{broken";
    {
        sparkmoe::prompt_store store(folder);
        CHECK(store.list()["prompts"].empty() && store.list()["examples"] == true);
        bool found = false;
        for (const auto & entry : std::filesystem::directory_iterator(folder)) if (entry.path().filename().string().rfind("prompts.json.damaged-", 0) == 0) found = true;
        CHECK(found);
    }
}

static void test_projects(const std::filesystem::path & folder) {
    std::filesystem::create_directories(folder);
    const json file = {{"name", "notes.txt"}, {"size", 4000}, {"text", "\xd7\xa9\xd7\x9c\xd7\x95\xd7\x9d"}};
    std::string id, chat_id, binned_id;
    json kept;
    {
        sparkmoe::project_store store(folder);
        CHECK(store.list()["projects"].empty());
        const auto made = store.create({{"name", "Garden"}, {"instructions", "Answer short."}, {"model", "small"}});
        id = made["id"];
        CHECK(made["revision"] == 1 && made["files"].empty() && store.has(id) && !store.has("missing"));
        // The list tells the length of a file in characters, and only get() has its text.
        const auto with_file = store.add_file(id, file);
        CHECK(with_file["files"].size() == 1 && with_file["files"][0]["chars"] == 4 && with_file["files"][0]["size"] == 4000 && !with_file["files"][0].contains("text"));
        CHECK(store.get(id)["files"][0]["text"] == file["text"] && store.get(id)["revision"] == 2);
        // The same name is a newer version of the file, in the same place and with the same id.
        const auto file_id = with_file["files"][0]["id"];
        store.add_file(id, {{"name", "b.txt"}, {"text", "b"}});
        const auto newer = store.add_file(id, {{"name", "notes.txt"}, {"text", "new text"}});
        CHECK(newer["files"].size() == 2 && newer["files"][0]["id"] == file_id && newer["files"][0]["chars"] == 8);
        CHECK(store.remove_file(id, file_id)["files"].size() == 1);

        CHECK(status_of([&] { store.update(id, {{"name", "Old"}}, 1); }) == 409);
        const auto revision = store.list()["projects"][0]["revision"].get<int64_t>();
        const auto changed = store.update(id, {{"instructions", ""}, {"model", "other"}, {"files", json::array()}}, revision);
        CHECK(changed["name"] == "Garden" && changed["instructions"] == "" && changed["model"] == "other" && changed["files"].size() == 1);
        CHECK(status_of([&] { store.update(id, {{"name", "  "}}, revision + 1); }) == 400);
        CHECK(status_of([&] { store.update("missing", {{"name", "x"}}, 1); }) == 404);
        for (const auto & bad : {json{{"name", ""}}, json{{"instructions", "x"}}, json{{"name", 1}}, json::array(), json{{"name", "x"}, {"files", 1}}, json{{"name", "x"}, {"id", "../x"}},
                 json{{"name", "x"}, {"files", json::array({json{{"name", "empty.txt"}, {"text", " "}}})}}}) {
            CHECK(status_of([&] { store.create(bad); }) == 400);
        }
        CHECK(status_of([&] { store.add_file(id, {{"name", "x"}}); }) == 400);
        kept = store.all()[0];
        CHECK(kept["files"][0]["text"] == "b");

        // The conversations of a deleted project stay, also those in the recycle bin.
        sparkmoe::conversation_store conversations(folder);
        auto inside = chat("Fern", "How much water?");
        inside["project"] = id;
        chat_id = conversations.create(inside)["id"];
        binned_id = conversations.create(inside)["id"];
        const auto other_id = conversations.create(chat("Other", "x"))["id"].get<std::string>();
        conversations.remove(binned_id, false);
        CHECK(conversations.list("", true)["conversations"][0]["project"] == id);
        CHECK(conversations.update(other_id, {{"project", id}}, 1)["project"] == id);
        CHECK(!conversations.update(other_id, {{"project", ""}}, 2).contains("project"));
        CHECK(status_of([&] { conversations.update(other_id, {{"project", "../x"}}, 3); }) == 400);
        // Saving the messages keeps the project that the window sends.
        CHECK(conversations.save(chat_id, inside, 1)["project"] == id);
        store.remove(id);
        CHECK(status_of([&] { store.remove(id); }) == 404);
        CHECK(conversations.leave_project(id) == 2);
        CHECK(!conversations.get(chat_id).contains("project") && conversations.get(chat_id)["messages"].size() == 2);
        CHECK(!conversations.restore(binned_id).contains("project"));
        // From a backup, with its id, its times and its files.
        CHECK(store.create(kept)["id"] == id && store.get(id)["files"] == kept["files"] && store.get(id)["created_at"] == kept["created_at"]);
        CHECK(status_of([&] { store.create(kept); }) == 409);
    }
    std::ofstream(folder / "projects" / "broken.json") << "{broken";
    {
        sparkmoe::project_store store(folder);
        const auto listed = store.list()["projects"];
        CHECK(listed.size() == 1 && listed[0]["id"] == id && listed[0]["files"][0]["chars"] == 1 && !listed[0]["files"][0].contains("text"));
        CHECK(std::filesystem::exists(folder / "projects" / "broken.json"));
    }
}

static void test_sampling_profiles(const std::filesystem::path & folder) {
    std::filesystem::create_directories(folder);
    const auto profile = [](const std::string & name, const json & values) { return json{{"name", name}, {"values", values}}; };
    json exact, story;
    {
        sparkmoe::sampling_profile_store store(folder);
        CHECK(store.list()["profiles"].empty() && store.list()["models"].empty() && !std::filesystem::exists(folder / "sampling-profiles.json"));
        const auto start = store.revision();
        story = store.create(profile(" Story ", {{"temperature", 1.2f}, {"top_k", 40.0}, {"samplers", "top_k;temperature"}}));
        CHECK(story["name"] == "Story" && story["values"]["temperature"] == 1.2 && story["values"]["top_k"].is_number_integer() && story["revision"] == 1 && store.revision() == start + 1);
        exact = store.create(profile("Exact", json::object()));
        CHECK(store.list()["profiles"][0]["id"] == exact["id"]);
        // One name for one profile, in any case.
        CHECK(status_of([&] { store.create(profile("story", json::object())); }) == 422);
        CHECK(store.save(exact["id"], profile("Exact", {{"temperature", 0}}), 1)["revision"] == 2);
        CHECK(status_of([&] { store.save(exact["id"], profile("Exact", json::object()), 1); }) == 409);
        CHECK(status_of([&] { store.save("missing", profile("x", json::object()), 1); }) == 404);
        for (const auto & bad : {profile("", json::object()), profile("x", {{"temperature", -1}}), profile("x", {{"temperature", "hot"}}), profile("x", {{"top_k", 1.5}}), profile("x", {{"max_tokens", 5}}),
                 profile("x", json::array()), json{{"name", 1}}, json::array(), json{{"id", "../x"}, {"name", "x"}}}) {
            CHECK(status_of([&] { store.create(bad); }) == 400);
        }
        // A deletion that is undone brings the same profile back.
        store.remove(story["id"]);
        CHECK(status_of([&] { store.remove(story["id"]); }) == 404);
        CHECK(store.create(story) == story);
        CHECK(status_of([&] { store.create(story); }) == 409);

        // What the user changed for a model over the values of its maker, and a profile that the user made for a model.
        const auto changed = store.save_model("abc|100", {{"values", {{"top_p", 0.9}}}}, 0);
        CHECK(changed["own"] == false && changed["name"].is_null() && changed["values"]["top_p"] == 0.9);
        CHECK(status_of([&] { store.save_model("abc|100", {{"values", json::object()}}, 0); }) == 409);
        const auto own = store.save_model("abc|100", {{"own", true}, {"name", "Mine"}, {"values", {{"top_p", 0.8}}}}, changed["revision"]);
        CHECK(own["own"] == true && own["name"] == "Mine" && own["revision"] > changed["revision"]);
        CHECK(status_of([&] { store.save_model("abc|100", {{"own", true}, {"values", json::object()}}, own["revision"]); }) == 400);
        CHECK(store.save_model("abc|100", nullptr, own["revision"]).is_null() && store.list()["models"].empty());
        // An old window cannot write over a record that was removed and made again.
        const auto again = store.save_model("abc|100", {{"values", {{"min_p", 0.1}}}}, 0);
        CHECK(again["revision"] > own["revision"]);
        CHECK(store.save_model("none|1", nullptr, 0).is_null());
        CHECK(status_of([&] { store.save_model("", nullptr, 0); }) == 400);
    }
    {
        sparkmoe::sampling_profile_store store(folder);
        const auto listed = store.list();
        CHECK(listed["profiles"].size() == 2 && listed["profiles"][1] == story && listed["profiles"][0]["revision"] == 2 && listed["models"]["abc|100"]["values"]["min_p"] == 0.1);
    }
    std::ofstream(folder / "sampling-profiles.json", std::ios::trunc) << "{\"profiles\":[{\"id\":\"a\"}]}";
    {
        sparkmoe::sampling_profile_store store(folder);
        CHECK(store.list()["profiles"].empty() && store.list()["models"].empty());
        bool found = false;
        for (const auto & entry : std::filesystem::directory_iterator(folder)) if (entry.path().filename().string().rfind("sampling-profiles.json.damaged-", 0) == 0) found = true;
        CHECK(found);
    }
}

int main() {
    const auto folder = std::filesystem::temp_directory_path() / "spark-edge-test-conversations";
    std::filesystem::remove_all(folder);
    std::filesystem::create_directories(folder);
    test_folded_search();
    test_search_results(folder / "search");
    test_recycle_bin(folder / "bin");
    test_prompts(folder / "prompts");
    test_projects(folder / "projects");
    test_sampling_profiles(folder / "sampling");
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
        next_moment();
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
        // A new start reads the same conversations.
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
        CHECK(store.clean_trash(90) == 1);
        CHECK(store.list("", true)["conversations"].empty());
        CHECK(store.list()["conversations"].size() == 1);
    }
    std::filesystem::remove_all(folder);
    if (failures) std::fprintf(stderr, "%d checks failed\n", failures);
    return failures ? 1 : 0;
}
