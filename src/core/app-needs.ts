// What the user's own app needs from the Claude desktop app, and what to tell them when it is
// not there. The app (assets/app/index.html) reads devcoach as `host:devcoach`: a server of the
// desktop app's own config, or one of its extensions. A plugin's server in Claude Code is neither,
// so someone who installed the plugin alone gets "devcoach is not connected".
//
// The rule: the app uses the devcoach the user ALREADY has, the way they installed it. The plugin
// serves it with its own copy (plugin-server.ts), a `devcoach` command with that command, an npx
// setup through npx, the extension as it is. Never the step of another kind of install.
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import {
  claudeDesktopConfigPath,
  type DesktopDevcoach,
  type DesktopEntry,
  desktopEntryVersion,
  doubleRegistrationAdvice,
} from "./claude-desktop";
import { type ClaudePlugin, startsPlugin } from "./plugin-server";
import { type Channel, classifyPath } from "./runtime";

const RELEASES = "https://github.com/UltimaPhoenix/dev-coach/releases";
const RESTART = "Then restart the Claude desktop app.";
/** For someone who chose a setup with no server, and for anyone who fears a second one. */
const CLAUDE_CODE_STAYS =
  "Nothing changes in Claude Code: a setup with no MCP server there stays one.";
const ADD = "devcoach install --claude-desktop";
const UPDATE: Partial<Record<Channel, string>> = {
  homebrew: "run `brew upgrade devcoach`",
  "npm-global": "run `npm install -g devcoach`",
  scoop: "run `scoop update devcoach`",
};
const updateOf = (channel: Channel) => UPDATE[channel] ?? "update it the way you installed it";

export interface AppReadiness {
  /** The app would find devcoach, new enough, in the Claude desktop app. */
  ready: boolean;
  /** When it would not: what to say, in order. Commands and links go to the user as they are. */
  tell_the_user: string[];
  /** The command that connects it, for an agent with a shell to run on the user's yes. */
  connect: string | null;
}

/** What this machine has, as far as the app is concerned. */
export interface OnThisMachine {
  /** The `devcoach` a terminal runs. */
  command: DevcoachCommand | null;
  /** The Claude Code plugin the running devcoach is, and its folder. */
  plugin: (ClaudePlugin & { folder: string }) | null;
  /** devcoach's entry in the desktop app's config. */
  entry: DesktopEntry | null;
  /** A build of the `next` channel. */
  canary: boolean;
}

/** The step the app's own page names when it finds no devcoach: no path of this machine in it. */
export interface ConnectStep {
  where: "terminal" | "claude-code" | "extension";
  run: string;
}

/** The `devcoach` command a terminal on this machine runs. */
export interface DevcoachCommand {
  /** Where it is on the PATH. */
  path: string;
  /** Its version, when its package says it. */
  version: string | null;
  /** How it was installed, read from where the command leads. */
  channel: Channel;
}

/**
 * The app's tools `get_stats`, `get_settings`, `get_skill` and `save_course_document` arrived
 * after 2.13: an older devcoach in the desktop app answers, and half the app stays empty.
 */
export function olderThanTheApp(version: string): boolean {
  const [major = Number.NaN, minor = Number.NaN] = version.split(".").map(Number);
  return major < 2 || (major === 2 && minor < 14);
}

function commandAt(file: string): DevcoachCommand | null {
  try {
    if (!statSync(file).isFile()) return null;
    if (process.platform !== "win32") accessSync(file, constants.X_OK);
    return {
      path: file,
      version: desktopEntryVersion({ command: file, args: [] }),
      channel: classifyPath(realpathSync(file)).channel,
    };
  } catch {
    return null;
  }
}

/**
 * The first `devcoach` on `path`, as a terminal would find it, or null. A copy in npx's cache is
 * passed over: it is on the PATH only inside the process npx started, and gone after a clean.
 */
export function devcoachCommand(path = process.env.PATH ?? ""): DevcoachCommand | null {
  const windows = process.platform === "win32";
  const names = windows ? ["devcoach.cmd", "devcoach.exe"] : ["devcoach"];
  const inNpxCache = (where: string) => classifyPath(where).channel === "npx";
  for (const dir of path.split(windows ? ";" : ":")) {
    if (!dir || inNpxCache(join(dir, "/"))) continue;
    for (const name of names) {
      const found = commandAt(join(dir, name));
      if (found && found.channel !== "npx") return found;
    }
  }
  return null;
}

const npxAdd = (canary: boolean) =>
  `npx -y ${canary ? "devcoach@next" : "devcoach"} install --claude-desktop`;
