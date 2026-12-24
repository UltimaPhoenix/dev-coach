import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { describe, expect, it, vi } from "vitest";
import { courseHowToOpen } from "../src/api/operations/courses";
import { dashboardAnswers, openUiAnswer } from "../src/api/operations/dashboard";
import { languagePayload, onboardingNextStep } from "../src/api/state";
import * as db from "../src/core/db";
import { openInBrowser } from "../src/core/open";
import { ShareInputError } from "../src/core/share";
import { fetchSharedInput } from "../src/core/share-fetch";
import { createServer } from "../src/mcp/server";

// open_ui with `open: true` must never reach a real browser from the test suite.
vi.mock("../src/core/open", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/core/open")>();
  return { ...actual, openInBrowser: vi.fn() };
});

vi.mock("../src/core/share-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/core/share-fetch")>();
  return { ...actual, fetchSharedInput: vi.fn(actual.fetchSharedInput) };
});

async function connect() {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  await server.connect(st);
  const client = new Client({ name: "t", version: "1.0.0" });
  await client.connect(ct);
  return { client, server };
}
const text = (r: any): string => r.content[0].text;
/** A lesson as the log holds it: log_lesson's answer names it and does not send it back. */
const stored = (id: string) => db.withConnection((c) => db.getLessonById(c, id));

