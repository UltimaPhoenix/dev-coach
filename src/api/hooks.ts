// What each agent hook decides: the hook's payload in, the exact JSON object to hand back to
// the agent out — or null, when the hook has nothing to say and the turn goes on as it was.
// No stdin, no stdout, no process.exit: `src/cli/hooks.ts` is the process around these (read
// the payload, print the object, exit 0), and any other carrier — a tool the agent's hook entry
// calls on a running server — hands back the same object.
//
// This module is on the path of EVERY agent stop: it imports node built-ins, core/ and the
// transport's words (./transport, which imports nothing), never the operations registry
// (tests/hooks-wire.test.ts holds the import list).
//
// Gemini CLI and Codex CLI both cloned Claude Code's hook wire protocol: the stop-stage
// payload carries the same `stop_hook_active` loop guard on all three, so one payload
// parser and one suppression rule serve every client. What differs per client is only
// the event names, how a stop-stage cue is delivered (added context, a block, Gemini's
// "deny"), and how the model is told to load the devcoach skill.
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import * as coach from "../core/coach";
import * as db from "../core/db";
import { isNotebookUpdateDue } from "../core/notebook";
import { localIso } from "../core/time";
import { currentTransport, type Transport, wording } from "./transport";

/**
 * Which agent CLI invoked the hook. Selected by the hook the installed config names
 * (`stop-hook` vs `gemini-stop-hook` vs `codex-stop-hook`) — never sniffed from
 * the payload, so a client renaming a field can only degrade gracefully.
 */
export type HookClient = "claude" | "gemini" | "codex";

/**
 * The agent passes the hook payload as JSON. We use three fields:
 * `stop_hook_active` (true when this stop is itself a hook-forced continuation —
 * re-blocking then would loop forever; Claude, Gemini, and Codex all send it),
 * `permission_mode` (`"plan"` while the user is planning, when the model cannot
 * deliver or save a lesson; Claude and Codex send it, Gemini has no plan mode), and
 * `session_id`. Empty/garbage input is treated as a fresh, non-plan stop.
 */
export interface HookPayload {
  stop_hook_active: boolean;
  permission_mode: string | null;
  session_id: string | null;
}

/** The payload of a hook that was told nothing: a fresh stop, not in plan mode, no session. */
export const EMPTY_PAYLOAD: HookPayload = {
  stop_hook_active: false,
  permission_mode: null,
  session_id: null,
};

export function parseHookPayload(raw: string): HookPayload {
  try {
    const p = JSON.parse(raw);
    return {
      stop_hook_active: p?.stop_hook_active === true,
      permission_mode: typeof p?.permission_mode === "string" ? p.permission_mode : null,
      session_id: typeof p?.session_id === "string" ? p.session_id : null,
    };
  } catch {
    return { ...EMPTY_PAYLOAD };
  }
}

const UNFILLED = /^\$\{[^}]*\}$/;

/** A string argument that says something: not empty, not a placeholder nobody filled in. */
function said(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text === "" || UNFILLED.test(text) ? null : text;
}

/**
 * The payload out of a hook's arguments when they arrive as a tool call's input instead of JSON
 * on stdin. An `mcp_tool` hook entry fills its `input` map from the hook's JSON by substitution,
 * so every value is a STRING (`"true"`, `"false"`, `"default"`), one the event does not carry
 * is empty, and a path nobody filled may arrive as the literal `${…}` it was written as. Real
 * booleans are read too (a hooks module passes them). Whatever else comes — nothing, a list, a
 * number — reads as a fresh, non-plan stop of an unknown session: a hook never fails on its input.
 */
export function readHookArguments(input: unknown): HookPayload {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return { ...EMPTY_PAYLOAD };
  }
  const { stop_hook_active, permission_mode, session_id } = input as Record<string, unknown>;
  return {
    stop_hook_active: stop_hook_active === true || said(stop_hook_active)?.toLowerCase() === "true",
    permission_mode: said(permission_mode),
    session_id: said(session_id),
  };
}

/** A stop-stage cue as a refusal: the stop is blocked and `reason` is what the model must do. */
export interface StopBlock {
  decision: string;
  reason: string;
  systemMessage?: string;
}

/** A stop-stage cue as added context: the turn goes on and the model reads the cue. */
export interface StopContext {
  hookSpecificOutput: { hookEventName: "Stop"; additionalContext: string };
  systemMessage?: string;
}

