// The operations that used to exist only as CLI commands: reading the settings and the
// statistics, a lesson by its id, the skill for an agent with no skill folder, a backup and its
// restore, and the doctor's report. Run with no transport, as tests/operations.test.ts does.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { provideDiagnostics } from "../src/api/diagnostics";
import { type OperationResult, runOperation } from "../src/api/operation";
import { findOperation } from "../src/api/operations";
import { toDiagnostics, wireDiagnostics } from "../src/cli/diagnostics";
import { doctorLines, runDoctor } from "../src/cli/install";
import { claudeDesktopLogPath } from "../src/cli/mcp-command";
import { claudeDesktopConfigPath } from "../src/core/claude-desktop";
import * as db from "../src/core/db";
import { parseLesson } from "../src/core/models";
import { displayPath } from "../src/core/runtime";
import { readSkill, readSkillFiles } from "../src/skill";

const run = (name: string, input: unknown = {}): Promise<OperationResult> => {
  const operation = findOperation(name);
  if (!operation) throw new Error(`no operation ${name}`);
  return runOperation(operation, input);
};
const answer = async (name: string, input: unknown = {}): Promise<any> => {
  const result = await run(name, input);
  if (!result.ok) throw new Error(result.error);
  return result.result;
};
const refusal = async (name: string, input: unknown = {}): Promise<string> => {
  const result = await run(name, input);
  if (result.ok) throw new Error(`${name} did not refuse`);
  return result.error;
};

const seed = (): void =>
  db.withConnection((c) => {
    db.upsertKnowledge(c, "typescript", 4);
    db.upsertKnowledge(c, "sqlite", 8);
    db.insertLesson(
      c,
      parseLesson({
        id: "one",
        timestamp: new Date(),
        topic_id: "sqlite",
        categories: ["sqlite"],
        title: "Lesson one",
        level: "mid",
        summary: "s",
        body: "b",
      }),
    );
  });

describe("reads that only the CLI had", () => {
  it("get_settings answers the settings as they are, and update_settings' own shape", async () => {
    expect(await answer("get_settings")).toEqual({
      ...db.withConnection((c) => db.getSettings(c)),
    });
    await run("update_settings", { key: "nudge_every", value: "7" });
    expect((await answer("get_settings")).nudge_every).toBe(7);
    expect(findOperation("get_settings")?.annotations.readOnly).toBe(true);
  });

  it("get_stats counts lessons, ranks topics and says whether a lesson is allowed", async () => {
    seed();
    const stats = await answer("get_stats");
    expect(stats).toMatchObject({ total_lessons: 1, lessons_today: 1, lessons_last_24h: 1 });
    expect(stats.weakest_topics[0]).toEqual({ topic: "typescript", confidence: 4 });
    expect(stats.strongest_topics[0]).toEqual({ topic: "sqlite", confidence: 8 });
    // One lesson a moment ago: the gap between lessons refuses the next, with its reason.
    expect(stats.rate_limit.allowed).toBe(false);
    expect(stats.rate_limit.reason).toEqual(expect.any(String));
    expect(findOperation("get_stats")?.output?.safeParse(stats).success).toBe(true);
  });

  it("get_lessons fetches one lesson by lesson_id, or nothing", async () => {
    expect((await answer("get_lessons", { lesson_id: "one" })).map((l: any) => l.id)).toEqual([
      "one",
    ]);
    expect(await answer("get_lessons", { lesson_id: "absent" })).toEqual([]);
    // The id alone decides: a filter that would exclude the lesson does not apply.
    expect(await answer("get_lessons", { lesson_id: "one", level: "senior" })).toHaveLength(1);
  });
});