describe("mcp server", () => {
  it("lists 35 tools, 11 resources + 1 template, 1 prompt", async () => {
    const { client, server } = await connect();
    const tools = (await client.listTools()).tools;
    expect(tools).toHaveLength(35);
    const names = tools.map((t: any) => t.name);
    expect(names).toContain("preview_deep_scan");
    // State reads are tools: tool names resolve in every client, resource reads need the
    // client-specific server name (plugin:devcoach:devcoach vs devcoach).
    // Every read says so: a client that is not a model (an app) is asked to confirm a call
    // that is not marked read-only, and can keep a marked one current without asking again.
    const reads = names.filter((name: string) => name.startsWith("get_"));
    expect(reads.sort()).toEqual([
      "get_briefing",
      "get_courses",
      "get_diagnostics",
      "get_lessons",
      "get_onboarding",
      "get_profile",
      "get_settings",
      "get_skill",
      "get_stats",
    ]);
    for (const name of reads) {
      const tool = tools.find((t: any) => t.name === name);
      expect(tool?.annotations?.readOnlyHint, name).toBe(true);
    }
    expect(names).not.toContain("update_notebook");
    expect((await client.listResources()).resources).toHaveLength(11);
    expect((await client.listResourceTemplates()).resourceTemplates).toHaveLength(1);
    expect((await client.listPrompts()).prompts[0].name).toBe("devcoach_instructions");
    await client.close();
    await server.close();
  });

  it("get_briefing / get_onboarding / get_profile return exactly what the resources return", async () => {
    const { client, server } = await connect();
    await client.callTool({ name: "complete_onboarding", arguments: { topics: { python: 4 } } });
    const read = async (uri: string) =>
      JSON.parse(((await client.readResource({ uri })) as any).contents[0].text);
    const briefing: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(briefing.isError).toBeFalsy();
    const briefingRes = await read("devcoach://briefing");
    expect(Object.keys(briefing.structuredContent).sort()).toEqual(Object.keys(briefingRes).sort());
    expect(briefing.structuredContent.notebook_path).toBe(briefingRes.notebook_path);
    expect(briefing.structuredContent.onboarding.knowledge_ready).toBe(true);
    const profile: any = await client.callTool({ name: "get_profile", arguments: {} });
    expect(profile.structuredContent).toEqual(await read("devcoach://profile"));
    const onboarding: any = await client.callTool({ name: "get_onboarding", arguments: {} });
    const onboardingRes = await read("devcoach://onboarding");
    expect(Object.keys(onboarding.structuredContent).sort()).toEqual(
      Object.keys(onboardingRes).sort(),
    );
    expect(onboarding.structuredContent.detected_stack).toEqual(onboardingRes.detected_stack);
    await client.close();
    await server.close();
  });

  // The Stop hook's cue has the model call get_onboarding and does not load the skill, so the
  // payload itself must say what to do — above all on a machine with no Claude Code history,
  // where a real session ended in a loop of questions instead of a profile.
  it("get_onboarding says what to do next: empty history never blocks Automatic", async () => {
    const empty = onboardingNextStep(false, false, false) as string;
    expect(empty).toContain("does NOT block Automatic");
    expect(empty).toContain("use default_topics exactly as returned");
    expect(empty).toContain("Do not stop, do not ask again");
    expect(empty).toContain("never pick for them");
    expect(empty).toContain("complete_onboarding");
    const detected = onboardingNextStep(false, false, true) as string;
    expect(detected).toContain("from detected_stack enriched with default_topics");
    expect(detected).not.toContain("No Claude Code history");
    expect(onboardingNextStep(true, false, true)).toContain("only the notebook is missing");
    expect(onboardingNextStep(true, true, true)).toBeNull();

    const { client, server } = await connect();
    // (the suite shares one sandbox: an earlier test may already have onboarded it)
    const before: any = await client.callTool({ name: "get_onboarding", arguments: {} });
    expect(before.structuredContent).toHaveProperty("next_step");
    await client.callTool({ name: "complete_onboarding", arguments: { topics: { python: 4 } } });
    const after: any = await client.callTool({ name: "get_onboarding", arguments: {} });
    expect(after.structuredContent.next_step).toBeNull(); // profile + notebook placeholder: done
    await client.close();
    await server.close();
  });

  it("complete_onboarding guarantees a non-empty notebook placeholder; the skill writes the real one directly", async () => {
    const { client, server } = await connect();
    rmSync(db.LEARNING_STATE_PATH, { force: true }); // isolate from other tests' notebook writes in this shared sandbox
    await client.callTool({
      name: "complete_onboarding",
      arguments: { topics: { python: 4 } },
    });
    // No notebook argument exists on this tool — it only guarantees the file exists and
    // is non-empty the instant the profile saves.
    expect(existsSync(db.LEARNING_STATE_PATH)).toBe(true);
    expect(readFileSync(db.LEARNING_STATE_PATH, "utf8")).toBe("# devcoach — Coaching Notebook\n");

    // The skill overwrites the placeholder directly, with its own file tools — simulated
    // here as a plain write, no MCP tool involved.
    writeFileSync(
      db.LEARNING_STATE_PATH,
      "# Notebook\n\n## Observations\nUser absorbed sockets.\n",
    );
    const r: any = await client.readResource({ uri: "devcoach://notebook" });
    expect(r.contents[0].mimeType).toBe("text/markdown");
    expect(r.contents[0].text).toContain("User absorbed sockets.");

    const onboarding: any = await client.readResource({ uri: "devcoach://onboarding" });
    expect(JSON.parse(onboarding.contents[0].text).notebook_path).toBe(db.LEARNING_STATE_PATH);
    const briefing: any = await client.readResource({ uri: "devcoach://briefing" });
    expect(JSON.parse(briefing.contents[0].text).notebook_path).toBe(db.LEARNING_STATE_PATH);

    await client.close();
    await server.close();
  });

  it("preview_deep_scan returns a metadata-only windowed count with the requested/default months", async () => {
    const { client, server } = await connect();
    const withDefault: any = await client.callTool({ name: "preview_deep_scan", arguments: {} });
    expect(withDefault.structuredContent.window_months).toBe(3);
    expect(withDefault.structuredContent.candidate_count).toBe(0);
    expect(withDefault.structuredContent.over_soft_limit).toBe(false);
    expect(withDefault.structuredContent.candidates).toEqual([]);

    const withMonths: any = await client.callTool({
      name: "preview_deep_scan",
      arguments: { months: 6 },
    });
    expect(withMonths.structuredContent.window_months).toBe(6);
    await client.close();
    await server.close();
  });

  it("runs the full tool surface", async () => {
    const { client, server } = await connect();
    rmSync(db.LEARNING_STATE_PATH, { force: true }); // isolate from other tests' notebook writes in this shared sandbox
    const onb: any = await client.callTool({
      name: "complete_onboarding",
      arguments: {
        topics: { python: 4 },
        groups: { Languages: ["python"] },
      },
    });
    expect(onb.structuredContent.knowledge[0].topic).toBe("python");
    // No notebook argument — the tool only guarantees a non-empty placeholder.
    expect(existsSync(db.LEARNING_STATE_PATH)).toBe(true);
    expect(readFileSync(db.LEARNING_STATE_PATH, "utf8")).toBe("# devcoach — Coaching Notebook\n");

    await client.callTool({
      name: "add_topic",
      arguments: { topic: "rust", confidence: 6, group: "Languages" },
    });
    expect(
      text(
        await client.callTool({ name: "update_knowledge", arguments: { topic: "rust", delta: 1 } }),
      ),
    ).toBe("7");
    await client.callTool({ name: "add_group", arguments: { name: "Backend" } });
    expect(
      text(await client.callTool({ name: "remove_group", arguments: { name: "Backend" } })),
    ).toBe("true");
    expect(
      text(await client.callTool({ name: "remove_topic", arguments: { topic: "rust" } })),
    ).toBe("true");

    const log: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "t1",
        topic_id: "python",
        categories: ["python"],
        title: "X",
        level: "mid",
        summary: "s",
        body: "Full lesson body.",
      },
    });
    // The answer says what was saved, by name: the lesson the model has just written is not
    // sent back to it (about 600 tokens that every later call of the session read again).
    expect(Object.keys(log.structuredContent).sort()).toEqual([
      "id",
      "lesson_format",
      "reply_check",
      "timestamp",
      "topic_id",
    ]);
    expect(log.structuredContent).toMatchObject({ id: "t1", topic_id: "python" });
    expect(JSON.parse(log.content[1].text)).toEqual({
      id: "t1",
      timestamp: log.structuredContent.timestamp,
      topic_id: "python",
    });
    expect(stored("t1")).toMatchObject({ body: "Full lesson body.", feedback: null });
    // timestamp is not a tool argument — always the real current time, so rate
    // limiting sees an accurate "last lesson" instant instead of a model's guess.
    expect(Date.now() - new Date(log.structuredContent.timestamp).getTime()).toBeLessThan(60_000);
    // The result must NOT echo the rendered card (the echo made the model re-print
    // it after the tool-approval pause → double card); it carries a conditional
    // self-check instead — inside structuredContent, the only part Claude Code
    // surfaces to the model.
    expect(log.structuredContent.reply_check).toContain("ARGUMENTS are invisible");
    expect(log.structuredContent.reply_check).toContain("Never write it twice");
    // The card shows the saved lesson: the same words, a tip only when the saved body has one.
    expect(log.structuredContent.reply_check).toContain(
      "The card shows the saved body word for word, in the same language:",
    );
    expect(log.structuredContent.reply_check).toContain(
      "A tip appears in the card only if it is in the saved body",
    );
    // The lesson is not in the answer, so the check says where the card's text comes from.
    expect(log.structuredContent.reply_check).toContain(
      "copy it from what you sent, sentence by sentence, changing nothing",
    );
    expect(text(log)).not.toContain("🎓 devcoach");

    // skip_lesson records the decline and resolves the pacing window: pending cue
    // disarmed AND counters restarted (a primed turn resolves before the Stop hook).
    db.withConnection((c) => {
      db.bumpNudge(c, "s-other", "session");
      db.markCuePending(c, "s-skip", "session");
      db.bumpNudge(c, "s-skip", "session");
    });
    const skip: any = await client.callTool({
      name: "skip_lesson",
      arguments: { reason: "pure conversation, nothing technical" },
    });
    expect(text(skip)).toContain("re-armed");
    const cueState = db.withConnection((c) => db.getCueState(c));
    expect(cueState.pending).toBe(false);
    expect(cueState.last_skip_reason).toBe("pure conversation, nothing technical");
    expect(db.withConnection((c) => db.peekNudge(c, "s-skip", "session"))).toBe(-1);
    // …of the session that was asked: another session's counter is its own.
    expect(db.withConnection((c) => db.peekNudge(c, "s-other", "session"))).toBe(1);

    // log_lesson answers a prime the same way: the asked session restarts, the other does not.
    db.withConnection((c) => {
      db.bumpNudge(c, "s-primed", "session");
      db.markSessionAsked(c, "s-primed");
    });
    await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "t-primed",
        topic_id: "python",
        categories: ["python"],
        title: "Primed",
        level: "mid",
        summary: "s",
        body: "Body.",
      },
    });
    expect(db.withConnection((c) => db.peekNudge(c, "s-primed", "session"))).toBe(-1);
    expect(db.withConnection((c) => db.peekNudge(c, "s-other", "session"))).toBe(1);
    await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "t-primed" } });

    // An empty body is rejected — a lesson with no content is useless in the UI.
    const emptyBody: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "t-empty",
        topic_id: "python",
        categories: ["python"],
        title: "X",
        level: "mid",
        summary: "s",
        body: "",
      },
    });
    expect(emptyBody.isError).toBe(true);
    expect(
      JSON.parse(text(await client.callTool({ name: "get_lessons", arguments: { limit: 5 } }))),
    ).toHaveLength(1);
    expect(
      text(
        await client.callTool({
          name: "star_lesson",
          arguments: { lesson_id: "t1", starred: true },
        }),
      ),
    ).toBe("true");
    expect(
      text(
        await client.callTool({
          name: "submit_feedback",
          arguments: { lesson_id: "t1", feedback: "know" },
        }),
      ),
    ).toBe("true");
    // idempotent: same feedback again still true
    expect(
      text(
        await client.callTool({
          name: "submit_feedback",
          arguments: { lesson_id: "t1", feedback: "know" },
        }),
      ),
    ).toBe("true");
    expect(
      text(
        await client.callTool({
          name: "submit_feedback",
          arguments: { lesson_id: "t1", feedback: "understood" },
        }),
      ),
    ).toBe("true");
    const understood: any = await client.callTool({
      name: "get_lessons",
      arguments: { feedback: "understood" },
    });
    expect(JSON.parse(text(understood)).map((l: any) => l.id)).toContain("t1");

    const ok: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "max_per_day", value: "5" },
    });
    expect(ok.structuredContent.max_per_day).toBe(5);
    const bad: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "max_per_day", value: "99" },
    });
    expect(bad.isError).toBe(true);
    const bad2: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "min_gap_minutes", value: "nope" },
    });
    expect(bad2.isError).toBe(true);
    // nudge_in_course: the default is `continue`; `pause` is the opt-in, anything else is refused
    expect(ok.structuredContent.nudge_in_course).toBe("continue");
    const paused: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "nudge_in_course", value: "pause" },
    });
    expect(paused.structuredContent.nudge_in_course).toBe("pause");
    const bad3: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "nudge_in_course", value: "sometimes" },
    });
    expect(bad3.isError).toBe(true);
    await client.callTool({
      name: "update_settings",
      arguments: { key: "nudge_in_course", value: "continue" },
    });

    // nudge_every 0 turns lesson cues off. The briefing carries it, so an agent that is about to
    // volunteer a lesson learns the user turned them off.
    const paceBefore = String(ok.structuredContent.nudge_every);
    const briefingOn: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(JSON.parse(text(briefingOn)).nudge).toBe("on");
    const off: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "nudge_every", value: "0" },
    });
    expect(off.structuredContent.nudge_every).toBe(0);
    const briefingOff: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(JSON.parse(text(briefingOff)).nudge).toBe("off");
    // `nudge` is the CLI's word for it, not a setting of its own
    const bad4: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "nudge", value: "off" },
    });
    expect(bad4.isError).toBe(true);
    await client.callTool({
      name: "update_settings",
      arguments: { key: "nudge_every", value: paceBefore },
    });

    const ui: any = await client.callTool({ name: "open_ui", arguments: { port: 80 } });
    expect(text(ui)).toContain("out of valid range");

    expect(
      text(await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "t1" } })),
    ).toBe("true");
    await client.close();
    await server.close();
  });

  it("log_lesson stores the lesson, not the card: a quoted card passed as body comes off", async () => {
    const { client } = await connect();
    const card = [
      "> `🎓 devcoach` · sqlite · mid",
      ">",
      "> **busy_timeout is a ceiling, not a queue**",
      ">",
      "> Two writers met: the second one failed at once.",
      ">",
      "> ```ts",
      '> db.exec("PRAGMA busy_timeout = 5000");',
      "> ```",
      ">",
      "> 💡 **Senior tip:** keep write transactions short.",
      "",
      "Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)",
    ].join("\n");
    const log: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "quoted-card",
        topic_id: "sqlite",
        categories: ["sqlite"],
        title: "busy_timeout is a ceiling, not a queue",
        level: "mid",
        summary: "s",
        body: card,
      },
    });
    const clean = [
      "Two writers met: the second one failed at once.",
      "",
      "```ts",
      'db.exec("PRAGMA busy_timeout = 5000");',
      "```",
      "",
      "💡 **Senior tip:** keep write transactions short.",
    ].join("\n");
    expect(log.structuredContent.id).toBe("quoted-card");
    // The clean lesson is what the database (hence the dashboard and every share) holds.
    expect(stored("quoted-card")?.body).toBe(clean);
  });

  it("the briefing hands over the lesson format, and a saved lesson names it for the painter", async () => {
    const { client } = await connect();
    const briefing: any = await client.callTool({ name: "get_briefing", arguments: {} });
    // The default: a quote, painted where the client can. Its instructions are quote.md's.
    expect(briefing.structuredContent.lesson_format.name).toBe("quote-color");
    expect(briefing.structuredContent.lesson_format.instructions).toContain(
      "> `🎓 devcoach` · [topic] · [junior|mid|senior]",
    );
    const boxed: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "lesson_format", value: "boxed" },
    });
    expect(boxed.structuredContent.lesson_format).toBe("boxed");
    const refused: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "lesson_format", value: "sparkles" },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain("quote-color, boxed, quote, bands");
    const saved: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "t-format",
        topic_id: "python",
        categories: ["python"],
        title: "Format",
        level: "mid",
        summary: "s",
        body: "Body.",
      },
    });
    expect(saved.structuredContent.lesson_format).toBe("boxed");
    // bands is the one format written differently: the briefing carries its own file.
    await client.callTool({
      name: "update_settings",
      arguments: { key: "lesson_format", value: "bands" },
    });
    const banded: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(banded.structuredContent.lesson_format.name).toBe("bands");
    expect(banded.structuredContent.lesson_format.instructions).toContain(
      "### ──────── 🎓 devcoach ────────",
    );
    await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "t-format" } });
    await client.callTool({
      name: "update_settings",
      arguments: { key: "lesson_format", value: "quote-color" },
    });
  });

  it("the language setting: the briefing hands it over, update_settings checks it, log_lesson names it", async () => {
    const { client } = await connect();
    // auto (the default): nothing is forced, the briefing says so with null
    const auto: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(auto.structuredContent.language).toBeNull();

    const set: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "language", value: "IT" },
    });
    expect(set.structuredContent.language).toBe("it"); // stored canonical
    const briefing: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(briefing.structuredContent.language).toEqual(languagePayload("it"));
    expect(briefing.structuredContent.language).toMatchObject({
      tag: "it",
      name: "Italian",
    });
    const resource: any = await client.readResource({ uri: "devcoach://briefing" });
    expect(JSON.parse(resource.contents[0].text).language.tag).toBe("it");

    const saved: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "t-language",
        topic_id: "python",
        categories: ["python"],
        title: "Lingua",
        level: "mid",
        summary: "s",
        body: "Corpo.",
      },
    });
    expect(saved.structuredContent.reply_check).toContain("in the same language, Italian (it):");

    // a value that is not a language is refused, and nothing changes
    const refused: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "language", value: "italiano" },
    });
    expect(refused.isError).toBe(true);
    expect(text(refused)).toContain(
      "'italiano' is not a language tag devcoach knows, so the language setting was not changed",
    );
    expect(text(refused)).toContain("pt-BR");
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("it");

    const back: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "language", value: "auto" },
    });
    expect(back.structuredContent.language).toBe("auto");
    await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "t-language" } });
  });

  it("the language instructions: the whole lesson, saved and shown, labels and code untouched", () => {
    expect(languagePayload("auto")).toBeNull();
    const pt = languagePayload("pt-BR");
    expect(pt?.name).toBe("Brazilian Portuguese");
    const instructions = languagePayload("it")?.instructions ?? "";
    expect(instructions).toContain("Italian (it), whatever language the conversation is in");
    expect(instructions).toContain("in what you save with log_lesson and in the card alike");
    // …and a course, which the same setting governs
    expect(instructions).toContain("A course is in Italian too: its title and goal, its document");
    expect(instructions).toContain("the questions you ask while exploring prerequisites");
    expect(instructions).toContain("`🎓 devcoach`");
    expect(instructions).toContain("Code, identifiers");
  });

  it("log_lesson never elicits, even when the client declares the capability", async () => {
    // Regression: in the card-last flow log_lesson runs BEFORE the card is visible,
    // so an inline "Did that land?" dialog asked about an unseen lesson (observed
    // live in Claude Code). Feedback is the text line under the card + next-turn
    // submit_feedback — the tool itself must stay a pure, silent save.
    const [ct, st] = InMemoryTransport.createLinkedPair();
    const server = createServer();
    await server.connect(st);
    const client = new Client(
      { name: "t", version: "1.0.0" },
      { capabilities: { elicitation: {} } },
    );
    const elicit = vi.fn(async () => ({
      action: "accept" as const,
      content: { feedback: "know" },
    }));
    client.setRequestHandler("elicitation/create", elicit);
    await client.connect(ct);
    await client.callTool({ name: "complete_onboarding", arguments: { topics: { python: 4 } } });

    const log: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "e1",
        topic_id: "python",
        categories: ["python"],
        title: "Silent save",
        level: "mid",
        summary: "s",
        body: "b",
      },
    });
    expect(elicit).not.toHaveBeenCalled();
    expect(log.structuredContent.id).toBe("e1");
    expect(stored("e1")?.feedback).toBeNull(); // saved without inline feedback
    await client.close();
    await server.close();
  });

  it("reads every resource and the prompt", async () => {
    const { client, server } = await connect();
    await client.callTool({ name: "complete_onboarding", arguments: { topics: { python: 4 } } });
    // Seed a fake Claude Code history so the onboarding resource has a scan to report.
    const home = process.env.HOME as string;
    const histProj = join(home, "projects", "ios-thing");
    mkdirSync(histProj, { recursive: true });
    writeFileSync(join(histProj, "Package.swift"), "// swift-tools-version:6.0");
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ projects: { [histProj]: {} } }));
    for (const uri of [
      "devcoach://profile",
      "devcoach://settings",
      "devcoach://lessons/recent",
      "devcoach://stats",
      "devcoach://taught-topics",
      "devcoach://rate-limit",
      "devcoach://context",
      "devcoach://onboarding",
      "devcoach://briefing",
    ]) {
      const r: any = await client.readResource({ uri });
      expect(r.contents[0].text).toBeTruthy();
    }
    // The onboarding resource merges the history-wide scan with cwd detection.
    const onboarding: any = await client.readResource({ uri: "devcoach://onboarding" });
    const o = JSON.parse(onboarding.contents[0].text);
    expect(o.detected_stack.swift).toBe(6);
    expect(o.scanned_projects).toBeGreaterThanOrEqual(1);
    const ios = o.detected_projects.find((p: any) => p.name === "ios-thing");
    expect(ios.topics).toContain("swift");
    // log_lesson now always stamps the real current time (never a model-supplied
    // value), so a lesson logged by an earlier test in this shared-DB file can make
    // the default 240-minute gap genuinely unmet here — force it open explicitly
    // instead of relying on stale fixed timestamps to look "long ago".
    await client.callTool({
      name: "update_settings",
      arguments: { key: "min_gap_minutes", value: "0" },
    });
    // The aggregated briefing carries the whole pre-lesson read in ONE resource.
    const briefing: any = await client.readResource({ uri: "devcoach://briefing" });
    const b = JSON.parse(briefing.contents[0].text);
    expect(b.onboarding.knowledge_ready).toBe(true);
    expect(b.rate_limit.allowed).toBe(true);
    expect(Array.isArray(b.taught_topics)).toBe(true); // lessons from earlier tests may show
    expect(b.profile.knowledge.map((k: any) => k.topic)).toContain("python");
    expect(typeof b.notebook).toBe("string");
    const byId: any = await client.readResource({ uri: "devcoach://lessons/missing" });
    expect(JSON.parse(byId.contents[0].text).error).toContain("not found");
    const pr: any = await client.getPrompt({ name: "devcoach_instructions" });
    expect(pr.messages[0].content.text.length).toBeGreaterThan(100);
    await client.close();
    await server.close();
  });
});

