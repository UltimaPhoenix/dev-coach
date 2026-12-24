// Lessons: saving one, declining a cue, reading the log, the star, the feedback, the delete.
import { z } from "zod";
import * as coach from "../../core/coach";
import * as db from "../../core/db";
import { detectGitContext } from "../../core/git";
import {
  type Language,
  type Lesson,
  LessonFormatSchema,
  LevelSchema,
  languageOf,
  parseLesson,
  RepositoryPlatformSchema,
} from "../../core/models";
import { stripCardChrome } from "../../core/prompts";
import { isDateBound } from "../../core/time";
import { lessonForModel } from "../for-model";
import { defineOperation, fail, ok, READ_ONLY } from "../operation";
import { wording } from "../transport";
import { lessonOutput } from "./shapes";

// log_lesson's result adds a model-facing self-check. It must be IN the result: when a tool
// returns structured output, Claude Code surfaces THAT to the model and drops the plain-text
// content blocks — an instruction placed only in the text is never seen (verified via session
// transcripts).
// Where the client displays the card itself (a chat client that draws MCP Apps), the model
// writes none: the user would read the lesson twice.
const CARD_SHOWN_REPLY_CHECK =
  "Saved AND shown: this client displays devcoach's lesson card to the user, right under this " +
  "tool call. Do NOT write the card (no header, no title, no body, no tip): the user would read " +
  'the lesson twice. Write only the feedback line, as plain text: "Did that land? ✅ knew it ' +
  "(y) · 💡 understood (u) · ❌ couldn't follow (n)\".";

/**
 * What log_lesson answers with. The model has just written the lesson in the call's own
 * arguments, so the answer does not send it back (it was about 600 tokens that every later call
 * of the session read again): the lesson's id and topic as stored, when it was saved, the format
 * of its card and the check on the reply. The whole lesson is there only where the client draws
 * the card (`card_shown`): the card's page reads it from this answer.
 * A field added here is one more thing a model reads at every lesson: keep it to what the reply
 * or a caller built on devcoach cannot know from the arguments.
 */
const logLessonOutput = lessonOutput
  .partial()
  .required({ id: true, timestamp: true, topic_id: true })
  .extend({
    reply_check: z.string(),
    // True when the client displays the card itself (an MCP App): the model then writes none.
    card_shown: z.literal(true).optional(),
    // The format the card is written in: what the client's painter draws it as.
    lesson_format: LessonFormatSchema,
  });

/**
 * The self-check log_lesson answers with. The card must show the lesson that was saved: a model
 * writes the lesson twice (the tool's arguments, then the reply) and nothing else ties the two —
 * a real session saved three English paragraphs and showed an Italian card with a tip.
 * "Copy it … changing nothing" is there because the answer no longer holds the lesson. In the
 * battery's sessions a model with the lesson in front of it copied it (78 cards of 84 word for
 * word); with neither the lesson nor these words it wrote the card again from memory (67 of 91
 * word for word, 7 rewritten); with these words and no lesson it copied again (44 of 47).
 */
function cardReplyCheck(language: Language | null): string {
  const inLanguage = language ? `, ${language.name} (${language.tag})` : "";
  return (
    "Saved — but saving does NOT display anything. The user sees ONLY plain text you " +
    `write in your reply; the title/body inside ${wording().lessonInput} are invisible ` +
    "to them, and having composed them does not count as having shown the card. Did you " +
    "already write the full card (in the lesson format the briefing gave you: its header, the " +
    "title, then the body you saved) as plain reply text, outside any tool call? If yes: output " +
    "nothing. If no: write the card now, as the final text of your reply. The card shows the " +
    `saved body word for word, in the same language${inLanguage}: copy it from what you sent, ` +
    "sentence by sentence, changing nothing (no rewording, no shortening, no better phrase). " +
    "A tip appears in the card only if it is in the saved body, and nothing that was not saved " +
    "goes in the card. Never write it twice."
  );
}

