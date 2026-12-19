// Every code block of the docs gets what its fence asks for. Prism colours a block only when it
// knows the language the fence names, and says nothing when it does not: the block is plain. So a
// fence whose language the site has not loaded fails here, with the page, the line and what to do.
// The lists in codeLanguages.ts are kept by hand, because CI's `check` job runs these tests with
// nothing installed; where the site's packages are installed (installedPrism.ts) the last tests
// compare them with the Prism the site ships.
// Run with `npm test` (node --test; Node 24+ strips the types natively).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  ADDITIONAL_ALIASES,
  ADDITIONAL_LANGUAGES,
  BUNDLED_LANGUAGES,
  DRAWN_LANGUAGES,
  KNOWN_LANGUAGES,
  PLAIN_LANGUAGES,
  fences,
} from "./codeLanguages.ts";
import { type InstalledPrism, NOT_INSTALLED, grammars, installedPrism } from "./installedPrism.ts";

const site = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docs = join(site, "..", "docs");

/** A code block of the site: where it is and the language it names. */
interface Block {
  where: string;
  language: string;
}

const files = (dir: string, pattern: RegExp): string[] =>
  readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((file) => file.replace(/\\/g, "/"))
    .filter((file) => pattern.test(file))
    .sort();

/** The fenced blocks of every docs page. */
const fenced: Block[] = files(docs, /\.mdx?$/).flatMap((file) =>
  fences(readFileSync(join(docs, file), "utf8")).map(({ line, language }) => ({ where: `docs/${file}:${line}`, language })),
);

/** The blocks the site's own components draw: `<CodeBlock language="bash">`. */
const drawn: Block[] = files(join(site, "src"), /\.tsx$/).flatMap((file) =>
  [...readFileSync(join(site, "src", file), "utf8").matchAll(/<CodeBlock\b[^>]*?\blanguage="([^"]*)"/g)].map((block) => ({
    where: `website/src/${file}`,
    language: block[1].toLowerCase(),
  })),
);

/** The blocks that name a language the site does not have: "docs/install/codex.md:56 names toml". */
function unknown(blocks: Block[]): string[] {
  return blocks.filter(({ language }) => language && !KNOWN_LANGUAGES.has(language)).map(({ where, language }) => `${where} names ${language}`);
}

/** What the failure says: which blocks, and the three ways out. */
function advice(blocks: string[]): string {
  return [
    "",
    ...blocks,
    "Prism does not know that language, so the block would be plain text.",
    "If the name is wrong, name the language the text is written in (a Compose file is yaml, a shell session is bash).",
    "If the language is new to the site, add it to ADDITIONAL_LANGUAGES in website/src/lib/codeLanguages.ts: it must be a file of prismjs, components/prism-<name>.js.",
    "If the block is not code (output, a transcript), name it text or leave the fence bare.",
    "",
  ].join("\n");
}

test("every fence of the docs names a language the site colours", () => {
  assert.ok(fenced.length > 50, "the docs' fenced blocks are found");
  const lost = unknown(fenced);
  assert.ok(lost.length === 0, advice(lost));
});

test("so does every block a component draws", () => {
  assert.ok(drawn.length > 0, "the components' code blocks are found");
  const lost = unknown(drawn);
  assert.ok(lost.length === 0, advice(lost));
});

test("a block in a language the site lacks is named with its page, its line and what to do", () => {
  const page = "Install:\n\n1. Add the server:\n\n   ```hcl title=\"main.tf\"\n   a = 1\n   ```\n\n```yaml\nb: 2\n```\n\n```\nplain output\n```\n";
  const lost = unknown(fences(page).map(({ line, language }) => ({ where: `docs/install/x.md:${line}`, language })));
  assert.deepEqual(lost, ["docs/install/x.md:5 names hcl"]);
  const message = advice(lost);
  assert.match(message, /^docs\/install\/x\.md:5 names hcl$/m);
  assert.match(message, /add it to ADDITIONAL_LANGUAGES in website\/src\/lib\/codeLanguages\.ts/);
});

test("a fence is read as Markdown reads it: indented, quoted, longer than three, with a title", () => {
  const page = [
    "~~~YAML title=\"a.yaml\" {2}",
    "a: 1",
    "~~~",
    "> ```sh",
    "> ls",
    "> ```",
    "````markdown",
    "```js",
    "not a block of its own",
    "```",
    "````",
    "  ```",
    "  output",
    "  ```",
  ].join("\n");
  assert.deepEqual(
    fences(page).map(({ line, language, lines }) => [line, language, lines.length]),
    [
      [1, "yaml", 1],
      [4, "sh", 1],
      [7, "markdown", 3],
      [12, "", 1],
    ],
  );
});

test("no additional language repeats one Prism already has, and no name is listed twice", () => {
  const own = [...BUNDLED_LANGUAGES, ...PLAIN_LANGUAGES];
  for (const name of ADDITIONAL_LANGUAGES) {
    assert.ok(!own.includes(name), `${name} is in prism-react-renderer's own set: loading it again only makes every page heavier`);
  }
  const all = [...own, ...ADDITIONAL_LANGUAGES, ...Object.values(ADDITIONAL_ALIASES).flat(), ...DRAWN_LANGUAGES];
  assert.deepEqual(all.filter((name, at) => all.indexOf(name) !== at), []);
  for (const name of Object.keys(ADDITIONAL_ALIASES)) assert.ok(ADDITIONAL_LANGUAGES.includes(name), `${name} has aliases and is not loaded`);
});

test("the site's config loads exactly these languages", () => {
  const config = readFileSync(join(site, "docusaurus.config.ts"), "utf8");
  assert.match(config, /additionalLanguages: ADDITIONAL_LANGUAGES\b/);
});

const installed = installedPrism();
const skip = installed === undefined && NOT_INSTALLED;

test("the lists are the installed Prism's: its own languages, and what the additional ones add", { skip }, () => {
  const { Prism, bundled } = installed as InstalledPrism;
  assert.deepEqual(bundled, [...BUNDLED_LANGUAGES, ...PLAIN_LANGUAGES].sort(), "prism-react-renderer's own languages changed: update BUNDLED_LANGUAGES");
  const added = grammars(Prism).filter((name) => !bundled.includes(name));
  assert.deepEqual(added, [...ADDITIONAL_LANGUAGES, ...Object.values(ADDITIONAL_ALIASES).flat()].sort(), "ADDITIONAL_LANGUAGES and their aliases");
});

test("the installed Prism has every language the docs name, and finds something to colour in each", { skip }, () => {
  const { languages, tokenize } = (installed as InstalledPrism).Prism;
  const notCode = [...PLAIN_LANGUAGES, ...DRAWN_LANGUAGES, ""];
  // A one-line shell command can hold nothing Prism marks, so the count is by language.
  const coloured = new Map<string, number>();
  for (const file of files(docs, /\.mdx?$/)) {
    for (const { line, language, lines } of fences(readFileSync(join(docs, file), "utf8"))) {
      if (notCode.includes(language)) continue;
      const grammar = languages[language];
      assert.equal(typeof grammar, "object", `docs/${file}:${line}: Prism has no ${language}`);
      const marked = tokenize(lines.join("\n"), grammar as never).some((token) => typeof token !== "string");
      coloured.set(language, (coloured.get(language) ?? 0) + (marked ? 1 : 0));
    }
  }
  for (const [language, blocks] of coloured) assert.ok(blocks > 0, `no ${language} block of the docs gets a colour`);
});
