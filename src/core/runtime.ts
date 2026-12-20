// Where is this devcoach running from, and on which Node? One answer, used by the MCP server's
// startup line (a host's log is often the only thing a user can send), by `devcoach doctor` and
// by `devcoach install` when it decides which command a host should start.
//
// Pure: every input (path, platform, home, env) is a parameter with a process default, so the
// table below is testable for macOS, Linux and Windows from any OS.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { VERSION } from "../version";

/** How this devcoach was installed — read from where its entry script lives. */
export type Channel =
  | "claude-plugin"
  /** The same plugin folder installed by Codex CLI: `~/.codex/plugins/cache/…`. */
  | "codex-plugin"
  | "gemini-extension"
  | "claude-desktop-extension"
  | "npx"
  | "homebrew"
  | "npm-global"
  /** `scoop install devcoach` — `scoop\apps\devcoach\<version>\`, reached through `current`. */
  | "scoop"
  /** install.ps1's layout: `%LOCALAPPDATA%\devcoach\app\` next to a private `node\`. */
  | "windows-installer"
  | "source"
  | "unknown";

/** What provides a Node: a version manager, Homebrew, or a system / installer copy. */
export type NodeManager =
  | "nvm"
  | "nvm-windows"
  | "fnm"
  | "volta"
  | "asdf"
  | "mise"
  | "n"
  | "homebrew"
  | "scoop"
  /** The private Node install.ps1 puts in `%LOCALAPPDATA%\devcoach\node\`. */
  | "bundled"
  | "system"
  | "unknown";

export interface PathClass {
  channel: Channel;
  /** The version manager whose per-version directory holds this path, if any. */
  manager: NodeManager | null;
  /** That Node version, e.g. "v26.5.0" — the path disappears with it. */
  boundTo: string | null;
  /** Gone after a cache clean (npx) or when the shell that created it exits (fnm multishells). */
  ephemeral: boolean;
}

export const MIN_NODE_MAJOR = 24;

/** Forward slashes everywhere; Windows paths are also case-insensitive, so lower-case them. */
export function normalizePath(path: string, platform: NodeJS.Platform = process.platform): string {
  const forward = path.replace(/\\/g, "/");
  return platform === "win32" ? forward.toLowerCase() : forward;
}