/** A stop-stage cue, in the form the client that asked takes it (see `CUE_DELIVERY`). */
export type StopCue = StopBlock | StopContext;

/** A prompt-stage answer: context the model reads before the turn, invisible to the user. */
export interface PromptPrime {
  hookSpecificOutput: { hookEventName: string; additionalContext: string };
}

/** What a hook hands back to its agent, as the one JSON object the agent reads. */
export type HookOutput = StopCue | PromptPrime;

/** A Stop hook stays silent on a hook-forced continuation, or while in plan mode. */
function shouldSuppressHook(p: HookPayload): boolean {
  return p.stop_hook_active || p.permission_mode === "plan";
}

/**
 * Opt-in hook trace (DEVCOACH_HOOK_DEBUG=1): one line per hook decision appended to
 * ~/.devcoach/hook.log, truncated past 256 KB. Never throws — observability must not
 * break a hook.
 */
function hookDebugLog(hook: string, sessionId: string | null, msg: string): void {
  if (process.env.DEVCOACH_HOOK_DEBUG !== "1") return;
  try {
    mkdirSync(db.DEVCOACH_DIR, { recursive: true });
    const file = join(db.DEVCOACH_DIR, "hook.log");
    if (existsSync(file) && statSync(file).size > 256 * 1024) writeFileSync(file, "");
    appendFileSync(
      file,
      `${localIso(new Date())} ${hook} ${(sessionId ?? "-").slice(0, 8)} ${msg}\n`,
    );
  } catch {
    // best-effort only
  }
}

/**
 * How a stop-stage cue reaches the model, per client — the one place that decides.
 *
 * - `context` (Claude Code): the Stop event's own `hookSpecificOutput.additionalContext`,
 *   "non-error feedback for Claude: the conversation continues so Claude can act on it"
 *   (accepted since Claude Code 2.1.163). The turn continues exactly as with a block, the next
 *   stop arrives with `stop_hook_active: true`, and nothing is drawn as a failure. An older
 *   Claude Code ignores the field: no cue from the Stop hook there (the prompt-stage prime
 *   still reaches it).
 * - `block` (Codex): `{decision: "block", reason}` — the agent refuses the stop and feeds
 *   `reason` to the model as the reason it must keep working. Codex's schema is a clone of
 *   the one Claude Code had before it could add context.
 * - `deny` (Gemini CLI): AfterAgent's `{decision: "deny", reason}` forces the retry that
 *   carries `reason`.
 *
 * Claude Code used to be `block` too, and drew every block as a hook failure ("Stop hook error
 * occurred", later "stop hook problem · ctrl+o to see") — on ANY blocking Stop hook, even a
 * minimal spec-perfect one. That notice is why the prompt-stage priming is the primary delivery
 * channel; it stays so, because a primed lesson closes the turn it belongs to and a Stop cue
 * costs one more model call.
 *
 * The `systemMessage` line tells the user what is going on ("🎓 devcoach: checking whether a
 * lesson is due…" — neutral on purpose: a cue legitimately resolved by a silent skip_lesson
 * must not read as a failed lesson). Every client shows it, in either form.
 */
const CUE_DELIVERY: Record<HookClient, "context" | "block" | "deny"> = {
  claude: "context",
  gemini: "deny",
  codex: "block",
};

function deliverCue(client: HookClient, cue: string, systemMessage?: string): StopCue {
  const delivery = CUE_DELIVERY[client];
  const out: StopCue =
    delivery === "context"
      ? { hookSpecificOutput: { hookEventName: "Stop", additionalContext: cue } }
      : { decision: delivery, reason: cue };
  if (systemMessage) out.systemMessage = systemMessage;
  return out;
}

/**
 * No DB yet → onboarding has not run. Cue WITHOUT creating coaching.db or any
 * marker file, so an interrupted onboarding leaves nothing behind and re-cues on
 * the next task. The artifacts appear only when complete_onboarding actually runs.
 * How the two operations it names are called is the transport's (see ./transport).
 */
