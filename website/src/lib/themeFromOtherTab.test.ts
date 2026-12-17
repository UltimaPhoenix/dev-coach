import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { themeFromOtherTab } from "./themeFromOtherTab.ts";

const KEY = "theme-7f6";
const stored = (newValue: string | null, over = {}) => ({
  isTrusted: true,
  key: KEY,
  newValue,
  ...over,
});

test("the theme stored by another tab is read, and a removed one means the system's", () => {
  assert.equal(themeFromOtherTab(stored("dark"), KEY), "dark");
  assert.equal(themeFromOtherTab(stored("light"), KEY), "light");
  assert.equal(themeFromOtherTab(stored(null), KEY), null);
  assert.equal(themeFromOtherTab(stored("purple"), KEY), null);
});

test("another key and this tab's own scripted event are left to Docusaurus", () => {
  assert.equal(themeFromOtherTab(stored("dark", { key: "theme-6d1" }), KEY), undefined);
  assert.equal(themeFromOtherTab(stored("dark", { isTrusted: false }), KEY), undefined);
});

/** Docusaurus's own file, or undefined where the site's packages are not installed (CI's `check`). */
function colorModeSource(): string | undefined {
  try {
    const themeCommon = dirname(createRequire(import.meta.url).resolve("@docusaurus/theme-common"));
    return readFileSync(join(themeCommon, "contexts/colorMode.js"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "MODULE_NOT_FOUND") return undefined;
    throw error;
  }
}

// `persist` is not in Docusaurus's types. If an upgrade drops it, every tab stores again what it
// hears from the others, and they flip each other between light and dark without end. The docs
// workflow runs this with the packages installed, before it builds the site.
const source = colorModeSource();
test(
  "setColorMode still takes persist: false",
  { skip: source === undefined && "Docusaurus is not installed here" },
  () => {
    assert.match(source ?? "", /const \{ persist = true \} = options;/);
    assert.match(source ?? "", /if \(persist\) \{\s*persistColorModeChoice\(/);
  },
);
