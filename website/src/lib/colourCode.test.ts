// The shared-lesson page colours someone else's code. These tests hold what that must never
// break: the text of a block comes back whole and only as text, nothing but `<span class="token …">`
// is ever created, and a block is touched only when its fence names a language Prism has and it
// holds text alone. They also hold the promise that a lesson's code reads as the docs' own blocks
// do: where the site's packages are installed, the markup and its stylesheet are compared,
// character by character, with what prism-react-renderer computes. No DOM here: a document that
// records what it is asked to make.
// Run with `npm test` (node --test; Node 24+ strips the types natively).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fences } from "./codeLanguages.ts";
import { darkCodeTheme, lightCodeTheme } from "./codeThemes.ts";
import { type Highlighter, type Maker, type Tokens, codeThemeCss, colourCodeBlocks, languageOf, tokenNodes } from "./colourCode.ts";
import { type InstalledPrism, NOT_INSTALLED, installedPrism } from "./installedPrism.ts";

/** What the recording document makes: a text, or a span with a class and children. */
type Made = { text: string } | { tag: string; className: string; children: Made[] };

const maker: Maker<Made> = {
  createElement: (tag) => {
    const children: Made[] = [];
    const append = (...nodes: (Made | string)[]) => void children.push(...nodes.map((node) => (typeof node === "string" ? { text: node } : node)));
    return { tag, className: "", children, append };
  },
  createTextNode: (text) => ({ text }),
};

const textOf = (nodes: Made[]): string => nodes.map((node) => ("text" in node ? node.text : textOf(node.children))).join("");
/** `<token key><token atrule>name</></>`: the nesting, with each span's class. */
const shape = (nodes: Made[]): string => nodes.map((node) => ("text" in node ? node.text : `<${node.className}>${shape(node.children)}</>`)).join("");

test("the language is the fence's first word as marked writes it, in lower case", () => {
  assert.equal(languageOf("language-yaml"), "yaml");
  assert.equal(languageOf("hljs language-YAML other"), "yaml");
  assert.equal(languageOf(""), undefined);
  assert.equal(languageOf("lang-yaml yaml"), undefined);
});

test("a token is a span for its type with a span for each alias inside, around the same text", () => {
  const tokens: Tokens = [
    { type: "key", alias: "atrule", content: "name" },
    { type: "punctuation", content: ":" },
    " ",
    { type: "string", content: ['"a ', { type: "interpolation", alias: ["x", "y"], content: "${b}" }, '"'] },
    "\n",
  ];
  const nodes = tokenNodes(maker, tokens);
  assert.equal(textOf(nodes), 'name: "a ${b}"\n');
  assert.equal(
    shape(nodes),
    '<token key><token atrule>name</></><token punctuation>:</> <token string>"a <token interpolation><token x><token y>${b}</></></>"</>\n',
  );
});

test("the text of a block is only ever text, and a name that is not one word is never a class", () => {
  const hostile = '<img src=x onerror=alert(1)>"><script>alert(2)</script>';
  const tokens: Tokens = [{ type: 'x" onclick="alert(3)', alias: ["ok", "a b", "<i>"], content: hostile }, hostile];
  const nodes = tokenNodes(maker, tokens);
  assert.equal(textOf(nodes), hostile + hostile);
  assert.equal(shape(nodes), `<token ok>${hostile}</>${hostile}`);
  const elements = (list: Made[]): Made[] => list.flatMap((node) => ("text" in node ? [] : [node, ...elements(node.children)]));
  for (const node of elements(nodes)) {
    assert.ok("tag" in node && node.tag === "span" && /^token [\w-]+$/.test(node.className), JSON.stringify(node));
  }
});

/** A `<code>` of the sanitised lesson, as much of it as the colouring reads and writes. */
function block(className: string | null, text: string, childElementCount = 0) {
  const code = {
    textContent: text,
    childElementCount,
    ownerDocument: maker,
    replaced: null as Made[] | null,
    getAttribute: (name: string) => (name === "class" ? className : null),
    replaceChildren: (...nodes: Made[]) => {
      code.replaced = nodes;
    },
  };
  return code;
}

/** A Prism with one language: every word is a token. It keeps helpers beside the grammars, as Prism does. */
const prism: Highlighter & { asked: string[] } = {
  asked: [],
  languages: { words: { word: /\w+/ }, extend: () => ({}), nothing: null },
  tokenize: (text: string) => text.split(/(\w+)/).filter(Boolean).map((part) => (/\w/.test(part) ? { type: "word", content: part } : part)),
  hooks: { run: (name) => void prism.asked.push(name) },
};