export function buildOnboardCue(transport: Transport = currentTransport()): string {
  const { cue } = wording(transport);
  return (
    "devcoach: the user has no coaching profile yet. Ask them how they want to set it up " +
    "and STRONGLY recommend Automatic — devcoach scans their full Claude Code history " +
    `across all their projects (${cue.readOnboarding} for the detected stack and ` +
    "per-project evidence) so the profile reflects what they actually build. Also offer " +
    "Guided (a short conversation to map topics and confidence levels) and Import " +
    "(restore from a backup), but lead with Automatic; do not pick for them. After they " +
    `choose, build the profile and save it by ${cue.saveOnboarding} before ending your turn.`
  );
}

/** The legacy `onboard-hook` (the two-entry layout): cue onboarding while no profile exists. */
export function decideOnboard(payload: HookPayload): StopCue | null {
  if (shouldSuppressHook(payload)) return null;
  if (existsSync(db.DB_PATH)) {
    let ready: boolean;
    try {
      // Read-only on a newer database: complete_onboarding could not save anyway — stay silent.
      ready = db.withConnection(
        (conn) => db.compatOf(conn) !== null || db.isOnboardingComplete(conn).knowledge_ready,
      );
    } catch (err) {
      hookDebugLog("onboard-hook", payload.session_id, `error: ${err}`);
      return null;
    }
    if (ready) return null;
  }
  hookDebugLog("onboard-hook", payload.session_id, "onboarding cue");
  return deliverCue("claude", buildOnboardCue());
}

/**
 * How each client's model loads the devcoach skill: Claude Code has the Skill tool,
 * Gemini CLI the activate_skill tool, Codex picks skills by name. Only this sentence
 * varies per client — the rest of the cue and prime text is identical everywhere
 * (the Claude wording is the tuned original and must stay byte-for-byte stable).
 */
const SKILL_INVOCATION: Record<HookClient, { cue: string; prime: string }> = {
  claude: {
    cue: "Invoke the `devcoach` skill (Skill tool)",
    prime: "invoke the `devcoach` skill (Skill tool)",
  },
  gemini: {
    cue: "Activate the `devcoach` skill (activate_skill tool)",
    prime: "activate the `devcoach` skill (activate_skill tool)",
  },
  codex: {
    cue: "Activate the `devcoach` skill",
    prime: "activate the `devcoach` skill",
  },
};

/**
 * What either hook adds when the notebook is due for an update (core/notebook.ts). How it is done
 * comes with the briefing, which a conversation reads once: one that has been open for days read
 * it before the update was due, so it is asked to read it again.
 */
function notebookStep(transport: Transport): string {
  return (
    "The coaching notebook is due for an update too: before you choose what to teach, " +
    `${wording(transport).cue.readBriefing}, even if you have done so before in this ` +
    "conversation, and do what its `notebook_update` says."
  );
}

/** A decision's line in the trace, saying when the notebook's update went with it. */
const noteOf = (note: string, isNotebookDue: boolean): string =>
  isNotebookDue ? `${note}, notebook update due` : note;

/**
 * The cue is pure delegation: the devcoach *skill* is the single source of truth for
 * the full coaching flow — the cue makes the model load it deterministically via the
 * client's skill mechanism and repeats NONE of its rules (a duplicated copy drifts;
 * a drifted "output nothing" once ate the card entirely). It carries only what the
 * skill cannot know — that the notebook is due for its update — plus a fallback that keeps the
 * cue self-contained when the skill is not installed. The fallback is the one part that
 * says how an operation is called: those words are the transport's (see ./transport).
 */
export function buildLessonCue(
  isNotebookDue: boolean,
  client: HookClient = "claude",
  transport: Transport = currentTransport(),
): string {
  const { cue } = wording(transport);
  return (
    "devcoach: a lesson is due for the technical work just completed. Do it now — do not " +
    "acknowledge this message and do not explain what you are about to do.\n\n" +
    `${SKILL_INVOCATION[client].cue} NOW and follow it exactly — the skill is the single ` +
    "source of truth for the entire flow, including the explicit no-op when the completed " +
    "work does not warrant a lesson.\n" +
    (isNotebookDue ? `${notebookStep(transport)}\n` : "") +
    "\n" +
    `If the devcoach skill is not available, fall back to: ${cue.readBriefing}; ` +
    "pick ONE untaught profile topic at or above the user's confidence band; " +
    `${cue.saveLesson(
      "3–6 short paragraphs tied to the task, the last line a `💡 **Senior tip:**` when the " +
        "lesson has one, clean markdown: no '>' markers, no header, no title line",
    )}; THEN write the card as the FINAL ` +
    "message of the turn: ONE markdown blockquote where EVERY line starts with '>' (blank " +
    "lines and code lines too) — " +
    "first `> \\`🎓 devcoach\\` · [topic] · [level]`, then `> **[Title]**`, then the body you " +
    "saved, word for word — saving is not showing; the card in the final message is the only " +
    "thing the user sees. If instead the work does not warrant a lesson " +
    `(pure questions, chat, nothing technical), ${cue.declineCue}.\n\n` +
    "The rate-limit check is already done by this hook — skip it. Work in silence: " +
    `${cue.neverNarrate} ('checking your profile…'). Output only ` +
    "the lesson card (or nothing). No preamble, no meta-commentary."
  );
}

