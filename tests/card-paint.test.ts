import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  accentFor,
  formatIn,
  formatInAnswer,
  paintFor,
  splitCard,
  TEAL,
} from "../assets/hooks/card";
import { formatLessonForDisplay } from "../src/core/prompts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const FEEDBACK = "Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)";
const lesson = {
  title: "Cache stampede",
  categories: ["redis"],
  level: "senior" as const,
  topic_id: "redis",
  summary: "One line.",
  body: "A hot key expires for everyone at once.\n\n```ts\nawait redis.set(key, json, { EX: ttl });\n```\n\n💡 **Senior tip:** add jitter.",
};

describe("the card a reply carries (assets/hooks/card.ts)", () => {
  it("finds the card devcoach itself renders, with the reply before it and the feedback after", () => {
    const card = splitCard(`Done.\n\n${formatLessonForDisplay(lesson)}\n\n${FEEDBACK}`);
    expect(card).toEqual({
      before: "Done.",
      meta: "· redis · senior",
      body: `**Cache stampede**\n\n${lesson.body}`,
      after: FEEDBACK,
    });
  });

  it("takes a reply that is the card alone, and a header a model wrote without backticks", () => {
    const card = splitCard("> 🎓 devcoach · sqlite · mid\n>\n> **Title**\n>\n> Text.");
    expect(card).toEqual({
      before: "",
      meta: "· sqlite · mid",
      body: "**Title**\n\nText.",
      after: "",
    });
  });

  it("reads CRLF text and stops the card at the first line that is not quoted", () => {
    const card = splitCard(
      "> `🎓 devcoach` · git · junior\r\n> Text.\r\nNot quoted.\r\n> A later quote.",
    );
    expect(card?.body).toBe("Text.");
    expect(card?.after).toBe("Not quoted.\n> A later quote.");
  });

  it("leaves alone a reply with no card, a header with nothing under it, and the label in running text", () => {
    expect(splitCard("Just a reply.\n\n> a quote of its own")).toBeNull();
    expect(splitCard("> `🎓 devcoach` · git · junior")).toBeNull();
    expect(splitCard("The card starts with `🎓 devcoach` in backticks.")).toBeNull();
  });

  it("does not take a card shown inside a code fence for a card", () => {
    const shown = `What \`devcoach share\` prints:\n\n\`\`\`text\n${formatLessonForDisplay(lesson)}\n\`\`\`\n`;
    expect(splitCard(shown)).toBeNull();
    const tildes = `~~~\n> \`🎓 devcoach\` · git · junior\n> Text.\n~~~`;
    expect(splitCard(tildes)).toBeNull();
    // A fence that closed before the card does not hide it.
    expect(splitCard("```sh\nls\n```\n\n> `🎓 devcoach` · git · junior\n> Text.")?.body).toBe(
      "Text.",
    );
  });
});

describe("the accent per Claude Code theme", () => {
  it("is the site's teal for dark and light, the terminal's cyan for the ANSI themes", () => {
    expect(accentFor("dark")).toBe(TEAL.dark);
    expect(accentFor("dark-daltonized")).toBe(TEAL.dark);
    expect(accentFor("light")).toBe(TEAL.light);
    expect(accentFor("light-daltonized")).toBe(TEAL.light);
    expect(accentFor("dark-ansi")).toBe("cyan");
    expect(accentFor("light-ansi")).toBe("cyan");
  });

  it("falls back to the teal that reads on both backgrounds for a theme it does not know", () => {
    expect(accentFor("")).toBe(TEAL.either);
    expect(accentFor("auto")).toBe(TEAL.either);
  });
});

