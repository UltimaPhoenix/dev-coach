import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, describe, expect, it } from "vitest";
import * as coach from "../src/core/coach";
import * as courses from "../src/core/courses";
import * as db from "../src/core/db";
import { detectStack, mergeStacks } from "../src/core/detect";
import { detectGitContext } from "../src/core/git";
import {
  fillHighlighter,
  HIGHLIGHTER_PLACEHOLDER,
  hasCode,
  hasHighlighter,
  highlighterBlock,
  stripHighlighter,
} from "../src/core/highlighter";
import {
  languageOf,
  normalizeLanguage,
  normalizeTimestamp,
  parseLanguage,
  parseLesson,
} from "../src/core/models";
import { buildPromptForLevel, formatLessonForDisplay, stripCardChrome } from "../src/core/prompts";
import {
  buildSharePayload,
  renderShareText,
  type SharedCourse,
  ShareInputError,
} from "../src/core/share";
import { stripControlCharsDeep } from "../src/core/text";
import { VERSION } from "../src/version";

function freshDb(): DatabaseSync {
  return db.getInitializedConnection(join(mkdtempSync(join(tmpdir(), "dc-db-")), "c.db"));
}

const lesson = (over: Record<string, unknown> = {}) =>
  parseLesson({
    id: "l1",
    timestamp: "2026-06-16T10:00:00Z",
    topic_id: "python",
    categories: ["python", "perf"],
    title: "Generators",
    level: "mid",
    summary: "lazy",
    ...over,
  });

describe("models", () => {
  it("normalizes timestamps (naive→UTC, offset, clamp, date-only)", () => {
    expect(normalizeTimestamp("2025-01-15T20:30:00Z")).toBe("2025-01-15T20:30:00Z");
    expect(normalizeTimestamp("2025-01-15T20:30:00")).toBe("2025-01-15T20:30:00Z");
    expect(normalizeTimestamp("2025-01-15")).toBe("2025-01-15T00:00:00Z");
    expect(normalizeTimestamp("2025-01-15T20:30:00+02:00")).toBe("2025-01-15T18:30:00Z");
    expect(normalizeTimestamp("2999-01-01T00:00:00Z").startsWith("20")).toBe(true); // clamped
  });
  it("rejects bad timestamps", () => {
    expect(() => normalizeTimestamp("not-a-date")).toThrow();
    expect(() => parseLesson({ ...lesson(), timestamp: "nope" })).toThrow();
  });
  it("coerces optional fields to null and defaults", () => {
    const l = lesson();
    expect(l.body).toBeNull();
    expect(l.feedback).toBeNull();
    expect(l.starred).toBe(false);
  });
});

describe("language: auto or a language tag, checked by the runtime", () => {
  it("a language comes back canonical, with its English name", () => {
    expect(languageOf("it")).toEqual({ tag: "it", name: "Italian" });
    expect(languageOf(" IT ")).toEqual({ tag: "it", name: "Italian" });
    expect(languageOf("pt_br")).toEqual({ tag: "pt-BR", name: "Brazilian Portuguese" });
    expect(languageOf("zh-Hant")?.tag).toBe("zh-Hant");
    expect(languageOf("ita")).toEqual({ tag: "it", name: "Italian" }); // ISO 639-2 → 639-1
  });

  it("anything that is not a language has no name: auto, a word, a code nobody has", () => {
    for (const bad of ["auto", "", "italiano", "xx", "klingon", "a", "en-XX", "en-u-ca-gregory"]) {
      expect(languageOf(bad), bad).toBeNull();
    }
  });

  it("a typed value: empty or auto in any case is auto, a tag is canonical, the rest is refused", () => {
    expect(normalizeLanguage("")).toBe("auto");
    expect(normalizeLanguage("  ")).toBe("auto");
    expect(normalizeLanguage("AUTO")).toBe("auto");
    expect(normalizeLanguage("IT")).toBe("it");
    expect(normalizeLanguage("pt-br")).toBe("pt-BR");
    expect(normalizeLanguage("italiano")).toBeNull();
    expect(normalizeLanguage("xx")).toBeNull();
  });

  it("a stored value read back: invalid falls back to auto", () => {
    expect(parseLanguage("pt-BR")).toBe("pt-BR");
    expect(parseLanguage("klingon")).toBe("auto");
    expect(parseLanguage(undefined)).toBe("auto");
    expect(parseLanguage(42)).toBe("auto");
  });
});

describe("db lessons", () => {
  let c: DatabaseSync;
  afterEach(() => c?.close());
  it("inserts, reads, filters, paginates", () => {
    c = freshDb();
    db.insertLesson(c, lesson());
    db.insertLesson(
      c,
      lesson({
        id: "l2",
        topic_id: "docker",
        categories: ["docker"],
        level: "senior",
        title: "Layers",
        starred: true,
      }),
    );
    expect(db.getLessons(c)).toHaveLength(2);
    expect(db.getLessonById(c, "l1")?.topic_id).toBe("python");
    expect(db.getLessons(c, { category: "docker" }).map((l) => l.id)).toEqual(["l2"]);
    expect(db.getLessons(c, { level: "senior" })[0]?.id).toBe("l2");
    expect(db.getLessons(c, { starred: true })).toHaveLength(1);
    expect(db.getLessons(c, { search: "Generators" })[0]?.id).toBe("l1");
    // every word must match somewhere, in any order and across fields — not the literal phrase
    expect(db.getLessons(c, { search: "lazy generators" })[0]?.id).toBe("l1");
    expect(db.getLessons(c, { search: "python  lazy" })).toHaveLength(1);
    expect(db.getLessons(c, { search: "lazy kubernetes" })).toHaveLength(0);
    expect(db.getLessons(c, { page: 1, per_page: 1 })).toHaveLength(1);
    expect(db.getAllCategories(c)).toEqual(["docker", "perf", "python"]);
    expect(db.getDistinctColumn(c, "project")).toEqual([]);
    expect(() => db.getDistinctColumn(c, "evil")).toThrow();
  });
  it("date range, period, feedback filters", () => {
    c = freshDb();
    db.insertLesson(c, lesson());
    expect(db.getLessons(c, { date_from: "2026-06-16", date_to: "2026-06-16" })).toHaveLength(1);
    expect(db.getLessons(c, { date_to: "2020-01-01" })).toHaveLength(0);
    expect(db.getLessons(c, { period: "year" })).toHaveLength(1); // lesson dated today → within the year
    expect(db.getLessons(c, { feedback: "none" })).toHaveLength(1);
    db.setFeedback(c, "l1", "know");
    expect(db.getLessons(c, { feedback: "know" })).toHaveLength(1);
  });
  it("star, delete, taught, counts", () => {
    c = freshDb();
    db.insertLesson(c, lesson());
    expect(db.setStar(c, "l1", true)).toBe(true);
    expect(db.setStar(c, "missing", true)).toBe(false);
    expect(db.getTaughtTopicIds(c)).toEqual(["python"]);
    expect(db.countLessonsSince(c, "2000-01-01T00:00:00Z")).toBe(1);
    expect(db.getLastLessonTimestamp(c)).toBe("2026-06-16T10:00:00Z");
    expect(db.deleteLesson(c, "l1")).toBe(true);
    expect(db.deleteLesson(c, "l1")).toBe(false);
    expect(db.getLastLessonTimestamp(c)).toBeNull();
  });
});