/** What a plugin's user types in Claude Code: `/devcoach:app connect` (dev-coach#268). */
const pluginAdd = (plugin: ClaudePlugin) => `/${plugin.id.split("@")[0]}:app connect`;

/** How devcoach gets into the desktop app here, or got there, in one step for the app's page. */
export function connectStep(found: DesktopDevcoach, here: OnThisMachine): ConnectStep {
  const { command, plugin, canary } = here;
  // an entry with nothing behind it says nothing about the way to connect
  const entry = found.presence === "entry" ? here.entry : null;
  if (found.presence === "extension" || found.presence === "both")
    return { where: "extension", run: "" };
  const viaPlugin = entry ? startsPlugin(entry) : !command;
  if (plugin && viaPlugin) return { where: "claude-code", run: pluginAdd(plugin) };
  const viaCommand = entry ? entry.command !== "npx" : command !== null;
  return { where: "terminal", run: viaCommand ? ADD : npxAdd(canary) };
}

/** A path as one word of a shell command, whatever is in it. */
const quoted = (path: string) =>
  process.platform === "win32" ? `"${path}"` : `'${path.replaceAll("'", String.raw`'\''`)}'`;

/** Connecting the devcoach this machine has: what to say, and the command that does it. */
function connecting(here: OnThisMachine): Pick<AppReadiness, "tell_the_user" | "connect"> {
  const { command, plugin, canary } = here;
  if (command?.version && olderThanTheApp(command.version)) {
    return {
      tell_the_user: [
        `Your \`devcoach\` command can serve the app, but it is version ${command.version}, from ` +
          `before it: ${updateOf(command.channel)} first, then \`${ADD}\`.`,
      ],
      connect: null,
    };
  }
  // dev-coach#268
  if (!command && plugin) {
    return {
      tell_the_user: [
        "The devcoach of your Claude Code plugin can serve the app. Nothing is downloaded or " +
          "installed: the Claude desktop app gets an entry that starts the plugin's own copy, " +
          "and follows its updates.",
        `I can connect it now, on your yes. Later: \`${pluginAdd(plugin)}\` in Claude Code.`,
      ],
      connect: `node ${quoted(join(plugin.folder, "dist", "bin.js"))} install --claude-desktop`,
    };
  }
  const run = command ? ADD : npxAdd(canary);
  return {
    tell_the_user: [
      `${command ? "Your `devcoach` command" : "The devcoach you start with npx"} can serve the ` +
        `app: run \`${run}\` in a terminal, or say yes and I run it.`,
    ],
    connect: run,
  };
}

/** Which install an entry of the desktop app starts, for the way to update it. */
function channelOf(entry: DesktopEntry | null): Channel {
  const file = [...(entry?.args ?? []), entry?.command ?? ""].find(isAbsolute);
  try {
    return file ? classifyPath(realpathSync(file)).channel : "unknown";
  } catch {
    return "unknown";
  }
}

/**
 * Whether the app would work with what the Claude desktop app has (`found`), and what to do when
 * it would not, with what is on this machine (`here`).
 */
export function appReadiness(found: DesktopDevcoach, here: OnThisMachine): AppReadiness {
  const not = (tell_the_user: string[], connect: string | null = null): AppReadiness => ({
    ready: false,
    tell_the_user,
    connect,
  });
  if (found.presence === "no_claude_desktop") {
    return not([
      "The Claude desktop app was not found on this computer. The devcoach app is installed " +
        "from it and runs inside it.",
      "Install the Claude desktop app and open it once. Then ask me again: the devcoach you " +
        "already have can serve the app.",
    ]);
  }
  if (found.presence === "missing") {
    const { tell_the_user, connect } = connecting(here);
    return not(
      [
        "The Claude desktop app on this computer has no devcoach: the app would open and say that " +
          "devcoach is not connected. devcoach in Claude Code does not count, the app cannot " +
          "reach it there.",
        ...tell_the_user,
        CLAUDE_CODE_STAYS,
        RESTART,
      ],
      connect,
    );
  }
  if (found.presence === "both") return not(doubleRegistrationAdvice(claudeDesktopConfigPath()));
  if (found.version && olderThanTheApp(found.version)) {
    const page = `${RELEASES}/${here.canary ? "tag/next" : "latest"}`;
    return not([
      `devcoach in the Claude desktop app is version ${found.version}, from before this app: ` +
        "its counts, its settings and its course form would not work.",
      found.presence === "extension"
        ? `Install the current extension over it: download the file that ends in .mcpb from ${page} and double-click it.`
        : `It is the \`devcoach\` command it starts: ${updateOf(channelOf(here.entry))}.`,
      RESTART,
    ]);
  }
  return { ready: true, tell_the_user: [], connect: null };
}
