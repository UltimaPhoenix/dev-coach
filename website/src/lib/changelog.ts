// What the docs read from CHANGELOG.md, so that no page has to name the release a feature arrives
// in. A page points at a changelog entry (the bold lead of a bullet, e.g. "Windows, in one line");
// while that entry sits under "Unreleased" it is "next", and once the section is renamed to a
// version at release time it carries that version and its date. Nothing in the docs changes.
//
// The news page (docs/news.md) lists the latest releases from the same parse: each one's version,
// date and the bold titles of its changes, so a release needs no edit there either. It leaves out
// patch releases (x.y.1 and up are fixes) and the "Documentation" and "Security" groups: the
// changelog has all of them in full.
//
// Pure functions: the site config parses the file once (Node.js) and hands the result to the pages
// as plugin data; the plain-text export (llmsFull.ts) uses the same result.

export interface Release {
  version: string;
  /** ISO date, YYYY-MM-DD. */
  date: string;
}

/** One change as the news page lists it: its group ("Added", "Fixed"…) and its bold title. */
export interface Change {
  group: string;
  /** The bold title as written, inline code in backticks included, without its closing punctuation. */
  title: string;
}

/** A release with the changes that have a bold title, in the changelog's order. */
export interface ReleaseNotes extends Release {
  changes: Change[];
}

export interface Changelog {
  /** Entries under "Unreleased", normalised (see `entryKey`). */
  unreleased: string[];
  /** Released entries under "Added", normalised, with the release they shipped in. */
  added: Record<string, Release>;
  /** The changes under "Unreleased", as the news page lists them (no `UNLISTED_GROUPS`). */
  upcoming: Change[];
  /**
   * The dated minor and major releases, newest first, as the news page lists them: no patch
   * release, no `UNLISTED_GROUPS`.
   */
  releases: ReleaseNotes[];
}

/** How many releases the news page lists; the changelog has the rest. */
export const NEWS_RELEASES = 6;

/**
 * Groups the news page does not list. Docs-only changes go under "Documentation" (they come with
 * almost every release); security fixes are read in the changelog, with their explanation.
 */
export const UNLISTED_GROUPS: readonly string[] = ["Documentation", "Security"];

/** A patch release (2.7.1): fixes only, so the news page does not list it. */
export function isPatchRelease(version: string): boolean {
  return !version.endsWith(".0");
}

/** When a changelog entry shipped: in a release, or not yet. */
export type Shipped = { status: "shipped"; version: string; date: string } | { status: "next" };

/** One spelling for an entry's title: no markup, no closing punctuation, one case. */
export function entryKey(title: string): string {
  return title
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:,;]+$/, "")
    .toLowerCase();
}

const SECTION = /^## \[(Unreleased|\d+\.\d+\.\d+)\](.*)$/;
const DATE = /\d{4}-\d{2}-\d{2}/;
/** A top-level bullet that opens with a bold title: `- **Title.** text`. */
const ENTRY = /^- \*\*(.+?)\*\*/;

/** A bold title as the news page shows it: one space between words, no closing punctuation. */
export function changeTitle(title: string): string {
  return title.replace(/\s+/g, " ").trim().replace(/[.:,;]+$/, "");
}

export function parseChangelog(markdown: string): Changelog {
  const changelog: Changelog = { unreleased: [], added: {}, upcoming: [], releases: [] };
  let release: ReleaseNotes | "unreleased" | null = null;
  let group = "";
  for (const line of markdown.split("\n")) {
    const section = line.match(SECTION);
    if (section) {
      const date = section[2].match(DATE)?.[0];
      // A numbered section with no date (an old "[x] — unreleased") names no release.
      release = section[1] === "Unreleased" ? "unreleased" : date ? { version: section[1], date, changes: [] } : null;
      if (release && release !== "unreleased" && !isPatchRelease(release.version)) {
        changelog.releases.push(release);
      }
      group = "";
      continue;
    }
    if (line.startsWith("## ")) {
      release = null;
      continue;
    }
    if (line.startsWith("### ")) {
      group = line.slice(4).trim();
      continue;
    }
    const title = line.match(ENTRY)?.[1];
    if (!title || !release) continue;
    const key = entryKey(title);
    const change = { group, title: changeTitle(title) };
    const listed = !UNLISTED_GROUPS.includes(group);
    if (release === "unreleased") {
      changelog.unreleased.push(key);
      if (listed) changelog.upcoming.push(change);
      continue;
    }
    if (listed) release.changes.push(change);
    if (group === "Added" && !(key in changelog.added)) {
      changelog.added[key] = { version: release.version, date: release.date };
    }
  }
  return changelog;
}

/** What the pages are handed: the news page's releases only, since every page loads this data. */
export function forPages(changelog: Changelog): Changelog {
  return { ...changelog, releases: changelog.releases.slice(0, NEWS_RELEASES) };
}

/** A title split on its backticks, so the page can draw inline code as code. A backtick left open is text. */
export function titleParts(title: string): { text: string; code: boolean }[] {
  const pieces = title.split("`");
  const open = pieces.length % 2 === 0;
  return pieces
    .map((text, i) => {
      const unclosed = open && i === pieces.length - 1;
      return { text: unclosed ? `\`${text}` : text, code: i % 2 === 1 && !unclosed };
    })
    .filter((part) => part.text !== "");
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** An ISO date written out without the browser's locale (`5 Dec 2026`), so both renders agree. */
export function formatDate(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return `${day} ${MONTHS[month - 1]} ${year}`;
}

/** Does a changelog title match what a page asked for? The page may give only its beginning. */
const matches = (title: string, wanted: string) => title === wanted || title.startsWith(`${wanted} `) || title.startsWith(`${wanted},`);

/**
 * When the entry a page points at shipped. `null` when the changelog has no such entry: the caller
 * decides what to show, and the site's tests fail so the page gets fixed before a release.
 */
export function whenShipped(changelog: Changelog, entry: string): Shipped | null {
  const wanted = entryKey(entry);
  if (changelog.unreleased.some((title) => matches(title, wanted))) return { status: "next" };
  const found = Object.keys(changelog.added).find((title) => matches(title, wanted));
  return found ? { status: "shipped", ...changelog.added[found] } : null;
}