describe("mcp server error paths", () => {
  // Every DB-backed tool/resource wraps its work in try/catch; force the DB layer
  // to throw and assert the failure branch is taken.
  const dbBackedTools: [string, Record<string, unknown>][] = [
    ["complete_onboarding", { topics: { python: 4 } }],
    [
      "log_lesson",
      {
        id: "x",
        topic_id: "python",
        categories: ["python"],
        title: "t",
        level: "mid",
        summary: "s",
      },
    ],
    ["update_knowledge", { topic: "python", delta: 1 }],
    ["star_lesson", { lesson_id: "x", starred: true }],
    ["delete_lesson", { lesson_id: "x" }],
    ["submit_feedback", { lesson_id: "x", feedback: "know" }],
    ["add_topic", { topic: "go", confidence: 5 }],
    ["remove_topic", { topic: "go" }],
    ["add_group", { name: "G" }],
    ["remove_group", { name: "G" }],
    ["update_settings", { key: "max_per_day", value: "5" }],
    ["share_lesson", { lesson_id: "x" }],
    ["import_lesson", { payload: "devcoach:lesson:1:eJw" }],
    ["create_course", { title: "T", topic_id: "python", goal: "g" }],
    ["add_course_step", { course_id: "x", title: "s", kind: "concept", anchor: "step-1" }],
    ["update_course_progress", { course_id: "x", position: 1, status: "done" }],
  ];

  it("on a database newer than this build: reads work, writes refuse, the briefing says so", async () => {
    const { client, server } = await connect();
    await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "ro-mcp",
        topic_id: "python",
        categories: ["python"],
        title: "Read me",
        level: "mid",
        summary: "s",
        body: "b",
      },
    });
    const raw = db.getConnection(db.DB_PATH);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    try {
      const lessons: any = await client.callTool({ name: "get_lessons", arguments: { limit: 5 } });
      expect(text(lessons)).toContain("ro-mcp");
      const briefing: any = await client.callTool({ name: "get_briefing", arguments: {} });
      expect(briefing.structuredContent.compat).toMatchObject({ readOnly: true, dbSchema: 99 });
      const profile: any = await client.callTool({ name: "get_profile", arguments: {} });
      expect(profile.structuredContent.compat.dbSchema).toBe(99);
      const write: any = await client.callTool({
        name: "submit_feedback",
        arguments: { lesson_id: "ro-mcp", feedback: "know" },
      });
      expect(write.isError).toBe(true);
      expect(text(write)).toContain("schema v99");
    } finally {
      const back = db.getConnection(db.DB_PATH);
      back.exec(`PRAGMA user_version = ${db.SCHEMA_VERSION}`);
      back.close();
      await client.close();
      await server.close();
    }
  });

  it("DB-backed tools return isError when the DB throws", async () => {
    const { client, server } = await connect();
    const spy = vi.spyOn(db, "withConnection").mockImplementation(() => {
      throw new Error("boom");
    });
    for (const [name, args] of dbBackedTools) {
      const r: any = await client.callTool({ name, arguments: args });
      expect(r.isError, `${name} should be isError`).toBe(true);
    }
    // get_lessons degrades to an empty list rather than erroring.
    const lessons: any = await client.callTool({ name: "get_lessons", arguments: { limit: 5 } });
    expect(text(lessons)).toBe("[]");
    spy.mockRestore();
    await client.close();
    await server.close();
  });

  it("log_lesson uses explicit git args over auto-detection", async () => {
    const { client, server } = await connect();
    const log: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "full",
        topic_id: "python",
        categories: ["python"],
        title: "Full",
        level: "mid",
        summary: "s",
        body: "b",
        project: "explicitP",
        repository: "o/r",
        repository_platform: "gitlab",
        branch: "feat",
        commit_hash: "c0ffee",
        folder: "/explicit",
      },
    });
    expect(log.structuredContent.id).toBe("full");
    expect(stored("full")).toMatchObject({
      project: "explicitP",
      repository_platform: "gitlab",
      folder: "/explicit",
    });
    await client.close();
    await server.close();
  });

  it("resources degrade safely when the DB throws", async () => {
    const { client, server } = await connect();
    const spy = vi.spyOn(db, "withConnection").mockImplementation(() => {
      throw new Error("boom");
    });
    for (const uri of [
      "devcoach://profile",
      "devcoach://settings",
      "devcoach://lessons/recent",
      "devcoach://stats",
      "devcoach://taught-topics",
      "devcoach://rate-limit",
      "devcoach://context",
      "devcoach://onboarding",
      "devcoach://briefing",
      "devcoach://lessons/some-id",
    ]) {
      const r: any = await client.readResource({ uri });
      // The catch path must run and yield safe, parseable JSON (an {error} object
      // or an empty collection) — never a thrown exception.
      const parsed = JSON.parse(r.contents[0].text);
      expect(parsed === null || typeof parsed === "object", uri).toBe(true);
    }
    spy.mockRestore();
    await client.close();
    await server.close();
  });
});

