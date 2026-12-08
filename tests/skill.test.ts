// The skill, and the one thing in it that depends on the transport. assets/SKILL.md and its
// references name devcoach's operations and never say how one is called; that is written by
// ONE file per transport (assets/transports/<name>.md), put into the skill's slot wherever a
// copy of the skill is made: `devcoach install`, the MCP prompt, the plugin's and the Gemini
// extension's bundled folders.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OPERATIONS } from "../src/api/operations";
import {
  composeSkill,
  DEFAULT_TRANSPORT,
  readSkill,
  readSkillFiles,
  readTransport,
  TRANSPORT_SLOT,
} from "../src/skill";

const root = join(import.meta.dirname, "..");
const read = (...path: string[]): string => readFileSync(join(root, ...path), "utf8");
/** A checkout may hold CRLF (Windows, core.autocrlf): what is asserted about the words is not about that. */
const lf = (text: string): string => text.replaceAll("\r\n", "\n");
const source = lf(read("assets", "SKILL.md"));
const references = readdirSync(join(root, "assets", "references")).map((name) => ({
  name,
  text: lf(read("assets", "references", name)),
}));

describe("the skill body names operations, not a transport", () => {
  it("says nothing only one transport could mean", () => {
    // How an operation is called, what a failed call looks like and where else state could be
    // read belong to the transport file. (The agent's own tools — file tools, the Agent tool —
    // are not devcoach's: "tool" alone is no transport word.)
    const transportWords = [
      /\bMCP\b/,
      /devcoach:\/\/(?!\S*\bui\b)/,
      /\bisError\b/,
      /\bresources?\b/i,
      /\bserver\b/i,
      /`[a-z_]+` tool\b/,
      /\bdevcoach api\b/,
    ];
    for (const { name, text } of [{ name: "SKILL.md", text: source }, ...references]) {
      for (const word of transportWords) expect(text, `${name} · ${word}`).not.toMatch(word);
    }
  });

  it("calls only operations that exist", () => {
    const known = new Set(OPERATIONS.map((op) => op.name));
    const called = new Set<string>();
    for (const { text } of [{ text: source }, ...references]) {
      // written as a call — `name(…)` — or after the word: "call `name`", "Call **`name`**"
      for (const [, name] of text.matchAll(/`([a-z]+(?:_[a-z]+)+)\(/g)) called.add(name as string);
      for (const [, name] of text.matchAll(/\bcall(?:ing)? \**`([a-z]+(?:_[a-z]+)+)`/gi)) {
        called.add(name as string);
      }
    }
    expect([...called].filter((name) => !known.has(name))).toEqual([]);
    // the operations no lesson happens without are all called somewhere
    for (const name of ["get_briefing", "get_onboarding", "log_lesson", "skip_lesson"]) {
      expect(called, name).toContain(name);
    }
    expect(called.size).toBeGreaterThan(12);
  });

  it("keeps its hard rules word for word", () => {
    expect(source).toContain("1. **`log_lesson` first, card last.** Call `log_lesson` silently");
    expect(source).toContain("2. **The card is written exactly once, and nothing follows it.**");
    expect(source).toContain("3. **A cue you decline is a `skip_lesson` call.**");
    expect(source).toContain("**From the cue (or prime) to the card: zero visible text.**");
    expect(source).toContain("then the body you\nsaved, word for word");
  });
});

describe("the transport, written into the skill", () => {
  it("the source has one slot, after the hard rules and before the first flow", () => {
    expect(source.split(TRANSPORT_SLOT)).toHaveLength(2);
    const at = source.indexOf(TRANSPORT_SLOT);
    expect(at).toBeGreaterThan(source.indexOf("3. **A cue you decline"));
    expect(at).toBeGreaterThan(source.indexOf("## Operations"));
    expect(at).toBeLessThan(source.indexOf("## Onboarding"));
  });

  it("the skill a model reads carries the MCP transport's text in the slot", () => {
    const transport = lf(readTransport("mcp"));
    expect(DEFAULT_TRANSPORT).toBe("mcp");
    expect(transport.length).toBeGreaterThan(200);
    expect(transport.length).toBeLessThan(1500); // one short file, not a second skill
    const skill = lf(readSkill());
    expect(skill).toBe(lf(readSkill("mcp")));
    expect(skill).toBe(source.replace(TRANSPORT_SLOT, transport.trim()));
    expect(skill).not.toContain(TRANSPORT_SLOT);
    // what the body no longer says is said here, once
    expect(skill).toContain("Each operation is a devcoach tool of the same name.");
    expect(skill).toContain("never through `devcoach://` resources");
    expect(skill).toContain("`get_briefing`\n  → `devcoach://briefing`");
    expect(readSkillFiles()[0]).toEqual({ path: "SKILL.md", content: readSkill() });
    expect(readSkillFiles("mcp")).toEqual(readSkillFiles());
  });

  it("a transport file may add to the front matter; one that does not exist adds nothing", () => {
    const cli = "---\nallowed-tools: Bash(devcoach *)\n---\nRun `devcoach api <operation>`.\n";
    const composed = composeSkill(source, cli);
    const frontMatter = composed.slice(0, composed.indexOf("\n---\n", 4));
    expect(frontMatter.startsWith("---\nname: devcoach\ndescription: >")).toBe(true);
    expect(
      frontMatter.endsWith(
        "only when the subject\n  is the user's own coaching data.\nallowed-tools: Bash(devcoach *)",
      ),
    ).toBe(true);
    expect(composed).toContain("comes back:\n\nRun `devcoach api <operation>`.\n\n## Onboarding");
    expect(composed).not.toContain(TRANSPORT_SLOT);
    // a replacement text is taken literally, whatever it holds
    expect(composeSkill(`a\n${TRANSPORT_SLOT}\nb`, "cost: $1 and $& and $`")).toBe(
      "a\ncost: $1 and $& and $`\nb",
    );
    // Windows checkouts: the front matter keeps the line ending it has
    expect(composeSkill("---\r\nname: x\r\n---\r\nbody\r\n", "---\nk: v\n---\ntext")).toBe(
      "---\r\nname: x\r\nk: v\r\n---\r\nbody\r\n",
    );
    expect(readTransport("pigeon")).toBe("");
    expect(readTransport("../SKILL")).toBe("");
    expect(lf(readSkill("pigeon"))).toBe(source.replace(TRANSPORT_SLOT, ""));
  });

  it("src/skill.ts loads in plain Node: scripts/sync-plugin.mjs imports it as it is", () => {
    const paths = execFileSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const skill = await import(${JSON.stringify(join(root, "src", "skill.ts"))});` +
          "process.stdout.write(JSON.stringify(skill.readSkillFiles('mcp').map((f) => f.path)));",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    expect(JSON.parse(paths)).toEqual(readSkillFiles().map((file) => file.path));
  });
});

describe("the bundled skills are that skill (run `npm run plugin:sync`)", () => {
  const filesIn = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        join(entry.parentPath, entry.name)
          .slice(dir.length + 1)
          .replaceAll("\\", "/"),
      )
      .sort();

  for (const host of ["plugin", "gemini-extension"]) {
    it(`${host}/skills/devcoach holds every skill file, byte for byte, and no other`, () => {
      const dir = join(root, host, "skills", "devcoach");
      const shipped = readSkillFiles();
      for (const file of shipped) {
        expect(read(host, "skills", "devcoach", ...file.path.split("/")), file.path).toBe(
          file.content,
        );
      }
      // the plugin also carries the code that paints the card (assets/hooks), synced apart
      const held = filesIn(dir).filter((path) => !path.startsWith("hooks/"));
      expect(held).toEqual(shipped.map((file) => file.path).sort());
    });
  }
});
