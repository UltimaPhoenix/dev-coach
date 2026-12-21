// Rate limiting, profile, knowledge deltas, stats, and the lesson-cue decision engine.
import type { DatabaseSync } from "node:sqlite";
import {
  bumpNudge,
  closeAnsweredTurn,
  countFilteredLessons,
  countLessonsSince,
  getAllKnowledge,
  getKnowledgeEntries,
  getKnowledgeGroupList,
  getLastLessonTimestamp,
  getLessonById,
  getSettings,
  getTaughtTopicIds,
  hasActiveCourse,
  importLessons,
  insertLessonIfAbsent,
  isOnboardingComplete,
  isRetryArmed,
  markCuePending,
  markSessionAsked,
  NUDGE_RETRY_AFTER,
  peekNudge,
  setFeedback,
  upsertKnowledge,
  withTransaction,
} from "./db";
import {
  formatIsoZ,
  type Lesson,
  type Profile,
  type RateLimitResult,
  type Settings,
} from "./models";
import {
  isSameSharedLesson,
  normalizeGoal,
  parseSharedInput,
  type SharedCourse,
  SharedCourseSchema,
  type SharedLesson,
  SharedLessonSchema,
  ShareInputError,
  sharedLessonIdCandidates,
  sharedLessonToLesson,
} from "./share";
import { stripControlCharsDeep } from "./text";
import { lastLocalDays } from "./time";

/** The instant `hours` before `now`, in the stored timestamp shape: a rolling window's start. */
function hoursAgo(now: Date, hours: number): string {
  return formatIsoZ(new Date(now.getTime() - hours * 3_600_000));
}

export function checkRateLimit(db: DatabaseSync): RateLimitResult {
  try {
    const settings = getSettings(db);
    const now = new Date();

    const count = countLessonsSince(db, hoursAgo(now, 24));
    if (count >= settings.max_per_day) {
      return {
        allowed: false,
        reason: `Daily limit reached (${count}/${settings.max_per_day} lessons in the last 24h)`,
      };
    }

    const lastTs = getLastLessonTimestamp(db);
    if (lastTs != null) {
      const lastDt = new Date(lastTs);
      const elapsedMinutes = (now.getTime() - lastDt.getTime()) / 60000;
      if (elapsedMinutes < settings.min_gap_minutes) {
        const remaining = settings.min_gap_minutes - elapsedMinutes;
        const gapH = Math.floor(settings.min_gap_minutes / 60);
        const gapM = settings.min_gap_minutes % 60;
        const remTrunc = Math.trunc(remaining);
        const remH = Math.floor(remTrunc / 60);
        const remM = remTrunc % 60;
        const agoText =
          elapsedMinutes < 0
            ? `in ${Math.round(-elapsedMinutes)}m (future timestamp)`
            : `${Math.round(elapsedMinutes)}m ago`;
        return {
          allowed: false,
          reason:
            `Too soon: last lesson ${agoText}, minimum interval is ${gapH}h ${gapM}m ` +
            `(${remH}h ${remM}m remaining)`,
        };
      }
    }

    return { allowed: true };
  } catch (err) {
    return { allowed: true, reason: `Rate limit check failed: ${err}` };
  }
}

export function getProfile(db: DatabaseSync): Profile {
  try {
    return { knowledge: getKnowledgeEntries(db), groups: getKnowledgeGroupList(db) };
  } catch {
    return { knowledge: [], groups: [] };
  }
}

export function applyKnowledgeDelta(db: DatabaseSync, topic: string, delta: number): number {
  const current = getAllKnowledge(db)[topic] ?? 5;
  const newConfidence = Math.max(0, Math.min(10, current + delta));
  upsertKnowledge(db, topic, newConfidence);
  return newConfidence;
}

export interface FeedbackResult {
  topic_id: string;
  /** The value stored before this call (null = no feedback yet). */
  previous: string | null;
  /** Confidence change applied to the topic: +1 entering `know`, -1 leaving it, else 0. */
  delta: number;
  /** The topic's confidence after the call (null when the topic is not tracked). */
  confidence: number | null;
}

