// scripts/battery/cost.mjs: what a lesson costs, counted from a conversation. The conversations
// here are written by hand in the two shapes Claude Code produces (the stream of a battery
// session, a saved transcript): no model is called.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ASKED_AT_PROMPT,
  ASKED_AT_STOP,
  briefly,
  charsPerToken,
  costOf,
  episodesOf,
  PRICES,
  priceAt,
  readConversation,
  report,
} from "../scripts/battery/cost.mjs";

const SCRIPT = join(import.meta.dirname, "..", "scripts", "battery", "cost.mjs");

/** A word that is in every text of these conversations and must never be printed. */
const SAID = "PLUM";
const words = (chars: number) => SAID.repeat(Math.ceil(chars / SAID.length)).slice(0, chars);

const CARD = `> \`🎓 devcoach\` · sql · mid\n>\n> **${SAID}**\n>\n> ${words(600)}`;
const SKILL = `Base directory for this skill: /plugins/devcoach/skills/devcoach\n\n${words(9000)}`;
const PRIME = `devcoach: the lesson pacing threshold will be reached at the end of this turn. ${words(500)}`;
const CUE = `devcoach: a lesson is due for the technical work just completed. ${words(1600)}`;

const text = (said: string) => ({ type: "text", text: said });
const tool = (id: string, name: string, input: object = {}) => ({
  type: "tool_use",
  id,
  name,
  input,
});
const mcp = (id: string, operation: string, input: object = {}) =>
  tool(id, `mcp__plugin_devcoach_devcoach__${operation}`, input);
const usage = (read: number, written: number, output: number) => ({
  input_tokens: 2,
  cache_creation_input_tokens: written,
  cache_read_input_tokens: read,
  output_tokens: output,
});

/** A battery session: Claude Code's stream, with the lines sessions.mjs keeps. */
let calls = 0;
function stream({ perCall = true } = {}) {
  const lines: string[] = [];
  let written = 0;
  const add = (event: object) => lines.push(JSON.stringify({ parent_tool_use_id: null, ...event }));
  const session = {
    /** One model call: what it read, what was new, what it wrote, and its blocks. */
    call(read: number, fresh: number, output: number, ...blocks: object[]) {
      const id = `msg_${++calls}`;
      written += output;
      for (const block of blocks)
        add({
          type: "assistant",
          message: {
            id,
            model: "claude-haiku-5-5",
            usage: usage(read, fresh, 3),
            content: [block],
          },
        });
      if (perCall)
        add({
          type: "stream_event",
          api_message_id: id,
          event: {
            type: "message_delta",
            usage: { ...usage(read, fresh, output), output_tokens_details: { thinking_tokens: 0 } },
          },
        });
      return session;
    },
    answers(id: string, chars: number) {
      const content = [{ type: "tool_result", tool_use_id: id, content: words(chars) }];
      add({ type: "user", message: { content } });
      return session;
    },
    loadsSkill() {
      add({ type: "user", isSynthetic: true, message: { content: [text(SKILL)] } });
      return session;
    },
    hook(event: string, said: string) {
      const output = JSON.stringify({
        hookSpecificOutput: { hookEventName: event, additionalContext: said },
      });
      add({ type: "system", subtype: "hook_response", hook_event: event, output, stdout: output });
      return session;
    },
    ends() {
      const total = { output_tokens: written, output_tokens_details: { thinking_tokens: 0 } };
      add({ type: "result", subtype: "success", usage: total, total_cost_usd: 0.01 });
      written = 0;
      return session;
    },
    text: () => lines.join("\n"),
  };
  return session;
}

/** A primed lesson as the plugin with a server makes it: skill, search, briefing, save, card. */
const primedLesson = (options?: { perCall: boolean }) =>
  stream(options)
    .hook("UserPromptSubmit", PRIME)
    .call(13_000, 9_000, 400, text(words(900)), tool("t1", "Skill", { skill: "devcoach:devcoach" }))
    .answers("t1", 30)
    .loadsSkill()
    .call(
      22_000,
      6_400,
      30,
      tool("t2", "ToolSearch", { query: "select:mcp__plugin_devcoach_devcoach__log_lesson" }),
    )
    .answers("t2", 300)
    .call(28_400, 1_800, 40, mcp("t3", "get_briefing"))
    .answers("t3", 1_900)
    .call(30_200, 700, 800, mcp("t4", "log_lesson", { title: SAID, body: words(1_300) }))
    .answers("t4", 2_400)
    .call(30_900, 1_700, 500, text(`${CARD}\n\nDid that land? ✅ 💡 ❌`))
    .ends();