describe("mcp lesson sharing", () => {
  async function seeded() {
    const { client, server } = await connect();
    const log: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "share-me",
        topic_id: "sqlite",
        categories: ["sqlite", "node"],
        title: "WAL mode explained",
        level: "mid",
        summary: "Readers never block writers.",
        body: "Body text.\n\n💡 *Senior tip:* enable it.",
        project: "proj",
        folder: "/Users/me/secret/proj",
        repository: "local",
        repository_platform: "local",
      },
    });
    expect(log.isError).toBeFalsy();
    return { client, server };
  }

  it("share_lesson renders text / link / file, never exports the folder", async () => {
    const { client, server } = await seeded();
    const asText: any = await client.callTool({
      name: "share_lesson",
      arguments: { lesson_id: "share-me" },
    });
    expect(asText.isError).toBeFalsy();
    const sc = asText.structuredContent;
    expect(sc.transport).toBe("text");
    expect(sc.code).toMatch(/^devcoach:lesson:1:[A-Za-z0-9_-]+$/);
    expect(sc.text).toContain("WAL mode explained");
    expect(sc.text.trim().endsWith(sc.code)).toBe(true);
    expect(sc.link).toBeNull();
    expect(sc.markdown).toBeNull();
    expect(sc.include_context).toBe(false);
    expect(sc.reply_check).toContain("fenced code block");

    const link: any = await client.callTool({
      name: "share_lesson",
      arguments: { lesson_id: "share-me", transport: "link", shared_by: "Phoenix" },
    });
    expect(link.structuredContent.link).toBe(
      `https://ultimaphoenix.github.io/dev-coach/lesson#${link.structuredContent.code}`,
    );
    expect(link.structuredContent.shared_by).toBe("Phoenix");
    expect(link.structuredContent.text).toBeNull();

    const file: any = await client.callTool({
      name: "share_lesson",
      arguments: { lesson_id: "share-me", transport: "file", include_context: true, shared_by: "" },
    });
    expect(file.structuredContent.filename).toBe("share-me.devcoach.md");
    expect(file.structuredContent.markdown).toContain("format: devcoach.lesson");
    expect(file.structuredContent.markdown).toContain("project:");
    expect(file.structuredContent.markdown).not.toContain("secret");
    expect(file.structuredContent.markdown).not.toContain("folder");
    expect(file.structuredContent.shared_by).toBeNull();
    expect(file.structuredContent.reply_check).toContain("filename");

    const missing: any = await client.callTool({
      name: "share_lesson",
      arguments: { lesson_id: "nope" },
    });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("not found");
    await client.close();
    await server.close();
  });

  it("import_lesson stores a shared lesson once, flags it imported, rejects junk", async () => {
    const { client, server } = await seeded();
    const shared: any = await client.callTool({
      name: "share_lesson",
      arguments: { lesson_id: "share-me", shared_by: "Teammate" },
    });
    await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "share-me" } });

    const imported: any = await client.callTool({
      name: "import_lesson",
      arguments: { payload: shared.structuredContent.text },
    });
    expect(imported.isError).toBeFalsy();
    expect(imported.structuredContent.kind).toBe("shared");
    expect(imported.structuredContent.inserted).toBe(1);
    expect(imported.structuredContent.lesson.id).toBe("share-me");
    expect(imported.structuredContent.lesson.imported).toBe(true);
    expect(imported.structuredContent.lesson.shared_by).toBe("Teammate");
    expect(imported.structuredContent.topic_tracked).toBe(false);
    expect(imported.structuredContent.reply_check).toContain("daily limit");

    const again: any = await client.callTool({
      name: "import_lesson",
      arguments: {
        payload: `https://ultimaphoenix.github.io/dev-coach/lesson#${shared.structuredContent.code}`,
      },
    });
    expect(again.isError).toBeFalsy();
    expect(again.structuredContent.duplicated).toBe(1);
    expect(again.structuredContent.inserted).toBe(0);

    const own: any = await client.callTool({ name: "get_lessons", arguments: { imported: false } });
    expect(JSON.parse(text(own)).map((l: any) => l.id)).not.toContain("share-me");
    const theirs: any = await client.callTool({
      name: "get_lessons",
      arguments: { imported: true },
    });
    expect(JSON.parse(text(theirs)).map((l: any) => l.id)).toEqual(["share-me"]);
    const bySender: any = await client.callTool({
      name: "get_lessons",
      arguments: { shared_by: "Teammate" },
    });
    expect(JSON.parse(text(bySender)).map((l: any) => l.id)).toEqual(["share-me"]);
    const nobody: any = await client.callTool({
      name: "get_lessons",
      arguments: { shared_by: "Nobody" },
    });
    expect(JSON.parse(text(nobody))).toEqual([]);

    const junk: any = await client.callTool({
      name: "import_lesson",
      arguments: { payload: "hello" },
    });
    expect(junk.isError).toBe(true);
    expect(text(junk)).toContain("Not a devcoach lesson");
    await client.close();
    await server.close();
  });

  it("import_lesson fetches a URL and surfaces fetch failures", async () => {
    const { client, server } = await seeded();
    const shared: any = await client.callTool({
      name: "share_lesson",
      arguments: { lesson_id: "share-me" },
    });
    await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "share-me" } });
    const fetchSpy = vi
      .mocked(fetchSharedInput)
      .mockResolvedValueOnce(shared.structuredContent.code)
      .mockRejectedValueOnce(
        new ShareInputError("The URL answered 404 — nothing to import there."),
      );
    try {
      const ok: any = await client.callTool({
        name: "import_lesson",
        arguments: { payload: "https://gist.githubusercontent.com/x/raw/lesson.txt" },
      });
      expect(ok.isError).toBeFalsy();
      expect(ok.structuredContent.inserted).toBe(1);
      const gone: any = await client.callTool({
        name: "import_lesson",
        arguments: { payload: "https://example.com/missing" },
      });
      expect(gone.isError).toBe(true);
      expect(text(gone)).toContain("404");
      // a prompt-injected loopback / private URL is refused by the real guard before any request
      const local: any = await client.callTool({
        name: "import_lesson",
        arguments: { payload: "http://127.0.0.1:7860/settings" },
      });
      expect(local.isError).toBe(true);
      expect(text(local)).toContain("Only public");
    } finally {
      fetchSpy.mockReset();
    }
    await client.close();
    await server.close();
  });

  it("update_settings takes a whole number within its range, and stores nothing else", async () => {
    const { client } = await connect();
    const update = async (key: string, value: string): Promise<any> =>
      client.callTool({ name: "update_settings", arguments: { key, value } });
    const stored = () => db.withConnection((c) => db.getSettings(c));
    const before = stored();
    for (const [key, range, outside] of [
      ["max_per_day", "1 and 20", ["0", "21", "-1"]],
      ["min_gap_minutes", "0 and 1440", ["-1", "1441"]],
      ["nudge_every", "0 and 1000", ["-1", "1001"]],
    ] as const) {
      for (const value of outside) {
        const res = await update(key, value);
        expect(res.isError).toBe(true);
        expect(text(res)).toBe(`${key} must be between ${range}`);
      }
      for (const value of ["nope", "", " ", "2.5", "12abc", "1e2"]) {
        const res = await update(key, value);
        expect(res.isError, `${key} '${value}'`).toBe(true);
        expect(text(res)).toBe(`Value must be an integer, got '${value}'`);
      }
    }
    expect(stored()).toEqual(before);
    expect((await update("min_gap_minutes", " 1440 ")).structuredContent.min_gap_minutes).toBe(
      1440,
    );
    await update("min_gap_minutes", String(before.min_gap_minutes));
  });

  it("update_settings accepts share_name (trimmed, ≤ 80, empty clears)", async () => {
    const { client, server } = await connect();
    const set: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "share_name", value: "  Phoenix  " },
    });
    expect(set.isError).toBeFalsy();
    expect(set.structuredContent.share_name).toBe("Phoenix");
    const tooLong: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "share_name", value: "x".repeat(81) },
    });
    expect(tooLong.isError).toBe(true);
    const cleared: any = await client.callTool({
      name: "update_settings",
      arguments: { key: "share_name", value: "" },
    });
    expect(cleared.structuredContent.share_name).toBeNull();
    await client.close();
    await server.close();
  });
});