describe("the format the painter follows", () => {
  it("reads it from a saved lesson and from a briefing, as JSON text or as data", () => {
    // What a tool.call hook receives for an MCP tool in Claude Code 2.1.337: JSON text.
    expect(formatIn('{"id":"t","lesson_format":"boxed","reply_check":"…"}')).toBe("boxed");
    expect(formatIn('{"lesson_format":{"name":"bands","instructions":"…"}}')).toBe("bands");
    expect(formatIn({ structuredContent: { lesson_format: "quote" } })).toBe("quote");
    expect(formatIn({ lesson_format: { name: "quote-color" } })).toBe("quote-color");
  });

  it("reads it from what a `devcoach api` command printed: the envelope's result", () => {
    const printed = (value: unknown): string => `${JSON.stringify(value)}\n`;
    expect(formatInAnswer(printed({ ok: true, result: { id: "x", lesson_format: "boxed" } }))).toBe(
      "boxed",
    );
    expect(
      formatInAnswer(
        printed({ ok: true, result: { lesson_format: { name: "quote", instructions: "…" } } }),
      ),
    ).toBe("quote");
    // a failed call, a result that names none, text that is no envelope, no text at all
    expect(
      formatInAnswer(printed({ ok: false, error: "x", result: { lesson_format: "boxed" } })),
    ).toBeNull();
    expect(formatInAnswer(printed({ ok: true, result: [] }))).toBeNull();
    expect(formatInAnswer(printed({ ok: true, result: "Cue skipped" }))).toBeNull();
    expect(formatInAnswer(printed({ lesson_format: "boxed" }))).toBeNull();
    expect(formatInAnswer("error: unknown command 'api'")).toBeNull();
    expect(formatInAnswer(undefined)).toBeNull();
  });

  it("answers null for a result that names none, so the last known format stays", () => {
    for (const nothing of [undefined, null, "", "not json", "{}", { lesson_format: 3 }, 42]) {
      expect(formatIn(nothing)).toBeNull();
    }
  });

  it("paints a rail by default, a frame for boxed, nothing for quote and bands", () => {
    expect(paintFor(null)).toBe("rail");
    expect(paintFor("quote-color")).toBe("rail");
    expect(paintFor("a-format-of-a-later-version")).toBe("rail");
    expect(paintFor("boxed")).toBe("box");
    expect(paintFor("quote")).toBe("none");
    expect(paintFor("bands")).toBe("none");
  });
});

describe("the painting code ships inside the skill folder", () => {
  const read = (...p: string[]) => readFileSync(join(root, ...p), "utf8");

  it("the plugin's copy is identical to assets/hooks (run `npm run plugin:sync`)", () => {
    for (const file of ["card.ts", "paint.tsx", "register.tsx"]) {
      expect(read("plugin", "skills", "devcoach", "hooks", file)).toBe(
        read("assets", "hooks", file),
      );
    }
  });

  it("the plugin's hooks.json names the module beside the classic hooks, by a path inside the plugin", () => {
    const hooks = JSON.parse(read("plugin", "hooks", "hooks.json"));
    expect(hooks.modules).toEqual(["../skills/devcoach/hooks/register.tsx"]);
    expect(Object.keys(hooks.hooks)).toEqual(["Stop", "UserPromptSubmit"]);
  });

  /** Every call on the engine a module file makes, by noun and method. */
  const engineCalls = (...file: string[]): string[] =>
    [...new Set([...read(...file).matchAll(/\$\.([a-z]+\.[a-zA-Z]+)\(/g)].map((m) => m[1]))].sort();

  it("the module draws and watches: elements and the theme to draw, the server's state and a toast to say it is down, nothing else", () => {
    // the drawing is one file, shared by every flavour's module…
    expect(engineCalls("assets", "hooks", "paint.tsx")).toEqual(["config.list", "ui.resolve"]);
    // …and what this module adds to it is the watch on its server
    expect(engineCalls("assets", "hooks", "register.tsx")).toEqual([
      "clock.sleep",
      "mcp.connect",
      "ui.toast",
    ]);
    expect(read("assets", "hooks", "register.tsx")).toContain("paintCards(on, () => format);");
    // The watchdog carries no pacing: it calls no tool and answers no classic hook.
    expect(read("assets", "hooks", "register.tsx")).not.toMatch(/mcp\.call|classic\./);
    // …and it listens to devcoach's own two tools only.
    expect(read("assets", "hooks", "register.tsx")).toContain(
      'on("tool.call", { tool: FORMAT_TOOLS }',
    );
    // the terminal rail is the heavy line, cut at the lesson's height; other surfaces keep a border
    const module = read("assets", "hooks", "paint.tsx");
    expect(module).toContain('const RAIL = "┃\\n".repeat(400);');
    expect(module).toContain('e.surface === "terminal"');
    expect(module).toContain('overflow="hidden"');
  });

  // The flavour with no MCP server has a module of its own, in its own folder: the same
  // drawing, the format read from what the command printed, and nothing that watches a server.
  it("the cli flavour's module draws with the same file, listens to Bash for devcoach's two commands, and is no watchdog", () => {
    const cli = ["plugin-flavours", "cli", "skills", "devcoach", "hooks", "register-cli.tsx"];
    const module = read(...cli);
    expect(engineCalls(...cli)).toEqual([]); // every call on the engine is the shared drawing's
    expect(module).toContain('import { paintCards } from "./paint";');
    expect(module).toContain("paintCards(on, () => format);");
    expect(module).toContain('on("tool.call", { tool: "Bash" }');
    expect(module).toContain("/^\\s*devcoach-cli api (log_lesson|get_briefing)\\b/");
    expect(module).not.toMatch(/session\.start|mcp\.|ui\.toast|clock\.|classic\./);
    const hooks = JSON.parse(read("plugin-flavours", "cli", "hooks", "hooks.json"));
    expect(hooks.modules).toEqual(["../skills/devcoach/hooks/register-cli.tsx"]);
  });
});