/**
 * The one writer for lesson feedback. `know` means "already knew it" and is the only answer
 * that moves the knowledge map (+1 on entering, -1 on leaving); `understood` and `dont_know`
 * record the answer without touching confidence. Idempotent: repeating the stored value is a
 * no-op, and read + write happen in one transaction so a double click cannot count twice.
 */
export function recordFeedback(
  db: DatabaseSync,
  lessonId: string,
  next: string | null,
): FeedbackResult | null {
  return withTransaction(db, () => {
    const row = db.prepare("SELECT feedback, topic_id FROM lessons WHERE id = ?").get(lessonId) as
      | { feedback: string | null; topic_id: string }
      | undefined;
    if (!row) return null;
    const previous = row.feedback ?? null;
    const known = getAllKnowledge(db);
    if (previous === next) {
      return {
        topic_id: row.topic_id,
        previous,
        delta: 0,
        confidence: known[row.topic_id] ?? null,
      };
    }
    setFeedback(db, lessonId, next);
    const delta = (next === "know" ? 1 : 0) - (previous === "know" ? 1 : 0);
    const confidence =
      delta !== 0 ? applyKnowledgeDelta(db, row.topic_id, delta) : (known[row.topic_id] ?? null);
    return { topic_id: row.topic_id, previous, delta, confidence };
  });
}

/**
 * `lessons_today` and `lessons_this_week` are local calendar days, the same cuts as the `today`
 * and `week` periods. `lessons_last_24h` is the rolling window the daily limit counts: pacing, not
 * a date, and never called "today".
 */
export function getStats(db: DatabaseSync): Record<string, unknown> {
  try {
    const now = new Date();
    const total = countFilteredLessons(db);
    const today = countLessonsSince(db, formatIsoZ(lastLocalDays(1, now)));
    const thisWeek = countLessonsSince(db, formatIsoZ(lastLocalDays(7, now)));
    const last24h = countLessonsSince(db, hoursAgo(now, 24));
    const knowledge = getAllKnowledge(db);
    const sortedK = Object.entries(knowledge).sort((a, b) => a[1] - b[1]);
    const weakest = sortedK.slice(0, 5).map(([topic, confidence]) => ({ topic, confidence }));
    const strongest = sortedK
      .slice(-5)
      .reverse()
      .map(([topic, confidence]) => ({ topic, confidence }));
    return {
      total_lessons: total,
      lessons_today: today,
      lessons_this_week: thisWeek,
      lessons_last_24h: last24h,
      imported_lessons: countFilteredLessons(db, { imported: true }),
      weakest_topics: weakest,
      strongest_topics: strongest,
    };
  } catch (err) {
    return { error: String(err) };
  }
}

// ── Lesson sharing (import side) ─────────────────────────────────────────────

export interface SharedImportResult {
  kind: "shared" | "lessons";
  inserted: number;
  duplicated: number;
  invalid: number;
  /** The stored (or already present) shared lesson; null for a legacy lessons-array import. */
  lesson: Lesson | null;
  /** Whether the lesson's topic is in the knowledge map; null for a lessons-array import. */
  topic_tracked: boolean | null;
}

/**
 * Store a shared lesson as one of our own (flagged `imported`, named after the sender). The
 * sender's id is kept when free; an own lesson with the same slug gets a suffixed id instead of
 * being overwritten; re-importing the same share is a duplicate. Never touches pacing.
 * The text is someone else's: escape sequences and control characters are stripped before
 * anything is compared or stored, and a lesson left without a title, topic or id is refused.
 */
export function importSharedLesson(db: DatabaseSync, shared: SharedLesson): SharedImportResult {
  const clean = SharedLessonSchema.safeParse(stripControlCharsDeep(shared));
  if (!clean.success) {
    return {
      kind: "shared",
      inserted: 0,
      duplicated: 0,
      invalid: 1,
      lesson: null,
      topic_tracked: false,
    };
  }
  const payload = clean.data;
  const tracked = Object.hasOwn(getAllKnowledge(db), payload.lesson.topic_id);
  for (const id of sharedLessonIdCandidates(payload)) {
    const existing = getLessonById(db, id);
    if (existing) {
      if (isSameSharedLesson(existing, payload)) {
        return {
          kind: "shared",
          inserted: 0,
          duplicated: 1,
          invalid: 0,
          lesson: existing,
          topic_tracked: tracked,
        };
      }
      continue;
    }
    const lesson = sharedLessonToLesson(payload, id);
    if (insertLessonIfAbsent(db, lesson)) {
      return {
        kind: "shared",
        inserted: 1,
        duplicated: 0,
        invalid: 0,
        lesson,
        topic_tracked: tracked,
      };
    }
  }
  return {
    kind: "shared",
    inserted: 0,
    duplicated: 0,
    invalid: 1,
    lesson: null,
    topic_tracked: tracked,
  };
}