describe("get_skill", () => {
  it("hands over SKILL.md as the skill folder holds it, and names the other files", async () => {
    const main = await answer("get_skill");
    expect(main.file).toBe("SKILL.md");
    expect(main.content).toBe(readSkill("mcp"));
    expect(main.files).toEqual(readSkillFiles("mcp").map((file) => file.path));
    expect(main.how_to_read).toContain("get_skill");
  });

  it("hands over a file the skill names, and refuses anything else with the list", async () => {
    // A client that shows only the first lines of a long answer must still show where the file is.
    const template = await answer("get_skill", { file: "app/index.html" });
    expect(JSON.stringify(template).slice(0, 2000)).toContain('"path":"/');
    expect(Object.keys(template).at(-1)).toBe("content");

    const format = await answer("get_skill", { file: "formats/quote.md" });
    expect(format.content).toBe(readFileSync(join("assets", "formats", "quote.md"), "utf8"));
    expect(await refusal("get_skill", { file: "references/absent.md" })).toContain(
      "references/onboarding.md",
    );
    // Only files of the skill folder, by their names: no path leaves it.
    for (const file of [
      "../SKILL.md",
      "references/../../package.json",
      "/etc/passwd",
      "hooks/card.ts",
    ]) {
      expect(await refusal("get_skill", { file }), file).toContain("invalid input");
    }
  });
});

describe("export_backup and restore_backup", () => {
  const folder = join(homedir(), "backups");
  const zip = join(folder, "devcoach.zip");

  it("export_backup writes a zip that the restore reads, and never overwrites", async () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(db.LEARNING_STATE_PATH, "# notebook\n");
    const saved = await answer("export_backup", { path: zip });
    expect(saved).toMatchObject({ path: zip, lessons: 1, topics: 2, notebook: true });
    expect(saved.bytes).toBe(readFileSync(zip).byteLength);

    const before = readFileSync(zip);
    expect(await refusal("export_backup", { path: zip })).toContain("already exists");
    expect(readFileSync(zip).equals(before)).toBe(true);
  });

  it("export_backup refuses a folder that does not exist, a relative path and a name that is no zip", async () => {
    expect(await refusal("export_backup", { path: join(homedir(), "absent", "b.zip") })).toContain(
      "does not exist",
    );
    expect(existsSync(join(homedir(), "absent"))).toBe(false);
    expect(await refusal("export_backup", { path: "backup.zip" })).toContain("absolute path");
    expect(await refusal("export_backup", { path: join(folder, "backup.txt") })).toContain(".zip");
  });

  it("restore_backup replaces settings, confidences and the notebook, and adds lessons once", async () => {
    db.withConnection((c) => {
      db.upsertKnowledge(c, "typescript", 9);
      db.setSetting(c, "max_per_day", "7");
      c.exec("DELETE FROM lessons");
    });
    writeFileSync(db.LEARNING_STATE_PATH, "changed since the backup\n");
    const restored = await answer("restore_backup", { path: zip });
    expect(restored).toMatchObject({
      settings: 1,
      topics: 2,
      lessons: 1,
      skipped: 0,
      learning_state: 1,
    });
    expect(db.withConnection((c) => db.getAllKnowledge(c)).typescript).toBe(4);
    expect(readFileSync(db.LEARNING_STATE_PATH, "utf8")).toBe("# notebook\n");
    // A second restore of the same file changes nothing more.
    expect(await answer("restore_backup", { path: zip })).toMatchObject({ lessons: 0, skipped: 1 });
    const annotations = findOperation("restore_backup")?.annotations;
    expect(annotations).toMatchObject({ readOnly: false, destructive: true, idempotent: true });
  });

  it("restore_backup refuses a file that is not there, and one that is no backup", async () => {
    expect(await refusal("restore_backup", { path: join(folder, "absent.zip") })).toContain(
      "no file",
    );
    const fake = join(folder, "fake.zip");
    writeFileSync(fake, "not a zip at all");
    expect(await refusal("restore_backup", { path: fake })).toContain("devcoach's backup");
    expect(await refusal("restore_backup", { path: folder })).toContain("invalid input");
  });
});

