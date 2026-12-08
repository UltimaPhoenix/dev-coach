import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";

// Scripted answers for the readline prompts (mock must be declared before importing commands).
let scripted: string[] = [];
let idx = 0;
vi.mock("node:readline/promises", () => ({
  createInterface: () => ({
    question: async () => scripted[idx++] ?? "",
    close: () => {},
  }),
}));

import { runCli } from "../src/cli/commands";
import { inspectSkillCopy, writeSkillCopy } from "../src/cli/skill-copy";
import * as db from "../src/core/db";
import { displayPath } from "../src/core/runtime";

async function runSetup(answers: string[]): Promise<string> {
  return runAnswering(["setup"], answers);
}

async function runAnswering(args: string[], answers: string[]): Promise<string> {
  scripted = answers;
  idx = 0;
  const lines: string[] = [];
  const logSpy = vi.spyOn(console, "log").mockImplementation((...a) => lines.push(a.join(" ")));
  const exitSpy = vi.spyOn(process, "exit").mockImplementation(((): never => {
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
    exitSpy.mockRestore();
  }
  return lines.join("\n");
}

describe("setup wizard", () => {
  it("manual mode builds a grouped profile + settings", async () => {
    // Step1 backup: skip · Step2 mode: m · topics: "python 7", "rust 5", done ·
    // Step3 groups: y, group "Languages" for python, "" for rust · Step4: max 3, gap 120
    const out = await runSetup([
      "",
      "m",
      "python 7",
      "rust 5",
      "",
      "y",
      "Languages",
      "",
      "3",
      "120",
    ]);
    expect(out).toContain("Setup complete");
    expect(db.withConnection((c) => db.getAllKnowledge(c)).python).toBe(7);
    expect(db.withConnection((c) => db.getSettings(c)).max_per_day).toBe(3);
  });

  it("asks the lesson card's format: Enter keeps teal, an unknown name is asked again", async () => {
    const manual = ["", "m", "python 7", "", "n", "3", "120"];
    await runSetup([...manual]);
    expect(db.withConnection((c) => db.getSettings(c)).lesson_format).toBe("quote-color");
    const out = await runSetup([...manual, "sparkles", "bands"]);
    expect(out).toContain("Use: quote-color | boxed | quote | bands");
    expect(db.withConnection((c) => db.getSettings(c)).lesson_format).toBe("bands");
    db.withConnection((c) => db.setSetting(c, "lesson_format", "quote-color"));
  });

  it("import mode restores from a backup zip", async () => {
    const zip = db.withConnection((c) => {
      db.upsertKnowledge(c, "go", 6);
      return db.createBackupZip(c);
    });
    const file = join(mkdtempSync(join(tmpdir(), "dc-setup-")), "b.zip");
    writeFileSync(file, zip);
    const out = await runSetup([file]); // Step1 backup path provided
    expect(out).toContain("Setup complete");
  });

  it("automatic mode detects the project stack, overrides, skips, and adds extras", async () => {
    const proj = mkdtempSync(join(tmpdir(), "dc-auto-"));
    writeFileSync(join(proj, "go.mod"), "module example.com/x\n");
    writeFileSync(join(proj, "Cargo.toml"), '[package]\nname = "x"\n');
    const cwd = process.cwd();
    process.chdir(proj);
    try {
      const out = await runSetup([
        "", // Step1: skip backup
        "a", // Step2: automatic detection
        "8", // detected `go` → override to 8
        "s", // detected `rust` → skip
        "elixir", // extra topics
        "7", // confidence for elixir (askInt)
        "n", // Step3: don't organise into groups
        "50", // Step4 max: out of range → retry (exercises askInt validation)
        "2", // max per day
        "240", // min gap
      ]);
      expect(out).toContain("Setup complete");
      const know = db.withConnection((c) => db.getAllKnowledge(c));
      expect(know.go).toBe(8);
      expect(know.elixir).toBe(7);
      expect(know.rust).toBeUndefined(); // skipped
    } finally {
      process.chdir(cwd);
    }
  });

  it("automatic mode folds in the Claude Code history scan", async () => {
    const home = process.env.HOME as string;
    const histProj = join(home, "projects", "jvm-service");
    mkdirSync(histProj, { recursive: true });
    writeFileSync(join(histProj, "build.gradle"), "plugins { id 'java' }\n");
    writeFileSync(join(home, ".claude.json"), JSON.stringify({ projects: { [histProj]: {} } }));

    const empty = mkdtempSync(join(tmpdir(), "dc-empty-"));
    const cwd = process.cwd();
    process.chdir(empty); // no cwd signals — everything comes from the history scan
    try {
      const out = await runSetup([
        "", // Step1: skip backup
        "a", // Step2: automatic detection
        "", // detected `java` → keep suggested confidence
        "", // no extra topics
        "n", // Step3: no groups
        "2", // Step4: max per day
        "240", // min gap
      ]);
      expect(out).toContain("Scanned 1 Claude Code project(s)");
      expect(out).toContain("jvm-service");
      expect(db.withConnection((c) => db.getAllKnowledge(c)).java).toBe(6);
    } finally {
      process.chdir(cwd);
    }
  });
});

// `devcoach install` on a terminal: it asks before it changes a skill copy (Enter = yes).
describe("install asks before it changes a skill copy", () => {
  const home = () => process.env.HOME as string;
  const settings = () => join(home(), ".claude", "settings.json");
  const claudeSkill = () => join(home(), ".claude", "skills", "devcoach");
  const outdatedCopy = (dir: string): string => {
    writeSkillCopy(dir);
    writeFileSync(join(dir, "SKILL.md"), "older\n");
    return dir;
  };
  async function onTerminal(args: string[], answers: string[]): Promise<string> {
    const savedTty = process.stdin.isTTY;
    const savedPath = process.env.PATH;
    process.stdin.isTTY = true;
    process.env.PATH = mkdtempSync(join(tmpdir(), "dc-nobin-")); // no client CLI: config files
    try {
      return await runAnswering(args, answers);
    } finally {
      process.stdin.isTTY = savedTty;
      process.env.PATH = savedPath;
    }
  }
  const useSettings = (data: object) => {
    mkdirSync(dirname(settings()), { recursive: true });
    writeFileSync(settings(), JSON.stringify(data));
  };

  it("an outdated copy: Enter updates it, n keeps it, --force does not ask", async () => {
    useSettings({});
    const dir = outdatedCopy(claudeSkill());
    const kept = await onTerminal(["install", "--claude-code"], ["n"]);
    expect(idx).toBe(1);
    expect(kept).toContain("1 changed: SKILL.md");
    expect(kept).toContain("Kept as it is — devcoach doctor will keep showing it out of date");
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("older\n");

    const updated = await onTerminal(["install", "--claude-code"], [""]);
    expect(idx).toBe(1);
    expect(updated).toContain(`✓ Updated ${displayPath(dir)}`);
    expect(inspectSkillCopy(dir).state).toBe("current");

    outdatedCopy(dir);
    const forced = await onTerminal(["install", "--claude-code", "--force"], []);
    expect(idx).toBe(0);
    expect(forced).toContain(`✓ Updated ${displayPath(dir)}`);
    expect(inspectSkillCopy(dir).state).toBe("current");
  });

  it("Gemini and Codex share one copy: declined once, it is not asked about twice", async () => {
    const dir = outdatedCopy(join(home(), ".agents", "skills", "devcoach"));
    const out = await onTerminal(["install", "--gemini", "--codex"], ["no"]);
    expect(idx).toBe(1);
    expect(out.split("Kept as it is")).toHaveLength(3);
    expect(inspectSkillCopy(dir).state).toBe("outdated");
  });

  it("beside the plugin: y removes the second skill, n keeps it", async () => {
    useSettings({ enabledPlugins: { "devcoach@ultimaphoenix": true } });
    const dir = claudeSkill();
    writeSkillCopy(dir);
    const kept = await onTerminal(["install", "--claude-code"], ["n"]);
    expect(idx).toBe(1);
    expect(kept).toContain("is a second devcoach skill");
    expect(kept).toContain("Kept — devcoach doctor will keep showing the two skills");
    expect(existsSync(join(dir, "SKILL.md"))).toBe(true);

    const removed = await onTerminal(["install", "--claude-code"], ["y"]);
    expect(removed).toContain(`✓ Removed ${displayPath(dir)}`);
    expect(existsSync(dir)).toBe(false);
    useSettings({});
  });
});
