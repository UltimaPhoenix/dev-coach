import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { getUiCapability, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { describe, expect, it } from "vitest";
import { buildLessonApp } from "../scripts/build-lesson-app.mjs";
import {
  cardFormat,
  cardHtml,
  draftOf,
  escapeHtml,
  lessonOf,
} from "../scripts/lesson-app/card.mjs";
import {
  EXTRA_LANGUAGES,
  highlighterLibrary,
  highlighterStylesheet,
  SYNTAX_TOKENS,
} from "../src/core/highlighter";
import { APP_MIME_TYPE, createServer, drawsApps, LESSON_CARD_URI } from "../src/mcp/server";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const UI = { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [APP_MIME_TYPE] } } };

async function connect(capabilities: Record<string, unknown> = {}) {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  await server.connect(st);
  const client = new Client({ name: "t", version: "1.0.0" }, { capabilities });
  await client.connect(ct);
  return client;
}

const lessonArgs = (id: string) => ({
  id,
  topic_id: "redis",
  categories: ["redis"],
  title: "Cache stampede",
  level: "senior",
  summary: "A hot key expires for everyone at once.",
  body: "A hot key expires for everyone at once.\n\n💡 **Senior tip:** add jitter.",
});

describe("the lesson card's markup (scripts/lesson-app/card.mjs)", () => {
  const lesson = {
    title: "A <b>title</b>",
    topic: "redis",
    level: "senior",
    body: "x",
    format: "boxed",
  };

  it("escapes every value it places, and takes the body as already sanitised HTML", () => {
    expect(escapeHtml(`<img src=x onerror="a('b')">&`)).toBe(
      "&lt;img src=x onerror=&quot;a(&#39;b&#39;)&quot;&gt;&amp;",
    );
    const html = cardHtml({ ...lesson, topic: "<i>t</i>" }, "<p>safe <code>body</code></p>");
    expect(html).toContain('<h1 class="title">A &lt;b&gt;title&lt;/b&gt;</h1>');
    expect(html).toContain(" · &lt;i&gt;t&lt;/i&gt; · senior");
    expect(html).toContain('<div class="body"><p>safe <code>body</code></p></div>');
  });

  it("draws the format's own shape: a class per format, bands instead of a header", () => {
    expect(cardHtml(lesson, "")).toContain('<article class="card boxed">');
    expect(cardHtml({ ...lesson, format: "quote-color" }, "")).toMatch(
      /class="label"><svg [^>]*class="logo" aria-hidden="true">.*<\/svg>devcoach<\/span>/,
    );
    const bands = cardHtml({ ...lesson, format: "bands" }, "");
    expect(bands).toMatch(/<p class="band"><span><svg .*<\/svg>devcoach<\/span><\/p>/);
    expect(bands).toContain('<p class="band">redis · senior</p>');
    expect(bands).not.toContain('class="head"');
  });

  it("reads a lesson from the tool's arguments and from its result; nothing else is a lesson", () => {
    expect(lessonOf({ ...lessonArgs("a"), lesson_format: "boxed" })).toMatchObject({
      title: "Cache stampede",
      topic: "redis",
      level: "senior",
      format: "boxed",
    });
    expect(lessonOf(lessonArgs("a"))?.format).toBe("quote-color"); // the arguments name no format
    expect(lessonOf({ title: "T", summary: "Only a summary.", body: "  " })?.body).toBe(
      "Only a summary.",
    );
    for (const nothing of [
      null,
      undefined,
      "text",
      {},
      { title: "T" },
      { body: "b" },
      { title: " ", body: "b" },
    ]) {
      expect(lessonOf(nothing)).toBeNull();
    }
    expect(cardFormat("sparkles")).toBe("quote-color");
    expect(cardFormat("bands")).toBe("bands");
  });

  it("a lesson being written is drawn as far as it goes, and says so", () => {
    const nothing = cardHtml(draftOf(undefined), "");
    expect(nothing).toContain("</svg>devcoach");
    expect(nothing).toContain('role="status"');
    expect(nothing).not.toContain("<h1"); // no title yet: no empty line in its place
    const half = draftOf({
      topic_id: "redis",
      title: "Cache <st",
      body: "A hot key exp",
      level: 3,
    });
    expect(half).toMatchObject({ topic: "redis", level: "", body: "A hot key exp", writing: true });
    expect(cardHtml(half, "<p>A hot key exp</p>")).toContain("Cache &lt;st");
    expect(cardHtml({ ...half, format: "bands" }, "")).toContain("writing the lesson");
    // the whole lesson does not say it any more
    expect(cardHtml({ ...half, writing: undefined }, "")).not.toContain("writing the lesson");
  });
});

