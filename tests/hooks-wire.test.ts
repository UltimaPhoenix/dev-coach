// The golden record of what every hook hands back to its agent: the exact stdout of the eight
// hook subcommands (Claude Code, Gemini CLI, Codex CLI, the legacy pair) in each state that
// changes the answer — no database, no profile, a lesson due, a notebook update due, a stop that
// must stay silent. The cue and prime texts are tuned word by word; tests/golden/hooks-output.json
// was recorded before the decisions were pulled out of the process wrapper, and must not move.
// It moved once since, on purpose: Claude Code's stop-stage cue became context added to the Stop
// event instead of a `decision: "block"` (the same texts, another envelope; Codex and Gemini as
// they were). And once more: the notebook's update is asked for when it is due (core/notebook.ts),
// by the prompt hooks too, and the cue no longer counts lessons.
// The decisions themselves (src/api/hooks.ts) are held to the same record: what a hook process
// prints is the object its decision returns, and nothing else.
// That record is the MCP transport's wording, today's. A setup that reaches devcoach through the
// shell sets DEVCOACH_TRANSPORT=cli, and the same hooks then say how to run the operations as
// commands: tests/golden/hooks-output.cli.json holds those words just as firmly.
import { existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { HOOK_NAMES, hookNamed } from "../src/api/hooks";
import { type HookPayload, runHook } from "../src/cli/hooks";
import * as db from "../src/core/db";
import { parseLesson } from "../src/core/models";

const HOOKS = [
  "stop-hook",
  "prompt-hook",
  "gemini-stop-hook",
  "gemini-prompt-hook",
  "codex-stop-hook",
  "codex-prompt-hook",
  "onboard-hook",
  "lesson-ready",
] as const;

const payload = (over: Partial<HookPayload> = {}): HookPayload => ({
  stop_hook_active: false,
  permission_mode: "default",
  session_id: "golden",
  ...over,
});

/** Run a hook as the process would, capturing what it writes and how it exits. */
function runAsProcess(cmd: string, input: HookPayload): { stdout: string; exit: number | null } {
  const written: string[] = [];
  const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk: any) => {
    written.push(String(chunk));
    return true;
  });
  let exit: number | null = null;
  const leave = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    exit = code ?? 0;
    throw new Error("__exit__");
  }) as never);
  try {
    runHook(cmd, input);
  } catch (err) {
    if ((err as Error).message !== "__exit__") throw err;
  } finally {
    out.mockRestore();
    leave.mockRestore();
  }
  return { stdout: written.join(""), exit };
}

type Recorded = Record<string, Record<string, { stdout: string; exit: number | null }>>;

// The trace of every decision (DEVCOACH_HOOK_DEBUG=1) is recorded too: it is what a bug report
// carries, and each line names the hook that decided.
beforeAll(() => {
  process.env.DEVCOACH_HOOK_DEBUG = "1";
});
afterAll(() => {
  delete process.env.DEVCOACH_HOOK_DEBUG;
});

/** What the decision alone returns, with no process around it (and no line in the trace). */
function decide(cmd: string, input: HookPayload): object | null {
  process.env.DEVCOACH_HOOK_DEBUG = "0";
  try {
    return hookNamed(cmd)?.(input) ?? null;
  } finally {
    process.env.DEVCOACH_HOOK_DEBUG = "1";
  }
}

/**
 * Every hook in one state, twice from the same counters (a cue resets them): the decision
 * alone, then the process. The process prints the decision's object on one line, or nothing.
 */
function everyHook(
  state: string,
  input: HookPayload,
  reset: () => void = () => {},
): Recorded[string] {
  const hooks: Recorded[string] = {};
  for (const cmd of HOOKS) {
    reset();
    const decided = decide(cmd, input);
    reset();
    const ran = runAsProcess(cmd, input);
    expect(ran.stdout, `${state} / ${cmd}`).toBe(decided ? `${JSON.stringify(decided)}\n` : "");
    hooks[cmd] = ran;
  }
  return hooks;
}

const seedProfile = (): void =>
  db.withConnection((c) => {
    db.upsertKnowledge(c, "typescript", 5);
    db.setSetting(c, "nudge_every", "1"); // every eligible stop cues
    db.setSetting(c, "min_gap_minutes", "0");
    db.setSetting(c, "max_per_day", "99");
  });

const freshCounters = (): void =>
  db.withConnection((c) =>
    c.exec("DELETE FROM nudge_state; UPDATE cue_state SET pending = 0, last_cue_at = NULL;"),
  );

