// The hooks as tools of the server (src/mcp/hook-tools.ts): what a client's `mcp_tool` hook
// entry gets is what the `stop-hook` / `prompt-hook` processes print for the same payload and
// the same state — the same decision, carried another way. The tools are listed only where a
// hook entry calls them.
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPERATIONS } from "../src/api/operations";
import { type HookPayload, runHook } from "../src/cli/hooks";
import * as db from "../src/core/db";
import {
  asAddedContext,
  HOOK_TOOLS,
  type HookTool,
  hookArguments,
  hookToolText,
} from "../src/mcp/hook-tools";
import { createServer } from "../src/mcp/server";

const [STOP, PROMPT] = HOOK_TOOLS;

/** What the hook process writes for `input`: the same capture as tests/hooks-wire.test.ts. */
function printedBy(cmd: string, input: HookPayload): string {
  const written: string[] = [];
  const out = vi.spyOn(process.stdout, "write").mockImplementation((chunk: any) => {
    written.push(String(chunk));
    return true;
  });
  const leave = vi.spyOn(process, "exit").mockImplementation((() => {
    throw new Error("__exit__");
  }) as never);
  try {
    runHook(cmd, input);
  } catch (err) {
    if ((err as Error).message !== "__exit__") throw err;
  } finally {
    out.mockRestore();
    leave.mockRestore();
  }
  return written.join("");
}

/** The arguments an `mcp_tool` entry sends for a payload: every value a string. */
const asHookEntry = (payload: HookPayload) => ({
  session_id: payload.session_id ?? "",
  stop_hook_active: String(payload.stop_hook_active),
  permission_mode: payload.permission_mode ?? "",
});

/**
 * The text a tool must answer, given what its process printed: that object on one line, `{}`
 * for nothing. The Stop cue goes through `asAddedContext` (seam 2 of hook-tools.ts): once the
 * base's decideStop answers that shape itself, this function is `stdout.trim() || "{}"`.
 */
function expectedText(tool: HookTool, stdout: string): string {
  const printed = stdout.trim() ? JSON.parse(stdout) : null;
  return JSON.stringify((tool.event === "Stop" ? asAddedContext(printed) : printed) ?? {});
}

const payload = (over: Partial<HookPayload> = {}): HookPayload => ({
  stop_hook_active: false,
  permission_mode: "default",
  session_id: "a-session",
  ...over,
});

const freshCounters = (): void =>
  db.withConnection((c) =>
    c.exec("DELETE FROM nudge_state; UPDATE cue_state SET pending = 0, last_cue_at = NULL;"),
  );

/** One state, one payload: the process and the tool, each from the same counters. */
function sameAsTheProcess(state: string, input: HookPayload, reset: () => void = () => {}): void {
  for (const tool of HOOK_TOOLS) {
    reset();
    const printed = printedBy(tool.decision, input);
    reset();
    expect(hookToolText(tool, asHookEntry(input)), `${state} / ${tool.name}`).toBe(
      expectedText(tool, printed),
    );
  }
}

