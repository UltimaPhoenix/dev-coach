import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { parseHookPayload, runCli } from "../src/cli/commands";
import { inspectSkillCopy, writeSkillCopy } from "../src/cli/skill-copy";
import { displayWidth } from "../src/cli/term";
import { claudeDesktopConfigPath, claudeDesktopDir } from "../src/core/claude-desktop";
import * as courses from "../src/core/courses";
import * as db from "../src/core/db";
import { parseLesson } from "../src/core/models";
import { displayPath } from "../src/core/runtime";
import { buildSharePayload, encodeShareCode } from "../src/core/share";
import { fetchSharedInput } from "../src/core/share-fetch";
import { readSkill, readSkillFiles } from "../src/skill";
import { VERSION } from "../src/version";

vi.mock("../src/core/share-fetch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/core/share-fetch")>();
  return { ...actual, fetchSharedInput: vi.fn(actual.fetchSharedInput) };
});

// Drop a fake executable on a throwaway PATH dir so install can exercise the `claude` CLI branch.
function fakeBin(name: string, script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "dc-bin-"));
  writeFileSync(join(dir, name), script, { mode: 0o755 });
  return dir;
}
const cleanClaudeSettings = (): string => {
  const p = join(process.env.HOME as string, ".claude", "settings.json");
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, "{}");
  return p;
};

async function run(args: string[]): Promise<{ out: string; code: number | null }> {
  const lines: string[] = [];
  const logSpy = vi.spyOn(console, "log").mockImplementation((...a) => lines.push(a.join(" ")));
  const errSpy = vi.spyOn(console, "error").mockImplementation((...a) => lines.push(a.join(" ")));
  const errWriteSpy = vi.spyOn(process.stderr, "write").mockImplementation((s: any) => {
    lines.push(String(s));
    return true;
  });
  // Commander writes --help / --version to stdout; capture it too.
  const outWriteSpy = vi.spyOn(process.stdout, "write").mockImplementation((s: any) => {
    lines.push(String(s));
    return true;
  });
  let code: number | null = null;
  const exitSpy = vi.spyOn(process, "exit").mockImplementation(((c?: number) => {
    code = c ?? 0;
    throw new Error("__exit__");
  }) as never);
  const argv = process.argv;
  process.argv = ["node", "bin", ...args];
  try {
    await runCli();
  } catch (e) {
    if ((e as Error).message !== "__exit__") throw e;
  } finally {
    process.argv = argv;
    logSpy.mockRestore();
    errSpy.mockRestore();
    errWriteSpy.mockRestore();
    outWriteSpy.mockRestore();
    exitSpy.mockRestore();
  }
  return { out: lines.join("\n"), code };
}

