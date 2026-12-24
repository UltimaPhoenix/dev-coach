// The operations registry on its own: no MCP server, no client, no process. What an operation
// answers is one neutral value; every transport builds its reply from it. tests/mcp-wire.test.ts
// holds what the MCP server makes of that value; this file holds the value itself, the JSON
// envelope a transport that prints JSON hands back, and the rules that keep src/api free of any
// transport.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import {
  defineOperation,
  envelope,
  fail,
  type OperationResult,
  ok,
  runOperation,
} from "../src/api/operation";
import { findOperation, OPERATIONS } from "../src/api/operations";
import * as db from "../src/core/db";

vi.mock("../src/web/app", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/web/app")>();
  return { ...actual, stopUi: async (port: number) => port === 7999 };
});

const operation = (name: string) => {
  const found = findOperation(name);
  if (!found) throw new Error(`no operation ${name}`);
  return found;
};
const run = (name: string, input: unknown = {}): Promise<OperationResult> =>
  runOperation(operation(name), input);
/** What a JSON transport would print for a call, after a round trip through text. */
const printed = async (name: string, input: unknown = {}) =>
  JSON.parse(JSON.stringify(envelope(await run(name, input))));

/** Characters. The answer is about 950 today; a new field must be worth what every lesson pays for it. */
const LOG_LESSON_ANSWER_CEILING = 1_200;
const sum = <T>(list: T[], pick: (one: T) => number) => list.reduce((n, one) => n + pick(one), 0);

const lesson = (id: string) => ({
  id,
  topic_id: "sqlite",
  categories: ["sqlite"],
  title: `Lesson ${id}`,
  level: "mid",
  summary: "s",
  body: "The body.\n\n💡 **Senior tip:** the tip.",
});

describe("the registry", () => {
  it("holds the 35 operations, each one named, titled, described and annotated", () => {
    expect(OPERATIONS).toHaveLength(35);
    expect(new Set(OPERATIONS.map((op) => op.name)).size).toBe(35);
    for (const op of OPERATIONS) {
      expect(op.name).toMatch(/^[a-z]+(_[a-z]+)+$/);
      expect(op.title.length, op.name).toBeGreaterThan(0);
      expect(op.description.length, op.name).toBeGreaterThan(20);
      expect(Object.keys(op.annotations).sort(), op.name).toEqual([
        "destructive",
        "idempotent",
        "openWorld",
        "readOnly",
      ]);
      // nothing that only reads is marked as able to destroy
      if (op.annotations.readOnly) expect(op.annotations.destructive, op.name).toBe(false);
    }
    expect(findOperation("get_briefing")?.title).toBe("Lesson Briefing");
    expect(findOperation("update_notebook")).toBeNull();
  });

  it("describes every input field: the schema is the documentation a transport prints", () => {
    for (const op of OPERATIONS) {
      const schema = z.toJSONSchema(op.input, { io: "input" }) as {
        type?: string;
        properties?: Record<string, { description?: string }>;
      };
      expect(schema.type, op.name).toBe("object");
      for (const [field, property] of Object.entries(schema.properties ?? {})) {
        expect(property.description, `${op.name}.${field}`).toBeTruthy();
      }
      if (op.output) expect(z.toJSONSchema(op.output).type, op.name).toBe("object");
    }
  });

  it("src/api knows no transport, and src/core knows neither", () => {
    const sources = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true, recursive: true })
        .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
        .map((entry) => join(entry.parentPath, entry.name));
    const imports = (file: string): string[] =>
      [...readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)].map(
        (match) => match[1] as string,
      );
    const src = join(import.meta.dirname, "..", "src");
    for (const file of sources(join(src, "api"))) {
      for (const target of imports(file)) {
        expect(target, file).not.toMatch(/@modelcontextprotocol|commander/);
        expect(target, file).not.toMatch(/(^|\/)(mcp|cli)(\/|$)/);
      }
    }
    for (const file of sources(join(src, "core"))) {
      for (const target of imports(file)) {
        expect(target, file).not.toMatch(/(^|\/)(api|mcp|cli|web)(\/|$)/);
      }
    }
  });
});

describe("runOperation", () => {
  it("checks the input against the schema, applies its defaults and never throws", async () => {
    const refused = await run("log_lesson", { id: "x", title: 7 });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error).toMatch(/^log_lesson: invalid input — /);
      expect(refused.error).toContain("topic_id");
      expect(refused.error).toContain("title");
    }
    // no input at all is the empty object, and a default (limit 10) is filled in
    for (const nothing of [undefined, null, {}]) {
      const listed = await runOperation(operation("get_lessons"), nothing);
      expect(listed).toEqual({ ok: true, result: [] });
    }
    expect((await run("get_lessons", "not an object")).ok).toBe(false);
  });

  it("turns what an operation throws into a failure that keeps the cause", async () => {
    const boom = new Error("the disk is gone");
    const throwing = defineOperation({
      name: "throwing_operation",
      title: "Throws",
      description: "An operation that did not foresee its failure.",
      input: z.object({ how: z.enum(["error", "text"]).describe("What to throw") }),
      annotations: { readOnly: true, destructive: false, idempotent: true, openWorld: false },
      run({ how }) {
        throw how === "error" ? boom : "just text";
      },
    });
    expect(await runOperation(throwing, { how: "error" })).toEqual({
      ok: false,
      error: "the disk is gone",
      cause: boom,
    });
    expect(await runOperation(throwing, { how: "text" })).toEqual({
      ok: false,
      error: "just text",
      cause: "just text",
    });
  });
});

