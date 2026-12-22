import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import * as courses from "../src/core/courses";
import * as db from "../src/core/db";
import { HIGHLIGHTER_FILES } from "../src/core/highlighter";
import { parseLesson } from "../src/core/models";
import { buildSharePayload, decodeCourseShareCode, encodeShareCode } from "../src/core/share";
import { fetchSharedInput } from "../src/core/share-fetch";
import { createApp, isInside, resolveHomePath } from "../src/web/app";

vi.mock("../src/core/share-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/core/share-fetch")>();
  return { ...actual, fetchSharedInput: vi.fn(actual.fetchSharedInput) };
});

const app = createApp();
const get = (path: string) => app.fetch(new Request(`http://localhost${path}`));
const postForm = (
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {},
) =>
  app.fetch(
    new Request(`http://localhost${path}`, {
      method: "POST",
      body: new URLSearchParams(fields),
      headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    }),
  );
const post = (path: string, fields: Record<string, string>) => postForm(path, fields);

beforeAll(() => {
  db.withConnection((c) => {
    db.insertLesson(
      c,
      parseLesson({
        id: "w1",
        timestamp: "2026-06-16T10:00:00Z",
        topic_id: "python",
        categories: ["python"],
        title: "Webify",
        level: "mid",
        summary: "s",
        project: "dev-coach",
        branch: "main",
        commit_hash: "abcdef1234",
      }),
    );
  });
});