const only = (conversation: string) => {
  const episodes = episodesOf(readConversation(conversation));
  expect(episodes).toHaveLength(1);
  return episodes[0];
};

describe("a lesson in a battery session", () => {
  const lesson = only(primedLesson().text());

  it("counts the calls that exist only for the lesson", () => {
    expect(lesson).toMatchObject({ kind: "lesson", calls: 4, askedBy: "prompt", mixed: false });
    expect(lesson.uses).toEqual(["Skill", "ToolSearch", "get_briefing", "log_lesson"]);
  });

  it("splits what those calls read into the context and what the lesson added", () => {
    expect(lesson.context).toBe(22_000);
    // 22,000 + 28,400 + 30,200 + 30,900 read, of which four times the context.
    expect(lesson.own).toBe(111_500 - 4 * 22_000);
    expect(lesson.fresh).toBe(6_400 + 1_800 + 700 + 1_700 + 4 * 2);
  });

  it("counts as written the extra calls, and of the first one only the call to the skill", () => {
    const skillCall = JSON.stringify({ skill: "devcoach:devcoach" }).length;
    const share = skillCall / (900 + skillCall);
    expect(lesson.output).toBeCloseTo(30 + 40 + 800 + 500 + 400 * share, 6);
    expect(lesson.isMeasured).toBe(true);
  });

  it("says what stays in the conversation: what was new, less the answer, plus the card", () => {
    const skillCall = JSON.stringify({ skill: "devcoach:devcoach" }).length;
    const answer = 400 * (900 / (900 + skillCall));
    expect(lesson.left).toBeCloseTo(lesson.fresh - answer + 500, 6);
  });

  it("measures what devcoach put in the conversation", () => {
    expect(lesson.sizes).toMatchObject({
      skill: SKILL.length,
      search: 300,
      briefing: 1_900,
      answer: 2_400,
      hook: PRIME.length,
    });
    expect(lesson.sizes.card).toBe(CARD.length + "\n\nDid that land? ✅ 💡 ❌".length);
    expect(lesson.sizes.input).toBeGreaterThan(1_300);
    expect(lesson.hookChars).toBe(PRIME.length);
  });

  it("shares a turn's output by characters where the session kept none for each call", () => {
    const guessed = only(primedLesson({ perCall: false }).text());
    expect(guessed.isMeasured).toBe(false);
    expect(guessed.calls).toBe(4);
    expect(guessed.output).toBeGreaterThan(0);
    expect(guessed.output).toBeLessThan(400 + 30 + 40 + 800 + 500);
  });
});

