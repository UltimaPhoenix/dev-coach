// What only the full-CLI setup needs from `install`, `uninstall` and `doctor`: the command the
// agent's shell must find, and the one permission rule that lets Claude Code run it unasked.
// No file is read or written here — install.ts owns every config file; these are the decisions.
import { spawnSync } from "node:child_process";
import { classifyPath } from "../core/runtime";
import type { Finding } from "./mcp-command";

/**
 * The narrowest Claude Code rule that covers the setup: `devcoach api` and whatever follows it,
 * and no other devcoach command (`devcoach uninstall --data --yes` stays a question). The space
 * before `*` is part of the rule: it is what keeps `devcoach apix` out.
 */
export const API_PERMISSION_RULE = "Bash(devcoach api *)";

/** The command of the plugin's CLI flavour: its own name, so no other devcoach answers for it. */
export const CLI_PLUGIN_COMMAND = "devcoach-cli";

/** The same rule for a command that goes by another name (`Bash(devcoach-cli api *)`). */
export const apiPermissionRule = (command: string): string => `Bash(${command} api *)`;

/** Rules a user may already have that allow the same calls: nothing to add beside one of them. */
const coveringRules = (command: string): Set<string> =>
  new Set([
    apiPermissionRule(command),
    `Bash(${command} api:*)`,
    `Bash(${command} *)`,
    `Bash(${command}:*)`,
    "Bash(*)",
    "Bash",
  ]);

interface PermissionSettings {
  permissions?: { allow?: unknown; [k: string]: unknown };
  [k: string]: unknown;
}

const allowList = (settings: PermissionSettings): string[] => {
  const allow = settings.permissions?.allow;
  return Array.isArray(allow) ? allow.filter((r): r is string => typeof r === "string") : [];
};

/** The rule in `settings` that already lets Claude Code run `<command> api`, or null. */
export function apiPermissionIn(settings: PermissionSettings, command = "devcoach"): string | null {
  const covering = coveringRules(command);
  return allowList(settings).find((rule) => covering.has(rule)) ?? null;
}

/** Add the rule for `command` to `settings.permissions.allow`; every other rule and key stays. */
export function addApiPermission(settings: PermissionSettings, command = "devcoach"): void {
  const permissions = settings.permissions ?? {};
  permissions.allow = [...allowList(settings), apiPermissionRule(command)];
  settings.permissions = permissions;
}

/**
 * Take the rule for `command` out — the exact one devcoach adds, never a wider one the user wrote.
 * True when it was there. An `allow` list or a `permissions` block left empty goes with it.
 */
export function removeApiPermission(settings: PermissionSettings, command = "devcoach"): boolean {
  const before = allowList(settings);
  const after = before.filter((rule) => rule !== apiPermissionRule(command));
  if (after.length === before.length || !settings.permissions) return false;
  if (after.length) settings.permissions.allow = after;
  else delete settings.permissions.allow;
  if (Object.keys(settings.permissions).length === 0) delete settings.permissions;
  return true;
}

/** True when `command api --help` runs: the devcoach found there has the `api` command. */
function hasApiCommand(command: string): boolean {
  const run = spawnSync(command, ["api", "--help"], {
    encoding: "utf8",
    timeout: 5000,
    shell: process.platform === "win32" && /\.(cmd|bat)$/i.test(command),
  });
  return run.status === 0;
}

export interface ShellCommandCheck {
  /** The agent's shell can run `devcoach api`. */
  ok: boolean;
  findings: Finding[];
}

/**
 * Whether the agent's shell can run `devcoach api`: in this setup the model types the bare name,
 * so it must be on the PATH (`hit`, as `resolveCommand("devcoach")` finds it), somewhere that
 * lasts, and new enough to have the command — an older devcoach earlier on the PATH answers
 * "unknown command" to every call, and nothing else would say why.
 */
export function checkShellCommand(
  hit: string | null,
  probe: (command: string) => boolean = hasApiCommand,
): ShellCommandCheck {
  if (!hit) {
    return {
      ok: false,
      findings: [
        {
          level: "bad",
          text:
            "`devcoach` is not on this shell's PATH — in the CLI setup the agent runs " +
            "`devcoach api …` in its shell. Install it (npm install -g devcoach, or Homebrew), " +
            "then run `devcoach install --transport cli`",
        },
      ],
    };
  }
  if (/[\\/]_npx[\\/]/.test(hit)) {
    return {
      ok: false,
      findings: [
        {
          level: "bad",
          text:
            `\`devcoach\` resolves to npx's cache (${hit}), which the agent's shell will not ` +
            "have — install it (npm install -g devcoach, or Homebrew), then run " +
            "`devcoach install --transport cli`",
        },
      ],
    };
  }
  if (!probe(hit)) {
    return {
      ok: false,
      findings: [
        {
          level: "bad",
          text:
            `the \`devcoach\` on this shell's PATH (${hit}) has no \`api\` command — it is older ` +
            "than this one, and it is the one the agent's shell runs. Upgrade it, or put this " +
            "one first on the PATH",
        },
      ],
    };
  }
  const findings: Finding[] = [
    { level: "ok", text: `the agent's shell finds \`devcoach\`: ${hit}` },
  ];
  if (classifyPath(hit).ephemeral) {
    findings.push({
      level: "warn",
      text: "it lives in a per-shell directory (fnm): a shell without that setup will not find it",
    });
  }
  return { ok: true, findings };
}