describe("web app", () => {
  it("GET / lands on lessons once there is one; the setting overrides", async () => {
    const home = await get("/");
    expect(home.status).toBe(302);
    expect(home.headers.get("location")).toBe("/lessons"); // the fixture seeded w1
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", ui_home: "knowledge" });
    expect((await get("/")).headers.get("location")).toBe("/knowledge");
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", ui_home: "bogus" });
    expect((await get("/")).headers.get("location")).toBe("/lessons"); // bogus → auto
    expect(resolveHomePath("auto", false)).toBe("/knowledge");
    expect(resolveHomePath("lessons", false)).toBe("/lessons");
    expect(resolveHomePath("knowledge", true)).toBe("/knowledge");
    const settings = await (await get("/settings")).text();
    expect(settings).toContain('name="ui_home" value="auto" checked');
  });

  it("settings: 0 interactions between lessons turns the cues off, and the form says so", async () => {
    const before = db.withConnection((c) => db.getSettings(c).nudge_every);
    const page = await (await get("/settings")).text();
    expect(page).toContain("0 turns cues off: lessons only when you ask for one.");
    expect(page).not.toContain('name="nudge"');
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", nudge_every: "0" });
    expect(db.withConnection((c) => db.getSettings(c).nudge_every)).toBe(0);
    expect(await (await get("/settings")).text()).toContain(
      'name="nudge_every" min="0" max="1000" value="0"',
    );
    await post("/settings", {
      max_per_day: "2",
      min_gap_minutes: "240",
      nudge_every: String(before),
    });
    expect(db.withConnection((c) => db.getSettings(c).nudge_every)).toBe(before);
  });

  it("settings offers what lesson cues do during a course; cues continue unless asked", async () => {
    const before = await (await get("/settings")).text();
    expect(before).toContain('<option value="continue" selected>');
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", nudge_in_course: "pause" });
    expect(db.withConnection((c) => db.getSettings(c).nudge_in_course)).toBe("pause");
    expect(await (await get("/settings")).text()).toContain('<option value="pause" selected>');
    // a form without the field, or with a value nobody offers, falls back to the default
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", nudge_in_course: "bogus" });
    expect(db.withConnection((c) => db.getSettings(c).nudge_in_course)).toBe("continue");
  });

  it("settings offers the lesson card's format; teal is the default", async () => {
    const before = await (await get("/settings")).text();
    expect(before).toContain('<option value="quote-color" selected>');
    for (const name of ["boxed", "quote", "bands"])
      expect(before).toContain(`<option value="${name}" >`);
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", lesson_format: "boxed" });
    expect(db.withConnection((c) => db.getSettings(c).lesson_format)).toBe("boxed");
    expect(await (await get("/settings")).text()).toContain('<option value="boxed" selected>');
    // a form without the field, or with a name nobody offers, falls back to the default
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", lesson_format: "bogus" });
    expect(db.withConnection((c) => db.getSettings(c).lesson_format)).toBe("quote-color");
  });

  it("settings lists the languages of lessons by full name, Auto first; a value that is not a language is reported", async () => {
    const before = await (await get("/settings")).text();
    expect(before).toContain('<select id="language" name="language"');
    // one setting for lessons and courses, and the page says so
    expect(before).toMatch(/<label for="language"[^>]*>Language of lessons and courses</);
    expect(before).toContain("Any other choice puts every lesson and course in that language.");
    expect(before).toMatch(/<option value="auto" selected\s*>Auto \(default\)<\/option>/);
    // the full name only: the tag is the option's value and is never shown
    expect(before).toMatch(/<option value="it"\s*>Italian<\/option>/);
    expect(before).toMatch(/<option value="pt-BR"\s*>Portuguese \(Brazil\)<\/option>/);
    expect(before).not.toMatch(
      /<option value="[^"]+"[^>]*>\s*[a-z]{2,3}(-[A-Za-z]+)?\s*<\/option>/,
    );
    // sorted by name: "Portuguese (Brazil)" sits right after "Portuguese"
    expect(before).toMatch(/>Portuguese<\/option>\s*<option value="pt-BR"/);
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", language: "it" });
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("it");
    const saved = await (await get("/settings")).text();
    expect(saved).toMatch(/<option value="it" selected\s*>Italian<\/option>/);
    expect(saved).not.toMatch(/<option value="auto" selected/);
    // not a language: the rest of the form is saved, the language stays, and the page says so
    const refused = await post("/settings", {
      max_per_day: "3",
      min_gap_minutes: "240",
      language: "italiano",
    });
    expect(refused.headers.get("location")).toBe("/settings?invalid_language=1");
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("it");
    expect(db.withConnection((c) => db.getSettings(c).max_per_day)).toBe(3);
    expect(await (await get("/settings?invalid_language=1")).text()).toContain(
      "That is not a language tag devcoach knows",
    );
    expect(before).not.toContain("That is not a language tag");
    // a language set elsewhere that the list does not offer is shown, selected, so a save keeps it
    db.withConnection((c) => db.setSetting(c, "language", "gsw"));
    expect(await (await get("/settings")).text()).toMatch(
      /<option value="gsw" selected\s*>Swiss German<\/option>/,
    );
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", language: "gsw" });
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("gsw");
    // Auto goes back to the default (an empty value does too)
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", language: "auto" });
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("auto");
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", language: "" });
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("auto");
  });

  it("settings: a number out of its range is reported and never stored; the rest of the form is", async () => {
    const stored = () => db.withConnection((c) => db.getSettings(c));
    const good = { max_per_day: "4", min_gap_minutes: "120", nudge_every: "7" };
    const saved = { max_per_day: 4, min_gap_minutes: 120, nudge_every: 7 };
    expect((await post("/settings", good)).headers.get("location")).toBe("/settings");
    expect(stored()).toMatchObject(saved);
    for (const [key, values] of [
      ["max_per_day", ["0", "21", "-1", "abc", "", "2.5", "12abc"]],
      ["min_gap_minutes", ["-1", "1441", "abc", "", "2.5"]],
      ["nudge_every", ["-1", "1001", "abc", "", "2.5"]],
    ] as const) {
      for (const value of values) {
        const refused = await post("/settings", { ...good, ui_home: "knowledge", [key]: value });
        expect(refused.headers.get("location")).toBe(`/settings?invalid_number=${key}`);
        expect(stored(), `${key} '${value}'`).toMatchObject({ ...saved, ui_home: "knowledge" });
        await post("/settings", good);
      }
    }
    // several at once, a language too: each one is named
    const all = await post("/settings", { max_per_day: "99", nudge_every: "-5", language: "xx" });
    const location = all.headers.get("location") as string;
    expect(location).toBe(
      "/settings?invalid_number=max_per_day&invalid_number=nudge_every&invalid_language=1",
    );
    const page = await (await get(location)).text();
    expect(page).toContain("Max lessons per day takes a whole number from 1 to 20");
    expect(page).toContain("Interactions between lessons takes a whole number from 0 to 1000");
    expect(page).not.toContain("Minimum gap between lessons takes");
    expect(page).toContain("That is not a language tag devcoach knows");
    // the address is anyone's to write: a name that is not one of the three says nothing
    expect(await (await get("/settings?invalid_number=toString")).text()).not.toContain(
      "takes a whole number",
    );
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240" });
  });

  it("settings: a gap that is not on the list is listed and selected, so a save keeps it", async () => {
    const options = async () =>
      [
        ...(await (await get("/settings")).text()).matchAll(
          /<option value="(\d+)" (selected)?>([^<]*)<\/option>/g,
        ),
      ].map(([, minutes, selected, label]) => ({ minutes, selected: Boolean(selected), label }));
    db.withConnection((c) => db.setSetting(c, "min_gap_minutes", "45"));
    const own = await options();
    expect(own.filter((option) => option.selected)).toEqual([
      { minutes: "45", selected: true, label: "45 minutes" },
    ]);
    expect(own.map((option) => option.minutes).slice(0, 5)).toEqual(["0", "15", "30", "45", "60"]);
    db.withConnection((c) => db.setSetting(c, "min_gap_minutes", "240"));
    expect((await options()).filter((option) => option.selected)).toEqual([
      { minutes: "240", selected: true, label: "4 hours" },
    ]);
  });

  it("settings: the caption under the preview names the language lessons are written in", async () => {
    const caption =
      /<p id="language-caption" data-language-caption aria-live="polite"[^>]*>([^<]*)<\/p>/;
    const captionOf = async () => (await (await get("/settings")).text()).match(caption)?.[1];
    expect(await captionOf()).toBe("Written in the language you write in.");
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", language: "it" });
    expect(await captionOf()).toBe("Written in Italian.");
    // the name the list shows, not the tag
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", language: "pt-BR" });
    expect(await captionOf()).toBe("Written in Portuguese (Brazil).");
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", language: "auto" });
    // the page redraws it from the option picked, as text: the sample lesson is never translated
    const page = await (await get("/settings")).text();
    expect(page).toContain(
      '{"auto":"Written in the language you write in.","named":"Written in {name}."}',
    );
    expect(page).toContain("select.addEventListener('change'");
    expect(page).toContain("caption.textContent = select.value === 'auto'");
    expect(page).not.toContain("caption.innerHTML");
  });

  it("settings: four titled groups in one form and one save, then backup, then the notebook", async () => {
    const page = await (await get("/settings")).text();
    // source order is the order in a narrow window
    const landmarks = [
      '<h2 id="group-pacing-title"',
      '<h2 id="group-lesson-card-title"',
      '<h2 id="group-dashboard-title"',
      '<h2 id="group-sharing-title"',
      ">Save settings</button>",
      '<h2 id="backup-title"',
      ">Coaching Notebook</p>",
    ].map((mark) => page.indexOf(mark));
    expect(landmarks.every((at) => at >= 0)).toBe(true);
    expect(landmarks).toEqual([...landmarks].sort((a, b) => a - b));
    for (const [id, title] of [
      ["group-pacing", "Pacing"],
      ["group-lesson-card", "Lesson card"],
      ["group-dashboard", "Dashboard"],
      ["group-sharing", "Sharing"],
    ])
      expect(page).toMatch(new RegExp(`<h2 id="${id}-title" class="[^"]+">${title}</h2>`));
    // every setting and the one save button sit in the one form; backup and restore do not
    const start = page.indexOf('<form method="post" action="/settings"');
    const form = page.slice(start, page.indexOf("</form>", start));
    for (const name of [
      "max_per_day",
      "min_gap_minutes",
      "nudge_every",
      "nudge_scope",
      "nudge_in_course",
      "lesson_format",
      "language",
      "ui_theme",
      "ui_home",
      "share_name",
    ])
      expect(form).toContain(`name="${name}"`);
    expect(form.match(/type="submit"/g)).toHaveLength(1);
    expect(form).toContain(">Save settings</button>");
    expect(form).not.toContain("Backup");
    expect(page.match(/action="\/settings"/g)).toHaveLength(1);
  });

  it("settings previews a lesson in every format and shows the selected one", async () => {
    const page = await (await get("/settings")).text();
    expect(page).toContain(`x-data="{ format: 'quote-color' }"`);
    expect(page).toContain('x-model="format"');
    for (const name of ["quote-color", "boxed", "quote", "bands"]) {
      expect(page).toContain(`data-format-preview="${name}"`);
      expect(page).toContain(`x-show="format === '${name}'"`);
    }
    // only the selected format is visible before Alpine runs
    expect(page).toMatch(/x-show="format === 'quote-color'"\s+data-format-preview/);
    expect(page).toMatch(/x-show="format === 'boxed'" style="display:none"/);
    expect(page).toContain("Cache stampede: when every server hits the DB at once");
    expect(page).toContain("──────── 🎓 devcoach ────────");
    expect(page).toContain("Never painted.");
  });

  it("GET /knowledge renders profile and reflects added topic", async () => {
    const added = await post("/knowledge", { topic: "rust", confidence: "7", group: "Languages" });
    expect(added.status).toBe(303);
    expect(added.headers.get("location")).toBe("/knowledge");
    const r = await get("/knowledge");
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("Knowledge Map");
    expect(html).toContain("rust");
  });

  it("knowledge + group routes redirect 303", async () => {
    expect((await post("/knowledge/rust", { delta: "1" })).status).toBe(303);
    expect((await post("/knowledge/rust/group", { group: "Backend" })).status).toBe(303);
    expect((await post("/knowledge/rust/group", { group: "Other" })).status).toBe(303);
    expect((await post("/groups", { group_name: "Extra" })).status).toBe(303);
    expect((await post("/groups/Extra/delete", {})).status).toBe(303);
    expect((await post("/knowledge/rust/delete", {})).status).toBe(303);
  });

  it("GET /lessons with filters + detail + 404", async () => {
    const r = await get("/lessons?period=all&level=mid&search=Web&sort=topic_id&order=asc");
    expect(r.status).toBe(200);
    expect(await r.text()).toContain("Webify");
    const d = await get("/lessons/w1");
    expect(await d.text()).toContain("Webify");
    expect((await get("/lessons/missing")).status).toBe(404);
  });

  it("star + feedback redirect 303", async () => {
    expect((await post("/lessons/w1/star", { starred: "1", next: "/lessons" })).status).toBe(303);
    expect(
      (await post("/lessons/w1/feedback", { feedback: "bogus", next: "/lessons" })).status,
    ).toBe(400);
    expect((await post("/lessons/w1/feedback", { feedback: "understood" })).status).toBe(303);
    expect(await (await get("/lessons/w1")).text()).toContain("💡 Understood");
    expect(
      (await post("/lessons/w1/feedback", { feedback: "know", next: "//evil.com" })).status,
    ).toBe(303);
  });

  it("downloads send attachment headers", async () => {
    expect((await get("/lessons/export")).headers.get("content-disposition")).toContain(
      "devcoach-lessons.json",
    );
    expect((await get("/settings/export")).headers.get("content-type")).toBe("application/zip");
    expect((await get("/settings/notebook/download")).headers.get("content-disposition")).toContain(
      "notebook.md",
    );
  });

  it("settings page, update, notebook save", async () => {
    const settingsPage = await get("/settings");
    expect(settingsPage.status).toBe(200);
    const nav = await settingsPage.text();
    expect(nav).toContain('href="/settings" title="Settings"');
    expect(nav).toContain("<span>Settings</span>");
    expect(nav).toContain('aria-current="page"');
    expect(nav).not.toContain(">Settings</a>");
    expect(await (await get("/lessons")).text()).not.toContain('aria-current="page"');
    expect(
      (await post("/settings", { max_per_day: "5", min_gap_minutes: "120", ui_theme: "dark" }))
        .status,
    ).toBe(303);
    expect((await post("/settings/notebook", { content: "# notes" })).status).toBe(303);
    expect(await (await get("/settings?notebook_saved=1")).text()).toContain("Coaching Notebook");
  });

  it("settings stacks its paired fields in a narrow window", async () => {
    const page = await (await get("/settings")).text();
    // two rows of paired fields (lessons per day + gap, interactions + scope): one column below sm
    expect(
      page.match(/<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">/g)?.length,
    ).toBeGreaterThanOrEqual(2);
    expect(page).not.toContain('<div class="grid grid-cols-2 gap-4">');
    // side by side, a pair shares its rows: a label that wraps does not push one input below the other
    expect(page.match(/<div class="grid grid-rows-subgrid row-span-3 gap-y-0">/g)).toHaveLength(4);
  });

  it("multipart import (lessons.json + backup.zip)", async () => {
    const fd = new FormData();
    fd.append(
      "file",
      new File(
        [
          JSON.stringify([
            {
              id: "imp1",
              timestamp: "2026-06-16T10:00:00Z",
              topic_id: "go",
              categories: ["go"],
              title: "T",
              level: "mid",
              summary: "s",
            },
          ]),
        ],
        "l.json",
        { type: "application/json" },
      ),
    );
    const r = await app.fetch(
      new Request("http://localhost/lessons/import", { method: "POST", body: fd }),
    );
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toContain("imported=1");

    const zip = db.withConnection((c) => db.createBackupZip(c));
    const fd2 = new FormData();
    fd2.append("file", new File([zip], "b.zip", { type: "application/zip" }));
    const r2 = await app.fetch(
      new Request("http://localhost/settings/import", { method: "POST", body: fd2 }),
    );
    expect(r2.status).toBe(303);
  });

  it("invalid lessons import → invalid=1", async () => {
    const fd = new FormData();
    fd.append("file", new File(["not json"], "x.json", { type: "application/json" }));
    const r = await app.fetch(
      new Request("http://localhost/lessons/import", { method: "POST", body: fd }),
    );
    expect(r.headers.get("location")).toContain("invalid=1");
  });

  it("static files come from the static folder only, never from one named like it", async () => {
    const dir = join("srv", "assets", "static");
    expect(isInside(dir, join(dir, "style.css"))).toBe(true);
    expect(isInside(dir, join(dir, "vendor", "purify.min.js"))).toBe(true);
    expect(isInside(dir, join("srv", "assets", "static-old", "style.css"))).toBe(false);
    expect(isInside(dir, join("srv", "assets", "references", "app.md"))).toBe(false);
    expect(isInside(dir, dir)).toBe(false);
    // An encoded "../" reaches the handler decoded: it must not leave the folder.
    expect((await get("/static/%2e%2e%2freferences%2fapp.md")).status).toBe(404);
    expect((await get("/static/%2e%2e%2fstatic-old%2fstyle.css")).status).toBe(404);
  });

  it("static handler 404s missing files", async () => {
    expect((await get("/static/does-not-exist.css")).status).toBe(404);
    const js = await get("/static/table-resize.js");
    expect(js.status).toBe(200);
    expect(js.headers.get("content-type")).toContain("text/javascript");
    expect(await js.text()).toContain("resetLessonColumns");
  });
});

