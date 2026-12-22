// Lesson sharing: handing one to another person, storing one that was given. A course is shared
// as an invitation (what it is about, and the lesson it grew from), never as the course itself.
import { z } from "zod";
import * as coach from "../../core/coach";
import * as courses from "../../core/courses";
import * as db from "../../core/db";
import { detectGitUserName } from "../../core/git";
import {
  buildCourseSharePayload,
  buildSharePayload,
  encodeCourseShareCode,
  encodeShareCode,
  findCourseInvitation,
  invitationContents,
  renderCourseShareText,
  renderShareLink,
  renderShareMarkdownFile,
  renderShareText,
  resolveSharedBy,
  type SharedCourse,
  ShareInputError,
  sharedLessonFilename,
  shareLinkFor,
} from "../../core/share";
import { fetchSharedInput, needsFetch } from "../../core/share-fetch";
import { lessonForModel } from "../for-model";
import { defineOperation, fail, ok, READ_ONLY } from "../operation";
import { lessonOutput } from "./shapes";

const shareOutput = z.object({
  transport: z.enum(["text", "link", "file"]),
  code: z.string(),
  text: z.string().nullable(),
  link: z.string().nullable(),
  markdown: z.string().nullable(),
  filename: z.string().nullable(),
  shared_by: z.string().nullable(),
  include_context: z.boolean(),
  reply_check: z.string(),
});

const importOutput = z.object({
  kind: z.enum(["shared", "lessons"]),
  inserted: z.number().int(),
  duplicated: z.number().int(),
  invalid: z.number().int(),
  lesson: lessonOutput.nullable(),
  topic_tracked: z.boolean().nullable(),
  reply_check: z.string(),
});

const SHARE_REPLY_CHECK: Record<"text" | "link" | "file", string> = {
  text:
    "Reply with `text` verbatim as the final message: the card as markdown, then the last line " +
    "(devcoach:lesson:1:…) inside a fenced code block, character for character — never paraphrase, " +
    "wrap, truncate or split it.",
  link: "Reply with `link` on its own line, unchanged.",
  file:
    "Write `markdown` to `filename` (in the workspace unless the user named a path) with your " +
    "file tool, then confirm the path in one line; do not print the markdown.",
};
const IMPORT_REPLY_CHECK =
  "Confirm in one line: the title, who shared it, and that it joined the coaching log (feedback " +
  "works as usual; it does not count against the daily limit). If topic_tracked is false, offer " +
  "to track the topic with add_topic — only on confirmation.";

export const shareLesson = defineOperation({
  name: "share_lesson",
  title: "Share Lesson",
  description:
    "Hand a lesson to another person. transport 'text' (default) returns the card plus a one-line " +
    "code to paste anywhere; 'link' a server-less URL that previews the lesson and imports it " +
    "into their dashboard; 'file' the contents of a .devcoach.md file. Only title, summary, " +
    "body, topic, categories and level travel unless include_context is true; local paths " +
    "never do. Pick the lesson with get_lessons first.",
  input: z.object({
    lesson_id: z.string().describe("Lesson id (from get_lessons)"),
    transport: z
      .enum(["text", "link", "file"])
      .default("text")
      .describe("text = card + code to paste; link = share URL; file = .devcoach.md contents"),
    include_context: z
      .boolean()
      .default(false)
      .describe(
        "Include project/branch/commit/task context (off by default — privacy). Local paths are never included.",
      ),
    shared_by: z
      .string()
      .nullish()
      .describe(
        "Sender name. Omit → the share_name setting, then git user.name. Empty string → anonymous.",
      ),
  }),
  output: shareOutput,
  annotations: READ_ONLY,
  run(args) {
    try {
      const found = db.withConnection((c) => {
        const lesson = db.getLessonById(c, args.lesson_id);
        if (!lesson) return null;
        const sharedBy = resolveSharedBy({
          explicit: args.shared_by ?? null,
          setting: db.getSettings(c).share_name,
          gitUserName: detectGitUserName(),
        });
        return buildSharePayload(lesson, { includeContext: args.include_context, sharedBy });
      });
      if (!found) {
        return fail(
          `share_lesson: lesson '${args.lesson_id}' not found — call get_lessons to pick one`,
        );
      }
      return ok({
        transport: args.transport,
        code: encodeShareCode(found),
        text: args.transport === "text" ? renderShareText(found) : null,
        link: args.transport === "link" ? renderShareLink(found) : null,
        markdown: args.transport === "file" ? renderShareMarkdownFile(found) : null,
        filename: args.transport === "file" ? sharedLessonFilename(found) : null,
        shared_by: found.shared_by,
        include_context: args.include_context,
        reply_check: SHARE_REPLY_CHECK[args.transport],
      });
    } catch (err) {
      return fail(`share_lesson failed: ${err}`, err);
    }
  },
});