describe("the hook tools", () => {
  afterEach(() => {
    delete process.env.DEVCOACH_HOOK_TOOLS;
  });

  it("answer what the hook processes print, in every state that changes the answer", () => {
    // No database: the onboarding cue, and no file created by asking.
    sameAsTheProcess("no database", payload());
    sameAsTheProcess("no database, forced continuation", payload({ stop_hook_active: true }));
    sameAsTheProcess("no database, plan mode", payload({ permission_mode: "plan" }));
    sameAsTheProcess("no database, no session", payload({ session_id: null }));

    // A profile, a cue at every stop, no rate limit in the way.
    db.withConnection((c) => {
      db.upsertKnowledge(c, "typescript", 5);
      db.setSetting(c, "nudge_every", "1");
      db.setSetting(c, "min_gap_minutes", "0");
      db.setSetting(c, "max_per_day", "99");
    });
    sameAsTheProcess("a lesson is due", payload(), freshCounters);
    sameAsTheProcess(
      "due, forced continuation",
      payload({ stop_hook_active: true }),
      freshCounters,
    );
    sameAsTheProcess("due, plan mode", payload({ permission_mode: "plan" }), freshCounters);

    // Not due yet: both stay silent, and the tool's silence is `{}`.
    db.withConnection((c) => db.setSetting(c, "nudge_every", "5"));
    sameAsTheProcess("not due", payload(), freshCounters);
    freshCounters();
    expect(hookToolText(STOP, asHookEntry(payload()))).toBe("{}");

    // Cues off.
    db.withConnection((c) => db.setSetting(c, "nudge_every", "0"));
    sameAsTheProcess("cues off", payload(), freshCounters);
  });

  it("deliver a Stop cue as the Stop event's added context, and a prime as the prompt's", () => {
    db.withConnection((c) => {
      db.upsertKnowledge(c, "typescript", 5);
      db.setSetting(c, "nudge_every", "1");
      db.setSetting(c, "min_gap_minutes", "0");
    });
    freshCounters();
    const prime = JSON.parse(hookToolText(PROMPT, asHookEntry(payload())));
    expect(prime.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
    expect(prime.hookSpecificOutput.additionalContext).toContain("devcoach");
    freshCounters();
    const cue = JSON.parse(hookToolText(STOP, asHookEntry(payload())));
    expect(Object.keys(cue)).toEqual(["hookSpecificOutput"]);
    expect(cue.hookSpecificOutput.hookEventName).toBe("Stop");
    expect(cue.hookSpecificOutput.additionalContext).toContain("a lesson is due");
    // The same words a block would carry as its reason.
    expect(asAddedContext({ decision: "block", reason: "why", systemMessage: "toast" })).toEqual({
      hookSpecificOutput: { hookEventName: "Stop", additionalContext: "why" },
    });
    expect(asAddedContext(null)).toBeNull();
  });

  it("read a hook entry's arguments: strings, and a field the event did not carry", () => {
    expect(
      hookArguments({ session_id: "s", stop_hook_active: "true", permission_mode: "plan" }),
    ).toEqual({ session_id: "s", stop_hook_active: true, permission_mode: "plan" });
    expect(hookArguments({ stop_hook_active: true })).toMatchObject({ stop_hook_active: true });
    // Left empty, or the placeholder left as it was written: absent, a fresh stop.
    // biome-ignore-start lint/suspicious/noTemplateCurlyInString: the hook entry's placeholders
    const unfilled = {
      session_id: "${session_id}",
      stop_hook_active: "${stop_hook_active}",
      permission_mode: "",
    };
    // biome-ignore-end lint/suspicious/noTemplateCurlyInString: the hook entry's placeholders
    expect(hookArguments(unfilled)).toEqual({
      session_id: null,
      stop_hook_active: false,
      permission_mode: null,
    });
    expect(hookArguments(null)).toEqual(hookArguments({}));
    expect(hookArguments({ stop_hook_active: "false" }).stop_hook_active).toBe(false);
  });

  it("never fail a turn: a decision that throws is the silent {}", () => {
    const broken = vi.spyOn(db, "withConnection").mockImplementation(() => {
      throw new Error("boom");
    });
    try {
      expect(hookToolText(STOP, asHookEntry(payload()))).toBe("{}");
      expect(hookToolText(PROMPT, asHookEntry(payload()))).toBe("{}");
    } finally {
      broken.mockRestore();
    }
  });

  async function listed(): Promise<{ names: string[]; call: Client["callTool"] }> {
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await createServer().connect(st);
    const client = new Client({ name: "t", version: "1.0.0" });
    await client.connect(ct);
    return {
      names: (await client.listTools()).tools.map((tool) => tool.name),
      call: client.callTool.bind(client),
    };
  }

  it("are listed only where a hook entry calls them, and are no operations", async () => {
    expect((await listed()).names).toEqual(OPERATIONS.map((operation) => operation.name));

    process.env.DEVCOACH_HOOK_TOOLS = "1";
    const { names, call } = await listed();
    expect(names).toEqual([
      ...OPERATIONS.map((operation) => operation.name),
      "hook_stop",
      "hook_prompt",
    ]);
    expect(OPERATIONS.some((operation) => operation.name.startsWith("hook_"))).toBe(false);

    freshCounters();
    db.withConnection((c) => db.setSetting(c, "nudge_every", "1"));
    const answer = (await call({ name: "hook_stop", arguments: asHookEntry(payload()) })) as {
      content: { type: string; text: string }[];
      isError?: boolean;
    };
    expect(answer.isError).toBeUndefined();
    expect(answer.content).toHaveLength(1);
    expect(JSON.parse(answer.content[0]?.text ?? "").hookSpecificOutput.hookEventName).toBe("Stop");
  });
});
