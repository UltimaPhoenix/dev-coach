// The highlighter devcoach ships: which files it is made of, its colours, and how it gets into
// a course document.
//
// A course is ONE self-contained file that must read the same embedded in the dashboard, opened
// from disk and published as an artifact — no external URL can be loaded. So the highlighter is
// inlined INTO the file: the model writes a placeholder tag, devcoach fills it with the vendored
// highlight.js build (BSD-3-Clause) plus the licence text the BSD terms require to travel with
// every redistribution, a small stylesheet that maps highlight.js classes to palette tokens, and
// the call that highlights every `<pre><code>`.
//
// The lesson card Claude Desktop frames (scripts/build-lesson-app.mjs) inlines the same library
// text and the same stylesheet, and the dashboard's lesson pages load the same files: one list,
// `HIGHLIGHTER_FILES`, says what the highlighter is. Node built-ins and erasable types only: the
// build scripts and the docs site import this file as it is.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/** What the model writes, once, in a course that shows code. */
export const HIGHLIGHTER_PLACEHOLDER = '<script data-devcoach="highlighter"></script>';
const EMPTY_PLACEHOLDER = /<script data-devcoach="highlighter">\s*<\/script>/;
// Anything but whitespace before the closing tag: the empty placeholder is not a block.
const FILLED_BLOCK = /<script data-devcoach="highlighter">\s*(?!<\/script>)\S/;

/**
 * The languages added to highlight.js's common build: the official per-language files of the
 * SAME version (`languages/<name>.min.js` of `@highlightjs/cdn-assets`), unmodified, vendored
 * beside the library as `highlight.<name>.min.js`. Each registers itself on `hljs`.
 */
export const EXTRA_LANGUAGES = ["dockerfile", "powershell"] as const;

/** The vendored files the highlighter is made of, in load order: the library, then the languages. */
export const HIGHLIGHTER_FILES: readonly string[] = [
  "highlight.min.js",
  ...EXTRA_LANGUAGES.map((name) => `highlight.${name}.min.js`),
];

// prod: dist/<chunk>.js → ../assets · dev: src/core/highlighter.ts → ../../assets
function vendorDir(): string | null {
  for (const base of ["../assets", "../../assets"]) {
    const dir = join(here, base, "static", "vendor");
    if (HIGHLIGHTER_FILES.every((file) => existsSync(join(dir, file)))) return dir;
  }
  return null;
}

/**
 * Syntax colours as tokens, light and dark, under the three selectors of the course contract.
 * `:where()` keeps their specificity at zero: a course that defines its own `--syn-*` wins
 * whatever the order of the rules. tests/theme.test.ts holds their contrast on `--code-bg`.
 */
export const SYNTAX_TOKENS = {
  light: {
    keyword: "#0033b3",
    string: "#067d17",
    comment: "#5f6672",
    number: "#1750eb",
    title: "#00627a",
    type: "#871094",
    attr: "#374151",
    meta: "#7a6a00",
  },
  dark: {
    keyword: "#cf8e6d",
    string: "#6aab73",
    comment: "#8b8f96",
    number: "#2aacb8",
    title: "#56a8f5",
    type: "#c77dbb",
    attr: "#bcbec4",
    meta: "#b3ae60",
  },
} as const;

function tokenList(tokens: Record<string, string>): string {
  return Object.entries(tokens)
    .map(([name, value]) => `--syn-${name}:${value}`)
    .join(";");
}

/**
 * The stylesheet that colours highlight.js's classes: the tokens, light and dark, and one rule
 * per token. The same text in a course document and in the lesson card.
 */
