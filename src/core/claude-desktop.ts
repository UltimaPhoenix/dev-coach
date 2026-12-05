// Where Claude Desktop keeps what devcoach needs to know about: its config file and its
// installed extensions. Read-only, and every failure reads as "not there".
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { join } from "node:path";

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
