// A copy of the devcoach skill: the folder devcoach writes into a client's skills directory
// (~/.claude/skills/devcoach, ~/.agents/skills/devcoach). Its state is told by its content, byte
// for byte against the files this devcoach ships; the `.devcoach-version` stamp only says which
// devcoach wrote it. A write is atomic and leaves exactly the shipped files: it builds the folder
// beside the copy and renames it into place, as the plugin launcher installs its runtime, so an
// interrupted install never leaves half an old skill and half a new one, nor a file a later
// version no longer ships. A copy that is a symbolic link was linked on purpose (to a checkout,
// a dotfiles repo): devcoach reports it and never writes into it.
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { readSkillFiles, type SkillFile } from "../skill";
import { VERSION } from "../version";

/** Which devcoach wrote a copy: information only, it decides nothing. */
export const SKILL_STAMP = ".devcoach-version";

/**
 * Files the operating system drops into any folder someone opens (Finder, Explorer). They do not
 * make a copy out of date — or doctor would report one forever — and a refresh removes them.
 */
const SYSTEM_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

/** What differs between a copy and the shipped files, each list sorted. */
export interface SkillDifferences {
  /** Shipped files the copy holds with other content. */
  changed: string[];
  /** Shipped files the copy does not hold. */
  absent: string[];
  /** Files the copy holds that this devcoach does not ship. */
  stale: string[];
}

export type SkillCopy =
  | { state: "missing" }
  | { state: "unmanaged"; link: string; target: string | null }
  | { state: "current"; stamp: string | null }
  | ({ state: "outdated"; stamp: string | null } & SkillDifferences);

/** The state of the copy in `dir`, compared with `shipped` (this devcoach's skill files). */
export function inspectSkillCopy(dir: string, shipped: SkillFile[] = readSkillFiles()): SkillCopy {
  const link = [dir, join(dir, "SKILL.md")].find(isLink);
  if (link) return { state: "unmanaged", link, target: linkTarget(link) };
  if (!existsSync(join(dir, "SKILL.md"))) return { state: "missing" };
  const held = new Set(filesIn(dir));
  held.delete(SKILL_STAMP);
  const changed: string[] = [];
  const absent: string[] = [];
  for (const file of shipped) {
    if (!held.delete(file.path)) absent.push(file.path);
    else if (!sameContent(join(dir, ...file.path.split("/")), file.content))
      changed.push(file.path);
  }
  const stale = [...held].filter((path) => !SYSTEM_FILES.has(basename(path)));
  const stamp = readStamp(dir);
  if (changed.length + absent.length + stale.length === 0) return { state: "current", stamp };
  const sorted = (paths: string[]): string[] => paths.sort((a, b) => a.localeCompare(b));
  return {
    state: "outdated",
    stamp,
    changed: sorted(changed),
    absent: sorted(absent),
    stale: sorted(stale),
  };
}

/**
 * Write the copy in `dir`: exactly `shipped` plus the stamp, whatever was there before. Built in a
 * hidden sibling folder, then swapped in by two renames; on a failure the old copy is put back.
 * Never call it on an `unmanaged` copy. Throws when the folder cannot be written.
 */
export function writeSkillCopy(dir: string, shipped: SkillFile[] = readSkillFiles()): void {
  mkdirSync(dirname(dir), { recursive: true });
  sweepLeftovers(dir);
  const fresh = leftover(dir, "tmp");
  try {
    for (const file of shipped) {
      const path = join(fresh, ...file.path.split("/"));
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, file.content);
    }
    writeFileSync(join(fresh, SKILL_STAMP), `${VERSION}\n`);
    swapInto(fresh, dir);
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}

/**
 * Remove the copy in `dir`, whole: "folder", or "link" when `dir` itself is a symbolic link —
 * removed itself, never what it points to (`rmSync` follows no link, at the top or inside).
 * Null when there was nothing to remove.
 */
export function removeSkillCopy(dir: string): "folder" | "link" | null {
  sweepLeftovers(dir);
  const removed = isLink(dir) ? "link" : pathExists(join(dir, "SKILL.md")) ? "folder" : null;
  if (removed) rmSync(dir, { recursive: true, force: true });
  return removed;
}

function swapInto(fresh: string, dir: string): void {
  if (!pathExists(dir)) {
    renameSync(fresh, dir);
    return;
  }
  const old = leftover(dir, "old");
  renameSync(dir, old);
  try {
    renameSync(fresh, dir);
  } catch (err) {
    renameSync(old, dir);
    throw err;
  }
  rmSync(old, { recursive: true, force: true });
}

/** `~/.claude/skills/.devcoach.tmp-<pid>`: hidden, and named so the next run can sweep it. */
function leftover(dir: string, kind: "tmp" | "old"): string {
  return join(dirname(dir), `.${basename(dir)}.${kind}-${process.pid}`);
}

/** Remove what an interrupted write left beside `dir`, unless its process is still writing. */
function sweepLeftovers(dir: string): void {
  let names: string[];
  try {
    names = readdirSync(dirname(dir));
  } catch {
    return;
  }
  const prefix = `.${basename(dir)}.`;
  for (const name of names) {
    if (!name.startsWith(prefix)) continue;
    const match = /^(?:tmp|old)-(\d+)$/.exec(name.slice(prefix.length));
    if (!match) continue;
    const pid = Number(match[1]);
    if (pid !== process.pid && alive(pid)) continue;
    rmSync(join(dirname(dir), name), { recursive: true, force: true });
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Every file under `dir`, by `/`-separated path; a link is a file here, never followed. */
function filesIn(dir: string, prefix = ""): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory()
        ? filesIn(join(dir, entry.name), `${prefix}${entry.name}/`)
        : [`${prefix}${entry.name}`],
    );
  } catch {
    return [];
  }
}

function sameContent(path: string, content: string): boolean {
  try {
    return readFileSync(path).equals(Buffer.from(content, "utf8"));
  } catch {
    return false;
  }
}

function readStamp(dir: string): string | null {
  try {
    return readFileSync(join(dir, SKILL_STAMP), "utf8").trim() || null;
  } catch {
    return null;
  }
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  } catch {
    return false;
  }
}

function linkTarget(path: string): string | null {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
}

function pathExists(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}