/** Colours these blocks, as the ones a sanitised lesson holds. */
function colour(blocks: ReturnType<typeof block>[], highlighter: Highlighter = prism): void {
  const root = { querySelectorAll: (selector: string) => (assert.equal(selector, "pre > code"), blocks) };
  colourCodeBlocks(root as unknown as ParentNode, highlighter);
}

test("a block that names a language Prism has is coloured from its text, hooks included", () => {
  const code = block("language-WORDS", "a <b>");
  prism.asked = [];
  colour([code]);
  assert.equal(shape(code.replaced ?? []), "<token word>a</> <<token word>b</>>");
  assert.deepEqual(prism.asked, ["before-tokenize", "after-tokenize"]);
});

test("any other block is left as the sanitiser gave it", () => {
  const left = [
    block(null, "no language"),
    block("language-hcl", "a language Prism lacks"),
    block("language-extend", "one of Prism's helpers, not a grammar"),
    block("language-nothing", "not a grammar either"),
    block("language-constructor", "a name every object has"),
    block("language-__proto__", "and another"),
    block("words", "a class that is not a language"),
    block("language-words", "text with elements of its own inside", 1),
  ];
  colour(left);
  for (const code of left) assert.equal(code.replaced, null, code.textContent);
});

test("a block Prism fails on stays as it was, and the next one is still coloured", () => {
  const failing: Highlighter = {
    ...prism,
    tokenize: (text: string) => {
      if (text === "boom") throw new RangeError("Maximum call stack size exceeded");
      return prism.tokenize(text, undefined as never);
    },
  };
  const [bad, good] = [block("language-words", "boom"), block("language-words", "fine")];
  colour([bad, good], failing);
  assert.equal(bad.replaced, null);
  assert.equal(shape(good.replaced ?? []), "<token word>fine</>");
});

test("the stylesheet: a theme's block and its token styles under the scope, in the theme's order, light then dark", () => {
  const css = codeThemeCss(".lesson", {
    light: {
      plain: { color: "#111", backgroundColor: "#fff" },
      styles: [
        { types: ["comment", "prolog"], style: { color: "#666", fontStyle: "italic" } },
        { types: ["comment"], style: { color: "#555" } },
      ],
    },
    dark: { plain: { color: "#eee", backgroundColor: "#000" }, styles: [{ types: ["namespace"], style: { opacity: 0.75 } }] },
  });
  assert.deepEqual(css.split("\n"), [
    'html[data-theme="light"] .lesson pre{color:#111;background-color:#fff}',
    'html[data-theme="light"] .lesson :is(.token.comment,.token.prolog){color:#666;font-style:italic}',
    'html[data-theme="light"] .lesson :is(.token.comment){color:#555}',
    'html[data-theme="dark"] .lesson pre{color:#eee;background-color:#000}',
    'html[data-theme="dark"] .lesson :is(.token.namespace){opacity:0.75}',
  ]);
});

const THEMES = { light: lightCodeTheme, dark: darkCodeTheme };

test("the site's themes fit that stylesheet: no entry for some languages only, no name that is not a class", () => {
  for (const theme of Object.values(THEMES)) {
    for (const entry of theme.styles) {
      assert.equal(entry.languages, undefined, `${entry.types.join(",")}: codeThemeCss has no rule for an entry limited to some languages`);
      for (const type of entry.types) assert.match(type, /^[\w-]+$/);
    }
  }
});

// ── With the site's packages: the same colours as the docs' own blocks ─────────────────────────

/** A block of code: its language and its text. */
type Code = [language: string, text: string];

type Style = Record<string, string | number | undefined>;
/** One character and how it is drawn: `a|#00739a|italic||1`. */
const drawn = (char: string, style: Style): string => [char, style.color, style.fontStyle, style.fontWeight, style.opacity ?? 1].join("|");

/**
 * What prism-react-renderer draws for the docs' own blocks (its useTokenize and themeToDict): the
 * styles of a theme merged by type, then a token's styles merged in the order of its types.
 */