describe("mcp open_ui", () => {
  it("reports a dashboard that already answers on the port instead of spawning one", async () => {
    const { startUi } = await import("../src/web/app");
    const server = startUi(0, { handleSignals: false });
    const port = await new Promise<number>((resolve) =>
      server.once("listening", () => resolve((server.address() as { port: number }).port)),
    );
    const { client, server: mcp } = await connect();
    try {
      const r: any = await client.callTool({ name: "open_ui", arguments: { port } });
      expect(r.isError).toBeFalsy();
      expect(text(r)).toBe(`devcoach UI is already running at http://localhost:${port}`);
      expect(server.listening).toBe(true);
    } finally {
      await client.close();
      await mcp.close();
      server.close();
    }
  });

  // Claude Desktop runs the extension on the Node inside itself, and its own program does not act
  // as Node: a child started with it shows nothing, so the dashboard runs in this process.
  it("under Claude Desktop's own Node it serves the dashboard itself, silently, and stops it", async () => {
    const free = createNetServer();
    const port = await new Promise<number>((resolve) =>
      free.listen(0, "127.0.0.1", () => resolve((free.address() as { port: number }).port)),
    );
    await new Promise((resolve) => free.close(resolve));
    const versions = Object.getOwnPropertyDescriptor(process, "versions") as PropertyDescriptor;
    Object.defineProperty(process, "versions", {
      ...versions,
      value: { ...process.versions, electron: "40.0.0" },
    });
    const said = vi.spyOn(console, "log").mockImplementation(() => {});
    const { pingUi } = await import("../src/web/app");
    const { client, server: mcp } = await connect();
    try {
      const r: any = await client.callTool({ name: "open_ui", arguments: { port } });
      expect(text(r)).toBe(`devcoach UI starting at http://localhost:${port}`);
      await vi.waitFor(async () => expect(await pingUi(port)).not.toBeNull());
      expect(said).not.toHaveBeenCalled(); // stdout carries the protocol
      const stopped: any = await client.callTool({ name: "stop_ui", arguments: { port } });
      expect(stopped.structuredContent).toMatchObject({ stopped: true });
      expect(await pingUi(port)).toBeNull();
    } finally {
      Object.defineProperty(process, "versions", versions);
      said.mockRestore();
      await client.close();
      await mcp.close();
    }
  });
});

