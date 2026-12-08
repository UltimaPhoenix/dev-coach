// Courses. A course is one rich, self-contained HTML document the model writes itself (like the
// notebook) at the path create_course returns; add_course_step registers each section as a
// step, update_course_progress tracks it, get_courses reads it all back. The dashboard shows
// the document in a sandboxed frame — devcoach never inlines or sanitises it.
import { z } from "zod";
import * as courses from "../../core/courses";
import * as db from "../../core/db";
import {
  CourseStatusSchema,
  CourseStepKindSchema,
  CourseStepStatusSchema,
  type Language,
} from "../../core/models";
import { courseForModel, stepForModel } from "../for-model";
import { defineOperation, fail, ok, READ_ONLY } from "../operation";
import { languageOutput, languagePayload } from "../state";
import { courseOutput, courseStepOutput } from "./shapes";

/** What create_course asks of the model next; it names the course's language when one is set. */
const courseReplyCheck = (language: Language | null): string =>
  "Write ONE self-contained HTML document at document_path (inline CSS + JS, no external URLs, " +
  'no fetch, no <form>, no alert/confirm/prompt) with one <section id="step-N"> per step, using ' +
  "your file tools — never paste HTML into the chat. " +
  (language
    ? `Write it in ${language.name} (${language.tag}), the language the user set for lessons ` +
      `and courses — step titles, text, checks, <html lang="${language.tag}"> — and teach it ` +
      `in ${language.name} in chat; code and identifiers stay as they are. `
    : "") +
  'Code goes in <pre><code class="language-…"> ' +
  'and the document carries ONE <script data-devcoach="highlighter"></script> placeholder: ' +
  "devcoach fills it with the highlighter when you register steps (never write one yourself, " +
  "never re-read the whole file afterwards). Then register every section with " +
  "add_course_step (position order, anchor = the section id). Teach one step per message and " +
  "tell the user the course is on the dashboard under Courses (/devcoach:ui).";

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
    goal: z.string().nullish().describe("One sentence: what the user will be able to do"),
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
    reply_check: z.string(),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: false, openWorld: false },
  run(args) {
    try {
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
          goal: args.goal ?? null,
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
        reply_check: courseReplyCheck(language),
      });
    } catch (err) {
      return fail(`create_course failed: ${err}`, err);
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
    "With position: set that step to todo | done | skipped (the course completes itself once " +
    "every step is done or skipped). Without position: set the course to active | completed | " +
    "abandoned.",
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
      .describe("Step: todo | done | skipped — course: active | completed | abandoned"),
  }),
  output: courseOutput,
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      const out = db.withConnection((c) => {
        if (args.position != null) {
          const status = CourseStepStatusSchema.parse(args.status);
          return courses.setStepStatus(c, args.course_id, args.position, status);
        }
        return courses.setCourseStatus(c, args.course_id, CourseStatusSchema.parse(args.status));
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

export const getCourses = defineOperation({
  name: "get_courses",
  title: "Get Courses",
  description:
    "List courses with their steps and progress; filter by id, seed lesson or status. " +
    "'continue the course' = status active.",
  input: z.object({
    course_id: z.string().nullish().describe("One course"),
    lesson_id: z.string().nullish().describe("Courses seeded by this lesson"),
    status: CourseStatusSchema.nullish().describe("active | completed | abandoned"),
  }),
  output: z.object({
    courses: z.array(courseOutput.extend({ course_dir: z.string() })),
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
        })),
      });
    } catch {
      return ok({ courses: [] });
    }
  },
});
