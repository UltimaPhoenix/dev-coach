// The Stop and UserPromptSubmit hooks as tools of the running server. A client's hook entry of
// type `mcp_tool` calls them (the plugin's hooks/hooks.json) and reads the tool's text the way it
// reads a command hook's stdout: the ONE JSON object the hook contract expects, `{}` for nothing.
// What a hook decides is src/api/hooks.ts's, the same functions the `stop-hook` / `prompt-hook`
// processes print; this file only carries a decision over MCP. They are tools and not operations:
// the model must never call them, and no other transport has a use for them.
//
// ── Seams to the base (delete on rebase, see each) ──────────────────────────────────────────
// 1. `hookArguments`: an `mcp_tool` entry substitutes every `${path}` of its `input` AS A STRING.
//    The base is adding its own reader for string hook arguments: use that one and delete this.
// 2. `asAddedContext`: Claude Code's Stop cue as `hookSpecificOutput.additionalContext`, which
//    continues the turn without the hook-error notice `decision: "block"` draws (Claude Code
//    2.1.163 and later). The base is making the cue's delivery a per-client choice in
//    `decideStop`: when it answers this shape itself, delete the function and its one call.
import { z } from "zod";
import { type HookOutput, type HookPayload, hookNamed } from "../api/hooks";

/** The names an `mcp_tool` hook entry calls, and the decision each carries (by its hook name). */
export const HOOK_TOOLS = [
  {
    name: "hook_stop",
    title: "Internal: Stop hook",
    event: "Stop",
    decision: "stop-hook",
  },
  {
    name: "hook_prompt",
    title: "Internal: prompt hook",
    event: "UserPromptSubmit",
    decision: "prompt-hook",
  },
] as const;

export type HookTool = (typeof HOOK_TOOLS)[number];

/** Registered only where a hook entry calls them: the plugin's .mcp.json sets this variable. */
export const hookToolsEnabled = (): boolean => process.env.DEVCOACH_HOOK_TOOLS === "1";

const filledByHook = "Filled by the client's hook entry, never by the model";

export const hookToolInput = z.object({
  session_id: z.string().nullish().describe(filledByHook),
  stop_hook_active: z.union([z.string(), z.boolean()]).nullish().describe(filledByHook),
  permission_mode: z.string().nullish().describe(filledByHook),
});

export type HookToolInput = z.infer<typeof hookToolInput>;

export const hookToolDescription = (tool: HookTool): string =>
  `Internal to devcoach: the client's ${tool.event} hook calls it. NEVER call this tool ` +
  "yourself; it is no part of any coaching flow and calling it disturbs the lesson pacing.";

const UNFILLED = /^\$\{[^}]*\}$/;

/** A substituted value, or null when the event did not carry it (empty, or the placeholder left as it was). */
function filled(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text === "" || UNFILLED.test(text) ? null : text;
}

/** Seam 1. The hook's arguments as the payload a decision takes; anything odd reads as a fresh stop. */
export function hookArguments(raw: HookToolInput | null | undefined): HookPayload {
  const active = raw?.stop_hook_active;
  return {
    stop_hook_active: active === true || filled(active) === "true",
    permission_mode: filled(raw?.permission_mode),
    session_id: filled(raw?.session_id),
  };
}

/** Seam 2. A Stop block as the Stop event's added context: same words, no hook-error notice. */
export function asAddedContext(output: HookOutput | null): object | null {
  if (!output || !("decision" in output)) return output;
  return { hookSpecificOutput: { hookEventName: "Stop", additionalContext: output.reason } };
}

/**
 * What the tool answers: the hook's JSON output as one line of text. Never an error, never a
 * throw: a decision that fails is the silent `{}`, as the process exits 0 with nothing printed.
 */
export function hookToolText(tool: HookTool, raw: HookToolInput | null | undefined): string {
  try {
    const decide = hookNamed(tool.decision);
    const output = decide ? decide(hookArguments(raw)) : null;
    return JSON.stringify((tool.event === "Stop" ? asAddedContext(output) : output) ?? {});
  } catch {
    return "{}";
  }
}
