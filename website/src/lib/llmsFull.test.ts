// Run with `npm test` (node --test; Node 24+ strips the types natively).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import sidebars from "../../sidebars.ts";
import { docRoute, llmsIntro, mdxToMarkdown, pageTitle, sidebarDocIds } from "./llmsFull.ts";
import { parseChangelog } from "./changelog.ts";

const SITE = "https://ultimaphoenix.github.io/dev-coach/";
const website = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const docsDir = join(website, "..", "docs");
const md = (source: string, file = "usage/coaching.md") => mdxToMarkdown(source, file, SITE);

/** Lines outside fenced code, with `inline code` removed. */
const prose = (text: string) => {
  let fence = false;
  return text
    .split("\n")
    .filter((line) => {
      if (/^\s*(```|~~~)/.test(line)) fence = !fence;
      return !fence && !/^\s*(```|~~~)/.test(line);
    })
    .map((line) => line.replace(/`[^`]*`/g, ""))
    .join("\n");
};

const docFiles = (() => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.mdx?$/.test(entry.name) && !/\.local\.mdx?$/.test(entry.name)) {
        files.push(relative(docsDir, full).replace(/\\/g, "/"));
      }
    }
  };
  walk(docsDir);
  return files.sort();
})();

test("a card becomes its title in bold and its text; the grid around it goes", () => {
  const out = md(`<Cards columns={2}>
  <Card title="Claude Code" label="Automatic lessons" to="/install/claude-code-plugin">
    Two hooks bring a lesson when one is due.
  </Card>
  <Card title="Claude Desktop" />
</Cards>`);
  assert.equal(out, "**Claude Code**\n\nTwo hooks bring a lesson when one is due.\n\n**Claude Desktop**");
});

test("a wrapper's label becomes a bold line, a chat keeps who says what and the option picked", () => {
  const out = md(`<Tabs>
<TabItem value="mac" label="macOS">
Run it.
</TabItem>
</Tabs>

<Chat label="After your first task">
  <Say who="coach">How should I set up your profile?</Say>
  <Choices options={["Automatic (recommended)", "Guided"]} picked="Automatic (recommended)" />
</Chat>`);
  assert.match(out, /^\*\*macOS\*\*\n\nRun it\./);
  assert.match(out, /\*\*After your first task\*\*/);
  assert.match(out, /\*\*devcoach:\*\* How should I set up your profile\?/);
  assert.match(out, /\*\*you:\*\* \*\*Automatic \(recommended\)\*\* \(picked\) · Guided/);
});

test("a release timeline keeps each stop's version, date and title, as one list", () => {
  const out = md(
    `<Timeline label="Releases" caption={<>From the <a href="https://example.com/CHANGELOG.md">changelog</a>.</>}>
<Stop version="2.1.0" date="2026-09-14" title="Lesson sharing" to="/usage/sharing">A lesson travels as text.</Stop>
<Stop version="2.8.0" when="next" status="next" title="Windows">An installer.</Stop>
<Stop when="exploring" status="exploring" title="Ideas" to="#exploring">Short links.</Stop>
</Timeline>

After it.`,
    "vision.md",
  );
  assert.equal(
    out,
    `**Releases**\n\n- **2.1.0 · 2026-09-14: [Lesson sharing](${SITE}usage/sharing)** A lesson travels as text.\n` +
      "- **2.8.0 · next: Windows** An installer.\n" +
      `- **exploring: [Ideas](${SITE}vision#exploring)** Short links.\n\nAfter it.`,
  );
});

test("a stop that names its changelog entry reads next until the release, then its version and date", () => {
  const stop = '<Timeline label="Releases">\n<Stop entry="Windows, in one line" title="Windows">An installer.</Stop>\n</Timeline>';
  const text = (changelog: string) => mdxToMarkdown(stop, "vision.md", SITE, parseChangelog(changelog));
  assert.equal(text("## [Unreleased]\n\n### Added\n- **Windows, in one line.** x\n"), "**Releases**\n\n- **next: Windows** An installer.");
  assert.equal(
    text("## [Unreleased]\n\n## [2.8.0] — 2026-11-30\n\n### Added\n- **Windows, in one line.** x\n"),
    "**Releases**\n\n- **2.8.0 · 2026-11-30: Windows** An installer.",
  );
});

test("the news page's list comes from the changelog: the next release first, then each release", () => {
  const page = "The latest releases.\n\n<ReleaseNotes />";
  const text = (changelog: string) => mdxToMarkdown(page, "news.md", SITE, parseChangelog(changelog));
  const released =
    "## [2.8.0] — 2026-11-30\n\n### Added\n- **Windows, in one line.** x\n\n### Security\n- **A hole closed.** x\n\n" +
    "### Documentation\n- **The docs home moved.** x\n\n## [2.7.1] — 2026-10-08\n\n### Fixed\n- a plain bullet\n";
  assert.equal(
    text(`## [Unreleased]\n\n### Fixed\n- **\`devcoach doctor\` names it.** x\n\n${released}`),
    "The latest releases.\n\n**Next release** · not released yet\n\n- Fixed: `devcoach doctor` names it\n\n" +
      "**2.8.0** · 2026-11-30\n\n- Added: Windows, in one line",
  );
  // A minor release with nothing to list still appears, with one line; a patch release never does.
  assert.equal(
    text("## [2.9.0] — 2026-12-05\n\n### Security\n- **A hole closed.** x\n\n## [2.8.1] — 2026-12-01\n\n### Fixed\n- **A fix.** x\n"),
    "The latest releases.\n\n**2.9.0** · 2026-12-05\n\n- Small fixes and updates only, listed in the changelog.",
  );
  assert.doesNotMatch(text(`## [Unreleased]\n\n${released}`), /Next release/);
});

test("the FAQ's questions come from the page's own list, with their answers and where to read more", () => {
  const out = md(
    `import { FaqSections } from "@site/src/components/Faq";

export const faq = [
  {
    id: "about",
    title: "About",
    items: [
      {
        id: "what-is-it",
        // the words a search engine quotes
        q: "What is \\"devcoach\\"?",
        a: "A *short* lesson: set \`title: \\"x\\"\` and read [why](/why).",
        more: { label: "Why devcoach", to: "/why#the-risk" },
      },
      { id: "cost", q: "What does it cost?", a: "Nothing.", more: { label: "License", to: "/reference/license" } },
    ],
  },
];

# Questions

Short answers.

<FaqIndex groups={faq} />

<FaqSections groups={faq} />`,
    "faq.mdx",
  );
  assert.equal(
    out,
    "Short answers.\n\n## About\n\n" +
      `### What is "devcoach"?\n\nA *short* lesson: set \`title: "x"\` and read [why](${SITE}why).\n\n[Why devcoach](${SITE}why#the-risk)\n\n` +
      `### What does it cost?\n\nNothing.\n\n[License](${SITE}reference/license)`,
  );
});

test("code is copied as it is, tags and all, and a list item keeps its code block", () => {
  const out = md(
    "Use `--date-from <YYYY-MM-DD>` here.\n\n```tsx\n<Card title=\"x\" />\nimport a from \"b\";\n```\n\n1. Run:\n\n   ```bash\n   devcoach doctor\n   ```",
  );
  assert.match(out, /`--date-from <YYYY-MM-DD>`/);
  assert.match(out, /```tsx\n<Card title="x" \/>\nimport a from "b";\n```/);
  assert.match(out, /1\. Run:\n\n {3}```bash\n {3}devcoach doctor\n {3}```/);
});

test("imports, exports, comments, <Head> blocks and images are dropped, and the H1", () => {
  const out = md(`import { Card } from "@site/src/components/Cards";

# The title

{/* a note for authors, don't ship it */}

export const faq = [
  // the reader's questions
  { q: "What's this?", a: "A [link](/why) and a } brace" },
];

<Head>
  <script type="application/ld+json">{"{}"}</script>
</Head>

![The dashboard](../screenshots/lessons-dark.png)

What stays.`);
  assert.equal(out, "What stays.");
});

test("links to pages, anchors and site paths become full URLs; other links stay", () => {
  const out = md(
    "[a](../reference/privacy.md#sharing-is-explicit) [b](./courses.md) [c](#onboarding) [d](/install) " +
      "[e](./reference/license) [f](https://github.com/UltimaPhoenix/dev-coach) [g](../screenshots/x.zip)",
  );
  assert.equal(
    out,
    `[a](${SITE}reference/privacy#sharing-is-explicit) [b](${SITE}usage/courses) [c](${SITE}usage/coaching#onboarding) ` +
      `[d](${SITE}install) [e](${SITE}usage/reference/license) [f](https://github.com/UltimaPhoenix/dev-coach) ` +
      "[g](../screenshots/x.zip)",
  );
  assert.equal(md("[x](./claude-code-plugin.md)", "install/index.md"), `[x](${SITE}install/claude-code-plugin)`);
});

test("a JSX attribute string has no escapes, and JSX text in a prop may hold an apostrophe", () => {
  const out = md(`<FileTree
  root="%LOCALAPPDATA%\\devcoach\\"
  items={[{ name: "bin\\\\", note: <>the extension's copy</> }]}
/>

After the tree.`);
  assert.equal(out, "After the tree.");
});

test("every docs page converts with no component tag, import or relative page link left", () => {
  for (const file of docFiles) {
    const out = prose(mdxToMarkdown(readFileSync(join(docsDir, file), "utf8"), file, SITE));
    assert.doesNotMatch(out, /<\/?[A-Z]/, `${file}: a component tag`);
    assert.doesNotMatch(out, /^(import|export)\s/m, `${file}: an import or export`);
    assert.doesNotMatch(out, /\]\((?!https?:|mailto:)[^)]*\.mdx?[)#]/, `${file}: a relative .md link`);
  }
});

test("no page comes out empty: what a page keeps in an export or a prop still reaches llms-full.txt", () => {
  const changelog = parseChangelog(readFileSync(join(website, "..", "CHANGELOG.md"), "utf8"));
  // The home page's section is llms.txt's summary: its own text lives in its components.
  for (const file of docFiles.filter((f) => f !== "index.mdx")) {
    const out = mdxToMarkdown(readFileSync(join(docsDir, file), "utf8"), file, SITE, changelog);
    const words = out.split(/\s+/).filter(Boolean).length;
    assert.ok(words >= 60, `docs/${file}: only ${words} words in llms-full.txt`);
  }
});

test("every question of the FAQ page reaches llms-full.txt", () => {
  const raw = readFileSync(join(docsDir, "faq.mdx"), "utf8");
  const questions = raw.match(/^\s*q: /gm)?.length ?? 0;
  assert.ok(questions > 10, "the page still keeps its questions in `faq`");
  assert.equal(mdxToMarkdown(raw, "faq.mdx", SITE).match(/^### /gm)?.length, questions);
});

test("the sidebar lists every docs page once, so llms-full.txt and previous / next miss none", () => {
  const ids = sidebarDocIds(sidebars.docs as unknown[]);
  assert.deepEqual([...ids].sort(), docFiles.map((f) => f.replace(/\.mdx?$/, "")).sort());
  assert.equal(new Set(ids).size, ids.length);
  // Reading order: a section's own page, then its pages. "Start here" opens the list, the home follows.
  assert.deepEqual(ids.slice(0, 2), ["start", "index"]);
  assert.equal(docRoute("install/index.md"), "install");
  assert.equal(docRoute("index.mdx"), "");
  assert.equal(pageTitle("---\ntitle: FAQ\n---\n# Other", "faq.mdx"), "FAQ");
});

test("llms.txt has a summary for the home section, in the words the docs agreed on", () => {
  const llms = readFileSync(join(website, "static", "llms.txt"), "utf8");
  const intro = llmsIntro(llms);
  assert.ok(intro.length > 400, "a summary of a few paragraphs");
  assert.doesNotMatch(intro, /^## /m);
  for (const phrase of [/one[- ]click/i, /single SQLite/i, /one SQLite file/i, /after (each|every) task/i, /\(Beta\)/]) {
    assert.doesNotMatch(llms, phrase);
  }
});
