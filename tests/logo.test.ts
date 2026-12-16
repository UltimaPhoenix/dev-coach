import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APP_PAGE, appPage, LOGO_FILES } from "../scripts/logo/build.mjs";
import { COLOURS, desktop, icon, iconSmall, mark, mark16, svg } from "../scripts/logo/shapes.mjs";

const read = (file: string) => readFileSync(join(import.meta.dirname, "..", file), "utf8");

describe("the logo", () => {
  it("every tracked file is the one drawn from shapes.mjs (else: npm run logo)", () => {
    for (const [file, text] of Object.entries(LOGO_FILES)) expect(read(file), file).toBe(text);
    expect(appPage(read(APP_PAGE)), APP_PAGE).toBe(read(APP_PAGE));
  });

  it("the app's page carries the logo in its theme's colours, and the icons", () => {
    const page = read(APP_PAGE);
    expect(page).toContain('<path d="M46.16 11.5');
    expect(page.match(/<svg[^>]*class="logo".*?<\/svg>/)?.[0]).toContain('fill="var(--accent)"');
    const source = /const ICONS = (\{.*?\n\});/s.exec(page)?.[1];
    expect(new Function(`return ${source}`)()).toEqual(desktop);
  });

  it("beside the name it has the name's two colours, so the theme reaches it", () => {
    const views = read("src/web/logo.ts");
    expect(views).toContain('fill="rgb(var(--dc-logo))"');
    expect(views).toContain('fill="currentColor"');
    const css = read("assets/static/style.css");
    const rgb = (hex: string) =>
      [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).join(" ");
    expect(css).toContain(`--dc-logo: ${rgb(COLOURS.light[0])};`);
    expect(css).toContain(`--dc-logo: ${rgb(COLOURS.dark[0])};`);
  });

  it("the extension's icon is a 512 px PNG with see-through corners", () => {
    const png = readFileSync(join(import.meta.dirname, "..", "mcpb", "icon.png"));
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([512, 512]);
    expect(png[25]).toBe(6); // colour type: RGB with alpha
  });

  it("stays a picture: no script, no link, no number that is not one", () => {
    const all = [icon("dark"), iconSmall("light"), mark("#000", "#fff"), mark16("#000", "#fff")];
    for (const shapes of [...all, ...Object.values(desktop)]) {
      expect(svg(shapes)).not.toMatch(/<script|href|NaN|undefined/);
    }
  });

  it("every drawing is centred: the same margin left and right", () => {
    const edges = (shapes: ReturnType<typeof mark>) => {
      const xs = shapes.flatMap(([shape]) =>
        typeof shape === "string"
          ? [...shape.matchAll(/[MLQ]([\d.]+) /g)].map((m) => Number(m[1]))
          : [shape[0], shape[0] + shape[2]],
      );
      return Math.min(...xs) + Math.max(...xs);
    };
    const small = iconSmall("dark").slice(1);
    const all = { small, mark: mark("", ""), mark16: mark16("", ""), ...desktop };
    for (const [name, shapes] of Object.entries(all)) {
      expect(Math.abs(edges(shapes) - 100), name).toBeLessThan(3);
    }
  });

  it("the menu bar's drawing is one black shape, which the Mac recolours", () => {
    expect(new Set(desktop.macBar.map(([, colour]) => colour))).toEqual(new Set(["#000000"]));
  });
});