const addLessons = (count: number): void =>
  db.withConnection((c) => {
    for (let n = 1; n <= count; n++) {
      db.insertLesson(
        c,
        parseLesson({
          id: `golden-${n}`,
          timestamp: new Date(Date.UTC(2026, 0, n)), // long ago: the rate limit stays out of it
          topic_id: `topic-${n}`,
          categories: [],
          title: `Lesson ${n}`,
          level: "mid",
          summary: "s",
          body: "b",
        }),
      );
    }
  });

/**
 * Every hook in every state that changes the answer, from an empty data folder: what each
 * printed, and the trace of the decisions without its times.
 */
function recordEveryState(): { recorded: Recorded; trace: string } {
  rmSync(db.DEVCOACH_DIR, { recursive: true, force: true });
  const recorded: Recorded = {};
  const record = (state: string, input: HookPayload, reset?: () => void): void => {
    recorded[state] = everyHook(state, input, reset);
  };

  // No database at all: onboarding never ran, and no hook creates the file.
  record("no database", payload());
  record("no database, forced continuation", payload({ stop_hook_active: true }));
  record("no database, plan mode", payload({ permission_mode: "plan" }));
  record("no database, no session", payload({ session_id: null, permission_mode: null }));

  // A database with no profile in it.
  db.withConnection((c) => c.exec("DELETE FROM knowledge"));
  record("no profile", payload());
  record("no profile, plan mode", payload({ permission_mode: "plan" }));

  // A profile, and pacing out of the way: a lesson is due on every eligible stop.
  seedProfile();
  record("lesson due", payload(), freshCounters);
  record("lesson due, forced continuation", payload({ stop_hook_active: true }), freshCounters);
  record("lesson due, plan mode", payload({ permission_mode: "plan" }), freshCounters);

  // Lessons since the notebook was last written, long ago: its update goes with the next one.
  writeFileSync(db.LEARNING_STATE_PATH, "# devcoach — Coaching Notebook\n");
  utimesSync(
    db.LEARNING_STATE_PATH,
    new Date(Date.UTC(2026, 0, 1)),
    new Date(Date.UTC(2026, 0, 1)),
  );
  addLessons(9);
  record("lesson due, notebook update due", payload(), freshCounters);

  // Cues turned off, and a hook nobody knows.
  db.withConnection((c) => db.setSetting(c, "nudge_every", "0"));
  record("cues off", payload(), freshCounters);
  recorded["unknown hook"] = { frobnicate: runAsProcess("frobnicate", payload()) };

  // A hook always exits 0, and says one JSON object on one line or nothing.
  for (const [state, hooks] of Object.entries(recorded)) {
    for (const [cmd, { stdout, exit }] of Object.entries(hooks)) {
      expect(exit, `${state} / ${cmd}`).toBe(0);
      if (stdout !== "") {
        expect(stdout.endsWith("\n"), `${state} / ${cmd}`).toBe(true);
        expect(stdout.trimEnd().includes("\n"), `${state} / ${cmd}`).toBe(false);
        expect(typeof JSON.parse(stdout), `${state} / ${cmd}`).toBe("object");
      }
    }
  }
  // One line per decision: `<local time> <hook> <session, 8 chars> <what was decided>`.
  const trace = readFileSync(join(db.DEVCOACH_DIR, "hook.log"), "utf8")
    .split("\n")
    .map((line) => line.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d /, "<time> "))
    .join("\n");
  return { recorded, trace };
}

const golden = (name: string): string => join(import.meta.dirname, "golden", name);
const pretty = (recorded: Recorded): string => `${JSON.stringify(recorded, null, 2)}\n`;
/** Every text a hook handed to the model in a run: the cues and the primes. */
const said = (recorded: Recorded): string[] =>
  Object.values(recorded)
    .flatMap((hooks) => Object.values(hooks))
    .filter(({ stdout }) => stdout !== "")
    .map(({ stdout }) => {
      const out = JSON.parse(stdout);
      return (out.reason ?? out.hookSpecificOutput?.additionalContext) as string;
    });