export const logLesson = defineOperation({
  name: "log_lesson",
  title: "Log Lesson",
  get description() {
    return (
      "Save a delivered lesson to the coaching log. Git metadata (project, repository, branch, " +
      "commit_hash, folder, repository_platform) is auto-detected from the workspace when omitted. " +
      `timestamp is always stamped ${wording().description.stampedBy} with the current time — there is no argument for it. ` +
      "Answers with the lesson's id, topic_id and timestamp as saved, not with the lesson: " +
      "get_lessons({lesson_id}) reads it back."
    );
  },
  input: z.object({
    id: z.string().describe("Unique lesson id (uuid or random string)"),
    topic_id: z.string().describe("Primary topic id, e.g. 'python'"),
    categories: z.array(z.string()).describe("Category tags, e.g. ['python','performance']"),
    title: z.string().describe("Short lesson title"),
    level: LevelSchema.describe("Difficulty level: junior | mid | senior"),
    summary: z
      .string()
      .describe(
        "1-3 sentence summary, shown on the lesson's page in the dashboard. The card shows `body`, not this",
      ),
    body: z
      .string()
      .min(1)
      .describe(
        "The lesson exactly as the card will show it under the title, as clean markdown: " +
          "the prose and, when the lesson has one, its `💡 **Senior tip:**` as the last " +
          "line. The card then shows this text word for word, in the same language. NOT the " +
          "card's chrome: no '>' quote markers, no `🎓 devcoach` header, no title/topic/level " +
          "line (those are their own fields), no feedback line. Every fenced code block names " +
          "its language on the opening fence (```ts, ```bash, ```yaml for a Compose file): " +
          "code is coloured only where the fence says what it is. Only what is not code " +
          "(program output, a diagram) keeps a bare fence. Required, non-empty.",
      ),
    task_context: z.string().nullish().describe("What the user was doing when taught"),
    project: z.string().nullish().describe("Project name (auto-detected from git if omitted)"),
    repository: z.string().nullish().describe("org/repo or path (auto-detected if omitted)"),
    branch: z.string().nullish().describe("git branch (auto-detected if omitted)"),
    commit_hash: z.string().nullish().describe("git commit hash (auto-detected if omitted)"),
    folder: z.string().nullish().describe("workspace folder (auto-detected if omitted)"),
    repository_platform: RepositoryPlatformSchema.nullish().describe(
      "github | gitlab | bitbucket | local (auto-detected if omitted)",
    ),
  }),
  output: logLessonOutput,
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args, context) {
    try {
      const git = detectGitContext();
      let usage: Record<string, string | null> = {};
      try {
        usage = db.withConnection((c) => db.getUsageDefaults(c));
      } catch {
        usage = {};
      }
      const lesson: Lesson = parseLesson({
        id: args.id,
        timestamp: new Date(),
        topic_id: args.topic_id,
        categories: args.categories,
        title: args.title,
        level: args.level,
        summary: args.summary,
        // The card is chat chrome: stored, shared and shown on the dashboard is the body alone.
        body: stripCardChrome(args.body, args.title),
        task_context: args.task_context ?? null,
        project: args.project ?? git.project ?? usage.project ?? null,
        repository: args.repository ?? git.repository ?? usage.repository ?? null,
        branch: args.branch ?? git.branch ?? usage.branch ?? null,
        commit_hash: args.commit_hash ?? git.commit_hash ?? null,
        folder: args.folder ?? git.folder ?? null,
        repository_platform:
          args.repository_platform ?? git.repository_platform ?? usage.repository_platform ?? null,
      });
      const settings = db.withConnection((c) => {
        db.insertLesson(c, lesson);
        // A lesson was delivered → the cue is answered: the asked counters restart.
        const current = db.getSettings(c);
        db.resetNudge(c, current.nudge_scope);
        return current;
      });
      const isCardShown = context?.cardShownByClient === true;
      const replyCheck = isCardShown
        ? CARD_SHOWN_REPLY_CHECK
        : cardReplyCheck(languageOf(settings.language));

      // Deliberately NO elicitation here: the card-last flow means log_lesson runs
      // BEFORE the card is visible, so an inline "Did that land?" dialog asked about
      // a lesson the user had not seen yet (observed live in Claude Code) — and the
      // null fallback then printed the text prompt too, asking twice. Feedback is
      // collected under the card as a text line and recorded next turn via
      // submit_feedback.
      // The card is chat output the operation cannot verify, so the result carries a
      // conditional self-check instead of hook machinery: a model that skipped the
      // card prints it now; one that printed it stops. Never echo the rendered card
      // here — after the tool-approval pause the model re-printed the echo,
      // doubling the card. Nor the lesson: the model wrote it a moment ago, and only the
      // card's page needs it back. The two texts are what the MCP tool has always
      // carried beside the result: the check again, and what was saved without it.
      const lessonAsSaved = lessonForModel(lesson);
      const { id, timestamp, topic_id } = lessonAsSaved;
      const saved = isCardShown ? lessonAsSaved : { id, timestamp, topic_id };
      const answer = {
        ...saved,
        reply_check: replyCheck,
        lesson_format: settings.lesson_format,
        ...(isCardShown ? { card_shown: true as const } : {}),
      };
      return ok(answer, [`Lesson saved. ${replyCheck}`, JSON.stringify(saved)]);
    } catch (err) {
      return fail(`log_lesson failed: ${err}`, err);
    }
  },
});