// A course is read in its document, so the tool that starts the dashboard can also lead there.
describe("courseHowToOpen — the hand-over's tip, in this install's words", () => {
  it("the plugin has its own command, and no `devcoach` on the PATH", () => {
    const ways = courseHowToOpen("js-closures", "claude-plugin");
    expect(ways.prompt).toBe("open my course");
    expect(ways.slash_command).toBe("/devcoach:course continue");
    process.env.DEVCOACH_COMMAND = "devcoach-cli"; // the plugin with no server
    try {
      const cli = courseHowToOpen("js-closures", "claude-plugin");
      expect(cli.slash_command).toBe("/devcoach-cli:course continue");
    } finally {
      delete process.env.DEVCOACH_COMMAND;
    }
    expect(ways.terminal).toBe("npx -y devcoach ui --open");
    expect(ways.page).toBe("http://localhost:7860/courses/js-closures");
  });

  it("an install with the command names it, and has no slash command", () => {
    const ways = courseHowToOpen("js-closures", "homebrew");
    expect(ways.slash_command).toBeNull();
    expect(ways.terminal).toBe("devcoach ui --open");
  });

  it("the file is a link a browser opens: a real file URL of the document", () => {
    const { file } = courseHowToOpen("js-closures", "source");
    expect(file.startsWith("file:///")).toBe(true);
    expect(file.endsWith("/courses/js-closures/index.html")).toBe(true);
    expect(file).not.toContain(" ");
  });
});

describe("mcp open_ui on a course", () => {
  async function runningDashboard() {
    const { startUi } = await import("../src/web/app");
    const server = startUi(0, { handleSignals: false });
    const port = await new Promise<number>((resolve) =>
      server.once("listening", () => resolve((server.address() as { port: number }).port)),
    );
    return { server, port };
  }

  it("answers with the course's page, and opens it only when asked", async () => {
    const { server, port } = await runningDashboard();
    const { client, server: mcp } = await connect();
    vi.mocked(openInBrowser).mockClear();
    try {
      const created: any = await client.callTool({
        name: "create_course",
        arguments: {
          title: "Reading a flame graph",
          topic_id: "performance",
          goal: "Find a hot path",
        },
      });
      const id = created.structuredContent.id;
      const page = `http://localhost:${port}/courses/${id}`;

      const shown: any = await client.callTool({
        name: "open_ui",
        arguments: { port, course_id: id },
      });
      expect(shown.isError).toBeFalsy();
      expect(shown.structuredContent).toEqual({ url: page, dashboard: "running", opened: false });
      expect(text(shown)).toBe(
        `devcoach UI is already running at http://localhost:${port}\nCourse page: ${page}`,
      );
      expect(openInBrowser).not.toHaveBeenCalled();

      const opened: any = await client.callTool({
        name: "open_ui",
        arguments: { port, course_id: id, open: true },
      });
      expect(opened.structuredContent).toEqual({ url: page, dashboard: "running", opened: true });
      expect(text(opened)).toContain("Opened in the browser.");
      expect(openInBrowser).toHaveBeenCalledExactlyOnceWith(page);

      // without a course the page is the dashboard's home, opened the same way
      const home: any = await client.callTool({ name: "open_ui", arguments: { port, open: true } });
      expect(home.structuredContent.url).toBe(`http://localhost:${port}`);
      expect(openInBrowser).toHaveBeenLastCalledWith(`http://localhost:${port}`);

      await client.callTool({
        name: "update_course_progress",
        arguments: { course_id: id, status: "abandoned" },
      });
    } finally {
      await client.close();
      await mcp.close();
      server.close();
    }
  });

  it("refuses a course that does not exist, before starting anything", async () => {
    const { client, server: mcp } = await connect();
    vi.mocked(openInBrowser).mockClear();
    try {
      for (const course_id of ["no-such-course", "../../etc/passwd"]) {
        const r: any = await client.callTool({
          name: "open_ui",
          arguments: { port: 7999, course_id, open: true },
        });
        expect(r.isError).toBe(true);
        expect(text(r)).toContain("get_courses");
      }
      expect(openInBrowser).not.toHaveBeenCalled();
    } finally {
      await client.close();
      await mcp.close();
    }
  });

  it("says when it was asked to open and no dashboard answered", () => {
    const silent = openUiAnswer({
      port: 7860,
      page: "http://localhost:7860/courses/x",
      running: false,
      openAsked: true,
      opened: false,
    });
    expect((silent.result as any).dashboard).toBe("not answering");
    expect((silent.result as any).opened).toBe(false);
    expect((silent.result as any).note).toContain("Try another port");
    expect(silent.text?.[0]).toContain("nothing was opened");

    // a plain start keeps the sentence it always had, and carries no note
    const started = openUiAnswer({
      port: 7860,
      page: "http://localhost:7860",
      running: false,
      openAsked: false,
      opened: false,
    });
    expect(started.text?.[0]).toBe("devcoach UI starting at http://localhost:7860");
    expect(started.result).toEqual({
      url: "http://localhost:7860",
      dashboard: "started",
      opened: false,
    });
  });

  it("waits for a dashboard that is starting, and gives up when none answers", async () => {
    let calls = 0;
    const slow = async () => {
      calls += 1;
      return calls >= 3 ? { version: "x" } : null;
    };
    expect(await dashboardAnswers(7860, slow, 2000)).toBe(true);
    expect(calls).toBe(3);
    expect(await dashboardAnswers(7860, async () => null, 200)).toBe(false);
  });
});

