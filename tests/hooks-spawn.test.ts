// Real-process hook tests: spawn src/bin.ts with the Stop-hook payload PIPED on stdin,
// exercising the fd0 transport (readHookPayload's FIFO/file/socket detection) that the
// in-process CLI tests bypass. Each test gets its own sandbox HOME.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import * as db from "../src/core/db";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const BIN = [join(root, "node_modules", "tsx", "dist", "cli.mjs"), join(root, "src", "bin.ts")];

const freshHome = (): string => mkdtempSync(join(tmpdir(), "dc-spawn-"));
const dbPathOf = (home: string): string => join(home, ".devcoach", "coaching.db");

/** Run a hook subcommand as a real child process with the payload piped on stdin. */
function hook(cmd: string, home: string, payload: object | string): string {
  return execFileSync(process.execPath, [...BIN, cmd], {
    cwd: root,
    encoding: "utf8",
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" },
  });
}

function seedProfile(home: string, nudgeEvery: number): void {
  db.withConnection((c) => {
    db.upsertKnowledge(c, "typescript", 5);
    db.setSetting(c, "nudge_every", String(nudgeEvery));
    db.setSetting(c, "min_gap_minutes", "0");
    db.setSetting(c, "max_per_day", "99");
  }, dbPathOf(home));
}

const interactions = (home: string, session: string): number =>
  db.withConnection((c) => db.peekNudge(c, session, "session"), dbPathOf(home));

