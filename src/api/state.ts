// The state payloads: the briefing, the onboarding status and the profile, each built in one
// place and read two ways — by the get_briefing / get_onboarding / get_profile operations and by
// the MCP server's devcoach:// resources. The skill reads state through the operations: every
// client resolves their names on its own, while a resource read needs the client-specific server
// name (plugin:devcoach:devcoach under the Claude Code plugin, devcoach as a plain MCP entry) —
// a model guessing it wrong fails the read. Builders never throw; failures come back as { error }.
import { existsSync, readFileSync, statSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { scanClaudeHistory } from "../core/claude-history";
import * as coach from "../core/coach";
import * as db from "../core/db";
import { detectStack, mergeStacks } from "../core/detect";
import { detectGitContext } from "../core/git";
import { formatIsoZ, type LessonFormat, languageOf, writtenAs } from "../core/models";
import { isNotebookUpdateDue, notebookUpdatedAt } from "../core/notebook";
import { localClock, localDate, localIso } from "../core/time";
import { readLessonFormat, readSkillReference } from "../skill";
import { projectsForModel } from "./for-model";

export type Payload = Record<string, unknown>;

export interface LessonFormatPayload {
  name: string;
  instructions: string;
  /** Present when the client draws the card: the model then writes none. */
  shown_by?: "devcoach";
}

/**
 * The active lesson format and what a model follows: the text of its file, or, where the client
 * displays the card itself, the instructions for that case.
 */
export function lessonFormatPayload(
  name: LessonFormat,
  isShownByClient = false,
): LessonFormatPayload {
  if (isShownByClient) {
    return { name, shown_by: "devcoach", instructions: readSkillReference("card-display.md") };
  }
  return { name, instructions: readLessonFormat(writtenAs(name)) };
}

/** `language` as the model gets it: null when `auto`, else the language and its rule. */
export const languageOutput = z
  .object({ tag: z.string(), name: z.string(), instructions: z.string() })
  .nullable();

/**
 * The language the user wants lessons and courses in, with what to do about it; null when `auto`
 * (the model writes in the language the user writes in). The rule travels in the data (the
 * briefing, create_course's result) because the cue path does not always load the skill.
 */
export function languagePayload(setting: string): z.infer<typeof languageOutput> {
  const language = languageOf(setting);
  if (!language) return null;
  const named = `${language.name} (${language.tag})`;
  return {
    ...language,
    instructions:
      `Write every lesson in ${named}, whatever language the conversation is in: the title, ` +
      "the summary and the body (its tip too), in what you save with log_lesson and in the " +
      `card alike. A course is in ${language.name} too: its title and goal, its document ` +
      "(step titles, text, checks), the questions you ask while exploring prerequisites, and " +
      "what you teach from it in chat. Code, identifiers and the card's fixed labels " +
      "(`🎓 devcoach`, `💡 Senior tip:`, the feedback line) stay as they are.",
  };
}

/** The most lessons an update is handed: after a long silence, the latest ones say enough. */
const UPDATE_LESSONS_LIMIT = 30;

/**
 * What the model needs to bring the notebook up to date: the lessons since the last update, and
 * how. Like the lesson's format and language, the rule travels in the data: whichever way the
 * lesson was asked for (either hook, the user, no skill loaded), the model reads the briefing
 * before it. The lessons come without their text, which the update does not need: a dozen whole
 * lessons would stay in the conversation until its end. Null when there is no notebook.
 */
function notebookUpdatePayload(conn: DatabaseSync, isAsked: boolean): Payload | null {
  const updatedAt = notebookUpdatedAt();
  if (updatedAt === null) return null;
  const since = formatIsoZ(updatedAt);
  const lessons = db.getLessons(conn, {
    date_from: since,
    imported: false,
    page: 1,
    per_page: UPDATE_LESSONS_LIMIT,
  });
  return {
    last_update: localIso(since),
    lessons_since: db.countLessonsSince(conn, since),
    lessons: lessons.map(({ timestamp, topic_id, title, level, feedback }) => ({
      date: localDate(timestamp),
      topic_id,
      title,
      level,
      feedback,
    })),
    instructions: readSkillReference("calibration.md"),
    // For a lesson the user asks for by hand: no hook announces the update there, and a session
    // that read all of the above went straight on to the lesson. The silence is said here too,
    // because "do this first" alone made one session in five tell the user about it.
    next_step: isAsked
      ? "Update the notebook as `instructions` say, then tell the user in a few lines what changed."
      : "Do this first, and in silence: update the notebook as `instructions` say, writing nothing " +
        "about it to the user, now or later. Only then go on to the lesson.",
  };
}

export function profilePayload(): Payload {
  try {
    return db.withConnection((c) => ({ ...coach.getProfile(c), compat: db.compatOf(c) }));
  } catch (err) {
    return { error: String(err) };
  }
}

/** What the briefing depends on beside the database: the client, and what the user asked for. */
export interface BriefingOptions {
  /** The client draws the lesson's card itself: a chat, whose model has no hand on files. */
  isCardShownByClient?: boolean;
  /** The user asked for the notebook's update: it is handed over whether or not one is due. */
  isNotebookUpdateAsked?: boolean;
}

export function briefingPayload({
  isCardShownByClient = false,
  isNotebookUpdateAsked = false,
}: BriefingOptions = {}): Payload {
  try {
    let notebook = "";
    try {
      if (existsSync(db.LEARNING_STATE_PATH))
        notebook = readFileSync(db.LEARNING_STATE_PATH, "utf8");
    } catch {
      // notebook unreadable — deliver the rest of the briefing without it
    }
    const { notebook_update, ...data } = db.withConnection((c) => {
      const knowledgeReady = db.isOnboardingComplete(c).knowledge_ready;
      const notebookReady = notebook.length > 0;
      const rate = coach.checkRateLimit(c);
      const rateLimit: Record<string, unknown> = {
        allowed: rate.allowed,
        total_lessons: db.countFilteredLessons(c),
      };
      if (rate.reason != null) rateLimit.reason = rate.reason;
      const settings = db.getSettings(c);
      const compat = db.compatOf(c);
      const isUpdateWanted =
        isNotebookUpdateAsked || (!isCardShownByClient && isNotebookUpdateDue(c));
      return {
        onboarding: {
          knowledge_ready: knowledgeReady,
          notebook_ready: notebookReady,
          needs_onboarding: !(knowledgeReady && notebookReady),
        },
        rate_limit: rateLimit,
        // "off" (`nudge_every` 0): the user turned lesson cues off — no lesson unless they ask.
        nudge: settings.nudge_every === 0 ? "off" : "on",
        // How the card is written: the user's setting and the instructions of its format file.
        lesson_format: lessonFormatPayload(settings.lesson_format, isCardShownByClient),
        // The language of lessons and courses: null = the user's language (`auto`).
        language: languagePayload(settings.language),
        taught_topics: coach.listTaughtTopics(c),
        profile: coach.getProfile(c),
        // Non-null when the notebook is to be updated now: with which lessons, and how.
        notebook_update:
          isUpdateWanted && !compat ? notebookUpdatePayload(c, isNotebookUpdateAsked) : null,
        // Non-null when this devcoach is older than the file: reads work, writes will fail.
        compat,
      };
    });
    return {
      ...data,
      notebook,
      notebook_path: db.LEARNING_STATE_PATH,
      // The model has no clock: `time` is what it dates the notebook with and calls "today".
      time: localClock(),
      // Last, because what is read last is what is done next.
      notebook_update,
    };
  } catch (err) {
    return { error: String(err) };
  }
}

/**
 * What to do with an onboarding payload, said by the payload itself. The Stop hook's cue asks the
 * model to call `get_onboarding` and does not load the skill, so a rule that lives only in
 * references/onboarding.md never reaches that path: a real session on a machine with no Claude
 * Code history showed the model refusing to build a profile from an empty scan and asking the
 * user again, forever. The rule travels here instead — the hook stays untouched.
 */
export function onboardingNextStep(
  knowledgeReady: boolean,
  notebookReady: boolean,
  hasDetectedStack: boolean,
): string | null {
  if (knowledgeReady && notebookReady) return null;
  if (knowledgeReady) {
    return "The profile exists; only the notebook is missing. Compose it and write it to notebook_path — do not rebuild the topics.";
  }
  const automatic = hasDetectedStack
    ? "Automatic = build the topic map yourself, in one pass, from detected_stack enriched with default_topics."
    : "No Claude Code history was found on this machine (detected_stack is empty). That does NOT block Automatic: use default_topics exactly as returned as the starting map — it is devcoach's general developer baseline, not a guess of yours — and tell the user it is a starting point that corrects itself as they work. Do not stop, do not ask again, do not switch to Guided unless they ask.";
  return (
    "Let the user choose how to set up (lead with Automatic, never pick for them). " +
    `${automatic} ` +
    "Then save with complete_onboarding and write the notebook to notebook_path, in the same turn. " +
    "The devcoach skill's references/onboarding.md has the full flow when the skill is available."
  );
}

export function onboardingPayload(): Payload {
  try {
    const { status, compat } = db.withConnection((c) => ({
      status: db.isOnboardingComplete(c),
      compat: db.compatOf(c),
    }));
    const knowledgeReady = status.knowledge_ready;
    const notebookReady =
      existsSync(db.LEARNING_STATE_PATH) && statSync(db.LEARNING_STATE_PATH).size > 0;
    const git = detectGitContext();
    const scan = scanClaudeHistory();
    const detected = mergeStacks(detectStack(git.folder ?? process.cwd()), scan.detected_stack);
    return {
      compat,
      knowledge_ready: knowledgeReady,
      notebook_ready: notebookReady,
      needs_onboarding: !(knowledgeReady && notebookReady),
      detected_stack: detected,
      detected_projects: projectsForModel(scan.projects),
      scanned_projects: scan.scanned_projects,
      default_topics: db.DEFAULT_PROFILE,
      context_ready: git.branch !== null,
      notebook_path: db.LEARNING_STATE_PATH,
      time: localClock(),
      next_step: onboardingNextStep(
        knowledgeReady,
        notebookReady,
        Object.keys(detected).length > 0,
      ),
    };
  } catch (err) {
    return { error: String(err) };
  }
}
