// Colours the code of a shared lesson (src/pages/lesson.tsx) with the site's own Prism: the one
// the docs' code blocks use, with the languages the site loads (src/lib/codeLanguages.ts) and the
// site's two code themes (src/lib/codeThemes.ts), so a lesson's code reads as the docs' does.
//
// The lesson is someone else's text, so this runs on HTML that DOMPurify has already cleaned, and
// it never writes HTML: it reads a block's text, asks Prism for its tokens, and puts the same text
// back inside spans it creates one by one. The only thing it adds to the page is `<span>` elements
// with a `token <name>` class, the name being one of Prism's own. A block is touched only when
// its fence names a language Prism has and it holds text alone; any other block stays as the
// sanitiser left it.
// No code is imported: the page hands over the Prism it gets from prism-react-renderer.
import type { PrismTheme } from "prism-react-renderer";

/** A piece of what Prism makes of a text: the text itself, or a named token around more of it. */
export type Tokens = string | Token | Tokens[];
export interface Token {
  type: string;
  content: Tokens;
  alias?: string | string[];
}

/** What is used of Prism (`Prism` from prism-react-renderer). */
export interface Highlighter {
  languages: Record<string, unknown>;
  tokenize(text: string, grammar: never): Tokens[];
  hooks: { run(name: string, env: Record<string, unknown>): void };
}

/** What is used of a document: spans and text, nothing else is ever created. */
export interface Maker<N> {
  createElement(tag: "span"): N & { className: string; append(...nodes: (N | string)[]): void };
  createTextNode(text: string): N;
}

/** A token name becomes a class only if it is one word: letters, digits, `-` and `_`. */
const NAME = /^[\w-]+$/;

/** The language a code block names: marked writes the fence's first word as `language-<word>`. */
export function languageOf(className: string): string | undefined {
  return /(?:^|\s)language-(\S+)/.exec(className)?.[1].toLowerCase();
}

/** Prism's grammar for a language, or undefined: Prism keeps helper functions in the same object. */
function grammarOf(prism: Highlighter, language: string | undefined): object | undefined {
  if (!language || !Object.hasOwn(prism.languages, language)) return undefined;
  const grammar = prism.languages[language];
  return typeof grammar === "object" && grammar !== null ? grammar : undefined;
}

/** A text as Prism's tokens, the way prism-react-renderer asks for them (the hooks included). */
function tokenize(prism: Highlighter, code: string, grammar: object, language: string): Tokens[] {
  const env: { tokens: Tokens[] } & Record<string, unknown> = { code, grammar, language, tokens: [] };
  prism.hooks.run("before-tokenize", env);
  env.tokens = prism.tokenize(code, grammar as never);
  prism.hooks.run("after-tokenize", env);
  return env.tokens;
}

/**
 * Tokens as nodes. A token is one span for each of its names, the type outside and its aliases
 * inside it in their order: an inner name's colour wins over an outer one's by inheritance, which
 * is the order prism-react-renderer merges a token's styles in (codeThemeCss counts on it).
 */
export function tokenNodes<N>(maker: Maker<N>, tokens: Tokens): N[] {
  if (typeof tokens === "string") return tokens ? [maker.createTextNode(tokens)] : [];
  if (Array.isArray(tokens)) return tokens.flatMap((token) => tokenNodes(maker, token));
  const inside = tokenNodes(maker, tokens.content);
  const names = [tokens.type, ...[tokens.alias ?? []].flat()].filter((name) => NAME.test(name));
  return names.reduceRight((children, name) => {
    const span = maker.createElement("span");
    span.className = `token ${name}`;
    span.append(...children);
    return [span];
  }, inside);
}

/**
 * Colours every `<pre><code class="language-…">` under `root` whose language Prism has. `root` is
 * sanitised HTML as nodes. A block with elements inside (a lesson can hold HTML of its own) is
 * not text to read back, and a block Prism fails on is not worth a lesson that does not show:
 * both are left as they are.
 */
export function colourCodeBlocks(root: ParentNode, prism: Highlighter): void {
  for (const code of root.querySelectorAll("pre > code")) {
    const language = languageOf(code.getAttribute("class") ?? "");
    const grammar = grammarOf(prism, language);
    if (!language || !grammar || code.childElementCount > 0) continue;
    try {
      const maker: Maker<Node> = code.ownerDocument;
      code.replaceChildren(...tokenNodes(maker, tokenize(prism, code.textContent ?? "", grammar, language)));
    } catch {
      // Left as the sanitiser gave it.
    }
  }
}

const property = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const declarations = (style: object): string =>
  Object.entries(style)
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${property(name)}:${value}`)
    .join(";");

/**
 * The site's code themes as a stylesheet for that markup. Under `scope`, a `pre` takes a theme's
 * background and text colour and each `.token.<type>` its style, light or dark by the `data-theme`
 * Docusaurus sets on the page.
 *
 * It gives what prism-react-renderer computes for the docs' own blocks. A later entry of a theme
 * wins over an earlier one for the same type: the rules come in the theme's order and are all as
 * specific as each other. A token's alias wins over its type, and a token over the one around it:
 * each is a span inside the other's (tokenNodes), and the inner colour is the one inherited.
 */
export function codeThemeCss(scope: string, themes: Record<"light" | "dark", PrismTheme>): string {
  return Object.entries(themes)
    .flatMap(([mode, theme]) => {
      const under = `html[data-theme="${mode}"] ${scope}`;
      const tokens = theme.styles.map(({ types, style }) => `${under} :is(${types.map((type) => `.token.${type}`).join(",")}){${declarations(style)}}`);
      return [`${under} pre{${declarations(theme.plain)}}`, ...tokens];
    })
    .join("\n");
}