/** Import whatever the user pasted: a shared lesson in any encoding, or a legacy lessons JSON array. */
export function importSharedInput(db: DatabaseSync, text: string): SharedImportResult {
  const input = parseSharedInput(text);
  if (input.kind === "lessons") {
    return {
      kind: "lessons",
      ...importLessons(db, input.records.map(stripControlCharsDeep)),
      lesson: null,
      topic_tracked: null,
    };
  }
  return importSharedLesson(db, input.payload);
}

// ── Course invitations (import side) ─────────────────────────────────────────

export interface CourseInvitationImport {
  /** The invitation as it reads once someone else's text is made inert. */
  invitation: SharedCourse;
  /** The lesson the course starts from, stored like any shared lesson; null = the goal alone. */
  lesson: SharedImportResult | null;
}

/**
 * Take a course invitation in: no course is created (the user's own coach writes theirs, when
 * they want it), only the lesson it starts from joins the log, as a shared lesson named after
 * the invitation's sender. The text is stripped of escape sequences and control characters first.
 */
export function importCourseInvitation(
  db: DatabaseSync,
  shared: SharedCourse,
): CourseInvitationImport {
  const clean = SharedCourseSchema.safeParse(stripControlCharsDeep(shared));
  if (!clean.success) {
    throw new ShareInputError("This is not a valid devcoach course invitation.");
  }
  const { course } = clean.data;
  const invitation = {
    ...clean.data,
    course: { ...course, goal: normalizeGoal(course.goal) },
  };
  const seed = invitation.lesson && { ...invitation.lesson, shared_by: invitation.shared_by };
  return { invitation, lesson: seed ? importSharedLesson(db, seed) : null };
}

export function listTaughtTopics(db: DatabaseSync): string[] {
  try {
    return getTaughtTopicIds(db);
  } catch {
    return [];
  }
}

// ── Lesson-cue decision engine (used by the Stop hook, doctor, and prompt-hook) ──

export interface CueDecision {
  cue: boolean;
  /** Human-readable outcome — surfaced by `doctor` and DEVCOACH_HOOK_DEBUG. */
  reason: string;
  nextLessonNumber: number;
}

/** The counter key of a stop whose client sent no session id. */
const NO_SESSION = "__nosession__";

interface Pacing {
  n: number;
  threshold: number;
  retry: boolean;
}

/**
 * Where a session stands at its `n`-th counted stop. Below the full threshold only an
 * unanswered cue brings the next one forward (the retry window); a session the prompt hook
 * has just primed is asked too, but it reaches the full threshold on its own.
 */
function pacingAt(db: DatabaseSync, session: string, settings: Settings, n: number): Pacing {
  const retry = n < settings.nudge_every && isRetryArmed(db, session, settings.nudge_scope);
  const threshold = retry
    ? Math.min(NUDGE_RETRY_AFTER, settings.nudge_every)
    : settings.nudge_every;
  return { n, threshold, retry };
}

const describePacing = (p: Pacing): string =>
  `${p.n}/${p.threshold}${p.retry ? " (retry window)" : ""}`;

/** The note of a stop or a prompt while the user keeps lesson cues off (`nudge_every` 0). */
const NUDGE_OFF_NOTE = "lesson cues are off — lessons only on request";

/** The note of a stop or a prompt the user's own setting keeps quiet during a course. */
const COURSE_PAUSE_NOTE = "course in progress — cues paused";

/**
 * A course lasts days or weeks and it is one conversation among many, so by default lesson cues
 * keep coming while one is active. They wait for it only when the user asked for that
 * (`nudge_in_course=pause`) — then without counting, until it is completed or abandoned.
 */
function cuesPausedByCourse(db: DatabaseSync, settings: Settings): boolean {
  return settings.nudge_in_course === "pause" && hasActiveCourse(db);
}

