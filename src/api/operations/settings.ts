// Settings the agent may change for the user.
import { z } from "zod";
import * as db from "../../core/db";
import {
  LESSON_FORMATS,
  LessonFormatSchema,
  NudgeInCourseSchema,
  NudgeScopeSchema,
  normalizeLanguage,
  UiHomeSchema,
  UiThemeSchema,
} from "../../core/models";
import { defineOperation, fail, type OperationResult, ok, READ_ONLY } from "../operation";

const settingsOutput = z.object({
  max_per_day: z.number().int(),
  min_gap_minutes: z.number().int(),
  ui_theme: UiThemeSchema,
  ui_home: UiHomeSchema,
  nudge_every: z.number().int(),
  nudge_scope: NudgeScopeSchema,
  nudge_in_course: NudgeInCourseSchema,
  lesson_format: LessonFormatSchema,
  language: z.string(),
  share_name: z.string().nullable(),
});

export const updateSettings = defineOperation({
  name: "update_settings",
  title: "Update Settings",
  description:
    "Update a coaching setting. max_per_day: integer 1-20. min_gap_minutes: integer 0-1440 " +
    "(0 = no cooldown). nudge_every: integer 0-1000 interactions between lesson cues " +
    "(1 = a cue on every turn; 0 = off: no cue, and no lesson the user did not ask for). nudge_scope: 'session' | 'global'. nudge_in_course: 'continue' " +
    "(lesson cues keep coming while a course is in progress — the default) | 'pause' (they " +
    "wait until it is completed or abandoned). lesson_format: how the lesson card is " +
    "written in the chat — 'quote-color' (the default: a quote, painted in devcoach's teal " +
    "where the client can), 'boxed' (a quote, painted as a closed teal frame where the " +
    "client can), 'quote' (the plain quote) or 'bands' (two dash bands, the card of " +
    "earlier versions). language: the language lessons and courses are written in — " +
    "a BCP 47 language tag such as 'it', 'en' or 'pt-BR', or 'auto' (the default: none is " +
    "forced and they follow the user's language). share_name: the sender name proposed when " +
    "sharing a lesson (max 80 chars, empty clears). Returns the full updated Settings.",
  input: z.object({
    key: z
      .enum([
        "max_per_day",
        "min_gap_minutes",
        "nudge_every",
        "nudge_scope",
        "nudge_in_course",
        "lesson_format",
        "language",
        "share_name",
      ])
      .describe("Setting key"),
    value: z
      .string()
      .describe(
        "New value (integer string; 'session'|'global' for nudge_scope; 'continue'|'pause' " +
          "for nudge_in_course; a format name for lesson_format; a language tag or 'auto' " +
          "for language; free text for share_name)",
      ),
  }),
  output: settingsOutput,
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  // No catch around the save: a database that refuses the write throws, and the transport
  // reports the bare message (the MCP tool always did; `runOperation` does the same).
  run(args) {
    const save = (v: string): OperationResult =>
      ok(
        db.withConnection((c) => {
          db.setSetting(c, args.key, v);
          return db.getSettings(c);
        }),
      );
    if (args.key === "share_name") {
      if (args.value.trim().length > db.SHARE_NAME_MAX) {
        return fail(`share_name must be at most ${db.SHARE_NAME_MAX} characters`);
      }
      return save(db.normalizeShareName(args.value));
    }
    if (args.key === "nudge_scope") {
      if (args.value !== "session" && args.value !== "global") {
        return fail("nudge_scope must be 'session' or 'global'");
      }
      return save(args.value);
    }
    if (args.key === "nudge_in_course") {
      if (args.value !== "continue" && args.value !== "pause") {
        return fail("nudge_in_course must be 'continue' or 'pause'");
      }
      return save(args.value);
    }
    if (args.key === "lesson_format") {
      if (!LessonFormatSchema.safeParse(args.value).success) {
        return fail(`lesson_format must be one of: ${LESSON_FORMATS.join(", ")}`);
      }
      return save(args.value);
    }
    if (args.key === "language") {
      const language = normalizeLanguage(args.value);
      if (language === null) {
        return fail(
          `'${args.value}' is not a language tag devcoach knows, so the language setting was not ` +
            "changed. Use a BCP 47 tag such as it, en, de or pt-BR, or auto to let lessons " +
            "and courses follow the user's language.",
        );
      }
      return save(language);
    }
    const intVal = Number.parseInt(args.value, 10);
    if (Number.isNaN(intVal)) return fail(`Value must be an integer, got '${args.value}'`);
    if (args.key === "max_per_day" && !(intVal >= 1 && intVal <= 20)) {
      return fail("max_per_day must be between 1 and 20");
    }
    if (args.key === "min_gap_minutes" && !(intVal >= 0 && intVal <= 1440)) {
      return fail("min_gap_minutes must be between 0 and 1440");
    }
    if (args.key === "nudge_every" && !(intVal >= 0 && intVal <= 1000)) {
      return fail("nudge_every must be between 0 and 1000");
    }
    return save(String(intVal));
  },
});

export const getSettings = defineOperation({
  name: "get_settings",
  title: "Get Settings",
  description:
    "The user's coaching settings as they are now: the daily limit and the gap between " +
    "lessons, how often a lesson is cued (nudge_every, 0 = off) and per what (nudge_scope), " +
    "the lesson format and language, the dashboard's theme and home, the name used when " +
    "sharing. update_settings changes one.",
  input: z.object({}),
  output: settingsOutput,
  annotations: READ_ONLY,
  run() {
    try {
      return ok({ ...db.withConnection((conn) => db.getSettings(conn)) });
    } catch (err) {
      return fail(`get_settings failed: ${err instanceof Error ? err.message : err}`, err);
    }
  },
});
