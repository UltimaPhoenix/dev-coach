// Run with `npm test` (node --test; Node 24+ strips the types natively).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { NEWS_RELEASES, UNLISTED_GROUPS, entryKey, formatDate, forPages, isPatchRelease, parseChangelog, titleParts, whenShipped } from "./changelog.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const BEFORE = `# Changelog

## [Unreleased]

### Added
- **Windows, in one line.** \`irm … | iex\` installs devcoach.
- **Scoop.** A bucket.

### Fixed
- **A fix nobody points at.** Text.

## [2.7.0] — 2026-10-06

### Added
- **\`/devcoach:setup\`**: a guided setup.

### Changed
- **Something changed.** Not an "Added" entry.

## [1.0.0] – [1.0.3] — 2026-08-27 → 2026-09-03

Release notes live elsewhere.

## [0.3.66] — unreleased

### Added
- **Never released.** Text.
`;

// The same file after the maintainer cut the release: only the section's heading changed.
const AFTER = BEFORE.replace("## [Unreleased]", "## [Unreleased]\n\n## [2.8.0] — 2026-11-30");

test("an entry under Unreleased is next, with no version to show", () => {
  assert.deepEqual(whenShipped(parseChangelog(BEFORE), "Windows, in one line"), { status: "next" });
});

test("once its section is a release, the same entry carries that version and date", () => {
  assert.deepEqual(whenShipped(parseChangelog(AFTER), "Windows, in one line"), {
    status: "shipped",
    version: "2.8.0",
    date: "2026-11-30",
  });
});

test("a page may give the beginning of a title; markup and the closing dot do not count", () => {
  const changelog = parseChangelog(BEFORE);
  assert.equal(entryKey("**`/devcoach:setup`**:"), "/devcoach:setup");
  assert.deepEqual(whenShipped(changelog, "/devcoach:setup"), { status: "shipped", version: "2.7.0", date: "2026-10-06" });
  assert.deepEqual(whenShipped(changelog, "Windows"), { status: "next" });
  assert.equal(whenShipped(changelog, "Win"), null, "half a word is not a match");
});

test("only what a release added counts as shipped; undated sections name no release", () => {
  const changelog = parseChangelog(BEFORE);
  assert.equal(whenShipped(changelog, "Something changed"), null);
  assert.equal(whenShipped(changelog, "Never released"), null);
  assert.equal(whenShipped(changelog, "No such entry"), null);
});

test("every changelog entry a docs page points at exists in CHANGELOG.md", () => {
  const changelog = parseChangelog(readFileSync(join(repo, "CHANGELOG.md"), "utf8"));
  const docs = join(repo, "docs");
  const pages = readdirSync(docs, { recursive: true, encoding: "utf8" }).filter((file) => /\.mdx?$/.test(file));
  const pointers: string[] = [];
  for (const page of pages) {
    for (const [, entry] of readFileSync(join(docs, page), "utf8").matchAll(/<Stop\b[^>]*\bentry="([^"]+)"/g)) {
      pointers.push(`${page}: ${entry}`);
      assert.notEqual(whenShipped(changelog, entry), null, `${page} points at "${entry}", which CHANGELOG.md does not have`);
    }
  }
  assert.ok(pointers.length > 0, "the roadmap points at least at one changelog entry");
});

test("the news page gets each dated release, newest first, with the bold titles of its changes", () => {
  const changelog = parseChangelog(BEFORE);
  assert.deepEqual(changelog.upcoming, [
    { group: "Added", title: "Windows, in one line" },
    { group: "Added", title: "Scoop" },
    { group: "Fixed", title: "A fix nobody points at" },
  ]);
  assert.deepEqual(changelog.releases, [
    {
      version: "2.7.0",
      date: "2026-10-06",
      changes: [
        { group: "Added", title: "`/devcoach:setup`" },
        { group: "Changed", title: "Something changed" },
      ],
    },
    // A range of releases is dated by its first; a release with no bold title lists nothing.
    { version: "1.0.0", date: "2026-08-27", changes: [] },
  ]);
});

test("once the release is cut, its changes move from the next release to that version", () => {
  const changelog = parseChangelog(AFTER);
  assert.deepEqual(changelog.upcoming, []);
  assert.deepEqual(changelog.releases[0], {
    version: "2.8.0",
    date: "2026-11-30",
    changes: [
      { group: "Added", title: "Windows, in one line" },
      { group: "Added", title: "Scoop" },
      { group: "Fixed", title: "A fix nobody points at" },
    ],
  });
});

