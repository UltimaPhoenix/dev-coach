import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_LESSON_FORMAT,
  LESSON_FORMATS,
  parseLessonFormat,
  writtenAs,
} from "../src/core/models";
import { readLessonFormat, readSkillFormats } from "../src/skill";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");

describe("lesson formats live in the skill folder (assets/formats)", () => {
  it("has one file per format name, and no file without a name", () => {
    const files = readdirSync(join(root, "assets", "formats")).sort();
    expect(files).toEqual([...LESSON_FORMATS].map((name) => `${name}.md`).sort());
    expect(readSkillFormats().map((f) => f.name)).toEqual(files);
  });

  it("the painted formats are written as the quote, and say that the paint is not the model's", () => {
    expect(DEFAULT_LESSON_FORMAT).toBe("quote-color");
    for (const name of ["quote-color", "boxed"] as const) {
      expect(writtenAs(name)).toBe("quote");
      const file = readLessonFormat(name);
      expect(file).toContain("exactly as `quote.md`");
      expect(file).toContain("not yours to do");
    }
    expect(writtenAs("quote")).toBe("quote");
    expect(writtenAs("bands")).toBe("bands");
  });

  it("quote.md and bands.md each hold a whole card: header, title, tip, where feedback goes", () => {
    const quote = readLessonFormat("quote");
    expect(quote).toContain("> `🎓 devcoach` · [topic] · [junior|mid|senior]");
    expect(quote).toContain("> 💡 **Senior tip:**");
    expect(quote).toContain("OUTSIDE the quote");
    const bands = readLessonFormat("bands");
    expect(bands).toContain("### ──────── 🎓 devcoach ────────");
    expect(bands).toContain("💡 *Senior tip:*");
    expect(bands).toContain("BENEATH the closing band");
  });

  it("reads nothing for a name that is not a format file", () => {
    expect(readLessonFormat("../SKILL")).toBe("");
    expect(readLessonFormat("sparkles")).toBe("");
    expect(parseLessonFormat("sparkles")).toBe("quote-color");
    expect(parseLessonFormat(undefined)).toBe("quote-color");
    expect(parseLessonFormat("bands")).toBe("bands");
  });

  it("SKILL.md points at the format instead of spelling one out", () => {
    const skill = read("assets", "SKILL.md");
    expect(skill).toContain("`lesson_format.name` and `lesson_format.instructions`");
    expect(skill).toContain("formats/<name>.md");
    expect(skill).not.toContain("> `🎓 devcoach` ·");
    expect(skill).not.toContain("### ────────");
  });

  it("both bundled skill folders carry the same files (run `npm run plugin:sync`)", () => {
    for (const name of LESSON_FORMATS) {
      const source = read("assets", "formats", `${name}.md`);
      expect(read("plugin", "skills", "devcoach", "formats", `${name}.md`)).toBe(source);
      expect(read("gemini-extension", "skills", "devcoach", "formats", `${name}.md`)).toBe(source);
    }
  });
});

describe("devcoach install copies the formats with the skill", () => {
  it("writes formats/ next to SKILL.md", async () => {
    const home = mkdtempSync(join(tmpdir(), "devcoach-formats-"));
    const { installSkillTo } = await import("../src/cli/install");
    const dir = join(home, "skills", "devcoach");
    installSkillTo(dir, false);
    expect(existsSync(join(dir, "SKILL.md"))).toBe(true);
    for (const name of LESSON_FORMATS) {
      expect(readFileSync(join(dir, "formats", `${name}.md`), "utf8")).toBe(
        read("assets", "formats", `${name}.md`),
      );
    }
  });
});
