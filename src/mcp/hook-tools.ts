// The Stop and UserPromptSubmit hooks as tools of the running server. A client's hook entry of
// type `mcp_tool` calls them (the plugin's hooks/hooks.json) and reads the tool's text the way it
// reads a command hook's stdout: the ONE JSON object the hook contract expects, `{}` for nothing.
// What a hook decides, how its arguments are read and in which form a cue is handed back are all
// src/api/hooks.ts's, the same functions the `stop-hook` / `prompt-hook` processes print; this
// file only carries a decision over MCP. They are tools and not operations: the model must
// never call them, and no other transport has a use for them.
import { z } from "zod";
import { hookNamed, readHookArguments } from "../api/hooks";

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

/** What an `mcp_tool` entry sends: every value a string it substituted, or nothing at all. */
export const hookToolInput = z.object({
  session_id: z.string().nullish().describe(filledByHook),
  stop_hook_active: z.union([z.string(), z.boolean()]).nullish().describe(filledByHook),
  permission_mode: z.string().nullish().describe(filledByHook),
});

export const hookToolDescription = (tool: HookTool): string =>
  `Internal to devcoach: the client's ${tool.event} hook calls it. NEVER call this tool ` +
  "yourself; it is no part of any coaching flow and calling it disturbs the lesson pacing.";

/**
 * What the tool answers: the hook's JSON output as one line of text. Never an error, never a
 * throw: a decision that fails is the silent `{}`, as the process exits 0 with nothing printed.
 */
export function hookToolText(tool: HookTool, input: unknown): string {
  try {
    return JSON.stringify(hookNamed(tool.decision)?.(readHookArguments(input)) ?? {});
  } catch {
    return "{}";
  }
}