describe("get_diagnostics", () => {
  it("is the doctor's own report: the lines cmdDoctor prints, kept and sorted by section", async () => {
    wireDiagnostics();
    const report = await answer("get_diagnostics");
    const printed = doctorLines();
    expect(report.text).toBe(printed.join("\n").trim());
    expect(report.text).toContain("devcoach doctor");
    const titles = report.sections.map((section: any) => section.title);
    expect(titles).toEqual(expect.arrayContaining(["Environment", "Database & pacing", "Verdict"]));
    const all = report.sections.flatMap((section: any) => section.lines);
    expect(report.problems).toBe(all.filter((line: any) => line.level === "bad").length);
    expect(report.warnings).toBe(all.filter((line: any) => line.level === "warn").length);
    expect(findOperation("get_diagnostics")?.output?.safeParse(report).success).toBe(true);
  });

  it("never carries the home folder in full: the report goes to the agent, and its model", async () => {
    wireDiagnostics();
    const home = homedir();
    expect(home.length).toBeGreaterThan(1);
    // a line the doctor only quotes: Claude Desktop's last error, with a path under the home
    const logPath = claudeDesktopLogPath();
    const configPath = claudeDesktopConfigPath();
    mkdirSync(dirname(logPath), { recursive: true });
    mkdirSync(dirname(configPath), { recursive: true });
    writeFileSync(
      logPath,
      `2026-12-06T10:00:00.000Z [devcoach] [error] spawn ${join(home, "bin", "devcoach")} ENOENT\n`,
    );
    writeFileSync(
      configPath,
      JSON.stringify({
        mcpServers: { devcoach: { command: join(home, "bin", "devcoach"), args: ["mcp"] } },
      }),
    );
    try {
      const report = await answer("get_diagnostics");
      expect(report.text).toContain("Claude Desktop");
      expect(report.text).toContain(displayPath(join(home, "bin", "devcoach")));
      expect(report.text).not.toContain(home);
      expect(JSON.stringify(report.sections)).not.toContain(JSON.stringify(home).slice(1, -1));
      // the same lines in a terminal
      expect(doctorLines().join("\n")).not.toContain(home);
    } finally {
      rmSync(logPath, { force: true });
      rmSync(configPath, { force: true });
    }
  });

  it("leaves the doctor command writing to the console, before and after a report", () => {
    const lines: string[] = [];
    const log = console.log;
    console.log = (line?: unknown) => void lines.push(String(line ?? ""));
    try {
      doctorLines();
      expect(lines).toEqual([]);
      runDoctor();
    } finally {
      console.log = log;
    }
    expect(lines.join("\n")).toContain("devcoach doctor");
  });

  it("reads the three forms the doctor writes: a title, a finding behind its mark, detail", () => {
    const report = toDiagnostics([
      "\ndevcoach doctor v9",
      "",
      "Environment",
      "  ✓ Node 26",
      "  ✗ no hooks — run devcoach install",
      "    because the file is missing",
      "Verdict",
      "  → the next stop would NOT cue",
      "      · pacing: 1/10",
    ]);
    expect(report.sections).toEqual([
      {
        title: "Environment",
        lines: [
          { level: "ok", text: "Node 26" },
          { level: "bad", text: "no hooks — run devcoach install" },
          { level: "info", text: "because the file is missing" },
        ],
      },
      {
        title: "Verdict",
        lines: [
          { level: "warn", text: "the next stop would NOT cue" },
          { level: "info", text: "· pacing: 1/10" },
        ],
      },
    ]);
    expect(report).toMatchObject({ problems: 1, warnings: 1 });
    expect(report.text.startsWith("devcoach doctor v9")).toBe(true);
  });

  it("says so where no transport wired the doctor, and when the doctor fails", async () => {
    provideDiagnostics(() => {
      throw new Error("boom");
    });
    expect(await refusal("get_diagnostics")).toContain("get_diagnostics failed: boom");
    provideDiagnostics(null);
    expect(await refusal("get_diagnostics")).toContain("cannot diagnose itself");
  });
});
