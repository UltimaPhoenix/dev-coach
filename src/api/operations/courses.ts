// Courses. A course is one rich, self-contained HTML document the model writes itself (like the
// notebook) at the path create_course returns; add_course_step registers each section as a
// step, update_course_progress tracks it, get_courses reads it all back. The dashboard shows
// the document in a sandboxed frame — devcoach never inlines or sanitises it.
import type { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import * as courses from "../../core/courses";
import * as db from "../../core/db";
import {
  CourseStatusSchema,
  CourseStepKindSchema,
  CourseStepStatusSchema,
  type CourseWithSteps,
  type Language,
} from "../../core/models";
import { type Channel, dashboardCommand, describeRuntime } from "../../core/runtime";
import { normalizeGoal } from "../../core/share";
import { courseForModel, stepForModel } from "../for-model";
import { defineOperation, fail, ok, READ_ONLY } from "../operation";
import { languageOutput, languagePayload } from "../state";
import { devcoachCommand } from "../transport";
import { courseOutput, courseStepOutput } from "./shapes";

/** The port `devcoach ui` listens on when none is given. */
const DEFAULT_UI_PORT = 7860;

/**
 * The ways back into a course, for the hand-over: what to say, what to type, what to click.
 * Data and not prose, because none of it can be guessed: the terminal command depends on how
 * this devcoach was installed, the slash command exists only in the Claude Code plugins (each
 * has its own name, which is its shell command's too), and a
 * path becomes a link only as a real file URL.
 */
export function courseHowToOpen(courseId: string, channel: Channel) {
  return {
    prompt: "open my course",
    slash_command: channel === "claude-plugin" ? `/${devcoachCommand()}:course continue` : null,
    terminal: dashboardCommand(channel),
    page: `http://localhost:${DEFAULT_UI_PORT}/courses/${encodeURIComponent(courseId)}`,
    file: pathToFileURL(courses.documentPath(courseId)).href,
  };
}

// A written course is read, not recited: the document holds each step in full (the live
// example, the check with its reveal) and the user has not opened it when the last step is
// registered. A check asked in chat at that moment is a question about a page nobody has seen.
const COURSE_HAND_OVER =
  "When the last step is registered, hand the course over. Did the user already say what " +
  "they want next? Then do that at once, without asking: open it = open_ui with course_id " +
  "and open: true, then give them the url it returns; here in the chat = teach step 1 now, " +
  "one step per message — their choice stands: do not ask them to open it instead. If they " +
  "did not say, they have not opened the course yet: do NOT " +
  "start teaching it on your own and ask no check question — ask ONE yes/no question, " +
  "whether to open the course now. Yes: open_ui with course_id and open: true, then the url " +
  "as a link. No: open nothing and say it is saved. After either answer tell them how to " +
  "open it from now on, with how_to_open exactly as returned. After a no, one way per line: " +
  "what to say (prompt), what to type (slash_command when it is not null; terminal, in a " +
  "terminal), the links (page, live once the dashboard runs; file). After a yes the link " +
  "is already there, so ONE line: prompt and terminal. Then say in ONE line that the course " +
  'can also be taken here in the chat if they ask for it ("teach it here"), and that you ' +
  "do not recommend it: the live examples and the checks only run in the page. End the " +
  "turn there, in a few lines: no recap of the steps or the prerequisites, and never the " +
  "answer to a check.";
/** What create_course asks of the model next; it names the course's language when one is set. */
const courseReplyCheck = (language: Language | null): string =>
  "Write ONE self-contained HTML document at document_path (inline CSS + JS, no external URLs, " +
  'no fetch, no <form>, no alert/confirm/prompt) with one <section id="step-N"> per step, using ' +
  "your file tools — never paste HTML into the chat. " +
  (language
    ? `Write it in ${language.name} (${language.tag}), the language the user set for lessons ` +
      `and courses — step titles, text, checks, <html lang="${language.tag}"> — and talk about ` +
      `it in ${language.name} in chat; code and identifiers stay as they are. `
    : "") +
  'Code goes in <pre><code class="language-…"> ' +
  'and the document carries ONE <script data-devcoach="highlighter"></script> placeholder: ' +
  "devcoach fills it with the highlighter when you register steps (never write one yourself, " +
  "never re-read the whole file afterwards). Then register every section with " +
  "add_course_step (position order, anchor = the section id). " +
  COURSE_HAND_OVER;

export const createCourse = defineOperation({
  name: "create_course",
  title: "Create Course",
  description:
    "Start a step-by-step course, usually from a lesson the user couldn't follow. Pass the " +
    "prerequisite chain you explored ([{concept, known}], top-down). Returns the course row, " +
    "course_dir and document_path — write the document there yourself, then call " +
    "add_course_step for each section.",
  input: z.object({
    title: z.string().min(1).describe("Course title, e.g. 'From sums to logarithms'"),
    topic_id: z.string().min(1).describe("The lesson-style topic id the course belongs to"),
    goal: z
      .string()
      .nullish()
      .describe(
        "One sentence: what the user will be able to do. Always give it; required with no " +
          "lesson_id. It is kept on the course, and says what it is for when it is shared",
      ),
    lesson_id: z
      .string()
      .nullish()
      .describe("The seed lesson's id, when the course grows from one"),
    prerequisites: z
      .array(z.object({ concept: z.string().min(1), known: z.boolean() }))
      .default([])
      .describe("The explored chain, top-down: [{concept, known}]"),
  }),
  output: courseOutput.extend({
    course_dir: z.string(),
    document_path: z.string(),
    seed_context: z
      .object({
        task_context: z.string().nullable(),
        project: z.string().nullable(),
        repository: z.string().nullable(),
        branch: z.string().nullable(),
      })
      .nullable(),
    // The language the course is written in (the language setting): null = the user's.
    language: languageOutput,
    // How the user opens the course from now on: the hand-over's tip, in this install's words.
    how_to_open: z.object({
      prompt: z.string(),
      slash_command: z.string().nullable(),
      terminal: z.string(),
      page: z.string(),
      file: z.string(),
    }),
    reply_check: z.string(),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: false, openWorld: false },
  run(args) {
    try {
      const goal = normalizeGoal(args.goal);
      if (!args.lesson_id && !goal) {
        return fail(
          "create_course: a course with no lesson needs a goal, or nothing says what it is for — " +
            "say in one sentence what the user will be able to do, and pass it as goal",
        );
      }
      const created = db.withConnection((c) => {
        const seed = args.lesson_id ? db.getLessonById(c, args.lesson_id) : null;
        if (args.lesson_id && !seed) {
          throw new courses.CourseError(
            `lesson '${args.lesson_id}' not found — call get_lessons to pick one`,
          );
        }
        const course = courses.createCourse(c, {
          title: args.title,
          topic_id: args.topic_id,
          goal,
          lesson_id: args.lesson_id ?? null,
          prerequisites: args.prerequisites,
        });
        return { course, seed, language: db.getSettings(c).language };
      });
      const language = languagePayload(created.language);
      return ok({
        ...courseForModel(created.course),
        course_dir: courses.courseDir(created.course.id),
        document_path: courses.documentPath(created.course.id),
        seed_context: created.seed
          ? {
              task_context: created.seed.task_context,
              project: created.seed.project,
              repository: created.seed.repository,
              branch: created.seed.branch,
            }
          : null,
        language,
        how_to_open: courseHowToOpen(created.course.id, describeRuntime().where.channel),
        reply_check: courseReplyCheck(language),
      });
    } catch (err) {
      return fail(`create_course failed: ${err}`, err);
    }
  },
});

export const saveCourseDocument = defineOperation({
  name: "save_course_document",
  title: "Save Course Document",
  description:
    "Store the HTML document of a course just created, for a caller that has no file tools " +
    "(an app built on devcoach). Written once: a course that already has its document is " +
    "refused, never replaced. Returns the section ids found, to register with " +
    "add_course_step. An agent with file tools writes document_path itself and does not " +
    "need this.",
  input: z.object({
    course_id: z.string().describe("Course id (from create_course)"),
    html: z
      .string()
      .min(1)
      .describe('The whole document: one <section id="step-N"> per step, self-contained'),
  }),
  output: z.object({
    course_id: z.string(),
    document_path: z.string(),
    bytes: z.number().int(),
    sections: z.array(z.string()),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: false, openWorld: false },
  run(args) {
    try {
      const saved = db.withConnection((c) => courses.saveDocument(c, args.course_id, args.html));
      return ok({
        course_id: args.course_id,
        document_path: saved.path,
        bytes: saved.bytes,
        sections: saved.anchors,
      });
    } catch (err) {
      return fail(`save_course_document failed: ${err}`, err);
    }
  },
});

export const addCourseStep = defineOperation({
  name: "add_course_step",
  title: "Add Course Step",
  description:
    "Register a step of a course: the section with id=<anchor> must already exist in the " +
    "course document. Appended by default; pass `after` to insert it after that step (0 = first) — " +
    "the following steps are renumbered.",
  input: z.object({
    course_id: z.string().describe("Course id (from create_course)"),
    title: z.string().min(1).describe("Step title"),
    kind: CourseStepKindSchema.describe("concept | example | practice | check"),
    anchor: z
      .string()
      .regex(/^[a-z0-9][a-z0-9-]*$/)
      .describe("The section's id in the document, e.g. step-1"),
    after: z
      .number()
      .int()
      .min(0)
      .nullish()
      .describe("Insert after this step number (0 = first); omit to append"),
  }),
  output: courseOutput.extend({ step: courseStepOutput }),
  annotations: { readOnly: false, destructive: false, idempotent: false, openWorld: false },
  run(args) {
    try {
      const out = db.withConnection((c) => {
        const step = courses.addStep(c, args.course_id, {
          title: args.title,
          kind: args.kind,
          anchor: args.anchor,
          after: args.after,
        });
        const course = courses.getCourse(c, args.course_id);
        return { ...(course && courseForModel(course)), step: stepForModel(step) };
      });
      return ok(out);
    } catch (err) {
      return fail(`add_course_step failed: ${err}`, err);
    }
  },
});

export const updateCourseProgress = defineOperation({
  name: "update_course_progress",
  title: "Update Course Progress",
  description:
    "With goal: keep on the course the sentence that says what it is for (alone, or beside a " +
    "status); only one the user confirmed. " +
    "With position: set that step to todo | done | skipped (the course completes itself once " +
    "every step is done or skipped). Without position: set the course to active | completed | " +
    "abandoned. active takes a course back up where it was left, the way back from abandoned " +
    "(only when the user asks): its steps keep their status, so it reopens on the first todo " +
    "step; one with no todo step left becomes completed.",
  input: z.object({
    course_id: z.string().describe("Course id"),
    position: z
      .number()
      .int()
      .min(1)
      .nullish()
      .describe("Step number (1-based); omit for the course"),
    status: z
      .string()
      .nullish()
      .describe("Step: todo | done | skipped — course: active | completed | abandoned"),
    goal: z
      .string()
      .nullish()
      .describe(
        "One sentence: what the course teaches somebody to do. Replaces the goal it has. Never " +
          "the user's progress, answers or project: it travels when the course is shared",
      ),
  }),
  output: courseOutput,
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      const goal = normalizeGoal(args.goal);
      if (args.status == null && (!goal || args.position != null)) {
        return fail(
          "update_course_progress: nothing to change — pass a status (with position, a step's), " +
            "or a goal",
        );
      }
      const out = db.withConnection((c) => {
        // The status first: one that is refused leaves the goal as it was.
        const course = args.status == null ? null : moveCourse(c, args, args.status);
        if (!goal || (args.status != null && !course)) return course;
        return courses.setCourseGoal(c, args.course_id, goal);
      });
      if (!out) {
        return fail(
          `update_course_progress: course '${args.course_id}'${
            args.position != null ? ` step ${args.position}` : ""
          } not found — call get_courses`,
        );
      }
      return ok(courseForModel(out));
    } catch (err) {
      return fail(`update_course_progress failed: ${err}`, err);
    }
  },
});

/** A step's status when a position is given, else the course's own; null = there is none. */
function moveCourse(
  conn: DatabaseSync,
  to: { course_id: string; position?: number | null },
  status: string,
): CourseWithSteps | null {
  return to.position == null
    ? courses.setCourseStatus(conn, to.course_id, CourseStatusSchema.parse(status))
    : courses.setStepStatus(conn, to.course_id, to.position, CourseStepStatusSchema.parse(status));
}

export const getCourses = defineOperation({
  name: "get_courses",
  title: "Get Courses",
  description:
    "List courses with their steps and progress; filter by id, seed lesson or status. " +
    "'continue the course' = status active; an abandoned course is resumed only when the user " +
    "says so. document says where the course's page stands: " +
    "ready, writing (a model is on it: do not start it again) or missing (left unfinished).",
  input: z.object({
    course_id: z.string().nullish().describe("One course"),
    lesson_id: z.string().nullish().describe("Courses seeded by this lesson"),
    status: CourseStatusSchema.nullish().describe("active | completed | abandoned"),
  }),
  output: z.object({
    courses: z.array(
      courseOutput.extend({
        course_dir: z.string(),
        document: z.enum(["ready", "writing", "missing"]),
      }),
    ),
  }),
  annotations: READ_ONLY,
  run(args) {
    try {
      const list = db.withConnection((c) => {
        if (args.course_id) {
          const one = courses.getCourse(c, args.course_id);
          return one ? [one] : [];
        }
        return courses.listCourses(c, { lesson_id: args.lesson_id, status: args.status });
      });
      return ok({
        courses: list.map((course) => ({
          ...courseForModel(course),
          course_dir: courses.courseDir(course.id),
          document: courses.documentState(course),
        })),
      });
    } catch {
      return ok({ courses: [] });
    }
  },
});
