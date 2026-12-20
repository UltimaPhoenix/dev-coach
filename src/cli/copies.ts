// The copies of devcoach on one computer, for `devcoach doctor` and `devcoach install`. devcoach
// can be installed several ways at once, and that is fine: a plugin in Claude Code, the command
// from Homebrew, an entry or an extension in Claude Desktop each start their own copy, and all of
// them share one database. What a person cannot see is which copies there are and whether they
// are the same version: the `devcoach` typed in a terminal can be an older one than the copy an
// agent runs, and `install` writes that command into the agents it sets up.
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { displayPath } from "../core/runtime";
import type { Finding } from "./mcp-command";
import { sanitizeLine } from "./term";

/** One copy of devcoach, and everything on this computer that starts it. */
export interface Copy {
  /** What tells two copies apart: the package folder, or what npm is asked for. */
  key: string;
  /** Its version, when a file says it. */
  version: string | null;
  /** Where it is, as shown to the user. */
  at: string;
  /** Who starts it: "the `devcoach` command", "Claude Code plugin …", "Claude Desktop entry". */
  uses: string[];
  /** The copy that writes this report. */
  current: boolean;
}

/**
 * A place a copy was found from: a file of it, or a package npm fetches when it starts. `use` is
 * empty for the running copy when nothing but this report starts it. A `version` given (a
 * plugin's, an extension's: their manifest is not a package.json) makes `file` the copy's folder.
 */
export type Found =
  | {
      use: string;
      file: string;
      version?: string | null;
      /** The copy that writes the report. */
      current?: boolean;
      /** False for a running copy that is no installed one: listed only if something starts it. */
      installed?: boolean;
    }
  | { use: string; npm: string };

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The devcoach package a file belongs to: the nearest folder above it whose package.json is
 * devcoach's (a plugin's and an extension's manifest sit elsewhere, so their folder is given
 * whole). Symlinks are followed first: Homebrew's `bin/devcoach` is one into its Cellar.
 */
export function packageOf(file: string): { root: string; version: string | null } | null {
  let dir = dirname(real(file));
  for (let up = 0; up < 8; up++) {
    try {
      const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        name?: unknown;
        version?: unknown;
      };
      if (manifest.name === "devcoach") {
        return {
          root: dir,
          version: typeof manifest.version === "string" ? manifest.version : null,
        };
      }
    } catch {
      // no package.json here, or not JSON: look one folder up
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * What a server entry starts (`command` + `args`, as an agent's config holds it): the package
 * npm fetches for `npx … devcoach[@tag]`, or the file the entry runs. `resolve` finds a bare
 * command on the PATH. Null when the entry names nothing that can be told.
 */
export function entryTarget(
  entry: { command: string; args: string[] },
  resolve: (name: string) => string | null,
): { npm: string } | { file: string } | null {
  const program = basename(entry.command).replace(/\.(cmd|exe|ps1)$/i, "");
  if (program === "npx") {
    const spec = entry.args.find((arg) => /^devcoach(@.+)?$/.test(arg));
    return spec ? { npm: spec.includes("@") ? spec : "devcoach@latest" } : null;
  }
  if (program === "node") {
    const script = entry.args.find((arg) => /\.[cm]?js$/.test(arg));
    return script ? { file: script } : null;
  }
  const file = resolve(entry.command);
  return file ? { file } : null;
}

/** The places found, as copies: places of one package are one copy with several uses. */
export function copiesOf(found: Found[]): Copy[] {
  const copies = new Map<string, Copy>();
  // a running copy that is no installed one counts only if something else starts it
  const passing = new Set<string>();
  for (const one of found) {
    let key: string;
    let version: string | null;
    let at: string;
    if ("npm" in one) {
      key = `npm:${one.npm}`;
      version = null;
      at = `npm's ${one.npm}, fetched when it starts`;
    } else {
      const inPackage = one.version === undefined ? packageOf(one.file) : null;
      // one copy is one real folder, whatever link led to it; a folder given whole is shown as
      // given, so a path under the user's home keeps its short form
      key = inPackage?.root ?? (existsSync(one.file) ? real(one.file) : one.file);
      version = one.version ?? inPackage?.version ?? null;
      at = displayPath(inPackage?.root ?? one.file);
    }
    const copy = copies.get(key) ?? { key, version: null, at, uses: [], current: false };
    copy.version ??= version === null ? null : sanitizeLine(version);
    if (one.use && !copy.uses.includes(one.use)) copy.uses.push(one.use);
    if ("file" in one && one.current) copy.current = true;
    if ("file" in one && one.installed === false) passing.add(key);
    copies.set(key, copy);
  }
  // the copy that writes the report first, then by where they are
  return [...copies.values()]
    .filter((copy) => copy.uses.length > 0 || !passing.has(copy.key))
    .sort((a, b) => Number(b.current) - Number(a.current) || a.at.localeCompare(b.at));
}

/** Who lists the copies, and so what the copy that speaks is doing. */
const SPEAKING = {
  doctor: { marked: "writes this report", unused: "run for this report" },
  install: { marked: "runs this install", unused: "run for this install" },
} as const;

/**
 * What doctor and install say about the copies: nothing for one copy (there is nothing to tell
 * apart), a list for several, and one note when they are not one version. Several copies of one
 * version are a normal setup (Claude Code in a terminal and devcoach in Claude Desktop), so they
 * are listed and nothing else.
 */
export function copiesReport(
  copies: Copy[],
  dataDir: string,
  speaker: keyof typeof SPEAKING = "doctor",
): { rows: string[]; findings: Finding[] } {
  if (copies.length < 2) return { rows: [], findings: [] };
  const { marked, unused } = SPEAKING[speaker];
  const versionOf = (copy: Copy) => copy.version ?? "version not read";
  const rows = copies.map(
    (copy) =>
      `${versionOf(copy)} · ${copy.uses.join(", ") || unused} · ${copy.at}` +
      (copy.current ? ` · ${marked}` : ""),
  );
  const versions = [...new Set(copies.map((copy) => copy.version).filter((v) => v !== null))];
  if (versions.length < 2) return { rows, findings: [] };
  const command = copies.find((copy) =>
    copy.uses.some((use) => use.includes("`devcoach` command")),
  );
  const typed =
    command?.version && !command.current
      ? ` \`devcoach\` typed in a terminal is ${command.version}.`
      : "";
  return {
    rows,
    findings: [
      {
        level: "warn",
        text:
          `these copies are ${versions.length} versions (${versions.join(", ")}) and share ` +
          `${displayPath(dataDir)}.${typed} An older one opens the data read-only once a newer ` +
          "one has changed its format: one version everywhere avoids that.",
      },
    ],
  };
}
