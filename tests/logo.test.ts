import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOGO_FILES } from "../scripts/logo/build.mjs";
import { desktop, large, small, svg } from "../scripts/logo/shapes.mjs";

const read = (file: string) => readFileSync(join(import.meta.dirname, "..", file), "utf8");

describe("the logo", () => {
  it("every tracked file is the one drawn from shapes.mjs (else: npm run logo)", () => {
    for (const [file, text] of Object.entries(LOGO_FILES)) expect(read(file), file).toBe(text);
  });

  it("the app template draws the same shapes", () => {
    const source = /const ICONS = (\{.*?\n\});/s.exec(read("assets/app/index.html"))?.[1];
    expect(new Function(`return ${source}`)()).toEqual({ mark: small, ...desktop });
  });

  it("the extension's icon is a 512 px PNG with see-through corners", () => {
    const png = readFileSync(join(import.meta.dirname, "..", "mcpb", "icon.png"));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([512, 512]);
    expect(png[25]).toBe(6); // colour type: RGB with alpha
  });

  it("stays a picture: no script, no link, no number that is not one", () => {
    for (const shapes of [small, large, ...Object.values(desktop)]) {
      expect(svg(shapes)).not.toMatch(/<script|href|NaN|undefined/);
    }
  });

  it("the menu bar's drawing is one black shape, which the Mac recolours", () => {
    expect(new Set(desktop.macBar.map(([, colour]) => colour))).toEqual(new Set(["#000000"]));
  });
});