describe("the page (assets/static/lesson-card-app.html)", () => {
  const tracked = readFileSync(join(root, "assets", "static", "lesson-card-app.html"), "utf8");

  it("is what the build produces (run `npm run app:build`)", async () => {
    expect(await buildLessonApp()).toBe(tracked);
  });

  it("is one self-contained file that speaks the view's side of MCP Apps", () => {
    // about 223 000 characters: 89 000 before the highlighter, which is 134 000 of them
    expect(tracked.length).toBeLessThan(250_000);
    expect(tracked).not.toMatch(/<script[^>]+src=/);
    expect(tracked).not.toMatch(/<link[^>]+href=/);
    for (const method of [
      "ui/initialize",
      "ui/notifications/initialized",
      "ui/notifications/tool-input-partial",
      "ui/notifications/tool-input",
      "ui/notifications/tool-cancelled",
      "ui/notifications/tool-result",
      "ui/notifications/host-context-changed",
      "ui/notifications/size-changed",
      "ui/resource-teardown",
    ]) {
      expect(tracked, method).toContain(method);
    }
    expect(tracked).toContain("DOMPurify"); // the lesson's markdown is sanitised before it is inserted
  });

  it("carries the highlighter once, with its licence, and devcoach's own code colours", () => {
    const count = (needle: string) => tracked.split(needle).length - 1;
    // the same text a course document carries: the licence in a comment, then the library
    expect(count(`<script>${highlighterLibrary()}</script>`)).toBe(1);
    expect(count("Highlight.js v")).toBe(1);
    expect(tracked).toContain("Copyright (c) 2006, Ivan Sagalaev");
    expect(tracked).toContain("Redistributions in binary form must reproduce");
    for (const name of EXTRA_LANGUAGES) {
      expect(count(`hljs.registerLanguage("${name}",`), name).toBe(1);
    }
    // one palette: the stylesheet of src/core/highlighter.ts, not a copy of its values
    expect(count(`<style>${highlighterStylesheet()}</style>`)).toBe(1);
    expect(count(`--syn-keyword:${SYNTAX_TOKENS.light.keyword}`)).toBe(1);
    expect(count(`--syn-keyword:${SYNTAX_TOKENS.dark.keyword}`)).toBe(2); // the OS, the host
  });
});

describe("the constants are the MCP Apps SDK's", () => {
  it("names the same MIME type and reads the capability as the SDK does", () => {
    expect(APP_MIME_TYPE).toBe(RESOURCE_MIME_TYPE);
    expect(LESSON_CARD_URI.startsWith("ui://")).toBe(true);
    const cases = [
      UI,
      {},
      undefined,
      { extensions: {} },
      { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html"] } } },
      { extensions: { "io.modelcontextprotocol/ui": {} } },
    ];
    for (const capabilities of cases) {
      const official =
        getUiCapability(capabilities as never)?.mimeTypes?.includes(RESOURCE_MIME_TYPE) ?? false;
      expect(drawsApps(capabilities), JSON.stringify(capabilities)).toBe(official);
    }
  });
});

describe("log_lesson as an MCP App", () => {
  it("names its page, and the page is served as an app resource", async () => {
    const client = await connect(UI);
    const { tools } = await client.listTools();
    const tool = tools.find((t) => t.name === "log_lesson") as {
      _meta?: { ui?: { resourceUri?: string } };
    };
    expect(tool._meta?.ui?.resourceUri).toBe(LESSON_CARD_URI);
    const read: any = await client.readResource({ uri: LESSON_CARD_URI });
    expect(read.contents[0].mimeType).toBe(APP_MIME_TYPE);
    expect(read.contents[0].text).toContain('<main id="lesson" hidden>');
    expect(read.contents[0]._meta.ui.prefersBorder).toBe(false);
  });

  it("where the client draws the card, the model is told to write none", async () => {
    const client = await connect(UI);
    const briefing: any = await client.callTool({ name: "get_briefing", arguments: {} });
    const format = briefing.structuredContent.lesson_format;
    expect(format.shown_by).toBe("devcoach");
    expect(format.name).toBe("quote-color");
    expect(format.instructions).toContain("Do NOT write the card.");
    const saved: any = await client.callTool({
      name: "log_lesson",
      arguments: lessonArgs("app-shown"),
    });
    expect(saved.structuredContent.card_shown).toBe(true);
    expect(saved.structuredContent.reply_check).toContain("Do NOT write the card");
    expect(saved.structuredContent.reply_check).toContain("Did that land?");
    expect(saved.structuredContent.lesson_format).toBe("quote-color");
    // The page draws the card from this answer: here, and only here, it holds the whole lesson.
    const args = lessonArgs("app-shown");
    expect(saved.structuredContent).toMatchObject({ title: args.title, body: args.body });
    expect(lessonOf(saved.structuredContent)).toMatchObject({ title: args.title });
    await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "app-shown" } });
  });

  it("any other client keeps the card it writes itself", async () => {
    const client = await connect();
    const briefing: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(briefing.structuredContent.lesson_format.shown_by).toBeUndefined();
    expect(briefing.structuredContent.lesson_format.instructions).toContain("> `🎓 devcoach`");
    const saved: any = await client.callTool({
      name: "log_lesson",
      arguments: lessonArgs("app-text"),
    });
    expect(saved.structuredContent.card_shown).toBeUndefined();
    expect(saved.structuredContent.reply_check).toContain("write the card now");
    // The model writes the card from what it has just sent: the lesson does not come back.
    expect(saved.structuredContent.body).toBeUndefined();
    expect(saved.structuredContent.title).toBeUndefined();
    await client.callTool({ name: "delete_lesson", arguments: { lesson_id: "app-text" } });
  });
});
