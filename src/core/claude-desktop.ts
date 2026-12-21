// Where Claude Desktop keeps what devcoach needs to know about: its config file and its
// installed extensions. Read-only, and every failure reads as "not there".
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { pluginServed, startsPlugin } from "./plugin-server";

/** Claude Desktop's own folder for this OS. */
export function claudeDesktopDir(): string {
  const sys = platform();
  if (sys === "darwin") return join(homedir(), "Library", "Application Support", "Claude");
  if (sys === "win32") {
    return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "Claude");
  }
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "Claude");
}

/** The file where MCP servers are registered by hand (and by `devcoach install`). */
export function claudeDesktopConfigPath(): string {
  return join(claudeDesktopDir(), "claude_desktop_config.json");
}

export interface DesktopExtension {
  /** The extension's folder under "Claude Extensions". */
  dir: string;
  version: string | null;
}

/**
 * The devcoach extension installed in Claude Desktop (from the `.mcpb`), or null. An extension
 * is a folder under "Claude Extensions" whose manifest names `devcoach`.
 */
export function devcoachDesktopExtension(desktopDir = claudeDesktopDir()): DesktopExtension | null {
  const extensions = join(desktopDir, "Claude Extensions");
  if (!existsSync(extensions)) return null;
  try {
    for (const name of readdirSync(extensions)) {
      const dir = join(extensions, name);
      const manifest = readManifest(join(dir, "manifest.json"));
      if (manifest?.name === "devcoach") {
        return { dir, version: typeof manifest.version === "string" ? manifest.version : null };
      }
    }
  } catch {
    // unreadable folder: as if no extension were installed
  }
  return null;
}

export interface DesktopEntry {
  command: string;
  args: string[];
}

/** The server `devcoach` of claude_desktop_config.json (what `devcoach install` writes), or null. */
export function devcoachDesktopEntry(configPath = claudeDesktopConfigPath()): DesktopEntry | null {
  try {
    const entry = JSON.parse(readFileSync(configPath, "utf8"))?.mcpServers?.devcoach;
    if (!entry || typeof entry.command !== "string") return null;
    const args = Array.isArray(entry.args)
      ? entry.args.filter((arg: unknown): arg is string => typeof arg === "string")
      : [];
    return { command: entry.command, args };
  } catch {
    return null;
  }
}

/**
 * The version of the devcoach an entry starts, read from its package: the command is a link into
 * the package (Homebrew, npm, Scoop), or the entry passes the package's script to node. Null where
 * no file says it, as for `npx -y devcoach mcp`. An entry that starts a plugin's copy: the plugin's.
 */
export function desktopEntryVersion(entry: DesktopEntry): string | null {
  // dev-coach#268
  if (startsPlugin(entry)) {
    const manifest = join(pluginServed()?.folder ?? "", ".claude-plugin", "plugin.json");
    const version = readManifest(manifest)?.version;
    return typeof version === "string" ? version : null;
  }
  for (const candidate of [...entry.args, entry.command]) {
    if (!isAbsolute(candidate)) continue;
    try {
      let dir = dirname(realpathSync(candidate));
      for (let up = 0; up < 3; up++, dir = dirname(dir)) {
        const pkg = readManifest(join(dir, "package.json"));
        if (pkg?.name === "devcoach" && typeof pkg.version === "string") return pkg.version;
      }
    } catch {
      // not a file on this machine: the next candidate
    }
  }
  return null;
}

/** How devcoach is in Claude Desktop on this machine. */
export type DesktopPresence = "extension" | "entry" | "both" | "missing" | "no_claude_desktop";

export interface DesktopDevcoach {
  presence: DesktopPresence;
  /** That devcoach's version, where a file says it: the extension's manifest, the entry's package. */
  version: string | null;
}

/**
 * What a page of the Claude desktop app would find under `host:devcoach`: the extension, the
 * entry, both (Desktop then starts neither), or nothing. The server a Claude Code plugin starts is
 * not there: it lives inside Claude Code (the desktop app lists its extensions and the servers of
 * claude_desktop_config.json, read in its code, 19.39161). An entry that starts a plugin's copy with
 * nothing left to start is as good as none (dev-coach#268): the page finds no server there.
 */
export function devcoachInDesktop(desktopDir = claudeDesktopDir()): DesktopDevcoach {
  if (!existsSync(desktopDir)) return { presence: "no_claude_desktop", version: null };
  const extension = devcoachDesktopExtension(desktopDir);
  const entry = devcoachDesktopEntry(join(desktopDir, "claude_desktop_config.json"));
  if (extension && entry) return { presence: "both", version: extension.version };
  if (extension) return { presence: "extension", version: extension.version };
  const starts = entry && (!startsPlugin(entry) || pluginServed()?.folder);
  if (starts) return { presence: "entry", version: desktopEntryVersion(entry) };
  return { presence: "missing", version: null };
}

function readManifest(path: string): { name?: unknown; version?: unknown } | null {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/**
 * A double registration and how to end it. Claude Desktop asks, for each configured server, whether
 * an installed extension has that NAME; for `devcoach` it finds one, takes the config entry for the
 * extension, runs it on its built-in Node, and has no script to run. Seen in a real log, 2026-12.
 */
export function doubleRegistrationAdvice(configPath: string): string[] {
  return [
    `devcoach is in Claude Desktop twice: as an extension and as the entry "devcoach" in ${configPath}.`,
    'Desktop takes the entry for the extension and cannot start it ("Node.js server requires a resolvable entry point").',
    "Keep one: run `devcoach uninstall --claude-desktop` to drop the entry, or remove the extension in Claude Desktop's settings. Then restart Claude Desktop.",
  ];
}