describe("the other ways a turn ends", () => {
  it("counts the first call too when the stop hook made the turn go on", () => {
    const cued = stream()
      .call(13_000, 9_000, 300, text(words(900)))
      .hook("Stop", CUE)
      .call(22_000, 900, 20, tool("t1", "Skill", { skill: "devcoach" }))
      .answers("t1", 30)
      .loadsSkill()
      .call(22_900, 6_000, 700, mcp("t2", "log_lesson", { body: words(1_200) }))
      .answers("t2", 2_400)
      .call(28_900, 1_600, 450, text(CARD))
      .ends();
    const lesson = only(cued.text());
    expect(lesson).toMatchObject({ kind: "lesson", calls: 3, askedBy: "stop", context: 22_000 });
    expect(lesson.output).toBe(20 + 700 + 450);
    // The cue is inside the first extra call's new tokens: its characters are not added again.
    expect(lesson.hookChars).toBe(0);
    expect(lesson.left).toBe(lesson.fresh - 300 + 450);
  });

  it("reads the operations of the setup with no server from the shell commands", () => {
    const shell = stream()
      .call(13_000, 9_000, 300, text(words(500)), tool("t1", "Skill", { skill: "devcoach" }))
      .answers("t1", 30)
      .loadsSkill()
      .call(22_000, 6_000, 40, tool("t2", "Bash", { command: "devcoach-cli api get_briefing" }))
      .answers("t2", 2_000)
      .call(
        28_000,
        800,
        700,
        tool("t3", "Bash", { command: `devcoach-cli api log_lesson '{"title":"${SAID}"}'` }),
      )
      .answers("t3", 2_500)
      .call(28_800, 1_500, 450, text(CARD))
      .ends();
    const lesson = only(shell.text());
    expect(lesson).toMatchObject({ kind: "lesson", calls: 3, mixed: false });
    expect(lesson.uses).toEqual(["Skill", "get_briefing", "log_lesson"]);
    expect(lesson.sizes).toMatchObject({ briefing: 2_000, answer: 2_500 });
  });

  it("counts a decline", () => {
    const declined = stream()
      .hook("UserPromptSubmit", PRIME)
      .call(13_000, 9_000, 60, text("Canberra"), mcp("t1", "skip_lesson", { reason: SAID }))
      .answers("t1", 70)
      .call(22_000, 200, 5)
      .ends();
    const decline = only(declined.text());
    // The call after the decline writes nothing to show: only the line that closes it says it was made.
    expect(decline).toMatchObject({ kind: "decline", calls: 1, context: 22_000, own: 0 });
    expect(decline.sizes.answer).toBe(70);
    expect(decline.output).toBeGreaterThan(5);
    expect(decline.model).toBe("claude-haiku-5-5");
  });

  it("counts a lesson card that no devcoach call saved: no extra call, the card as output", () => {
    const answer = words(800);
    const inline = stream()
      .hook("UserPromptSubmit", PRIME)
      .call(13_000, 9_000, 600, text(`${answer}\n\n${CARD}`))
      .ends();
    const card = only(inline.text());
    expect(card).toMatchObject({ kind: "card", calls: 0, fresh: 0, own: 0, askedBy: "prompt" });
    expect(card.context).toBe(22_002);
    expect(card.output).toBeCloseTo((600 * CARD.length) / (answer.length + 2 + CARD.length), 6);
    expect(card.left).toBeCloseTo(card.output, 6);
    expect(card.hookChars).toBe(PRIME.length);
  });

  it("counts a turn that was asked and shows nothing as a decline with no call", () => {
    const quiet = stream()
      .hook("UserPromptSubmit", PRIME)
      .call(13_000, 9_000, 20, text("Canberra"))
      .ends();
    expect(only(quiet.text())).toMatchObject({
      kind: "silent",
      calls: 0,
      output: 0,
      hookChars: PRIME.length,
    });
  });

  it("counts two lessons of one session apart, and sees that the second loads no skill", () => {
    const second = stream()
      .call(31_000, 1_200, 300, text(words(700)), mcp("u1", "log_lesson", { body: words(900) }))
      .answers("u1", 2_400)
      .call(32_500, 1_500, 400, text(CARD))
      .ends();
    const both = episodesOf(readConversation(`${primedLesson().text()}\n${second.text()}`));
    expect(both.map((one) => [one.kind, one.calls])).toEqual([
      ["lesson", 4],
      ["lesson", 1],
    ]);
    expect(both[1].sizes.skill).toBe(0);
  });

  it("marks a lesson mixed with other work, and keeps it out of the means", () => {
    const mixed = stream()
      .call(13_000, 9_000, 100, tool("t1", "Skill", { skill: "devcoach" }))
      .answers("t1", 30)
      .call(22_000, 6_000, 300, tool("t2", "Edit", { file_path: "/x", new_string: SAID }))
      .answers("t2", 50)
      .call(28_000, 400, 700, mcp("t3", "log_lesson", {}))
      .answers("t3", 2_400)
      .call(28_400, 1_500, 450, text(CARD))
      .ends();
    expect(only(mixed.text()).mixed).toBe(true);
    const { kinds } = costOf([mixed.text(), primedLesson().text()]);
    expect(kinds.lesson).toMatchObject({ all: 2, counted: 1, calls: 4 });
  });

  it("is no lesson when devcoach did something else, or nothing", () => {
    const query = stream()
      .call(13_000, 9_000, 50, mcp("t1", "get_lessons", { period: "week" }))
      .answers("t1", 900)
      .call(22_000, 400, 200, text(words(300)))
      .ends();
    const plain = stream()
      .call(13_000, 9_000, 50, text(words(300)))
      .ends();
    // A lesson shared as text is a card too, but an old one: nothing was taught in that turn.
    const share = stream()
      .call(13_000, 9_000, 50, mcp("s1", "share_lesson", { lesson_id: "x" }))
      .answers("s1", 1_500)
      .call(22_000, 700, 500, text(CARD))
      .ends();
    expect(episodesOf(readConversation(share.text()))).toEqual([]);
    expect(episodesOf(readConversation(query.text()))).toEqual([]);
    expect(episodesOf(readConversation(plain.text()))).toEqual([]);
  });

  it("leaves a subagent's calls out", () => {
    const aside = JSON.stringify({
      type: "assistant",
      parent_tool_use_id: "toolu_agent",
      message: {
        id: "msg_aside",
        usage: usage(1, 1, 1),
        content: [mcp("a1", "log_lesson", {})],
      },
    });
    expect(episodesOf(readConversation(aside))).toEqual([]);
  });
});