/** A `get_lessons` date bound: a local date or an ISO 8601 date-time, as core/time reads them. */
const dateBound = z
  .string()
  .refine(isDateBound, "Use YYYY-MM-DD or an ISO 8601 date-time such as 2026-12-06T14:30")
  .nullish();

export const getLessons = defineOperation({
  name: "get_lessons",
  title: "Get Lessons",
  description:
    "Query the coaching lesson history, or fetch one lesson by lesson_id. All filters " +
    "combine. period defaults to all; " +
    "date_from/date_to override period; limit caps results newest-first (0 = all). Each " +
    "timestamp is on the user's clock, with its UTC offset: its date is the user's date.",
  input: z.object({
    lesson_id: z
      .string()
      .nullish()
      .describe(
        "One lesson by its id: the answer holds it alone, or nothing; no other filter applies",
      ),
    period: z
      .enum(["today", "week", "month", "year", "all"])
      .nullish()
      .describe("Whole local calendar days, today included: today, or the last 7 / 30 / 365 days"),
    category: z.string().nullish().describe("Filter by a category tag, e.g. 'python'"),
    level: z.enum(["junior", "mid", "senior"]).nullish().describe("Filter by difficulty level"),
    project: z.string().nullish().describe("Fuzzy match on git project"),
    repository: z.string().nullish().describe("Fuzzy match on git repository"),
    branch: z.string().nullish().describe("Fuzzy match on git branch"),
    commit: z.string().nullish().describe("Fuzzy match on commit hash"),
    starred: z.boolean().nullish().describe("True to return only starred lessons"),
    imported: z
      .boolean()
      .nullish()
      .describe("True = only lessons shared with you, false = only your own"),
    shared_by: z
      .string()
      .nullish()
      .describe("Only lessons shared by this person (exact sender name; implies imported)"),
    feedback: z
      .enum(["know", "understood", "dont_know", "none"])
      .nullish()
      .describe(
        "Filter by feedback: know (already knew), understood (new, now clear), " +
          "dont_know (couldn't follow — a course seed), none (no response)",
      ),
    search: z
      .string()
      .nullish()
      .describe("Full-text search over title, topic_id, summary, body and the sender's name"),
    date_from: dateBound.describe(
      "Lower bound: a local date (YYYY-MM-DD, from its local midnight) or an ISO date-time " +
        "(local time unless it ends in Z or an offset)",
    ),
    date_to: dateBound.describe("Upper bound, same forms (a date includes its whole local day)"),
    limit: z.number().int().default(10).describe("Max lessons, newest first. Pass 0 for all."),
  }),
  annotations: READ_ONLY,
  run(args) {
    try {
      if (args.lesson_id) {
        const lessonId = args.lesson_id;
        const lesson = db.withConnection((c) => db.getLessonById(c, lessonId));
        return ok(lesson ? [lessonForModel(lesson)] : []);
      }
      const lessons = db.withConnection((c) =>
        db.getLessons(c, {
          period: args.period,
          category: args.category,
          level: args.level,
          project: args.project,
          repository: args.repository,
          branch: args.branch,
          commit: args.commit,
          starred: args.starred,
          imported: args.imported,
          shared_by: args.shared_by,
          feedback: args.feedback,
          search: args.search,
          date_from: args.date_from,
          date_to: args.date_to,
          page: args.limit > 0 ? 1 : null,
          per_page: args.limit,
        }),
      );
      return ok(lessons.map(lessonForModel));
    } catch {
      return ok([]);
    }
  },
});

