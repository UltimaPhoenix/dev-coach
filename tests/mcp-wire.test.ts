// The golden record of what the MCP server puts on the wire: `tools/list` whole (names, titles,
// descriptions, input and output JSON Schemas, annotations, in order) and the raw result of a
// scripted run of `tools/call` over the 35 tools — every shape a tool answers with, and every
// kind of failure (not found, validation by the SDK and by the tool, a database newer than this
// build, a database that throws). The snapshots in tests/golden/ were taken from the server as
// it was before the tools moved into the operations registry: a refactor of the server passes
// this file unchanged, and a change to it is a change of what every MCP client reads.
//
// What is recorded is the JSON-RPC result the server sends, tapped on its transport — not what
// the client library makes of it. Only what differs between machines and releases is replaced:
// the sandbox home, the devcoach version, the share code (decoded beside it instead) and the
// text of the lesson-format file (checked against the file here).
import type { spawn as spawnType } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { provideDiagnostics } from "../src/api/diagnostics";
import * as courses from "../src/core/courses";
import * as db from "../src/core/db";
import { writtenAs } from "../src/core/models";
import { decodeCourseShareCode, decodeShareCode, encodeCourseShareCode } from "../src/core/share";
import { createServer } from "../src/mcp/server";
import { readLessonFormat, readSkillFiles } from "../src/skill";
import { VERSION } from "../src/version";

const HOME = process.env.HOME as string;
const WORKSPACE = join(HOME, "workspace");
// The onboarding scan reads the Claude Code history: an empty folder of the sandbox, whatever
// CLAUDE_CONFIG_DIR says on this machine.
process.env.DEVCOACH_CLAUDE_DIR = join(HOME, "claude-data");

// The workspace devcoach detects is this checkout: its branch and commit change with every
// commit, its user.name with every machine. One fixed context instead.
vi.mock("../src/core/git", () => ({
  detectGitContext: () => ({
    project: "shop",
    repository: "acme/shop",
    branch: "main",
    commit_hash: "0123456789abcdef0123456789abcdef01234567",
    folder: join(process.env.HOME as string, "workspace"),
    repository_platform: "github",
  }),
  detectGitUserName: () => "Grace Hopper",
}));