type StopDecision =
  | { kind: "silent"; note: string }
  | { kind: "onboard"; note: string }
  | { kind: "cue"; isNotebookDue: boolean; note: string };

/**
 * The whole per-stop decision on ONE connection inside ONE IMMEDIATE transaction:
 * a single lock/journal cycle, and atomic against a concurrent stop (two sessions
 * can never both cue from the same counter state).
 *
 * Order: forced-continuation suppression → onboarding → cue engine (plan mode, the course
 * pause the user may have asked for, pacing, rate limit).
 */
function evaluateStop(
  conn: DatabaseSync,
  payload: HookPayload,
  opts: { onboardCue: boolean },
): StopDecision {
  const plan = payload.permission_mode === "plan";
  if (db.compatOf(conn))
    return { kind: "silent", note: "read-only: database newer than this build" };
  if (payload.stop_hook_active) {
    coach.endForcedTurn(conn, payload.session_id);
    return { kind: "silent", note: "hook-forced continuation" };
  }
  if (!db.isOnboardingComplete(conn).knowledge_ready) {
    if (!opts.onboardCue || plan) return { kind: "silent", note: "onboarding not complete" };
    return { kind: "onboard", note: "onboarding cue (empty knowledge)" };
  }
  const d = coach.evaluateCue(conn, payload.session_id, { planMode: plan });
  if (!d.cue) return { kind: "silent", note: d.reason };
  const isNotebookDue = isNotebookUpdateDue(conn);
  return { kind: "cue", isNotebookDue, note: noteOf(d.reason, isNotebookDue) };
}

function stopDecision(
  hookName: string,
  payload: HookPayload,
  opts: { onboardCue: boolean; client: HookClient },
): StopCue | null {
  let decision: StopDecision;
  try {
    decision = db.withConnection((conn) =>
      db.withTransaction(conn, () => evaluateStop(conn, payload, opts)),
    );
  } catch (err) {
    hookDebugLog(hookName, payload.session_id, `error: ${err}`);
    return null;
  }
  hookDebugLog(hookName, payload.session_id, decision.note);
  switch (decision.kind) {
    case "onboard":
      return deliverCue(opts.client, buildOnboardCue());
    case "cue":
      return deliverCue(
        opts.client,
        buildLessonCue(decision.isNotebookDue, opts.client),
        "🎓 devcoach: checking whether a lesson is due…",
      );
    default:
      return null;
  }
}

/** The legacy `lesson-ready` (the two-entry layout): the lesson cue alone, never onboarding. */
export function decideLessonReady(payload: HookPayload): StopCue | null {
  // No DB → no profile yet. Stay silent without creating coaching.db.
  if (!existsSync(db.DB_PATH)) return null;
  return stopDecision("lesson-ready", payload, { onboardCue: false, client: "claude" });
}

/**
 * The stop-stage decision (one per stop): onboarding check first, then the
 * lesson-cue pipeline. Claude's Stop, Gemini's AfterAgent, and Codex's Stop all land
 * here — only the cue's delivery and the skill wording differ. `onboard-hook` +
 * `lesson-ready` remain for already-installed hooks; new installs wire only the
 * per-client stop hook.
 */
export function decideStop(payload: HookPayload, client: HookClient = "claude"): StopCue | null {
  const hookName = client === "claude" ? "stop-hook" : `${client}-stop-hook`;
  if (!existsSync(db.DB_PATH)) {
    if (payload.stop_hook_active || payload.permission_mode === "plan") return null;
    hookDebugLog(hookName, payload.session_id, "onboarding cue (no DB)");
    return deliverCue(client, buildOnboardCue());
  }
  return stopDecision(hookName, payload, { onboardCue: true, client });
}

