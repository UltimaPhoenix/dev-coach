// The lesson format in the terminal: a preview of the card in each format, and a picker that
// shows the preview of the highlighted one (`devcoach set lesson_format` with no value).
import {
  type CardPreview,
  cardPreview,
  FORMAT_HINTS,
  type PreviewLine,
} from "../core/card-preview";
import { LESSON_FORMATS, type LessonFormat } from "../core/models";
import { c, colorEnabled, displayWidth } from "./term";

// devcoach's teal, the one that reads on a dark and on a light terminal.
const TEAL = "\u001b[38;2;13;148;136m";
const ITALIC = "\u001b[3m";
const RESET = "\u001b[0m";

interface Paint {
  teal: (s: string) => string;
  italic: (s: string) => string;
}

function paintFor(isColor: boolean): Paint {
  return isColor
    ? { teal: (s) => `${TEAL}${s}${RESET}`, italic: (s) => `${ITALIC}${s}${RESET}` }
    : { teal: (s) => s, italic: (s) => s };
}

/** Greedy word wrap to `width` columns; a word longer than the width keeps its own line. */
export function wrapText(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && displayWidth(`${line} ${word}`) > width) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

/** One preview line as terminal rows, without the frame: `[plain text, styled text]` pairs. */
function rowsOf(
  line: PreviewLine,
  preview: CardPreview,
  width: number,
  paint: Paint,
): [string, string][] {
  const accent = preview.isPainted ? (s: string) => c.bold(paint.teal(s)) : c.bold;
  const body = preview.isItalic ? paint.italic : (s: string) => s;
  switch (line.kind) {
    case "blank":
      return [["", ""]];
    case "header":
      return [[`${line.label} ${line.meta}`, `${accent(line.label)} ${c.dim(body(line.meta))}`]];
    case "band":
      return [[line.text, c.bold(line.text)]];
    case "title":
      return wrapText(`${line.text}${line.meta}`, width).map((row) => [row, c.bold(body(row))]);
    case "tip":
      return wrapText(`💡 ${line.label} ${line.text}`, width).map((row) => [row, body(row)]);
    default:
      return wrapText(line.text, width).map((row) => [row, body(row)]);
  }
}

/** The card of `format` as terminal lines, at most `width` columns wide, followed by its note. */
export function renderCardPreview(
  format: LessonFormat,
  width = 72,
  isColor = colorEnabled(),
): string[] {
  const preview = cardPreview(format);
  const paint = paintFor(isColor);
  const edge = preview.isPainted ? paint.teal : c.dim;
  const inner = Math.max(24, width - (preview.frame === "box" ? 4 : 2));
  const rows = preview.lines.flatMap((line) => rowsOf(line, preview, inner, paint));
  let out: string[];
  if (preview.frame === "box") {
    const span = Math.max(...rows.map(([plain]) => displayWidth(plain)));
    out = [
      edge(`╭${"─".repeat(span + 2)}╮`),
      ...rows.map(
        ([plain, styled]) =>
          `${edge("│")} ${styled}${" ".repeat(span - displayWidth(plain))} ${edge("│")}`,
      ),
      edge(`╰${"─".repeat(span + 2)}╯`),
    ];
  } else if (preview.frame === "rail") {
    // The painted rail is the heavy line the plugin draws; a plain quote keeps Claude Code's glyph.
    const rail = edge(preview.isPainted ? "┃" : "▎");
    out = rows.map(([, styled]) => `${rail} ${styled}`.trimEnd());
  } else {
    out = rows.map(([, styled]) => styled);
  }
  return [...out, "", ...wrapText(preview.note, width).map((row) => c.dim(row))];
}

export interface PickerIO {
  input: {
    isTTY?: boolean;
    setRawMode?: (mode: boolean) => unknown;
    resume: () => unknown;
    pause: () => unknown;
    on: (event: "data", listener: (chunk: Buffer | string) => void) => unknown;
    off: (event: "data", listener: (chunk: Buffer | string) => void) => unknown;
  };
  output: { write: (text: string) => unknown; columns?: number };
}

type Key = "up" | "down" | "enter" | "cancel" | "other";

/** What a chunk of raw terminal input means to the picker. */
export function readKey(chunk: Buffer | string): Key {
  const key = chunk.toString();
  if (key === "\u001b[A" || key === "k") return "up";
  if (key === "\u001b[B" || key === "j") return "down";
  if (key === "\r" || key === "\n") return "enter";
  if (key === "\u001b" || key === "q" || key === "\u0003") return "cancel";
  return "other";
}

/** The picker's screen: the list with the highlighted format, then that format's preview. */
export function renderPicker(
  index: number,
  current: LessonFormat,
  width: number,
  isColor = colorEnabled(),
): string[] {
  const name = Math.max(...LESSON_FORMATS.map((f) => f.length));
  const list = LESSON_FORMATS.map((format, i) => {
    const mark = format === current ? c.dim(" (current)") : "";
    const row = `${format.padEnd(name)}  ${FORMAT_HINTS[format]}`;
    return i === index ? `${c.cyan("❯")} ${c.bold(row)}${mark}` : `  ${row}${mark}`;
  });
  const chosen = LESSON_FORMATS[index] ?? current;
  return [
    c.bold("Lesson card format"),
    c.dim("↑/↓ move · Enter choose · Esc cancel"),
    "",
    ...list,
    "",
    ...renderCardPreview(chosen, Math.min(width, 76), isColor),
  ];
}

/**
 * The interactive picker. Resolves with the chosen format, or null when the user cancels.
 * Needs a terminal: the caller checks `input.isTTY`.
 */
export function pickLessonFormat(
  current: LessonFormat,
  io: PickerIO,
): Promise<LessonFormat | null> {
  const { input, output } = io;
  const width = Math.max(40, (output.columns ?? 80) - 2);
  let index = Math.max(0, LESSON_FORMATS.indexOf(current));
  let drawn = 0;
  const draw = () => {
    const lines = renderPicker(index, current, width);
    const up = drawn ? `\u001b[${drawn}A` : "";
    output.write(`${up}\u001b[0J${lines.join("\n")}\n`);
    drawn = lines.length;
  };
  return new Promise((resolve) => {
    const finish = (choice: LessonFormat | null) => {
      input.off("data", onData);
      input.setRawMode?.(false);
      input.pause();
      output.write("\u001b[?25h");
      resolve(choice);
    };
    const onData = (chunk: Buffer | string) => {
      const key = readKey(chunk);
      if (key === "enter") return finish(LESSON_FORMATS[index] ?? current);
      if (key === "cancel") return finish(null);
      if (key === "up") index = (index + LESSON_FORMATS.length - 1) % LESSON_FORMATS.length;
      if (key === "down") index = (index + 1) % LESSON_FORMATS.length;
      if (key !== "other") draw();
    };
    input.setRawMode?.(true);
    input.resume();
    input.on("data", onData);
    output.write("\u001b[?25l");
    draw();
  });
}
