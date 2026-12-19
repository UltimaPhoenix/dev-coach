// Builds assets/static/lesson-card-app.html: the ONE self-contained page a chat client loads to
// draw devcoach's lesson card (an MCP App). The view (scripts/lesson-app/view.mjs) is bundled,
// and the dashboard's own vendored marked, DOMPurify and highlight.js are inlined, so the page
// needs nothing from the network. The highlighter is the one src/core/highlighter.ts describes
// (the library with its licence text and the extra languages, and the stylesheet of --syn-*
// tokens): the same text a course document carries. The result is tracked: `npm run app:build`
// after a change, and tests/lesson-app.test.ts fails when the tracked file is stale.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { highlighterLibrary, highlighterStylesheet } from "../src/core/highlighter.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const LESSON_APP_PATH = join(root, "assets", "static", "lesson-card-app.html");

/** A script's text made safe to sit inside a <script> element. */
const inline = (code) => code.replace(/<\/script/gi, "<\\/script");

export async function buildLessonApp() {
  const bundle = await build({
    entryPoints: [join(root, "scripts", "lesson-app", "view.mjs")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    minify: true,
    legalComments: "none",
    write: false,
    logLevel: "silent",
  });
  const vendor = (name) => readFileSync(join(root, "assets", "static", "vendor", name), "utf8");
  const highlighter = highlighterLibrary();
  if (highlighter === null) throw new Error("the vendored highlight.js cannot be inlined");
  return readFileSync(join(root, "scripts", "lesson-app", "template.html"), "utf8")
    .replace("/*__SYNTAX__*/", () => highlighterStylesheet())
    .replace("/*__MARKED__*/", () => inline(vendor("marked.min.js")))
    .replace("/*__PURIFY__*/", () => inline(vendor("purify.min.js")))
    .replace("/*__HIGHLIGHTER__*/", () => inline(highlighter))
    .replace("/*__VIEW__*/", () => inline(bundle.outputFiles[0].text));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const html = await buildLessonApp();
  writeFileSync(LESSON_APP_PATH, html);
  console.log(`wrote ${LESSON_APP_PATH} (${(html.length / 1024).toFixed(0)} KB)`);
}