export const importLesson = defineOperation({
  name: "import_lesson",
  title: "Import Lesson",
  description:
    "Store a lesson someone shared. Pass whatever the user handed you, verbatim: the " +
    "devcoach:lesson:1:… code, the whole copied card, the share link, a URL to the lesson " +
    "text, the contents of a .devcoach.md file, or a lessons JSON export. The lesson joins the " +
    "coaching log as their own (feedback works as usual) but never counts against the daily " +
    "limit; re-importing the same share is reported as a duplicate, not an error. A course " +
    "invitation (devcoach:course:1:…) goes to import_course.",
  input: z.object({
    payload: z
      .string()
      .min(1)
      .describe("The code, link, URL, card text, file text or JSON — verbatim"),
  }),
  output: importOutput,
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: true },
  async run(args) {
    try {
      const raw = needsFetch(args.payload) ? await fetchSharedInput(args.payload) : args.payload;
      if (findCourseInvitation(raw)) {
        return fail(
          "import_lesson: this is a course invitation, not a lesson — pass it to import_course",
        );
      }
      const result = db.withConnection((c) => coach.importSharedInput(c, raw));
      return ok({
        ...result,
        lesson: result.lesson && lessonForModel(result.lesson),
        reply_check: IMPORT_REPLY_CHECK,
      });
    } catch (err) {
      if (err instanceof ShareInputError) return fail(`import_lesson: ${err.message}`, err);
      return fail(`import_lesson failed: ${err}`, err);
    }
  },
});

// ── Courses: an invitation ───────────────────────────────────────────────────

/** How the model must answer a share_course call; what it says travelled is what did. */
function courseShareReplyCheck(transport: "text" | "link", invitation: SharedCourse): string {
  const reply =
    transport === "text"
      ? "Reply with `text` verbatim as the final message: the invitation as markdown, then the " +
        "last line (devcoach:course:1:…) inside a fenced code block, character for character — " +
        "never paraphrase, wrap, truncate or split it."
      : "Reply with `link` on its own line, unchanged.";
  return (
    `${reply} Then say in one line what travelled: ${invitationContents(invitation)} — never ` +
    "the course page, its steps, the progress or the answers to the prerequisite questions."
  );
}

/** The refusal of an invitation that would be only a title, with the way out. */
function nothingToAimAt(courseId: string, lessonLeftOut: boolean): string {
  return (
    "share_course: this course has no goal and no lesson would travel, so nothing would say what " +
    "it is for. Write ONE sentence on what it teaches, from its title, topic and steps (never " +
    "the user's progress, answers or project), show it to the user for a yes or a correction, " +
    `save it with update_course_progress({course_id: "${courseId}", goal}), then call ` +
    "share_course again" +
    (lessonLeftOut ? " — or leave the starting lesson in (include_lesson: true)" : "")
  );
}

export const shareCourse = defineOperation({
  name: "share_course",
  title: "Share Course",
  description:
    "Invite another person to a course. What travels is what the course is about: its title, " +
    "topic and goal and, unless include_lesson is false, the lesson it grew from (shared like " +
    "a lesson, without context). The course page, its steps, the progress and the answers to " +
    "the prerequisite questions never travel: the other person's coach writes their own " +
    "course. A course that has neither a goal nor a lesson to share is refused, with how to give " +
    "it a goal. transport 'text' (default) returns the invitation plus a one-line code to paste " +
    "anywhere; 'link' a server-less URL that shows it. Pick the course with get_courses first.",
  input: z.object({
    course_id: z.string().describe("Course id (from get_courses)"),
    transport: z
      .enum(["text", "link"])
      .default("text")
      .describe("text = the invitation + code to paste; link = share URL"),
    include_lesson: z
      .boolean()
      .default(true)
      .describe("Include the lesson the course grew from (false = the title and the goal alone)"),
    shared_by: z
      .string()
      .nullish()
      .describe(
        "Sender name. Omit → the share_name setting, then git user.name. Empty string → anonymous.",
      ),
  }),
  output: z.object({
    transport: z.enum(["text", "link"]),
    code: z.string(),
    text: z.string().nullable(),
    link: z.string().nullable(),
    shared_by: z.string().nullable(),
    goal: z.string().nullable(),
    lesson_included: z.boolean(),
    reply_check: z.string(),
  }),
  annotations: READ_ONLY,
  run(args) {
    try {
      const found = db.withConnection((c) => {
        const course = courses.getCourse(c, args.course_id);
        if (!course) return null;
        const seed = course.lesson_id ? db.getLessonById(c, course.lesson_id) : null;
        const sharedBy = resolveSharedBy({
          explicit: args.shared_by ?? null,
          setting: db.getSettings(c).share_name,
          gitUserName: detectGitUserName(),
        });
        const invitation = buildCourseSharePayload(course, args.include_lesson ? seed : null, {
          sharedBy,
        });
        return { invitation, lessonLeftOut: seed !== null && !args.include_lesson };
      });
      if (!found) {
        return fail(
          `share_course: course '${args.course_id}' not found — call get_courses to pick one`,
        );
      }
      const { invitation } = found;
      if (!invitation) return fail(nothingToAimAt(args.course_id, found.lessonLeftOut));
      const code = encodeCourseShareCode(invitation);
      return ok({
        transport: args.transport,
        code,
        text: args.transport === "text" ? renderCourseShareText(invitation, code) : null,
        link: args.transport === "link" ? shareLinkFor(code) : null,
        shared_by: invitation.shared_by,
        goal: invitation.course.goal,
        lesson_included: invitation.lesson !== null,
        reply_check: courseShareReplyCheck(args.transport, invitation),
      });
    } catch (err) {
      return fail(`share_course failed: ${err}`, err);
    }
  },
});

