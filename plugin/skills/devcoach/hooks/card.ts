// The devcoach lesson card inside an assistant reply: where it is, and how it is painted.
// Plain functions with no engine types, so the unit tests import this file as it is.

/** A reply split around its lesson card. `body` is the card without the quote markers. */
export interface CardParts {
  before: string;
  /** What follows the label on the header line: `· topic · level`. */
  meta: string;
  body: string;
  after: string;
}

const HEADER = /^ {0,3}>\s*`?🎓 devcoach`?\s*(.*)$/;
const QUOTED = /^ {0,3}> ?/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** The line of the card's header, or -1. A card quoted inside a code fence is text, not a card. */
function headerLine(lines: string[]): number {
  let fence = "";
  for (const [index, line] of lines.entries()) {
    const marker = FENCE.exec(line)?.[1];
    if (marker && !fence) fence = marker[0] ?? "";
    else if (marker && marker.startsWith(fence)) fence = "";
    else if (!fence && HEADER.test(line)) return index;
  }
  return -1;
}

/** The card a reply carries (the first one), or null when it carries none. */
export function splitCard(text: string): CardParts | null {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const start = headerLine(lines);
  if (start < 0) return null;
  let end = start;
  while (QUOTED.test(lines[end + 1] ?? "")) end += 1;
  const body = lines
    .slice(start + 1, end + 1)
    .map((line) => line.replace(QUOTED, ""))
    .join("\n")
    .trim();
  if (!body) return null;
  return {
    before: lines.slice(0, start).join("\n").trim(),
    meta: (HEADER.exec(lines[start] ?? "")?.[1] ?? "").trim(),
    body,
    after: lines
      .slice(end + 1)
      .join("\n")
      .trim(),
  };
}

/** devcoach's teal on a dark and on a light terminal: the docs site's own two values. */
export const TEAL = { dark: "#5eead4", light: "#0f766e", either: "#0d9488" } as const;

/**
 * The accent for Claude Code's theme setting. The ANSI themes keep to the terminal's own
 * palette, so they get its cyan; a theme this code does not know gets the teal that reads
 * on both backgrounds.
 */
export function accentFor(theme: string): string {
  if (theme.endsWith("-ansi")) return "cyan";
  if (theme.startsWith("light")) return TEAL.light;
  if (theme.startsWith("dark")) return TEAL.dark;
  return TEAL.either;
}