/**
 * Decide whether this stop cues a lesson. Mutates pacing state: bumps the interaction
 * counter (plan-mode stops never count — planning is not coachable work; with `nudge_every` 0
 * the cues are off: nothing counts and nothing cues) and, when it
 * cues, resets the counter and arms the shorter retry threshold (markCuePending) — with
 * `nudge_scope=session`, for this session alone: the others keep counting on their own.
 * Rate-limited stops keep accumulating so the cue fires at the first allowed stop.
 */
export function evaluateCue(
  db: DatabaseSync,
  sessionId: string | null,
  opts: { planMode: boolean },
): CueDecision {
  const none = (reason: string): CueDecision => ({ cue: false, reason, nextLessonNumber: 0 });
  if (opts.planMode) return none("plan mode (not counted)");
  if (!isOnboardingComplete(db).knowledge_ready) return none("onboarding not complete");

  const settings = getSettings(db);
  if (settings.nudge_every === 0) return none(NUDGE_OFF_NOTE);
  if (cuesPausedByCourse(db, settings)) return none(COURSE_PAUSE_NOTE);
  const session = sessionId ?? NO_SESSION;
  const at = pacingAt(db, session, settings, bumpNudge(db, session, settings.nudge_scope));
  const pacing = describePacing(at);
  if (at.n < at.threshold) return none(`paced (${pacing})`);
  const rate = checkRateLimit(db);
  if (!rate.allowed) return none(`rate limited: ${rate.reason ?? "denied"}`);

  markCuePending(db, session, settings.nudge_scope);
  return {
    cue: true,
    reason: `cue (${pacing})`,
    nextLessonNumber: Number(getStats(db).total_lessons ?? 0) + 1,
  };
}

/** The stop of a turn a hook forced: it neither counts nor cues; see `closeAnsweredTurn`. */
export function endForcedTurn(db: DatabaseSync, sessionId: string | null): void {
  closeAnsweredTurn(db, sessionId ?? NO_SESSION);
}

/**
 * Read-only dry run of `evaluateCue` for the NEXT eligible stop — no bump, no state
 * change. Drives `doctor`'s verdict and the prompt-hook's priming decision.
 */
export function explainCue(
  db: DatabaseSync,
  sessionId: string | null,
): { wouldCue: boolean; reasons: string[] } {
  try {
    const reasons: string[] = [];
    let wouldCue = true;
    if (!isOnboardingComplete(db).knowledge_ready) {
      return { wouldCue: false, reasons: ["onboarding not complete — no knowledge topics yet"] };
    }
    const settings = getSettings(db);
    if (settings.nudge_every === 0) {
      return { wouldCue: false, reasons: [`${NUDGE_OFF_NOTE} (nudge_every=0)`] };
    }
    if (cuesPausedByCourse(db, settings)) {
      return { wouldCue: false, reasons: [`${COURSE_PAUSE_NOTE} (nudge_in_course=pause)`] };
    }
    const session = sessionId ?? NO_SESSION;
    const next = peekNudge(db, session, settings.nudge_scope) + 1;
    const at = pacingAt(db, session, settings, next);
    if (at.n < at.threshold) {
      wouldCue = false;
      reasons.push(`pacing: next stop would be ${describePacing(at)}`);
    } else {
      reasons.push(`pacing: next stop reaches the threshold (${at.n}/${at.threshold})`);
    }
    const rate = checkRateLimit(db);
    if (rate.allowed) {
      reasons.push("rate limit: allowed");
    } else {
      wouldCue = false;
      reasons.push(`rate limited: ${rate.reason ?? "denied"}`);
    }
    return { wouldCue, reasons };
  } catch (err) {
    return { wouldCue: false, reasons: [`check failed: ${err}`] };
  }
}

/**
 * The prompt-stage decision: when this turn's stop would cue, the session is asked up front
 * (the prime) and marked as asked, so that the lesson or the skip it answers with restarts
 * its own counter and nobody else's. Writes only when it primes.
 */
export function primeCue(db: DatabaseSync, sessionId: string | null): boolean {
  if (!explainCue(db, sessionId).wouldCue) return false;
  markSessionAsked(db, sessionId ?? NO_SESSION);
  return true;
}