test("the pages get the latest releases only, and every entry still dates the roadmap", () => {
  const many = Array.from({ length: NEWS_RELEASES + 3 }, (_, i) => `## [2.${20 - i}.0] — 2026-12-0${(i % 9) + 1}\n\n### Added\n- **Thing ${i}.** x\n`).join("\n");
  const pages = forPages(parseChangelog(many));
  assert.equal(pages.releases.length, NEWS_RELEASES);
  assert.equal(pages.releases[0].version, "2.20.0");
  assert.deepEqual(whenShipped(pages, `Thing ${NEWS_RELEASES + 2}`), { status: "shipped", version: "2.12.0", date: "2026-12-09" });
});

test("a title is split on its backticks, and a backtick left open stays text", () => {
  assert.deepEqual(titleParts("Choose the format: `lesson_format`"), [
    { text: "Choose the format: ", code: false },
    { text: "lesson_format", code: true },
  ]);
  assert.deepEqual(titleParts("`nudge_every` 0 now means off"), [
    { text: "nudge_every", code: true },
    { text: " 0 now means off", code: false },
  ]);
  assert.deepEqual(titleParts("a `b` c `d"), [
    { text: "a ", code: false },
    { text: "b", code: true },
    { text: " c ", code: false },
    { text: "`d", code: false },
  ]);
});

test("documentation and security changes are not listed, and still count for the roadmap", () => {
  const changelog = parseChangelog(`## [Unreleased]

### Documentation
- **A new guide.** x

## [2.9.0] — 2026-12-05

### Added
- **A feature.** x

### Security
- **A hole closed.** x

### Documentation
- **The docs home moved.** x
- Docs: a typo.

## [2.8.0] — 2026-11-30

### Documentation
- **Only docs.** x
`);
  assert.deepEqual(changelog.upcoming, []);
  assert.deepEqual(whenShipped(changelog, "A new guide"), { status: "next" });
  assert.deepEqual(changelog.releases, [
    { version: "2.9.0", date: "2026-12-05", changes: [{ group: "Added", title: "A feature" }] },
    // Nothing left to list: the page says so and sends the reader to the changelog.
    { version: "2.8.0", date: "2026-11-30", changes: [] },
  ]);
  assert.deepEqual([...UNLISTED_GROUPS].sort(), ["Documentation", "Security"]);
});

test("a date is written out without the browser's locale", () => {
  assert.equal(formatDate("2026-12-05"), "5 Dec 2026");
  assert.equal(formatDate("2026-08-27"), "27 Aug 2026");
});

test("the real changelog gives the news page dated releases, each with its version", () => {
  const { releases } = forPages(parseChangelog(readFileSync(join(repo, "CHANGELOG.md"), "utf8")));
  assert.equal(releases.length, NEWS_RELEASES);
  for (const release of releases) {
    assert.match(release.version, /^\d+\.\d+\.\d+$/);
    assert.match(release.date, /^\d{4}-\d{2}-\d{2}$/);
    for (const change of release.changes) {
      assert.ok(change.title && change.group, `${release.version}: ${JSON.stringify(change)}`);
      assert.ok(!UNLISTED_GROUPS.includes(change.group), `${release.version} lists ${change.group}: ${change.title}`);
    }
  }
});

test("the news page lists minor and major releases only; a patch release still dates the roadmap", () => {
  const changelog = parseChangelog(
    "## [3.0.0] — 2027-01-10\n\n### Added\n- **All CLI.** x\n\n" +
      "## [2.11.2] — 2026-12-20\n\n### Added\n- **A late addition.** x\n\n### Fixed\n- **A fix.** x\n\n" +
      "## [2.11.0] — 2026-12-05\n\n### Added\n- **Teal.** x\n",
  );
  assert.deepEqual(changelog.releases.map((release) => release.version), ["3.0.0", "2.11.0"]);
  assert.deepEqual(whenShipped(changelog, "A late addition"), { status: "shipped", version: "2.11.2", date: "2026-12-20" });
  assert.equal(isPatchRelease("2.7.1"), true);
  assert.equal(isPatchRelease("2.10.0"), false);
  assert.equal(isPatchRelease("3.0.0"), false);
});
