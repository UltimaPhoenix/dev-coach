// What the highlighter devcoach ships knows, and what is written for it. The library is loaded
// here as a page loads it (the text `highlighterLibrary()` inlines, run as a script), so a
// language the demo data or the card relies on is checked against the real thing: a fence whose
// language the library lacks stays plain, and nothing else would say so.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { colourWith, renderBody } from "../scripts/lesson-app/card.mjs";
import {
  EXTRA_LANGUAGES,
  HIGHLIGHTER_FILES,
  highlighterBlock,
  highlighterLibrary,
  highlighterStylesheet,
} from "../src/core/highlighter";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const vendored = (name: string) =>
  readFileSync(join(root, "assets", "static", "vendor", name), "utf8");

interface Hljs {
  versionString: string;
  listLanguages(): string[];
  getLanguage(name: string): { name: string } | undefined;
  highlight(code: string, options: { language: string }): { value: string };
}
interface CodeToken {
  type: string;
  lang?: string;
}
interface Marked {
  parse(markdown: string, options?: { highlight?: unknown }): string;
  lexer(markdown: string): CodeToken[];
  walkTokens(tokens: CodeToken[], visit: (token: CodeToken) => void): void;
}

/** The page's three globals, without a browser: each vendored script run in one context. */
const page = vm.createContext({});
vm.runInContext(highlighterLibrary() as string, page);
vm.runInContext(vendored("marked.min.js"), page);
const hljs = page.hljs as Hljs;
const marked = page.marked as Marked;