// open_ui would start a detached dashboard, and both UI tools probe a port: no process and no
// network here. Port 7999 "has a dashboard", every other port has none.
const spawned: unknown[][] = [];
vi.mock("node:child_process", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:child_process")>();
  const spawn = ((...args: unknown[]) => {
    spawned.push(args);
    return { unref() {} };
  }) as unknown as typeof spawnType;
  return { ...actual, spawn };
});
vi.mock("../src/web/app", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/web/app")>();
  return {
    ...actual,
    pingUi: async (port: number) => port === 7999,
    stopUi: async (port: number) => port === 7999,
  };
});

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const CODE = /devcoach:lesson:\d+:[A-Za-z0-9_-]+/g;
const COURSE_CODE = /devcoach:course:\d+:[A-Za-z0-9_-]+/g;
const isObject = (v: Json | undefined): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One string, without what changes between machines and releases. */
function scrubText(text: string): string {
  let out = text;
  for (const home of new Set([HOME, realpathSync(HOME)])) out = out.split(home).join("<home>");
  // a path under the sandbox home reads the same on every system
  out = out.replace(/<home>[^\s"'<>]*/g, (path) => path.replaceAll("\\", "/"));
  return out
    .split(VERSION)
    .join("<version>")
    .replace(CODE, "<share-code>")
    .replace(COURSE_CODE, "<course-invitation-code>");
}

/** Every string of a value scrubbed; a lesson format's instructions named by their file. */
function scrub(value: Json): Json {
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map(scrub);
  if (!isObject(value)) return value;
  const out: JsonObject = {};
  for (const [key, v] of Object.entries(value)) out[key] = scrub(v);
  if (typeof value.file === "string" && typeof value.content === "string") {
    const file = readSkillFiles().find((f) => f.path === value.file);
    if (file && file.content === value.content) out.content = `<the skill's ${file.path}>`;
  }
  if (typeof value.name === "string" && typeof value.instructions === "string") {
    const file = writtenAs(value.name as never);
    if (value.instructions !== "" && value.instructions === readLessonFormat(file)) {
      out.instructions = `<the text of assets/formats/${file}.md>`;
    }
  }
  return out;
}

/**
 * A raw `tools/call` result made readable, losing nothing: a text block that is the JSON of the
 * structured content, byte for byte, says so; one that is other JSON is shown parsed (its exact
 * text is `JSON.stringify` of what is shown — checked here); any other text stays as it is.
 */
function readable(result: JsonObject): Json {
  if (!Array.isArray(result.content)) return scrub(result);
  const structured =
    result.structuredContent === undefined ? null : JSON.stringify(result.structuredContent);
  const content = result.content.map((block): Json => {
    if (!isObject(block) || block.type !== "text" || typeof block.text !== "string") return block;
    if (block.text === structured) {
      return { type: "text", text: "<JSON.stringify(structuredContent), byte for byte>" };
    }
    try {
      const parsed = JSON.parse(block.text) as Json;
      if (typeof parsed === "object" && parsed !== null && JSON.stringify(parsed) === block.text) {
        return { type: "text", "text = JSON.stringify of": parsed };
      }
    } catch {
      // not JSON: plain text
    }
    return block;
  });
  return scrub({ ...result, content });
}

/** The share codes of a result, decoded: what travels, without the version that made it. */
function sharedPayloads(result: JsonObject): Json[] {
  const text = JSON.stringify(result);
  const codes = new Set(text.match(CODE) ?? []);
  const invitations = new Set(text.match(COURSE_CODE) ?? []);
  return [
    ...[...codes].map((code) => scrub(decodeShareCode(code) as unknown as Json)),
    ...[...invitations].map((code) => scrub(decodeCourseShareCode(code) as unknown as Json)),
  ];
}

interface Recorded {
  call: string;
  arguments: Json;
  result: Json;
  share_code_decodes_to?: Json[];
}

let client: Client;
let close: () => Promise<void>;
/** Every message the server sent, as JSON — what a stdio transport would have written. */
const sent: JsonObject[] = [];
const recorded: Recorded[] = [];

const lastResult = (): JsonObject => {
  const reply = sent.findLast((message) => "result" in message || "error" in message);
  if (!reply) throw new Error("the server sent no reply");
  return ("result" in reply ? reply.result : { jsonrpc_error: reply.error }) as JsonObject;
};

/** Call a tool and record the raw result the server sent for it. */
async function call(name: string, args: JsonObject = {}): Promise<any> {
  await client.callTool({ name, arguments: args }).catch(() => undefined);
  const result = lastResult();
  const payloads = sharedPayloads(result);
  recorded.push({
    call: name,
    arguments: scrub(args),
    result: readable(result),
    ...(payloads.length > 0 ? { share_code_decodes_to: payloads } : {}),
  });
  return result;
}

const golden = (name: string): string => join(import.meta.dirname, "golden", name);
const pretty = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;

const lesson = (over: JsonObject = {}): JsonObject => ({
  id: "n-plus-one",
  topic_id: "sqlite",
  categories: ["sqlite", "performance"],
  title: "One query per row is the N+1 problem",
  level: "mid",
  summary: "A loop that queries per row multiplies round trips; join or batch instead.",
  body:
    "The loop runs one `SELECT` per order.\n\n```sql\nSELECT * FROM items WHERE order_id = ?;\n```\n\n" +
    "Fetch them in one statement with `IN (…)` or a join.\n\n" +
    "💡 **Senior tip:** log statements per request; a count that grows with the page size is the tell.",
  ...over,
});

beforeAll(async () => {
  // The server stamps and compares times: one instant for the whole run (Date only — the
  // transport and the client keep their real timers).
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-06T10:30:00Z") });
  mkdirSync(WORKSPACE, { recursive: true });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const send = serverSide.send.bind(serverSide);
  serverSide.send = async (message, options) => {
    sent.push(JSON.parse(JSON.stringify(message)));
    return send(message, options);
  };
  const server = createServer();
  await server.connect(serverSide);
  client = new Client({ name: "golden", version: "1.0.0" });
  await client.connect(clientSide);
  close = async () => {
    await client.close();
    await server.close();
  };
});

afterAll(async () => {
  await close();
  vi.useRealTimers();
});

describe("the MCP wire, as recorded", () => {
  it("tools/list: every tool, its schemas and its annotations", async () => {
    await client.listTools();
    const listed = lastResult();
    expect((listed.tools as Json[]).length).toBe(35);
    await expect(pretty(scrub(listed))).toMatchFileSnapshot(golden("mcp-tools-list.json"));
  });

  it("tools/call: the result of every tool, successes and failures", async () => {
    // ── A machine devcoach has never run on ────────────────────────────────────
    await call("get_onboarding");
    await call("get_briefing");
    await call("get_profile");
    await call("preview_deep_scan", { months: 6 });
    await call("preview_deep_scan", { months: 0 }); // refused by the schema (the SDK answers)

    // ── The profile ────────────────────────────────────────────────────────────
    await call("complete_onboarding", {
      topics: { typescript: 4, sqlite: 6, docker: 2 },
      groups: { Languages: ["typescript"], Data: ["sqlite", "not-a-topic"] },
    });
    await call("complete_onboarding", { topics: { typescript: 11 } });
    await call("get_onboarding");
    await call("add_topic", { topic: "rust", confidence: 3, group: "Languages" });
    await call("add_topic", { topic: "go" });
    await call("add_topic", { topic: "go", confidence: 42 });
    await call("add_group", { name: "  Infra  " });
    await call("remove_group", { name: "Infra" });
    await call("remove_group", { name: "Infra" });
    await call("remove_topic", { topic: "docker" });
    await call("remove_topic", { topic: "docker" });
    await call("update_knowledge", { topic: "typescript", delta: 1 });
    await call("update_knowledge", { topic: "elixir", delta: -2 });
    await call("update_knowledge", { topic: "typescript", delta: 0.5 });
    await call("get_profile");

    // ── Settings: each key, and each way a value is refused ────────────────────
    await call("update_settings", { key: "max_per_day", value: "5" });
    await call("update_settings", { key: "min_gap_minutes", value: "0" });
    await call("update_settings", { key: "nudge_every", value: "3" });
    await call("update_settings", { key: "nudge_scope", value: "global" });
    await call("update_settings", { key: "nudge_in_course", value: "pause" });
    await call("update_settings", { key: "lesson_format", value: "bands" });
    await call("update_settings", { key: "lesson_format", value: "quote-color" });
    await call("update_settings", { key: "share_name", value: "  Ada   Lovelace " });
    await call("update_settings", { key: "max_per_day", value: "many" });
    await call("update_settings", { key: "max_per_day", value: "21" });
    await call("update_settings", { key: "min_gap_minutes", value: "1441" });
    await call("update_settings", { key: "nudge_every", value: "-1" });
    await call("update_settings", { key: "nudge_scope", value: "project" });
    await call("update_settings", { key: "nudge_in_course", value: "stop" });
    await call("update_settings", { key: "lesson_format", value: "neon" });
    await call("update_settings", { key: "language", value: "klingon" });
    await call("update_settings", { key: "share_name", value: "x".repeat(81) });
    await call("update_settings", { key: "ui_theme", value: "dark" });

    // ── Lessons ────────────────────────────────────────────────────────────────
    await call("log_lesson", lesson());
    await call(
      "log_lesson",
      lesson({
        id: "explicit-context",
        topic_id: "typescript",
        categories: ["typescript"],
        title: "Narrow before you index",
        level: "junior",
        summary: "noUncheckedIndexedAccess makes an index a possibly-undefined read.",
        // The card as a model may paste it back: the chrome is stripped before saving.
        body:
          "> `🎓 devcoach` · typescript · junior\n> **Narrow before you index**\n>\n" +
          "> `xs[i]` can be undefined.\n\nDid that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)",
        task_context: "reviewing a sum() helper",
        project: "explicit-project",
        repository: "o/r",
        branch: "feat/x",
        commit_hash: "c0ffee",
        folder: "/explicit/folder",
        repository_platform: "gitlab",
      }),
    );
    await call("log_lesson", lesson({ id: "no-body", body: "" }));
    await call("log_lesson", { id: "half", title: "Half a lesson" });
    await call("log_lesson", lesson()); // the same id again: the database refuses it
    await call("get_briefing");
    await call("get_lessons");
    await call("get_lessons", { search: "nothing matches this", limit: 5 });
    await call("get_lessons", {
      period: "week",
      category: "typescript",
      level: "junior",
      limit: 0,
    });
    await call("get_lessons", { date_from: "2026-12-06", date_to: "2026-12-06T23:00", limit: 1 });
    await call("get_lessons", { date_from: "yesterday" });
    await call("star_lesson", { lesson_id: "n-plus-one", starred: true });
    await call("star_lesson", { lesson_id: "no-such-lesson", starred: true });
    await call("submit_feedback", { lesson_id: "n-plus-one", feedback: "know" });
    await call("submit_feedback", { lesson_id: "explicit-context", feedback: "dont_know" });
    await call("submit_feedback", { lesson_id: "explicit-context", feedback: "clear" });
    await call("submit_feedback", { lesson_id: "no-such-lesson", feedback: "understood" });
    await call("submit_feedback", { lesson_id: "n-plus-one", feedback: "maybe" });
    await call("skip_lesson", { reason: "a question about holidays, nothing technical" });
    await call("skip_lesson", { reason: "" });

    // ── Sharing ────────────────────────────────────────────────────────────────
    const shared = await call("share_lesson", { lesson_id: "n-plus-one" });
    await call("share_lesson", { lesson_id: "n-plus-one", transport: "link", shared_by: "" });
    await call("share_lesson", {
      lesson_id: "explicit-context",
      transport: "file",
      include_context: true,
      shared_by: "Linus",
    });
    await call("share_lesson", { lesson_id: "no-such-lesson" });
    await call("share_lesson", { lesson_id: "n-plus-one", transport: "pigeon" });
    const code = shared.structuredContent.code as string;
    await call("import_lesson", { payload: `Look at this one:\n\n${code}\n` });
    await call("import_lesson", { payload: code }); // the same share again: a duplicate
    await call("import_lesson", { payload: "this is not a lesson" });
    await call("import_lesson", { payload: "" });
    await call("get_lessons", { imported: true });
    await call("delete_lesson", { lesson_id: "n-plus-one-shared" });
    await call("delete_lesson", { lesson_id: "n-plus-one-shared" });

    // ── Courses, in the user's language ────────────────────────────────────────
    await call("update_settings", { key: "language", value: "it" });
    await call("log_lesson", lesson({ id: "in-italian", title: "Una query per riga" }));
    await call("get_briefing");
    const course = await call("create_course", {
      title: "Dalle query ai join",
      topic_id: "sqlite",
      goal: "Leggere un piano di esecuzione",
      lesson_id: "explicit-context",
      prerequisites: [
        { concept: "join", known: false },
        { concept: "select", known: true },
      ],
    });
    await call("update_settings", { key: "language", value: "auto" });
    await call("create_course", { title: "Plain course", topic_id: "typescript" }); // no goal
    await call("create_course", { title: "Plain course", topic_id: "typescript", goal: " " });
    await call("create_course", {
      title: "Plain course",
      topic_id: "typescript",
      goal: "Type a function that takes a callback",
    });
    await call("create_course", {
      title: "Orphan",
      topic_id: "sqlite",
      lesson_id: "no-such-lesson",
    });
    await call("create_course", { title: "", topic_id: "sqlite" });
    // a caller with no file tools stores the document through devcoach: once
    const stored = '<!doctype html><section id="step-1">a</section>';
    await call("save_course_document", { course_id: "plain-course", html: stored });
    await call("save_course_document", { course_id: "plain-course", html: stored });
    await call("save_course_document", { course_id: "no-such-course", html: stored });
    const courseId = "dalle-query-ai-join";
    await call("add_course_step", {
      course_id: courseId,
      title: "Select",
      kind: "concept",
      anchor: "step-1",
    }); // refused: the document is not written yet
    writeFileSync(
      course.structuredContent.document_path as string,
      '<!doctype html><section id="step-1">a</section><section id="step-2">b</section>' +
        '<section id="step-0">c</section>',
    );
    await call("add_course_step", {
      course_id: courseId,
      title: "Select",
      kind: "concept",
      anchor: "step-1",
    });
    await call("add_course_step", {
      course_id: courseId,
      title: "Join",
      kind: "practice",
      anchor: "step-2",
    });
    await call("add_course_step", {
      course_id: courseId,
      title: "Before all",
      kind: "example",
      anchor: "step-0",
      after: 0,
    });
    await call("add_course_step", {
      course_id: courseId,
      title: "Ghost",
      kind: "check",
      anchor: "step-9",
    });
    await call("add_course_step", {
      course_id: "no-such-course",
      title: "Lost",
      kind: "check",
      anchor: "step-1",
    });
    await call("add_course_step", {
      course_id: courseId,
      title: "Bad anchor",
      kind: "check",
      anchor: "Step One",
    });
    await call("update_course_progress", { course_id: courseId, position: 1, status: "done" });
    await call("update_course_progress", { course_id: courseId, position: 9, status: "done" });
    await call("update_course_progress", { course_id: courseId, position: 2, status: "finished" });
    await call("update_course_progress", { course_id: "plain-course", status: "abandoned" });
    await call("update_course_progress", { course_id: "plain-course", status: "active" }); // resumed
    await call("update_course_progress", { course_id: "plain-course", status: "abandoned" });
    await call("update_course_progress", { course_id: "no-such-course", status: "completed" });
    await call("update_course_progress", { course_id: courseId, status: "paused" });
    await call("get_courses");
    await call("get_courses", { status: "active" });
    await call("get_courses", { lesson_id: "explicit-context" });
    await call("get_courses", { course_id: "plain-course" });
    await call("get_courses", { course_id: "no-such-course" });
    await call("get_courses", { status: "sleeping" });

    // ── A course shared: an invitation, never the course ───────────────────────
    // The seed has context (project, branch, a folder): none of it travels, nor the steps, the
    // progress or the prerequisite answers — the decoded invitations beside each result show it.
    const invited = await call("share_course", { course_id: courseId });
    await call("share_course", { course_id: courseId, transport: "link", shared_by: "" });
    await call("share_course", { course_id: courseId, include_lesson: false });
    await call("share_course", { course_id: "plain-course" });
    await call("share_course", { course_id: "no-such-course" });
    await call("share_course", { course_id: courseId, transport: "file" });
    const invitation = invited.structuredContent.code as string;
    await call("import_course", { payload: `Join me:\n\n${invitation}\n` });
    await call("import_course", { payload: invitation }); // the lesson is already in the log
    await call("import_course", { payload: code }); // a lesson code is not an invitation
    await call("import_course", { payload: "devcoach:course:1:AAAA" });
    await call("import_lesson", { payload: invitation }); // an invitation is not a lesson
    await call("delete_lesson", { lesson_id: "explicit-context-shared" });
    // A course with no goal, as an older devcoach made them: refused until its goal is saved.
    const old = db.withConnection((c) => {
      const about = { title: "Old course", topic_id: "typescript" };
      return courses.createCourse(c, { ...about, lesson_id: "explicit-context" }).id;
    });
    await call("share_course", { course_id: old, include_lesson: false });
    db.withConnection((c) => c.exec(`UPDATE courses SET lesson_id = NULL WHERE id = '${old}'`));
    await call("share_course", { course_id: old });
    await call("update_course_progress", { course_id: old });
    await call("update_course_progress", { course_id: old, position: 1, goal: "a step has none" });
    await call("update_course_progress", { course_id: "no-such-course", goal: "Type a callback" });
    await call("update_course_progress", { course_id: old, goal: "Type  a\ncallback" });
    const seedless = await call("share_course", { course_id: old });
    await call("import_course", { payload: seedless.structuredContent.code as string });
    // and an invitation made by hand that says neither: taken in, the aim is asked first
    const titleOnly = decodeCourseShareCode(seedless.structuredContent.code as string);
    titleOnly.course.goal = null;
    await call("import_course", { payload: encodeCourseShareCode(titleOnly) });
    db.withConnection((c) => courses.deleteCourse(c, old));

    // ── The dashboard ──────────────────────────────────────────────────────────
    await call("open_ui", { port: 80 });
    await call("open_ui", { port: 7999 });
    await call("open_ui", { port: 7998 });
    await call("open_ui");
    await call("open_ui", { port: "eighty" });
    await call("stop_ui", { port: 70000 });
    await call("stop_ui", { port: 7999 });
    await call("stop_ui");
    // What open_ui starts, for a port nothing answers on: this devcoach's own `ui`, detached.
    expect(spawned).toEqual(
      ["7998", "7860"].map((port) => [
        process.execPath,
        [process.argv[1] ?? "", "ui", "--port", port],
        { detached: true, stdio: "ignore", windowsHide: true },
      ]),
    );

    // ── A tool that does not exist ─────────────────────────────────────────────
    await call("update_notebook", { text: "x" });

    // ── A database newer than this build: reads answer, every write refuses ────
    const raw = db.getConnection(db.DB_PATH);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    try {
      await call("get_briefing");
      await call("get_profile");
      await call("get_onboarding");
      await call("get_lessons", { limit: 1 });
      await call("get_courses", { status: "abandoned" });
      await call("share_lesson", { lesson_id: "n-plus-one", transport: "link" });
      await call("share_course", { course_id: courseId, transport: "link" });
      await call("log_lesson", lesson({ id: "refused" }));
      await call("skip_lesson", { reason: "refused" });
      await call("star_lesson", { lesson_id: "n-plus-one", starred: false });
      await call("delete_lesson", { lesson_id: "n-plus-one" });
      await call("submit_feedback", { lesson_id: "n-plus-one", feedback: "understood" });
      await call("update_knowledge", { topic: "sqlite", delta: 1 });
      await call("add_topic", { topic: "zig" });
      await call("remove_topic", { topic: "sqlite" });
      await call("add_group", { name: "Later" });
      await call("remove_group", { name: "Languages" });
      await call("update_settings", { key: "max_per_day", value: "3" });
      await call("complete_onboarding", { topics: { zig: 1 } });
      await call("import_lesson", { payload: code });
      await call("import_course", { payload: invitation });
      await call("create_course", { title: "Refused", topic_id: "sqlite", goal: "g" });
      await call("add_course_step", {
        course_id: courseId,
        title: "Refused",
        kind: "check",
        anchor: "step-2",
      });
      await call("update_course_progress", { course_id: courseId, position: 2, status: "done" });
      await call("update_course_progress", { course_id: courseId, status: "completed" });
    } finally {
      const back = db.getConnection(db.DB_PATH);
      back.exec(`PRAGMA user_version = ${db.SCHEMA_VERSION}`);
      back.close();
    }

    // ── What only the CLI could read or do: settings, statistics, one lesson, the skill,
    //    a backup and its restore, the doctor's report ──────────────────────────────────────
    await call("get_settings");
    await call("get_stats");
    await call("get_lessons", { lesson_id: "n-plus-one" });
    await call("get_lessons", { lesson_id: "no-such-lesson" });
    await call("get_skill");
    await call("get_skill", { file: "formats/boxed.md" });
    await call("get_skill", { file: "references/no-such-file.md" });
    await call("get_skill", { file: "../SKILL.md" }); // refused by the schema (the SDK answers)
    // The command it spells depends on the `devcoach` this machine has: none, here.
    vi.stubEnv("PATH", "");
    await call("create_app", { views: ["lessons"], courses: false, icon: "black" });
    vi.unstubAllEnvs();
    // The page's size and sum change with the page: tests/app.test.ts holds them.
    const app = recorded.at(-1)?.result as { structuredContent: JsonObject };
    Object.assign(app.structuredContent, { bytes: "<its size>", sha256: "<its sum>" });
    const backup = join(HOME, "devcoach-backup.zip");
    const saved = await call("export_backup", { path: backup });
    // The zip's size follows what was saved a moment ago (timestamps): held here, not recorded.
    expect(saved.structuredContent.bytes).toBe(readFileSync(backup).byteLength);
    const exported = recorded.at(-1)?.result as { structuredContent: JsonObject };
    exported.structuredContent.bytes = "<the size of the zip>";
    await call("export_backup", { path: backup }); // never overwrites
    await call("export_backup", { path: join(HOME, "no-such-folder", "backup.zip") });
    await call("export_backup", { path: "backup.zip" }); // refused by the schema
    await call("restore_backup", { path: backup });
    await call("restore_backup", { path: join(HOME, "absent.zip") });
    writeFileSync(join(HOME, "not-a-backup.zip"), "not a zip");
    await call("restore_backup", { path: join(HOME, "not-a-backup.zip") });
    // The report is the doctor's, and reads this machine (Node, paths, clients): a fixed one
    // here, so the record holds how a report travels and not what this machine looks like.
    provideDiagnostics(() => ({
      text: "devcoach doctor v<version>\n\nEnvironment\n  ✓ Node 26\n  ✗ a problem",
      sections: [
        {
          title: "Environment",
          lines: [
            { level: "ok", text: "Node 26" },
            { level: "bad", text: "a problem" },
          ],
        },
      ],
      problems: 1,
      warnings: 0,
    }));
    await call("get_diagnostics");
    provideDiagnostics(null);
    await call("get_diagnostics");

    // ── A database that cannot be opened at all: what each tool says ───────────
    const broken = vi.spyOn(db, "withConnection").mockImplementation(() => {
      throw new Error("boom");
    });
    try {
      await call("get_settings");
      await call("get_stats");
      await call("export_backup", { path: join(HOME, "boom.zip") });
      await call("restore_backup", { path: backup });
      await call("get_briefing");
      await call("get_onboarding");
      await call("get_profile");
      await call("get_lessons");
      await call("get_courses");
      await call("log_lesson", lesson({ id: "boom" }));
      await call("skip_lesson", { reason: "boom" });
      await call("star_lesson", { lesson_id: "n-plus-one", starred: true });
      await call("delete_lesson", { lesson_id: "n-plus-one" });
      await call("submit_feedback", { lesson_id: "n-plus-one", feedback: "know" });
      await call("update_knowledge", { topic: "sqlite", delta: 1 });
      await call("add_topic", { topic: "zig" });
      await call("remove_topic", { topic: "sqlite" });
      await call("add_group", { name: "Later" });
      await call("remove_group", { name: "Languages" });
      await call("update_settings", { key: "max_per_day", value: "3" });
      await call("complete_onboarding", { topics: { zig: 1 } });
      await call("share_lesson", { lesson_id: "n-plus-one" });
      await call("import_lesson", { payload: code });
      await call("create_course", { title: "Boom", topic_id: "sqlite", goal: "g" });
      await call("add_course_step", {
        course_id: courseId,
        title: "Boom",
        kind: "check",
        anchor: "step-2",
      });
      await call("update_course_progress", { course_id: courseId, status: "completed" });
    } finally {
      broken.mockRestore();
    }

    // Every tool was called at least once.
    await client.listTools();
    const names = (lastResult().tools as JsonObject[]).map((tool) => tool.name as string);
    expect(new Set(recorded.map((r) => r.call))).toEqual(new Set([...names, "update_notebook"]));
    await expect(pretty(recorded)).toMatchFileSnapshot(golden("mcp-tools-call.json"));
  });
});
