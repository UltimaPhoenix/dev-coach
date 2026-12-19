// The languages the site's code is coloured in. Prism colours a block only when it knows the
// language the fence names: any other name gives plain text, and nothing on the page says so (the
// docs' one TOML block was plain for that reason). codeLanguages.test.ts reads every fence of
// docs/ against this file, and this file against the installed Prism.
// Build-time (docusaurus.config.ts) and `npm test`: pure, no dependency.

const names = (list: string): string[] => list.split(/\s+/).filter(Boolean);

/**
 * What prism-react-renderer's own Prism holds, by every name a fence can use. Kept by hand: the
 * test compares it with the package wherever the site's packages are installed.
 */
export const BUNDLED_LANGUAGES = names(`
  actionscript c clike coffee coffeescript cpp css flow go graphql javadoclike javascript js jsdoc
  json jsx kotlin kt kts markdown md n4js n4jsd objc objectivec py python reason regex rust sql
  swift ts tsx typescript webmanifest yaml yml
  atom html markup mathml rss ssml svg xml
`);

/** Names Prism knows and gives no colour: the fence says its block is not code. */
export const PLAIN_LANGUAGES = names("plain plaintext text txt");

/**
 * Loaded on top of the bundled set (`themeConfig.prism.additionalLanguages`). Each one is a file
 * of prismjs inside the script every page loads, so a language the bundled set has is never
 * repeated here. `docker` is not for the docs: a lesson opened from a share link is coloured
 * with this same Prism (src/pages/lesson.tsx), and a Dockerfile is a usual thing to teach.
 */
export const ADDITIONAL_LANGUAGES = ["bash", "docker", "powershell", "toml"];

/** The other names an additional language answers to. */
export const ADDITIONAL_ALIASES: Record<string, string[]> = {
  bash: ["sh", "shell"],
  docker: ["dockerfile"],
};

/** Drawn by another renderer, never by Prism. */
export const DRAWN_LANGUAGES = ["mermaid"];

/** Every name a fence can carry and get what it asks for: colours, plain text or a diagram. */
export const KNOWN_LANGUAGES: ReadonlySet<string> = new Set([
  ...BUNDLED_LANGUAGES,
  ...PLAIN_LANGUAGES,
  ...ADDITIONAL_LANGUAGES,
  ...Object.values(ADDITIONAL_ALIASES).flat(),
  ...DRAWN_LANGUAGES,
]);

/** A fenced block of a Markdown/MDX source. */
export interface Fence {
  /** The line of the opening fence, from 1. */
  line: number;
  /** The language the fence names, in lower case as Prism looks it up; "" when it names none. */
  language: string;
  /** The block's lines. */
  lines: string[];
}

/** The fenced blocks of a page, wherever they sit: in a list, a tab, a quote. */
export function fences(source: string): Fence[] {
  const found: Fence[] = [];
  let open: (Fence & { marker: string }) | null = null;
  source.split("\n").forEach((text, index) => {
    const fence = text.match(/^[ \t>]*(`{3,}|~{3,})[ \t]*([^\s`]*)(.*)$/);
    const [marker, word, rest] = fence ? [fence[1], fence[2], fence[3].trim()] : ["", "", ""];
    if (!open) {
      if (marker) open = { marker, line: index + 1, language: word.toLowerCase(), lines: [] };
    } else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && !word && !rest) {
      found.push({ line: open.line, language: open.language, lines: open.lines });
      open = null;
    } else {
      open.lines.push(text);
    }
  });
  return found;
}