// The course flow is user-initiated: an invitation is an offer to start it, never a course
// written on arrival. The receiver's own coach asks the prerequisite questions and writes it.
// It says only what is true of THIS invitation: one without a lesson saved nothing, and one that
// says neither a goal nor a lesson (made by hand) leaves the aim to be asked first.
function importCourseReplyCheck(goal: string | null, outcome: SeedOutcome): string {
  const hasLesson = outcome === "imported" || outcome === "already_in_log";
  const invited = goal
    ? "Tell the user in two lines who invites them (shared_by; null = someone) to which course " +
      "(course.title) and its goal (course.goal)"
    : "Tell the user who invites them (shared_by; null = someone) to which course (course.title)";
  const target = goal
    ? "course.title and course.goal are the target"
    : "course.title is the target, and the lesson is what the course must make clear";
  const askTheAim =
    "the invitation does not say what the course is for, so first ask, alone in its message, " +
    "what they want to be able to do at the end: their answer is the goal of the course. Then ";
  return (
    `Nothing is created yet: do NOT write a course from this answer. ${invited}. ` +
    `${SEED_REPLY[outcome]} Then ask ONE yes/no question: start this course now? Yes → ` +
    (goal || hasLesson ? "" : askTheAim) +
    "the course flow of the devcoach skill (references/course.md, from an invitation): the seed " +
    `is ${hasLesson ? "lesson.id" : "a free concept on course.topic_id, with no lesson_id"}; ` +
    (goal || hasLesson ? `${target}; ` : "") +
    "explore the prerequisites one question per message before create_course — the course is " +
    "written for this user, never copied. No → say they can start it any time by handing you " +
    "the invitation again."
  );
}

/** What to say of the lesson an invitation starts from. */
const SEED_REPLY: Record<SeedOutcome, string> = {
  imported: "Say that the lesson it starts from is in their log now (lesson.title).",
  already_in_log: "Say that the lesson it starts from was already in their log (lesson.title).",
  invalid: "Say that the lesson it starts from could not be stored.",
  none: "It comes without a lesson, so nothing was saved: do not say that anything was.",
};

export const importCourse = defineOperation({
  name: "import_course",
  title: "Import Course Invitation",
  description:
    "Take in a course invitation someone shared. Pass what the user handed you, verbatim: the " +
    "devcoach:course:1:… code, the whole copied invitation, its share link or a URL to its " +
    "text. No course is created: the lesson the course starts from joins the coaching log as a " +
    "shared lesson (an invitation may have none: nothing is saved then), and the answer " +
    "carries the title, topic and goal for the course flow, which starts only when the user " +
    "says so.",
  input: z.object({
    payload: z
      .string()
      .min(1)
      .describe("The code, link, URL or the whole invitation text — verbatim"),
  }),
  output: z.object({
    course: z.object({ title: z.string(), topic_id: z.string(), goal: z.string().nullable() }),
    shared_by: z.string().nullable(),
    lesson: lessonOutput.nullable(),
    lesson_outcome: z.enum(["imported", "already_in_log", "invalid", "none"]),
    reply_check: z.string(),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: true },
  async run(args) {
    try {
      const raw = needsFetch(args.payload) ? await fetchSharedInput(args.payload) : args.payload;
      const shared = findCourseInvitation(raw);
      if (!shared) {
        return fail(
          "import_course: no course invitation here — expected a devcoach:course code or its " +
            "share link (a devcoach:lesson code goes to import_lesson)",
        );
      }
      const { invitation, lesson } = db.withConnection((c) =>
        coach.importCourseInvitation(c, shared),
      );
      const outcome = seedOutcome(lesson);
      return ok({
        course: invitation.course,
        shared_by: invitation.shared_by,
        lesson: lesson?.lesson ? lessonForModel(lesson.lesson) : null,
        lesson_outcome: outcome,
        reply_check: importCourseReplyCheck(invitation.course.goal, outcome),
      });
    } catch (err) {
      if (err instanceof ShareInputError) return fail(`import_course: ${err.message}`, err);
      return fail(`import_course failed: ${err}`, err);
    }
  },
});

type SeedOutcome = "imported" | "already_in_log" | "invalid" | "none";

/** What became of the lesson an invitation starts from. */
function seedOutcome(lesson: coach.SharedImportResult | null): SeedOutcome {
  if (!lesson) return "none";
  if (lesson.inserted) return "imported";
  return lesson.duplicated ? "already_in_log" : "invalid";
}
