// What the user's own app needs from the Claude desktop app, and what to tell them when it is
// not there. The app (assets/app/index.html) reads devcoach as `host:devcoach`: a local MCP server
// of the Claude desktop app. A plugin's server in Claude Code is not one, so someone who installed
// the plugin alone has nothing there, and the app opens to "devcoach is not connected".
//
// The way in is ONE command in a terminal, `devcoach install --claude-desktop`, spelled for this
// machine: the `devcoach` it already has, else npx. Never the `.mcpb`: the release's file did not
// install in Claude Desktop ("Invalid comment length"), and a command needs no download.
import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  claudeDesktopConfigPath,
  type DesktopDevcoach,
  desktopEntryVersion,
  doubleRegistrationAdvice,
} from "./claude-desktop";
import { type Channel, classifyPath } from "./runtime";

const RESTART = "Then restart the Claude desktop app.";
/** For someone who chose a setup with no server, and for anyone who fears a second one. */
const CLAUDE_CODE_STAYS =
  "Nothing changes in Claude Code: a setup with no MCP server there stays one.";
const ADD = "devcoach install --claude-desktop";
const UPDATE: Partial<Record<Channel, string>> = {
  homebrew: "`brew upgrade devcoach`",
  "npm-global": "`npm install -g devcoach`",
  scoop: "`scoop update devcoach`",
};
const UPDATE_ANY = "`brew upgrade devcoach`, `npm install -g devcoach` or `scoop update devcoach`";

export interface AppReadiness {
  /** The app would find devcoach, new enough, in the Claude desktop app. */
  ready: boolean;
  /** When it would not: what to say, in order. Commands and links go to the user as they are. */
  tell_the_user: string[];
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

/**
 * The one way to add devcoach to the Claude desktop app on this machine: the `devcoach` command
 * it has (brought up to the app first when it is older), else npx, which needs nothing installed
 * but Node. `canary` asks npx for the `next` channel, the one the running devcoach is from.
 */
function howToAdd(command: DevcoachCommand | null, canary: boolean): string[] {
  if (!command) {
    const npx = `npx -y ${canary ? "devcoach@next" : "devcoach"}`;
    return [`Add it: run \`${npx} install --claude-desktop\` in a terminal.`];
  }
  if (command.version && olderThanTheApp(command.version)) {
    return [
      `Your \`devcoach\` command is version ${command.version}, from before this app: update it ` +
        `first with ${UPDATE[command.channel] ?? UPDATE_ANY}.`,
      `Then add it: run \`${ADD}\` in a terminal.`,
    ];
  }
  return [`Add it: run \`${ADD}\` in a terminal.`];
}

/**
 * Whether the app would work with what the Claude desktop app has (`found`), and what to tell the
 * user when it would not. `command` is the `devcoach` a terminal runs on this machine, or null;
 * `canary` is true for a build of the `next` channel.
 */
export function appReadiness(
  found: DesktopDevcoach,
  command: DevcoachCommand | null,
  canary: boolean,
): AppReadiness {
  const not = (...tell_the_user: string[]): AppReadiness => ({ ready: false, tell_the_user });
  if (found.presence === "no_claude_desktop") {
    return not(
      "The Claude desktop app was not found on this computer. The devcoach app is installed " +
        "from it and runs inside it.",
      "Install the Claude desktop app, open it once, then add devcoach to it.",
      ...howToAdd(command, canary),
      CLAUDE_CODE_STAYS,
      RESTART,
    );
  }
  if (found.presence === "missing") {
    return not(
      "devcoach is not in the Claude desktop app on this computer: the app would open and say " +
        "that devcoach is not connected. devcoach in Claude Code does not count, the app cannot " +
        "reach it.",
      ...howToAdd(command, canary),
      CLAUDE_CODE_STAYS,
      RESTART,
    );
  }
  if (found.presence === "both") return not(...doubleRegistrationAdvice(claudeDesktopConfigPath()));
  if (found.version && olderThanTheApp(found.version)) {
    const old =
      `devcoach in the Claude desktop app is version ${found.version}, from before this app: ` +
      "its counts, its settings and its course form would not work.";
    if (found.presence === "extension") {
      return not(
        old,
        "Remove the devcoach extension in the Claude desktop app's settings (Extensions).",
        ...howToAdd(command, canary),
        RESTART,
      );
    }
    return not(old, `Update the \`devcoach\` command it starts: ${UPDATE_ANY}.`, RESTART);
  }
  return { ready: true, tell_the_user: [] };
}
