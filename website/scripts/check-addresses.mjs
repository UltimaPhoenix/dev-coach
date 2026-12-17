// Every address of the released site must still answer in a new build: a page, and each heading
// its own table of contents or text links to. A moved page counts when the build redirects it.
// usage, after `npm run build`: node scripts/check-addresses.mjs [released site's url]
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const BUILD = join(dirname(fileURLToPath(import.meta.url)), "..", "build");
const SITE = (process.argv[2] ?? "https://ultimaphoenix.github.io/dev-coach/").replace(/\/*$/, "/");

/** Anchors for moving inside a page, which nothing links to from outside: a table's notes. */
const INSIDE = /^(note-|__docusaurus)/;

const matches = (text, pattern) => [...text.matchAll(pattern)].map((match) => match[1]);
const read = async (url) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  return response.text();
};

/** A page of the build: the ids it holds, and whether it only redirects. Null when it is gone. */
function built(route) {
  const name = route.replace(/\/$/, "");
  const file = (name ? [`${name}.html`, join(name, "index.html")] : ["index.html"])
    .map((candidate) => join(BUILD, candidate))
    .find(existsSync);
  if (!file) return null;
  const html = readFileSync(file, "utf8");
  return {
    redirects: /http-equiv="?refresh/i.test(html),
    ids: new Set(matches(html, /\sid="?([^"\s>]+)"?/g)),
  };
}

if (!existsSync(BUILD)) {
  console.error("No website/build: run `npm run build --prefix website` first.");
  process.exit(2);
}
let seen = 0;
const lost = [];
for (const address of matches(await read(`${SITE}sitemap.xml`), /<loc>([^<]+)<\/loc>/g)) {
  const route = address.slice(SITE.length);
  const page = built(route);
  seen += 1;
  if (!page) {
    lost.push(address);
    continue;
  }
  if (page.redirects) continue;
  const anchors = new Set(matches(await read(address), /href="?#([^"\s>]+)"?/g));
  for (const anchor of anchors) {
    if (INSIDE.test(anchor)) continue;
    seen += 1;
    if (!page.ids.has(decodeURIComponent(anchor))) lost.push(`${address}#${anchor}`);
  }
}
for (const address of lost) console.log(`LOST  ${address}`);
console.log(`${seen} released addresses, ${lost.length} lost`);
process.exit(lost.length ? 1 : 0);