const COMMON_BUILD_LANGUAGES = 36;
const spans = (html: string) => html.match(/<span class="hljs-/g)?.length ?? 0;

describe("the highlighter devcoach ships (assets/static/vendor/highlight*.js)", () => {
  const version = /Highlight\.js v(\d+\.\d+\.\d+)/.exec(vendored("highlight.min.js"))?.[1];

  it("is one version: the library, and every language file added to it", () => {
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(hljs.versionString).toBe(version);
    expect(HIGHLIGHTER_FILES).toEqual([
      "highlight.min.js",
      ...EXTRA_LANGUAGES.map((name) => `highlight.${name}.min.js`),
    ]);
    for (const name of EXTRA_LANGUAGES) {
      const file = vendored(`highlight.${name}.min.js`);
      // the official per-language file, as its own header names it
      expect(
        file.startsWith(`/*! \`${name}\` grammar compiled for Highlight.js ${version} */`),
      ).toBe(true);
      expect(file).toContain(`hljs.registerLanguage("${name}",`);
    }
  });

  it("knows the common build's languages, the ones added, and their usual short names", () => {
    expect(hljs.listLanguages()).toHaveLength(COMMON_BUILD_LANGUAGES + EXTRA_LANGUAGES.length);
    for (const name of EXTRA_LANGUAGES) expect(hljs.listLanguages(), name).toContain(name);
    const names = ["yaml", "yml", "ts", "js", "sh", "py", "html", "toml", "docker", "ps1", "pwsh"];
    for (const name of names) expect(hljs.getLanguage(name), name).toBeDefined();
    expect(hljs.getLanguage("dockerfile")?.name).toBe("Dockerfile");
    expect(hljs.getLanguage("hcl")).toBeUndefined(); // not everything: a tag it lacks stays plain
  });

  it("colours what the added languages are for", () => {
    const docker = hljs.highlight("FROM node:24-alpine\nRUN npm ci", { language: "dockerfile" });
    expect(docker.value).toContain('<span class="hljs-keyword">FROM</span>');
    const shell = hljs.highlight('$v = "24" # x', { language: "powershell" }).value;
    expect(shell).toContain('<span class="hljs-string">&quot;24&quot;</span>');
    expect(shell).toContain('<span class="hljs-comment"># x</span>');
  });

  it("a course's block is the same library and the same stylesheet", () => {
    const block = highlighterBlock() as string;
    expect(block).toContain(
      `<style data-devcoach="highlighter">${highlighterStylesheet()}</style>`,
    );
    expect(block).toContain(highlighterLibrary() as string);
    for (const file of HIGHLIGHTER_FILES) expect(block).toContain(vendored(file));
    // the library first: a language file registers itself on `hljs`
    const at = HIGHLIGHTER_FILES.map((file) => block.indexOf(vendored(file)));
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe("the demo data (scripts/screenshots/fixture.zip) names languages the highlighter has", () => {
  const files = unzipSync(readFileSync(join(root, "scripts", "screenshots", "fixture.zip")));
  const lessons = JSON.parse(strFromU8(files["lessons.json"])) as { id: string; body: string }[];
  /** The language of each fenced block of a lesson, as marked reads it ("" = a bare fence). */
  const fences = (markdown: string): string[] => {
    const found: string[] = [];
    marked.walkTokens(marked.lexer(markdown), (token) => {
      if (token.type === "code") found.push(token.lang?.match(/\S*/)?.[0] ?? "");
    });
    return found;
  };

  it("every fence of every lesson is bare or names a language it has", () => {
    const used = new Set<string>();
    for (const lesson of lessons) {
      for (const language of fences(lesson.body ?? "")) {
        if (language === "") continue; // output, a table drawn in text: plain on purpose
        used.add(language);
        expect(hljs.getLanguage(language), `${lesson.id}: \`\`\`${language}`).toBeDefined();
      }
    }
    // the lessons the docs show with their code coloured
    expect([...used].sort()).toEqual(["bash", "dockerfile", "js", "python", "sql", "yaml"]);
  });

  it("every code block of every course names a language it has", () => {
    const documents = Object.keys(files).filter((name) => name.endsWith("/index.html"));
    expect(documents).toHaveLength(2);
    for (const name of documents) {
      const classes = [...strFromU8(files[name]).matchAll(/<pre[^>]*>\s*<code([^>]*)>/g)].map(
        (match) => match[1],
      );
      expect(classes.length, name).toBeGreaterThan(0);
      for (const attributes of classes) {
        if (/\bnohighlight\b/.test(attributes)) continue;
        const language = /\blanguage-([\w+#-]+)/.exec(attributes)?.[1];
        expect(language, `${name}: <code${attributes}> names no language`).toBeDefined();
        expect(hljs.getLanguage(language as string), `${name}: ${language}`).toBeDefined();
      }
    }
  });
});

describe("the lesson card's code (scripts/lesson-app/card.mjs)", () => {
  const F = "```";
  const body = [
    "A Dockerfile:",
    `${F}dockerfile\nFROM node:24-alpine\nRUN npm ci\n${F}`,
    "Output, with no language:",
    `${F}\nSeq Scan on orders  (cost=0.00..431.00)\n${F}`,
    "A language the library lacks:",
    `${F}hcl\nbucket = "my-logs"\n${F}`,
  ].join("\n\n");
  /** DOMPurify needs a DOM: here it only records what it is given. */
  const stand = () => {
    const seen: string[] = [];
    const DOMPurify = { sanitize: (html: string) => seen.push(html) && html };
    return { seen, libraries: { marked, hljs, DOMPurify } };
  };

  it("colours a block only when its fence names a language the library has", () => {
    const colour = colourWith(hljs);
    expect(colour("FROM node:24", "dockerfile")).toContain(
      '<span class="hljs-keyword">FROM</span>',
    );
    expect(colour("a: 1", "YAML")).toContain("hljs-attr"); // a fence's case does not matter
    expect(colour("x = 1", "")).toBeUndefined(); // never a guess
    expect(colour("x = 1", undefined)).toBeUndefined();
    expect(colour("x = 1", "hcl")).toBeUndefined();
    expect(colourWith(undefined)("FROM node:24", "dockerfile")).toBeUndefined(); // no library
  });

  it("the whole lesson is coloured, and the sanitiser sees the highlighter's markup", () => {
    const { seen, libraries } = stand();
    const html = renderBody({ body }, libraries);
    expect(seen).toEqual([html]);
    const [docker, output, hcl] = html.match(/<pre>[\s\S]*?<\/pre>/g) as string[];
    expect(docker).toContain('<code class="language-dockerfile">');
    expect(spans(docker)).toBeGreaterThan(1);
    expect(spans(output)).toBe(0);
    expect(output).toContain("<pre><code>Seq Scan on orders");
    expect(spans(hcl)).toBe(0);
    expect(hcl).toContain("bucket = &quot;my-logs&quot;"); // plain, and still escaped
  });

  it("a lesson still being written is drawn plain: no colours on a block that is growing", () => {
    const { libraries } = stand();
    const draft = renderBody({ body, writing: true }, libraries);
    expect(spans(draft)).toBe(0);
    expect(draft).toContain('<code class="language-dockerfile">FROM node:24-alpine');
  });

  it("without the library the card still shows its code", () => {
    const { libraries } = stand();
    const html = renderBody({ body }, { ...libraries, hljs: undefined });
    expect(spans(html)).toBe(0);
    expect(html).toContain("FROM node:24-alpine");
  });
});