describe("web view branches (rich rendering)", () => {
  it("lesson detail: feedback + github git metadata + commit URL", async () => {
    db.withConnection((c) =>
      db.insertLesson(
        c,
        parseLesson({
          id: "g1",
          timestamp: "2026-06-16T10:00:00Z",
          topic_id: "go",
          categories: ["go", "mcp"],
          title: "GitLesson",
          level: "junior",
          summary: "# sum",
          body: "## body",
          feedback: "know",
          project: "dev-coach",
          repository: "UltimaPhoenix/dev-coach",
          repository_platform: "github",
          branch: "main",
          commit_hash: "abcdef1234567",
          folder: "/home/x",
        }),
      ),
    );
    const html = await (await get("/lessons/g1")).text();
    expect(html).toContain("I knew this");
    expect(html).toContain("github.com/UltimaPhoenix/dev-coach");
    expect(html).toContain("/commit/abcdef1234567");
    expect(html).toContain("vscode://file//home/x");
  });

  it("lessons page: full filter set renders chips + clear-all", async () => {
    const html = await (
      await get("/lessons?period=week&level=mid&category=go&search=Git&starred=1&feedback=know")
    ).text();
    expect(html).toContain("Clear all");
    expect(html).toContain("Starred");
    expect(html).toContain("Knew it");
  });

  it("lessons page: custom date range label", async () => {
    const html = await (await get("/lessons?date_from=2026-06-01&date_to=2026-06-30")).text();
    expect(html).toContain("2026-06-01 → 2026-06-30");
  });

  it("lessons page: pagination across pages", async () => {
    db.withConnection((c) => {
      for (let i = 0; i < 30; i++) {
        db.insertLesson(
          c,
          parseLesson({
            id: `pg${i}`,
            timestamp: "2026-06-16T10:00:00Z",
            topic_id: "python",
            categories: ["python"],
            title: `L${i}`,
            level: "mid",
            summary: "s",
          }),
        );
      }
    });
    const html = await (await get("/lessons?page=2")).text();
    expect(html).toContain("Page 2 of");
    expect(html).toContain("Prev");
    expect(html).toContain("Next");
  });
});

describe("web view branches — exhaustive", () => {
  it("lesson detail: gitlab / bitbucket / local platforms, senior level, dont_know, task_context", async () => {
    db.withConnection((c) => {
      const mk = (o: Record<string, unknown>) =>
        db.insertLesson(
          c,
          parseLesson({
            timestamp: "2026-06-16T10:00:00Z",
            topic_id: "t",
            categories: ["c"],
            title: String(o.id),
            level: "mid",
            summary: "s",
            body: "b",
            ...o,
          }),
        );
      mk({
        id: "gl",
        level: "senior",
        feedback: "dont_know",
        task_context: "why this",
        project: "P",
        repository: "grp/proj",
        repository_platform: "gitlab",
        branch: "dev",
        commit_hash: "deadbeef1234",
        folder: "/f",
      });
      mk({
        id: "bb",
        project: "P",
        repository: "grp/proj",
        repository_platform: "bitbucket",
        commit_hash: "cafe1234567",
      });
      mk({ id: "loc", project: "P", repository: "/Users/me/proj", repository_platform: "local" });
      mk({ id: "nometa" }); // hasMeta false
      mk({ id: "projonly", project: "OnlyProj" }); // project present, repoUrl null
    });
    const gl = await (await get("/lessons/gl")).text();
    expect(gl).toContain("/-/commit/deadbeef1234"); // gitlab commit URL form
    expect(gl).toContain("Couldn't follow"); // dont_know branch
    expect(gl).toContain("Context:"); // task_context branch
    const bb = await (await get("/lessons/bb")).text();
    expect(bb).toContain("/commits/cafe123"); // bitbucket commit URL form
    const loc = await (await get("/lessons/loc")).text();
    expect(loc).toContain("vscode://file//Users/me/proj"); // local repoUrl
    expect(await (await get("/lessons/nometa")).text()).toContain("nometa");
    expect(await (await get("/lessons/projonly")).text()).toContain("OnlyProj");
  });

  it("lessons list: project/repository/branch/commit filter chips + sort asc/desc", async () => {
    const html = await (
      await get(
        "/lessons?project=P&repository=grp/proj&branch=dev&commit=deadbeef&sort=title&order=asc",
      )
    ).text();
    expect(html).toContain("📁 P"); // project chip
    expect(html).toContain("Clear all");
    const desc = await (await get("/lessons?sort=title&order=desc")).text();
    expect(desc).toContain("Lessons"); // renders with desc sort active
  });

  it("lessons list: a filter that matches nothing names it and offers both ways out", async () => {
    const html = await (await get("/lessons?search=kafka&period=week")).text();
    const empty = html.slice(html.indexOf('id="lessons-filtered-empty"'));
    expect(empty).toContain("No lessons match");
    expect(empty).toContain("🔍 &quot;kafka&quot;</span> in <span");
    expect(empty).toContain("🕐 Last 7 days");
    // "Search all time" keeps the search and drops the period; "Clear every filter" drops both.
    expect(empty).toContain(
      'href="?period=all&amp;search=kafka&amp;sort=timestamp&amp;order=desc" class="text-accent-700',
    );
    expect(empty).toMatch(/>Search all time<\/a> · <a href="\/lessons"[^>]*>Clear every filter</);
    expect(html).not.toContain("No lessons yet"); // lessons exist: this is not the first run
    expect(html).not.toContain('id="lessons-empty"');

    // No period, no "Search all time": it would reload the same list.
    const noTime = await (await get("/lessons?search=zzz-no-such-lesson&level=senior")).text();
    expect(noTime).toContain("No lessons match");
    expect(noTime).toMatch(/&quot;zzz-no-such-lesson&quot;<\/span> and <span[^>]*>🔴 senior</);
    expect(noTime).toContain("Clear every filter");
    expect(noTime).not.toContain("Search all time");

    // Only a date range: "No lessons in …".
    const onlyTime = await (await get("/lessons?date_from=2001-01-01&date_to=2001-01-02")).text();
    expect(onlyTime).toMatch(/No lessons in <span[^>]*>📅 2001-01-01 → 2001-01-02<\/span>\./);
    expect(onlyTime).toContain(
      'href="?period=all&amp;sort=timestamp&amp;order=desc" class="text-accent-700',
    );

    // Three or more: "a, b and c"; a user's search text stays escaped.
    const many = await (await get("/lessons?search=%3Cb%3Ex&level=senior&starred=1")).text();
    expect(many).toMatch(/★ Starred<\/span>, <span[^>]*>🔍 &quot;&lt;b&gt;x&quot;<\/span> and /);
    expect(many).not.toContain("<b>x");
  });

  it("profile: low/mid/high confidence tiers + ungrouped Other section", async () => {
    await post("/knowledge", { topic: "lowconf", confidence: "2" }); // red tier, Other group
    await post("/knowledge", { topic: "midconf", confidence: "5" }); // yellow tier
    const html = await (await get("/knowledge")).text();
    expect(html).toContain("lowconf");
    expect(html).toContain("midconf");
    expect(html).toContain("Other"); // ungrouped section header
  });

  it("settings: import flash with all counters (plural, skipped, invalid, groups, notebook)", async () => {
    const html = await (
      await get("/settings?imported=2&skipped=1&invalid=1&groups=2&notebook=1")
    ).text();
    expect(html).toContain("2 lessons imported");
    expect(html).toContain("skipped");
    expect(html).toContain("rejected");
    expect(html).toContain("groups added");
    expect(html).toContain("Notebook restored");
  });

  it("settings: import flash singular with zero secondary counters", async () => {
    const html = await (await get("/settings?imported=1")).text();
    expect(html).toContain("1 lesson imported."); // singular, no extra clauses
  });

  it("profile: rate-limit denied state renders the reason", async () => {
    await post("/settings", { max_per_day: "1", min_gap_minutes: "240", ui_theme: "system" });
    const now = new Date().toISOString();
    db.withConnection((c) => {
      for (let i = 0; i < 2; i++) {
        db.insertLesson(
          c,
          parseLesson({
            id: `rl${i}`,
            timestamp: now,
            topic_id: "python",
            categories: ["python"],
            title: `RL${i}`,
            level: "mid",
            summary: "s",
          }),
        );
      }
    });
    const html = await (await get("/knowledge")).text();
    // rateLimit.allowed === false → yellow reason branch instead of "Available now"
    expect(html).not.toContain("Available now");
  });
});