describe("mcp stop_ui", () => {
  it("stops a running dashboard (graceful) and reports when nothing listens", async () => {
    const { startUi } = await import("../src/web/app");
    const server = startUi(0, { handleSignals: false });
    const port = await new Promise<number>((resolve) =>
      server.once("listening", () => resolve((server.address() as { port: number }).port)),
    );
    const closed = new Promise<void>((resolve) => server.once("close", () => resolve()));
    const { client, server: mcp } = await connect();
    try {
      const r: any = await client.callTool({ name: "stop_ui", arguments: { port } });
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent).toEqual({ stopped: true, port });
      await closed; // the http server really closed
      const again: any = await client.callTool({ name: "stop_ui", arguments: { port } });
      expect(again.structuredContent).toEqual({ stopped: false, port });
      const bad: any = await client.callTool({ name: "stop_ui", arguments: { port: 80 } });
      expect(text(bad)).toContain("out of valid range");
    } finally {
      await client.close();
      await mcp.close();
    }
  });

  it("leaves another program on the port alone, and does not claim to have stopped it", async () => {
    const { createServer: createHttpServer } = await import("node:http");
    const methods: (string | undefined)[] = [];
    const other = createHttpServer((req, res) => {
      methods.push(req.method);
      res.end("OK"); // 200 to everything, POST /shutdown included
    });
    const port = await new Promise<number>((resolve) =>
      other.listen(0, "127.0.0.1", () => resolve((other.address() as { port: number }).port)),
    );
    const { client, server: mcp } = await connect();
    try {
      const r: any = await client.callTool({ name: "stop_ui", arguments: { port } });
      expect(r.isError).toBeFalsy();
      expect(r.structuredContent).toEqual({ stopped: false, port });
      expect(text(r)).toBe(`No devcoach UI is running on port ${port}`);
      expect(methods).not.toContain("POST");
    } finally {
      await client.close();
      await mcp.close();
      other.close();
    }
  });
});

describe("mcp courses", () => {
  it("create → write the document → register steps → progress → read back", async () => {
    const { client, server } = await connect();
    await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "logs-lesson",
        topic_id: "math",
        categories: ["math"],
        title: "Logarithms",
        level: "mid",
        summary: "s",
        body: "A log asks: which power?",
        task_context: "computing dB",
      },
    });
    await client.callTool({
      name: "submit_feedback",
      arguments: { lesson_id: "logs-lesson", feedback: "dont_know" },
    });
    const missing: any = await client.callTool({
      name: "create_course",
      arguments: { title: "x", topic_id: "math", lesson_id: "nope" },
    });
    expect(missing.isError).toBe(true);
    expect(text(missing)).toContain("get_lessons");

    const created: any = await client.callTool({
      name: "create_course",
      arguments: {
        title: "From powers to logarithms",
        topic_id: "math",
        goal: "Read a log as 'which power'",
        lesson_id: "logs-lesson",
        prerequisites: [
          { concept: "logarithms", known: false },
          { concept: "powers", known: true },
        ],
      },
    });
    expect(created.isError).toBeFalsy();
    const sc = created.structuredContent;
    expect(sc.id).toBe("from-powers-to-logarithms");
    expect(sc.document_path.endsWith("/courses/from-powers-to-logarithms/index.html")).toBe(true);
    expect(sc.seed_context.task_context).toBe("computing dB");
    expect(sc.reply_check).toContain("add_course_step");
    // The course is handed over, never taught by default: when the last step is registered the
    // user has not opened the document, and a check asked in chat is about a page nobody saw.
    expect(sc.reply_check).toContain("do NOT start teaching it on your own");
    expect(sc.reply_check).toContain("ask ONE yes/no question, whether to open the course now");
    expect(sc.reply_check).toContain("open_ui with course_id and open: true");
    expect(sc.reply_check).toContain("Did the user already say what they want next");
    expect(sc.reply_check).toContain("never the answer to a check");
    expect(sc.reply_check).not.toContain("Teach one step per message");
    // The tip that closes the hand-over travels as data: the commands depend on the install
    // (here a checkout: no `devcoach` on the PATH, no plugin command) and the path is a real URL.
    expect(sc.how_to_open).toEqual({
      prompt: "open my course",
      slash_command: null,
      terminal: "npx -y devcoach ui --open",
      page: "http://localhost:7860/courses/from-powers-to-logarithms",
      file: pathToFileURL(sc.document_path).href,
    });
    expect(sc.reply_check).toContain("with how_to_open exactly as returned");
    // the chat is named as possible, and as the second choice
    expect(sc.reply_check).toContain("can also be taken here in the chat if they ask for it");
    expect(sc.reply_check).toContain("you do not recommend it");
    // auto (the default): no language forced, and the reply_check names none
    expect(sc.language).toBeNull();
    expect(sc.reply_check).not.toContain("the language the user set");
    expect(existsSync(sc.course_dir)).toBe(true);

    // a step needs the document, and the anchor inside it
    const early: any = await client.callTool({
      name: "add_course_step",
      arguments: { course_id: sc.id, title: "Powers", kind: "concept", anchor: "step-1" },
    });
    expect(early.isError).toBe(true);
    expect(text(early)).toContain("no document yet");
    writeFileSync(
      sc.document_path,
      '<!doctype html><section id="step-1">p</section><section id="step-2">l</section>',
    );
    const s1: any = await client.callTool({
      name: "add_course_step",
      arguments: { course_id: sc.id, title: "Powers", kind: "concept", anchor: "step-1" },
    });
    expect(s1.isError).toBeFalsy();
    expect(s1.structuredContent.step.position).toBe(1);
    const bad: any = await client.callTool({
      name: "add_course_step",
      arguments: { course_id: sc.id, title: "Ghost", kind: "check", anchor: "step-9" },
    });
    expect(bad.isError).toBe(true);
    await client.callTool({
      name: "add_course_step",
      arguments: { course_id: sc.id, title: "Logs", kind: "check", anchor: "step-2" },
    });

    const p1: any = await client.callTool({
      name: "update_course_progress",
      arguments: { course_id: sc.id, position: 1, status: "done" },
    });
    expect(p1.structuredContent.status).toBe("active");
    const p2: any = await client.callTool({
      name: "update_course_progress",
      arguments: { course_id: sc.id, position: 2, status: "skipped" },
    });
    expect(p2.structuredContent.status).toBe("completed");
    const gone: any = await client.callTool({
      name: "update_course_progress",
      arguments: { course_id: "nope", status: "abandoned" },
    });
    expect(gone.isError).toBe(true);

    const byLesson: any = await client.callTool({
      name: "get_courses",
      arguments: { lesson_id: "logs-lesson" },
    });
    expect(byLesson.structuredContent.courses).toHaveLength(1);
    expect(byLesson.structuredContent.courses[0].steps).toHaveLength(2);
    expect(byLesson.structuredContent.courses[0].document).toBe("ready");
    // created, and its document not there yet: a model is writing it
    const started: any = await client.callTool({
      name: "create_course",
      arguments: { title: "Still being written", topic_id: "math", goal: "Sum a series" },
    });
    const listed: any = await client.callTool({
      name: "get_courses",
      arguments: { course_id: started.structuredContent.id },
    });
    expect(listed.structuredContent.courses[0].document).toBe("writing");
    await client.callTool({
      name: "update_course_progress",
      arguments: { course_id: started.structuredContent.id, status: "abandoned" },
    });
    const active: any = await client.callTool({
      name: "get_courses",
      arguments: { status: "active" },
    });
    expect(active.structuredContent.courses).toHaveLength(0);
    await client.close();
    await server.close();
  });

  it("a course is written in the language setting: create_course carries it and names it", async () => {
    const { client, server } = await connect();
    await client.callTool({
      name: "update_settings",
      arguments: { key: "language", value: "it" },
    });
    try {
      const created: any = await client.callTool({
        name: "create_course",
        arguments: {
          title: "Dalle potenze ai logaritmi",
          topic_id: "math",
          goal: "Leggere un logaritmo",
        },
      });
      expect(created.isError).toBeFalsy();
      const sc = created.structuredContent;
      expect(sc.language).toEqual(languagePayload("it"));
      expect(sc.reply_check).toContain(
        "Write it in Italian (it), the language the user set for lessons and courses — step " +
          'titles, text, checks, <html lang="it"> — and talk about it in Italian in chat',
      );
      await client.callTool({
        name: "update_course_progress",
        arguments: { course_id: sc.id, status: "abandoned" },
      });
    } finally {
      await client.callTool({
        name: "update_settings",
        arguments: { key: "language", value: "auto" },
      });
      await client.close();
      await server.close();
    }
  });
});