describe("db knowledge + groups + settings", () => {
  let c: DatabaseSync;
  afterEach(() => c?.close());
  it("upserts, clamps, groups, usage defaults", () => {
    c = freshDb();
    db.upsertKnowledge(c, "python", 4);
    db.upsertKnowledge(c, "python", 99); // clamp to 10
    expect(db.getAllKnowledge(c).python).toBe(10);
    db.assignTopicToGroup(c, "python", "Languages");
    expect(db.getKnowledgeGroupList(c)[0]).toEqual({ name: "Languages", topics: ["python"] });
    expect(db.addGroup(c, "Backend")).toBe(true);
    expect(db.addGroup(c, "Backend")).toBe(false);
    db.unassignTopicFromGroup(c, "python");
    expect(db.getKnowledgeGroups(c).Languages).toEqual([]);
    expect(db.deleteGroup(c, "Backend")).toBe(true);
    expect(db.deleteKnowledge(c, "python")).toBe(true);
    expect(db.deleteKnowledge(c, "python")).toBe(false);
    expect(() => db.addGroup(c, "  ")).toThrow();
  });
  it("settings get/set + migration + onboarding flag", () => {
    c = freshDb();
    expect(db.getSettings(c)).toEqual({
      max_per_day: 2,
      min_gap_minutes: 240,
      ui_theme: "system",
      ui_home: "auto",
      nudge_every: 10,
      nudge_scope: "session",
      nudge_in_course: "continue",
      lesson_format: "quote-color",
      language: "auto",
      share_name: null,
    });
    db.setSetting(c, "max_per_day", "5");
    db.setSetting(c, "ui_theme", "dark");
    expect(db.getSettings(c).max_per_day).toBe(5);
    expect(db.getSettings(c).ui_theme).toBe("dark");
    db.setSetting(c, "min_gap_minutes", "0");
    c.exec("DELETE FROM settings WHERE key='min_gap_minutes'");
    db.setSetting(c, "min_hours_between", "3"); // legacy → 180
    expect(db.getSettings(c).min_gap_minutes).toBe(180);
    expect(db.isOnboardingComplete(c).knowledge_ready).toBe(false);
    db.upsertKnowledge(c, "x", 5);
    expect(db.isOnboardingComplete(c).knowledge_ready).toBe(true);
    db.insertLesson(c, lesson());
    expect(db.getUsageDefaults(c).repository).toBeNull();
  });
  it("nudge counter: per-session, global SUM, reset, prune", () => {
    c = freshDb();
    // per-session: each session counts independently
    expect(db.bumpNudge(c, "s1", "session")).toBe(1);
    expect(db.bumpNudge(c, "s1", "session")).toBe(2);
    expect(db.bumpNudge(c, "s2", "session")).toBe(1);
    // global: SUM across all sessions (s1=2, s2=1, s3=1 → 4)
    expect(db.bumpNudge(c, "s3", "global")).toBe(4);
    // with global pacing a recorded lesson restarts every counter
    db.resetNudge(c, "global");
    expect(db.bumpNudge(c, "s1", "session")).toBe(1);
    // prune keeps the table bounded to MAX_NUDGE_SESSIONS
    for (let i = 0; i < db.MAX_NUDGE_SESSIONS + 5; i++) db.bumpNudge(c, `p${i}`, "session");
    const n = Number((c.prepare("SELECT COUNT(*) AS n FROM nudge_state").get() as { n: number }).n);
    expect(n).toBeLessThanOrEqual(db.MAX_NUDGE_SESSIONS);
  });
  it("cue_state: pending lifecycle + resetNudge disarms", () => {
    c = freshDb();
    expect(db.getCueState(c)).toEqual({
      pending: false,
      last_cue_at: null,
      last_skip_reason: null,
    });
    db.bumpNudge(c, "s1", "session");
    db.markCuePending(c, "s1", "session");
    const armed = db.getCueState(c);
    expect(armed.pending).toBe(true);
    expect(armed.last_cue_at).not.toBeNull();
    // markCuePending also restarts pacing from zero
    expect(db.peekNudge(c, "s1", "session")).toBe(0);
    // skip resolves the whole window: pending disarmed AND counters restarted
    db.bumpNudge(c, "s1", "session");
    db.clearCuePending(c, "session", "nothing technical");
    expect(db.getCueState(c).pending).toBe(false);
    expect(db.getCueState(c).last_skip_reason).toBe("nothing technical");
    db.closeAnsweredTurn(c, "s1"); // the stop of the turn the cue forced
    expect(db.peekNudge(c, "s1", "session")).toBe(0);
    db.markCuePending(c, "s1", "session");
    db.resetNudge(c, "session"); // log_lesson path
    expect(db.getCueState(c).pending).toBe(false);
  });

  const pacedProfile = (every: number, scope: "session" | "global" = "session") => {
    const conn = freshDb();
    db.upsertKnowledge(conn, "ts", 5);
    db.setSetting(conn, "nudge_every", String(every));
    db.setSetting(conn, "nudge_scope", scope);
    db.setSetting(conn, "min_gap_minutes", "0");
    db.setSetting(conn, "max_per_day", "99");
    return conn;
  };
  const stops = (session: string, times: number) => {
    let last = coach.evaluateCue(c, session, { planMode: false });
    for (let i = 1; i < times; i++) last = coach.evaluateCue(c, session, { planMode: false });
    return last;
  };

  it("session pacing: one session's cue and its answer leave the other counters alone", () => {
    c = pacedProfile(5);
    stops("work", 3);
    expect(stops("chat", 5).cue).toBe(true);
    // the cue restarts the asked session only — and the retry window is its own
    expect(db.peekNudge(c, "chat", "session")).toBe(0);
    expect(db.peekNudge(c, "work", "session")).toBe(3);
    expect(stops("work", 1).reason).toBe("paced (4/5)");
    expect(stops("chat", 1).reason).toBe("paced (1/3 (retry window))");

    // skip_lesson answers the cue: chat restarts at the full threshold, work is untouched
    db.clearCuePending(c, "session", "not technical");
    db.closeAnsweredTurn(c, "chat"); // the stop of the turn the cue forced
    expect(db.peekNudge(c, "work", "session")).toBe(4);
    expect(stops("chat", 1).reason).toBe("paced (1/5)");
    // …and work still cues on its own fifth stop
    expect(stops("work", 1).cue).toBe(true);

    // a lesson answers it the same way
    db.resetNudge(c, "session");
    db.closeAnsweredTurn(c, "work");
    expect(db.peekNudge(c, "work", "session")).toBe(0);
    expect(db.peekNudge(c, "chat", "session")).toBe(1);
  });

  it("session pacing: a lesson nobody was asked for restarts no counter", () => {
    c = pacedProfile(5);
    stops("work", 4);
    db.resetNudge(c, "session");
    expect(db.peekNudge(c, "work", "session")).toBe(4);
  });

  it("global pacing: sessions count together, restart together and share the retry window", () => {
    c = pacedProfile(5, "global");
    stops("a", 2);
    expect(stops("b", 3).cue).toBe(true);
    expect(db.listNudgeSessions(c)).toEqual([]);
    expect(stops("a", 1).reason).toBe("paced (1/3 (retry window))");
    db.clearCuePending(c, "global", "not technical");
    expect(db.listNudgeSessions(c)).toEqual([]);
    expect(stops("b", 1).reason).toBe("paced (1/5)");
  });

  const activeCourse = (id: string) => ({
    id,
    lesson_id: null,
    topic_id: "ts",
    title: "A course",
    goal: null,
    prerequisites: [],
    status: "active" as const,
    created_at: "2026-09-19T10:00:00Z",
    updated_at: "2026-09-19T10:00:00Z",
    completed_at: null,
  });

  it("a course in progress does not silence the coach, unless nudge_in_course=pause", () => {
    c = pacedProfile(3);
    db.insertCourse(c, activeCourse("weeks-long"));
    // the default: the course is one conversation among many — stops count and cue as usual
    expect(stops("work", 2).reason).toBe("paced (2/3)");
    expect(coach.explainCue(c, "work").wouldCue).toBe(true);
    expect(coach.primeCue(c, "work")).toBe(true);
    expect(stops("work", 1).cue).toBe(true);
    db.clearCuePending(c, "session", "answered");
    db.closeAnsweredTurn(c, "work");

    // opted in: cues wait for the course, and the waiting stops are not counted
    db.setSetting(c, "nudge_in_course", "pause");
    expect(stops("work", 5)).toMatchObject({
      cue: false,
      reason: "course in progress — cues paused",
    });
    expect(db.peekNudge(c, "work", "session")).toBe(0);
    const paused = coach.explainCue(c, "work");
    expect(paused.wouldCue).toBe(false);
    expect(paused.reasons).toEqual(["course in progress — cues paused (nudge_in_course=pause)"]);
    expect(coach.primeCue(c, "work")).toBe(false);
    expect(db.isSessionAsked(c, "work")).toBe(false);

    // …until the course is over
    db.updateCourseStatus(c, "weeks-long", "completed", "2026-09-20T10:00:00Z");
    expect(stops("work", 3).cue).toBe(true);
  });

  it("nudge_every 0 is off: no stop counts, no prompt primes, and a number resumes the count", () => {
    c = pacedProfile(3);
    expect(stops("work", 2).reason).toBe("paced (2/3)");

    db.setSetting(c, "nudge_every", "0");
    expect(stops("work", 5)).toMatchObject({
      cue: false,
      reason: "lesson cues are off — lessons only on request",
    });
    expect(db.peekNudge(c, "work", "session")).toBe(2); // nothing counted while off
    const off = coach.explainCue(c, "work");
    expect(off.wouldCue).toBe(false);
    expect(off.reasons).toEqual(["lesson cues are off — lessons only on request (nudge_every=0)"]);
    expect(coach.primeCue(c, "work")).toBe(false);
    expect(db.isSessionAsked(c, "work")).toBe(false);

    // back on: the count resumes where it stopped
    db.setSetting(c, "nudge_every", "3");
    expect(coach.explainCue(c, "work").wouldCue).toBe(true);
    expect(stops("work", 1).cue).toBe(true);
  });

  it("primeCue marks the session it asks, and only when the next stop would cue", () => {
    c = pacedProfile(3);
    stops("work", 2);
    stops("chat", 1);
    expect(coach.primeCue(c, "chat")).toBe(false);
    expect(db.isSessionAsked(c, "chat")).toBe(false);
    expect(coach.primeCue(c, "work")).toBe(true);
    expect(db.isSessionAsked(c, "work")).toBe(true);
    expect(db.peekNudge(c, "work", "session")).toBe(2); // a prime never counts

    // answered inside the primed turn: the stop that follows is silent, chat kept its stop
    db.clearCuePending(c, "session", "not technical");
    expect(stops("work", 1).reason).toBe("paced (0/3)");
    expect(db.peekNudge(c, "chat", "session")).toBe(1);

    // an ignored prime is enforced by the stop hook, as before — at the full threshold, which
    // the note says: being asked by a prime is not a retry
    stops("work", 2);
    expect(coach.primeCue(c, "work")).toBe(true);
    expect(coach.explainCue(c, "work").reasons.join()).toContain("reaches the threshold (3/3)");
    expect(stops("work", 1)).toMatchObject({ cue: true, reason: "cue (3/3)" });

    // no session id (a client that sends none) still primes and marks its shared counter
    db.setSetting(c, "nudge_every", "1");
    expect(coach.primeCue(c, null)).toBe(true);
    expect(db.isSessionAsked(c, "__nosession__")).toBe(true);
  });

  for (const scope of ["session", "global"] as const) {
    it(`an answer holds for the turn it is given in, at every pace (${scope})`, () => {
      c = pacedProfile(1, scope);
      const answers = [
        () => db.clearCuePending(c, scope, "not technical"),
        () => db.resetNudge(c, scope), // a lesson, with no gap between lessons
      ];
      for (const answer of answers) {
        // primed and answered: the stop of that turn does not ask again, the next turn does
        expect(coach.primeCue(c, "work")).toBe(true);
        answer();
        expect(stops("work", 1)).toMatchObject({ cue: false, reason: "paced (0/1)" });
        // ignored: the stop asks, the answer comes in the turn it forces, and the next turn counts
        expect(coach.primeCue(c, "work")).toBe(true);
        expect(stops("work", 1).cue).toBe(true);
        answer();
        db.closeAnsweredTurn(c, "work");
        expect(db.peekNudge(c, "work", scope)).toBe(0);
      }

      // a longer pace: a full count of turns between two questions, not one less
      db.setSetting(c, "nudge_every", "3");
      stops("work", 2);
      expect(coach.primeCue(c, "work")).toBe(true);
      db.clearCuePending(c, scope, "not technical");
      expect(stops("work", 1).reason).toBe("paced (0/3)");
      expect(db.listNudgeSessions(c)[0]?.interactions).toBe(0);
      expect(stops("work", 2).reason).toBe("paced (2/3)");
      expect(coach.explainCue(c, "work").wouldCue).toBe(true);
    });
  }

  it("evaluateCue: gates in order, resets on emission, retries, counts plan mode", () => {
    c = freshDb();
    const opts = { planMode: false };
    expect(coach.evaluateCue(c, "s1", opts).reason).toContain("onboarding");

    db.upsertKnowledge(c, "ts", 5);
    db.setSetting(c, "nudge_every", "5");
    db.setSetting(c, "min_gap_minutes", "0");
    db.setSetting(c, "max_per_day", "99");

    // pacing: 4 silent stops, cue on the 5th, counter reset + retry armed
    for (let i = 1; i <= 4; i++) {
      const d = coach.evaluateCue(c, "s1", opts);
      expect(d.cue).toBe(false);
      expect(d.reason).toContain(`paced (${i}/5)`);
    }
    const cue = coach.evaluateCue(c, "s1", opts);
    expect(cue.cue).toBe(true);
    expect(cue.nextLessonNumber).toBe(1);
    expect(db.getCueState(c).pending).toBe(true);
    // retry window: threshold drops to min(3, nudge_every)
    expect(coach.evaluateCue(c, "s1", opts).reason).toContain("paced (1/3");
    expect(coach.evaluateCue(c, "s1", opts).cue).toBe(false);
    expect(coach.evaluateCue(c, "s1", opts).cue).toBe(true);

    // plan mode: never counts and never cues
    db.resetNudge(c, "session");
    coach.endForcedTurn(c, "s1");
    for (let i = 1; i <= 4; i++) coach.evaluateCue(c, "s1", opts);
    const plan = coach.evaluateCue(c, "s1", { planMode: true });
    expect(plan.cue).toBe(false);
    expect(plan.reason).toContain("plan mode (not counted)");
    expect(db.peekNudge(c, "s1", "session")).toBe(4); // the plan-mode stop did NOT count
    expect(coach.evaluateCue(c, "s1", opts).cue).toBe(true); // 5th real stop cues

    // rate limited: accumulates without cueing and without arming the retry
    db.resetNudge(c, "session");
    coach.endForcedTurn(c, "s1");
    db.setSetting(c, "max_per_day", "0");
    for (let i = 1; i <= 5; i++) coach.evaluateCue(c, "s1", opts);
    const limited = coach.evaluateCue(c, "s1", opts);
    expect(limited.cue).toBe(false);
    expect(limited.reason).toContain("rate limited");
    expect(db.getCueState(c).pending).toBe(false);
    db.setSetting(c, "max_per_day", "99");
    expect(coach.evaluateCue(c, "s1", opts).cue).toBe(true); // first allowed stop cues

    // nudge_every=1 → every eligible stop cues
    db.setSetting(c, "nudge_every", "1");
    expect(coach.evaluateCue(c, "s1", opts).cue).toBe(true);
    expect(coach.evaluateCue(c, "s1", opts).reason).toBe("cue (1/1)");
  });

  it("explainCue: read-only dry run of the next stop", () => {
    c = freshDb();
    expect(coach.explainCue(c, "s1").wouldCue).toBe(false); // onboarding incomplete
    db.upsertKnowledge(c, "ts", 5);
    db.setSetting(c, "nudge_every", "2");
    db.setSetting(c, "min_gap_minutes", "0");
    db.setSetting(c, "max_per_day", "99");
    const below = coach.explainCue(c, "s1");
    expect(below.wouldCue).toBe(false);
    expect(below.reasons.join()).toContain("1/2");
    expect(db.peekNudge(c, "s1", "session")).toBe(0); // never bumps
    db.bumpNudge(c, "s1", "session");
    expect(coach.explainCue(c, "s1").wouldCue).toBe(true);
    db.setSetting(c, "max_per_day", "0");
    const limited = coach.explainCue(c, "s1");
    expect(limited.wouldCue).toBe(false);
    expect(limited.reasons.join()).toContain("rate limited");
  });

  it("backup → restore round-trip", () => {
    c = freshDb();
    db.upsertKnowledge(c, "python", 4);
    db.assignTopicToGroup(c, "python", "Languages");
    db.insertLesson(c, lesson());
    const zip = db.createBackupZip(c);
    const c2 = freshDb();
    const r = db.restoreBackupZip(c2, zip);
    expect(r.topics).toBe(1);
    expect(r.lessons).toBe(1);
    expect(db.getLessons(c2)).toHaveLength(1);
    // duplicate import is skipped
    const r2 = db.restoreBackupZip(c2, zip);
    expect(r2.skipped).toBe(1);
    c2.close();
  });
  it("import lessons reports invalid", () => {
    c = freshDb();
    const res = db.importLessons(c, [lesson(), { bad: true }]);
    expect(res.inserted).toBe(1);
    expect(res.invalid).toBe(1);
  });
});