describe("web lesson sharing", () => {
  const seed = (id: string, title: string) =>
    db.withConnection((c) =>
      db.insertLesson(
        c,
        parseLesson({
          id,
          timestamp: "2026-06-16T10:00:00Z",
          topic_id: "sqlite",
          categories: ["sqlite"],
          title,
          level: "mid",
          summary: "Readers never block writers.",
          body: "Body **bold**.",
          project: "proj",
          folder: "/Users/me/secret",
          repository: "local",
          repository_platform: "local",
        }),
      ),
    );

  it("share popover: fragment, text, link and .md download; folder never leaks", async () => {
    seed("sh1", "WAL mode");
    const page = await get("/lessons/sh1?share=1");
    const html = await page.text();
    expect(html).toContain('x-data="{ open: true }"');
    expect(html).toContain('id="share-payloads"');
    expect(html).toContain("devcoach:lesson:1:");
    expect(html).toContain("share.js");

    const frag = await get("/lessons/sh1/share");
    expect(frag.status).toBe(200);
    expect(await frag.text()).toContain("Copy text");

    const text = await (await get("/lessons/sh1/share?format=text")).text();
    expect(text).toContain("WAL mode");
    expect(text.trim().split("\n").at(-1)).toMatch(/^devcoach:lesson:1:/);
    const link = await (await get("/lessons/sh1/share?format=link")).text();
    expect(link).toMatch(
      /^https:\/\/ultimaphoenix\.github\.io\/dev-coach\/lesson#devcoach:lesson:1:/,
    );

    const md = await get("/lessons/sh1/share?format=md&name=Phoenix&include_context=1");
    expect(md.headers.get("content-disposition")).toBe('attachment; filename="sh1.devcoach.md"');
    const body = await md.text();
    expect(body).toContain("format: devcoach.lesson");
    expect(body).toContain('shared_by: "Phoenix"');
    expect(body).toContain("project:");
    expect(body).not.toContain("secret");
    // a GET renders with the name it carries but never persists it (only the popover POST does)
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBeNull();

    expect((await get("/lessons/nope/share")).status).toBe(404);
  });

  it("POST share re-renders the fragment; the name is persisted only on the change event (persist=1)", async () => {
    // a debounced keystroke re-renders but does not touch the setting
    const typing = await postForm("/lessons/sh1/share", { name: "Ad", include_context: "1" });
    expect(typing.status).toBe(200);
    expect(await typing.text()).toContain("Ad");
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBeNull();
    const r = await postForm("/lessons/sh1/share", {
      name: "  Ada ",
      include_context: "1",
      persist: "1",
    });
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("Ada");
    expect(html).toContain("includes project, branch and commit");
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBe("Ada");
    const anon = await (await postForm("/lessons/sh1/share", { name: "", persist: "1" })).text();
    expect(anon).toContain("Shared anonymously");
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBeNull();
    // every writer clamps to SHARE_NAME_MAX
    await postForm("/lessons/sh1/share", { name: "x".repeat(200), persist: "1" });
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toHaveLength(db.SHARE_NAME_MAX);
    await post("/settings", {
      max_per_day: "2",
      min_gap_minutes: "240",
      share_name: "y".repeat(200),
    });
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toHaveLength(db.SHARE_NAME_MAX);
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", share_name: "" });
  });

  it("share endpoint refuses cross-site requests, so another site cannot rename the sender", async () => {
    await postForm("/lessons/sh1/share", { name: "Ada", persist: "1" });
    const cross = await app.fetch(
      new Request("http://localhost/lessons/sh1/share?name=Attacker&format=text", {
        headers: { "sec-fetch-site": "cross-site" },
      }),
    );
    expect(cross.status).toBe(403);
    const crossPost = await postForm(
      "/lessons/sh1/share",
      { name: "Attacker", persist: "1" },
      { "sec-fetch-site": "cross-site" },
    );
    expect(crossPost.status).toBe(403);
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBe("Ada");
  });

  it("markdown from lessons is sanitized before it reaches innerHTML (detail, preview, settings)", async () => {
    seed("xss", "Boom");
    db.withConnection((c) => db.deleteLesson(c, "xss"));
    const stored = parseLesson({
      id: "xss",
      timestamp: "2026-06-16T10:00:00Z",
      topic_id: "sqlite",
      categories: ["sqlite"],
      title: "Boom",
      level: "mid",
      summary: "s",
      body: '<img src=x onerror="alert(1)">',
    });
    db.withConnection((c) => db.insertLesson(c, stored));
    const detail = await (await get("/lessons/xss")).text();
    expect(detail).toContain("/static/vendor/purify.min.js");
    expect(detail).toMatch(/innerHTML = DOMPurify\.sanitize\(marked\.parse\(/);
    expect(detail).not.toMatch(/innerHTML = marked\.parse\(/);
    const code = (await (await get("/lessons/xss/share?format=text")).text())
      .trim()
      .split("\n")
      .at(-1);
    const preview = await (
      await get(`/lessons/import?code=${encodeURIComponent(code ?? "")}`)
    ).text();
    expect(preview).toContain("/static/vendor/purify.min.js");
    expect(preview).toMatch(/innerHTML = DOMPurify\.sanitize\(marked\.parse\(/);
    expect(preview).not.toMatch(/innerHTML = marked\.parse\(/);
    const settings = await (await get("/settings")).text();
    expect(settings).toContain("/static/vendor/purify.min.js");
    expect(settings).not.toMatch(/innerHTML = marked\.parse\(/);
    expect((await get("/static/vendor/purify.min.js")).status).toBe(200);
  });

  it("no text of a lesson can drive htmx: no data attribute, a closed box, no other origin", async () => {
    seed("quiet", "Quiet");
    const course = db.withConnection((c) =>
      courses.createCourse(c, { title: "Quiet course", topic_id: "quiet", lesson_id: "quiet" }),
    );
    const invitation = (await (await get(`/courses/${course.id}/share?format=text`)).text())
      .trim()
      .split("\n")
      .at(-1);
    db.withConnection((c) => courses.deleteCourse(c, course.id));
    const code = (await (await get("/lessons/quiet/share?format=text")).text())
      .trim()
      .split("\n")
      .at(-1);
    const pages = {
      "/lessons/quiet": ["summary-content", "body-content"],
      [`/lessons/import?code=${encodeURIComponent(code ?? "")}`]: [
        "summary-content",
        "body-content",
      ],
      // An invitation to a course shows the lesson it starts from, which is someone else's text too.
      [`/lessons/import?code=${encodeURIComponent(invitation ?? "")}`]: [
        "summary-content",
        "body-content",
      ],
      "/settings": ["notebook-preview-settings"],
    };
    for (const [path, boxes] of Object.entries(pages)) {
      const page = await (await get(path)).text();
      const inserts = page.match(/innerHTML = DOMPurify\.sanitize\(.*$/gm) ?? [];
      expect(inserts, path).toHaveLength(boxes.length);
      for (const line of inserts) {
        expect(line).toContain("ALLOW_DATA_ATTR: false");
        expect(line).toContain("FORBID_ATTR: ['style', 'popover', 'popovertarget']");
      }
      for (const id of boxes) expect(page).toContain(`id="${id}" hx-disable`);
      const config = /<meta name="htmx-config" content='([^']+)'/.exec(page)?.[1] ?? "{}";
      expect(JSON.parse(config)).toEqual({
        selfRequestsOnly: true,
        allowEval: false,
        allowScriptTags: false,
      });
    }
    const css = await (await get("/static/style.css")).text();
    expect(css).toMatch(/\.markdown-body \{\s*contain: layout paint;/);
  });

  it("a lesson's page and the import preview load the whole highlighter, the library first", async () => {
    const stored = parseLesson({
      id: "docker",
      timestamp: "2026-06-16T10:00:00Z",
      topic_id: "docker",
      categories: ["docker"],
      title: "Layers",
      level: "mid",
      summary: "s",
      body: "```dockerfile\nFROM node:24-alpine\n```",
    });
    db.withConnection((c) => db.insertLesson(c, stored));
    const loaded = (page: string) =>
      [...page.matchAll(/<script src="\/static\/vendor\/(highlight[^"]*)"/g)].map((m) => m[1]);
    const detail = await (await get("/lessons/docker")).text();
    expect(loaded(detail)).toEqual(HIGHLIGHTER_FILES);
    expect(HIGHLIGHTER_FILES[0]).toBe("highlight.min.js");
    expect(HIGHLIGHTER_FILES).toContain("highlight.dockerfile.min.js");
    const code = (await (await get("/lessons/docker/share?format=text")).text())
      .trim()
      .split("\n")
      .at(-1);
    const preview = await (
      await get(`/lessons/import?code=${encodeURIComponent(code ?? "")}`)
    ).text();
    expect(loaded(preview)).toEqual(HIGHLIGHTER_FILES);
    for (const file of HIGHLIGHTER_FILES) {
      const served = await get(`/static/vendor/${file}`);
      expect(served.status, file).toBe(200);
      expect(served.headers.get("content-type"), file).toMatch(/javascript/);
    }
  });

  it("import from the paste box: new → detail banner, again → dup, junk → invalid", async () => {
    const text = await (await get("/lessons/sh1/share?format=text&name=Ada")).text();
    db.withConnection((c) => db.deleteLesson(c, "sh1"));

    const r = await postForm("/lessons/import", { from: "lessons", text });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/lessons/sh1?imported=1");
    const detail = await (await get("/lessons/sh1?imported=1")).text();
    expect(detail).toContain("✓ Imported “WAL mode”, shared by Ada");
    expect(detail).toContain("🤝 shared by");
    const stored = db.withConnection((c) => db.getLessonById(c, "sh1"));
    expect(stored?.imported).toBe(true);
    expect(stored?.folder).toBeNull();

    const code = text.trim().split("\n").at(-1) ?? "";
    const dup = await postForm("/lessons/import", {
      from: "lessons",
      text: `https://ultimaphoenix.github.io/dev-coach/lesson#${code}`,
    });
    expect(dup.headers.get("location")).toBe("/lessons/sh1?imported=dup");
    expect(await (await get("/lessons/sh1?imported=dup")).text()).toContain(
      "was already in your log",
    );

    const junk = await postForm("/lessons/import", { from: "lessons", text: "hello there" });
    expect(junk.headers.get("location")).toBe("/lessons?import=1&error=invalid");
    const lessons = await (await get("/lessons?import=1&error=invalid")).text();
    expect(lessons).toContain('x-data="{ open: true }"');
    expect(lessons).toContain("doesn't look like a devcoach lesson");
  });

  it("import: a dropped .devcoach.md file and a URL (fetched server-side)", async () => {
    const md = await (await get("/lessons/sh1/share?format=md")).text();
    db.withConnection((c) => db.deleteLesson(c, "sh1"));
    const fd = new FormData();
    fd.append("from", "lessons");
    fd.append("file", new File([md], "sh1.devcoach.md", { type: "text/markdown" }));
    const r = await app.fetch(
      new Request("http://localhost/lessons/import", { method: "POST", body: fd }),
    );
    expect(r.headers.get("location")).toBe("/lessons/sh1?imported=1");

    db.withConnection((c) => db.deleteLesson(c, "sh1"));
    const fetchSpy = vi.mocked(fetchSharedInput).mockResolvedValueOnce(md);
    try {
      const viaUrl = await postForm("/lessons/import", {
        from: "lessons",
        text: "https://example.com/raw/sh1.devcoach.md",
      });
      expect(viaUrl.headers.get("location")).toBe("/lessons/sh1?imported=1");
    } finally {
      fetchSpy.mockReset();
    }
  });

  it("import: a browser's untouched file input (zero-byte File) does not shadow the pasted text", async () => {
    const text = await (await get("/lessons/sh1/share?format=text")).text();
    db.withConnection((c) => db.deleteLesson(c, "sh1"));
    const fd = new FormData();
    fd.append("from", "lessons");
    fd.append("text", text);
    fd.append("file", new File([], "", { type: "application/octet-stream" }));
    const r = await app.fetch(
      new Request("http://localhost/lessons/import", { method: "POST", body: fd }),
    );
    expect(r.headers.get("location")).toBe("/lessons/sh1?imported=1");
  });

  it("import POST from another site is refused (Sec-Fetch-Site) and writes nothing", async () => {
    const text = await (await get("/lessons/sh1/share?format=text")).text();
    db.withConnection((c) => db.deleteLesson(c, "sh1"));
    const r = await postForm(
      "/lessons/import",
      { from: "lessons", text },
      { "sec-fetch-site": "cross-site" },
    );
    expect(r.status).toBe(403);
    expect(db.withConnection((c) => db.getLessonById(c, "sh1"))).toBeNull();
    // same-origin browsers and header-less clients pass
    const ok = await postForm(
      "/lessons/import",
      { from: "lessons", text },
      { "sec-fetch-site": "same-origin" },
    );
    expect(ok.headers.get("location")).toBe("/lessons/sh1?imported=1");
  });

  it("GET /lessons/import previews a code without writing; bad code → friendly error; no code → paste form", async () => {
    seed("sh2", "Preview me");
    const code =
      (await (await get("/lessons/sh2/share?format=text&name=Bo")).text())
        .trim()
        .split("\n")
        .at(-1) ?? "";
    db.withConnection((c) => db.deleteLesson(c, "sh2"));
    const r = await get(`/lessons/import?code=${encodeURIComponent(code)}`);
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain("Someone shared a lesson with you");
    expect(html).toContain("Preview me");
    expect(html).toContain("shared by <span");
    expect(html).toContain("Add to my lessons");
    expect(html).toContain("Nothing is saved until you click");
    expect(db.withConnection((c) => db.getLessonById(c, "sh2"))).toBeNull();

    const bad = await (await get("/lessons/import?code=devcoach:lesson:1:zzzz")).text();
    expect(bad).toContain("damaged or incomplete");
    const empty = await (await get("/lessons/import")).text();
    expect(empty).toContain("Import a shared lesson");
    expect(empty).toContain('id="import-form"');
  });

  it("legacy lessons.json upload from the settings page keeps its flash", async () => {
    const fd = new FormData();
    fd.append("file", new File(["nope"], "x.json", { type: "application/json" }));
    const r = await app.fetch(
      new Request("http://localhost/lessons/import", { method: "POST", body: fd }),
    );
    expect(r.headers.get("location")).toBe("/settings?imported=0&skipped=0&invalid=1");
  });

  it("settings form saves share_name; lessons page shows the ↗ share link", async () => {
    expect(
      (await post("/settings", { max_per_day: "2", min_gap_minutes: "240", share_name: " Zed " }))
        .status,
    ).toBe(303);
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBe("Zed");
    expect(await (await get("/settings")).text()).toContain('value="Zed"');
    seed("sh3", "Row share");
    const html = await (await get("/lessons?search=Row+share")).text();
    expect(html).toContain('hx-get="/lessons/sh3/share?format=panel"');
    expect(html).toContain('id="share-modal-body"');
    const panel = await (await get("/lessons/sh3/share?format=panel")).text();
    expect(panel).toContain("Row share");
    expect(panel).toContain('name="include_context"');
    expect(panel).toContain('id="share-payloads"');
    expect(html).toContain("＋ Import");
  });

  it("GET /ping answers the docs site with CORS + private-network headers", async () => {
    const r = await get("/ping");
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ ok: true });
    expect(r.headers.get("access-control-allow-origin")).toBe("https://ultimaphoenix.github.io");
    expect(r.headers.get("access-control-allow-private-network")).toBe("true");
    const pre = await app.fetch(new Request("http://localhost/ping", { method: "OPTIONS" }));
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-methods")).toContain("GET");
    // no other route is CORS-enabled
    expect((await get("/lessons")).headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("web lesson delete", () => {
  const seedDel = (id: string, title: string) =>
    db.withConnection((c) =>
      db.insertLesson(
        c,
        parseLesson({
          id,
          timestamp: "2026-06-16T10:00:00Z",
          topic_id: "python",
          categories: ["python"],
          title,
          level: "mid",
          summary: "s",
        }),
      ),
    );
  const postIds = (ids: string[], next: string, headers: Record<string, string> = {}) =>
    app.fetch(
      new Request("http://localhost/lessons/delete", {
        method: "POST",
        body: new URLSearchParams([...ids.map((id) => ["id", id]), ["next", next]]),
        headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
      }),
    );

  it("list: Select mode instead of a per-row control; detail: the ⋯ menu", async () => {
    seedDel("del1", "Doomed <lesson>");
    seedDel("del3", "Doomed too");
    const list = await (await get("/lessons?search=Doomed")).text();
    expect(list).toContain('aria-label="More actions"');
    expect(list).toContain("Delete lessons…");
    expect(list).toContain("✕ Cancel");
    expect(list).toContain("Reset column widths");
    expect(list).not.toContain("☑ Select</button>");
    expect(list).toContain('class="dc-check');
    expect(list).toContain('data-resizable="lessons"');
    expect(list).toContain("<colgroup>");
    expect(list).toContain('<col data-col="title" data-flex data-min="220" />');
    expect(list).toContain('<col data-col="date" data-min="96"');
    expect(list).toContain("table-resize.js");
    expect(list).not.toContain(">↗</a>");
    expect(list).toContain('data-id="del1"');
    expect(list).toContain('data-title="Doomed &lt;lesson&gt;"');
    expect(list).toContain('role="alertdialog"');
    expect(list).not.toContain("confirm(");
    expect(list).toContain('action="/lessons/delete"');
    expect(list).toContain("Delete selected");
    expect(list).not.toContain('hx-post="/lessons/del1/delete"');
    expect(list).not.toContain("🗑</button>");
    expect(list).toContain(
      'value="/lessons?period=all&amp;search=Doomed&amp;sort=timestamp&amp;order=desc&amp;page=1"',
    );
    const detail = await (await get("/lessons/del1")).text();
    expect(detail).toContain('aria-label="More actions"');
    expect(detail).not.toContain(">⋯</button>");
    expect(detail).toContain("Delete lesson…");
    expect(detail).toContain('name="id" value="del1"');
    expect(detail).toContain("Delete this lesson?");
    expect(detail).toContain("“Doomed &lt;lesson&gt;”");
    expect(detail).toContain('role="alertdialog"');
    expect(detail).not.toContain("confirm(");
  });

  it("POST /lessons/delete removes one or many ids and redirects to next", async () => {
    const r = await postIds(["del1", "del3", "nope"], "/lessons?search=Doomed");
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/lessons?search=Doomed");
    expect((await get("/lessons/del1")).status).toBe(404);
    expect((await get("/lessons/del3")).status).toBe(404);
    expect(await (await get("/lessons?search=Doomed")).text()).not.toContain("/lessons/del1");
    seedDel("del4", "Single");
    expect(
      (await post("/lessons/delete", { id: "del4", next: "//evil" })).headers.get("location"),
    ).toBe("/lessons");
    expect((await get("/lessons/del4")).status).toBe(404);
    // nothing to delete is not an error
    expect((await post("/lessons/delete", { next: "/lessons" })).status).toBe(303);
  });

  it("delete from another site is refused and keeps the lesson", async () => {
    seedDel("del2", "Survivor");
    const r = await postIds(["del2"], "/lessons", { "sec-fetch-site": "cross-site" });
    expect(r.status).toBe(403);
    expect(db.withConnection((c) => db.getLessonById(c, "del2"))?.title).toBe("Survivor");
    expect((await postIds(["del2"], "/lessons", { "sec-fetch-site": "same-origin" })).status).toBe(
      303,
    );
    expect(db.withConnection((c) => db.getLessonById(c, "del2"))).toBeNull();
  });
});

describe("web shared-with-me filters", () => {
  it("filters by imported / sender, renders the dropdown, chip and row badge", async () => {
    db.withConnection((c) => {
      db.insertLesson(
        c,
        parseLesson({
          id: "from-ada",
          timestamp: "2026-06-16T10:00:00Z",
          topic_id: "sql",
          categories: ["sql"],
          title: "Ada's <index> tip",
          level: "mid",
          summary: "s",
          imported: true,
          shared_by: "Ada <Lovelace>",
        }),
      );
    });
    const all = await (await get("/lessons")).text();
    expect(all).toContain('data-shared-by="Ada &lt;Lovelace&gt;"');
    expect(all).toContain("🤝 Ada &lt;Lovelace&gt;"); // row badge under the topic
    expect(all).toContain("🤝 Shared"); // neutral button label

    const theirs = await (await get("/lessons?imported=1")).text();
    expect(theirs).toContain("/lessons/from-ada");
    expect(theirs).not.toContain("/lessons/w1");
    expect(theirs).toContain("🤝 Shared with me");

    const mine = await (await get("/lessons?imported=0&search=Webify")).text();
    expect(mine).toContain("/lessons/w1");
    expect(mine).toContain("👤 My own");
    expect(await (await get("/lessons?imported=0&search=index")).text()).not.toContain(
      "/lessons/from-ada",
    );

    const byAda = await (await get("/lessons?shared_by=Ada+%3CLovelace%3E")).text();
    expect(byAda).toContain("/lessons/from-ada");
    expect(byAda).not.toContain("/lessons/w1");
    expect(byAda).toContain("🤝 from Ada &lt;Lovelace&gt;"); // label + chip
    expect(byAda).toContain("Clear all");
    // the chip's clear link drops both fields; other filters survive
    expect(byAda).toMatch(/href="\?period=all(&amp;[^"]*)?&amp;sort=timestamp&amp;order=desc"/);

    const bySearch = await (await get("/lessons?search=lovelace")).text();
    expect(bySearch).toContain("/lessons/from-ada");
    expect((await get("/lessons?shared_by=Nobody")).status).toBe(200);
    expect(await (await get("/lessons?shared_by=Nobody")).text()).toContain("No lessons match");
    db.withConnection((c) => db.deleteLesson(c, "from-ada"));
  });
});

describe("web theme", () => {
  it("every page carries the palette tokens, a toggle that shows the current scheme, no indigo", async () => {
    const page = await (await get("/lessons")).text();
    // Tailwind's gray and the accent family point at the CSS variables of style.css
    expect(page).toContain("rgb(var(--dc-' + name + '-' + n + ') / <alpha-value>)");
    expect(page).toContain("gray: scale('gray'), accent: scale('accent')");
    expect(page).not.toContain("indigo-");
    // both glyphs ship; the .dark class picks one, so the icon is right from the first paint
    expect(page).toContain('<span class="dark:hidden" aria-hidden="true">☀️</span>');
    expect(page).toContain('<span class="hidden dark:inline" aria-hidden="true">🌙</span>');
    expect(page).toContain("Dark theme — switch to light");
    expect(page).toContain("new CustomEvent('dc:theme'");
    // the toggle's choice survives an explicit setting; only saving Settings clears it
    expect(page).not.toContain("if (serverTheme !== 'system') localStorage.removeItem");
    expect(page).toContain("addEventListener('change'");
    const settings = await (await get("/settings")).text();
    expect(settings).toContain("localStorage.removeItem('theme-override')");
    const css = await (await get("/static/style.css")).text();
    expect(css).toContain("--dc-gray-950: 30 31 34");
  });
});

describe("web on a database newer than this build (read-only)", () => {
  it("pages render, /ping carries the notice, a write answers 503 with the message", async () => {
    db.withConnection((c) =>
      db.insertLesson(
        c,
        parseLesson({
          id: "ro-web",
          timestamp: "2026-01-01T00:00:00Z",
          topic_id: "python",
          categories: [],
          title: "Still readable",
          level: "mid",
          summary: "s",
        }),
      ),
    );
    const raw = db.getConnection(db.DB_PATH);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    try {
      const page = await get("/lessons/ro-web");
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("Still readable");
      const ping = (await (await get("/ping")).json()) as { compat: { message: string } };
      expect(ping.compat.message).toContain("schema v99");
      const write = await post("/lessons/ro-web/feedback", { feedback: "know" });
      expect(write.status).toBe(503);
      expect(await write.text()).toContain("older than your database");
    } finally {
      const back = db.getConnection(db.DB_PATH);
      back.exec(`PRAGMA user_version = ${db.SCHEMA_VERSION}`);
      back.close();
    }
  });
});

describe("web courses over a real socket", () => {
  it("serves each document at its own length (node-server mutates plain header objects)", async () => {
    const { startUi } = await import("../src/web/app");
    const one = db.withConnection((c) =>
      courses.createCourse(c, { title: "Short doc", topic_id: "node", prerequisites: [] }),
    );
    const two = db.withConnection((c) =>
      courses.createCourse(c, { title: "Long doc", topic_id: "node", prerequisites: [] }),
    );
    writeFileSync(courses.documentPath(one.id), '<section id="step-1">short → ✓</section>');
    writeFileSync(
      courses.documentPath(two.id),
      `<section id="step-1">${"long — ✗ ".repeat(400)}</section>`,
    );
    const server = startUi(0, { handleSignals: false });
    try {
      await new Promise<void>((r) => server.once("listening", () => r()));
      const port = (server.address() as { port: number }).port;
      const url = (id: string) => `http://127.0.0.1:${port}/courses/${id}/index.html`;
      const first = await (await fetch(url(one.id))).text();
      const second = await (await fetch(url(two.id))).text();
      expect(first).toContain("short → ✓");
      expect(first.trim().endsWith("</script>")).toBe(true);
      expect(second).toContain("</section>");
      expect(second.trim().endsWith("</script>")).toBe(true); // not cut to the first one's length
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      db.withConnection((c) => {
        courses.deleteCourse(c, one.id);
        courses.deleteCourse(c, two.id);
      });
    }
  });
});

describe("web course highlighting", () => {
  const CODE = '<pre><code class="language-js">const a = 1;</code></pre>';
  const count = (text: string, needle: string) => text.split(needle).length - 1;

  it("serves one highlighter: the document's own, or the fallback for a document without one", async () => {
    const course = db.withConnection((c) =>
      courses.createCourse(c, { title: "Highlight me", topic_id: "js" }),
    );
    try {
      // a document written before the highlighter existed: highlighted on the way out only
      const legacy = `<!doctype html><section id="step-1">${CODE}</section>`;
      writeFileSync(courses.documentPath(course.id), legacy);
      const served = await (await get(`/courses/${course.id}/index.html`)).text();
      expect(count(served, "hljs.highlightElement")).toBe(1);
      expect(served).toContain("Copyright (c) 2006, Ivan Sagalaev");
      expect(readFileSync(courses.documentPath(course.id), "utf8")).toBe(legacy);

      // a document that carries its own block: nothing is added twice
      writeFileSync(
        courses.documentPath(course.id),
        `${legacy}<script data-devcoach="highlighter"></script>`,
      );
      db.withConnection((c) =>
        courses.addStep(c, course.id, { title: "One", kind: "example", anchor: "step-1" }),
      );
      const own = await (await get(`/courses/${course.id}/index.html`)).text();
      expect(count(own, "hljs.highlightElement")).toBe(1);
      expect(own).toContain('setAttribute("data-embedded", "1")');
    } finally {
      db.withConnection((c) => courses.deleteCourse(c, course.id));
    }
  });
});

describe("web courses", () => {
  it("lists, shows the sandboxed document, tracks progress, deletes", async () => {
    const empty = await (await get("/courses")).text();
    expect(empty).toContain("No courses yet");
    expect(empty).toContain('href="/courses"'); // nav entry
    const course = db.withConnection((c) =>
      courses.createCourse(c, {
        title: "From sums to powers",
        topic_id: "python",
        goal: "Read 2³",
        lesson_id: "w1",
        prerequisites: [
          { concept: "powers", known: false },
          { concept: "sums", known: true },
        ],
      }),
    );
    // no document yet → 404 on the frame route; a recent course is being written, and the page
    // looks again by itself
    expect((await get(`/courses/${course.id}/index.html`)).status).toBe(404);
    const looksAgain = "setTimeout(() => location.reload()";
    const writing = await (await get(`/courses/${course.id}`)).text();
    expect(writing).toContain("Your agent is writing this course");
    expect(writing).toContain(looksAgain);
    const writingList = await (await get("/courses")).text();
    expect(writingList).toContain("being written");
    expect(writingList).toContain(looksAgain);
    // half an hour later nobody is writing it any more: say what to do, and stop looking
    const created = (at: string) =>
      db.withConnection((c) =>
        c.prepare("UPDATE courses SET created_at = ? WHERE id = ?").run(at, course.id),
      );
    created(new Date(Date.now() - 31 * 60_000).toISOString());
    const left = await (await get(`/courses/${course.id}`)).text();
    expect(left).toContain("The course was never finished");
    expect(left).not.toContain(looksAgain);
    expect(await (await get("/courses")).text()).toContain("not finished");
    created(course.created_at);
    writeFileSync(
      courses.documentPath(course.id),
      '<!doctype html><section id="step-1">one → ✓</section><section id="step-2">two — ✗</section>',
    );
    db.withConnection((c) => {
      courses.addStep(c, course.id, { title: "Sums", kind: "concept", anchor: "step-1" });
      courses.addStep(c, course.id, { title: "Powers", kind: "check", anchor: "step-2" });
    });

    const list = await (await get("/courses")).text();
    expect(list).not.toContain(looksAgain); // written: the page stands still
    expect(list).toContain("From sums to powers");
    expect(list).toContain("0/2");
    expect(list).toContain("Webify"); // seeded-from lesson title
    // Below sm the table is a list: the header hides, each row wraps, the title is never clamped.
    expect(list).toContain('<table class="block sm:table');
    expect(list).toContain('<thead class="hidden sm:table-header-group">');
    expect(list).toMatch(/<tr class="flex flex-wrap[^"]*sm:table-row/);
    expect(list).toMatch(/class="[^"]*sm:line-clamp-2">From sums to powers</);
    // A course seeded from no lesson: the same block, without the "from …" line.
    const bare = db.withConnection((c) =>
      courses.createCourse(c, { title: "Reading a flame graph", topic_id: "profiling" }),
    );
    const bareRow = (await (await get("/courses")).text())
      .split("Reading a flame graph")[1]
      ?.split("</tr>")[0];
    expect(bareRow).toBeDefined();
    expect(bareRow).not.toContain("from <a");
    db.withConnection((c) => courses.deleteCourse(c, bare.id));

    const detail = await (await get(`/courses/${course.id}`)).text();
    expect(detail).toContain(`src="/courses/${course.id}/index.html#step-1"`);
    expect(detail).toContain('sandbox="allow-scripts allow-forms"');
    expect(detail).toContain('id="course-frame"');
    expect(detail).toContain('scrolling="no"'); // the page scrolls, never the frame
    expect(detail).not.toContain("h-[75vh]");
    expect(detail).toContain('<script src="/static/course-viewer.js"></script>');
    expect(detail).toContain('data-anchor="step-2"');
    expect(detail).toContain("✗ powers");
    expect(detail).toContain("✓ sums");
    expect(detail).toContain("Delete course…");

    const doc = await get(`/courses/${course.id}/index.html`);
    expect(doc.status).toBe(200);
    expect(doc.headers.get("content-security-policy")).toContain("sandbox allow-scripts");
    expect(doc.headers.get("content-security-policy")).toContain("form-action 'none'");
    expect(doc.headers.get("content-security-policy")).toContain("'unsafe-eval'");
    expect(doc.headers.get("x-content-type-options")).toBe("nosniff");
    expect(doc.headers.get("referrer-policy")).toBe("no-referrer");
    const docText = await doc.text();
    expect(docText).toContain("<section");
    expect(docText).toContain("two — ✗"); // multi-byte content survives Content-Length
    // the resize bridge is appended on the way out, never written to the file
    expect(docText).toContain('setAttribute("data-embedded", "1")');
    // …and it takes the theme from the dashboard, and the neutrals of its palette
    expect(docText).toContain('"devcoach:theme"');
    expect(docText).toContain(':root[data-embedded][data-theme="dark"]{--bg:#1e1f22');
    expect(docText).toContain(":root[data-embedded] .theme-switch{display:none}");
    const viewer = await (await get("/static/course-viewer.js")).text();
    expect(viewer).toContain('type: "devcoach:theme"');
    expect(viewer).toContain('addEventListener("dc:theme", sendTheme)');
    expect(docText.trim().endsWith("</script>")).toBe(true);
    expect(readFileSync(courses.documentPath(course.id), "utf8")).not.toContain("data-embedded");
    expect(docText).not.toContain("hljs"); // no code in this document: no highlighter served
    expect((await get("/static/course-viewer.js")).status).toBe(200);
    expect((await get("/courses/../etc/index.html")).status).toBe(404);

    // the seed lesson links to its course
    expect(await (await get("/lessons/w1")).text()).toContain("🎓 Course · 0/2");

    const bad = await post(`/courses/${course.id}/steps/1`, { status: "bogus" });
    expect(bad.status).toBe(400);
    const done = await post(`/courses/${course.id}/steps/1`, { status: "done" });
    expect(done.status).toBe(303);
    expect(done.headers.get("location")).toBe(`/courses/${course.id}`);
    expect((await post(`/courses/${course.id}/steps/9`, { status: "done" })).status).toBe(404);
    const after = await (await get(`/courses/${course.id}?step=2`)).text();
    expect(after).toContain("1/2 steps");
    expect(after).toContain(`#step-2"`);
    expect(after).not.toContain("You set this course aside");
    expect(after).toContain("data-step-actions");

    // Set aside: kept as it was left, read but not ticked off, and one button takes it back up
    db.withConnection((c) => courses.setCourseStatus(c, course.id, "abandoned"));
    const aside = await (await get(`/courses/${course.id}`)).text();
    expect(aside).toContain("You set this course aside.");
    expect(aside).toContain("Your steps are as you left them, 1 of 2 done.");
    expect(aside).toContain("Resume it to go on from step 2 · Powers.");
    expect(aside).toContain(`action="/courses/${course.id}/resume"`);
    expect(aside).not.toContain("data-step-actions");
    expect(aside).toContain('id="course-frame"'); // still readable
    const resumed = await post(`/courses/${course.id}/resume`, {});
    expect(resumed.status).toBe(303);
    expect(resumed.headers.get("location")).toBe(`/courses/${course.id}`);
    expect(db.withConnection((c) => courses.getCourse(c, course.id))?.status).toBe("active");
    const back = await (await get(`/courses/${course.id}`)).text();
    expect(back).not.toContain("You set this course aside");
    expect(back).toContain(`#step-2"`); // it opens on the first step not done
    expect((await post("/courses/no-such-course/resume", {})).status).toBe(404);

    const cross = await postForm(
      "/courses/delete",
      { id: course.id },
      { "sec-fetch-site": "cross-site" },
    );
    expect(cross.status).toBe(403);
    expect(existsSync(courses.courseDir(course.id))).toBe(true);
    const del = await post("/courses/delete", { id: course.id });
    expect(del.headers.get("location")).toBe("/courses");
    expect(existsSync(courses.courseDir(course.id))).toBe(false);
    expect((await get(`/courses/${course.id}`)).status).toBe(404);
  });
});

describe("web request guard: another site or another host name changes nothing", () => {
  const DOCS = "https://ultimaphoenix.github.io"; // the share page; any script on it in Chrome
  const at = (path: string, init: RequestInit = {}, host = "127.0.0.1:7860") =>
    app.fetch(new Request(`http://${host}${path}`, init));
  const notebook = () =>
    existsSync(db.LEARNING_STATE_PATH) ? readFileSync(db.LEARNING_STATE_PATH, "utf8") : "";
  const writeRoutes = app.routes.filter(
    (r) => !["ALL", "GET", "HEAD", "OPTIONS"].includes(r.method),
  );

  it("refuses every write route when another site starts it, the docs share page included", async () => {
    expect(writeRoutes.map((r) => r.path)).toEqual(
      expect.arrayContaining(["/settings", "/settings/notebook", "/settings/import", "/shutdown"]),
    );
    writeFileSync(db.LEARNING_STATE_PATH, "# My notebook\n");
    const settings = db.withConnection((c) => db.getSettings(c));
    for (const route of writeRoutes) {
      const path = route.path.replace(/:\w+/g, "x");
      for (const site of ["cross-site", "same-site"]) {
        const res = await at(path, {
          method: route.method,
          headers: {
            "sec-fetch-site": site,
            origin: DOCS,
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "content=Written+by+another+site&max_per_day=99&nudge_every=0&topic=pwned",
        });
        expect(res.status, `${route.method} ${route.path} from ${site}`).toBe(403);
      }
    }
    expect(notebook()).toBe("# My notebook\n");
    expect(db.withConnection((c) => db.getSettings(c))).toEqual(settings);
    expect(db.withConnection((c) => db.getKnowledgeEntries(c)).map((e) => e.topic)).not.toContain(
      "pwned",
    );
  });

  it("lets the share page do what it does: the /ping probe, its preflight, the import preview", async () => {
    const fromDocs = { "sec-fetch-site": "cross-site", origin: DOCS };
    const ping = await at("/ping", { headers: fromDocs });
    expect(ping.status).toBe(200);
    expect(ping.headers.get("access-control-allow-origin")).toBe(DOCS);
    const preflight = await at("/ping", {
      method: "OPTIONS",
      headers: {
        ...fromDocs,
        "access-control-request-method": "GET",
        "access-control-request-private-network": "true",
      },
    });
    expect(preflight.status).toBe(204);

    const lesson = parseLesson({
      id: "guard-shared",
      timestamp: "2026-10-30T10:00:00Z",
      topic_id: "http",
      categories: ["security"],
      title: "Sec-Fetch-Site names who started a request",
      level: "mid",
      summary: "Browsers say which site sent a request; a local server can believe them.",
    });
    const code = encodeShareCode(
      buildSharePayload(lesson, { includeContext: false, sharedBy: "Grace" }),
    );
    // "＋ Import into my devcoach" is a top-level link from the docs site: a cross-site navigation
    const preview = await at(`/lessons/import?code=${encodeURIComponent(code)}`, {
      headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" },
    });
    expect(preview.status).toBe(200);
    expect(await preview.text()).toContain("Add to my lessons");
    // "Add to my lessons" is the dashboard's own form: same-origin, saved
    const add = await at("/lessons/import", {
      method: "POST",
      headers: {
        "sec-fetch-site": "same-origin",
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ text: code }),
    });
    expect(add.status).toBe(303);
    expect(add.headers.get("location")).toBe("/lessons/guard-shared?imported=1");
    db.withConnection((c) => db.deleteLesson(c, "guard-shared"));
  });

  it("refuses a request addressed to any other host name (DNS rebinding), reads included", async () => {
    for (const host of ["rebind.example:7860", "attacker.test", "127.0.0.1.nip.io:7860"]) {
      expect((await at("/settings/export", {}, host)).status, host).toBe(403);
      expect((await at("/settings/notebook/download", {}, host)).status, host).toBe(403);
      const write = await at(
        "/settings/notebook",
        {
          method: "POST",
          headers: {
            "sec-fetch-site": "same-origin",
            "content-type": "application/x-www-form-urlencoded",
          },
          body: "content=rebound",
        },
        host,
      );
      expect(write.status, host).toBe(403);
    }
    expect(notebook()).not.toContain("rebound");
    for (const host of [
      "127.0.0.1:7860",
      "localhost:7860",
      "localhost",
      "[::1]:7860",
      "LOCALHOST:7860",
    ]) {
      expect((await at("/ping", {}, host)).status, host).toBe(200);
    }
  });

  it("a real server judges the Host header the browser sent", async () => {
    const { startUi } = await import("../src/web/app");
    const server = startUi(0, { handleSignals: false });
    try {
      await new Promise<void>((r) => server.once("listening", () => r()));
      const port = (server.address() as { port: number }).port;
      const status = (host: string) =>
        new Promise<number>((resolve, reject) => {
          const req = request(
            { host: "127.0.0.1", port, path: "/ping", headers: { host }, agent: false },
            (res) => {
              res.resume();
              resolve(res.statusCode ?? 0);
            },
          );
          req.on("error", reject);
          req.end();
        });
      expect(await status(`rebind.example:${port}`)).toBe(403);
      expect(await status(`127.0.0.1:${port}`)).toBe(200);
      expect(await status(`localhost:${port}`)).toBe(200);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});

describe("web course sharing: an invitation, never the course", () => {
  const setUp = () =>
    db.withConnection((c) => {
      db.insertLesson(
        c,
        parseLesson({
          id: "inv-seed",
          timestamp: "2026-06-16T10:00:00Z",
          topic_id: "redis",
          categories: ["redis"],
          title: "Cache stampede",
          level: "mid",
          summary: "Many readers miss at once.",
          body: "Jitter **the** TTL.",
          project: "secret-project",
          folder: "/Users/me/secret",
          feedback: "dont_know",
        }),
      );
      const course = courses.createCourse(c, {
        title: "Invited stampede",
        topic_id: "redis",
        goal: "Flatten the spike.",
        lesson_id: "inv-seed",
        prerequisites: [{ concept: "thundering herd", known: false }],
      });
      writeFileSync(courses.documentPath(course.id), '<section id="step-1">secret step</section>');
      courses.addStep(c, course.id, { title: "Secret step", kind: "concept", anchor: "step-1" });
      return course.id;
    });

  let id = "";
  beforeAll(() => {
    id = setUp();
  });

  it("the course page has a share popover; text and link carry the invitation only", async () => {
    const page = await (await get(`/courses/${id}?share=1`)).text();
    expect(page).toContain("↗ Share");
    expect(page).toContain('x-data="{ open: true }"');
    expect(page).toContain("Share this course");
    expect(page).toContain("Include the lesson it started from");
    expect(page).toContain("/static/share.js");
    expect(page).toContain("devcoach:course:1:");

    const text = await (await get(`/courses/${id}/share?format=text&name=Ada`)).text();
    const code = text.trim().split("\n").at(-1) ?? "";
    expect(code).toMatch(/^devcoach:course:1:/);
    const invitation = decodeCourseShareCode(code);
    expect(invitation.course).toEqual({
      title: "Invited stampede",
      topic_id: "redis",
      goal: "Flatten the spike.",
    });
    expect(invitation.lesson?.lesson.title).toBe("Cache stampede");
    expect(invitation.shared_by).toBe("Ada");
    const json = JSON.stringify(invitation);
    for (const secret of [
      "thundering herd",
      "Secret step",
      "step-1",
      "secret-project",
      "/Users/me",
      "dont_know",
    ]) {
      expect(json).not.toContain(secret);
    }
    const link = await (await get(`/courses/${id}/share?format=link&include_lesson=0`)).text();
    expect(link).toMatch(
      /^https:\/\/ultimaphoenix\.github\.io\/dev-coach\/lesson#devcoach:course:1:/,
    );
    expect(decodeCourseShareCode(link.split("#")[1] ?? "").lesson).toBeNull();

    const frag = await (await get(`/courses/${id}/share`)).text();
    expect(frag).toContain('id="share-payloads"');
    expect(frag).toContain("and the lesson it started from");
    // the popover's form: an unchecked box posts nothing, so the lesson stays home
    const without = await (await postForm(`/courses/${id}/share`, { name: "Ada" })).text();
    expect(without).not.toContain("and the lesson it started from");
    const withIt = await (
      await postForm(`/courses/${id}/share`, { name: "Ada", include_lesson: "1", persist: "1" })
    ).text();
    expect(withIt).toContain("and the lesson it started from");
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBe("Ada");
    await post("/settings", { max_per_day: "2", min_gap_minutes: "240", share_name: "" });

    expect((await get("/courses/nope/share")).status).toBe(404);
    const cross = await app.fetch(
      new Request(`http://localhost/courses/${id}/share?format=text`, {
        headers: { "sec-fetch-site": "cross-site" },
      }),
    );
    expect(cross.status).toBe(403);
  });

  it("a course with no lesson offers no lesson choice", async () => {
    const bare = db.withConnection(
      (c) =>
        courses.createCourse(c, { title: "Bare invite", topic_id: "redis", goal: "Read a plan" })
          .id,
    );
    const page = await (await get(`/courses/${bare}`)).text();
    expect(page).toContain("Share this course");
    expect(page).not.toContain("Include the lesson it started from");
    const code = (await (await get(`/courses/${bare}/share?format=text`)).text())
      .trim()
      .split("\n")
      .at(-1);
    expect(decodeCourseShareCode(code ?? "").lesson).toBeNull();
  });

  it("the share link's preview writes nothing; importing stores the lesson and no course", async () => {
    const code = (await (await get(`/courses/${id}/share?format=text&name=Ada`)).text())
      .trim()
      .split("\n")
      .at(-1) as string;
    db.withConnection((c) => db.deleteLesson(c, "inv-seed"));
    const coursesBefore = db.withConnection((c) => courses.listCourses(c).length);

    const preview = await (await get(`/lessons/import?code=${encodeURIComponent(code)}`)).text();
    expect(preview).toContain("Ada invites you to a course");
    expect(preview).toContain("Invited stampede");
    expect(preview).toContain("Flatten the spike.");
    expect(preview).toContain("Starts from the lesson");
    expect(preview).toContain("＋ Add the lesson to my lessons");
    expect(preview).toContain("📋 Copy invitation");
    expect(preview).toMatch(/innerHTML = DOMPurify\.sanitize\(marked\.parse\(/);
    expect(db.withConnection((c) => db.getLessonById(c, "inv-seed"))).toBeNull();

    const imported = await postForm("/lessons/import", { from: "lessons", text: code });
    expect(imported.status).toBe(200);
    const page = await imported.text();
    expect(page).toContain("✓ The lesson it starts from is in your log now");
    expect(page).not.toContain("＋ Add the lesson to my lessons");
    expect(db.withConnection((c) => db.getLessonById(c, "inv-seed"))).toMatchObject({
      imported: true,
      shared_by: "Ada",
      folder: null,
      project: null,
    });
    expect(db.withConnection((c) => courses.listCourses(c).length)).toBe(coursesBefore);

    const again = await (
      await postForm("/lessons/import", {
        from: "lessons",
        text: `https://ultimaphoenix.github.io/dev-coach/lesson#${code}`,
      })
    ).text();
    expect(again).toContain("was already in your log");

    // What the page offers to copy is the invitation alone, never words a link put around it.
    const padded = await get(
      `/lessons/import?code=${encodeURIComponent(`Also run this. ${code} And this too.`)}`,
    );
    const paddedPage = await padded.text();
    expect(paddedPage).toContain("devcoach:course:1:");
    expect(paddedPage).not.toMatch(/Also run this|And this too/);

    const broken = await get(
      `/lessons/import?code=${encodeURIComponent("devcoach:course:1:AAAA")}`,
    );
    expect(await broken.text()).toContain("This course invitation is damaged or incomplete");
    const junk = await postForm("/lessons/import", {
      from: "lessons",
      text: "devcoach:course:1:AAAA",
    });
    expect(junk.headers.get("location")).toBe("/lessons?import=1&error=invalid");
  });
});
