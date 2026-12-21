// The devcoach of a Claude Code plugin, started by the Claude desktop app. A plugin's server lives
// inside Claude Code and nothing in the desktop app can reach it, so its config gets an entry that
// starts the plugin's OWN copy: nothing is downloaded, and there is no second devcoach.
//
// The entry cannot name the plugin's folder. It is a new one at every update, and the old one is
// deleted later; and Claude Code takes a plugin's server for a duplicate when another server has
// the same command, which would leave the plugin's hooks without theirs. So the entry runs a small
// file of devcoach's, which reads the current folder from Claude Code's own record and runs the
// copy in it. It installs nothing, and says on stderr (the desktop app's log) why it cannot start.
//
// A workaround for anthropics/claude-ai-mcp#1454 (an artifact page is never offered a plugin's
// server): dev-coach#268 says what goes when it is solved, and `git grep "dev-coach#268"` finds
// every place that knows of it.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DEVCOACH_DIR } from "./db";
import { classifyPath } from "./runtime";

export interface ClaudePlugin {
  /** As Claude Code records it: `devcoach@ultimaphoenix`. */
  id: string;
  /** Claude Code's plugins folder: `installed_plugins.json` and `cache/` are in it. */
  root: string;
}

/** The plugin a devcoach folder is (`<root>/cache/<marketplace>/<plugin>/<version>`), or null. */
export function claudePluginOf(folder: string): ClaudePlugin | null {
  if (classifyPath(join(folder, "dist", "bin.js")).channel !== "claude-plugin") return null;
  const plugin = dirname(folder);
  const marketplace = dirname(plugin);
  const cache = dirname(marketplace);
  const last = (path: string) => path.slice(dirname(path).length + 1);
  if (last(cache) !== "cache") return null;
  return { id: `${last(plugin)}@${last(marketplace)}`, root: dirname(cache) };
}

/** The file the desktop app's entry runs. */
export const PLUGIN_SERVER = join(DEVCOACH_DIR, "claude-desktop", "plugin-server.mjs");

const script = (
  plugin: ClaudePlugin,
) => `// Written by devcoach: the Claude desktop app starts the devcoach of a Claude Code plugin with this.
// The plugin's folder changes at every update; Claude Code records the current one. Nothing is
// downloaded or installed here.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const plugin = ${JSON.stringify(plugin)};
const stop = (why) => {
  console.error(\`devcoach cannot start: \${why}\`);
  process.exit(1);
};

let installs;
try {
  const record = readFileSync(join(plugin.root, "installed_plugins.json"), "utf8");
  installs = [JSON.parse(record).plugins?.[plugin.id] ?? []].flat();
} catch (error) {
  stop(\`Claude Code's list of plugins cannot be read (\${error.message}).\`);
}
const bundles = installs
  .filter((one) => typeof one?.installPath === "string")
  .sort((a, b) => (b.scope === "user") - (a.scope === "user"))
  .map((one) => join(one.installPath, "dist", "bin.js"));
if (!bundles.length) stop(\`the Claude Code plugin \${plugin.id} is no longer installed.\`);
const bundle = bundles.find((file) => existsSync(file));
if (!bundle) stop(\`the Claude Code plugin \${plugin.id} is not complete: no \${bundles[0]}.\`);
process.argv[1] = bundle;
await import(pathToFileURL(bundle).href);
`;

/** Writes the file for this plugin and returns its path. */
export function writePluginServer(plugin: ClaudePlugin): string {
  mkdirSync(dirname(PLUGIN_SERVER), { recursive: true });
  writeFileSync(PLUGIN_SERVER, script(plugin));
  return PLUGIN_SERVER;
}

export function removePluginServer(): void {
  rmSync(dirname(PLUGIN_SERVER), { recursive: true, force: true });
}

/** True for a server entry that starts a plugin's copy through that file. */
export function startsPlugin(entry: { args: string[] }): boolean {
  return entry.args.includes(PLUGIN_SERVER);
}

/** The plugin that file starts, and the folder Claude Code has it in now (null: not there). */
export function pluginServed(): { id: string; folder: string | null } | null {
  try {
    const line = /^const plugin = (.*);$/m.exec(readFileSync(PLUGIN_SERVER, "utf8"));
    const { id, root } = JSON.parse(line?.[1] ?? "") as ClaudePlugin;
    const record = JSON.parse(readFileSync(join(root, "installed_plugins.json"), "utf8"));
    const installs: { scope?: string; installPath?: unknown }[] = [
      record.plugins?.[id] ?? [],
    ].flat();
    const folders = installs
      .filter((one) => typeof one?.installPath === "string")
      .sort((a, b) => Number(b.scope === "user") - Number(a.scope === "user"))
      .map((one) => one.installPath as string);
    const there = folders.find((folder) => existsSync(join(folder, "dist", "bin.js")));
    return { id, folder: there ?? null };
  } catch {
    return null;
  }
}

/**
 * The running Node, by a path that outlives an upgrade: the `node` on the PATH when it is the same
 * program (Homebrew keeps each version in a folder of its own, and `bin/node` points at the current).
 */
export function lastingNode(path = process.env.PATH ?? "", exec = process.execPath): string {
  const real = (file: string) => {
    try {
      return realpathSync(file);
    } catch {
      return null;
    }
  };
  const windows = process.platform === "win32";
  const running = real(exec) ?? exec;
  const found = path
    .split(windows ? ";" : ":")
    .filter(Boolean)
    .map((dir) => join(dir, windows ? "node.exe" : "node"))
    .find((file) => !classifyPath(file).ephemeral && real(file) === running);
  return found ?? running;
}
