// In-process hook tests: call the exported hook entrypoints directly (payload injected,
// process.exit/stdout spied). The spawn suite (hooks-spawn.test.ts) already exercises the
// same paths end-to-end in child processes, but v8 coverage cannot see child processes —
// this file makes the hook module's branches count. Runs against the per-file sandbox HOME.
import { mkdirSync, rmSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { decidePrompt, decideStop, readHookArguments } from "../src/api/hooks";
import {
  cmdOnboardHook,
  cmdPromptHook,
  cmdStopHook,
  type HookPayload,
  runHook,
} from "../src/cli/hooks";
import * as db from "../src/core/db";

const payload = (over: Partial<HookPayload> = {}): HookPayload => ({
  stop_hook_active: false,
  permission_mode: "default",
  session_id: "s1",
  ...over,
});

/** Run a hook function capturing stdout + the exit code (hooks always end in process.exit). */
function capture(fn: () => void): { out: string; code: number | null } {
  const lines: string[] = [];
  const outSpy = vi.spyOn(process.stdout, "write").mockImplementation((s: any) => {
    lines.push(String(s));
    return true;
  });
  let code: number | null = null;
  const exitSpy = vi.spyOn(process, "exit").mockImplementation(((c?: number) => {
    code = c ?? 0;
    throw new Error("__exit__");
  }) as never);
  try {
    fn();
  } catch (e) {
    if ((e as Error).message !== "__exit__") throw e;
  } finally {
    outSpy.mockRestore();
    exitSpy.mockRestore();
  }
  return { out: lines.join(""), code };
}

/**
 * The cue a Claude Code stop hook hands back: context added to the Stop event, which keeps the
 * turn going without the failure notice a `decision: "block"` raised.
 */
function claudeCue(out: string): string {
  const parsed = JSON.parse(out);
  expect(parsed.decision).toBeUndefined();
  expect(parsed.hookSpecificOutput.hookEventName).toBe("Stop");
  return parsed.hookSpecificOutput.additionalContext;
}

const seedProfile = (): void =>
  db.withConnection((c) => {
    db.upsertKnowledge(c, "typescript", 5);
    db.setSetting(c, "nudge_every", "1"); // every eligible stop cues
    db.setSetting(c, "min_gap_minutes", "0");
    db.setSetting(c, "max_per_day", "99");
  });

describe("hooks in-process (runHook dispatcher + payload-injected entrypoints)", () => {
  it("runHook dispatches every hook; unknown commands exit 0 silently", () => {
    // No DB yet: stop-hook and onboard-hook cue onboarding, the others stay silent.
    // Explicit payloads: never let an in-process hook read the worker's stdin (see runHook).
    const fresh = payload({ session_id: null });
    expect(capture(() => runHook("stop-hook", fresh)).out).toContain("complete_onboarding");
    expect(capture(() => runHook("onboard-hook", fresh)).out).toContain("complete_onboarding");
    expect(capture(() => runHook("prompt-hook", fresh))).toEqual({ out: "", code: 0 });
    expect(capture(() => runHook("lesson-ready", fresh))).toEqual({ out: "", code: 0 });
    expect(capture(() => runHook("frobnicate", fresh))).toEqual({ out: "", code: 0 });
  });

  it("stop-hook without a DB is silent on forced continuations and in plan mode", () => {
    expect(capture(() => cmdStopHook(payload({ stop_hook_active: true })))).toEqual({
      out: "",
      code: 0,
    });
    expect(capture(() => cmdStopHook(payload({ permission_mode: "plan" })))).toEqual({
      out: "",
      code: 0,
    });
  });

  it("stop-hook with a DB but empty knowledge emits the onboarding cue", () => {
    db.withConnection((c) => c.exec("DELETE FROM knowledge")); // creates the DB, no profile
    const r = capture(() => cmdStopHook(payload()));
    expect(r.code).toBe(0);
    expect(claudeCue(r.out)).toContain("complete_onboarding");
  });

  it("an eligible stop cues a lesson once a profile exists", () => {
    seedProfile();
    const cue = capture(() => cmdStopHook(payload()));
    expect(cue.code).toBe(0);
    expect(claudeCue(cue.out)).toContain("skip_lesson");
    expect(JSON.parse(cue.out).systemMessage).toContain("checking whether a lesson is due");
  });

  it("cues keep coming during a course; nudge_in_course=pause holds them until it is over", () => {
    seedProfile();
    db.withConnection((c) =>
      db.insertCourse(c, {
        id: "paused",
        lesson_id: null,
        topic_id: "typescript",
        title: "Paused",
        goal: null,
        prerequisites: [],
        status: "active",
        created_at: "2026-09-19T10:00:00Z",
        updated_at: "2026-09-19T10:00:00Z",
        completed_at: null,
      }),
    );
    // the default: a course in progress changes nothing for either hook
    expect(capture(() => cmdPromptHook(payload())).out).toContain("additionalContext");
    expect(claudeCue(capture(() => cmdStopHook(payload())).out)).toContain("a lesson is due");

    // opted in: both hooks stay silent while the course is active…
    db.withConnection((c) => db.setSetting(c, "nudge_in_course", "pause"));
    expect(capture(() => cmdStopHook(payload()))).toEqual({ out: "", code: 0 });
    expect(capture(() => cmdPromptHook(payload()))).toEqual({ out: "", code: 0 });
    // …and speak again as soon as it is completed or abandoned
    db.withConnection((c) =>
      db.updateCourseStatus(c, "paused", "abandoned", "2026-09-19T11:00:00Z"),
    );
    expect(claudeCue(capture(() => cmdStopHook(payload())).out)).toContain("a lesson is due");
    db.withConnection((c) => {
      db.deleteCourseRows(c, "paused");
      db.setSetting(c, "nudge_in_course", "continue");
    });
  });

  it("nudge_every 0 silences both hooks; a number brings the cue back", () => {
    seedProfile();
    db.withConnection((c) => db.setSetting(c, "nudge_every", "0"));
    expect(capture(() => cmdPromptHook(payload()))).toEqual({ out: "", code: 0 });
    expect(capture(() => cmdStopHook(payload()))).toEqual({ out: "", code: 0 });
    db.withConnection((c) => db.setSetting(c, "nudge_every", "1"));
    expect(capture(() => cmdPromptHook(payload())).out).toContain("additionalContext");
    expect(claudeCue(capture(() => cmdStopHook(payload())).out)).toContain("a lesson is due");
  });

  it("the cue delegates to the skill instead of duplicating its rules", () => {
    // The cue once repeated the skill's rules and the copy drifted ("output NOTHING
    // else" with no recovery clause) — models obeyed the drifted copy and the card
    // was saved but never printed. Only the skill-missing fallback may instruct.
    const cue = capture(() => cmdStopHook(payload()));
    const reason = claudeCue(cue.out);
    expect(reason).toContain("single source of truth");
    expect(reason).not.toContain("output NOTHING else");
    expect(reason).not.toContain("Three hard rules");
  });

  it("gemini hooks emit Gemini's wire shapes (deny decision, BeforeAgent prime, no Skill tool)", () => {
    // Profile seeded by the previous test; nudge_every=1 → every eligible stop cues.
    const cue = capture(() => cmdStopHook(payload(), "gemini"));
    const parsed = JSON.parse(cue.out);
    expect(parsed.decision).toBe("deny");
    expect(parsed.reason).toContain("activate_skill");
    expect(parsed.reason).not.toContain("Skill tool");
    expect(parsed.reason).toContain("skip_lesson");

    const prime = capture(() => cmdPromptHook(payload(), "gemini"));
    const primed = JSON.parse(prime.out);
    expect(primed.hookSpecificOutput.hookEventName).toBe("BeforeAgent");
    expect(primed.hookSpecificOutput.additionalContext).toContain("activate_skill");
  });

  it("codex hooks block the stop (Claude's older form) under Claude's event name, without the Skill tool wording", () => {
    const cue = capture(() => cmdStopHook(payload(), "codex"));
    const parsed = JSON.parse(cue.out);
    expect(parsed.decision).toBe("block");
    expect(parsed.reason).toContain("Activate the `devcoach` skill");
    expect(parsed.reason).not.toContain("Skill tool");

    const prime = capture(() => cmdPromptHook(payload(), "codex"));
    expect(JSON.parse(prime.out).hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
  });

  it("claude cue text is unchanged by the multi-client refactor (regression)", () => {
    const cue = capture(() => cmdStopHook(payload()));
    expect(claudeCue(cue.out)).toContain("Invoke the `devcoach` skill (Skill tool) NOW");
  });

  it("gemini/codex stops honor the shared stop_hook_active and plan-mode suppression", () => {
    expect(capture(() => cmdStopHook(payload({ stop_hook_active: true }), "gemini"))).toEqual({
      out: "",
      code: 0,
    });
    expect(capture(() => cmdStopHook(payload({ permission_mode: "plan" }), "codex"))).toEqual({
      out: "",
      code: 0,
    });
  });

  it("runHook dispatches the per-client subcommands", () => {
    // Pass the payload explicitly: the worker's stdin is a socket vitest keeps open, so letting
    // runHook read it would block forever (it did under vitest 5). Fresh stop; profile exists → cue.
    const fresh = payload({ session_id: null });
    expect(JSON.parse(capture(() => runHook("gemini-stop-hook", fresh)).out).decision).toBe("deny");
    expect(JSON.parse(capture(() => runHook("codex-stop-hook", fresh)).out).decision).toBe("block");
    expect(capture(() => runHook("gemini-prompt-hook", fresh)).out).toContain("BeforeAgent");
    expect(capture(() => runHook("codex-prompt-hook", fresh)).out).toContain("UserPromptSubmit");
  });

  it("a database newer than this build never breaks a hook: silent exit 0, stamp untouched", () => {
    db.withConnection(() => undefined);
    const raw = db.getConnection(db.DB_PATH);
    raw.exec("PRAGMA user_version = 99");
    raw.close();
    try {
      expect(capture(() => cmdStopHook(payload()))).toEqual({ out: "", code: 0 });
      expect(capture(() => cmdPromptHook(payload()))).toEqual({ out: "", code: 0 });
      expect(capture(() => cmdOnboardHook(payload()))).toEqual({ out: "", code: 0 });
      const check = db.getConnection(db.DB_PATH);
      expect(
        (check.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
      ).toBe(99);
      check.close();
    } finally {
      rmSync(db.DB_PATH, { force: true });
    }
  });

  it("a broken DB never breaks a hook: every entrypoint exits 0 silently", () => {
    rmSync(db.DB_PATH, { force: true });
    mkdirSync(db.DB_PATH); // a directory at DB_PATH → opening the DB throws
    try {
      expect(capture(() => cmdStopHook(payload()))).toEqual({ out: "", code: 0 });
      expect(capture(() => cmdPromptHook(payload()))).toEqual({ out: "", code: 0 });
      expect(capture(() => cmdOnboardHook(payload()))).toEqual({ out: "", code: 0 });
    } finally {
      rmSync(db.DB_PATH, { recursive: true, force: true });
    }
  });
});

describe("hook arguments that arrive as a tool call's input (every value a string)", () => {
  const fresh = { stop_hook_active: false, permission_mode: null, session_id: null };

  it("reads the strings an mcp_tool hook entry substitutes", () => {
    expect(
      readHookArguments({
        session_id: "0b1c2d3e-aaaa-bbbb-cccc-000000000001",
        stop_hook_active: "false",
        permission_mode: "default",
      }),
    ).toEqual({
      stop_hook_active: false,
      permission_mode: "default",
      session_id: "0b1c2d3e-aaaa-bbbb-cccc-000000000001",
    });
    expect(readHookArguments({ stop_hook_active: "true" }).stop_hook_active).toBe(true);
    expect(readHookArguments({ stop_hook_active: " True " }).stop_hook_active).toBe(true);
    expect(readHookArguments({ permission_mode: " plan " }).permission_mode).toBe("plan");
    // real values are read as they are (a hooks module passes booleans)
    expect(readHookArguments({ stop_hook_active: true, session_id: "s" })).toEqual({
      ...fresh,
      stop_hook_active: true,
      session_id: "s",
    });
  });

  it("a value the event did not carry is absent: empty, or the placeholder nobody filled", () => {
    expect(
      readHookArguments({
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the literal an unfilled entry sends
        session_id: "${session_id}",
        stop_hook_active: "",
        // biome-ignore lint/suspicious/noTemplateCurlyInString: the literal an unfilled entry sends
        permission_mode: " ${permission_mode} ",
      }),
    ).toEqual(fresh);
    expect(readHookArguments({ session_id: "   ", permission_mode: "" })).toEqual(fresh);
    // only the exact word is a yes: nothing else forces the silence of a continuation
    for (const no of ["false", "1", "yes", "truthy", 1, null, undefined, {}, ["true"]]) {
      expect(readHookArguments({ stop_hook_active: no }).stop_hook_active, String(no)).toBe(false);
    }
    expect(readHookArguments({ session_id: 42, permission_mode: true })).toEqual(fresh);
  });

  it("never fails on its input: anything that is no object is a fresh stop", () => {
    for (const odd of [undefined, null, "", "{}", '{"stop_hook_active":"true"}', 7, true, []]) {
      expect(readHookArguments(odd), JSON.stringify(odd)).toEqual(fresh);
    }
    // and each answer is a payload of its own, safe to change
    expect(readHookArguments(null)).not.toBe(readHookArguments(null));
  });

  it("the payload it reads decides like the same payload piped as JSON", () => {
    seedProfile();
    const cue = decideStop(readHookArguments({ session_id: "tool", permission_mode: "default" }));
    expect(JSON.stringify(cue)).toContain("a lesson is due");
    expect(
      decideStop(readHookArguments({ session_id: "tool", stop_hook_active: "true" })),
    ).toBeNull();
    expect(
      decideStop(readHookArguments({ session_id: "tool", permission_mode: "plan" })),
    ).toBeNull();
    expect(
      decidePrompt(readHookArguments({ session_id: "tool", permission_mode: "plan" })),
    ).toBeNull();
    expect(
      decidePrompt(readHookArguments({ session_id: "tool", permission_mode: "default" }))
        ?.hookSpecificOutput.hookEventName,
    ).toBe("UserPromptSubmit");
  });
});