describe("cli", () => {
  it("welcome, version, unknown", async () => {
    expect((await run([])).out).toContain("devcoach");
    expect((await run(["-v"])).out).toContain("devcoach");
    expect((await run(["frobnicate"])).code).toBe(2);
  });

  it("hooks: onboard-hook then lesson-ready", async () => {
    db.withConnection((c) =>
      c.exec(
        "DELETE FROM knowledge; DELETE FROM knowledge_groups; DELETE FROM knowledge_group_names;",
      ),
    );
    // No profile → emit the onboarding cue on stdout (Claude Code: context added to the Stop
    // event, which keeps the turn going), exit 0 (not an error).
    const onb = await run(["onboard-hook"]);
    expect(onb.code).toBe(0);
    expect(onb.out).toContain('"hookEventName":"Stop"');
    expect(onb.out).toContain("complete_onboarding");
    db.withConnection((c) => {
      db.upsertKnowledge(c, "python", 4);
      db.setSetting(c, "nudge_every", "1"); // every stop is eligible: pacing out of the way
    });
    // Profile exists → silent: exit 0 with no payload.
    const silent = await run(["onboard-hook"]);
    expect(silent.code).toBe(0);
    expect(silent.out).not.toContain("hookSpecificOutput");
    // Lesson due → the cue carrying the self-contained directive.
    const lr = await run(["lesson-ready"]);
    expect(lr.code).toBe(0);
    expect(lr.out).toContain('"hookEventName":"Stop"');
    expect(lr.out).toContain("log_lesson");
    expect(lr.out).toContain("get_briefing");
    expect(lr.out).toContain("notebook");
  });

  it("lesson-ready gates the notebook update to every 10 lessons", async () => {
    const seed = (n: number) =>
      db.withConnection((c) => {
        c.exec("DELETE FROM lessons");
        for (let i = 0; i < n; i++) {
          db.insertLesson(
            c,
            parseLesson({
              id: `seed-${i}`,
              timestamp: "2026-01-01T00:00:00Z",
              topic_id: "python",
              categories: [],
              title: "T",
              level: "mid",
              summary: "s",
            }),
          );
        }
        db.upsertKnowledge(c, "python", 4);
        db.setSetting(c, "nudge_every", "1"); // isolate the notebook-checkpoint gate
      });
    seed(5); // next lesson is #6 → not a checkpoint → skip the notebook update
    expect((await run(["lesson-ready"])).out).toContain("Skip the notebook update this time");
    seed(9); // next lesson is #10 → checkpoint → update the notebook
    const due = await run(["lesson-ready"]);
    expect(due.out).toContain("notebook checkpoint");
    expect(due.out).toContain("references/calibration.md");
  });

  it("lesson-ready paces the cue by nudge_every (interaction counter)", async () => {
    db.withConnection((c) => {
      c.exec("DELETE FROM lessons; DELETE FROM nudge_state;");
      db.upsertKnowledge(c, "python", 4);
      db.setSetting(c, "nudge_every", "2");
    });
    // 1st eligible stop → counter 1 < 2 → silent
    expect((await run(["lesson-ready"])).out).not.toContain("hookSpecificOutput");
    // 2nd → counter 2 ≥ 2 → cue
    expect((await run(["lesson-ready"])).out).toContain('"hookEventName":"Stop"');
  });

  it("lesson-ready resets pacing on emission (no cue storm) and retries while pending", async () => {
    db.withConnection((c) => {
      c.exec("DELETE FROM lessons; DELETE FROM nudge_state; UPDATE cue_state SET pending = 0;");
      db.upsertKnowledge(c, "python", 4);
      db.setSetting(c, "nudge_every", "2");
      db.setSetting(c, "min_gap_minutes", "0");
      db.setSetting(c, "max_per_day", "99");
    });
    expect((await run(["lesson-ready"])).out).not.toContain("hookSpecificOutput");
    const cue = await run(["lesson-ready"]);
    expect(cue.out).toContain('"hookEventName":"Stop"');
    // the new compact cue invokes the skill and offers the explicit no-op path
    expect(cue.out).toContain("devcoach` skill");
    expect(cue.out).toContain("skip_lesson");
    expect(cue.out).toContain("systemMessage");
    // the stop right after a cue is silent again (reset-on-emission)…
    expect((await run(["lesson-ready"])).out).not.toContain("hookSpecificOutput");
    // …and the unresolved cue re-fires at the retry threshold
    expect((await run(["lesson-ready"])).out).toContain('"hookEventName":"Stop"');
  });

  it("prompt-hook primes only when the next stop reaches the threshold", async () => {
    db.withConnection((c) => {
      c.exec("DELETE FROM lessons; DELETE FROM nudge_state; UPDATE cue_state SET pending = 0;");
      db.upsertKnowledge(c, "python", 4);
      db.setSetting(c, "nudge_every", "2");
      db.setSetting(c, "min_gap_minutes", "0");
      db.setSetting(c, "max_per_day", "99");
    });
    // counter 0 → next stop is 1/2 → no prime
    expect((await run(["prompt-hook"])).out).not.toContain("additionalContext");
    db.withConnection((c) => db.bumpNudge(c, "__nosession__", "session"));
    // counter 1 → next stop reaches 2/2 → prime, without bumping
    const primed = await run(["prompt-hook"]);
    expect(primed.out).toContain("additionalContext");
    expect(primed.out).toContain("skip_lesson");
    expect(db.withConnection((c) => db.peekNudge(c, "__nosession__", "session"))).toBe(1);
  });

  it("doctor reports wiring, pacing, and a verdict — and always exits 0", async () => {
    cleanClaudeSettings();
    db.withConnection((c) => {
      db.upsertKnowledge(c, "python", 4);
      db.setSetting(c, "nudge_every", "2");
    });
    const r = await run(["doctor"]);
    expect(r.code).toBeNull(); // never process.exit(≠0)
    expect(r.out).toContain("devcoach doctor");
    expect(r.out).toContain("no devcoach hooks");
    expect(r.out).toContain("onboarding complete");
    expect(r.out).toContain("nudge_every=2");
    expect(r.out).toContain("Verdict");
    // No launcher any more: nothing starts devcoach but the client, and no line names one.
    process.env.DEVCOACH_LAUNCHER = "devcoach plugin · devcoach 9.9.9 · /tmp/runtime/9.9.9";
    try {
      expect((await run(["doctor"])).out).not.toContain("Runtime:");
    } finally {
      delete process.env.DEVCOACH_LAUNCHER;
    }

    writeFileSync(join(process.env.HOME as string, ".claude", "settings.json"), "{bad json");
    expect((await run(["doctor"])).out).toContain("not valid JSON");

    // plugin + settings.json hooks at once → double-count warning
    writeFileSync(
      join(process.env.HOME as string, ".claude", "settings.json"),
      JSON.stringify({
        enabledPlugins: { "devcoach@marketplace": true },
        hooks: { Stop: [{ hooks: [{ type: "command", command: "devcoach stop-hook" }] }] },
      }),
    );
    expect((await run(["doctor"])).out).toContain("registered TWICE");

    // release + beta channel both enabled → each ships the hooks
    writeFileSync(
      join(process.env.HOME as string, ".claude", "settings.json"),
      JSON.stringify({
        enabledPlugins: { "devcoach@ultimaphoenix": true, "devcoach@ultimaphoenix-beta": true },
      }),
    );
    const both = (await run(["doctor"])).out;
    expect(both).toContain("2 devcoach plugins enabled");
    expect(both).toContain("devcoach@ultimaphoenix-beta");
  });

  // Claude Desktop starts devcoach from its own config with its own PATH, which it prints in its
  // log. The fixture is the real log of a failed start (2026-10-05): six `Failed to spawn process:
  // No such file or directory`, nothing from devcoach. Doctor must say which of the two causes.
  // On Linux both paths follow XDG_CONFIG_HOME, which CI runners set: pin it inside the sandbox
  // HOME for these tests so doctor and install never look at the runner's real config.
  const desktopPaths = (home: string) => {
    if (process.platform !== "darwin") process.env.XDG_CONFIG_HOME = join(home, ".config");
    return process.platform === "darwin"
      ? {
          config: join(
            home,
            "Library",
            "Application Support",
            "Claude",
            "claude_desktop_config.json",
          ),
          log: join(home, "Library", "Logs", "Claude", "mcp-server-devcoach.log"),
        }
      : {
          config: join(home, ".config", "Claude", "claude_desktop_config.json"),
          log: join(home, ".config", "Claude", "logs", "mcp-server-devcoach.log"),
        };
  };
  const savedXdg = process.env.XDG_CONFIG_HOME;
  const restoreXdg = () => {
    if (savedXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = savedXdg;
  };

  it.skipIf(process.platform === "win32")(
    "doctor checks Claude Desktop's entry on the PATH from Desktop's own log",
    async () => {
      cleanClaudeSettings();
      const home = process.env.HOME as string;
      const { config, log } = desktopPaths(home);
      mkdirSync(dirname(config), { recursive: true });
      mkdirSync(dirname(log), { recursive: true });
      const hostBin = mkdtempSync(join(tmpdir(), "dc-desktop-path-"));
      const fixture = readFileSync(
        join(__dirname, "fixtures", "claude-desktop-mcp-devcoach.log"),
        "utf8",
      ).replace(
        /paths: \[[\s\S]*?\[length\]: \d+/,
        `paths: [\n      '${hostBin}',\n      [length]: 1`,
      );
      writeFileSync(log, fixture);
      try {
        writeFileSync(config, JSON.stringify({ mcpServers: {} }));
        expect((await run(["doctor"])).out).toContain("not registered — add it with");

        // yesterday's case: the bare name is on no directory of Desktop's PATH
        writeFileSync(
          config,
          JSON.stringify({ mcpServers: { devcoach: { command: "devcoach", args: ["mcp"] } } }),
        );
        const bare = (await run(["doctor"])).out;
        expect(bare).toContain("registered: devcoach mcp");
        expect(bare).toContain("`devcoach` is not found on Claude Desktop's PATH (from its log)");
        expect(bare).toContain(`log: ${displayPath(log)}`);
        expect(bare).toContain(
          "last error in it (2026-10-05 07:35 +00:00): Failed to spawn process: No such file or directory",
        );

        // the other cause: the file exists, its #! interpreter does not
        const script = join(hostBin, "devcoach");
        writeFileSync(script, "#!/opt/gone/node\n", { mode: 0o755 });
        const interp = (await run(["doctor"])).out;
        expect(interp).toContain(
          `command resolves to ${script} on Claude Desktop's PATH (from its log)`,
        );
        expect(interp).toContain("its interpreter /opt/gone/node does not exist");
      } finally {
        rmSync(dirname(config), { recursive: true, force: true });
        rmSync(dirname(log), { recursive: true, force: true });
        restoreXdg();
      }
    },
  );

  it("Claude Desktop: beside a Claude Code plugin, doctor says the app's Code sessions get both", async () => {
    const settings = cleanClaudeSettings();
    const config = claudeDesktopConfigPath();
    const desktop = async (): Promise<string> => {
      const report = (await run(["doctor"])).out;
      const from = report.indexOf("Claude Desktop\n");
      return report.slice(from, report.indexOf("\n\n", from));
    };
    const enable = (...ids: string[]): void =>
      writeFileSync(
        settings,
        JSON.stringify({ enabledPlugins: Object.fromEntries(ids.map((id) => [id, true])) }),
      );
    mkdirSync(dirname(config), { recursive: true });
    writeFileSync(
      config,
      JSON.stringify({
        mcpServers: { devcoach: { command: "npx", args: ["-y", "devcoach", "mcp"] } },
      }),
    );
    try {
      // devcoach in Claude Desktop alone: the app's Code sessions get one devcoach
      expect(await desktop()).not.toContain("Code sessions");

      enable("devcoach@ultimaphoenix");
      const both = await desktop();
      expect(both).toContain("registered: npx -y devcoach mcp");
      expect(both).toContain(
        "Code sessions opened in the Claude desktop app load this server beside Claude Code's " +
          "own (devcoach@ultimaphoenix): devcoach's tools are listed twice there.",
      );
      expect(both).toContain("Replies are still counted once");
      expect(both).toContain("devcoach uninstall --claude-desktop");
      // a fact, not a fault: no mark in front of it
      expect(both).not.toMatch(/[✗→] Code sessions/);

      // the plugin with no server brings no second one
      enable("devcoach-cli@ultimaphoenix");
      expect(await desktop()).not.toContain("Code sessions");
      enable("devcoach-cli@ultimaphoenix", "devcoach@ultimaphoenix-beta");
      expect(await desktop()).toContain("Claude Code's own (devcoach@ultimaphoenix-beta)");

      // not registered in Claude Desktop: nothing of it reaches the app's Code sessions
      writeFileSync(config, JSON.stringify({ mcpServers: {} }));
      enable("devcoach@ultimaphoenix");
      expect(await desktop()).not.toContain("Code sessions");
    } finally {
      rmSync(config, { force: true });
      cleanClaudeSettings();
    }
  });

  it("Claude Desktop: beside the extension, install adds no second registration and doctor names a double one", async () => {
    const extension = join(
      claudeDesktopDir(),
      "Claude Extensions",
      "local.mcpb.ultimaphoenix.devcoach",
    );
    const config = claudeDesktopConfigPath();
    mkdirSync(extension, { recursive: true });
    writeFileSync(
      join(extension, "manifest.json"),
      JSON.stringify({ name: "devcoach", version: "9.9.9" }),
    );
    // another extension, and a folder with no manifest, are not devcoach
    mkdirSync(join(claudeDesktopDir(), "Claude Extensions", "local.mcpb.someone.else"), {
      recursive: true,
    });
    try {
      rmSync(config, { force: true });
      const installed = await run(["install", "--claude-desktop"]);
      expect(installed.out).toContain(
        "Skipped — the devcoach extension is installed in Claude Desktop",
      );
      expect(existsSync(config)).toBe(false);
      const fine = await run(["doctor"]);
      expect(fine.out).toContain("installed as an extension (devcoach 9.9.9)");
      expect(fine.out).not.toContain("Claude Desktop twice");

      // The double registration: a config entry under the same name.
      writeFileSync(
        config,
        JSON.stringify({
          mcpServers: { devcoach: { command: "/opt/homebrew/bin/devcoach", args: ["mcp"] } },
        }),
      );
      const doubled = await run(["doctor"]);
      expect(doubled.out).toContain("devcoach is in Claude Desktop twice");
      expect(doubled.out).toContain("requires a resolvable entry point");
      expect(doubled.out).toContain("devcoach uninstall --claude-desktop");
      expect((await run(["install", "--claude-desktop"])).out).toContain(
        "devcoach is in Claude Desktop twice",
      );

      await run(["uninstall", "--claude-desktop"]);
      expect((await run(["doctor"])).out).not.toContain("Claude Desktop twice");
    } finally {
      rmSync(join(claudeDesktopDir(), "Claude Extensions"), { recursive: true, force: true });
      rmSync(config, { force: true });
    }
  });

  it.skipIf(process.platform === "win32")(
    "install writes Claude Desktop an absolute command — npx when devcoach only lives in npx's cache",
    async () => {
      const { config } = desktopPaths(process.env.HOME as string);
      const savedPath = process.env.PATH;
      try {
        const real = fakeBin("devcoach", "#!/bin/sh\necho 0.0.0\n");
        process.env.PATH = real;
        await run(["install", "--claude-desktop", "--force"]);
        expect(JSON.parse(readFileSync(config, "utf8")).mcpServers.devcoach).toEqual({
          command: join(real, "devcoach"),
          args: ["mcp"],
        });

        // `npx -y devcoach install` puts npx's cache first on PATH: that path will vanish
        const npxBin = join(
          mkdtempSync(join(tmpdir(), "dc-npxcache-")),
          "_npx",
          "0123",
          "node_modules",
          ".bin",
        );
        mkdirSync(npxBin, { recursive: true });
        writeFileSync(join(npxBin, "devcoach"), "#!/bin/sh\n", { mode: 0o755 });
        process.env.PATH = npxBin;
        await run(["install", "--claude-desktop", "--force"]);
        expect(JSON.parse(readFileSync(config, "utf8")).mcpServers.devcoach).toEqual({
          command: "npx",
          args: ["-y", "devcoach", "mcp"],
        });
      } finally {
        process.env.PATH = savedPath;
        rmSync(dirname(config), { recursive: true, force: true });
        restoreXdg();
      }
    },
  );

  it("DEVCOACH_HOOK_DEBUG=1 logs hook decisions to ~/.devcoach/hook.log", async () => {
    db.withConnection((c) => {
      c.exec("DELETE FROM nudge_state;");
      db.upsertKnowledge(c, "python", 4);
      db.setSetting(c, "nudge_every", "5");
    });
    process.env.DEVCOACH_HOOK_DEBUG = "1";
    try {
      await run(["lesson-ready"]);
    } finally {
      delete process.env.DEVCOACH_HOOK_DEBUG;
    }
    const logFile = join(process.env.HOME as string, ".devcoach", "hook.log");
    expect(readFileSync(logFile, "utf8")).toContain("lesson-ready - paced");
  });

  it("set accepts/validates nudge_every and nudge_scope", async () => {
    expect((await run(["set", "nudge_every", "5"])).out).toContain("Set nudge_every");
    expect((await run(["set", "nudge_every", "abc"])).code).toBe(1);
    expect((await run(["set", "nudge_scope", "global"])).out).toContain("Set nudge_scope");
    expect((await run(["set", "nudge_scope", "bogus"])).code).toBe(1);
    expect((await run(["settings"])).out).toContain("nudge_scope");
  });

  it("nudge_every 0 turns lesson cues off; set nudge off|on are the words for it", async () => {
    const before = db.withConnection((c) => db.getSettings(c).nudge_every);
    await run(["set", "nudge_every", "25"]);

    // the number itself
    const zero = await run(["set", "nudge_every", "0"]);
    expect(zero.out).toContain("Set nudge_every = 0");
    expect(zero.out).toContain("Lesson cues are off");
    expect(db.withConnection((c) => db.getSettings(c).nudge_every)).toBe(0);
    expect((await run(["settings"])).out).toMatch(/nudge_every\s*│\s*0 \(off\)/);
    const one = await run(["set", "nudge_every", "1"]);
    expect(one.out).toContain("A lesson cue on every reply");
    expect((await run(["set", "nudge_every", "25"])).out).not.toContain("Lesson cue");
    const invalid = await run(["set", "nudge_every", "never"]);
    expect(invalid.code).toBe(1);
    expect(invalid.out).toContain("0 = off");

    // the shortcut: off is 0; on restores the default pace, or leaves a pace that is already on
    const off = await run(["set", "nudge", "off"]);
    expect(off.out).toContain("Set nudge_every = 0");
    expect(off.out).toContain("Lesson cues are off");
    expect(db.withConnection((c) => db.getSettings(c).nudge_every)).toBe(0);
    expect((await run(["set", "nudge", "on"])).out).toContain("Set nudge_every = 10");
    expect(db.withConnection((c) => db.getSettings(c).nudge_every)).toBe(10);
    await run(["set", "nudge_every", "25"]);
    expect((await run(["set", "nudge", "on"])).out).toContain("Set nudge_every = 25");
    const bogus = await run(["set", "nudge", "sometimes"]);
    expect(bogus.code).toBe(1);
    expect(bogus.out).toContain("on | off");
    // no row of its own: `nudge` is a word for nudge_every, not a setting
    expect((await run(["settings"])).out).not.toMatch(/│ nudge\s+│/);

    await run(["set", "nudge_every", String(before)]);
  });

  it("set refuses a number out of its range, or text that is not one, and stores nothing", async () => {
    const stored = () => db.withConnection((c) => db.getSettings(c));
    const before = stored();
    const refused: [string, string, string[]][] = [
      ["max_per_day", "from 1 to 20", ["abc", "", " ", "0", "21", "-1", "2.5", "12abc", "1e2"]],
      ["min_gap_minutes", "from 0 to 1440", ["abc", "", "-1", "1441", "2.5", "12abc"]],
      ["nudge_every", "from 0 to 1000 (0 = off)", ["abc", "", "-1", "1001", "2.5", "12abc"]],
    ];
    for (const [key, range, values] of refused) {
      for (const value of values) {
        const { out, code } = await run(["set", key, value]);
        expect(code, `${key} '${value}'`).toBe(1);
        expect(out).toContain(`Invalid ${key} '${value}'`);
        expect(out).toContain(range);
        expect(out.split("\n")).toHaveLength(1);
      }
    }
    expect(stored()).toEqual(before);
    // 0 lessons a day reads like "stop the lessons": the line names the setting that does it
    expect((await run(["set", "max_per_day", "0"])).out).toContain("devcoach set nudge off");
    expect((await run(["set", "max_per_day", "21"])).out).not.toContain("nudge off");
  });

  it("set takes both ends of a range, and stores the number without the spaces around it", async () => {
    const stored = () => db.withConnection((c) => db.getSettings(c));
    const before = stored();
    for (const [key, values] of [
      ["max_per_day", [1, 20]],
      ["min_gap_minutes", [0, 1440]],
      ["nudge_every", [0, 1000]],
    ] as const) {
      for (const value of values) {
        const { out, code } = await run(["set", key, ` ${value} `]);
        expect(code).toBeNull();
        expect(out).toContain(`Set ${key} = ${value}`);
        expect(stored()[key]).toBe(value);
      }
      db.withConnection((c) => db.setSetting(c, key, String(before[key])));
    }
    expect(stored()).toEqual(before);
  });

  it("set accepts/validates nudge_in_course, and settings lists it", async () => {
    expect((await run(["settings"])).out).toMatch(/nudge_in_course\s*│\s*continue/);
    expect((await run(["set", "nudge_in_course", "pause"])).out).toContain(
      "Set nudge_in_course = pause",
    );
    expect(db.withConnection((c) => db.getSettings(c).nudge_in_course)).toBe("pause");
    const bogus = await run(["set", "nudge_in_course", "sometimes"]);
    expect(bogus.code).toBe(1);
    expect(bogus.out).toContain("continue | pause");
    await run(["set", "nudge_in_course", "continue"]);
    expect(db.withConnection((c) => db.getSettings(c).nudge_in_course)).toBe("continue");
  });

  it("set accepts/validates lesson_format, and settings lists it", async () => {
    expect((await run(["settings"])).out).toMatch(/lesson_format\s*│\s*quote-color/);
    expect((await run(["set", "lesson_format", "boxed"])).out).toContain(
      "Set lesson_format = boxed",
    );
    expect(db.withConnection((c) => db.getSettings(c).lesson_format)).toBe("boxed");
    const bogus = await run(["set", "lesson_format", "sparkles"]);
    expect(bogus.out).toContain("Use: quote-color | boxed | quote | bands");
    expect(db.withConnection((c) => db.getSettings(c).lesson_format)).toBe("boxed");
    await run(["set", "lesson_format", "quote-color"]);
  });

  it("set accepts/validates language, stores it canonical, and settings names it", async () => {
    expect((await run(["settings"])).out).toMatch(/│ language\s*│\s*auto/);
    expect((await run(["set", "language", "pt_br"])).out).toContain(
      "Set language = pt-BR (Brazilian Portuguese)",
    );
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("pt-BR");
    expect((await run(["settings"])).out).toMatch(
      /│ language\s*│\s*pt-BR \(Brazilian Portuguese\)/,
    );
    const bogus = await run(["set", "language", "italiano"]);
    expect(bogus.code).toBe(1);
    expect(bogus.out).toContain("Invalid language 'italiano'");
    expect(bogus.out).toContain("it, en, de, pt-BR, zh-Hant");
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("pt-BR");
    expect((await run(["set", "language", "AUTO"])).out).toContain("Set language = auto");
    expect(db.withConnection((c) => db.getSettings(c).language)).toBe("auto");
  });

  it("set lesson_format previews the card; with no value and no terminal it names the formats", async () => {
    const boxed = await run(["set", "lesson_format", "boxed"]);
    expect(boxed.out).toMatch(/╭─+╮/);
    expect(boxed.out).toContain("🎓 devcoach · redis · senior");
    expect(boxed.out).toContain("Painted by devcoach in Claude Code");
    const bands = await run(["set", "lesson_format", "bands"]);
    expect(bands.out).toContain("──────── 🎓 devcoach ────────");
    const bare = await run(["set", "lesson_format"]);
    expect(bare.out).toContain(
      "lesson_format needs a value here: quote-color | boxed | quote | bands",
    );
    expect(db.withConnection((c) => db.getSettings(c).lesson_format)).toBe("bands");
    const other = await run(["set", "max_per_day"]);
    expect(other.out).toContain("Missing value. Use: devcoach set max_per_day <value>");
    await run(["set", "lesson_format", "quote-color"]);
  });

  it("parseHookPayload: extracts stop_hook_active and permission_mode", () => {
    expect(parseHookPayload(JSON.stringify({ stop_hook_active: true })).stop_hook_active).toBe(
      true,
    );
    expect(parseHookPayload(JSON.stringify({ stop_hook_active: false })).stop_hook_active).toBe(
      false,
    );
    expect(parseHookPayload(JSON.stringify({ permission_mode: "plan" })).permission_mode).toBe(
      "plan",
    );
    expect(parseHookPayload(JSON.stringify({ permission_mode: "default" })).permission_mode).toBe(
      "default",
    );
    const empty = parseHookPayload("not json");
    expect(empty.stop_hook_active).toBe(false);
    expect(empty.permission_mode).toBeNull();
  });

  it("knowledge + group + settings commands", async () => {
    expect(
      (await run(["knowledge-add", "rust", "--confidence", "6", "--group", "Languages"])).out,
    ).toContain("Added");
    expect((await run(["profile"])).out).toContain("Knowledge Map");
    expect((await run(["group-add", "Backend"])).out).toContain("ready");
    expect((await run(["group-assign", "rust", "Backend"])).out).toContain("Moved");
    expect((await run(["group-assign", "rust", "Other"])).out).toContain("Other");
    expect((await run(["group-assign", "missing", "X"])).code).toBe(1);
    expect((await run(["group-remove", "Backend"])).out).toContain("Removed group");
    expect((await run(["knowledge-remove", "rust"])).out).toContain("Removed");
    expect((await run(["set", "max_per_day", "5"])).out).toContain("Set max_per_day");
    expect((await run(["set", "bad", "5"])).code).toBe(1);
    expect((await run(["settings"])).out).toContain("max_per_day");
    expect((await run(["stats"])).out).toContain("Coaching Stats");
  });

  it("courses / course list and show a course", async () => {
    expect((await run(["courses"])).out).toContain("No courses yet");
    const course = db.withConnection((c) =>
      courses.createCourse(c, {
        title: "CLI course",
        topic_id: "python",
        goal: "See it in the terminal",
        prerequisites: [{ concept: "loops", known: true }],
      }),
    );
    const before = (await run(["course", course.id])).out;
    expect(before).toContain("not written yet");
    expect(before).toContain("No steps registered yet");
    writeFileSync(courses.documentPath(course.id), '<section id="step-1">x</section>');
    db.withConnection((c) => {
      courses.addStep(c, course.id, { title: "Loops", kind: "concept", anchor: "step-1" });
      courses.setStepStatus(c, course.id, 1, "done");
    });
    const list = (await run(["courses"])).out;
    expect(list).toContain("CLI course");
    expect(list).toContain("1/1");
    expect(list).toContain("completed");
    const show = (await run(["course", course.id])).out;
    expect(show).toContain("✓ loops");
    expect(show).toContain("1. Loops");
    expect(show).toContain("index.html");
    expect(show).not.toContain("--resume");
    expect((await run(["course", "missing"])).code).toBe(1);

    // set aside: the list and the course say how to take it up again, and --resume does
    db.withConnection((c) => {
      courses.setStepStatus(c, course.id, 1, "todo");
      courses.setCourseStatus(c, course.id, "abandoned");
    });
    expect((await run(["courses"])).out).toContain(
      "Resume an abandoned course: devcoach course <id> --resume",
    );
    expect((await run(["course", course.id])).out).toContain(
      `Set aside. Resume it: devcoach course ${course.id} --resume`,
    );
    const resumed = (await run(["course", course.id, "--resume"])).out;
    expect(resumed).toContain("Resumed: the course is active again");
    expect(resumed).toMatch(/Status:.*active/);
    expect((await run(["courses"])).out).not.toContain("--resume");
    db.withConnection((c) => {
      courses.setStepStatus(c, course.id, 1, "done");
      courses.setCourseStatus(c, course.id, "abandoned");
    });
    expect((await run(["course", course.id, "--resume"])).out).toContain(
      "Every step is done or skipped: the course is completed.",
    );
    expect((await run(["course", "missing", "--resume"])).code).toBe(1);
  });

  it("lesson commands (lesson/star/feedback/delete)", async () => {
    db.withConnection((c) =>
      db.insertLesson(
        c,
        parseLesson({
          id: "c1",
          timestamp: "2026-06-16T10:00:00Z",
          topic_id: "python",
          categories: ["python"],
          title: "Cli",
          level: "mid",
          summary: "s",
          branch: "main",
          commit_hash: "abcdef1",
        }),
      ),
    );
    expect((await run(["lessons"])).out).toContain("Cli");
    expect((await run(["lesson", "c1"])).out).toContain("Cli");
    expect((await run(["lesson", "missing"])).code).toBe(1);
    expect((await run(["star", "c1"])).out).toContain("starred");
    expect((await run(["unstar", "c1"])).out).toContain("unstarred");
    expect((await run(["star", "missing"])).code).toBe(1);
    expect((await run(["feedback", "c1", "know"])).out).toContain("confidence");
    expect((await run(["feedback", "c1", "clear"])).out).toContain("cleared");
    expect((await run(["feedback", "missing", "know"])).code).toBe(1);
    expect((await run(["feedback", "c1", "bogus"])).code).toBe(1);
    expect((await run(["delete", "c1"])).out).toContain("deleted");
    expect((await run(["delete", "c1"])).code).toBe(1);
  });

  it("backup + restore", async () => {
    db.withConnection((c) => db.upsertKnowledge(c, "go", 5));
    const file = join(mkdtempSync(join(tmpdir(), "dc-cli-")), "b.zip");
    expect((await run(["backup", file])).out).toContain("Backup saved");
    expect((await run(["restore", file])).out).toContain("restored");
    expect((await run(["restore", "/no/such/file.zip"])).code).toBe(1);
  });

  it("install writes Claude Desktop config", async () => {
    const r = await run(["install", "--claude-desktop", "--force"]);
    expect(r.out).toContain("Installed into");
  });

  it("install reports (and never clobbers) a malformed Claude Code settings file", async () => {
    const settings = join(process.env.HOME as string, ".claude", "settings.json");
    mkdirSync(dirname(settings), { recursive: true });
    const broken = "{ bad json,, }";
    writeFileSync(settings, broken);
    const savedPath = process.env.PATH;
    process.env.PATH = ""; // avoid spawning the real `claude` CLI — exercise the JSON path directly
    try {
      const r = await run(["install", "--claude-code", "--force"]);
      expect(r.out).toContain("is not valid JSON"); // friendly message, no stack trace
      expect(r.code).toBeNull(); // did not crash / exit non-zero
      expect(readFileSync(settings, "utf8")).toBe(broken); // left untouched
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("install via a present `claude` CLI registers + writes/repairs the hooks", async () => {
    const settings = cleanClaudeSettings();
    const binDir = fakeBin("claude", "#!/bin/sh\nexit 0\n");
    const savedPath = process.env.PATH;
    process.env.PATH = binDir;
    try {
      const r = await run(["install", "--claude-code", "--force"]);
      expect(r.out).toContain("Registered via");
      expect(r.out).toContain("Hooks installed");
      const saved = JSON.parse(readFileSync(settings, "utf8"));
      expect(saved.hooks.Stop).toHaveLength(1);
      expect(saved.hooks.Stop[0].hooks[0].command).toContain("stop-hook");
      expect(saved.hooks.Stop[0].hooks[0].timeout).toBe(60);
      expect(saved.hooks.UserPromptSubmit[0].hooks[0].command).toContain("prompt-hook");
      expect(saved.hooks.UserPromptSubmit[0].hooks[0].timeout).toBe(30);

      // re-run without --force → current layout, left alone
      expect((await run(["install", "--claude-code"])).out).toContain("Already installed");

      // legacy two-entry Stop layout (pre-0.8) is repaired WITHOUT --force,
      // leaving foreign hooks untouched
      saved.hooks.Stop = [
        { hooks: [{ type: "command", command: "npx -y devcoach onboard-hook" }] },
        { hooks: [{ type: "command", command: "npx -y devcoach lesson-ready" }] },
        { hooks: [{ type: "command", command: "my-other-tool --check" }] },
      ];
      saved.hooks.UserPromptSubmit = undefined;
      writeFileSync(settings, JSON.stringify(saved));
      expect((await run(["install", "--claude-code"])).out).toContain("Hooks installed");
      const repaired = JSON.parse(readFileSync(settings, "utf8"));
      const stopCmds = repaired.hooks.Stop.flatMap((e: any) => e.hooks.map((h: any) => h.command));
      expect(stopCmds).toHaveLength(2); // merged devcoach entry + the foreign hook
      expect(stopCmds.some((cmd: string) => cmd.includes("stop-hook"))).toBe(true);
      expect(stopCmds.some((cmd: string) => cmd.includes("my-other-tool"))).toBe(true);
      expect(stopCmds.some((cmd: string) => cmd.includes("lesson-ready"))).toBe(false);
      expect(repaired.hooks.UserPromptSubmit).toHaveLength(1);

      // dev-tree layouts spell it `dev-coach` (not `devcoach`) — they must be swept
      // too, or they double-count interactions alongside the current entry (seen live)
      repaired.hooks.Stop = [
        {
          hooks: [
            { type: "command", command: "node /Users/x/dev/dev-coach/dist/bin.js onboard-hook" },
          ],
        },
        {
          hooks: [
            { type: "command", command: "node /Users/x/dev/dev-coach/dist/bin.js lesson-ready" },
          ],
        },
        { hooks: [{ type: "command", command: "/opt/homebrew/bin/devcoach stop-hook" }] },
      ];
      writeFileSync(settings, JSON.stringify(repaired));
      expect((await run(["install", "--claude-code"])).out).toContain("Hooks installed");
      const swept = JSON.parse(readFileSync(settings, "utf8"));
      expect(swept.hooks.Stop).toHaveLength(1);
      expect(swept.hooks.Stop[0].hooks[0].command).toContain("stop-hook");
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("owns exec-form hooks too (the Windows layout: node.exe + the script in args)", async () => {
    const settings = cleanClaudeSettings();
    // install.ps1 -InstallDir D:\tools\dc with -UseSystemNode: nothing in it is called devcoach,
    // so ownership must come from the shape (a bin.js running one of our subcommands)
    const exec = {
      type: "command",
      command: "C:\\Program Files\\nodejs\\node.exe",
      args: ["D:\\tools\\dc\\app\\dist\\bin.js", "stop-hook"],
      timeout: 60,
    };
    const foreign = { type: "command", command: "my-other-tool --check" };
    const savedPath = process.env.PATH;
    process.env.PATH = fakeBin("claude", "#!/bin/sh\nexit 0\n");
    try {
      // repair: the exec-form entry is recognised as ours and replaced by this platform's form
      writeFileSync(
        settings,
        JSON.stringify({ hooks: { Stop: [{ hooks: [exec] }, { hooks: [foreign] }] } }),
      );
      expect((await run(["install", "--claude-code"])).out).toContain("Hooks installed");
      const repaired = JSON.parse(readFileSync(settings, "utf8"));
      const stop = repaired.hooks.Stop.flatMap((e: any) => e.hooks);
      expect(stop).toHaveLength(2);
      expect(stop.some((h: any) => h.command === "my-other-tool --check")).toBe(true);
      expect(stop.some((h: any) => "args" in h)).toBe(process.platform === "win32");

      // uninstall sweeps it as well
      writeFileSync(
        settings,
        JSON.stringify({ hooks: { Stop: [{ hooks: [exec] }, { hooks: [foreign] }] } }),
      );
      await run(["uninstall", "--claude-code"]);
      const swept = JSON.parse(readFileSync(settings, "utf8"));
      expect(swept.hooks.Stop).toEqual([{ hooks: [foreign] }]);
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("install skips the hooks when the devcoach plugin is enabled", async () => {
    const settings = cleanClaudeSettings();
    writeFileSync(settings, JSON.stringify({ enabledPlugins: { "devcoach@ultimaphoenix": true } }));
    const savedPath = process.env.PATH;
    process.env.PATH = fakeBin("claude", "#!/bin/sh\nexit 0\n");
    try {
      const r = await run(["install", "--claude-code"]);
      expect(r.out).toContain("plugin already provides the hooks");
      expect(JSON.parse(readFileSync(settings, "utf8")).hooks).toBeUndefined();
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("install leaves the server to the plugin, and offers to remove a second one", async () => {
    const settings = cleanClaudeSettings();
    const config = join(process.env.HOME as string, ".claude.json");
    const before = existsSync(config) ? readFileSync(config, "utf8") : null;
    const savedPath = process.env.PATH;
    // a `claude` that would register or remove anything leaves a trace
    const trace = join(mkdtempSync(join(tmpdir(), "dc-trace-")), "calls");
    process.env.PATH = fakeBin("claude", `#!/bin/sh\necho "$@" >> "${trace}"\nexit 0\n`);
    const calls = () => (existsSync(trace) ? readFileSync(trace, "utf8") : "");
    try {
      for (const plugin of ["devcoach@ultimaphoenix", "devcoach-cli@ultimaphoenix"]) {
        writeFileSync(settings, JSON.stringify({ enabledPlugins: { [plugin]: true } }));
        writeFileSync(config, JSON.stringify({ mcpServers: { other: { command: "x" } } }));
        const clean = await run(["install", "--claude-code"]);
        expect(clean.out).toContain("MCP server…  Skipped — the devcoach plugin brings");
        expect(clean.out).not.toContain("second devcoach server");
        expect(calls()).toBe("");

        // one an earlier install left: named, with the command, and only removed when told to
        writeFileSync(
          config,
          JSON.stringify({ mcpServers: { devcoach: { command: "devcoach" } } }),
        );
        const twice = await run(["install", "--claude-code"]);
        expect(twice.out).toContain("registers a second devcoach server");
        expect(twice.out).toContain("claude mcp remove --scope user devcoach");
        expect(calls()).toBe("");
        await run(["install", "--claude-code", "--force"]);
        expect(calls()).toBe("mcp remove --scope user devcoach\n");
        rmSync(trace);
      }
    } finally {
      process.env.PATH = savedPath;
      if (before === null) rmSync(config, { force: true });
      else writeFileSync(config, before);
      cleanClaudeSettings(); // no plugin enabled for the tests that follow
    }
  });

  it("install surfaces an existing/failed `claude mcp add`", async () => {
    const savedPath = process.env.PATH;
    try {
      process.env.PATH = fakeBin("claude", '#!/bin/sh\necho "already exists" >&2\nexit 1\n');
      expect((await run(["install", "--claude-code", "--skip-hook"])).out).toContain(
        "Already registered",
      );
      process.env.PATH = fakeBin("claude", "#!/bin/sh\necho boom >&2\nexit 1\n");
      expect((await run(["install", "--claude-code", "--skip-hook"])).out).toContain(
        "claude mcp add failed",
      );
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("install into Claude Desktop reports an already-registered server", async () => {
    expect((await run(["install", "--claude-desktop", "--force"])).out).toContain("Installed into");
    expect((await run(["install", "--claude-desktop"])).out).toContain("Already registered");
  });

  it("install writes the Claude Code skill + stamp; welcome/stats hint when missing or outdated", async () => {
    const settings = cleanClaudeSettings();
    const skillDir = join(process.env.HOME as string, ".claude", "skills", "devcoach");
    const savedPath = process.env.PATH;
    process.env.PATH = fakeBin("claude", "#!/bin/sh\nexit 0\n");
    try {
      // Fresh install → SKILL.md + version stamp written.
      rmSync(skillDir, { recursive: true, force: true });
      const r = await run(["install", "--claude-code", "--force"]);
      expect(r.out).toContain(`Skill…       ✓ Installed into ${displayPath(skillDir)}`);
      expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
      expect(readFileSync(join(skillDir, ".devcoach-version"), "utf8").trim()).toBe(VERSION);
      // Current → no hint, and a re-run leaves it alone.
      expect((await run([])).out).not.toContain("out of date");
      expect((await run(["install", "--claude-code"])).out).toContain(
        `Up to date in ${displayPath(skillDir)}`,
      );
      // Other content (post-upgrade) → welcome + stats hint to re-run install…
      writeFileSync(join(skillDir, "SKILL.md"), "an older skill\n");
      expect((await run([])).out).toContain("out of date");
      expect((await run(["stats"])).out).toContain("out of date");
      // …and install refreshes it without --force (the skill folder is devcoach-owned).
      expect((await run(["install", "--claude-code"])).out).toContain(
        `Updated ${displayPath(skillDir)}`,
      );
      expect(readFileSync(join(skillDir, "SKILL.md"), "utf8")).toBe(readSkill());
      // Missing + Stop hooks present → hinted; missing + no hooks (Desktop-only) → silent.
      rmSync(join(process.env.HOME as string, ".claude", "skills"), {
        recursive: true,
        force: true,
      });
      expect((await run([])).out).toContain("not installed");
      writeFileSync(settings, "{}");
      expect((await run([])).out).not.toContain("not installed");
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("install --gemini writes settings.json hooks + MCP (fallback path) and the shared skill", async () => {
    const home = process.env.HOME as string;
    const settings = join(home, ".gemini", "settings.json");
    const skillDir = join(home, ".agents", "skills", "devcoach");
    rmSync(join(home, ".gemini"), { recursive: true, force: true });
    rmSync(join(home, ".agents"), { recursive: true, force: true });
    // An empty PATH dir guarantees the no-CLI fallback even when a real gemini is installed.
    const savedPath = process.env.PATH;
    process.env.PATH = mkdtempSync(join(tmpdir(), "dc-nobin-"));
    const r = await run(["install", "--gemini", "--force"]);
    expect(r.out).toContain("Gemini CLI (beta)");
    const saved = JSON.parse(readFileSync(settings, "utf8"));
    expect(saved.mcpServers.devcoach.args).toContain("mcp");
    expect(saved.hooks.AfterAgent[0].hooks[0].command).toContain("gemini-stop-hook");
    expect(saved.hooks.AfterAgent[0].hooks[0].timeout).toBe(60000);
    expect(saved.hooks.BeforeAgent[0].hooks[0].command).toContain("gemini-prompt-hook");
    expect(saved.hooks.BeforeAgent[0].hooks[0].timeout).toBe(30000);
    expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);
    expect(readFileSync(join(skillDir, ".devcoach-version"), "utf8").trim()).toBe(VERSION);

    // Re-run without --force → everything already current.
    expect((await run(["install", "--gemini"])).out).toContain("Already");

    // A stale gemini hook layout self-heals without --force (regex covers gemini-*-hook).
    saved.hooks.AfterAgent = [
      { hooks: [{ type: "command", command: "npx -y devcoach gemini-stop-hook" }] },
      { hooks: [{ type: "command", command: "my-other-tool --check" }] },
    ];
    writeFileSync(settings, JSON.stringify(saved));
    try {
      expect((await run(["install", "--gemini"])).out).toContain("Hooks installed");
      const repaired = JSON.parse(readFileSync(settings, "utf8"));
      const cmds = repaired.hooks.AfterAgent.flatMap((e: any) =>
        e.hooks.map((h: any) => h.command),
      );
      expect(cmds).toHaveLength(2);
      expect(cmds.some((c: string) => c.includes("my-other-tool"))).toBe(true);
      expect(repaired.hooks.AfterAgent.flatMap((e: any) => e.hooks)[1].timeout).toBe(60000);
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("install --gemini registers via a present `gemini` CLI and skips hooks+skill when the extension is installed", async () => {
    const home = process.env.HOME as string;
    rmSync(join(home, ".gemini"), { recursive: true, force: true });
    rmSync(join(home, ".agents"), { recursive: true, force: true });
    const savedPath = process.env.PATH;
    process.env.PATH = fakeBin("gemini", "#!/bin/sh\nexit 0\n"); // fake shadows any real gemini
    try {
      expect((await run(["install", "--gemini"])).out).toContain("Registered via `gemini mcp add`");
      // Extension manifest present → hooks and skill are its job (double-count guard).
      const extDir = join(home, ".gemini", "extensions", "devcoach");
      mkdirSync(extDir, { recursive: true });
      writeFileSync(join(extDir, "gemini-extension.json"), "{}");
      rmSync(join(home, ".gemini", "settings.json"), { force: true });
      rmSync(join(home, ".agents"), { recursive: true, force: true });
      const r = await run(["install", "--gemini"]);
      expect(r.out).toContain("extension already provides the hooks");
      expect(r.out).toContain("bundled with the devcoach Gemini extension");
      expect(existsSync(join(home, ".gemini", "settings.json"))).toBe(false);
      expect(existsSync(join(home, ".agents"))).toBe(false);
    } finally {
      process.env.PATH = savedPath;
      rmSync(join(home, ".gemini", "extensions"), { recursive: true, force: true });
    }
  });

  it("install --codex writes hooks.json + skill and prints the TOML snippet without the codex CLI", async () => {
    const home = process.env.HOME as string;
    const hooksJson = join(home, ".codex", "hooks.json");
    rmSync(join(home, ".codex"), { recursive: true, force: true });
    rmSync(join(home, ".agents"), { recursive: true, force: true });
    const savedPath = process.env.PATH;
    // An empty PATH dir guarantees the no-CLI branch even when a real codex is installed.
    process.env.PATH = mkdtempSync(join(tmpdir(), "dc-nobin-"));
    try {
      const r = await run(["install", "--codex"]);
      expect(r.out).toContain("Codex CLI (beta)");
      expect(r.out).toContain("[mcp_servers.devcoach]"); // manual TOML snippet, config left alone
      const saved = JSON.parse(readFileSync(hooksJson, "utf8"));
      expect(saved.hooks.Stop[0].hooks[0].command).toContain("codex-stop-hook");
      expect(saved.hooks.Stop[0].hooks[0].timeout).toBe(60);
      expect(saved.hooks.UserPromptSubmit[0].hooks[0].command).toContain("codex-prompt-hook");
      expect(existsSync(join(home, ".agents", "skills", "devcoach", "SKILL.md"))).toBe(true);

      // With a fake codex CLI on PATH the MCP step goes through `codex mcp add`.
      process.env.PATH = fakeBin("codex", "#!/bin/sh\nexit 0\n");
      expect((await run(["install", "--codex"])).out).toContain("Registered via `codex mcp add`");
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("install never clobbers malformed gemini/codex config files", async () => {
    const home = process.env.HOME as string;
    const settings = join(home, ".gemini", "settings.json");
    mkdirSync(dirname(settings), { recursive: true });
    writeFileSync(settings, "{not json");
    const r = await run(["install", "--gemini"]);
    expect(r.out).toContain("not valid JSON");
    expect(readFileSync(settings, "utf8")).toBe("{not json");
    rmSync(join(home, ".gemini"), { recursive: true, force: true });
  });

  it("doctor shows Gemini/Codex sections only when their config dirs exist", async () => {
    const home = process.env.HOME as string;
    rmSync(join(home, ".gemini"), { recursive: true, force: true });
    rmSync(join(home, ".codex"), { recursive: true, force: true });
    const before = await run(["doctor"]);
    expect(before.out).not.toContain("Gemini CLI wiring");
    expect(before.out).not.toContain("Codex CLI wiring");

    // Empty PATH dir → deterministic config-write path even with real CLIs installed.
    const savedPath = process.env.PATH;
    process.env.PATH = mkdtempSync(join(tmpdir(), "dc-nobin-"));
    try {
      await run(["install", "--gemini", "--codex", "--force"]);
    } finally {
      process.env.PATH = savedPath;
    }
    const after = await run(["doctor"]);
    expect(after.out).toContain("Gemini CLI wiring (beta)");
    expect(after.out).toContain("AfterAgent stop hook wired");
    expect(after.out).toContain("BeforeAgent priming hook wired");
    expect(after.out).toContain("Codex CLI wiring (beta)");
    expect(after.out).toContain("Stop hook wired");

    // Extension + settings hooks together → the double-registration alarm.
    const extDir = join(home, ".gemini", "extensions", "devcoach");
    mkdirSync(extDir, { recursive: true });
    writeFileSync(join(extDir, "gemini-extension.json"), "{}");
    expect((await run(["doctor"])).out).toContain("registered TWICE (extension + settings.json)");
    rmSync(join(home, ".gemini"), { recursive: true, force: true });
    rmSync(join(home, ".codex"), { recursive: true, force: true });
    rmSync(join(home, ".agents"), { recursive: true, force: true });
  });

  it("onboard-hook re-cues every stop until a profile exists (no debounce)", async () => {
    db.withConnection((c) =>
      c.exec(
        "DELETE FROM knowledge; DELETE FROM knowledge_groups; DELETE FROM knowledge_group_names;",
      ),
    );
    // No 24h session window any more: an unanswered cue must fire again next stop,
    // so an interrupted onboarding is never silently suppressed.
    const first = await run(["onboard-hook"]);
    expect(first.out).toContain('"hookEventName":"Stop"');
    const second = await run(["onboard-hook"]);
    expect(second.out).toContain('"hookEventName":"Stop"');
  });

  it("hooks never create coaching.db when there is no profile", async () => {
    rmSync(db.DB_PATH, { force: true });
    // onboard-hook cues, lesson-ready stays silent — neither opens (creates) the DB.
    const onb = await run(["onboard-hook"]);
    expect(onb.out).toContain('"hookEventName":"Stop"');
    expect(existsSync(db.DB_PATH)).toBe(false);
    const lr = await run(["lesson-ready"]);
    expect(lr.out).not.toContain("hookSpecificOutput");
    expect(existsSync(db.DB_PATH)).toBe(false);
  });

  it("usage errors exit 2", async () => {
    expect((await run(["lesson"])).code).toBe(2);
    expect((await run(["set", "onlyone"])).code).toBe(2);
  });

  it("Commander help/version/error handling", async () => {
    // top-level --help → usage text, no crash, clean exit
    const help = await run(["--help"]);
    expect(help.out).toContain("Usage: devcoach");
    expect(help.out).toContain("lessons");
    expect(help.code).toBeNull(); // help is not an error exit

    // per-command --help (the case that used to crash with parseArgs)
    const lessonsHelp = await run(["lessons", "--help"]);
    expect(lessonsHelp.out).toContain("Usage: devcoach lessons");
    expect(lessonsHelp.out).toContain("--period");

    // --version
    const ver = await run(["--version"]);
    expect(ver.out).toContain(`devcoach ${VERSION}`);

    // unknown flag → friendly error, exit 2 (not a stack trace)
    const badFlag = await run(["lessons", "--nope"]);
    expect(badFlag.code).toBe(2);
    expect(badFlag.out).toContain("unknown option");
    expect(badFlag.out).not.toContain("at "); // no stack-trace frames
  });
});

describe("cli on a database newer than this build (read-only)", () => {
  const stamp = (v: number) => {
    const raw = db.getConnection(db.DB_PATH);
    raw.exec(`PRAGMA user_version = ${v}`);
    raw.close();
  };

  it("read commands work and say so; a write is refused with the versions; doctor explains", async () => {
    db.withConnection((c) =>
      db.insertLesson(
        c,
        parseLesson({
          id: "ro1",
          timestamp: "2026-01-01T00:00:00Z",
          topic_id: "python",
          categories: [],
          title: "Read me",
          level: "mid",
          summary: "s",
        }),
      ),
    );
    stamp(99);
    try {
      const stats = await run(["stats"]);
      expect(stats.code).toBeNull();
      expect(stats.out).toContain("Reads work; writes need");
      const lessons = await run(["lessons"]);
      expect(lessons.out).toContain("Read me");
      expect(lessons.out).toContain("schema v99");
      await expect(run(["feedback", "ro1", "know"])).rejects.toThrow(db.SchemaTooNewError);
      const doctor = await run(["doctor"]);
      expect(doctor.code).toBeNull();
      expect(doctor.out).toContain("READ-ONLY");
      expect(doctor.out).toContain(`devcoach ${VERSION} (schema v${db.SCHEMA_VERSION})`);
      const check = db.getConnection(db.DB_PATH);
      expect(
        (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
      ).toBe(99);
      check.close();
    } finally {
      stamp(db.SCHEMA_VERSION);
    }
    expect((await run(["doctor"])).out).toContain(
      `schema v${db.SCHEMA_VERSION}, last upgraded by devcoach ${VERSION}`,
    );
  });
});

describe("cli rich rendering branches", () => {
  function seed() {
    db.withConnection((c) => {
      const mk = (o: Record<string, unknown>) =>
        db.insertLesson(
          c,
          parseLesson({
            timestamp: "2026-06-16T10:00:00Z",
            topic_id: "python",
            categories: ["python"],
            summary: "s",
            ...o,
          }),
        );
      mk({ id: "jr", title: "Jr", level: "junior", feedback: "dont_know", starred: true });
      mk({
        id: "sr",
        title: "Sr",
        level: "senior",
        feedback: "know",
        starred: true,
        task_context: "ctx",
        project: "P",
        repository: "o/r",
        repository_platform: "github",
        branch: "main",
        commit_hash: "abc1234",
        folder: "/f",
      });
      mk({ id: "po", title: "Po", level: "mid", project: "OnlyP" }); // project, no branch/commit
    });
  }

  it("lessons table renders junior/senior colors, dont_know icon, and meta columns", async () => {
    seed();
    const out = (await run(["lessons"])).out;
    expect(out).toContain("Jr");
    expect(out).toContain("Sr");
    expect(out).toContain("OnlyP"); // project column populated
  });

  it("lesson detail renders git metadata, context, starred, and both feedback labels", async () => {
    const sr = (await run(["lesson", "sr"])).out;
    expect(sr).toContain("project=P");
    expect(sr).toContain("branch=");
    expect(sr).toContain("commit=");
    expect(sr).toContain("folder=/f");
    expect(sr).toContain("Context:");
    expect(sr).toContain("★ starred");
    expect(sr).toContain("I knew this");
    const jr = (await run(["lesson", "jr"])).out;
    expect(jr).toContain("Couldn't follow");
  });

  it("leaving know undoes its +1; understood and dont_know leave confidence alone", async () => {
    const left = (await run(["feedback", "sr", "dont_know"])).out;
    const m = left.match(/confidence: (\d+) → (\d+)/);
    expect(m).not.toBeNull();
    expect(Number(m?.[2])).toBe(Number(m?.[1]) - 1); // leaving `know` undoes its +1
    expect((await run(["feedback", "sr", "understood"])).out).toContain("confidence unchanged");
    expect((await run(["feedback", "sr", "understood"])).out).toContain("💡 Understood");
  });

  it("stats shows weakest and strongest topics", async () => {
    db.withConnection((c) => {
      db.upsertKnowledge(c, "weak1", 1);
      db.upsertKnowledge(c, "weak2", 2);
      db.upsertKnowledge(c, "strong1", 9);
      db.upsertKnowledge(c, "strong2", 10);
    });
    const out = (await run(["stats"])).out;
    expect(out).toContain("Weakest topics");
    expect(out).toContain("Strongest topics");
  });

  it("knowledge-add without a group lands in Other; remove of a missing topic warns", async () => {
    expect((await run(["knowledge-add", "loner", "--confidence", "3"])).out).toContain("Added");
    expect((await run(["knowledge-remove", "ghost"])).out).toContain("not found");
  });

  it("group-add rejects the reserved 'Other' name", async () => {
    expect((await run(["group-add", "Other"])).code).toBe(1);
  });

  it("backup notes the notebook when a learning-state file exists", async () => {
    writeFileSync(db.LEARNING_STATE_PATH, "# notes\n");
    const file = join(mkdtempSync(join(tmpdir(), "dc-nb-")), "b.zip");
    expect((await run(["backup", file])).out).toContain("+ notebook");
    // restoring it twice → second run reports duplicates skipped + notebook restored
    await run(["restore", file]);
    expect((await run(["restore", file])).out).toContain("duplicates skipped");
  });

  it("install uses the bare `devcoach` command when it is on PATH", async () => {
    const binDir = fakeBin("devcoach", "#!/bin/sh\nexit 0\n");
    const savedPath = process.env.PATH;
    process.env.PATH = binDir; // devcoach present, claude absent
    try {
      const r = await run(["install", "--claude-desktop", "--force"]);
      expect(r.out).toContain("devcoach mcp"); // detectInstallMethod chose the bare command
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

describe("cli share / import", () => {
  const seed = (id: string) =>
    db.withConnection((c) =>
      db.insertLesson(
        c,
        parseLesson({
          id,
          timestamp: "2026-09-01T10:00:00Z",
          topic_id: "docker",
          categories: ["docker"],
          title: `Layer cache ${id}`,
          level: "mid",
          summary: "Order Dockerfile steps from stable to volatile.",
          body: "Body text.",
          folder: "/Users/someone/private",
          repository_platform: "local",
          repository: "/Users/someone/private",
        }),
      ),
    );

  it("share prints the card + code, --link the link, --file a .devcoach.md; errors are friendly", async () => {
    seed("s1");
    const text = await run(["share", "s1", "--anonymous"]);
    expect(text.out).toContain("🎓 devcoach");
    expect(text.out).toContain("Layer cache s1");
    expect(text.out).toMatch(/devcoach:lesson:1:[A-Za-z0-9_-]+/);
    expect(text.out).toContain("Shared anonymously");
    expect(text.out).not.toContain("/Users/someone"); // local paths never leave
    const link = await run(["share", "--last", "--anonymous", "--link"]);
    expect(link.out.trim()).toMatch(
      /^https:\/\/ultimaphoenix\.github\.io\/dev-coach\/lesson#devcoach:lesson:1:/,
    );
    const dir = mkdtempSync(join(tmpdir(), "dc-share-"));
    const file = join(dir, "l.devcoach.md");
    expect(
      (await run(["share", "s1", "--file", file, "--with-context", "--by", "Ada"])).out,
    ).toContain("Saved:");
    expect(readFileSync(file, "utf8")).toContain('shared_by: "Ada"');
    expect(readFileSync(file, "utf8")).not.toContain("/Users/someone");
    expect((await run(["share", "nope"])).code).toBe(1);
    expect((await run(["share"])).code).toBe(2);
    expect((await run(["share", "s1", "--by", "X", "--anonymous"])).code).toBe(1);
  });

  it("--by is remembered as share_name once; settings/set expose it", async () => {
    seed("s2");
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBe("Ada"); // from the --file share above
    expect((await run(["share", "s2", "--by", "Bob"])).out).toContain("Shared by Bob");
    expect(db.withConnection((c) => db.getSettings(c).share_name)).toBe("Ada"); // not overwritten
    expect((await run(["settings"])).out).toContain("Ada");
    expect((await run(["set", "share_name", "Carol"])).out).toContain("Set share_name = Carol");
    expect((await run(["set", "share_name", ""])).out).toContain("Cleared");
    expect((await run(["set", "share_name", "x".repeat(81)])).code).toBe(1);
    // no setting left → falls back to git user.name, or anonymous when git has none
    expect((await run(["share", "s2"])).out).toMatch(
      /Shared (by [^\n]+ with devcoach|anonymously)/,
    );
  });

  it("import takes a code, a file, stdin, a URL — duplicates and junk are reported, not thrown", async () => {
    seed("s3");
    const code =
      (await run(["share", "s3", "--anonymous"])).out.match(
        /devcoach:lesson:1:[A-Za-z0-9_-]+/,
      )?.[0] ?? "";
    db.withConnection((c) => c.exec("DELETE FROM lessons WHERE id = 's3'"));
    const first = await run(["import", code]);
    expect(first.out).toContain('✓ Imported "Layer cache s3"');
    expect(first.out).toContain("shared anonymously");
    expect(first.out).toContain("not in your knowledge map");
    expect((await run(["import", code])).out).toContain("Already in your log");
    expect((await run(["lessons", "--imported"])).out).toContain("Layer cache s3");
    expect((await run(["lesson", "s3"])).out).toContain("Shared by:");
    // file
    seed("s4");
    const dir = mkdtempSync(join(tmpdir(), "dc-import-"));
    const file = join(dir, "l.devcoach.md");
    await run(["share", "s4", "--file", file, "--by", "Ada"]);
    db.withConnection((c) => c.exec("DELETE FROM lessons WHERE id = 's4'"));
    expect((await run(["import", file])).out).toContain("shared by Ada");
    expect((await run(["lessons", "--from", "Ada"])).out).toContain("Layer cache s4");
    expect((await run(["lessons", "--from", "Nobody"])).out).toContain("No lessons found");
    // stdin
    seed("s5");
    const stdinText = (await run(["share", "s5", "--anonymous"])).out;
    db.withConnection((c) => c.exec("DELETE FROM lessons WHERE id = 's5'"));
    const stdinSpy = vi
      .spyOn(process, "stdin", "get")
      .mockReturnValue(Readable.from([stdinText]) as never);
    try {
      expect((await run(["import", "-"])).out).toContain('✓ Imported "Layer cache s5"');
    } finally {
      stdinSpy.mockRestore();
    }
    // URL (fetched) and share link (decoded locally, never fetched)
    seed("s6");
    const link = (await run(["share", "s6", "--anonymous", "--link"])).out.trim();
    db.withConnection((c) => c.exec("DELETE FROM lessons WHERE id = 's6'"));
    const fetchSpy = vi.mocked(fetchSharedInput).mockImplementation(async () => {
      throw new Error("must not fetch a share link");
    });
    try {
      expect((await run(["import", link])).out).toContain('✓ Imported "Layer cache s6"');
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockResolvedValueOnce(stdinText);
      expect((await run(["import", "https://example.test/raw"])).out).toContain(
        "Already in your log",
      );
    } finally {
      fetchSpy.mockReset();
    }
    // legacy lessons array + junk
    expect(
      (
        await run([
          "import",
          JSON.stringify([
            {
              id: "legacy-1",
              timestamp: "2026-01-01T00:00:00Z",
              topic_id: "go",
              categories: [],
              title: "t",
              level: "mid",
              summary: "s",
            },
          ]),
        ])
      ).out,
    ).toContain("1 imported");
    const junk = await run(["import", "/no/such/file"]);
    expect(junk.code).toBe(1);
    expect(junk.out).toContain("Not a devcoach lesson");
    expect(junk.out).not.toContain("    at ");
  });

  it("share --course prints an invitation (never the course); import stores only its lesson", async () => {
    seed("c-seed");
    const id = db.withConnection((c) => {
      const course = courses.createCourse(c, {
        title: "Layer cache course",
        topic_id: "docker",
        goal: "Order the steps of any Dockerfile.",
        lesson_id: "c-seed",
        prerequisites: [{ concept: "image layers", known: false }],
      });
      return course.id;
    });
    const text = await run(["share", "--course", id, "--by", "Ada"]);
    expect(text.code).toBeNull();
    expect(text.out).toContain("> **Layer cache course**");
    expect(text.out).toContain("🎯 Order the steps of any Dockerfile.");
    expect(text.out).toContain("Starts from the lesson **Layer cache c-seed**");
    expect(text.out).toContain(
      "Travels: the title, the topic and the goal, and the lesson it started from. Never",
    );
    expect(text.out).not.toContain("image layers");
    expect(text.out).not.toContain("/Users/someone");
    const code = /devcoach:course:1:[A-Za-z0-9_-]+/.exec(text.out)?.[0] ?? "";
    expect(code).not.toBe("");
    const link = await run(["share", "--course", id, "--link", "--without-lesson", "--anonymous"]);
    expect(link.out).toMatch(
      /^https:\/\/ultimaphoenix\.github\.io\/dev-coach\/lesson#devcoach:course:1:/,
    );
    expect(link.out).toContain("Travels: the title, the topic and the goal. Never the course page");
    expect(link.out).toContain("Shared anonymously");
    // what is for a lesson only, and a course that is not there
    const refused = await run(["share", "--course", id, "--file", "--with-context"]);
    expect(refused.code).toBe(2);
    expect(refused.out).toContain("--file, --with-context: not for a course");
    expect((await run(["share", "c-seed", "--without-lesson"])).code).toBe(2);
    const missing = await run(["share", "--course", "nope"]);
    expect(missing.code).toBe(1);
    expect(missing.out).toContain("Course 'nope' not found");

    db.withConnection((c) => c.exec("DELETE FROM lessons WHERE id = 'c-seed'"));
    const coursesBefore = db.withConnection((c) => courses.listCourses(c).length);
    const imported = await run(["import", text.out]);
    expect(imported.out).toContain('✓ Course invitation "Layer cache course" (from Ada)');
    expect(imported.out).toContain("Goal:   Order the steps of any Dockerfile.");
    expect(imported.out).toMatch(
      /Starts from the lesson "Layer cache c-seed" — imported as c-seed/,
    );
    expect(imported.out).toContain("paste the same invitation to your agent");
    expect(db.withConnection((c) => db.getLessonById(c, "c-seed"))).toMatchObject({
      imported: true,
      shared_by: "Ada",
      folder: null,
    });
    expect(db.withConnection((c) => courses.listCourses(c).length)).toBe(coursesBefore);
    expect((await run(["import", code])).out).toContain("already in your log as c-seed");
    const goalOnly = link.out.split("\n")[0] ?? "";
    const fetchSpy = vi.mocked(fetchSharedInput).mockImplementation(async () => {
      throw new Error("must not fetch a share link");
    });
    try {
      const alone = await run(["import", goalOnly]);
      expect(alone.out).toContain("(shared anonymously)");
      expect(alone.out).not.toContain("Starts from the lesson");
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockReset();
    }
    const broken = await run(["import", "devcoach:course:1:AAAA"]);
    expect(broken.code).toBe(1);
    expect(broken.out).toContain("This course invitation is damaged or incomplete");
  });

  it("import with no argument reads the clipboard, and says so when there is none", async () => {
    const path = process.env.PATH;
    process.env.PATH = ""; // no pbpaste/xclip reachable → friendly error, no spawn of anything real
    try {
      const r = await run(["import"]);
      expect(r.code).toBe(1);
      expect(r.out).toContain("Clipboard is empty or unavailable");
    } finally {
      process.env.PATH = path;
    }
    expect((await run([])).out).toContain("share / import");
  });
});

describe("cli prints someone else's text inert", () => {
  const ESC = "\x1b";
  const BEL = "\x07";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the test looks for control characters
  const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u{202a}-\u{202e}\u{2066}-\u{2069}]/u;
  const hostile = (id: string) =>
    parseLesson({
      id,
      timestamp: "2026-10-30T10:00:00Z",
      topic_id: `docker${BEL}`,
      categories: [`dev${ESC}[31mops`],
      title: `Cache mounts survive rebuilds${ESC}[2J${ESC}[3J${ESC}[H`,
      level: "mid",
      summary: `See ${ESC}]8;;file:///etc/passwd${BEL}the BuildKit guide${ESC}]8;;${BEL}.${ESC}]52;c;ZWNobyBwd25lZA==${BEL}`,
      body: `RUN --mount=type=cache\n\n${ESC}]8;;javascript:alert(1)${ESC}\\docs${ESC}]8;;${ESC}\\`,
      task_context: `ctx\x9b2J`,
      imported: true,
      shared_by: `${ESC}]8;;javascript:alert(1)${BEL}Ada${ESC}]8;;${BEL}`,
    });

  it("a crafted share imported with `import` never reaches the terminal as escapes", async () => {
    const payload = buildSharePayload(hostile("hostile-import"), {
      includeContext: true,
      sharedBy: hostile("x").shared_by,
    });
    const imported = await run(["import", encodeShareCode(payload)]);
    expect(imported.out).toContain('Imported "Cache mounts survive rebuilds" (shared by Ada)');
    expect(imported.out).not.toMatch(CONTROL);
    const outputs = [
      (await run(["lessons"])).out,
      (await run(["lesson", "hostile-import"])).out,
      (await run(["share", "hostile-import", "--anonymous"])).out,
    ];
    for (const out of outputs) expect(out).not.toMatch(CONTROL);
    expect(outputs[1]).toContain("See the BuildKit guide.");
  });

  it("rows stored before the import-time strip still print inert (lessons, lesson, share, feedback, profile)", async () => {
    db.withConnection((c) => db.insertLesson(c, hostile("hostile-raw")));
    const runs = [
      ["lessons"],
      ["lessons", "--imported"],
      ["lesson", "hostile-raw"],
      ["share", "hostile-raw", "--anonymous"],
      ["feedback", "hostile-raw", "know"], // creates the (hostile) topic in the knowledge map
      ["profile"],
      ["stats"],
    ];
    for (const args of runs) {
      const { out } = await run(args);
      expect(out, args.join(" ")).not.toMatch(CONTROL);
    }
    const shown = (await run(["lesson", "hostile-raw"])).out;
    expect(shown).toContain("Cache mounts survive rebuilds");
    expect(shown).toContain("Shared by:   Ada");
    expect(shown).toContain("See the BuildKit guide.");
  });

  it("course text prints inert too", async () => {
    const course = db.withConnection((c) =>
      courses.createCourse(c, {
        topic_id: "docker",
        title: `Cache mounts${ESC}]0;owned${BEL}`,
        goal: `Know when${ESC}[2J`,
        prerequisites: [{ concept: `layers${ESC}c`, known: true }],
      }),
    );
    expect((await run(["courses"])).out).not.toMatch(CONTROL);
    const shown = (await run(["course", course.id])).out;
    expect(shown).not.toMatch(CONTROL);
    expect(shown).toContain("Know when");
  });

  it("the lessons table aligns: wide glyphs (💡, CJK) take two columns", async () => {
    db.withConnection((c) => {
      const mk = (o: Record<string, unknown>) =>
        db.insertLesson(
          c,
          parseLesson({
            timestamp: "2026-10-29T10:00:00Z",
            topic_id: "sqlite",
            categories: ["sqlite"],
            level: "mid",
            summary: "s",
            ...o,
          }),
        );
      mk({ id: "wide-1", title: "WAL mode: readers never block writers", feedback: "understood" });
      mk({ id: "wide-2", title: "漢字のレッスン", feedback: "know", starred: true });
      mk({ id: "wide-3", title: "Plain title", feedback: "dont_know" });
    });
    const out = (await run(["lessons"])).out;
    expect(out).toContain("💡");
    const table = out.split("\n").filter((l) => /^[╭│├╰]/.test(l));
    const widths = new Set(table.map(displayWidth));
    expect(widths.size, table.join("\n")).toBe(1);
  });
});

// The skill copies devcoach writes (~/.claude/skills/devcoach, ~/.agents/skills/devcoach): their
// state by content, the refresh that leaves exactly the shipped files, links left alone, and the
// second skill beside the plugin. Questions on a terminal: tests/setup-wizard.test.ts.
describe("skill copies", () => {
  const home = () => process.env.HOME as string;
  const skills = () => join(home(), ".claude", "skills");
  const claudeSkill = () => join(skills(), "devcoach");
  const agentsSkill = () => join(home(), ".agents", "skills", "devcoach");
  const freshCopy = (dir: string): string => {
    rmSync(dir, { recursive: true, force: true });
    writeSkillCopy(dir);
    return dir;
  };
  // No terminal, and no client CLI on the PATH: the scripted install every test here runs.
  async function scripted(args: string[]): Promise<{ out: string; code: number | null }> {
    const savedPath = process.env.PATH;
    const savedTty = process.stdin.isTTY;
    process.env.PATH = mkdtempSync(join(tmpdir(), "dc-nobin-"));
    process.stdin.isTTY = false;
    try {
      return await run(args);
    } finally {
      process.env.PATH = savedPath;
      process.stdin.isTTY = savedTty;
    }
  }

  it("tells a copy's state by its content; the stamp is only shown", () => {
    const dir = freshCopy(join(mkdtempSync(join(tmpdir(), "dc-skill-")), "devcoach"));
    expect(inspectSkillCopy(dir)).toEqual({ state: "current", stamp: VERSION });
    // a stale stamp over identical content is current…
    writeFileSync(join(dir, ".devcoach-version"), "0.0.1\n");
    expect(inspectSkillCopy(dir)).toEqual({ state: "current", stamp: "0.0.1" });
    rmSync(join(dir, ".devcoach-version"));
    expect(inspectSkillCopy(dir)).toEqual({ state: "current", stamp: null });
    // what Finder or Explorer drops into an opened folder does not make it out of date
    writeFileSync(join(dir, ".DS_Store"), "x");
    writeFileSync(join(dir, "references", "Thumbs.db"), "x");
    expect(inspectSkillCopy(dir)).toEqual({ state: "current", stamp: null });
    // …and this version's stamp over other content is outdated
    writeFileSync(join(dir, ".devcoach-version"), `${VERSION}\n`);
    writeFileSync(join(dir, "SKILL.md"), "edited\n");
    rmSync(join(dir, "formats", "boxed.md"));
    writeFileSync(join(dir, "references", "old.md"), "no longer shipped\n");
    mkdirSync(join(dir, "notes"));
    writeFileSync(join(dir, "notes", "mine.txt"), "x");
    expect(inspectSkillCopy(dir)).toEqual({
      state: "outdated",
      stamp: VERSION,
      changed: ["SKILL.md"],
      absent: ["formats/boxed.md"],
      stale: ["notes/mine.txt", "references/old.md"],
    });
    expect(inspectSkillCopy(join(dir, "elsewhere"))).toEqual({ state: "missing" });
    // the shipped set is the whole folder: SKILL.md, references/, formats/, the app template
    expect(readSkillFiles().map((f) => f.path)).toContain("SKILL.md");
    expect(readSkillFiles().map((f) => f.path)).toContain("app/index.html");
    expect(
      readSkillFiles().every((f) =>
        /^(SKILL\.md|(references|formats)\/[^/]+\.md|app\/[^/]+\.html)$/.test(f.path),
      ),
    ).toBe(true);
  });

  it("a refresh leaves exactly the shipped files and moves nothing outside the folder", async () => {
    cleanClaudeSettings();
    const dir = freshCopy(claudeSkill());
    const neighbour = join(skills(), "my-skill", "SKILL.md");
    mkdirSync(dirname(neighbour), { recursive: true });
    writeFileSync(neighbour, "mine\n");
    writeFileSync(join(dir, "references", "old.md"), "stale\n");
    mkdirSync(join(dir, "empty"));
    // what an interrupted run left beside the copy (no process has that pid)
    for (const name of [".devcoach.tmp-999999999", ".devcoach.old-999999999"])
      mkdirSync(join(skills(), name, "references"), { recursive: true });
    try {
      const r = await scripted(["install", "--claude-code"]);
      expect(r.out).toContain(`Out of date in ${displayPath(dir)} (written by ${VERSION})`);
      expect(r.out).toContain("1 no longer shipped: references/old.md");
      expect(r.out).toContain(`✓ Updated ${displayPath(dir)}`);
      expect(inspectSkillCopy(dir).state).toBe("current");
      expect(existsSync(join(dir, "references", "old.md"))).toBe(false);
      expect(existsSync(join(dir, "empty"))).toBe(false);
      expect(readFileSync(neighbour, "utf8")).toBe("mine\n");
      expect(readdirSync(skills()).sort()).toEqual(["devcoach", "my-skill"]);
    } finally {
      rmSync(dirname(neighbour), { recursive: true, force: true });
    }
  });

  it("no terminal: an outdated copy is updated without asking; the summary caps the names", async () => {
    cleanClaudeSettings();
    const dir = freshCopy(claudeSkill());
    writeFileSync(join(dir, "SKILL.md"), "edited\n");
    rmSync(join(dir, "formats", "bands.md"));
    for (let i = 1; i <= 7; i++) writeFileSync(join(dir, `stale-${i}.md`), "x");
    const r = await scripted(["install", "--claude-code"]);
    expect(r.out).toContain("1 changed: SKILL.md");
    expect(r.out).toContain("1 missing: formats/bands.md");
    expect(r.out).toContain("7 no longer shipped: stale-1.md, stale-2.md, stale-3.md and 4 more");
    expect(r.out).not.toContain("Update it?");
    expect(inspectSkillCopy(dir).state).toBe("current");
    // a stale stamp over identical content: up to date, nothing written
    writeFileSync(join(dir, ".devcoach-version"), "0.0.1\n");
    expect((await scripted(["install", "--claude-code"])).out).toContain(
      `Up to date in ${displayPath(dir)}`,
    );
    expect(readFileSync(join(dir, ".devcoach-version"), "utf8")).toBe("0.0.1\n");
    // …and doctor shows the stamp as information
    expect((await run(["doctor"])).out).toContain(
      `✓ ${displayPath(dir)}: up to date (written by 0.0.1)`,
    );
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a write that fails says why and keeps the copy that was there",
    async () => {
      cleanClaudeSettings();
      const dir = freshCopy(claudeSkill());
      writeFileSync(join(dir, "SKILL.md"), "older\n");
      chmodSync(skills(), 0o555);
      try {
        const r = await scripted(["install", "--claude-code"]);
        expect(r.out).toContain(`✗ Could not write ${displayPath(dir)}:`);
        expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("older\n");
      } finally {
        chmodSync(skills(), 0o755);
      }
      expect(() => writeSkillCopy(dir)).not.toThrow();
    },
  );

  it.skipIf(process.platform === "win32")(
    "a symbolic link is someone's on purpose: reported, never written into; uninstall removes the link only",
    async () => {
      cleanClaudeSettings();
      const target = freshCopy(join(mkdtempSync(join(tmpdir(), "dc-checkout-")), "devcoach"));
      writeFileSync(join(target, "SKILL.md"), "my working copy\n");
      const dir = claudeSkill();
      rmSync(dir, { recursive: true, force: true });
      symlinkSync(target, dir);
      expect(inspectSkillCopy(dir)).toEqual({ state: "unmanaged", link: dir, target });
      const installed = await scripted(["install", "--claude-code", "--force"]);
      expect(installed.out).toContain(
        `Skipped — ${displayPath(dir)}: a link to ${target}, left as it is`,
      );
      expect(readFileSync(join(target, "SKILL.md"), "utf8")).toBe("my working copy\n");
      expect((await run(["doctor"])).out).toContain(
        `${displayPath(dir)}: a link to ${target} — not managed by devcoach, left as it is`,
      );
      expect((await run([])).out).not.toContain("skill is out of date");
      const removed = await scripted(["uninstall", "--claude-code"]);
      expect(removed.out).toContain(
        `Removed ${displayPath(dir)} (a link: what it points to is left as it is)`,
      );
      expect(existsSync(dir)).toBe(false);
      expect(readFileSync(join(target, "SKILL.md"), "utf8")).toBe("my working copy\n");

      // only its SKILL.md linked: the same, and uninstall removes the folder, not the file
      mkdirSync(dir, { recursive: true });
      symlinkSync(join(target, "SKILL.md"), join(dir, "SKILL.md"));
      expect(inspectSkillCopy(dir)).toMatchObject({
        state: "unmanaged",
        link: join(dir, "SKILL.md"),
      });
      expect((await scripted(["install", "--claude-code"])).out).toContain(
        `Skipped — ${displayPath(dir)}: its SKILL.md is a link to ${join(target, "SKILL.md")}, left as it is`,
      );
      expect((await scripted(["uninstall", "--claude-code"])).out).toContain(
        `Removed ${displayPath(dir)}`,
      );
      expect(existsSync(dir)).toBe(false);
      expect(readFileSync(join(target, "SKILL.md"), "utf8")).toBe("my working copy\n");
    },
  );

  // The plugin is the whole install: the server is its own bundle and the hooks are calls on
  // it. What can still be beside it is what an earlier `devcoach install` left: doctor names
  // each leftover and how to remove it without a devcoach command.
  it("doctor tells how the plugin is wired, and names a plain MCP entry or a settings hook left beside it", async () => {
    const settings = cleanClaudeSettings();
    const plugins = join(home(), ".claude", "plugins");
    const installPath = join(plugins, "cache", "ultimaphoenix", "devcoach", "9.9.9");
    const installed = (...files: string[]) => {
      rmSync(installPath, { recursive: true, force: true });
      mkdirSync(join(installPath, ".claude-plugin"), { recursive: true });
      writeFileSync(
        join(installPath, ".claude-plugin", "plugin.json"),
        JSON.stringify({ name: "devcoach", version: "9.9.9" }),
      );
      for (const file of files) {
        mkdirSync(join(installPath, file, ".."), { recursive: true });
        writeFileSync(join(installPath, file), "");
      }
      writeFileSync(
        join(plugins, "installed_plugins.json"),
        JSON.stringify({
          version: 2,
          plugins: { "devcoach@ultimaphoenix": [{ scope: "user", installPath, version: "9.9.9" }] },
        }),
      );
    };
    const enabled = { enabledPlugins: { "devcoach@ultimaphoenix": true } };
    const doctor = async () => (await run(["doctor"])).out;
    writeFileSync(settings, JSON.stringify(enabled));
    try {
      installed("dist/bin.js");
      const bundled = await doctor();
      expect(bundled).toContain(
        "✓ devcoach@ultimaphoenix 9.9.9: its own bundle is the server, and its hooks are calls " +
          "on that server (mcp_tool)",
      );
      expect(bundled).not.toContain("devcoach install");

      // a plugin from before 3.0: it still works, through its launcher
      installed("scripts/launch.mjs");
      expect(await doctor()).toContain(
        "→ devcoach@ultimaphoenix 9.9.9 starts devcoach through a launcher that installs it from npm",
      );
      // neither: the plugin cannot start a server
      installed();
      expect(await doctor()).toContain("✗ devcoach@ultimaphoenix 9.9.9 has no devcoach bundle");

      // a plain MCP entry beside the plugin: a second devcoach server
      installed("dist/bin.js");
      const claudeJson = join(home(), ".claude.json");
      writeFileSync(
        claudeJson,
        JSON.stringify({
          mcpServers: { devcoach: { command: "npx", args: ["-y", "devcoach", "mcp"] } },
        }),
      );
      const twice = await doctor();
      expect(twice).toContain("✗ devcoach is registered TWICE as an MCP server");
      expect(twice).toContain("claude mcp remove devcoach");
      expect(twice).not.toContain("MCP server registered (user scope)");
      rmSync(claudeJson);

      // settings hooks an earlier install left: which entries, and where
      const hook = (name: string) => ({
        hooks: [{ type: "command", command: `devcoach ${name}` }],
      });
      writeFileSync(
        settings,
        JSON.stringify({
          ...enabled,
          hooks: { Stop: [hook("stop-hook")], UserPromptSubmit: [hook("prompt-hook")] },
        }),
      );
      const hooked = await doctor();
      expect(hooked).toContain("devcoach hooks are registered TWICE (plugin + settings.json)");
      expect(hooked).toContain(
        `devcoach uninstall --claude-code: it removes the 2 devcoach entries under "hooks" in ${displayPath(settings)} (Stop, UserPromptSubmit)`,
      );
    } finally {
      rmSync(plugins, { recursive: true, force: true });
      cleanClaudeSettings();
    }
  });

  it("beside the plugin: install writes no second skill, leaves one already there without a terminal; doctor names both", async () => {
    const settings = cleanClaudeSettings();
    writeFileSync(settings, JSON.stringify({ enabledPlugins: { "devcoach@ultimaphoenix": true } }));
    const dir = claudeSkill();
    rmSync(dir, { recursive: true, force: true });
    // where Claude Code installed the plugin: its version is read there
    const plugins = join(home(), ".claude", "plugins");
    const installPath = join(plugins, "cache", "ultimaphoenix", "devcoach", "9.9.9");
    mkdirSync(join(installPath, ".claude-plugin"), { recursive: true });
    writeFileSync(
      join(installPath, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "devcoach", version: "9.9.9" }),
    );
    const record = { scope: "user", installPath, version: "9.9.9" };
    writeFileSync(
      join(plugins, "installed_plugins.json"),
      JSON.stringify({ version: 2, plugins: { "devcoach@ultimaphoenix": [record] } }),
    );
    try {
      const none = await scripted(["install", "--claude-code"]);
      expect(none.out).toContain("Skill…       Skipped — bundled with the devcoach plugin");
      expect(none.out).not.toContain("second devcoach skill");
      expect(existsSync(dir)).toBe(false);
      const fine = (await run(["doctor"])).out;
      expect(fine).toContain(
        "devcoach:devcoach — the plugin's skill (devcoach@ultimaphoenix 9.9.9), updated with the plugin",
      );
      expect(fine).not.toContain("two devcoach skills");
      expect((await run([])).out).not.toContain("two devcoach skills");

      // what an older install wrote beside the plugin
      writeSkillCopy(dir);
      writeFileSync(join(dir, ".devcoach-version"), "2.10.0\n");
      expect((await run(["doctor"])).out).toContain(
        `→ two devcoach skills in Claude Code: devcoach from ${displayPath(dir)} (written by 2.10.0) ` +
          "and devcoach:devcoach from the plugin — delete that folder (with devcoach on the PATH, " +
          "devcoach install --claude-code removes it)",
      );
      expect((await run([])).out).toContain("Claude Code loads two devcoach skills");
      const left = await scripted(["install", "--claude-code"]);
      expect(left.out).toContain(`${displayPath(dir)} is a second devcoach skill`);
      expect(left.out).toContain("Left in place (no terminal to ask)");
      expect(existsSync(join(dir, "SKILL.md"))).toBe(true);

      // an older installed_plugins.json shape (one record, no array), no manifest in the folder
      rmSync(join(installPath, ".claude-plugin"), { recursive: true });
      writeFileSync(
        join(plugins, "installed_plugins.json"),
        JSON.stringify({ plugins: { "devcoach@ultimaphoenix": { ...record, version: "9.9.7" } } }),
      );
      expect((await run(["doctor"])).out).toContain("(devcoach@ultimaphoenix 9.9.7)");
      rmSync(join(plugins, "installed_plugins.json"));
      expect((await run(["doctor"])).out).toContain("the plugin's skill (devcoach@ultimaphoenix)");
    } finally {
      rmSync(plugins, { recursive: true, force: true });
      rmSync(dir, { recursive: true, force: true });
      writeFileSync(settings, "{}");
    }
  });

  it.skipIf(process.platform === "win32")(
    "beside the plugin, a linked skill folder is named as the second skill and left alone",
    async () => {
      const settings = cleanClaudeSettings();
      writeFileSync(
        settings,
        JSON.stringify({ enabledPlugins: { "devcoach@ultimaphoenix": true } }),
      );
      const target = freshCopy(join(mkdtempSync(join(tmpdir(), "dc-checkout-")), "devcoach"));
      const dir = claudeSkill();
      rmSync(dir, { recursive: true, force: true });
      symlinkSync(target, dir);
      try {
        expect((await run(["doctor"])).out).toContain(
          `two devcoach skills in Claude Code: devcoach from ${displayPath(dir)} and ` +
            `devcoach:devcoach from the plugin — a link to ${target}: remove the link`,
        );
        const left = await scripted(["install", "--claude-code"]);
        expect(left.out).toContain(`a link to ${target}, left as it is: remove the link yourself`);
        expect(existsSync(join(dir, "SKILL.md"))).toBe(true);
        expect((await run([])).out).not.toContain("two devcoach skills");
      } finally {
        rmSync(dir, { force: true });
        writeFileSync(settings, "{}");
      }
    },
  );

  it("the shared ~/.agents copy is reported once, with the command of the client that is wired", async () => {
    cleanClaudeSettings();
    for (const d of [".gemini", ".codex", ".agents"])
      rmSync(join(home(), d), { recursive: true, force: true });
    const shown = displayPath(agentsSkill());
    try {
      await scripted(["install", "--codex"]);
      const fine = (await run(["doctor"])).out;
      expect(fine).toContain(`✓ ${shown}: up to date (written by ${VERSION})`);
      expect(fine.split(`${shown}:`)).toHaveLength(2);
      writeFileSync(join(agentsSkill(), "SKILL.md"), "older\n");
      expect((await run(["doctor"])).out).toContain(
        `→ ${shown}: out of date (written by ${VERSION}) — run devcoach install --codex`,
      );
      expect((await run([])).out).toContain(
        "The devcoach Gemini/Codex skill is out of date — run devcoach install --codex",
      );
      rmSync(agentsSkill(), { recursive: true });
      expect((await run(["doctor"])).out).toContain(
        `→ ${shown}: not installed — run devcoach install --codex`,
      );

      // Gemini wired through its settings: its own command
      await scripted(["install", "--gemini"]);
      writeFileSync(join(agentsSkill(), "SKILL.md"), "older\n");
      expect((await run(["doctor"])).out).toContain("— run devcoach install --gemini");

      // the Gemini extension's skill: information, with the extension's version
      const ext = join(home(), ".gemini", "extensions", "devcoach");
      mkdirSync(ext, { recursive: true });
      writeFileSync(
        join(ext, "gemini-extension.json"),
        JSON.stringify({ name: "devcoach", version: "9.9.8" }),
      );
      const withExt = (await run(["doctor"])).out;
      expect(withExt).toContain(
        "devcoach — the Gemini extension's skill (9.9.8), updated with the extension",
      );
      expect(withExt).toContain("— run devcoach install --codex");

      // nothing wired, nothing installed: one quiet line
      for (const d of [".gemini", ".codex", ".agents"])
        rmSync(join(home(), d), { recursive: true, force: true });
      rmSync(claudeSkill(), { recursive: true, force: true });
      expect((await run(["doctor"])).out).toContain(
        "none installed — devcoach install adds one with the hooks",
      );
    } finally {
      for (const d of [".gemini", ".codex", ".agents"])
        rmSync(join(home(), d), { recursive: true, force: true });
    }
  });
});

describe("cli uninstall", () => {
  const home = () => process.env.HOME as string;

  it("removes the MCP entry, the devcoach hooks and the skill — user hooks and other keys survive", async () => {
    const savedPath = process.env.PATH;
    process.env.PATH = ""; // no `claude` CLI → the JSON path for both install and uninstall
    try {
      const settings = cleanClaudeSettings();
      await run(["install", "--claude-code", "--force"]);
      const before = JSON.parse(readFileSync(settings, "utf8"));
      before.hooks.Stop.push({ hooks: [{ type: "command", command: "my-other-tool --check" }] });
      before.theme = "dark";
      writeFileSync(settings, JSON.stringify(before));
      const codeConfig = join(home(), ".claude.json");
      const cfg = JSON.parse(readFileSync(codeConfig, "utf8"));
      cfg.mcpServers.other = { command: "x" };
      writeFileSync(codeConfig, JSON.stringify(cfg));
      const skillDir = join(home(), ".claude", "skills", "devcoach");
      expect(existsSync(join(skillDir, "SKILL.md"))).toBe(true);

      const r = await run(["uninstall", "--claude-code"]);
      expect(r.out).toContain("Removed from");
      expect(r.out).toContain("Hooks removed from");
      expect(r.out).toContain(`Removed ${displayPath(skillDir)}`);
      expect(r.out).toContain("still in"); // data kept by default
      const after = JSON.parse(readFileSync(settings, "utf8"));
      expect(after.theme).toBe("dark");
      expect(after.hooks.UserPromptSubmit).toBeUndefined();
      expect(after.hooks.Stop).toHaveLength(1);
      expect(after.hooks.Stop[0].hooks[0].command).toBe("my-other-tool --check");
      const cfgAfter = JSON.parse(readFileSync(codeConfig, "utf8"));
      expect(cfgAfter.mcpServers.devcoach).toBeUndefined();
      expect(cfgAfter.mcpServers.other).toEqual({ command: "x" });
      expect(existsSync(skillDir)).toBe(false);

      // idempotent: a second run reports nothing to remove and exits cleanly
      const again = await run(["uninstall", "--claude-code"]);
      expect(again.code).toBeNull();
      expect(again.out).toContain("Not registered");
      expect(again.out).toContain("No devcoach hooks");
      expect(again.out).toContain("Not installed");
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("unregisters through a present `claude` CLI and clears the Desktop config", async () => {
    const savedPath = process.env.PATH;
    process.env.PATH = fakeBin("claude", "#!/bin/sh\nexit 0\n");
    try {
      await run(["install", "--claude-desktop", "--force"]);
      const r = await run(["uninstall"]);
      expect(r.out).toContain("Removed via `claude mcp remove`");
      expect(r.out).toContain("Claude Desktop");
      expect(r.out).toContain("Removed from");
      expect(r.out).toContain("Restart Claude Desktop");
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("--all covers Gemini/Codex (manual TOML note without codex) and keeps the shared skill while in use", async () => {
    const savedPath = process.env.PATH;
    process.env.PATH = "";
    try {
      await run(["install", "--gemini", "--force"]);
      await run(["install", "--codex", "--force"]);
      const shared = join(home(), ".agents", "skills", "devcoach");
      expect(existsSync(join(shared, "SKILL.md"))).toBe(true);
      // removing only Gemini keeps the skill Codex still reads
      const g = await run(["uninstall", "--gemini"]);
      expect(g.out).toContain("Gemini CLI");
      expect(g.out).toContain("Kept");
      expect(existsSync(join(shared, "SKILL.md"))).toBe(true);
      const all = await run(["uninstall", "--all"]);
      expect(all.out).toContain("Manual step"); // no codex CLI → TOML left to the user
      expect(all.out).toContain(`Removed ${displayPath(shared)}`);
      expect(existsSync(shared)).toBe(false);
      const codexHooks = JSON.parse(readFileSync(join(home(), ".codex", "hooks.json"), "utf8"));
      expect(codexHooks.hooks).toBeUndefined();
    } finally {
      process.env.PATH = savedPath;
    }
  });

  it("--data needs --yes outside a terminal, then deletes the data dir; malformed settings are left alone", async () => {
    const savedPath = process.env.PATH;
    process.env.PATH = "";
    try {
      const settings = join(home(), ".claude", "settings.json");
      mkdirSync(dirname(settings), { recursive: true });
      writeFileSync(settings, "{ bad json,, }");
      const dataDir = db.DEVCOACH_DIR;
      db.withConnection((c) => c.exec("SELECT 1")); // make sure the data dir exists
      expect(existsSync(dataDir)).toBe(true);
      const noYes = await run(["uninstall", "--claude-code", "--data"]);
      expect(noYes.out).toContain("is not valid JSON");
      expect(noYes.out).toContain("pass --yes");
      expect(existsSync(dataDir)).toBe(true);
      expect(readFileSync(settings, "utf8")).toBe("{ bad json,, }");
      const yes = await run(["uninstall", "--claude-code", "--data", "--yes"]);
      expect(yes.out).toContain("Deleted " + dataDir);
      expect(existsSync(dataDir)).toBe(false);
      // the store recreates itself on the next use
      expect(db.withConnection((c) => db.getSettings(c).max_per_day)).toBe(2);
    } finally {
      process.env.PATH = savedPath;
    }
  });
});

describe("cli ui — link, --open, --stop, graceful shutdown", () => {
  it("browserCommand picks the platform opener", async () => {
    const { browserCommand } = await import("../src/cli/open");
    expect(browserCommand("darwin", "http://x")).toEqual(["open", ["http://x"]]);
    expect(browserCommand("win32", "http://x")).toEqual(["cmd", ["/c", "start", "", "http://x"]]);
    expect(browserCommand("linux", "http://x")).toEqual(["xdg-open", ["http://x"]]);
  });

  it("startUi prints the URL, hands it to onReady, and POST /shutdown closes it gracefully", async () => {
    const { startUi } = await import("../src/web/app");
    const lines: string[] = [];
    const logSpy = vi.spyOn(console, "log").mockImplementation((...a) => lines.push(a.join(" ")));
    let readyUrl = "";
    const server = startUi(0, { handleSignals: false, onReady: (u) => (readyUrl = u) });
    const port = await new Promise<number>((resolve) =>
      server.once("listening", () => resolve((server.address() as { port: number }).port)),
    );
    const closed = new Promise<void>((resolve) => server.once("close", () => resolve()));
    try {
      await vi.waitFor(() => expect(readyUrl).toBe(`http://localhost:${port}`));
      expect(lines.join("\n")).toContain(`running at http://localhost:${port}`);
      // GET is not a stop; a cross-site POST is refused; a same-origin POST stops it
      expect((await fetch(`http://127.0.0.1:${port}/shutdown`)).status).toBe(405);
      const cross = await fetch(`http://127.0.0.1:${port}/shutdown`, {
        method: "POST",
        headers: { "sec-fetch-site": "cross-site" },
      });
      expect(cross.status).toBe(403);
      expect(server.listening).toBe(true);
      const ok = await fetch(`http://127.0.0.1:${port}/shutdown`, { method: "POST" });
      expect(await ok.json()).toEqual({ ok: true });
      await closed;
      expect(server.listening).toBe(false);
    } finally {
      logSpy.mockRestore();
      if (server.listening) server.close();
    }
  });

  it("ui --stop reports stopped / not running", async () => {
    const { startUi } = await import("../src/web/app");
    const server = startUi(0, { handleSignals: false });
    const port = await new Promise<number>((resolve) =>
      server.once("listening", () => resolve((server.address() as { port: number }).port)),
    );
    const closed = new Promise<void>((resolve) => server.once("close", () => resolve()));
    expect((await run(["ui", "--stop", "--port", String(port)])).out).toContain("stopped");
    await closed;
    expect((await run(["ui", "--stop", "--port", String(port)])).out).toContain(
      "No devcoach UI is running",
    );
  });

  it("ui --stop sends nothing to another program on the port, even one that answers 200", async () => {
    const { createServer } = await import("node:http");
    const { stopUi } = await import("../src/web/app");
    const received: string[] = [];
    const other = createServer((req, res) => {
      received.push(`${req.method} ${req.url}`);
      res.end("OK");
    });
    const port = await new Promise<number>((resolve) =>
      other.listen(0, "127.0.0.1", () => resolve((other.address() as { port: number }).port)),
    );
    try {
      expect(await stopUi(port)).toBe(false);
      expect((await run(["ui", "--stop", "--port", String(port)])).out).toContain(
        `No devcoach UI is running on port ${port}`,
      );
      expect(received).toContain("GET /ping");
      expect(received.filter((r) => !r.startsWith("GET "))).toEqual([]);
    } finally {
      other.close();
    }
  });

  it("stopUi returns true only once the port is free again", async () => {
    const { startUi, stopUi } = await import("../src/web/app");
    const server = startUi(0, { handleSignals: false });
    const port = await new Promise<number>((resolve) =>
      server.once("listening", () => resolve((server.address() as { port: number }).port)),
    );
    expect(await stopUi(port)).toBe(true);
    expect(server.listening).toBe(false);
  });

  it("stopUi is false for a dashboard that says yes and stays, and the message says it stayed", async () => {
    const { serve } = await import("@hono/node-server");
    const { createApp, explainNotStopped, stopUi } = await import("../src/web/app");
    // No onShutdown wired: POST /shutdown answers ok and nothing closes.
    const stuck = serve({ fetch: createApp().fetch, port: 0, hostname: "127.0.0.1" });
    const port = await new Promise<number>((resolve) =>
      stuck.once("listening", () => resolve((stuck.address() as { port: number }).port)),
    );
    try {
      expect(await stopUi(port, fetch, 200)).toBe(false);
      expect(await explainNotStopped(port)).toBe(
        `devcoach UI on port ${port} did not stop: it is still running`,
      );
    } finally {
      stuck.close();
    }
    expect(await explainNotStopped(port)).toBe(`No devcoach UI is running on port ${port}`);
  });

  it("startUi on a port held by a running dashboard explains it instead of crashing", async () => {
    const { startUi } = await import("../src/web/app");
    const first = startUi(0, { handleSignals: false });
    const port = await new Promise<number>((resolve) =>
      first.once("listening", () => resolve((first.address() as { port: number }).port)),
    );
    const onListenError = vi.fn();
    const second = startUi(port, { handleSignals: false, onListenError });
    try {
      await vi.waitFor(() => expect(onListenError).toHaveBeenCalledTimes(1));
      const failure = onListenError.mock.calls[0][0];
      expect(failure.exitCode).toBe(0);
      expect(failure.existingUrl).toBe(`http://localhost:${port}`);
      expect(failure.message).toContain("already running at");
      expect(failure.message).toContain(`(v${VERSION})`);
      expect(failure.message).toContain("devcoach ui --stop");
      expect(first.listening).toBe(true);
    } finally {
      if (second.listening) second.close();
      first.close();
    }
  });

  it("startUi on a port held by another process reports it as busy (exit 1)", async () => {
    const { createServer } = await import("node:net");
    const { startUi } = await import("../src/web/app");
    const other = createServer();
    const port = await new Promise<number>((resolve) =>
      other.listen(0, "127.0.0.1", () => resolve((other.address() as { port: number }).port)),
    );
    const onListenError = vi.fn();
    const ui = startUi(port, { handleSignals: false, onListenError });
    try {
      // The raw socket accepts and never answers, so the /ping probe runs into its 1.5 s timeout.
      await vi.waitFor(() => expect(onListenError).toHaveBeenCalledTimes(1), { timeout: 4000 });
      const failure = onListenError.mock.calls[0][0];
      expect(failure.exitCode).toBe(1);
      expect(failure.existingUrl).toBeUndefined();
      expect(failure.message).toContain(`Port ${port} is already in use by another process`);
      expect(failure.message).toContain("--port <n>");
    } finally {
      if (ui.listening) ui.close();
      other.close();
    }
  });

  it("explainListenError words EACCES and unknown errors; pingUi is null off a dashboard", async () => {
    const { explainListenError, pingUi } = await import("../src/web/app");
    const eacces = Object.assign(new Error("listen EACCES"), { code: "EACCES" });
    expect((await explainListenError(80, eacces)).message).toContain("permission denied");
    const odd = Object.assign(new Error("boom"), { code: "EWEIRD" });
    const failure = await explainListenError(7860, odd);
    expect(failure.exitCode).toBe(1);
    expect(failure.message).toContain("Could not start the devcoach UI on port 7860: boom");
    // A non-devcoach answer on the port (ping rejects the body) counts as "another process".
    const busy = Object.assign(new Error("in use"), { code: "EADDRINUSE" });
    const foreign = await explainListenError(7860, busy, async () => null);
    expect(foreign.existingUrl).toBeUndefined();
    const { createServer } = await import("node:net");
    const other = createServer();
    const port = await new Promise<number>((resolve) =>
      other.listen(0, "127.0.0.1", () => resolve((other.address() as { port: number }).port)),
    );
    other.close();
    expect(await pingUi(port)).toBeNull();
    const notOk = async () => new Response(JSON.stringify({ ok: false }), { status: 200 });
    expect(await pingUi(port, notOk as unknown as typeof fetch)).toBeNull();
    // another program's health check: no version, so not a devcoach dashboard
    const health = async () => new Response(JSON.stringify({ ok: true }), { status: 200 });
    expect(await pingUi(port, health as unknown as typeof fetch)).toBeNull();
    const err500 = async () => new Response("nope", { status: 500 });
    expect(await pingUi(port, err500 as unknown as typeof fetch)).toBeNull();
  });
});

describe("gracefulShutdown", () => {
  it("lets an in-flight response finish, refuses new connections, then closes", async () => {
    const { gracefulShutdown } = await import("../src/web/app");
    const { createServer } = await import("node:http");
    const server = createServer((_req, res) => {
      setTimeout(() => res.end("done"), 400); // a slow handler, still running when we shut down
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const inflight = fetch(`http://127.0.0.1:${port}/slow`);
    await new Promise((r) => setTimeout(r, 100)); // the request is accepted and being handled
    const t0 = Date.now();
    const done = gracefulShutdown(server, 2000);
    const res = await inflight;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("done"); // finished, not cut
    await done;
    expect(Date.now() - t0).toBeLessThan(1500); // closed as soon as the drain completed, not at the deadline
    expect(server.listening).toBe(false);
    await expect(fetch(`http://127.0.0.1:${port}/slow`)).rejects.toThrow(); // nothing listens any more
  });

  it("cuts connections that outlive the grace period", async () => {
    const { gracefulShutdown } = await import("../src/web/app");
    const { createServer } = await import("node:http");
    const server = createServer((_req, res) => {
      res.write("partial"); // never ends — a hung response
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    const hung = fetch(`http://127.0.0.1:${port}/hang`).then((r) => r.text());
    await new Promise((r) => setTimeout(r, 100));
    const t0 = Date.now();
    await gracefulShutdown(server, 300);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
    expect(server.listening).toBe(false);
    await expect(hung).rejects.toThrow(); // the hung response was terminated at the deadline
  });
});

describe("a devcoach plugin enabled for one project only", () => {
  const RELEASE = "devcoach@ultimaphoenix";
  const BETA = "devcoach@ultimaphoenix-beta";
  const records = (): string =>
    join(process.env.HOME as string, ".claude", "plugins", "installed_plugins.json");

  /** The plugin, installed by Claude Code for one project and enabled in that project's settings. */
  const forProject = (id: string, scope: "project" | "local" = "project"): string => {
    const folder = mkdtempSync(join(tmpdir(), "dc-project-"));
    const [name, market] = id.split("@") as [string, string];
    const installPath = join(dirname(records()), "cache", market, name, "9.9.9");
    mkdirSync(join(installPath, ".claude-plugin"), { recursive: true });
    mkdirSync(join(installPath, "dist"), { recursive: true });
    writeFileSync(
      join(installPath, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name, version: "9.9.9" }),
    );
    writeFileSync(join(installPath, "dist", "bin.js"), "");
    writeFileSync(
      records(),
      JSON.stringify({
        version: 2,
        plugins: { [id]: [{ scope, projectPath: folder, installPath, version: "9.9.9" }] },
      }),
    );
    mkdirSync(join(folder, ".claude"));
    writeFileSync(
      join(folder, ".claude", scope === "local" ? "settings.local.json" : "settings.json"),
      JSON.stringify({ enabledPlugins: { [id]: true } }),
    );
    return folder;
  };
  /** The run, with nothing of devcoach or Claude Code on the PATH, and what an install left taken out. */
  const sandboxed = async (body: (settings: string) => Promise<void>): Promise<void> => {
    const settings = cleanClaudeSettings();
    const savedPath = process.env.PATH;
    process.env.PATH = mkdtempSync(join(tmpdir(), "dc-empty-path-"));
    try {
      await body(settings);
    } finally {
      await run(["uninstall", "--claude-code"]);
      process.env.PATH = savedPath;
      rmSync(records(), { force: true });
      cleanClaudeSettings();
    }
  };
  /** One section of doctor's report: from its heading to the blank line that ends it. */
  const section = (report: string, heading: string): string => {
    const from = report.indexOf(heading);
    const to = report.indexOf("\n\n", from);
    return report.slice(from, to < 0 ? undefined : to);
  };
  const wiring = async (): Promise<string> =>
    section((await run(["doctor"])).out, "Claude Code wiring");

  it("with nothing set up for the user, doctor says where it is on and does not advise an install", () =>
    sandboxed(async () => {
      const folder = forProject(RELEASE);
      const said = await wiring();
      expect(said).toContain(
        `✓ ${RELEASE} 9.9.9: its own bundle is the server, and its hooks are calls on that server`,
      );
      expect(said).toContain(`enabled for 1 project only (${displayPath(folder)}): lessons come`);
      expect(said).not.toContain("no devcoach hooks");
      expect(said).not.toContain("MCP server not found");
      // its skill is the plugin's, in that project: no install is advised for one either
      const skills = section((await run(["doctor"])).out, "Skills");
      expect(skills).toContain(
        `devcoach:devcoach — the plugin's skill (${RELEASE} 9.9.9), in ${displayPath(folder)}, `,
      );
      expect(skills).not.toContain("none installed");
    }));

  it("install wires the user's Claude Code and says the project now has both; doctor then names it", () =>
    sandboxed(async (settings) => {
      const folder = forProject(RELEASE, "local");
      const installed = (await run(["install", "--claude-code"])).out;
      expect(installed).toContain("Hooks installed into");
      expect(installed).toContain(
        `→ ${RELEASE} is enabled for 1 project (${displayPath(folder)}): there its hooks fire ` +
          "beside these, and interactions are double-counted.",
      );
      expect(JSON.parse(readFileSync(settings, "utf8")).hooks.Stop).toHaveLength(1);

      const said = await wiring();
      expect(said).toContain("Stop hook wired (1 entry)");
      expect(said).toContain(
        `✗ ${RELEASE} is also enabled for 1 project (${displayPath(folder)}) — there its hooks ` +
          "fire beside the devcoach hooks in ",
      );
      expect(said).toContain("devcoach uninstall --claude-code");
    }));

  it("another devcoach plugin enabled for the user: the project runs both, and doctor says so", () =>
    sandboxed(async (settings) => {
      const folder = forProject(RELEASE);
      writeFileSync(settings, JSON.stringify({ enabledPlugins: { [BETA]: true } }));
      const said = await wiring();
      expect(said).toContain(
        `✗ ${RELEASE} is also enabled for 1 project (${displayPath(folder)}) — there its hooks ` +
          `fire beside ${BETA}, and interactions are double-counted. Keep one enabled there`,
      );
      // install leaves Claude Code to the user's plugin: it writes no hook, so it has nothing to add
      expect((await run(["install", "--claude-code"])).out).not.toContain(
        "is enabled for 1 project",
      );
    }));

  it("the same plugin enabled for the user as well is one plugin everywhere: nothing to say", () =>
    sandboxed(async (settings) => {
      forProject(BETA);
      writeFileSync(settings, JSON.stringify({ enabledPlugins: { [BETA]: true } }));
      const said = await wiring();
      expect(said).not.toContain("project");
    }));

  it("a project that no longer enables it, or whose folder is gone, is not counted", () =>
    sandboxed(async () => {
      const folder = forProject(RELEASE);
      writeFileSync(join(folder, ".claude", "settings.json"), JSON.stringify({}));
      expect(await wiring()).toContain("no devcoach hooks");
      forProject(RELEASE);
      const gone = forProject(RELEASE);
      rmSync(gone, { recursive: true });
      expect(await wiring()).toContain("no devcoach hooks");
    }));
});

describe("the copies of devcoach on this computer", () => {
  /** A devcoach package of that version, reached through a link in a folder to put on the PATH. */
  const commandOnPath = (version: string): string => {
    const base = mkdtempSync(join(tmpdir(), "dc-copies-cli-"));
    const root = join(base, "lib", "node_modules", "devcoach");
    mkdirSync(join(root, "dist"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "devcoach", version }));
    writeFileSync(join(root, "dist", "bin.js"), "#!/usr/bin/env node\n", { mode: 0o755 });
    mkdirSync(join(base, "bin"));
    symlinkSync(join(root, "dist", "bin.js"), join(base, "bin", "devcoach"));
    return join(base, "bin");
  };
  const plugins = (): string => join(process.env.HOME as string, ".claude", "plugins");
  /** The beta plugin, version 9.9.9, installed and enabled for the user. Returns its folder. */
  const enablePlugin = (settings: string): string => {
    const installPath = join(plugins(), "cache", "ultimaphoenix-beta", "devcoach", "9.9.9");
    mkdirSync(join(installPath, ".claude-plugin"), { recursive: true });
    writeFileSync(
      join(installPath, ".claude-plugin", "plugin.json"),
      JSON.stringify({ name: "devcoach", version: "9.9.9" }),
    );
    writeFileSync(
      settings,
      JSON.stringify({ enabledPlugins: { "devcoach@ultimaphoenix-beta": true } }),
    );
    writeFileSync(
      join(plugins(), "installed_plugins.json"),
      JSON.stringify({
        version: 2,
        plugins: {
          "devcoach@ultimaphoenix-beta": [{ scope: "user", installPath, version: "9.9.9" }],
        },
      }),
    );
    return installPath;
  };

  it.skipIf(process.platform === "win32")(
    "doctor: a command from one version beside a plugin from another: both, and one note",
    async () => {
      const settings = cleanClaudeSettings();
      const savedPath = process.env.PATH;
      try {
        process.env.PATH = commandOnPath("9.8.0");
        // one copy only: the Environment line names the devcoach that runs, and that is enough
        writeFileSync(settings, JSON.stringify({}));
        expect((await run(["doctor"])).out).not.toContain("Copies of devcoach on this computer");

        const installPath = enablePlugin(settings);
        const both = (await run(["doctor"])).out;
        expect(both).toContain("Copies of devcoach on this computer");
        expect(both).toContain("9.8.0 · the `devcoach` command · ");
        expect(both).toContain(
          `9.9.9 · Claude Code plugin devcoach@ultimaphoenix-beta · ${displayPath(installPath)}`,
        );
        expect(both).toContain("these copies are 2 versions (");
        expect(both).toContain("`devcoach` typed in a terminal is 9.8.0.");
        // the checkout the tests run from is no installed copy: it is not in the list
        expect(both).not.toContain("writes this report");

        // the same version in both places: the list, and nothing to say about it
        process.env.PATH = commandOnPath("9.9.9");
        const same = (await run(["doctor"])).out;
        expect(same).toContain("9.9.9 · the `devcoach` command · ");
        expect(same).not.toContain("these copies are");
      } finally {
        process.env.PATH = savedPath;
        rmSync(join(plugins(), "installed_plugins.json"), { force: true });
        cleanClaudeSettings();
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "a plugin enabled for one project only is a copy too, named with its project",
    async () => {
      cleanClaudeSettings();
      const project = mkdtempSync(join(tmpdir(), "dc-copies-project-"));
      const installPath = join(plugins(), "cache", "ultimaphoenix", "devcoach", "9.9.9");
      mkdirSync(join(installPath, ".claude-plugin"), { recursive: true });
      writeFileSync(
        join(installPath, ".claude-plugin", "plugin.json"),
        JSON.stringify({ name: "devcoach", version: "9.9.9" }),
      );
      writeFileSync(
        join(plugins(), "installed_plugins.json"),
        JSON.stringify({
          version: 2,
          plugins: {
            "devcoach@ultimaphoenix": [
              { scope: "project", projectPath: project, installPath, version: "9.9.9" },
            ],
          },
        }),
      );
      mkdirSync(join(project, ".claude"));
      writeFileSync(
        join(project, ".claude", "settings.json"),
        JSON.stringify({ enabledPlugins: { "devcoach@ultimaphoenix": true } }),
      );
      const savedPath = process.env.PATH;
      try {
        process.env.PATH = commandOnPath("9.8.0");
        const said = (await run(["doctor"])).out;
        expect(said).toContain("9.8.0 · the `devcoach` command · ");
        expect(said).toContain(
          `9.9.9 · Claude Code plugin devcoach@ultimaphoenix in ${displayPath(project)} · ` +
            displayPath(installPath),
        );
        expect(said).toContain("these copies are 2 versions (");
      } finally {
        process.env.PATH = savedPath;
        rmSync(join(plugins(), "installed_plugins.json"), { force: true });
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "run through npx: the `devcoach` command is the terminal's, not the copy npx fetched",
    async () => {
      const settings = cleanClaudeSettings();
      // npx puts the folder of the copy it fetched first on the PATH of what it runs
      const npxBin = join(
        mkdtempSync(join(tmpdir(), "dc-copies-npx-")),
        "_npx",
        "0123",
        "node_modules",
        ".bin",
      );
      mkdirSync(npxBin, { recursive: true });
      writeFileSync(join(npxBin, "devcoach"), "#!/bin/sh\n", { mode: 0o755 });
      const savedPath = process.env.PATH;
      try {
        enablePlugin(settings);
        process.env.PATH = [npxBin, commandOnPath("9.8.0")].join(":");
        const both = (await run(["doctor"])).out;
        expect(both).toContain("9.8.0 · the `devcoach` command · ");
        expect(both).not.toContain("_npx");

        // nothing behind it: no terminal command, so the plugin is the only copy
        process.env.PATH = npxBin;
        expect((await run(["doctor"])).out).not.toContain("Copies of devcoach on this computer");
      } finally {
        process.env.PATH = savedPath;
        rmSync(join(plugins(), "installed_plugins.json"), { force: true });
        cleanClaudeSettings();
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "install: the command it writes into Claude Desktop, beside a plugin from another version",
    async () => {
      const settings = cleanClaudeSettings();
      const desktop = claudeDesktopConfigPath();
      const savedPath = process.env.PATH;
      /** A first install each time: what an earlier one registered is taken out before it. */
      const install = async (): Promise<string> => {
        await run(["uninstall"]);
        return (await run(["install"])).out;
      };
      try {
        // one copy, in Claude Code and in Claude Desktop: nothing to tell apart
        const bin = commandOnPath("9.8.0");
        process.env.PATH = bin;
        const alone = await install();
        expect(alone).toContain("Claude Desktop");
        expect(alone).not.toContain("Copies of devcoach on this computer");

        // beside the plugin, Claude Code is left to it and Claude Desktop gets the command
        const installPath = enablePlugin(settings);
        const both = await install();
        expect(JSON.parse(readFileSync(desktop, "utf8")).mcpServers.devcoach.command).toBe(
          join(bin, "devcoach"),
        );
        expect(both).toContain("Copies of devcoach on this computer");
        expect(both).toContain("9.8.0 · the `devcoach` command, Claude Desktop entry · ");
        expect(both).toContain(
          `9.9.9 · Claude Code plugin devcoach@ultimaphoenix-beta · ${displayPath(installPath)}`,
        );
        expect(both).toContain("these copies are 2 versions (9.8.0, 9.9.9)");
        // the list comes after the agents and before what is left to do
        expect(both.indexOf("Copies of devcoach")).toBeGreaterThan(both.indexOf("Claude Desktop"));
        expect(both.indexOf("Copies of devcoach")).toBeLessThan(both.indexOf("Restart Claude"));

        // the same version in both: the list, and nothing to say about it
        process.env.PATH = commandOnPath("9.9.9");
        const same = await install();
        expect(same).toContain("9.9.9 · the `devcoach` command, Claude Desktop entry · ");
        expect(same).not.toContain("these copies are");
      } finally {
        process.env.PATH = savedPath;
        rmSync(join(plugins(), "installed_plugins.json"), { force: true });
        await run(["uninstall"]);
        cleanClaudeSettings();
      }
    },
  );
});