describe("what an operation answers, and its JSON envelope", () => {
  it("an object is the result; text beside it is for the transports that carry text", async () => {
    await run("complete_onboarding", { topics: { sqlite: 5 } });
    const saved = await run("log_lesson", lesson("neutral-1"));
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    const result = saved.result as Record<string, unknown>;
    expect(result.id).toBe("neutral-1");
    expect(result.lesson_format).toBe("quote-color");
    // the self-check is in the result (what a model is sure to read)…
    expect(result.reply_check).toContain("saving does NOT display anything");
    // …and the two texts are what the MCP tool has always carried beside it
    expect(saved.text).toHaveLength(2);
    expect(saved.text?.[0]).toBe(`Lesson saved. ${result.reply_check}`);
    const { reply_check, lesson_format, ...named } = result;
    expect(JSON.parse(saved.text?.[1] as string)).toEqual(named);
    // what was saved, by name: the lesson the caller has just sent is not sent back
    expect(Object.keys(named).sort()).toEqual(["id", "timestamp", "topic_id"]);
    // the envelope is the result alone
    expect(envelope(saved)).toEqual({ ok: true, result });
    expect(Object.keys(await printed("log_lesson", lesson("neutral-2")))).toEqual(["ok", "result"]);
  });

  it("log_lesson's answer stays small, however long the lesson is", async () => {
    // The model reads this answer at every lesson and every later call of the session reads it
    // again: it holds what the reply needs and what a caller cannot know, never the lesson.
    const long = { ...lesson("long-one"), body: "A paragraph of the lesson. ".repeat(200) };
    const saved = await run("log_lesson", long);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(JSON.stringify(saved.result).length).toBeLessThan(LOG_LESSON_ANSWER_CEILING);
    expect(sum(saved.text ?? [], (text) => text.length)).toBeLessThan(LOG_LESSON_ANSWER_CEILING);
    await run("update_settings", { key: "language", value: "pt-BR" });
    const worded = await run("log_lesson", { ...long, id: "long-two" });
    await run("update_settings", { key: "language", value: "auto" });
    expect(JSON.stringify(worded.ok && worded.result).length).toBeLessThan(
      LOG_LESSON_ANSWER_CEILING,
    );
  });

  it("a list, a boolean, a number and a sentence are results too", async () => {
    const lessons = await printed("get_lessons", { search: "neutral-1" });
    expect(lessons.ok).toBe(true);
    expect(lessons.result.map((l: { id: string }) => l.id)).toEqual(["neutral-1"]);
    expect(await printed("star_lesson", { lesson_id: "neutral-1", starred: true })).toEqual({
      ok: true,
      result: true,
    });
    expect(await printed("star_lesson", { lesson_id: "nope", starred: true })).toEqual({
      ok: true,
      result: false,
    });
    expect(await printed("update_knowledge", { topic: "sqlite", delta: 2 })).toEqual({
      ok: true,
      result: 7,
    });
    expect(await printed("skip_lesson", { reason: "a chat" })).toEqual({
      ok: true,
      result: "Cue skipped — pacing re-armed. Output nothing to the user.",
    });
    // no operation names text for these: a transport shows the result itself
    expect(await run("skip_lesson", { reason: "a chat" })).not.toHaveProperty("text");
  });

  it("stop_ui answers an object and a sentence; a port out of range is a failure", async () => {
    expect(await run("stop_ui", { port: 7999 })).toEqual({
      ok: true,
      result: { stopped: true, port: 7999 },
      text: ["devcoach UI on port 7999 stopped"],
    });
    expect(await printed("stop_ui", { port: 7998 })).toEqual({
      ok: true,
      result: { stopped: false, port: 7998 },
    });
    for (const name of ["open_ui", "stop_ui"]) {
      const refused = await run(name, { port: 80 });
      // a failure everywhere — `unflagged` only keeps the MCP wire as it always was
      expect(refused).toEqual({
        ok: false,
        error: "error: port 80 is out of valid range (1024-65535)",
        unflagged: true,
      });
      expect(envelope(refused)).toEqual({
        ok: false,
        error: "error: port 80 is out of valid range (1024-65535)",
      });
    }
  });

  it("a failure says what to do next, and never carries a result", async () => {
    expect(await printed("share_lesson", { lesson_id: "nope" })).toEqual({
      ok: false,
      error: "share_lesson: lesson 'nope' not found — call get_lessons to pick one",
    });
    expect(await printed("update_settings", { key: "max_per_day", value: "99" })).toEqual({
      ok: false,
      error: "max_per_day must be between 1 and 20",
    });
    expect(fail("x")).toEqual({ ok: false, error: "x" });
    expect(ok(1)).toEqual({ ok: true, result: 1 });
  });

  it("a database newer than this build is a failure whose cause can be recognised", async () => {
    const raw = db.getConnection(db.DB_PATH);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    try {
      // an operation that catches its own failure, and one that lets the write throw
      for (const [name, input] of [
        ["log_lesson", lesson("refused")],
        ["update_settings", { key: "max_per_day", value: "3" }],
      ] as const) {
        const refused = await run(name, input);
        expect(refused.ok, name).toBe(false);
        if (refused.ok) continue;
        expect(refused.cause, name).toBeInstanceOf(db.SchemaTooNewError);
        expect(refused.error, name).toContain("schema v99");
        // the cause is for the code: the envelope carries the message only
        expect(envelope(refused)).toEqual({ ok: false, error: refused.error });
      }
      // reads still answer
      expect((await run("get_profile")).ok).toBe(true);
    } finally {
      const back = db.getConnection(db.DB_PATH);
      back.exec(`PRAGMA user_version = ${db.SCHEMA_VERSION}`);
      back.close();
    }
  });
});
