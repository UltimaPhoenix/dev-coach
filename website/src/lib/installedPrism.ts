// For the tests: the Prism the site ships, set up as Docusaurus sets it up. CI's `check` job runs
// the tests with nothing installed, so there is no Prism there and the tests that need one are
// skipped; the docs workflow and a local `npm ci --prefix website` have it.
import { createRequire } from "node:module";
import { ADDITIONAL_LANGUAGES } from "./codeLanguages.ts";
import type { Highlighter, Tokens } from "./colourCode.ts";

/** What the tests use of prism-react-renderer. */
export interface InstalledPrism {
  Prism: Highlighter;
  /** Tokens as the lines the docs' code block draws: each piece of text with every type above it. */
  normalizeTokens(tokens: Tokens[]): { types: string[]; content: string; empty?: boolean }[][];
  /** The languages prism-react-renderer holds by itself, before the site adds its own. */
  bundled: string[];
}

/** The names Prism has a grammar under: it keeps a few helpers, functions, in the same object. */
export const grammars = (prism: Highlighter): string[] =>
  Object.keys(prism.languages)
    .filter((name) => typeof prism.languages[name] === "object")
    .sort();

/** Why a test that needs the installed Prism is skipped. */
export const NOT_INSTALLED = "the site's packages are not installed here";

/**
 * prism-react-renderer with the site's additional languages, or undefined where it is not
 * installed. The languages are loaded the way the theme's prism-include-languages loads them: a
 * prismjs component registers itself on the global Prism, so prism-react-renderer's instance is
 * lent to it for the time of the load.
 */
export function installedPrism(): InstalledPrism | undefined {
  const require = createRequire(import.meta.url);
  let renderer: Omit<InstalledPrism, "bundled">;
  try {
    renderer = require("prism-react-renderer") as typeof renderer;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") return undefined;
    throw error;
  }
  const bundled = grammars(renderer.Prism);
  const scope = globalThis as { Prism?: Highlighter };
  scope.Prism = renderer.Prism;
  try {
    for (const name of ADDITIONAL_LANGUAGES) require(`prismjs/components/prism-${name}.js`);
  } finally {
    delete scope.Prism;
  }
  return { Prism: renderer.Prism, normalizeTokens: renderer.normalizeTokens, bundled };
}
