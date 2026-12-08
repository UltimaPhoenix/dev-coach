// Agent hooks as processes (stop-hook, prompt-hook, their gemini-/codex- variants, and the
// legacy onboard-hook/lesson-ready): read the payload the agent pipes on stdin, hand it to the
// decision (src/api/hooks.ts), print what the decision hands back, exit 0. Nothing is decided
// here. Kept in a module of its own — hooks run on EVERY agent stop, so src/bin.ts loads this
// lean chunk (node built-ins + core + the decisions) instead of the full CLI bundle
// (Commander/zod/MCP SDK/Hono). Keep it that way: no import beyond ../api/hooks.
import { fstatSync, readFileSync } from "node:fs";
import {
  decideLessonReady,
  decideOnboard,
  decidePrompt,
  decideStop,
  EMPTY_PAYLOAD,
  type HookClient,
  type HookOutput,
  type HookPayload,
  hookNamed,
  parseHookPayload,
} from "../api/hooks";

export type { HookClient, HookPayload } from "../api/hooks";

/**
 * Read the hook payload from stdin, but only when it is actually piped (Claude
 * Code delivers it over a SOCKET; a FIFO or a redirected file carry it too). Skip a
 * TTY/character device, where a blocking read would hang an interactive run or a test.
 */
function readHookPayload(): HookPayload {
  try {
    const st = fstatSync(0);
    if (!st.isFIFO() && !st.isFile() && !st.isSocket()) return { ...EMPTY_PAYLOAD };
    return parseHookPayload(readFileSync(0, "utf8"));
  } catch {
    return { ...EMPTY_PAYLOAD };
  }
}

/**
 * Hand a decision to the agent and leave: the JSON object on one line of stdout, or nothing.
 * A hook always exits 0 — it must never break the agent's turn.
 */
function answer(output: HookOutput | null): never {
  if (output) process.stdout.write(`${JSON.stringify(output)}\n`);
  process.exit(0);
}

export function cmdOnboardHook(payload: HookPayload = readHookPayload()): void {
  answer(decideOnboard(payload));
}

export function cmdLessonReady(payload: HookPayload = readHookPayload()): void {
  answer(decideLessonReady(payload));
}

export function cmdStopHook(
  payload: HookPayload = readHookPayload(),
  client: HookClient = "claude",
): void {
  answer(decideStop(payload, client));
}

export function cmdPromptHook(
  payload: HookPayload = readHookPayload(),
  client: HookClient = "claude",
): void {
  answer(decidePrompt(payload, client));
}

/**
 * Argv dispatcher for src/bin.ts's lean hook path. `payload` is a test seam: in-process tests pass
 * one explicitly instead of letting the hook read the worker's stdin (a socket that vitest keeps
 * open — a blocking read there never returns). Production always reads the real stdin, lazily:
 * a name that is no hook reads nothing and says nothing.
 */
export function runHook(cmd: string, payload?: HookPayload): void {
  const decide = hookNamed(cmd);
  answer(decide ? decide(payload ?? readHookPayload()) : null);
}