describe("a Claude Code transcript", () => {
  const line = (event: object) =>
    JSON.stringify({ isSidechain: false, parentUuid: "p", sessionId: "s", ...event });
  const answer = (id: string, read: number, fresh: number, output: number, block: object) =>
    line({
      type: "assistant",
      message: {
        id,
        model: "claude-sonnet-5-6",
        usage: usage(read, fresh, output),
        content: [block],
      },
    });
  const result = (id: string, chars: number) =>
    line({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: id, content: words(chars) }] },
    });
  const transcript = [
    line({ type: "user", message: { content: `fix ${SAID}` } }),
    // One line for each block of the same call: the last one has the whole output.
    answer("m1", 40_000, 2_000, 8, text(words(700))),
    answer("m1", 40_000, 2_000, 350, text(words(100))),
    line({ type: "attachment", attachment: { type: "hook_additional_context", content: [CUE] } }),
    answer("m2", 42_000, 900, 30, tool("t1", "Skill", { skill: "devcoach:devcoach" })),
    result("t1", 30),
    line({ type: "user", isMeta: true, message: { content: [text(SKILL)] } }),
    answer("m3", 42_900, 6_100, 650, mcp("t2", "log_lesson", { body: words(1_000) })),
    result("t2", 2_400),
    answer("m4", 49_000, 1_500, 420, text(CARD)),
    line({ type: "user", message: { content: [text(`thanks ${SAID}`)] } }),
    answer("m5", 50_500, 500, 40, text(words(80))),
    JSON.stringify({
      type: "assistant",
      isSidechain: true,
      message: { id: "m6", usage: usage(1, 1, 1), content: [mcp("t9", "skip_lesson", {})] },
    }),
  ].join("\n");

  it("knows the hooks by the words they really open with", () => {
    // A transcript keeps a hook's text, not which hook it was. The recorded output of the hooks
    // holds the two openings, so new words there cannot make the count wrong in silence.
    const golden = join(import.meta.dirname, "golden", "hooks-output.json");
    const recorded = JSON.parse(readFileSync(golden, "utf8"))["lesson due"];
    const asks = (hook: string): string =>
      JSON.parse(recorded[hook].stdout).hookSpecificOutput.additionalContext;
    expect(asks("stop-hook").startsWith(ASKED_AT_STOP)).toBe(true);
    expect(asks("prompt-hook").startsWith(ASKED_AT_PROMPT)).toBe(true);
  });

  it("starts a turn at what the user typed, and reads the usage from the call's lines", () => {
    const lesson = only(transcript);
    expect(lesson).toMatchObject({
      kind: "lesson",
      model: "claude-sonnet-5-6",
      calls: 3,
      askedBy: "stop",
      context: 42_000,
      isMeasured: true,
    });
    expect(lesson.output).toBe(30 + 650 + 420);
    expect(lesson.left).toBe(lesson.fresh - 350 + 420);
    expect(lesson.sizes).toMatchObject({ skill: SKILL.length, answer: 2_400, hook: CUE.length });
  });
});