export function buildPromptPrime(
  isNotebookDue: boolean,
  client: HookClient = "claude",
  transport: Transport = currentTransport(),
): string {
  const { cue } = wording(transport);
  const notebook = isNotebookDue ? ` ${notebookStep(transport)}` : "";
  return (
    "devcoach: the lesson pacing threshold will be reached at the end of this turn. Resolve " +
    "it before finishing:\n" +
    `- If this task is technical: ${SKILL_INVOCATION[client].prime} and follow it exactly ` +
    "to close your reply — the skill is the single source of truth for the entire lesson " +
    `flow.${notebook}\n` +
    `- If it is not technical: silently ${cue.declineCue} and output nothing about it.\n` +
    `- Either way, work in silence: ${cue.neverNarrate} ('checking your profile…').`
  );
}

/**
 * The prompt-stage event each client names differently; its `hookSpecificOutput` must
 * echo the client's own event name (required by Claude's and Codex's output schema,
 * typed the same way in Gemini's BeforeAgent output).
 */
const PROMPT_EVENT_NAME: Record<HookClient, string> = {
  claude: "UserPromptSubmit",
  gemini: "BeforeAgent",
  codex: "UserPromptSubmit",
};

/**
 * The prompt-stage decision (Claude/Codex UserPromptSubmit, Gemini BeforeAgent): a peek that
 * never bumps — the stop hook owns the counter. When this turn's stop would reach the pacing
 * threshold, prime the model up front via invisible additionalContext so the lesson lands
 * at the natural end of the reply, and mark this session as the one that was asked (the
 * only write, `coach.primeCue`); the stop hook stays as enforcement if it doesn't.
 */
export function decidePrompt(
  payload: HookPayload,
  client: HookClient = "claude",
): PromptPrime | null {
  const hookName = client === "claude" ? "prompt-hook" : `${client}-prompt-hook`;
  if (payload.permission_mode === "plan") return null;
  if (!existsSync(db.DB_PATH)) return null;
  let prime: { isNotebookDue: boolean } | null;
  try {
    // Read-only on a newer database: a primed lesson could not be saved — never prime.
    prime = db.withConnection((conn) =>
      db.compatOf(conn) === null && coach.primeCue(conn, payload.session_id)
        ? { isNotebookDue: isNotebookUpdateDue(conn) }
        : null,
    );
  } catch (err) {
    hookDebugLog(hookName, payload.session_id, `error: ${err}`);
    return null;
  }
  hookDebugLog(
    hookName,
    payload.session_id,
    prime ? noteOf("priming", prime.isNotebookDue) : "no prime",
  );
  if (!prime) return null;
  return {
    hookSpecificOutput: {
      hookEventName: PROMPT_EVENT_NAME[client],
      additionalContext: buildPromptPrime(prime.isNotebookDue, client),
    },
  };
}

/** One hook's decision: its payload in, what to hand back to the agent out (null: nothing). */
export type HookDecision = (payload: HookPayload) => HookOutput | null;

const HOOKS = new Map<string, HookDecision>([
  ["stop-hook", (payload) => decideStop(payload)],
  ["prompt-hook", (payload) => decidePrompt(payload)],
  ["gemini-stop-hook", (payload) => decideStop(payload, "gemini")],
  ["gemini-prompt-hook", (payload) => decidePrompt(payload, "gemini")],
  ["codex-stop-hook", (payload) => decideStop(payload, "codex")],
  ["codex-prompt-hook", (payload) => decidePrompt(payload, "codex")],
  ["onboard-hook", decideOnboard],
  ["lesson-ready", decideLessonReady],
]);

/**
 * Every hook, by the name an installed config runs it under (`devcoach <name>`): the three
 * clients' stop and prompt hooks, and the legacy pair. `src/bin.ts` keeps its own copy of the
 * names (it must decide before it loads anything); a test holds the two lists together.
 */
export const HOOK_NAMES: readonly string[] = [...HOOKS.keys()];

/** The decision of the hook called `name`, or undefined when no hook has that name. */
export function hookNamed(name: string): HookDecision | undefined {
  return HOOKS.get(name);
}