describe("hooks via real child processes (piped stdin)", () => {
  it("lesson-ready without a DB is silent and does not create one", () => {
    const home = freshHome();
    const out = hook("lesson-ready", home, { session_id: "s1" });
    expect(out).toBe("");
    expect(existsSync(dbPathOf(home))).toBe(false);
  });

  it("onboard-hook and stop-hook cue onboarding on a fresh HOME", () => {
    const home = freshHome();
    for (const cmd of ["onboard-hook", "stop-hook"]) {
      const out = hook(cmd, home, { session_id: "s1", permission_mode: "default" });
      const parsed = JSON.parse(out);
      // Claude Code: the cue is context added to the Stop event, not a block.
      expect(parsed.decision).toBeUndefined();
      expect(parsed.hookSpecificOutput.hookEventName).toBe("Stop");
      expect(parsed.hookSpecificOutput.additionalContext).toContain("complete_onboarding");
      expect(existsSync(dbPathOf(home))).toBe(false); // cue never creates artifacts
    }
  });

  it("paces, cues with skill directive + systemMessage, resets on emission, retries at 3", () => {
    const home = freshHome();
    seedProfile(home, 5);
    const payload = { session_id: "s1", permission_mode: "default" };

    // 4 eligible stops → silent; 5th reaches the threshold → cue.
    for (let i = 1; i <= 4; i++) expect(hook("stop-hook", home, payload)).toBe("");
    const cue = JSON.parse(hook("stop-hook", home, payload));
    expect(cue.hookSpecificOutput.hookEventName).toBe("Stop");
    expect(cue.hookSpecificOutput.additionalContext).toContain("devcoach` skill");
    expect(cue.hookSpecificOutput.additionalContext).toContain("skip_lesson");
    expect(cue.systemMessage).toContain("devcoach");

    // Reset-on-emission: the stop right after a cue is silent again (no cue storm)…
    expect(hook("stop-hook", home, payload)).toBe("");
    // …but the unresolved cue arms the retry threshold (3): third stop re-cues.
    expect(hook("stop-hook", home, payload)).toBe("");
    expect(JSON.parse(hook("stop-hook", home, payload)).hookSpecificOutput.hookEventName).toBe(
      "Stop",
    );

    // log_lesson equivalent (resetNudge) disarms the retry → full threshold again, from the
    // turn after the one the cue forced: the stop that ends that one never counts.
    db.withConnection((c) => db.resetNudge(c, "session"), dbPathOf(home));
    expect(hook("stop-hook", home, { ...payload, stop_hook_active: true })).toBe("");
    expect(interactions(home, "s1")).toBe(0);
    expect(hook("stop-hook", home, payload)).toBe("");
    expect(hook("stop-hook", home, payload)).toBe("");
    expect(interactions(home, "s1")).toBe(2);
  }, 60_000);

  it("session pacing: a primed session's answer and a cue never touch another session", () => {
    const home = freshHome();
    seedProfile(home, 3);
    const work = { session_id: "work", permission_mode: "default" };
    const chat = { session_id: "chat", permission_mode: "default" };
    for (const payload of [work, work, chat, chat])
      expect(hook("stop-hook", home, payload)).toBe("");

    // chat's next stop would cue: the prompt hook primes it, and the model answers with a
    // skip (what skip_lesson records) before the stop.
    expect(hook("prompt-hook", home, chat)).toContain("additionalContext");
    const scope = db.withConnection((c) => db.getSettings(c).nudge_scope, dbPathOf(home));
    db.withConnection((c) => db.clearCuePending(c, scope, "not technical"), dbPathOf(home));
    expect(interactions(home, "work")).toBe(2);
    expect(hook("stop-hook", home, chat)).toBe(""); // answered: no block after the skip…
    expect(interactions(home, "chat")).toBe(0); // …and the turn it was given in does not count

    // work reaches its own threshold on its own third stop; the cue restarts work only.
    expect(JSON.parse(hook("stop-hook", home, work)).hookSpecificOutput.hookEventName).toBe("Stop");
    expect(interactions(home, "work")).toBe(0);
    expect(interactions(home, "chat")).toBe(0);
  }, 60_000);

  it("nudge_every 1: what the model declined is not asked again at the end of the same turn", () => {
    const home = freshHome();
    seedProfile(home, 1);
    const payload = { session_id: "s1", permission_mode: "default" };
    const decline = () =>
      db.withConnection((c) => db.clearCuePending(c, "session", "not technical"), dbPathOf(home));
    for (let turn = 1; turn <= 3; turn++) {
      expect(hook("prompt-hook", home, payload)).toContain("additionalContext");
      decline();
      expect(hook("stop-hook", home, payload), `turn ${turn}`).toBe("");
    }
    // an ignored prime is still asked at the stop, and its answer settles that turn too
    expect(hook("prompt-hook", home, payload)).toContain("additionalContext");
    expect(hook("stop-hook", home, payload)).toContain("devcoach");
    decline();
    expect(hook("stop-hook", home, { ...payload, stop_hook_active: true })).toBe("");
    expect(hook("prompt-hook", home, payload)).toContain("additionalContext");
  }, 60_000);

  it("stop_hook_active and plan-mode stops are silent and never count", () => {
    const home = freshHome();
    seedProfile(home, 5);
    expect(hook("stop-hook", home, { session_id: "s1", stop_hook_active: true })).toBe("");
    expect(interactions(home, "s1")).toBe(0);
    expect(hook("stop-hook", home, { session_id: "s1", permission_mode: "plan" })).toBe("");
    expect(interactions(home, "s1")).toBe(0);
  }, 30_000);

  it("garbage stdin is treated as a fresh, sessionless stop", () => {
    const home = freshHome();
    seedProfile(home, 5);
    expect(hook("stop-hook", home, "not json at all")).toBe("");
    expect(interactions(home, "__nosession__")).toBe(1);
  }, 30_000);

  it("prompt-hook peeks without bumping and primes only at the threshold", () => {
    const home = freshHome();
    seedProfile(home, 2);
    const payload = { session_id: "s1", permission_mode: "default" };

    // Counter 0, next stop would be 1/2 → no prime, and no bump either.
    expect(hook("prompt-hook", home, payload)).toBe("");
    expect(interactions(home, "s1")).toBe(0);

    // One real stop (1/2, silent) → next stop reaches 2/2 → the prompt primes.
    expect(hook("stop-hook", home, payload)).toBe("");
    const primed = JSON.parse(hook("prompt-hook", home, payload));
    expect(primed.hookSpecificOutput.hookEventName).toBe("UserPromptSubmit");
    expect(primed.hookSpecificOutput.additionalContext).toContain("devcoach");
    expect(interactions(home, "s1")).toBe(1); // still 1 — peek only

    // Plan mode never primes.
    expect(hook("prompt-hook", home, { ...payload, permission_mode: "plan" })).toBe("");
  }, 30_000);

  it("gemini/codex payloads flow through the per-client subcommands end-to-end", () => {
    const home = freshHome();
    seedProfile(home, 1); // nudge_every=1 → every eligible stop cues
    const gemini = JSON.parse(
      hook("gemini-stop-hook", home, {
        session_id: "g1",
        hook_event_name: "AfterAgent",
        prompt: "task",
        prompt_response: "done",
        stop_hook_active: false,
      }),
    );
    expect(gemini.decision).toBe("deny");
    expect(gemini.reason).toContain("activate_skill");
    // A hook-forced Gemini retry carries stop_hook_active → silent (no infinite loop).
    expect(hook("gemini-stop-hook", home, { session_id: "g1", stop_hook_active: true })).toBe("");

    const codex = JSON.parse(
      hook("codex-stop-hook", home, {
        session_id: "c1",
        hook_event_name: "Stop",
        permission_mode: "default",
        stop_hook_active: false,
      }),
    );
    expect(codex.decision).toBe("block");
    expect(codex.reason).not.toContain("Skill tool");
  }, 30_000);

  it("two concurrent hooks on one DB both exit 0 (busy_timeout)", async () => {
    const home = freshHome();
    seedProfile(home, 10);
    const run = (session: string): Promise<number> =>
      new Promise((resolve, reject) => {
        const child = spawn(process.execPath, [...BIN, "stop-hook"], {
          cwd: root,
          env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" },
        });
        child.on("error", reject);
        child.on("close", (code) => resolve(code ?? -1));
        child.stdin.write(JSON.stringify({ session_id: session, permission_mode: "default" }));
        child.stdin.end();
      });
    const codes = await Promise.all([run("a"), run("b"), run("c")]);
    expect(codes).toEqual([0, 0, 0]);
    const total = db.withConnection(
      (c) => db.listNudgeSessions(c).reduce((sum, s) => sum + s.interactions, 0),
      dbPathOf(home),
    );
    expect(total).toBe(3); // no bump silently lost to SQLITE_BUSY
  }, 30_000);
});

describe("a reader that leaves (real child process)", () => {
  it("a closed pipe ends the command quietly: exit 0 and no stack", async () => {
    const home = freshHome();
    // `devcoach --help | head -0`: stdout is closed before devcoach writes a word.
    const result = await new Promise<{ code: number | null; stderr: string }>((resolve, reject) => {
      const child = spawn(process.execPath, [...BIN, "--help"], {
        cwd: root,
        env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: "1" },
        stdio: ["ignore", "pipe", "pipe"],
      });
      child.stdout.destroy();
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
      child.on("error", reject);
      child.on("close", (code) => resolve({ code, stderr }));
    });
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
  }, 30_000);
});
