// Lesson sharing: handing one to another person, storing one that was given.
import { z } from "zod";
import * as coach from "../../core/coach";
import * as db from "../../core/db";
import { detectGitUserName } from "../../core/git";
import {
  buildSharePayload,
  encodeShareCode,
  renderShareLink,
  renderShareMarkdownFile,
  renderShareText,
  resolveSharedBy,
  ShareInputError,
  sharedLessonFilename,
} from "../../core/share";
import { fetchSharedInput, isHttpUrl } from "../../core/share-fetch";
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
    "limit; re-importing the same share is reported as a duplicate, not an error.",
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
      const raw =
        isHttpUrl(args.payload) && !args.payload.includes("#devcoach:lesson:")
          ? await fetchSharedInput(args.payload)
          : args.payload;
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