describe("mcp tools for a client that is not a model (an app)", () => {
  it("get_stats and get_settings answer what the resources answer", async () => {
    const { client, server } = await connect();
    const resource = async (uri: string) =>
      JSON.parse(((await client.readResource({ uri })).contents[0] as any).text);
    const stats: any = await client.callTool({ name: "get_stats", arguments: {} });
    expect(stats.isError).toBeFalsy();
    expect(stats.structuredContent).toMatchObject(await resource("devcoach://stats"));
    expect(Object.keys(stats.structuredContent).sort()).toEqual(
      expect.arrayContaining([
        "imported_lessons",
        "lessons_last_24h",
        "lessons_this_week",
        "lessons_today",
        "strongest_topics",
        "total_lessons",
        "weakest_topics",
      ]),
    );
    const settings: any = await client.callTool({ name: "get_settings", arguments: {} });
    expect(settings.isError).toBeFalsy();
    expect(settings.structuredContent).toEqual(await resource("devcoach://settings"));
    expect(settings.structuredContent.nudge_every).toBe(10);
    await client.close();
    await server.close();
  });

  it("get_skill hands over the skill's files: the instructions, a reference, the app template", async () => {
    const { client, server } = await connect();
    const main: any = await client.callTool({ name: "get_skill", arguments: {} });
    expect(main.structuredContent.file).toBe("SKILL.md");
    expect(main.structuredContent.content).toContain("# devcoach — Progressive Coaching");
    expect(main.structuredContent.files).toEqual(
      expect.arrayContaining([
        "SKILL.md",
        "references/app.md",
        "references/course.md",
        "app/index.html",
      ]),
    );
    const reference: any = await client.callTool({
      name: "get_skill",
      arguments: { file: "references/course.md" },
    });
    expect(reference.structuredContent.content).toContain("\n## 4. ");
    const template: any = await client.callTool({
      name: "get_skill",
      arguments: { file: "app/index.html" },
    });
    expect(template.structuredContent.content.startsWith("<!DOCTYPE html>")).toBe(true);
    // where the file is, for a caller that can copy it instead of retyping it
    expect(readFileSync(template.structuredContent.path, "utf8")).toBe(
      template.structuredContent.content,
    );
    expect(template.structuredContent.how_to_read).toContain("instead of retyping");
    // only the skill's own files, by a path of the skill's own shape
    for (const file of [
      "../package.json",
      "references/../../package.json",
      "app/index.js",
      "/etc/passwd",
    ]) {
      const refused: any = await client.callTool({ name: "get_skill", arguments: { file } });
      expect(refused.isError, file).toBe(true);
    }
    const unknown: any = await client.callTool({
      name: "get_skill",
      arguments: { file: "references/nope.md" },
    });
    expect(unknown.isError).toBe(true);
    expect(text(unknown)).toContain("The files are:");
    await client.close();
    await server.close();
  });

  it("save_course_document stores a course's document once, for a caller with no file tools", async () => {
    const { client, server } = await connect();
    const created: any = await client.callTool({
      name: "create_course",
      arguments: { title: "Written by an app", topic_id: "javascript", goal: "Chain two promises" },
    });
    const id = created.structuredContent.id;
    const html =
      '<!DOCTYPE html><html><body><section id="step-1"><h2>One</h2></section>' +
      "<section class=\"step\" id='step-2'><h2>Two</h2></section></body></html>";

    const missing: any = await client.callTool({
      name: "save_course_document",
      arguments: { course_id: "no-such-course", html },
    });
    expect(missing.isError).toBe(true);
    const traversal: any = await client.callTool({
      name: "save_course_document",
      arguments: { course_id: "../../outside", html },
    });
    expect(traversal.isError).toBe(true);
    const noSections: any = await client.callTool({
      name: "save_course_document",
      arguments: { course_id: id, html: "<!DOCTYPE html><p>no steps</p>" },
    });
    expect(noSections.isError).toBe(true);
    expect(text(noSections)).toContain("one per step");
    const tooLarge: any = await client.callTool({
      name: "save_course_document",
      arguments: { course_id: id, html: html + "x".repeat(db.MAX_COURSE_DOCUMENT_BYTES) },
    });
    expect(tooLarge.isError).toBe(true);
    expect(existsSync(created.structuredContent.document_path)).toBe(false);

    const saved: any = await client.callTool({
      name: "save_course_document",
      arguments: { course_id: id, html },
    });
    expect(saved.isError).toBeFalsy();
    expect(saved.structuredContent).toEqual({
      course_id: id,
      document_path: created.structuredContent.document_path,
      bytes: Buffer.byteLength(html),
      sections: ["step-1", "step-2"],
    });
    expect(readFileSync(saved.structuredContent.document_path, "utf8")).toBe(html);
    // the sections it found are what add_course_step registers
    const step: any = await client.callTool({
      name: "add_course_step",
      arguments: { course_id: id, title: "One", kind: "concept", anchor: "step-1" },
    });
    expect(step.isError).toBeFalsy();

    // written once: what is there is never replaced from here
    const again: any = await client.callTool({
      name: "save_course_document",
      arguments: { course_id: id, html: html.replace("One", "Other") },
    });
    expect(again.isError).toBe(true);
    expect(text(again)).toContain("written once");
    expect(readFileSync(saved.structuredContent.document_path, "utf8")).toContain("One");
    await client.close();
    await server.close();
  });
});