export function highlighterStylesheet(): string {
  const light = tokenList(SYNTAX_TOKENS.light);
  const dark = tokenList(SYNTAX_TOKENS.dark);
  return [
    `:where(:root){${light}}`,
    `@media (prefers-color-scheme: dark){:where(:root:not([data-theme="light"])){${dark}}}`,
    `:where(:root[data-theme="dark"]){${dark}}`,
    "pre code.hljs{display:block;background:transparent;color:inherit;padding:0}",
    ".hljs-comment,.hljs-quote{color:var(--syn-comment);font-style:italic}",
    ".hljs-keyword,.hljs-selector-tag,.hljs-literal,.hljs-doctag{color:var(--syn-keyword)}",
    ".hljs-string,.hljs-regexp,.hljs-addition,.hljs-selector-attr,.hljs-selector-pseudo{color:var(--syn-string)}",
    ".hljs-number,.hljs-symbol,.hljs-bullet,.hljs-link{color:var(--syn-number)}",
    ".hljs-title,.hljs-section,.hljs-name,.hljs-selector-id,.hljs-selector-class{color:var(--syn-title)}",
    ".hljs-type,.hljs-built_in,.hljs-title.class_,.hljs-tag{color:var(--syn-type)}",
    ".hljs-attr,.hljs-attribute,.hljs-variable,.hljs-template-variable,.hljs-property,.hljs-params{color:var(--syn-attr)}",
    ".hljs-meta,.hljs-deletion,.hljs-subst{color:var(--syn-meta)}",
    ".hljs-emphasis{font-style:italic}.hljs-strong{font-weight:bold}",
  ].join("");
}

const RUN =
  ";(function(){function run(){hljs.configure({ignoreUnescapedHTML:true});" +
  'document.querySelectorAll("pre code").forEach(function(el){' +
  'if(el.dataset.highlighted||el.classList.contains("nohighlight"))return;hljs.highlightElement(el);});}' +
  'if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",run);else run();})();';

let cachedLibrary: string | null | undefined;

/**
 * highlight.js as ONE script text, for a page that must carry it inside itself: the licence
 * text in a comment (the BSD terms ask that it travels with every copy), the library, then the
 * extra languages. Null when the bundle is missing or could not sit inside a `<script>`.
 */
export function highlighterLibrary(): string | null {
  if (cachedLibrary !== undefined) return cachedLibrary;
  cachedLibrary = null;
  try {
    const dir = vendorDir();
    if (dir === null) return cachedLibrary;
    const library = HIGHLIGHTER_FILES.map((file) => readFileSync(join(dir, file), "utf8")).join(
      "\n",
    );
    const licence = readFileSync(join(dir, "highlight.LICENSE.txt"), "utf8").trim();
    // A closing script tag inside the inlined text would end the element early.
    if (/<\/script/i.test(library) || licence.includes("*/")) return cachedLibrary;
    cachedLibrary = `/*\nSyntax highlighting by highlight.js, inlined by devcoach.\n\n${licence}\n*/\n${library}`;
  } catch {
    cachedLibrary = null;
  }
  return cachedLibrary;
}

let cachedBlock: string | null | undefined;

/** The `<style>` + `<script>` pair that replaces the placeholder; null when the bundle is missing. */
export function highlighterBlock(): string | null {
  if (cachedBlock !== undefined) return cachedBlock;
  const library = highlighterLibrary();
  cachedBlock =
    library === null
      ? null
      : `<style data-devcoach="highlighter">${highlighterStylesheet()}</style>\n` +
        `<script data-devcoach="highlighter">${library}\n${RUN}</script>`;
  return cachedBlock;
}

/** True when the document already carries a filled highlighter block. */
export function hasHighlighter(html: string): boolean {
  return FILLED_BLOCK.test(html);
}

/** True when the document shows code a highlighter would colour. */
export function hasCode(html: string): boolean {
  return /<pre[\s>][\s\S]*?<code[\s>]/.test(html);
}

/**
 * The document with its placeholder filled — or null when there is nothing to do: no
 * placeholder, already filled, no code to colour (a course without code never carries the
 * library), or the bundle is unavailable.
 */
export function fillHighlighter(html: string): string | null {
  if (hasHighlighter(html) || !EMPTY_PLACEHOLDER.test(html) || !hasCode(html)) return null;
  const block = highlighterBlock();
  if (block === null) return null;
  // A function replacement: the library text contains `$&`-like sequences.
  return html.replace(EMPTY_PLACEHOLDER, () => block);
}

/**
 * The inverse of `fillHighlighter`, for archives: a backup keeps ONE placeholder per course
 * instead of one copy of the library per course, and restore fills it again. Only the exact
 * block this build writes is taken out — anything else (another version, an edited block)
 * travels as it is, so stripping then filling always gives the same bytes back.
 */
export function stripHighlighter(html: string): string {
  const block = highlighterBlock();
  if (block === null || !html.includes(block)) return html;
  return html.replace(block, () => HIGHLIGHTER_PLACEHOLDER);
}
