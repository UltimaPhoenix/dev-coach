// What the user's own app needs from the Claude desktop app, and what to tell them when it is
// not there. The app (assets/app/index.html) reads devcoach as `host:devcoach`: a local MCP server
// of the Claude desktop app. A plugin's server in Claude Code is not one, so someone who installed
// the plugin alone has nothing there, and the app opens to "devcoach is not connected".
import {
  claudeDesktopConfigPath,
  type DesktopDevcoach,
  doubleRegistrationAdvice,
} from "./claude-desktop";
import { type Channel, hasCommand } from "./runtime";

const RELEASES = "https://github.com/UltimaPhoenix/dev-coach/releases";
const DOCS = "https://ultimaphoenix.github.io/dev-coach";
const RESTART = "Then restart the Claude desktop app.";
/** For someone who chose a setup with no server, and for anyone who fears a second one. */
const CLAUDE_CODE_STAYS =
  "Nothing changes in Claude Code: a setup with no MCP server there stays one.";

export interface AppReadiness {
  /** The app would find devcoach, new enough, in the Claude desktop app. */
  ready: boolean;
  /** When it would not: what to say, in order. Commands and links go to the user as they are. */
  tell_the_user: string[];
}

/**
 * The app's tools `get_stats`, `get_settings`, `get_skill` and `save_course_document` arrived
 * after 2.13: an older devcoach in the desktop app answers, and half the app stays empty.
 */
export function olderThanTheApp(version: string): boolean {
  const [major = Number.NaN, minor = Number.NaN] = version.split(".").map(Number);
  return major < 2 || (major === 2 && minor < 14);
}

/** Where this channel's `.mcpb` is: a canary's is on the rolling prerelease. */
const extensionPage = (canary: boolean) => `${RELEASES}/${canary ? "tag/next" : "latest"}`;

/** The one way to add devcoach that suits this install, then where both ways are explained. */
function howToAdd(channel: Channel, canary: boolean): string[] {
  return [
    hasCommand(channel)
      ? "Add it: run `devcoach install --claude-desktop` in a terminal."
      : `Add it: download the file that ends in .mcpb from ${extensionPage(canary)} and ` +
        "double-click it. That is the devcoach extension, and it needs nothing else installed.",
    CLAUDE_CODE_STAYS,
    RESTART,
    `Both ways, step by step: ${DOCS}${canary ? "/next" : ""}/install/claude-desktop`,
  ];
}

/**
 * Whether the app would work with what the Claude desktop app has (`found`), for a devcoach that
 * runs from `channel`. `canary` is true for a build of the `next` channel.
 */
export function appReadiness(
  found: DesktopDevcoach,
  channel: Channel,
  canary: boolean,
): AppReadiness {
  const not = (...tell_the_user: string[]): AppReadiness => ({ ready: false, tell_the_user });
  if (found.presence === "no_claude_desktop") {
    return not(
      "The Claude desktop app was not found on this computer. The devcoach app is installed " +
        "from it and runs inside it.",
      "Install the Claude desktop app, open it once, then add devcoach to it.",
      ...howToAdd(channel, canary),
    );
  }
  if (found.presence === "missing") {
    return not(
      "devcoach is not in the Claude desktop app on this computer: the app would open and say " +
        "that devcoach is not connected. devcoach in Claude Code does not count, the app cannot " +
        "reach it.",
      ...howToAdd(channel, canary),
    );
  }
  if (found.presence === "both") return not(...doubleRegistrationAdvice(claudeDesktopConfigPath()));
  if (found.version && olderThanTheApp(found.version)) {
    return not(
      `devcoach in the Claude desktop app is version ${found.version}, from before this app: ` +
        "its counts, its settings and its course form would not work.",
      found.presence === "extension"
        ? `Install the current extension over it: download the file that ends in .mcpb from ${extensionPage(canary)} and double-click it.`
        : "Update the `devcoach` command it starts: `brew upgrade devcoach`, " +
            "`npm install -g devcoach` or `scoop update devcoach`.",
      RESTART,
    );
  }
  return { ready: true, tell_the_user: [] };
}
