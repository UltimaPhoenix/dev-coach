import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { servesSkill, skillExtension } from "../src/mcp/skills";
import { readSkillFiles } from "../src/skill";

describe("the skill over MCP (the Skills extension)", () => {
  it("publishes one skill, devcoach, with every file of it and its real digest", async () => {
    const { entries } = await skillExtension();
    expect(entries.map((skill) => [skill.uri, skill.frontmatter.name])).toEqual([
      ["skill://devcoach/SKILL.md", "devcoach"],
    ]);
    const resources = entries[0]?.resources;
    if (!Array.isArray(resources)) throw new Error("the files are listed one by one");
    const published = new Map(resources.map((file) => [file.uri, file.digest]));
    const files = readSkillFiles("mcp");
    expect(published.size).toBe(files.length);
    for (const { path, content } of files) {
      const sha256 = createHash("sha256").update(content).digest("hex");
      expect(published.get(`skill://devcoach/${path}`), path).toContain(sha256);
    }
  });

  it("is not served where a folder brings the skill already", () => {
    const home = mkdtempSync(join(tmpdir(), "devcoach-skills-"));
    expect(servesSkill({}, home)).toBe(true);
    expect(servesSkill({ DEVCOACH_HOOK_TOOLS: "1" }, home)).toBe(false);
    const folder = join(home, ".claude", "skills", "devcoach");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "x");
    expect(servesSkill({}, home)).toBe(false);
  });
});