function byRenderer({ Prism, normalizeTokens }: InstalledPrism, mode: "light" | "dark", [language, text]: Code): string[] {
  const theme = THEMES[mode];
  const styles: Record<string, Style> = {};
  for (const entry of theme.styles) for (const type of entry.types) styles[type] = { ...styles[type], ...entry.style };
  const env = { code: text, grammar: Prism.languages[language], language, tokens: [] as Tokens[] };
  Prism.hooks.run("before-tokenize", env);
  env.tokens = Prism.tokenize(text, env.grammar as never);
  Prism.hooks.run("after-tokenize", env);
  return normalizeTokens(env.tokens).flatMap((line) =>
    line
      .filter((token) => !token.empty)
      .flatMap((token) => {
        const style = Object.assign({ color: theme.plain.color }, ...token.types.map((type) => styles[type]));
        return [...token.content].map((char) => drawn(char, style));
      }),
  );
}

/** What a browser draws from the page's markup and stylesheet: the cascade, then inheritance. */
function byStylesheet({ Prism }: InstalledPrism, mode: "light" | "dark", [language, text]: Code): string[] {
  const rules = [...codeThemeCss(".s", THEMES).matchAll(/^html\[data-theme="(\w+)"\] \.s :is\(([^)]*)\)\{([^}]*)\}$/gm)]
    .filter((rule) => rule[1] === mode)
    .map((rule) => ({ classes: rule[2].split(","), style: Object.fromEntries(rule[3].split(";").map((pair) => pair.split(":"))) as Record<string, string> }));
  const camel: Record<string, string> = { color: "color", "font-style": "fontStyle", "font-weight": "fontWeight" };
  const walk = (nodes: Made[], inherited: Style): string[] =>
    nodes.flatMap((node) => {
      if ("text" in node) return [...node.text].filter((char) => char !== "\n").map((char) => drawn(char, inherited));
      const own = Object.assign({}, ...rules.filter((rule) => rule.classes.includes(`.${node.className.replace(" ", ".")}`)).map((rule) => rule.style)) as Record<string, string>;
      const style: Style = { ...inherited };
      for (const [name, value] of Object.entries(own)) {
        // Colour and font are inherited; an opacity dims everything inside, so two of them multiply.
        if (name === "opacity") style.opacity = Number(value) * Number(inherited.opacity ?? 1);
        else style[camel[name]] = value;
      }
      return walk(node.children, style);
    });
  const code = block(`language-${language}`, text);
  colour([code], Prism);
  assert.ok(code.replaced, `${language} is coloured`);
  return walk(code.replaced, { color: THEMES[mode].plain.color });
}

const installed = installedPrism();
const skip = installed === undefined && NOT_INSTALLED;

/** Short blocks where a token's alias and its type, or a token and the one around it, both have a colour. */
const SAMPLES: Code[] = [
  ["js", "const retry = async (run) => { await run(`n=${1}`); return /^\\d+$/g.test('x') ? null : true; };"],
  ["tsx", 'export function Card({ title }: Props): ReactNode {\n  return <Body kind="quiz" hidden={!open}>{title} &amp;</Body>;\n}'],
  ["bash", '#!/usr/bin/env bash\necho "saved $(basename "$f")" >&2 || export PATH="$HOME/bin:${PATH:-/bin}"'],
  ["yaml", "defaults: &defaults\n  on: true\n  count: 3 # comment\n  when: 2026-12-19\n  none: null\n"],
  ["toml", '[mcp_servers.devcoach]\ncommand = "devcoach"\nenabled = true\nsince = 2026-12-19T10:00:00Z\n'],
  ["rust", "use std::collections::HashMap;\nfn count(l: &[Lesson]) -> HashMap<&str, usize> { println!(\"{}\", 1); }"],
  ["css", '@media (min-width: 997px) { a[href="x"] { color: red !important; background: url("a.svg"); } }'],
  ["markdown", "---\ntitle: \"WAL mode\"\nversion: 1\n---\n\n# Title\n\nSome **bold** and *italic* text.\n"],
];

test("a lesson's code is drawn as prism-react-renderer draws the docs' own blocks, in both themes", { skip }, () => {
  const site = installed as InstalledPrism;
  const docs = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs");
  const blocks = readdirSync(docs, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.mdx?$/.test(file))
    .flatMap((file) => fences(readFileSync(join(docs, file), "utf8")).map((fence): Code => [fence.language, fence.lines.join("\n")]))
    .filter(([language]) => typeof site.Prism.languages[language] === "object");
  assert.ok(blocks.length > 50, "the docs' blocks are found");
  for (const code of [...SAMPLES, ...blocks]) {
    for (const mode of ["light", "dark"] as const) {
      assert.deepEqual(byStylesheet(site, mode, code), byRenderer(site, mode, code), `${mode}, ${code[0]}:\n${code[1].slice(0, 200)}`);
    }
  }
});