// [manager, pattern] — the captured group is the Node version the directory belongs to.
// Order matters: the first match wins.
const VERSIONED_NODE_DIRS: [NodeManager, RegExp][] = [
  ["nvm", /\/\.nvm\/versions\/node\/(v?[\d.]+[^/]*)\//],
  ["nvm-windows", /\/appdata\/roaming\/nvm\/(v?[\d.]+[^/]*)\//],
  ["fnm", /\/fnm\/node-versions\/(v?[\d.]+[^/]*)\//],
  ["volta", /\/\.volta\/tools\/image\/node\/(v?[\d.]+[^/]*)\//],
  ["volta", /\/volta\/tools\/image\/node\/(v?[\d.]+[^/]*)\//],
  ["asdf", /\/\.asdf\/installs\/nodejs\/(v?[\d.]+[^/]*)\//],
  ["mise", /\/mise\/installs\/node\/(v?[\d.]+[^/]*)\//],
  ["n", /\/n\/versions\/node\/(v?[\d.]+[^/]*)\//],
];

function versionedDir(p: string): { manager: NodeManager; boundTo: string } | null {
  for (const [manager, pattern] of VERSIONED_NODE_DIRS) {
    const m = pattern.exec(p);
    if (m?.[1]) return { manager, boundTo: m[1].startsWith("v") ? m[1] : `v${m[1]}` };
  }
  return null;
}

const PLUGIN_CACHE = /\/plugins\/cache\/[^/]+\/[^/]+\/[^/]+\/dist\/[^/]+\.js$/;

function channelOf(p: string): Channel {
  const lower = p.toLowerCase();
  // A plugin holds its own bundle: <plugins root>/cache/<marketplace>/<plugin>/<version>/dist/.
  // Codex CLI installs the same folder under its own home; Claude Code's root follows
  // CLAUDE_CONFIG_DIR, so the folder's shape decides, not the name `.claude`.
  if (lower.includes("/.codex/plugins/cache/")) return "codex-plugin";
  if (lower.includes("/.claude/plugins/") || PLUGIN_CACHE.test(lower)) return "claude-plugin";
  // The Gemini CLI extension, installed as a copy that holds the bundle.
  if (lower.includes("/.gemini/extensions/")) return "gemini-extension";
  if (lower.includes("/claude extensions/")) return "claude-desktop-extension";
  if (lower.includes("/_npx/")) return "npx";
  if (lower.includes("/cellar/devcoach/")) return "homebrew";
  if (lower.includes("/scoop/apps/devcoach/")) return "scoop";
  if (lower.includes("/devcoach/app/dist/")) return "windows-installer";
  if (lower.includes("/node_modules/devcoach/")) return "npm-global";
  if (/\/(src\/core\/runtime\.ts|src\/bin\.ts|dist\/[^/]+\.js)$/.test(lower)) return "source";
  return "unknown";
}

/** Classify where a devcoach entry script (or any file of an install) lives. */
export function classifyPath(
  path: string,
  platform: NodeJS.Platform = process.platform,
): PathClass {
  const p = normalizePath(path, platform);
  const versioned = versionedDir(p);
  const lower = p.toLowerCase();
  return {
    channel: channelOf(p),
    manager: versioned?.manager ?? (lower.includes("/fnm_multishells/") ? "fnm" : null),
    boundTo: versioned?.boundTo ?? null,
    ephemeral: lower.includes("/_npx/") || lower.includes("/fnm_multishells/"),
  };
}

/** Which manager provides a Node binary, from its path. */
export function nodeManagerOf(
  execPath: string,
  platform: NodeJS.Platform = process.platform,
): NodeManager {
  const p = normalizePath(execPath, platform);
  const lower = p.toLowerCase();
  const versioned = versionedDir(p);
  if (versioned) return versioned.manager;
  if (lower.includes("/fnm_multishells/")) return "fnm";
  if (lower.includes("/.volta/") || lower.includes("/volta/")) return "volta";
  if (lower.includes("/scoop/apps/nodejs")) return "scoop";
  if (lower.includes("/devcoach/node/")) return "bundled";
  if (
    lower.includes("/cellar/node") ||
    lower.includes("/opt/homebrew/") ||
    lower.includes("/linuxbrew/") ||
    lower.startsWith("/usr/local/opt/node")
  )
    return "homebrew";
  if (
    lower.startsWith("/usr/bin/") ||
    lower.startsWith("/usr/local/bin/") ||
    lower.includes("/program files/nodejs/") ||
    lower.startsWith("/snap/")
  )
    return "system";
  return "unknown";
}

/** The Node requirement as a sentence, or null when `version` is new enough. */
export function nodeProblem(version: string): string | null {
  const major = Number.parseInt(version.split(".")[0] ?? "0", 10);
  if (major >= MIN_NODE_MAJOR) return null;
  return `devcoach ${VERSION} needs Node ${MIN_NODE_MAJOR} or newer (it uses the built-in node:sqlite); this is Node ${version}`;
}

/** A path for a log the user may share: the home directory shown as `~` / `%USERPROFILE%`. */
export function displayPath(
  path: string,
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  if (!home) return path;
  const sep = platform === "win32" ? "\\" : "/";
  const token = platform === "win32" ? "%USERPROFILE%" : "~";
  if (platform === "win32") {
    if (path.toLowerCase() === home.toLowerCase()) return token;
    if (path.toLowerCase().startsWith(`${home.toLowerCase()}${sep}`))
      return token + path.slice(home.length);
    return path;
  }
  if (path === home) return token;
  return path.startsWith(`${home}${sep}`) ? token + path.slice(home.length) : path;
}

const REGEX_SYNTAX = /[.*+?^${}()|[\]\\]/g;

/**
 * Every mention of the home folder in a line of text, written as `displayPath` writes one path:
 * `~` (macOS, Linux) or `%USERPROFILE%` (Windows). For text that carries paths among other words
 * — a line of doctor's report, an error quoted from a log — where there is no single path to
 * hand to `displayPath`. The home folder holds the user's name, and such a line can go further
 * than the terminal (a diagnosis the agent makes reaches its model).
 *
 * Only the home folder itself is shortened: a longer name that starts like it (`/Users/ann` in
 * `/Users/anna`) and the same words deeper in another path (`/Volumes/b/Users/ann`) are left as
 * they are. On Windows the match ignores case and takes either separator, doubled or not
 * (`C:/Users/Ann`, `c:\\users\\ann` in a quoted command).
 */
export function shortenHome(
  text: string,
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  const win = platform === "win32";
  const folder = withoutClosingSeparators(home);
  // no home, or the root itself: there is nothing to tell from the rest of a path
  if (!folder || (win && /^[a-z]:$/i.test(folder))) return text;
  const names = folder
    .split(win ? /[\\/]+/ : "/")
    .map((name) => name.replace(REGEX_SYNTAX, String.raw`\$&`));
  // what a folder's name is made of: the home folder ends where none of these follows
  const NAME = String.raw`\p{L}\p{N}_.\-`;
  const separator = win ? String.raw`[\\/]+` : "/";
  const pattern = new RegExp(
    String.raw`(?<![${NAME}\\/~%])${names.join(separator)}(?![${NAME}])`,
    win ? "giu" : "gu",
  );
  return text.replace(pattern, win ? "%USERPROFILE%" : "~");
}

/** A path without the separators that close it: `/Users/ann/` is the folder `/Users/ann`. */
function withoutClosingSeparators(path: string): string {
  let end = path.length;
  while (end > 0 && (path[end - 1] === "/" || path[end - 1] === "\\")) end--;
  return path.slice(0, end);
}

export interface RuntimeInfo {
  version: string;
  node: string;
  execPath: string;
  nodeManager: NodeManager;
  /** The running devcoach's package directory (or its code file outside a package). */
  entry: string;
  where: PathClass;
}

export interface RuntimeInputs {
  /** The file this code runs from — defaults to this module, symlinks resolved. */
  codePath?: string;
  execPath?: string;
  nodeVersion?: string;
  platform?: NodeJS.Platform;
}

function real(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Where devcoach runs from is the file this module was loaded from, not `process.argv[1]` (a
 * shim, a symlink or a wrapper may stand there): `<package>/dist/<chunk>.js` once bundled,
 * `src/core/runtime.ts` from source — and its package directory is what a reader wants to see.
 */
export function describeRuntime(inputs: RuntimeInputs = {}): RuntimeInfo {
  const platform = inputs.platform ?? process.platform;
  const execPath = inputs.execPath ?? process.execPath;
  const code = inputs.codePath ?? real(fileURLToPath(import.meta.url));
  const root = /^(.*)[/\\](?:dist[/\\][^/\\]+\.js|src[/\\]core[/\\]runtime\.ts)$/.exec(code)?.[1];
  return {
    version: VERSION,
    node: inputs.nodeVersion ?? process.versions.node,
    execPath,
    nodeManager: nodeManagerOf(execPath, platform),
    entry: root ?? code,
    where: classifyPath(code, platform),
  };
}

/** How a user checks this install's wiring, and where they type it. */
export interface DoctorHint {
  command: string;
  /** A shell, or the Claude Code prompt (the plugin's own command). */
  where: "terminal" | "claude-code";
}

/**
 * The one diagnostic a page can point at for this install: a plugin has its own `:doctor`
 * (`plugin` is its name, `devcoach` or `devcoach-cli`), an install with a `devcoach` command has
 * that, and every other channel (npx, the Desktop extension, Gemini, Codex, a checkout) goes
 * through npx.
 */
export function doctorHint(channel: Channel, plugin = "devcoach"): DoctorHint {
  if (channel === "claude-plugin") return { command: `/${plugin}:doctor`, where: "claude-code" };
  return {
    command: `${HAS_COMMAND.has(channel) ? "devcoach" : "npx -y devcoach"} doctor`,
    where: "terminal",
  };
}

/** The installs that put a `devcoach` command on the PATH; every other one is reached with npx. */
const HAS_COMMAND: ReadonlySet<Channel> = new Set<Channel>([
  "homebrew",
  "npm-global",
  "scoop",
  "windows-installer",
]);

/** True for an install that put a `devcoach` command on the PATH. */
export function hasCommand(channel: Channel): boolean {
  return HAS_COMMAND.has(channel);
}

/** What a user of this install types in a terminal to start the dashboard and see it. */
export function dashboardCommand(channel: Channel): string {
  return `${HAS_COMMAND.has(channel) ? "devcoach" : "npx -y devcoach"} ui --open`;
}

/** `npm-global, bound to Node v26.5.0 (nvm)` — the install, and what it depends on. */
export function describeWhere(where: PathClass): string {
  const parts: string[] = [where.channel];
  if (where.boundTo) parts.push(`bound to Node ${where.boundTo} (${where.manager})`);
  if (where.ephemeral) parts.push("temporary location");
  return parts.join(", ");
}

/**
 * The line a server writes to stderr when it starts — what every host keeps in its MCP log.
 * `extra` carries what only the caller knows (the data directory, the schema).
 */
export function runtimeLine(
  subcommand: string,
  info: RuntimeInfo,
  extra: string[] = [],
  home: string = homedir(),
  platform: NodeJS.Platform = process.platform,
): string {
  const show = (p: string) => displayPath(p, home, platform);
  return [
    `devcoach ${info.version} ${subcommand}`,
    `node ${info.node} via ${info.nodeManager} (${show(info.execPath)})`,
    `${describeWhere(info.where)} (${show(info.entry)})`,
    ...extra,
  ].join(" · ");
}