describe("the price of a lesson", () => {
  const { kinds, charsPerToken: ratio } = costOf([primedLesson().text()]);
  const lesson = kinds.lesson;

  it("grows with the context by the extra calls, and with nothing else", () => {
    const { read } = PRICES.sonnet;
    const small = priceAt(lesson, 25_000, PRICES.sonnet);
    const large = priceAt(lesson, 400_000, PRICES.sonnet);
    expect(large - small).toBeCloseTo((4 * 375_000 * read) / 1e6, 9);
  });

  it("adds what the later calls of the session read again", () => {
    const { read } = PRICES.fable;
    const alone = priceAt(lesson, 100_000, PRICES.fable);
    const followed = priceAt(lesson, 100_000, PRICES.fable, 50);
    expect(followed - alone).toBeCloseTo((50 * lesson.left * read) / 1e6, 9);
  });

  it("prices Haiku's long prompts at their own rate", () => {
    const under = priceAt(lesson, 100_000, PRICES.haiku);
    const over = priceAt(lesson, 100_001, PRICES.haiku);
    expect(over / under).toBeGreaterThan(4.9);
  });

  it("turns the hook's characters into tokens with the ratio it measured, or the assumed one", () => {
    // Three results can be measured: the skill's text, the briefing, the save's answer. Each
    // against the tokens the next call found new, less what the call before had written.
    const chars = 30 + SKILL.length + 1_900 + 2_400;
    const tokens = 6_402 - 400 + (702 - 40) + (1_702 - 800);
    expect(ratio.samples).toBe(3);
    expect(ratio.value).toBeCloseTo(chars / tokens, 6);
    expect(lesson.hook).toBeCloseTo(PRIME.length / ratio.value, 6);
    const unmeasured = [readConversation(primedLesson({ perCall: false }).text())];
    expect(charsPerToken(unmeasured)).toEqual({ value: 3, samples: 0 });
  });

  it("compares a flow with no devcoach call at the same context", () => {
    const inline = stream()
      .hook("UserPromptSubmit", PRIME)
      .call(13_000, 9_000, 600, text(`${words(800)}\n\n${CARD}`))
      .ends();
    const { card } = costOf([inline.text()]).kinds;
    for (const context of [25_000, 400_000])
      expect(priceAt(card, context, PRICES.opus)).toBeLessThan(
        priceAt(lesson, context, PRICES.opus),
      );
    expect(priceAt(card, 25_000, PRICES.opus)).toBe(priceAt(card, 400_000, PRICES.opus));
  });
});

describe("what is printed", () => {
  const conversations = [
    primedLesson().text(),
    stream()
      .call(13_000, 9_000, 60, text(SAID), mcp("t1", "skip_lesson", { reason: SAID }))
      .answers("t1", 70)
      .call(22_000, 200, 5)
      .ends()
      .text(),
  ];

  it("is numbers and names of operations: never a word of the conversation", () => {
    const cost = costOf(conversations);
    const lines = report(cost, { contexts: [50_000], laterCalls: 10 }).join("\n");
    expect(lines).toContain("A lesson saved with log_lesson: 1");
    expect(lines).toContain("A decline, with skip_lesson: 1");
    expect(lines).toContain("extra model calls             4.0 (4 to 4)");
    expect(lines).toContain("50,000");
    expect(lines).not.toContain(SAID);
    expect(JSON.stringify(cost)).not.toContain(SAID);
    for (const episode of cost.episodes) expect(briefly(episode)).not.toContain(SAID);
  });

  it("shows a kind apart for each way to it: a hook asked, or nobody did", () => {
    const asked = primedLesson().text();
    const byHand = stream()
      .call(13_000, 9_000, 300, text(words(700)), mcp("h1", "log_lesson", { body: words(900) }))
      .answers("h1", 2_400)
      .call(22_300, 1_500, 400, text(CARD))
      .ends()
      .text();
    const cost = costOf([asked, byHand]);
    expect(cost.kinds.lesson).toMatchObject({ all: 2, calls: 2.5 });
    expect(cost.kinds.lesson.ways.hook).toMatchObject({ all: 1, calls: 4 });
    expect(cost.kinds.lesson.ways.nobody).toMatchObject({ all: 1, calls: 1 });
    const lines = report(cost).join("\n");
    expect(lines).toContain("A lesson saved with log_lesson, that a hook asked for: 1");
    expect(lines).toContain("A lesson saved with log_lesson, that no hook asked for: 1");
    expect(lines).not.toContain("A lesson saved with log_lesson: 2");
    expect(costOf([asked]).kinds.lesson.ways).toBeUndefined();
  });

  it("says so when there is nothing to count", () => {
    expect(report(costOf([""])).join("\n")).toContain("No lesson and no decline");
  });

  it("runs as a command over a folder, as text and as JSON", () => {
    const folder = mkdtempSync(join(tmpdir(), "devcoach-cost-"));
    conversations.forEach((conversation, i) => {
      writeFileSync(join(folder, `session-${i}.jsonl`), conversation);
    });
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
    const shown = run(folder, "--context", "30000");
    expect(shown.status).toBe(0);
    expect(shown.stdout).toContain("What a lesson costs: 2 conversations");
    expect(shown.stdout).not.toContain(SAID);
    const json = JSON.parse(run("--json", folder).stdout);
    expect(json.kinds.lesson.calls).toBe(4);
    expect(json.episodes.map((one: { file: string }) => one.file)).toEqual([
      "session-0.jsonl",
      "session-1.jsonl",
    ]);
    expect(run(join(folder, "nothing-here")).status).toBe(2);
    expect(run(folder, "--context", "many").status).toBe(2);
  });
});