describe("coach", () => {
  let c: DatabaseSync;
  afterEach(() => c?.close());
  it("rate limit: allowed, daily cap, gap", () => {
    c = freshDb();
    expect(coach.checkRateLimit(c).allowed).toBe(true);
    db.setSetting(c, "max_per_day", "1");
    db.setSetting(c, "min_gap_minutes", "0");
    db.insertLesson(c, lesson({ id: "a", timestamp: new Date().toISOString() }));
    expect(coach.checkRateLimit(c).allowed).toBe(false); // daily cap reached
    db.setSetting(c, "max_per_day", "10");
    db.setSetting(c, "min_gap_minutes", "240");
    const r = coach.checkRateLimit(c);
    expect(r.allowed).toBe(false); // too soon
    expect(r.reason).toContain("Too soon");
  });
  it("profile, delta, feedback, stats, taught", () => {
    c = freshDb();
    db.upsertKnowledge(c, "python", 4);
    expect(coach.getProfile(c).knowledge[0]?.topic).toBe("python");
    expect(coach.applyKnowledgeDelta(c, "python", 2)).toBe(6);
    expect(coach.applyKnowledgeDelta(c, "newtopic", 1)).toBe(6); // base 5 + 1
    db.insertLesson(c, lesson());
    expect(coach.recordFeedback(c, "l1", "know")).toMatchObject({
      topic_id: "python",
      previous: null,
      delta: 1,
    });
    expect(db.getAllKnowledge(c).python).toBe(7); // 6 after the +2 delta above, +1 for know
    // understood / dont_know never move confidence; leaving `know` undoes its +1; idempotent
    expect(coach.recordFeedback(c, "l1", "understood")).toMatchObject({
      previous: "know",
      delta: -1,
    });
    expect(db.getAllKnowledge(c).python).toBe(6);
    expect(coach.recordFeedback(c, "l1", "dont_know")).toMatchObject({
      previous: "understood",
      delta: 0,
    });
    expect(coach.recordFeedback(c, "l1", "dont_know")).toMatchObject({ delta: 0 });
    expect(db.getAllKnowledge(c).python).toBe(6);
    expect(coach.recordFeedback(c, "missing", "know")).toBeNull();
    const stats = coach.getStats(c);
    expect(stats.total_lessons).toBe(1);
    expect((stats.weakest_topics as unknown[]).length).toBeGreaterThan(0);
    expect(coach.listTaughtTopics(c)).toEqual(["python"]);
  });
});

