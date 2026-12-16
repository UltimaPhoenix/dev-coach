// Writes the logo's files from shapes.mjs: `npm run logo` after a change there. The SVGs are
// tracked and tests/logo.test.ts fails when one is stale. `--png` also draws the extension's
// icon.png, and needs Playwright (`npm i --no-save playwright`) with an installed Chrome.
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { large, small, svg } from "./shapes.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const LOGO_FILES = {
  "assets/static/favicon.svg": `${svg(small)}\n`,
  "website/static/img/favicon.svg": `${svg(small)}\n`,
  "mcpb/icon.svg": `${svg(large, 'width="512" height="512"', "devcoach")}\n`,
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [file, text] of Object.entries(LOGO_FILES)) {
    writeFileSync(join(root, file), text);
    console.log(`wrote ${file}`);
  }
  if (process.argv.includes("--png")) {
    const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
    const browser = await chromium.launch({ channel: "chrome" });
    const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
    await page.setContent(
      `<style>body{margin:0}svg{display:block}</style>${LOGO_FILES["mcpb/icon.svg"]}`,
    );
    await page.screenshot({ path: join(root, "mcpb", "icon.png"), omitBackground: true });
    await browser.close();
    console.log("wrote mcpb/icon.png");
  }
}