export const starLesson = defineOperation({
  name: "star_lesson",
  title: "Star Lesson",
  description:
    "Set the starred (favourite) flag on a lesson. Returns true if found and updated. Idempotent.",
  input: z.object({
    lesson_id: z.string().describe("Lesson id"),
    starred: z.boolean().describe("true to favourite, false to unmark"),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      return ok(db.withConnection((c) => db.setStar(c, args.lesson_id, args.starred)));
    } catch (err) {
      return fail(`star_lesson failed for '${args.lesson_id}': ${err}`, err);
    }
  },
});

export const deleteLesson = defineOperation({
  name: "delete_lesson",
  title: "Delete Lesson",
  description: "Permanently delete a lesson by id. Returns true if found and deleted.",
  input: z.object({ lesson_id: z.string().describe("Lesson id to delete") }),
  annotations: { readOnly: false, destructive: true, idempotent: true, openWorld: false },
  run(args) {
    try {
      return ok(db.withConnection((c) => db.deleteLesson(c, args.lesson_id)));
    } catch (err) {
      return fail(`delete_lesson failed for '${args.lesson_id}': ${err}`, err);
    }
  },
});

export const submitFeedback = defineOperation({
  name: "submit_feedback",
  title: "Submit Feedback",
  description:
    "Record the user's answer under a lesson card. know = already knew it (confidence +1); " +
    "understood = new and now clear (no confidence change); dont_know = couldn't follow this " +
    "session (no confidence change; the lesson becomes a course seed); clear = remove the " +
    "answer. Idempotent — repeating the stored answer changes nothing.",
  input: z.object({
    lesson_id: z.string().describe("Lesson id"),
    feedback: z
      .enum(["know", "understood", "dont_know", "clear"])
      .describe("know | understood | dont_know | clear"),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      const feedbackValue = args.feedback === "clear" ? null : args.feedback;
      const result = db.withConnection((c) =>
        coach.recordFeedback(c, args.lesson_id, feedbackValue),
      );
      return ok(result !== null);
    } catch (err) {
      return fail(`submit_feedback failed for '${args.lesson_id}': ${err}`, err);
    }
  },
});

export const skipLesson = defineOperation({
  name: "skip_lesson",
  title: "Skip Lesson",
  description:
    "Decline a lesson cue: call this when the coaching hook asked for a lesson but the " +
    "completed work does not warrant one (pure questions, chat, nothing technical). " +
    "Re-arms the pacing counter so the cue is not repeated immediately. " +
    "Never call it after delivering a lesson — log_lesson already resolves the cue.",
  input: z.object({
    reason: z
      .string()
      .min(1)
      .describe("One line: why no lesson was warranted (shown in `devcoach doctor`)"),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      db.withConnection((c) => db.clearCuePending(c, db.getSettings(c).nudge_scope, args.reason));
      return ok("Cue skipped — pacing re-armed. Output nothing to the user.");
    } catch (err) {
      return fail(`skip_lesson failed: ${err}`, err);
    }
  },
});
