// The hooks module of the plugin that starts devcoach's MCP server. It paints the lesson card in
// devcoach's own colour (./paint.tsx, shared with the flavour that has no server), and learns
// which lesson format the user chose from the results of devcoach's own two tools.
//
// It is also devcoach's watchdog. The pacing hooks are calls on devcoach's MCP server (the
// plugin's hooks/hooks.json), and a server that did not start cannot say so: this module runs
// inside Claude Code, so it can. It says it once, when the session starts, with the reason the
// engine gives. It carries no pacing and decides nothing: the hooks stay where they are.
import type { Register } from "claude-code";

import { formatIn } from "./card";
import { LABEL, paintCards } from "./paint";

// devcoach's two tools whose results say which lesson format the user chose, as the plugin
// names its server (`plugin_devcoach_devcoach`) and as a plain MCP entry does (`devcoach`).
const FORMAT_TOOLS = /^mcp__(plugin_devcoach_devcoach|devcoach)__(log_lesson|get_briefing)$/;

// devcoach's server by its key in the plugin's .mcp.json; the engine knows the name it runs under.
const SERVER_KEY = "devcoach";
// A server still connecting after this long is left to the hooks' own wait: the session starts.
const WATCH_MS = 2000;

export const register: Register = (on) => {
  // The format of the last lesson saved or briefing read in this session. Until one arrives
  // (a shared lesson shown, a resumed session) the card gets the default paint.
  let format: string | null = null;

  // It only listens: the call runs as it would without this hook, also when the hook fails.
  on("tool.call", { tool: FORMAT_TOOLS }, async ($, e, next) => {
    const ran = await next(e);
    format = formatIn(ran.result) ?? format;
    return ran;
  }).catch(($, e, next) => next(e));

  // Only a server that FAILED is worth a word: one the user turned off, or a plugin flavour
  // that has no server at all, is as they want it.
  on("session.start", async ($, e, next) => {
    const started = await next(e);
    const joined = await Promise.race([
      $.mcp.connect(SERVER_KEY),
      $.clock.sleep(WATCH_MS).then(() => null),
    ]);
    if (joined && !joined.isConnected && joined.reason === "failed")
      $.ui.toast(`${LABEL} is not running. ${joined.message} Run /devcoach:doctor.`);
    return started;
  }).catch((_$, e, next) => next(e));

  paintCards(on, () => format);
};
