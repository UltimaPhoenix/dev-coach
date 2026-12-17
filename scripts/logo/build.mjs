// Writes every file that shows the logo from shapes.mjs: `npm run logo` after a change there. They
// are tracked, and tests/logo.test.ts fails when one is stale. `--png` also draws the PNGs (the
// extension's icon and the ones in brand/), and needs Playwright (`npm i --no-save playwright`, or
// PLAYWRIGHT_MODULE=<path to its index.mjs>) with an installed Chrome.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COLOURS, desktop, icon, iconSmall, mark, mark16, svg } from "./shapes.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const file = (shapes, title = "devcoach") => `${svg(shapes, "", title)}\n`;
const white = (shapes) => shapes.map(([shape]) => [shape, "#ffffff"]);
const black = (shapes) => shapes.map(([shape]) => [shape, "#000000"]);

/** The logo drawn in a page whose theme colours it: the cap takes `cap`, the terminal the text's. */
export const inline = (cap) => svg(mark(cap, "currentColor"), 'class="logo" aria-hidden="true"');

/** brand/: the logo for everything outside the code, light and dark. */
const BRAND = {
  "logo/devcoach-light": mark(...COLOURS.light),
  "logo/devcoach-dark": mark(...COLOURS.dark),
  "logo/devcoach-black": black(mark("", "")),
  "logo/devcoach-white": white(mark("", "")),
  "logo-16px/devcoach-16-light": mark16(...COLOURS.light),
  "logo-16px/devcoach-16-dark": mark16(...COLOURS.dark),
  "icon/devcoach-icon": icon("dark"),
  "icon/devcoach-icon-small": iconSmall("dark"),
  "icon/devcoach-icon-white": icon("light"),
  "icon/devcoach-icon-white-small": iconSmall("light"),
  "icon/mac-dock-dark": desktop.macDark,
  "icon/mac-dock-light": desktop.macLight,
  "icon/mac-menu-bar": desktop.macBar,
  "icon/windows-taskbar-dark": desktop.windowsDark,
  "icon/windows-taskbar-light": desktop.windowsLight,
  "icon/windows-notification-area-dark": desktop.windowsBarDark,
  "icon/windows-notification-area-light": desktop.windowsBarLight,
};

export const LOGO_FILES = {
  "assets/static/favicon.svg": `${svg(iconSmall("dark"))}\n`,
  "website/static/img/favicon.svg": `${svg(iconSmall("dark"))}\n`,
  "website/static/img/logo.svg": file(mark(...COLOURS.light)),
  "website/static/img/logo-dark.svg": file(mark(...COLOURS.dark)),
  "mcpb/icon.svg": `${svg(icon("dark"), 'width="512" height="512"', "devcoach")}\n`,
  "src/web/logo.ts": `// Written by scripts/logo/build.mjs (npm run logo): change scripts/logo/shapes.mjs, not this.\nexport const LOGO =\n  '${inline("rgb(var(--dc-logo))")}';\n`,
  ...Object.fromEntries(
    Object.entries(BRAND).map(([name, shapes]) => [`brand/${name}.svg`, file(shapes)]),
  ),
};

/** The app's page (one self-contained file) with its logo and its icons drawn from here. */
export const APP_PAGE = "assets/app/index.html";
export function appPage(html) {
  const list = (value) =>
    JSON.stringify(value, null, 1).replace(/\n\s*/g, " ").replace(/\[ /g, "[").replace(/ \]/g, "]");
  const icons = Object.entries(desktop).map(
    ([name, shapes]) =>
      `  ${name}: [\n${shapes.map((shape) => `    ${list(shape)},\n`).join("")}  ],\n`,
  );
  return html
    .replace(/<svg[^>]*class="logo".*?<\/svg>/, () => inline("var(--accent)"))
    .replace(/const ICONS = \{\n.*?\n\};/s, () => `const ICONS = {\n${icons.join("")}};`);
}

/** PNG name → the drawing and its sizes in pixels. */
const PNGS = {
  "logo/devcoach-light": [1024, 512, 256, 128, 64, 32],
  "logo/devcoach-dark": [1024, 512, 256, 128, 64, 32],
  "logo/devcoach-black": [1024, 256],
  "logo/devcoach-white": [1024, 256],
  "logo-16px/devcoach-16-light": [16],
  "logo-16px/devcoach-16-dark": [16],
  "icon/devcoach-icon": [1024, 512, 256, 128],
  "icon/devcoach-icon-small": [48, 32, 16],
  "icon/devcoach-icon-white": [1024, 512, 256, 128],
  "icon/devcoach-icon-white-small": [48, 32, 16],
  "icon/mac-dock-dark": [1024],
  "icon/mac-dock-light": [1024],
  "icon/mac-menu-bar": [36, 18],
  "icon/windows-taskbar-dark": [256, 48, 24],
  "icon/windows-taskbar-light": [256, 48, 24],
  "icon/windows-notification-area-dark": [32, 16],
  "icon/windows-notification-area-light": [32, 16],
};

/** The logo beside the name, as a picture: the name is text, so its font is this machine's. */
const lockup = (theme) => {
  const [coach, dev] = COLOURS[theme];
  return `<div id="lockup" style="display:inline-flex;align-items:center;gap:44px;padding:24px;font:800 190px/1 -apple-system,'Segoe UI',system-ui,sans-serif;letter-spacing:-0.025em;color:${dev}">${svg(mark(coach, dev), 'width="240" height="240"')}<span>dev<span style="color:${coach}">coach</span></span></div>`;
};

async function drawPngs() {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
  const browser = await chromium.launch({ channel: "chrome" });
  const page = await browser.newPage();
  const shot = async (html, size, path) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${html}`,
    );
    await page.screenshot({ path: join(root, path), omitBackground: true });
  };
  await shot(svg(icon("dark")), 512, "mcpb/icon.png");
  for (const [name, sizes] of Object.entries(PNGS)) {
    mkdirSync(join(root, "brand", dirname(name), "png"), { recursive: true });
    for (const size of sizes) {
      await shot(svg(BRAND[name]), size, `brand/${name.replace("/", "/png/")}-${size}.png`);
    }
  }
  await page.setViewportSize({ width: 1600, height: 400 });
  for (const theme of ["light", "dark"]) {
    await page.setContent(`<style>body{margin:0}</style>${lockup(theme)}`);
    await page.locator("#lockup").screenshot({
      path: join(root, "brand", "logo", "png", `devcoach-with-name-${theme}.png`),
      omitBackground: true,
    });
  }
  await browser.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [path, text] of Object.entries(LOGO_FILES)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    console.log(`wrote ${path}`);
  }
  writeFileSync(join(root, APP_PAGE), appPage(readFileSync(join(root, APP_PAGE), "utf8")));
  console.log(`wrote ${APP_PAGE}`);
  if (process.argv.includes("--png")) {
    await drawPngs();
    console.log("wrote mcpb/icon.png and the PNGs in brand/");
  }
}
