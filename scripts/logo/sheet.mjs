// A picture of every drawing of the logo where it is seen, to judge a change by eye: on light and
// on dark, at its real size and with its pixels enlarged, and the Mac's menu bar in one colour.
// It also prints where each drawing's weight falls, left to right: 50 is the middle, and the
// tassel puts a centred logo at about 53.
// usage: npm run logo:sheet -- [file.png]   (Playwright as for `build.mjs --png`)
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { COLOURS, desktop, icon, iconSmall, mark, mark16, svg } from "./shapes.mjs";

const file = resolve(process.argv[2] ?? join(tmpdir(), "devcoach-logo.png"));
const GROUND = { light: "#ffffff", dark: "#2b2d30" };
const MENU_BAR = { light: "#e7ebf0", dark: "#24262b" };
const INK = { light: "#000000", dark: "#ffffff" };
const TASKBAR = { light: "#f3f3f3", dark: "#202020" };
const inked = (shapes, colour) => shapes.map(([shape]) => [shape, colour]);

/** Each row: a name, the drawing for a theme, the ground it stands on, its real sizes in pixels. */
const ROWS = [
  ["Beside the name", (theme) => mark(...COLOURS[theme]), GROUND, [64, 32, 24, 20]],
  ["16 px", (theme) => mark16(...COLOURS[theme]), GROUND, [16]],
  ["Extension icon", () => icon("dark"), GROUND, [64, 48]],
  ["Extension icon, white", () => icon("light"), GROUND, [64, 48]],
  ["Browser tab", () => iconSmall("dark"), GROUND, [32, 16]],
  [
    "Mac, Dock",
    (theme) => (theme === "dark" ? desktop.macDark : desktop.macLight),
    GROUND,
    [128, 64],
  ],
  ["Mac, menu bar", (theme) => inked(desktop.macBar, INK[theme]), MENU_BAR, [36, 18]],
  [
    "Windows, taskbar",
    (theme) => (theme === "dark" ? desktop.windowsDark : desktop.windowsLight),
    TASKBAR,
    [48, 24],
  ],
  [
    "Windows, by the clock",
    (theme) => (theme === "dark" ? desktop.windowsBarDark : desktop.windowsBarLight),
    TASKBAR,
    [24, 16],
  ],
];

/** In the page: draws an SVG at `size` true pixels, shown `zoom` times larger. */
async function draw([source, size, zoom]) {
  const picture = new Image();
  picture.src = `data:image/svg+xml;base64,${btoa(source.replace("<svg ", '<svg width="1024" height="1024" '))}`;
  await picture.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(picture, 0, 0, size, size);
  canvas.style.cssText = `width:${size * zoom}px;image-rendering:${zoom > 1 ? "pixelated" : "auto"}`;
  return canvas;
}

/** In the page: where the weight of a drawing falls, left to right, from 0 to 100. */
async function weight(source) {
  const size = 400;
  const canvas = await window.draw([source, size, 1]);
  const { data } = canvas.getContext("2d").getImageData(0, 0, size, size);
  let moment = 0;
  let total = 0;
  for (let i = 3; i < data.length; i += 4) {
    moment += data[i] * (((i >> 2) % size) + 0.5);
    total += data[i];
  }
  return (100 * moment) / total / size;
}

const drawings = [];
const slot = (shapes, size, zoom = 1) => {
  drawings.push([svg(shapes), size, zoom]);
  return `<i data-n="${drawings.length - 1}"></i>`;
};
const cell = (draws, ground, sizes, theme) => {
  const shapes = draws(theme);
  const enlarged = sizes.filter((size) => size <= 36).map((size) => slot(shapes, size, 4));
  const real = sizes.map((size) => slot(shapes, size));
  return `<div class="cell" style="background:${ground[theme]}">${real.join("")}<b></b>${enlarged.join("")}</div>`;
};
const rows = ROWS.map(
  ([name, draws, ground, sizes]) =>
    `<h2>${name}</h2>${["light", "dark"].map((theme) => cell(draws, ground, sizes, theme)).join("")}`,
);

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome" });
const page = await browser.newPage({ viewport: { width: 1640, height: 900 } });
await page.setContent(`<style>
  body { margin: 0; font: 14px system-ui, sans-serif; background: #f6f7f9; color: #111827 }
  main { display: grid; grid-template-columns: 170px 1fr 1fr; gap: 10px; padding: 24px; align-items: center }
  h2 { font-size: 14px; margin: 0 }
  .cell { display: flex; gap: 14px; align-items: center; min-height: 64px; padding: 12px 16px; border-radius: 10px; border: 1px solid #d5d9e0 }
  .cell b { flex: 1 } i { display: inline-flex }
</style><main>${rows.join("")}</main>`);
await page.addScriptTag({ content: `window.draw = ${draw}; window.weight = ${weight};` });
await page.evaluate(async (all) => {
  for (const place of document.querySelectorAll("i[data-n]"))
    place.append(await window.draw(all[place.dataset.n]));
}, drawings);
await page.locator("main").screenshot({ path: file });
for (const [name, draws] of ROWS) {
  // The tile is centred by itself: what matters is what stands on it.
  const bare = draws("dark").filter(([, colour]) => typeof colour === "string");
  const fall = await page.evaluate((source) => window.weight(source), svg(bare));
  console.log(`${name.padEnd(24)} ${fall.toFixed(1)}`);
}
await browser.close();
console.log(`\n${file}`);
