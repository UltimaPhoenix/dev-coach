// The skill, and the one thing in it that depends on the transport. assets/SKILL.md and its
// references name devcoach's operations and never say how one is called; that is written by
// ONE file per transport (assets/transports/<name>.md), put into the skill's slot wherever a
// copy of the skill is made: `devcoach install`, the MCP prompt, the plugin's and the Gemini
// extension's bundled folders.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { findOperation, OPERATIONS } from "../src/api/operations";
import { highlighterLibrary } from "../src/core/highlighter";
import {
  composeSkill,
  DEFAULT_TRANSPORT,
  readLessonFormat,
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
/** The body's size for the server's transport, in characters; the shell's text is longer. */
const BODY_CEILING = 11_900;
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
    // references/app.md is the exception: the app it builds reaches devcoach as a local MCP
    // server of the Claude desktop app, whatever transport the agent itself uses.
    const neutral = references.filter((reference) => reference.name !== "app.md");
    for (const { name, text } of [{ name: "SKILL.md", text: source }, ...neutral]) {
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
    expect(source.replace(/\s+/g, " ")).toContain("then the body you saved, word for word");
  });
});

// The body is what a lesson pays for: it enters the conversation the first time the skill is
// loaded and every later call of the session reads it again. What a lesson does not need (the
// questions about the log, what may follow feedback, courses, sharing, the app) is in a
// reference file, read when the user asks for it.
describe("the skill's body holds the lesson, and sends elsewhere for the rest", () => {
  /** The skill as it enters a conversation: without the front matter, which is never loaded with it. */
  const bodyOf = (skill: string): string => skill.slice(skill.indexOf("\n---\n", 4) + 5);
  const names = references.map((reference) => reference.name);

  it("stays within its size, for each transport", () => {
    // Characters. Raise a ceiling only for a rule a lesson cannot do without: anything else
    // belongs in a reference. `npm run battery -- cost` says what a body of another size costs.
    expect(bodyOf(lf(readSkill("mcp"))).length).toBeLessThan(BODY_CEILING);
    expect(bodyOf(lf(readSkill("cli"))).length).toBeLessThan(BODY_CEILING + 800);
  });

  it("reaches every reference file: from the body, or from the reference that needs it", () => {
    const reachedFrom = (text: string): string[] =>
      names.filter((name) => text.includes(`references/${name}`));
    const fromBody = reachedFrom(source);
    expect(fromBody).toEqual(
      expect.arrayContaining([
        "after-lesson.md",
        "app.md",
        "card-display.md",
        "course.md",
        "onboarding.md",
        "queries.md",
        "review.md",
        "sharing.md",
      ]),
    );
    const further = references
      .filter((reference) => fromBody.includes(reference.name))
      .flatMap((reference) => reachedFrom(reference.text));
    expect(names.filter((name) => ![...fromBody, ...further].includes(name))).toEqual([]);
  });

  it("holds the lesson as one section, five steps in order, each rule once", () => {
    const lesson = source.slice(
      source.indexOf("## A lesson"),
      source.indexOf("## Everything else"),
    );
    const steps = ["**When.**", "**1. Read.**", "**2. Choose**", "**3. Save.**", "**4. Show.**"];
    const at = [...steps, "**5. Feedback.**"].map((step) => lesson.indexOf(step));
    expect(at.every((position) => position > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    // the sections it replaces said some of these twice, and the two copies had begun to differ
    for (const title of [
      "## Onboarding",
      "## Read-only database",
      "## Before delivering a lesson",
      "## When to activate",
      "## Choosing what to teach",
      "## Lesson format",
      "## Logging and feedback",
      "## Operating notes",
    ])
      expect(source, title).not.toContain(title);
    const body = source.replace(/\s+/g, " ");
    for (const once of [
      "zero visible text",
      "word for word",
      "ONE silent call",
      "raise the bar",
      "names its language on the opening fence",
      "Never mix two formats",
      "prefer a different angle",
      "never touch the notebook",
      "Never call `update_knowledge`",
      "is the only line allowed after the card",
      "The lesson never replaces the answer",
    ])
      expect(body.split(once), once).toHaveLength(2);
  });

  it("stays whole when Claude Code compacts the conversation", () => {
    // Claude Code keeps about 5,000 tokens of a loaded skill after a compaction (its
    // documentation); a devcoach result measures about 2.6 characters a token in the battery's
    // sessions. A longer body would lose its tail there: the feedback step, the table.
    const kept = 5_000 * 2.6;
    for (const transport of ["mcp", "cli"]) {
      const skill = lf(readSkill(transport));
      expect(skill.slice(skill.indexOf("\n---\n", 4) + 5).length, transport).toBeLessThan(kept);
    }
  });

  it("keeps out of the body what its references say", () => {
    // each of these was a section of the body: the reference is now the one place that says it
    expect(source).not.toContain("## Profile queries");
    expect(source).not.toContain("**Starring:**");
    expect(source).not.toContain("**Profile expansion:**");
    const reference = (name: string): string =>
      references.find((one) => one.name === name)?.text ?? "";
    expect(reference("queries.md")).toContain('`get_lessons({feedback: "dont_know"})`');
    expect(reference("after-lesson.md")).toContain("**Starring:**");
    expect(reference("after-lesson.md")).toContain("**Profile expansion:**");
    // the notebook's update comes with the briefing when it is due; asked for, it is here
    expect(reference("review.md")).toContain("`get_briefing({notebook_update: true})`");
    expect(reference("review.md")).toContain("`references/calibration.md`");
    expect(source).not.toMatch(/ordinary reply/);
    expect(reference("sharing.md")).toContain("is an ordinary reply, not a lesson");
  });
});

/** The front matter's `description` as a reader of the YAML gets it: the folded lines, one space apart. */
function descriptionOf(skill: string): string {
  const block = /\ndescription: >\n((?: {2}.*\n)+)/.exec(skill)?.[1] ?? "";
  return block
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.slice(2))
    .join(" ");
}

describe("the skill's front matter", () => {
  it("keeps the description within the 1,024 characters of the Agent Skills format", () => {
    // Over it, the MCP SDK refuses to serve the skill and Codex CLI cuts it (it was 1,323).
    const description = descriptionOf(source);
    expect(description.startsWith("The user's own learning record")).toBe(true);
    // however a reader counts: characters, bytes, or with the newline a folded scalar keeps
    expect(description.length + 1).toBeLessThanOrEqual(1024);
    expect(Buffer.byteLength(description) + 1).toBeLessThanOrEqual(1024);
    expect(/\nname: devcoach\n/.test(source)).toBe(true);
    // a transport that adds front matter of its own leaves the description as it is
    const withMore = composeSkill(source, "---\nallowed-tools: Bash(devcoach *)\n---\ntext");
    expect(descriptionOf(withMore)).toBe(description);
    expect(descriptionOf(lf(readSkill()))).toBe(description);
  });

  it("still names every case the skill fires on, and the one it must stay out of", () => {
    const description = descriptionOf(source);
    const cases = description.split(/\(\d\) /).slice(1);
    expect(cases).toHaveLength(6);
    const says = (index: number, ...words: string[]): void => {
      for (const word of words) expect(cases[index], `(${index + 1}) ${word}`).toContain(word);
    };
    says(0, "mentions devcoach in any form", "setup", "onboarding", "topic", "profile", "notebook");
    says(1, "their own learning or skill level", "what they learned", "coaching log");
    says(1, "lesson history", "starred", "couldn't-follow", "technology", "new tech");
    says(2, "a devcoach hook cue requests a lesson");
    says(3, "you just completed substantial technical work", "ONE lesson", "silently");
    says(3, "code", "review", "commit", "debugging", "config", "queries", "infra");
    says(4, "share or import a lesson", "`devcoach:lesson:` code", "share link", "URL");
    says(4, "`.devcoach.md` file");
    says(5, "taught properly", '"explain this step by step"', '"start a course"');
    says(5, '"teach me X from the basics"', "`/devcoach:course`", "courses");
    expect(description).toContain(
      "Do NOT use for ordinary development work that merely contains words like profile, " +
        "lessons or notebook: only for the user's own coaching data.",
    );
  });
});

describe("the transport, written into the skill", () => {
  it("the source has one slot, after the hard rules and before the first flow", () => {
    expect(source.split(TRANSPORT_SLOT)).toHaveLength(2);
    const at = source.indexOf(TRANSPORT_SLOT);
    expect(at).toBeGreaterThan(source.indexOf("3. **A cue you decline"));
    expect(at).toBeGreaterThan(source.indexOf("## Operations"));
    expect(at).toBeLessThan(source.indexOf("## A lesson"));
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
        "only for\n  the user's own coaching data.\nallowed-tools: Bash(devcoach *)",
      ),
    ).toBe(true);
    expect(composed).toContain("comes back:\n\nRun `devcoach api <operation>`.\n\n## A lesson");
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

describe("the skill, written for the CLI transport", () => {
  const cli = lf(readSkill("cli"));
  const frontMatter = cli.slice(0, cli.indexOf("\n---\n", 4));

  it("carries the transport text in the slot and its rule in the front matter", () => {
    const transport = lf(readTransport("cli"));
    const text = transport.slice(transport.indexOf("\n---\n", 4) + 5).trim();
    expect(text.length).toBeGreaterThan(400);
    expect(text.length).toBeLessThan(1650); // one short file, like mcp.md — not a second skill
    expect(cli).toContain(text);
    expect(frontMatter.startsWith("---\nname: devcoach\ndescription: >")).toBe(true);
    expect(frontMatter.endsWith("allowed-tools: Bash(devcoach api *)")).toBe(true);
    // the body around the slot is the same skill, word for word
    expect(cli.slice(cli.indexOf("## A lesson"))).toBe(source.slice(source.indexOf("## A lesson")));
    expect(readSkillFiles("cli")[0]).toEqual({ path: "SKILL.md", content: readSkill("cli") });
    expect(readSkillFiles("cli").slice(1)).toEqual(readSkillFiles("mcp").slice(1));
  });

  it("says how a call is made, how it answers, where argument names are, and to stay silent", () => {
    expect(cli).toContain("**Each operation is the shell command `devcoach api <operation>`**");
    expect(cli).toContain('`devcoach api get_lessons \'{"search": "sqlite"}\'`');
    // the one character single quotes do not carry: none bare, and how each kind is written
    expect(cli).toContain("so\n  the JSON holds no bare `'`.**");
    expect(cli).toContain("In prose write the typographic one (`it’s`");
    expect(cli).toContain("one that code needs is written `'\\''`");
    expect(cli).toContain("**A command refused or broken before `devcoach` answers**");
    expect(cli).toContain("Never reword a lesson, or drop\n  its code, to get it through.");
    expect(cli).toContain('`{"ok":false,"error":"…"}`: the call failed');
    expect(cli).toContain("`devcoach api --json <operation>` prints its schema");
    expect(cli).toContain("**A call is silent, like the rest of the flow**");
    // nothing of the other transport
    for (const word of [/\bMCP\b/, /devcoach:\/\//, /\bisError\b/, /tool of the same name/])
      expect(cli.slice(cli.indexOf("## Operations"), cli.indexOf("## A lesson"))).not.toMatch(word);
  });

  it("names another command where a wrapper brings its own", () => {
    const plugin = readSkill("cli", "devcoach-cli");
    expect(plugin).toContain("allowed-tools: Bash(devcoach-cli api *)");
    expect(plugin).toContain("`devcoach-cli api get_briefing`");
    expect(plugin).not.toMatch(/devcoach api\b/);
    expect(plugin.replaceAll("devcoach-cli api", "devcoach api")).toBe(readSkill("cli"));
    // the MCP skill names no command: nothing to rename
    expect(readSkill("mcp", "devcoach-cli")).toBe(readSkill("mcp"));
    expect(readSkillFiles("cli", "devcoach-cli")[0]?.content).toBe(plugin);
  });
});

// A lesson's code is coloured only where its block says what it is: the dashboard and the user's
// own app read the language on the fence and never guess, and that name is all a terminal or a
// chat is given (a YAML block once came out plain). So the rule is said on every path a lesson
// is written by: the skill, the format the briefing hands over, the reference for a card the
// client draws, and log_lesson's `body`, the one text the cue's no-skill fallback reads too.
// What they name is held against the highlighter devcoach ships.
describe("every code block names its language", () => {
  const flat = (text: string): string => text.replace(/\s+/g, " ");
  const highlighter: { getLanguage(name: string): unknown; listLanguages(): string[] } =
    // the library and the languages added beside it, as every surface loads them
    runInNewContext(`${highlighterLibrary()}\nhljs`);
  const knows = (language: string): boolean => highlighter.getLanguage(language) !== undefined;
  /** The languages a text puts on a fence: ` ```ts ` in a sentence, or opening an example. */
  const fenceLanguages = (text: string): string[] =>
    [...text.matchAll(/```([a-z][\w+#-]*)/g)].map(([, language]) => language as string);
  const reference = (name: string): string =>
    references.find((one) => one.name === name)?.text ?? "";
  const logLesson = findOperation("log_lesson");
  const input = z.toJSONSchema(logLesson?.input ?? z.object({}), { io: "input" }) as {
    properties?: Record<string, { description?: string }>;
  };
  const lessonPaths = [
    { name: "SKILL.md", text: source },
    { name: "formats/quote.md", text: lf(readLessonFormat("quote")) },
    { name: "formats/bands.md", text: lf(readLessonFormat("bands")) },
    { name: "references/card-display.md", text: reference("card-display.md") },
    { name: "log_lesson's body", text: input.properties?.body?.description ?? "" },
  ];

  it("says so wherever a lesson is written, with YAML among the examples", () => {
    for (const { name, text } of lessonPaths) {
      expect(flat(text), name).toContain("names its language on the opening fence");
      expect(fenceLanguages(text), name).toContain("yaml");
    }
    // in the skill it is a rule of what is saved: which name, why, and what stays bare
    const save = flat(source.slice(source.indexOf("**3. Save.**"), source.indexOf("**4. Show.**")));
    expect(save).toContain("**Code:** every fenced code block names its language");
    expect(save).toContain("the language the text is written in, not the tool or the file");
    expect(save).toContain("a Compose file or a CI workflow is ` ```yaml `");
    expect(save).toContain("never `docker-compose` or `yaml:ci.yml`");
    expect(save).toContain("That name is what gets the code coloured");
    expect(save).toContain("Leave a fence bare only for what is not code");
    // the two written formats and the `body` field say it short: which name, and what stays bare
    const short = lessonPaths.filter(({ name }) => /^formats|body$/.test(name));
    expect(short).toHaveLength(3);
    for (const { name, text } of short) {
      expect(flat(text), name).toMatch(/```yaml(?: `)? for a Compose file/);
      expect(flat(text), name).toContain("Only what is not code (program output, a diagram)");
    }
  });

  it("names on its fences only languages the highlighter has", () => {
    for (const { name, text } of lessonPaths) {
      const named = fenceLanguages(text);
      expect(named.length, name).toBeGreaterThan(1);
      expect(
        named.filter((language) => !knows(language)),
        name,
      ).toEqual([]);
    }
  });

  it("the course contract lists the highlighter's languages: all of them, and no other", () => {
    const course = flat(reference("course.md"));
    const [, names = "", shortForms = ""] =
      /The highlighter knows `([a-z0-9 -]+)` and the usual short forms \(`([a-z0-9 ]+)`\)/.exec(
        course,
      ) ?? [];
    // three of the library's names are not what a snippet is written in
    const notForSnippets = ["php-template", "plaintext", "python-repl"];
    const forSnippets = highlighter
      .listLanguages()
      .filter((language) => !notForSnippets.includes(language))
      .sort();
    expect(highlighter.listLanguages()).toEqual(expect.arrayContaining(notForSnippets));
    expect(names.split(" ")).toEqual(forSnippets);
    // a short form is another name of a listed language, never a language of its own
    const listed = new Set(forSnippets.map((language) => highlighter.getLanguage(language)));
    expect(shortForms.split(" ").length).toBeGreaterThan(8);
    for (const short of shortForms.split(" ")) {
      expect(forSnippets, short).not.toContain(short);
      expect(listed.has(highlighter.getLanguage(short)), short).toBe(true);
    }
    // every class the contract writes is known, except the one it shows as a language outside
    const classes = [...course.matchAll(/\blanguage-([a-z0-9-]+)/g)].map(([, name]) => name);
    expect(classes.filter((name) => !knows(name as string))).toEqual(["hcl"]);
    expect(course).toContain(
      "A language outside that list stays plain: keep its own name on the class (`language-hcl`)",
    );
    expect(course).toContain("a Compose file or a CI workflow is `language-yaml`");
    expect(course).toContain("Never leave a snippet without a class");
    // what the contract used to promise for any language, and a count nothing checked
    expect(course).not.toContain("highlighted in that language");
    expect(course).not.toMatch(/\b\d+ in all\b/);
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
