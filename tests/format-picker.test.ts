import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import {
  type PickerIO,
  pickLessonFormat,
  readKey,
  renderCardPreview,
  renderPicker,
  wrapText,
} from "../src/cli/format-picker";
import { displayWidth, stripAnsi } from "../src/cli/term";
import { cardPreview, FORMAT_HINTS, PREVIEW_LESSON } from "../src/core/card-preview";
import { LESSON_FORMATS } from "../src/core/models";

describe("the preview of a lesson format (core/card-preview)", () => {
  it("describes every format: its frame, its paint and one note", () => {
    expect(cardPreview("quote-color")).toMatchObject({
      frame: "rail",
      isPainted: true,
      isItalic: false,
    });
    expect(cardPreview("boxed")).toMatchObject({ frame: "box", isPainted: true, isItalic: false });
    expect(cardPreview("quote")).toMatchObject({ frame: "rail", isPainted: false, isItalic: true });
    expect(cardPreview("bands")).toMatchObject({
      frame: "none",
      isPainted: false,
      isItalic: false,
    });
    for (const format of LESSON_FORMATS) {
      expect(cardPreview(format).note.length).toBeGreaterThan(20);
      expect(FORMAT_HINTS[format]).toEqual(expect.any(String));
    }
  });

  it("shows the same lesson everywhere: quotes open with the label, bands with a band", () => {
    for (const format of ["quote-color", "boxed", "quote"] as const) {
      const [first] = cardPreview(format).lines;
      expect(first).toEqual({ kind: "header", label: "🎓 devcoach", meta: "· redis · senior" });
    }
    const bands = cardPreview("bands").lines;
    expect(bands[0]).toEqual({ kind: "band", text: "──────── 🎓 devcoach ────────" });
    expect(bands.at(-1)).toEqual({ kind: "band", text: "──────── redis · senior ────────" });
    expect(bands[1]).toMatchObject({ kind: "title", meta: " · Redis · Senior" });
  });
});

describe("the preview in the terminal", () => {
  const plain = (format: Parameters<typeof renderCardPreview>[0], width = 72) =>
    renderCardPreview(format, width, false).map(stripAnsi);

  it("draws a rail for the quotes, a closed frame for boxed, nothing around the bands", () => {
    const rail = plain("quote-color");
    expect(rail[0]).toBe("┃ 🎓 devcoach · redis · senior"); // the heavy line the plugin paints
    expect(rail.filter((line) => line.startsWith("┃")).length).toBeGreaterThan(8);
    // a plain quote keeps the glyph Claude Code itself draws
    expect(plain("quote")[0]).toBe("▎ 🎓 devcoach · redis · senior");
    const box = plain("boxed");
    expect(box[0]).toMatch(/^╭─+╮$/);
    expect(box.find((line) => line.startsWith("╰"))).toMatch(/^╰─+╯$/);
    const frame = box.filter((line) => /^[╭│╰]/.test(line));
    expect(new Set(frame.map(displayWidth)).size).toBe(1); // every row closes at the same column
    const bands = plain("bands");
    expect(bands[0]).toBe("──────── 🎓 devcoach ────────");
    expect(bands.some((line) => /^[▎┃]/.test(line))).toBe(false);
  });

  it("keeps to the width it is given and ends with the note", () => {
    for (const format of LESSON_FORMATS) {
      const lines = plain(format, 48);
      expect(Math.max(...lines.map(displayWidth))).toBeLessThanOrEqual(50);
      expect(lines.at(-1)?.length).toBeGreaterThan(0);
    }
    expect(plain("quote").join(" ")).toContain("Never painted.");
    expect(plain("quote-color").join(" ")).toContain(PREVIEW_LESSON.title);
  });

  it("paints teal and italics only when colour is on", () => {
    const colour = renderCardPreview("quote-color", 72, true).join("\n");
    expect(colour).toContain("\u001b[38;2;13;148;136m");
    expect(renderCardPreview("quote", 72, true).join("\n")).toContain("\u001b[3m");
    expect(renderCardPreview("quote-color", 72, false).join("\n")).not.toContain("\u001b[38;2");
  });

  it("wraps on words", () => {
    expect(wrapText("one two three", 7)).toEqual(["one two", "three"]);
    expect(wrapText("supercalifragilistic word", 5)).toEqual(["supercalifragilistic", "word"]);
    expect(wrapText("", 10)).toEqual([""]);
  });
});

describe("the picker (devcoach set lesson_format)", () => {
  function fakeTerminal() {
    const input = new EventEmitter() as EventEmitter & PickerIO["input"] & { raw: boolean[] };
    input.raw = [];
    input.isTTY = true;
    input.setRawMode = (mode: boolean) => input.raw.push(mode);
    input.resume = () => {};
    input.pause = () => {};
    const written: string[] = [];
    const output = { write: (text: string) => written.push(text), columns: 80 };
    return { input, output, written, screen: () => stripAnsi(written.join("")) };
  }

  it("reads arrows, j/k, Enter and the ways out", () => {
    expect(readKey("\u001b[A")).toBe("up");
    expect(readKey("k")).toBe("up");
    expect(readKey(Buffer.from("\u001b[B"))).toBe("down");
    expect(readKey("j")).toBe("down");
    expect(readKey("\r")).toBe("enter");
    for (const out of ["\u001b", "q", "\u0003"]) expect(readKey(out)).toBe("cancel");
    expect(readKey("x")).toBe("other");
  });

  it("lists the four formats, marks the current one and previews the highlighted one", () => {
    const screen = renderPicker(1, "quote-color", 78, false).map(stripAnsi);
    expect(screen[0]).toBe("Lesson card format");
    expect(screen.filter((line) => line.startsWith("❯"))).toHaveLength(1);
    expect(screen.find((line) => line.startsWith("❯"))).toContain("boxed");
    expect(screen.find((line) => line.includes("(current)"))).toContain("quote-color");
    expect(screen.some((line) => line.startsWith("╭"))).toBe(true); // boxed is highlighted
  });

  it("moves with the arrows, redraws the preview and returns the choice on Enter", async () => {
    const { input, output, written, screen } = fakeTerminal();
    const picked = pickLessonFormat("quote-color", { input, output });
    expect(screen()).toContain("┃ 🎓 devcoach"); // the current format is previewed first
    input.emit("data", "\u001b[B"); // → boxed
    const redraw = written.at(-1) ?? "";
    expect(redraw.startsWith("\u001b[")).toBe(true); // redrawn in place: cursor up, then clear
    expect(redraw).toContain("A\u001b[0J");
    expect(stripAnsi(written.at(-1) ?? "")).toContain("╭");
    input.emit("data", "x"); // an unknown key changes nothing
    input.emit("data", "\u001b[A"); // ← back to quote-color
    input.emit("data", "k"); // wraps around to the last one: bands
    input.emit("data", "\r");
    expect(await picked).toBe("bands");
    expect(input.raw).toEqual([true, false]);
    expect(written.at(-1)).toBe("\u001b[?25h"); // the cursor is given back
  });

  it("returns null when the user leaves", async () => {
    const { input, output } = fakeTerminal();
    const picked = pickLessonFormat("boxed", { input, output });
    input.emit("data", "\u001b");
    expect(await picked).toBeNull();
  });
});
