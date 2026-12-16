// How a lesson looks in each lesson format: one description, drawn by the CLI (ANSI) and by the
// dashboard (HTML). It mirrors what Claude Code shows; it does not write a card.
import type { LessonFormat } from "./models";

/** The lesson every preview shows: short enough to read at a glance, long enough to wrap. */
export const PREVIEW_LESSON = {
  topic: "redis",
  level: "senior",
  category: "Redis",
  title: "Cache stampede: when every server hits the DB at once",
  paragraphs: [
    "A hot key with a fixed 60 s TTL expires for everyone at once: every request misses in the same instant, and all of them query Postgres together.",
    "Add jitter to the TTL, or let one request rebuild the key while the others keep serving the old value.",
  ],
  tip: "choose by what a stale value costs: jitter when stale data is fine, a rebuild lock when it never is.",
} as const;

export type PreviewLine =
  | { kind: "header"; label: string; meta: string }
  | { kind: "band"; text: string }
  | { kind: "title"; text: string; meta: string }
  | { kind: "text"; text: string }
  | { kind: "tip"; label: string; text: string }
  | { kind: "blank" };

export interface CardPreview {
  format: LessonFormat;
  /** What surrounds the lines: a rail on the left, a closed frame, or nothing. */
  frame: "rail" | "box" | "none";
  /** True when devcoach paints the card in its teal; false for what a model's markdown gets. */
  isPainted: boolean;
  /** Claude Code draws a plain quote in italics. */
  isItalic: boolean;
  lines: PreviewLine[];
  /** One sentence under the preview: where this look shows. */
  note: string;
}

const LABEL = "🎓 devcoach";
const PAINT_NOTE =
  "Painted by devcoach in Claude Code with the devcoach plugin, and drawn by it in Claude Desktop. " +
  "Everywhere else: the plain quote.";

function quoteLines(): PreviewLine[] {
  const { topic, level, title, paragraphs, tip } = PREVIEW_LESSON;
  const body = paragraphs.flatMap((text): PreviewLine[] => [
    { kind: "text", text },
    { kind: "blank" },
  ]);
  return [
    { kind: "header", label: LABEL, meta: `· ${topic} · ${level}` },
    { kind: "blank" },
    { kind: "title", text: title, meta: "" },
    { kind: "blank" },
    ...body,
    { kind: "tip", label: "Senior tip:", text: tip },
  ];
}

function bandLines(): PreviewLine[] {
  const { topic, level, category, title, paragraphs, tip } = PREVIEW_LESSON;
  const rule = "─".repeat(8);
  const body = paragraphs.flatMap((text): PreviewLine[] => [
    { kind: "text", text },
    { kind: "blank" },
  ]);
  return [
    { kind: "band", text: `${rule} ${LABEL} ${rule}` },
    { kind: "title", text: title, meta: ` · ${category} · Senior` },
    { kind: "blank" },
    ...body,
    { kind: "tip", label: "Senior tip:", text: tip },
    { kind: "band", text: `${rule} ${topic} · ${level} ${rule}` },
  ];
}

/** The preview of one lesson format. */
export function cardPreview(format: LessonFormat): CardPreview {
  switch (format) {
    case "boxed":
      return {
        format,
        frame: "box",
        isPainted: true,
        isItalic: false,
        lines: quoteLines(),
        note: PAINT_NOTE,
      };
    case "quote":
      return {
        format,
        frame: "rail",
        isPainted: false,
        isItalic: true,
        lines: quoteLines(),
        note: "As Claude Code draws any quote: a grey rail and the text in italics. Never painted.",
      };
    case "bands":
      return {
        format,
        frame: "none",
        isPainted: false,
        isItalic: false,
        lines: bandLines(),
        note: "The card of earlier versions: two bold bands, the lesson between them like the reply.",
      };
    default:
      return {
        format,
        frame: "rail",
        isPainted: true,
        isItalic: false,
        lines: quoteLines(),
        note: PAINT_NOTE,
      };
  }
}

/** One line of each format for a list: what you get, in a few words. */
export const FORMAT_HINTS: Record<LessonFormat, string> = {
  "quote-color": "a quote in devcoach's teal",
  boxed: "a quote in a closed teal frame",
  quote: "the plain quote",
  bands: "two dash bands (earlier versions)",
};