describe("what every hook writes, as recorded", () => {
  it("in each state that changes the answer", async () => {
    const { recorded, trace } = recordEveryState();
    await expect(pretty(recorded)).toMatchFileSnapshot(golden("hooks-output.json"));
    await expect(trace).toMatchFileSnapshot(golden("hooks-trace.txt"));
  });

  it("with DEVCOACH_TRANSPORT=cli: the same hooks in the same states, the operations as commands", async () => {
    const mcp = recordEveryState();
    process.env.DEVCOACH_TRANSPORT = "cli";
    try {
      const cli = recordEveryState();
      await expect(pretty(cli.recorded)).toMatchFileSnapshot(golden("hooks-output.cli.json"));
      // Only the words change: the same hooks speak in the same states, for the same reasons.
      expect(cli.trace).toBe(mcp.trace);
      const silence = (recorded: Recorded) =>
        Object.entries(recorded).map(([state, hooks]) => [
          state,
          Object.entries(hooks).map(([cmd, { stdout }]) => [cmd, stdout === ""]),
        ]);
      expect(silence(cli.recorded)).toEqual(silence(mcp.recorded));
      // No text of this run sends the model to an MCP tool or a resource…
      for (const text of said(cli.recorded)) {
        expect(text).not.toMatch(/\bMCP\b|resource|`[a-z_]+` tool\b|devcoach tool calls/);
        // …and every operation it names is a `devcoach api` command.
        expect(text).toMatch(/`devcoach api (get_onboarding|get_briefing|skip_lesson)\b/);
      }
      // The command is the one this setup runs devcoach with (a lesson is due again for this).
      process.env.DEVCOACH_COMMAND = 'node "/opt/dc/launch.mjs"';
      db.withConnection((c) => db.setSetting(c, "nudge_every", "1"));
      freshCounters();
      const named = runAsProcess("stop-hook", payload()).stdout;
      const cue = JSON.parse(named).hookSpecificOutput.additionalContext;
      expect(cue).toContain(
        '`node "/opt/dc/launch.mjs" api skip_lesson \'{"reason":"<one line, no apostrophe: why no lesson>"}\'`',
      );
      // What a cue has the model TYPE is one single-quoted JSON argument, never the stdin form: a
      // model fills stdin with a heredoc, and Claude Code refuses one that holds a brace beside a
      // quote (2.1.340: "Contains brace with quote character"), which JSON always does.
      expect(cue).toContain(
        "`node \"/opt/dc/launch.mjs\" api log_lesson '<json>'` silently, with the lesson as ONE " +
          "JSON object in single quotes (an apostrophe inside it is written `'\\''`; no heredoc)",
      );
      for (const text of said(cli.recorded)) expect(text).not.toMatch(/ api [a-z_]+ -\B|on stdin/);
    } finally {
      delete process.env.DEVCOACH_TRANSPORT;
      delete process.env.DEVCOACH_COMMAND;
    }
  });
});

describe("the hook path stays lean and complete", () => {
  const src = join(import.meta.dirname, "..", "src");

  it("every stop loads the process wrapper, the decisions and core — nothing else", () => {
    const files = new Set<string>();
    const packages = new Set<string>();
    const visit = (file: string): void => {
      if (files.has(file)) return;
      files.add(file);
      for (const [, target] of readFileSync(file, "utf8").matchAll(
        /(?:from|import\()\s*["']([^"']+)["']/g,
      )) {
        if (!target?.startsWith(".")) {
          if (target && !target.startsWith("node:")) packages.add(target);
          continue;
        }
        const base = resolve(dirname(file), target);
        const found = [`${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(existsSync);
        if (found) visit(found);
      }
    };
    visit(join(src, "cli", "hooks.ts"));
    const loaded = [...files].map((file) => relative(src, file).replaceAll("\\", "/")).sort();
    const outsideCore = loaded.filter((file) => !file.startsWith("core/"));
    // The operations registry, the MCP server, the CLI and the dashboard never load on a stop.
    expect(outsideCore).toEqual(["api/hooks.ts", "api/transport.ts", "cli/hooks.ts", "version.ts"]);
    // core/ brings zod (models) and fflate (share): no other package, and never the MCP SDK,
    // Commander or Hono.
    expect([...packages].sort()).toEqual(["fflate", "zod"]);
  });

  it("bin.ts routes exactly the hooks that exist to the lean path", () => {
    const bin = readFileSync(join(src, "bin.ts"), "utf8");
    const literal = /const HOOK_CMDS = new Set\(\[([^\]]+)\]\)/.exec(bin)?.[1] ?? "";
    const routed = [...literal.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
    expect(routed.sort()).toEqual([...HOOK_NAMES].sort());
    expect([...HOOK_NAMES].sort()).toEqual([...HOOKS].sort());
    expect(hookNamed("frobnicate")).toBeUndefined();
    expect(hookNamed("toString")).toBeUndefined();
  });
});
