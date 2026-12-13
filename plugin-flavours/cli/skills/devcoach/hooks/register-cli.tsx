// The hooks module of the plugin's CLI flavour, which starts no MCP server: the agent runs
// `devcoach-cli api <operation>` in its shell. It paints the lesson card with the same drawing
// as the other flavour (./paint.tsx, laid beside this file when the plugin is built), and learns
// which lesson format the user chose where this setup shows it: in what the two commands that
// carry it print, `devcoach-cli api log_lesson` and `devcoach-cli api get_briefing`.
//
// It is no watchdog: there is no server here whose failure it could report. And it carries no
// pacing, like the other one: the hooks stay in hooks/hooks.json.
import type { Register } from "claude-code";

import { formatInAnswer } from "./card";
import { paintCards } from "./paint";

// The two commands whose answer names the lesson format, as the skill has the model type them.
const FORMAT_COMMANDS = /^\s*devcoach-cli api (log_lesson|get_briefing)\b/;

export const register: Register = (on) => {
  // The format of the last lesson saved or briefing read in this session. Until one arrives
  // (a shared lesson shown, a resumed session) the card gets the default paint.
  let format: string | null = null;

  // A shell command is the only call this setup makes, so the hook sits on Bash. It only
  // listens, and reads the answer of devcoach's own two commands alone: every command runs as
  // it would without this hook, also when the hook fails.
  on("tool.call", { tool: "Bash" }, async (_$, e, next) => {
    const ran = await next(e);
    if (FORMAT_COMMANDS.test(e.command)) {
      // Bash's record carries what the command printed as `stdout`.
      const printed = (ran.result as { stdout?: unknown } | undefined)?.stdout;
      format = formatInAnswer(printed) ?? format;
    }
    return ran;
  }).catch((_$, e, next) => next(e));

  paintCards(on, () => format);
};
