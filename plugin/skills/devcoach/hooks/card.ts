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

/** What devcoach draws around the card: a teal rail, a closed teal frame, or nothing. */
export type Paint = "rail" | "box" | "none";

/**
 * The paint of a lesson format (the `lesson_format` setting). `quote` and `bands` are the
 * user asking for no paint; a name this code does not know gets the default, the rail.
 */
export function paintFor(format: string | null): Paint {
  if (format === "boxed") return "box";
  if (format === "quote" || format === "bands") return "none";
  return "rail";
}

/** A tool result as a hook receives it: Claude Code hands an MCP tool's structured result as JSON text. */
function asData(result: unknown): unknown {
  if (typeof result !== "string") return result;
  try {
    return JSON.parse(result);
  } catch {
    return null;
  }
}

/**
 * The lesson format a devcoach tool result names, or null: `log_lesson` answers with the name,
 * `get_briefing` with `{ name, instructions }`. Takes the JSON text, an MCP result or its
 * structured content.
 */
export function formatIn(result: unknown): string | null {
  const outer = (asData(result) ?? {}) as { structuredContent?: unknown };
  const data = (outer.structuredContent ?? outer) as { lesson_format?: unknown };
  const value = data.lesson_format;
  if (typeof value === "string") return value;
  const name = (value as { name?: unknown } | null | undefined)?.name;
  return typeof name === "string" ? name : null;
}

/**
 * The lesson format in what a `devcoach api` command printed: the one JSON envelope on stdout,
 * `{"ok":true,"result":…}`, whose `result` is what the same operation answers as a tool. Null
 * for a failed call, for text that is no envelope, and for a result that names no format.
 */
export function formatInAnswer(stdout: unknown): string | null {
  if (typeof stdout !== "string") return null;
  const envelope = asData(stdout.trim()) as { ok?: unknown; result?: unknown } | null;
  return envelope?.ok === true ? formatIn(envelope.result ?? null) : null;
}