describe("prompts", () => {
  it("formats a lesson card and level prompts", () => {
    const out = formatLessonForDisplay(lesson({ body: "Lazy evaluation defers work.\n\n💡 tip" }));
    // One blockquote: every line behind ">", blank lines as a bare ">" so the rail never breaks.
    expect(out).toBe(
      [
        "> `🎓 devcoach` · python · mid",
        ">",
        "> **Generators**",
        ">",
        "> Lazy evaluation defers work.",
        ">",
        "> 💡 tip",
      ].join("\n"),
    );
    // body missing → summary is the card text
    expect(formatLessonForDisplay(lesson({ body: null }))).toContain("> lazy");
    expect(buildPromptForLevel("docker", "ctx", 2)).toContain("beginner");
    expect(buildPromptForLevel("docker", "ctx", 5)).toContain("intermediate");
    expect(buildPromptForLevel("docker", "ctx", 8)).toContain("senior-level");
    expect(buildPromptForLevel("docker", "ctx", 10)).toBe("");
  });
});

describe("stripCardChrome: the stored lesson is the body, never the chat card", () => {
  const body = [
    "Two writers met: the second one failed at once.",
    "",
    "```ts",
    'db.exec("PRAGMA busy_timeout = 5000");',
    "",
    "await write(); // a blank line inside the code survives",
    "```",
    "",
    "- a list item",
    "",
    "💡 **Senior tip:** keep write transactions short.",
  ].join("\n");
  const title = "busy_timeout is a ceiling, not a queue";
  const card = formatLessonForDisplay(lesson({ topic_id: "sqlite", level: "mid", title, body }));
  const ask = "Did that land? ✅ knew it (y) · 💡 understood (u) · ❌ couldn't follow (n)";

  it("a clean body is left exactly as it is", () => {
    expect(stripCardChrome(body, title)).toBe(body);
  });

  it("the whole card (as written in the chat, feedback line too) comes back to the body", () => {
    expect(stripCardChrome(card, title)).toBe(body);
    expect(stripCardChrome(`${card}\n\n${ask}\n`, title)).toBe(body);
    expect(stripCardChrome(card.replace(/\n/g, "\r\n"), title)).toBe(body);
  });

  it("a card with lines the model forgot to quote still loses its chrome", () => {
    // the code lines without "> ": the quoted header says it is a card all the same
    const sloppy = card.replace(/^> (```|db\.exec|await)/gm, "$1");
    expect(sloppy).not.toBe(card);
    expect(stripCardChrome(sloppy, title)).toBe(body);
  });

  it("the card of earlier versions (bands, a title line with category · level) comes off too", () => {
    const old = [
      "### ──────── 🎓 devcoach ────────",
      `**${title}** · SQLite · Mid`,
      "",
      body,
      "### ──────── sqlite · mid ────────",
      "",
      ask,
    ].join("\n");
    expect(stripCardChrome(old, title)).toBe(body);
  });

  it("a passage the lesson quotes on purpose stays, and so does a bold line that is not the title", () => {
    const own = "**Why it matters**\n\nThe docs say:\n\n> one writer at a time\n\nSo retry.";
    expect(stripCardChrome(own, title)).toBe(own);
  });

  it("nothing but chrome → the input is kept rather than storing an empty lesson", () => {
    expect(stripCardChrome("> `🎓 devcoach` · sqlite · mid\n>", title)).toBe(
      "> `🎓 devcoach` · sqlite · mid\n>",
    );
  });
});

describe("detect + git", () => {
  it("detects a JS/Docker/python stack", () => {
    const dir = mkdtempSync(join(tmpdir(), "dc-stack-"));
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ dependencies: { react: "1", express: "1" } }),
    );
    writeFileSync(join(dir, "Dockerfile"), "FROM node");
    writeFileSync(join(dir, "pyproject.toml"), "fastapi\ndjango");
    mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
    writeFileSync(join(dir, ".github", "workflows", "ci.yml"), "on: push");
    writeFileSync(join(dir, "Package.swift"), "// swift-tools-version:6.0");
    mkdirSync(join(dir, "Thing.xcodeproj")); // *.xcodeproj is a directory entry
    const stack = detectStack(dir);
    expect(stack.javascript).toBe(6);
    expect(stack.react).toBe(6);
    expect(stack.express).toBe(6);
    expect(stack.docker).toBe(7);
    expect(stack.fastapi).toBe(6);
    expect(stack.django).toBe(6);
    expect(stack.github_actions).toBe(6);
    expect(stack.swift).toBe(6);
    expect(detectStack(join(tmpdir(), "does-not-exist-xyz"))).toEqual({});
  });
  it("mergeStacks keeps the highest confidence per topic", () => {
    expect(mergeStacks({ go: 5, docker: 7 }, { go: 6 }, {})).toEqual({ go: 6, docker: 7 });
    expect(mergeStacks()).toEqual({});
  });
  it("detectGitContext returns the expected shape", () => {
    const ctx = detectGitContext();
    expect(ctx).toHaveProperty("folder");
    expect(ctx).toHaveProperty("repository_platform");
    expect(typeof ctx.folder).toBe("string");
  });
});

describe("control-character strip (core/text)", () => {
  it("stripControlCharsDeep walks plain objects and arrays, and leaves other values alone", () => {
    const when = new Date(0);
    const bare = Object.assign(Object.create(null), { name: "a\x1b[2Jb" });
    expect(
      stripControlCharsDeep({
        n: 1,
        ok: true,
        none: null,
        when,
        bare,
        list: ["x\x07", { body: "l1\n\x1bcl2" }],
      }),
    ).toEqual({
      n: 1,
      ok: true,
      none: null,
      when,
      bare: { name: "ab" },
      list: ["x", { body: "l1\nl2" }],
    });
    expect(stripControlCharsDeep({ title: "a\nb", summary: "a\nb" })).toEqual({
      title: "a b",
      summary: "a\nb",
    });
  });
});

describe("lesson sharing — storage & pacing", () => {
  let c: DatabaseSync | undefined;
  afterEach(() => c?.close());

  const payloadFor = (id: string, sharedBy: string | null = "Ada") =>
    buildSharePayload(lesson({ id, topic_id: "docker", title: `Shared ${id}` }), {
      includeContext: false,
      sharedBy,
    });

  it("migrates a v2 database in place: new columns, user_version 3, imports work", () => {
    const path = join(mkdtempSync(join(tmpdir(), "dc-db-")), "old.db");
    const old = db.getInitializedConnection(path);
    old.exec("ALTER TABLE lessons DROP COLUMN imported");
    old.exec("ALTER TABLE lessons DROP COLUMN shared_by");
    old.exec("PRAGMA user_version = 2");
    old.close();
    c = db.getInitializedConnection(path);
    const cols = (c.prepare("PRAGMA table_info(lessons)").all() as { name: string }[]).map(
      (r) => r.name,
    );
    expect(cols).toContain("imported");
    expect(cols).toContain("shared_by");
    expect((c.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(
      db.SCHEMA_VERSION,
    );
    expect(coach.importSharedLesson(c, payloadFor("m1")).inserted).toBe(1);
  });

  it("migrates a v6 database in place: nudge_state gains `asked`, the counters survive", () => {
    const path = join(mkdtempSync(join(tmpdir(), "dc-db-")), "v6.db");
    const old = db.getInitializedConnection(path);
    old.exec("ALTER TABLE nudge_state DROP COLUMN asked");
    old.exec(
      "INSERT INTO nudge_state (session_id, interactions, updated_at) VALUES ('s1', 4, 'x')",
    );
    old.exec("PRAGMA user_version = 6");
    old.close();
    c = db.getInitializedConnection(path);
    expect(db.peekNudge(c, "s1", "session")).toBe(4);
    expect(db.isSessionAsked(c, "s1")).toBe(false);
    db.markSessionAsked(c, "s1");
    expect(db.isSessionAsked(c, "s1")).toBe(true);
    expect((c.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(
      db.SCHEMA_VERSION,
    );
  });

  it("v4 rewrites pre-existing dont_know answers to understood — once", () => {
    const path = join(mkdtempSync(join(tmpdir(), "dc-db-")), "v3.db");
    const old = db.getInitializedConnection(path);
    db.insertLesson(old, lesson({ id: "old", feedback: "dont_know" }));
    // a genuine pre-v4 file: no ledger, no course tables, stamp 3
    old.exec("DELETE FROM schema_migrations; DROP TABLE course_steps; DROP TABLE courses;");
    old.exec("PRAGMA user_version = 3");
    old.close();
    c = db.getInitializedConnection(path);
    expect(db.getLessonById(c, "old")?.feedback).toBe("understood");
    // a fresh answer on a v4 database is what the user meant: couldn't follow
    db.insertLesson(c, lesson({ id: "fresh", feedback: "dont_know" }));
    c.close();
    c = db.getInitializedConnection(path);
    expect(db.getLessonById(c, "fresh")?.feedback).toBe("dont_know");
  });

  it("v8 turns a stored nudge_every 0 into 1 — once: a 0 set afterwards is the user's off", () => {
    const path = join(mkdtempSync(join(tmpdir(), "dc-db-")), "v7.db");
    const old = db.getInitializedConnection(path);
    // a v7 file where 0 still meant "a cue on every reply"
    db.setSetting(old, "nudge_every", "0");
    old.exec("DELETE FROM schema_migrations WHERE name = 'v8-nudge-every-zero-is-one'");
    old.exec("PRAGMA user_version = 7");
    old.close();
    c = db.getInitializedConnection(path);
    expect(db.getSettings(c).nudge_every).toBe(1); // same behaviour as before: every reply
    // now 0 is off, and it stays 0 across reopenings and a stamp an older build lowered
    db.setSetting(c, "nudge_every", "0");
    c.exec("PRAGMA user_version = 7");
    c.close();
    c = db.getInitializedConnection(path);
    expect(db.getSettings(c).nudge_every).toBe(0);
    // any other value is left alone
    db.setSetting(c, "nudge_every", "25");
    c.exec("DELETE FROM schema_migrations WHERE name = 'v8-nudge-every-zero-is-one'");
    c.exec("PRAGMA user_version = 7");
    c.close();
    c = db.getInitializedConnection(path);
    expect(db.getSettings(c).nudge_every).toBe(25);
  });

  it("a stamp downgraded by an older build never repeats the v4 rewrite (ledger)", () => {
    const path = join(mkdtempSync(join(tmpdir(), "dc-db-")), "downgraded.db");
    const fresh = db.getInitializedConnection(path);
    db.insertLesson(fresh, lesson({ id: "fresh", feedback: "dont_know" }));
    fresh.exec("PRAGMA user_version = 3"); // what 2.4.0 does to a newer file
    fresh.close();
    c = db.getInitializedConnection(path);
    expect(db.getLessonById(c, "fresh")?.feedback).toBe("dont_know");
    expect((c.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(
      db.SCHEMA_VERSION,
    );
    expect(c.prepare("SELECT name FROM schema_migrations ORDER BY name").all()).toEqual([
      { name: "v4-feedback-understood" },
      { name: "v8-nudge-every-zero-is-one" },
    ]);
    // a pre-ledger v5 file (courses table, no ledger, stamp 3) is recognised the same way
    c.exec("DELETE FROM schema_migrations; PRAGMA user_version = 3");
    c.close();
    c = db.getInitializedConnection(path);
    expect(db.getLessonById(c, "fresh")?.feedback).toBe("dont_know");
  });

  it("a newer database opens read-only: reads work, writes are refused with both versions", () => {
    const path = join(mkdtempSync(join(tmpdir(), "dc-db-")), "newer.db");
    const writer = db.getInitializedConnection(path);
    db.insertLesson(writer, lesson({ id: "l1" }));
    expect(db.getSchemaMeta(writer)).toEqual({
      upgradedBy: VERSION,
      minApp: db.SCHEMA_MIN_APP_VERSION,
    });
    expect(db.compatOf(writer)).toBeNull();
    writer.exec("PRAGMA user_version = 99");
    writer.close();

    c = db.getInitializedConnection(path);
    const compat = db.compatOf(c);
    expect(compat).toEqual({
      readOnly: true,
      dbSchema: 99,
      appSchema: db.SCHEMA_VERSION,
      upgradedBy: VERSION,
      minApp: db.SCHEMA_MIN_APP_VERSION,
    });
    expect(db.getLessonById(c, "l1")?.id).toBe("l1"); // reads
    expect(() => db.withTransaction(c, () => 1)).toThrow(db.SchemaTooNewError); // transactional writes
    const msg = db.readOnlyMessage(compat as db.SchemaCompat);
    expect(msg).toContain(`devcoach ${VERSION} (schema v${db.SCHEMA_VERSION})`);
    expect(msg).toContain("schema v99");
    expect(msg).toContain(db.SCHEMA_MIN_APP_VERSION);
    c.close();
    // non-transactional writes surface as the same error through withConnection
    expect(() => db.withConnection((conn) => db.setStar(conn, "l1", true), path)).toThrow(
      db.SchemaTooNewError,
    );
    // …and nothing was touched: the stamp stays 99, no DDL ran
    c = db.getConnection(path);
    expect((c.prepare("PRAGMA user_version").get() as { user_version: number }).user_version).toBe(
      99,
    );
  });

  it("an imported lesson is ours (taught topic, feedback works) but never touches pacing", () => {
    c = freshDb();
    db.setSetting(c, "max_per_day", "1");
    const r = coach.importSharedLesson(c, payloadFor("p1"));
    expect(r).toMatchObject({ kind: "shared", inserted: 1, duplicated: 0, topic_tracked: false });
    expect(r.lesson).toMatchObject({
      id: "p1",
      imported: true,
      shared_by: "Ada",
      feedback: null,
      starred: false,
    });
    // dated "now" yet invisible to the daily budget and the min-gap…
    expect(coach.checkRateLimit(c)).toEqual({ allowed: true });
    expect(db.getLastLessonTimestamp(c)).toBeNull();
    expect(coach.getStats(c)).toMatchObject({
      total_lessons: 1,
      lessons_last_24h: 0,
      imported_lessons: 1,
    });
    // …but taught, and feedback calibrates the profile as for any lesson.
    expect(db.getTaughtTopicIds(c)).toEqual(["docker"]);
    expect(coach.recordFeedback(c, "p1", "know")?.topic_id).toBe("docker");
    expect(db.getAllKnowledge(c).docker).toBe(6);
    // an own lesson right after still counts as usual
    db.insertLesson(c, lesson({ id: "own", timestamp: new Date() }));
    expect(coach.checkRateLimit(c).allowed).toBe(false);
  });

  it("re-importing the same share is a duplicate; an own lesson with the same slug is never clobbered", () => {
    c = freshDb();
    db.insertLesson(c, lesson({ id: "same-slug", title: "My own lesson" }));
    const first = coach.importSharedLesson(c, payloadFor("same-slug"));
    expect(first.inserted).toBe(1);
    expect(first.lesson?.id).toBe("same-slug-shared");
    expect(db.getLessonById(c, "same-slug")?.title).toBe("My own lesson");
    const again = coach.importSharedLesson(c, payloadFor("same-slug"));
    expect(again).toMatchObject({ inserted: 0, duplicated: 1 });
    expect(again.lesson?.id).toBe("same-slug-shared");
    // the same slug from a different sender is a different lesson
    const other = coach.importSharedLesson(c, payloadFor("same-slug", "Bob"));
    expect(other.inserted).toBe(1);
    expect(other.lesson?.id).toBe("same-slug-shared-2");
    expect(
      db
        .getLessons(c, { imported: true })
        .map((l) => l.id)
        .sort(),
    ).toEqual(["same-slug-shared", "same-slug-shared-2"]);
    expect(db.getLessons(c, { imported: false }).map((l) => l.id)).toEqual(["same-slug"]);
    // by sender: exact match on the filter, substring (case-insensitive) through search
    expect(db.getLessons(c, { shared_by: "Bob" }).map((l) => l.id)).toEqual(["same-slug-shared-2"]);
    expect(db.getLessons(c, { shared_by: "bob" })).toEqual([]);
    expect(db.getLessons(c, { search: "bob" }).map((l) => l.id)).toEqual(["same-slug-shared-2"]);
    expect(db.listSharedBy(c)).toEqual(["Ada", "Bob"]);
    // batch delete: unknown ids are ignored, the count is what actually went
    expect(db.deleteLessons(c, [])).toBe(0);
    expect(db.deleteLessons(c, ["same-slug-shared", "ghost"])).toBe(1);
    expect(db.deleteLessons(c, ["same-slug-shared"])).toBe(0);
    expect(
      db
        .getLessons(c)
        .map((l) => l.id)
        .sort(),
    ).toEqual(["same-slug", "same-slug-shared-2"]);
  });

  it("topic_tracked is an own-property check (a topic named like an Object.prototype key is not 'tracked')", () => {
    c = freshDb();
    const p = payloadFor("proto-topic");
    p.lesson.topic_id = "toString";
    expect(coach.importSharedLesson(c, p).topic_tracked).toBe(false);
    db.upsertKnowledge(c, "toString", 5);
    const q = payloadFor("proto-topic", "Bob");
    q.lesson.topic_id = "toString";
    expect(coach.importSharedLesson(c, q).topic_tracked).toBe(true);
  });

  it("many senders sharing the same slug all import (suffixes are generated, not a fixed list)", () => {
    c = freshDb();
    const ids = ["Ann", "Bob", "Cid", "Dee", "Eve", "Fay"].map(
      (who) => coach.importSharedLesson(c, payloadFor("popular", who)).lesson?.id,
    );
    expect(ids).toEqual([
      "popular",
      "popular-shared",
      "popular-shared-2",
      "popular-shared-3",
      "popular-shared-4",
      "popular-shared-5",
    ]);
  });

  it("importSharedLesson strips control characters: someone else's text is stored inert", () => {
    const ESC = "\x1b";
    const BEL = "\x07";
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the test looks for control characters
    const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u{202a}-\u{202e}\u{2066}-\u{2069}]/u;
    c = freshDb();
    const p = payloadFor("evil");
    p.lesson.title = `Cache mounts${ESC}[2J${ESC}[3J${ESC}[H survive`;
    p.lesson.summary = `See ${ESC}]8;;file:///etc/passwd${BEL}the guide${ESC}]8;;${BEL}.${ESC}]52;c;ZWNobw==${BEL}`;
    p.lesson.body = `Line one\x9b2J\n\n${ESC}]8;;javascript:alert(1)${ESC}\\docs${ESC}]8;;${ESC}\\ invoice\u{202e}fdp.exe\x07\tend`;
    p.lesson.topic_id = `docker${BEL}`;
    p.lesson.categories = [`dev${ESC}[31mops`];
    p.lesson.task_context = `ctx${ESC}c\nhere`;
    p.shared_by = `${ESC}]8;;javascript:alert(1)${BEL}Ada${ESC}]8;;${BEL}`;
    p.origin.id = `evil${ESC}[2J`;
    const r = coach.importSharedLesson(c, p);
    expect(r).toMatchObject({ inserted: 1, topic_tracked: false });
    const stored = db.getLessonById(c, "evil");
    expect(stored).toMatchObject({
      title: "Cache mounts survive",
      summary: "See the guide.",
      body: "Line one\n\ndocs invoicefdp.exe\tend",
      topic_id: "docker",
      categories: ["devops"],
      task_context: "ctx here",
      shared_by: "Ada",
    });
    for (const [key, value] of Object.entries(stored ?? {})) {
      if (typeof value === "string") expect(value, key).not.toMatch(CONTROL);
    }
    // the comparison runs on the stripped text: the same hostile share again is a duplicate
    expect(coach.importSharedLesson(c, p)).toMatchObject({ inserted: 0, duplicated: 1 });
    // a lesson that is nothing but escapes has no title left: refused, nothing stored
    const empty = payloadFor("only-escapes");
    empty.lesson.title = `${ESC}[2J${ESC}[H`;
    expect(coach.importSharedLesson(c, empty)).toMatchObject({
      inserted: 0,
      invalid: 1,
      lesson: null,
    });
    expect(db.getLessonById(c, "only-escapes")).toBeNull();
    // the legacy JSON-array form `import` also accepts goes through the same strip
    const legacy = lesson({
      id: "legacy-evil",
      title: `T${ESC}[2J`,
      summary: `s${ESC}]52;c;eA==${BEL}\nok`,
    });
    expect(coach.importSharedInput(c, JSON.stringify([legacy])).inserted).toBe(1);
    expect(db.getLessonById(c, "legacy-evil")).toMatchObject({ title: "T", summary: "s\nok" });
  });

  it("importSharedInput takes any encoding, keeps the legacy JSON array path, and rejects junk", () => {
    c = freshDb();
    const p = payloadFor("via-text");
    expect(coach.importSharedInput(c, renderShareText(p)).lesson?.id).toBe("via-text");
    expect(coach.importSharedInput(c, JSON.stringify([lesson({ id: "legacy" })]))).toMatchObject({
      kind: "lessons",
      inserted: 1,
      lesson: null,
      topic_tracked: null,
    });
    expect(db.getLessonById(c, "legacy")?.imported).toBe(false);
    expect(() => coach.importSharedInput(c, "hello there")).toThrow(ShareInputError);
  });

  it("usage defaults for log_lesson ignore imported context; backups round-trip the flag and sender", () => {
    c = freshDb();
    db.setSetting(c, "share_name", "Ada");
    const withContext = buildSharePayload(
      lesson({
        id: "ctx",
        project: "their-project",
        repository: "them/repo",
        repository_platform: "github",
      }),
      { includeContext: true, sharedBy: "Bob" },
    );
    coach.importSharedLesson(c, withContext);
    expect(db.getUsageDefaults(c).project).toBeNull();
    const zip = db.createBackupZip(c);
    const c2 = freshDb();
    db.restoreBackupZip(c2, zip);
    const restored = db.getLessonById(c2, "ctx");
    expect(restored).toMatchObject({ imported: true, shared_by: "Bob", project: "their-project" });
    expect(db.getSettings(c2).share_name).toBe("Ada");
    c2.close();
  });
});

describe("courses — storage, validation, backup", () => {
  let c: DatabaseSync;
  afterEach(() => c?.close());

  it("creates a slugged directory, indexes real sections only, tracks progress", () => {
    c = freshDb();
    const a = courses.createCourse(c, { title: "Sums & Powers!", topic_id: "math" });
    expect(a.id).toBe("sums-powers");
    expect(existsSync(courses.courseDir(a.id))).toBe(true);
    const b = courses.createCourse(c, { title: "Sums & Powers!", topic_id: "math" });
    expect(b.id).toBe("sums-powers-2");
    expect(() => courses.courseDir("../etc")).toThrow(/Invalid course id/);
    expect(courses.courseDocument(a.id)).toBeNull(); // nothing written yet
    expect(() =>
      courses.addStep(c, a.id, { title: "x", kind: "concept", anchor: "step-1" }),
    ).toThrow(/no document yet/);
    writeFileSync(courses.documentPath(a.id), '<section id="step-1"></section><div id="step-2">');
    expect(courses.courseDocument(a.id)).toBe(courses.documentPath(a.id));
    const s1 = courses.addStep(c, a.id, { title: "Sums", kind: "concept", anchor: "step-1" });
    expect(s1.position).toBe(1);
    expect(() =>
      courses.addStep(c, a.id, { title: "dup", kind: "concept", anchor: "step-1" }),
    ).toThrow(/already registered/);
    expect(() => courses.addStep(c, a.id, { title: "x", kind: "check", anchor: "step-3" })).toThrow(
      /No element/,
    );
    writeFileSync(
      courses.documentPath(a.id),
      '<section id="step-1"></section><b data-id="step-2">',
    );
    expect(() => courses.addStep(c, a.id, { title: "x", kind: "check", anchor: "step-2" })).toThrow(
      /No element/,
    ); // data-id= is not an id
    writeFileSync(courses.documentPath(a.id), '<section id="step-1"></section><div id="step-2">');
    courses.addStep(c, a.id, { title: "Powers", kind: "example", anchor: "step-2" });
    // insert in the middle: the later steps are renumbered, the primary key stays unique
    writeFileSync(
      courses.documentPath(a.id),
      '<section id="step-1"></section><section id="step-1b"></section><div id="step-2">',
    );
    const mid = courses.addStep(c, a.id, {
      title: "Half",
      kind: "concept",
      anchor: "step-1b",
      after: 1,
    });
    expect(mid.position).toBe(2);
    expect(courses.getCourse(c, a.id)?.steps.map((s) => `${s.position}:${s.anchor}`)).toEqual([
      "1:step-1",
      "2:step-1b",
      "3:step-2",
    ]);
    expect(() =>
      courses.addStep(c, a.id, { title: "x", kind: "concept", anchor: "step-9", after: 7 }),
    ).toThrow(/'after' must be between 0 and 3/);
    courses.setStepStatus(c, a.id, 2, "skipped"); // the inserted one, out of the way below
    expect(courses.hasActiveCourse(c)).toBe(true);
    expect(courses.setStepStatus(c, a.id, 1, "done")?.status).toBe("active");
    expect(courses.setStepStatus(c, a.id, 3, "done")?.status).toBe("completed");
    expect(courses.setStepStatus(c, a.id, 3, "todo")?.status).toBe("active"); // reopened
    expect(courses.setStepStatus(c, a.id, 9, "done")).toBeNull();
    expect(courses.progress(courses.getCourse(c, a.id)!)).toEqual({ done: 2, total: 3 });
    expect(courses.setCourseStatus(c, b.id, "abandoned")?.status).toBe("abandoned");
    expect(courses.listCourses(c, { status: "active" }).map((x) => x.id)).toEqual([a.id]);
    // a symlinked document is refused at read time
    rmSync(courses.documentPath(b.id), { force: true });
    symlinkSync(courses.documentPath(a.id), courses.documentPath(b.id));
    expect(courses.courseDocument(b.id)).toBeNull();
    expect(courses.deleteCourse(c, a.id)).toBe(true);
    expect(existsSync(courses.courseDir(a.id))).toBe(false);
    expect(courses.getCourse(c, a.id)).toBeNull();
    expect(courses.deleteCourse(c, "../x")).toBe(false);
  });

  it("an abandoned course is resumed where it was left: steps kept, completed when none is left", () => {
    c = freshDb();
    const a = courses.createCourse(c, { title: "Resume me", topic_id: "math" });
    writeFileSync(
      courses.documentPath(a.id),
      '<section id="step-1"></section><section id="step-2"></section>',
    );
    courses.addStep(c, a.id, { title: "One", kind: "concept", anchor: "step-1" });
    courses.addStep(c, a.id, { title: "Two", kind: "check", anchor: "step-2" });
    courses.setStepStatus(c, a.id, 1, "done");
    const abandoned = courses.setCourseStatus(c, a.id, "abandoned");
    expect(abandoned?.status).toBe("abandoned");
    expect(courses.hasActiveCourse(c)).toBe(false);
    const resumed = courses.resumeCourse(c, a.id);
    expect(resumed?.status).toBe("active");
    expect(resumed?.completed_at).toBeNull();
    expect(resumed?.created_at).toBe(a.created_at);
    expect(resumed?.steps.map((s) => s.status)).toEqual(["done", "todo"]); // where it was left
    expect(resumed && resumed.updated_at >= (abandoned?.updated_at ?? "")).toBe(true);
    expect(courses.hasActiveCourse(c)).toBe(true);
    // already active: nothing to do, nothing written
    expect(courses.resumeCourse(c, a.id)).toEqual(resumed);

    // set aside with every step finished: it comes back completed, as its last step would make it
    courses.setCourseStatus(c, a.id, "abandoned");
    courses.setStepStatus(c, a.id, 2, "skipped");
    expect(courses.getCourse(c, a.id)?.status).toBe("abandoned"); // a tick does not resume it
    const finished = courses.setCourseStatus(c, a.id, "active"); // the tool's way: the same rule
    expect(finished?.status).toBe("completed");
    expect(finished?.completed_at).not.toBeNull();
    // a completed course stays as it is, its completion date included
    expect(courses.resumeCourse(c, a.id)?.completed_at).toBe(finished?.completed_at);

    // no step registered yet (its document still to be written): active, to be finished
    const bare = courses.createCourse(c, { title: "Bare", topic_id: "math" });
    courses.setCourseStatus(c, bare.id, "abandoned");
    expect(courses.resumeCourse(c, bare.id)?.status).toBe("active");

    expect(courses.resumeCourse(c, "no-such-course")).toBeNull();
    expect(courses.resumeCourse(c, "../etc")).toBeNull();
    expect(courses.setCourseStatus(c, "no-such-course", "active")).toBeNull();
  });

  it("backup carries courses + documents; restore refuses stray paths and never overwrites", () => {
    c = freshDb();
    const a = courses.createCourse(c, { title: "Backed up", topic_id: "math" });
    writeFileSync(courses.documentPath(a.id), '<section id="step-1">hi</section>');
    courses.addStep(c, a.id, { title: "One", kind: "concept", anchor: "step-1" });
    const zip = db.createBackupZip(c);
    const names = Object.keys(unzipSync(zip));
    expect(names).toContain("courses.json");
    expect(names).toContain(`courses/${a.id}/index.html`);
    // wipe, then restore into a fresh DB + a fresh disk
    courses.deleteCourse(c, a.id);
    const c2 = freshDb();
    const r = db.restoreBackupZip(c2, zip);
    expect(r.courses).toBe(1);
    expect(courses.getCourse(c2, a.id)?.steps).toHaveLength(1);
    expect(readFileSync(courses.documentPath(a.id), "utf8")).toContain("hi");
    // a second restore is a no-op (rows ignored, file kept as is)
    writeFileSync(courses.documentPath(a.id), "edited");
    expect(db.restoreBackupZip(c2, zip).courses).toBe(0);
    expect(readFileSync(courses.documentPath(a.id), "utf8")).toBe("edited");
    // a crafted archive: unknown course id, traversal, oversized — nothing reaches the disk
    const evil = zipSync({
      "courses.json": strToU8(JSON.stringify({ courses: [], steps: [] })),
      "courses/../escape.html": strToU8("x"),
      "courses/not-a-course/index.html": strToU8("x"),
    });
    db.restoreBackupZip(c2, evil);
    expect(existsSync(join(db.COURSES_DIR, "..", "escape.html"))).toBe(false);
    expect(existsSync(join(db.COURSES_DIR, "not-a-course"))).toBe(false);
    c2.close();
  });
});

describe("courses — the inlined highlighter", () => {
  let c: DatabaseSync;
  afterEach(() => c?.close());
  const CODE = '<pre><code class="language-js">const a = 1;</code></pre>';
  const doc = (body: string) =>
    `<!doctype html><section id="step-1">${body}</section>${HIGHLIGHTER_PLACEHOLDER}<script>1</script>`;

  it("the block is the vendored library with its licence text, built once", () => {
    const block = highlighterBlock() as string;
    expect(block).toContain("Copyright (c) 2006, Ivan Sagalaev");
    expect(block).toContain("Redistributions in binary form must reproduce");
    expect(block).toContain("hljs.highlightElement");
    expect(block).toContain("--syn-keyword:");
    expect(block.match(/<\/script/g)).toHaveLength(1); // nothing inside ends the element early
    expect(highlighterBlock()).toBe(block);
  });

  it("fills the placeholder once, and only in a document that shows code", () => {
    const filled = fillHighlighter(doc(CODE)) as string;
    expect(hasHighlighter(filled)).toBe(true);
    expect(filled).toContain(highlighterBlock() as string);
    expect(filled.endsWith("<script>1</script>")).toBe(true);
    expect(fillHighlighter(filled)).toBeNull(); // idempotent: never a second copy
    expect(fillHighlighter(doc("no code here"))).toBeNull(); // nothing to colour, nothing carried
    expect(fillHighlighter(`<section>${CODE}</section>`)).toBeNull(); // no placeholder: untouched
    expect(hasCode("<pre>\n<code>x</code></pre>")).toBe(true);
    expect(hasCode('<pre class="log"></pre>')).toBe(false);
  });

  it("strip is the exact inverse of fill, and leaves a foreign block alone", () => {
    const plain = doc(CODE);
    const filled = fillHighlighter(plain) as string;
    expect(stripHighlighter(filled)).toBe(plain);
    expect(fillHighlighter(stripHighlighter(filled))).toBe(filled);
    expect(stripHighlighter(plain)).toBe(plain);
    const foreign = '<script data-devcoach="highlighter">/* another build */</script>';
    expect(stripHighlighter(foreign)).toBe(foreign);
  });

  it("registering a step fills the document; a rewrite gets it back on the next progress", () => {
    c = freshDb();
    const a = courses.createCourse(c, { title: "Highlighted", topic_id: "js" });
    writeFileSync(courses.documentPath(a.id), doc(CODE));
    courses.addStep(c, a.id, { title: "One", kind: "example", anchor: "step-1" });
    const first = readFileSync(courses.documentPath(a.id), "utf8");
    expect(hasHighlighter(first)).toBe(true);
    expect(courses.ensureHighlighter(a.id)).toBe(false); // already there
    expect(readFileSync(courses.documentPath(a.id), "utf8")).toBe(first);
    writeFileSync(courses.documentPath(a.id), doc(CODE)); // the model rewrote the file
    courses.setStepStatus(c, a.id, 1, "done");
    expect(readFileSync(courses.documentPath(a.id), "utf8")).toBe(first);
    expect(courses.ensureHighlighter("../x")).toBe(false);
    expect(courses.ensureHighlighter("no-such-course")).toBe(false);
  });

  it("never pushes a document past the size cap", () => {
    c = freshDb();
    const a = courses.createCourse(c, { title: "Too big", topic_id: "js" });
    const padding = "x".repeat(db.MAX_COURSE_DOCUMENT_BYTES - 50_000);
    writeFileSync(courses.documentPath(a.id), doc(CODE + padding));
    expect(courses.ensureHighlighter(a.id)).toBe(false);
    expect(hasHighlighter(readFileSync(courses.documentPath(a.id), "utf8"))).toBe(false);
  });

  it("a backup carries the placeholder, not a copy of the library per course; restore refills", () => {
    c = freshDb();
    const a = courses.createCourse(c, { title: "Archived code", topic_id: "js" });
    writeFileSync(courses.documentPath(a.id), doc(CODE));
    courses.addStep(c, a.id, { title: "One", kind: "example", anchor: "step-1" });
    const onDisk = readFileSync(courses.documentPath(a.id), "utf8");
    const zip = db.createBackupZip(c);
    const archived = Buffer.from(unzipSync(zip)[`courses/${a.id}/index.html`]).toString("utf8");
    expect(archived).toBe(doc(CODE));
    expect(readFileSync(courses.documentPath(a.id), "utf8")).toBe(onDisk); // the file is not touched
    courses.deleteCourse(c, a.id);
    const c2 = freshDb();
    db.restoreBackupZip(c2, zip);
    expect(readFileSync(courses.documentPath(a.id), "utf8")).toBe(onDisk); // self-contained again
    courses.deleteCourse(c2, a.id);
    c2.close();
  });
});

describe("course invitations (import side)", () => {
  let conn: DatabaseSync | undefined;
  afterEach(() => conn?.close());

  const invitationFor = (sharedBy: string | null = "Ada", withSeed = true): SharedCourse => ({
    format: "devcoach.course",
    version: 1,
    course: { title: "From a miss to a stampede", topic_id: "redis", goal: "Flatten the spike." },
    lesson: withSeed
      ? buildSharePayload(lesson({ id: "stampede", topic_id: "redis", title: "Cache stampede" }), {
          includeContext: false,
          sharedBy,
        })
      : null,
    shared_by: sharedBy,
    shared_at: "2026-12-06T10:30:00Z",
    app_version: VERSION,
  });

  it("creates no course: the lesson it starts from joins the log, named after the sender", () => {
    conn = freshDb();
    const first = coach.importCourseInvitation(conn, invitationFor());
    expect(first.invitation.course).toEqual({
      title: "From a miss to a stampede",
      topic_id: "redis",
      goal: "Flatten the spike.",
    });
    expect(first.lesson).toMatchObject({ inserted: 1, duplicated: 0 });
    expect(db.getLessonById(conn, "stampede")).toMatchObject({ imported: true, shared_by: "Ada" });
    expect(courses.listCourses(conn)).toEqual([]);
    // the same invitation again: the lesson is a duplicate, still no course
    expect(coach.importCourseInvitation(conn, invitationFor()).lesson).toMatchObject({
      inserted: 0,
      duplicated: 1,
    });
    expect(courses.listCourses(conn)).toEqual([]);
    // the goal alone: nothing is stored at all
    expect(coach.importCourseInvitation(conn, invitationFor(null, false)).lesson).toBeNull();
    expect(db.getLessons(conn, {}).map((l) => l.id)).toEqual(["stampede"]);
  });

  it("the starting lesson takes the invitation's sender, whatever it claims itself", () => {
    conn = freshDb();
    const p = invitationFor("Ada");
    if (p.lesson) p.lesson.shared_by = "Mallory";
    coach.importCourseInvitation(conn, p);
    expect(db.getLessonById(conn, "stampede")?.shared_by).toBe("Ada");
  });

  it("someone else's text is made inert; what is left without a title is refused", () => {
    conn = freshDb();
    const ESC = "\x1b";
    const p = invitationFor(`${ESC}]8;;javascript:alert(1)\x07Ada${ESC}]8;;\x07`);
    p.course.title = `Stampede${ESC}[2J${ESC}[H course`;
    p.course.goal = `Flatten${ESC}]52;c;ZWNobw==\x07 it`;
    const r = coach.importCourseInvitation(conn, p);
    expect(r.invitation.course).toMatchObject({ title: "Stampede course", goal: "Flatten it" });
    expect(r.invitation.shared_by).toBe("Ada");
    expect(db.getLessonById(conn, "stampede")?.shared_by).toBe("Ada");
    const empty = invitationFor();
    empty.course.title = `${ESC}[2J`;
    expect(() => coach.importCourseInvitation(conn as DatabaseSync, empty)).toThrow(
      ShareInputError,
    );
  });
});
