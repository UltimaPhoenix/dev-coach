// Zod models for lessons, knowledge, settings, and profile.
// Keys stay snake_case to keep DB rows and MCP JSON byte-identical with the Python implementation.
import { z } from "zod";

// ── Domain enums ─────────────────────────────────────────────────────────────

export const LevelSchema = z.enum(["junior", "mid", "senior"]);
export type Level = z.infer<typeof LevelSchema>;

export const RepositoryPlatformSchema = z.enum(["github", "gitlab", "bitbucket", "local"]);
export type RepositoryPlatform = z.infer<typeof RepositoryPlatformSchema>;

// know = already knew it (confidence +1) · understood = new and now clear (no change) ·
// dont_know = couldn't follow this session (no change; the lesson becomes a course seed).
export const FeedbackSchema = z.enum(["know", "understood", "dont_know"]);
export type Feedback = z.infer<typeof FeedbackSchema>;

/** Confidence accepted from tool inputs: clamped range 0-10. */
export const confidenceInputSchema = z.number().int().min(0).max(10);

// ── Timestamp helpers (parity with Lesson.parse_and_normalize_timestamp) ─────

/** Format a Date as `YYYY-MM-DDTHH:MM:SSZ` in UTC (no fractional seconds), matching Python strftime. */
export function formatIsoZ(dt: Date): string {
  return dt.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Parse an ISO 8601 string/Date to a Date. Naive (timezone-less) input is treated as UTC,
 *  matching Python's `datetime.fromisoformat(...).replace(tzinfo=UTC)`. */
export function parseToUtc(value: string | Date): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError("Invalid Date");
    return value;
  }
  let s = value.trim();
  const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(s);
  if (!hasTz) {
    s = s.includes("T") || s.includes(" ") ? `${s.replace(" ", "T")}Z` : `${s}T00:00:00Z`;
  }
  const dt = new Date(s);
  if (Number.isNaN(dt.getTime())) {
    throw new TypeError(`Cannot parse timestamp ${JSON.stringify(value)} — expected ISO 8601`);
  }
  return dt;
}

/** Normalize any ISO 8601 string/Date → UTC, clamp to now, return `YYYY-MM-DDTHH:MM:SSZ`. */
export function normalizeTimestamp(value: string | Date): string {
  let dt = parseToUtc(value);
  const now = new Date();
  if (dt.getTime() > now.getTime()) dt = now;
  return formatIsoZ(dt);
}

const timestampSchema = z.union([z.string(), z.date()]).transform((v, ctx) => {
  try {
    return normalizeTimestamp(v);
  } catch (e) {
    ctx.addIssue({ code: "custom", message: (e as Error).message });
    return z.NEVER;
  }
});

/** Optional string field that coerces `undefined` → `null`, so JSON output mirrors Python `None`. */
const nullableStr = z
  .string()
  .nullish()
  .transform((v) => v ?? null);

// ── Models ───────────────────────────────────────────────────────────────────

export const LessonSchema = z.object({
  id: z.string(),
  timestamp: timestampSchema,
  topic_id: z.string(),
  categories: z.array(z.string()),
  title: z.string(),
  level: LevelSchema,
  summary: z.string(),
  body: nullableStr,
  task_context: nullableStr,
  project: nullableStr,
  repository: nullableStr,
  branch: nullableStr,
  commit_hash: nullableStr,
  folder: nullableStr,
  repository_platform: RepositoryPlatformSchema.nullish().transform((v) => v ?? null),
  starred: z.boolean().default(false),
  feedback: FeedbackSchema.nullish().transform((v) => v ?? null),
  // Shared lessons: imported from another devcoach. Stored like our own, but the flag keeps
  // them out of the rate limit / min-gap, and shared_by names the sender (null = anonymous).
  imported: z.boolean().default(false),
  shared_by: nullableStr,
});
export type Lesson = z.infer<typeof LessonSchema>;

export const KnowledgeEntrySchema = z.object({
  topic: z.string(),
  confidence: z.number().int(),
});
export type KnowledgeEntry = z.infer<typeof KnowledgeEntrySchema>;

export const KnowledgeGroupSchema = z.object({
  name: z.string(),
  topics: z.array(z.string()),
});
export type KnowledgeGroup = z.infer<typeof KnowledgeGroupSchema>;

export const ProfileSchema = z.object({
  knowledge: z.array(KnowledgeEntrySchema),
  groups: z.array(KnowledgeGroupSchema),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const UiThemeSchema = z.enum(["system", "dark", "light"]);
export type UiTheme = z.infer<typeof UiThemeSchema>;

// Where the dashboard's `/` lands: `auto` = the lessons list once at least one lesson exists,
// the knowledge map before that (a fresh install has nothing to list).
export const UiHomeSchema = z.enum(["auto", "lessons", "knowledge"]);
export type UiHome = z.infer<typeof UiHomeSchema>;

export const NudgeScopeSchema = z.enum(["session", "global"]);
export type NudgeScope = z.infer<typeof NudgeScopeSchema>;

// What lesson cues do while a course is in progress: keep coming, or wait until it is over.
export const NudgeInCourseSchema = z.enum(["continue", "pause"]);
export type NudgeInCourse = z.infer<typeof NudgeInCourseSchema>;

// How the lesson card is written in the chat. The names are the files of the skill's
// `formats/` directory. `quote-color` and `boxed` are written exactly as `quote`: what differs
// is how devcoach paints them where it can draw (Claude Code with the plugin).
export const LESSON_FORMATS = ["quote-color", "boxed", "quote", "bands"] as const;
export const LessonFormatSchema = z.enum(LESSON_FORMATS);
export type LessonFormat = z.infer<typeof LessonFormatSchema>;
export const DEFAULT_LESSON_FORMAT: LessonFormat = "quote-color";

/** A stored value read back: anything that is not a known format is the default. */
export function parseLessonFormat(raw: unknown): LessonFormat {
  const parsed = LessonFormatSchema.safeParse(raw);
  return parsed.success ? parsed.data : DEFAULT_LESSON_FORMAT;
}

/** The format file that holds the writing instructions: the painted formats are a quote. */
export function writtenAs(format: LessonFormat): "quote" | "bands" {
  return format === "bands" ? "bands" : "quote";
}

// The `language` setting, the one language of lessons and courses: `auto` (nothing is forced, the
// agent chooses) or a BCP 47 language tag, stored in canonical form (`it`, `en`, `pt-BR`). A human
// language: never the programming language of a lesson's code.
export const AUTO_LANGUAGE = "auto";

/** A language lessons and courses are written in: its canonical tag and its English name. */
export interface Language {
  tag: string;
  name: string;
}

let languageNames: Intl.DisplayNames | undefined; // built on first use: the hooks never need it

/**
 * The one check of a language tag. A tag the runtime can name comes back canonical with its
 * English name (`IT` → it, Italian; `pt_br` → pt-BR, Brazilian Portuguese); anything else is
 * null — `auto` included. Node built-ins only: `Intl.getCanonicalLocales` throws on a malformed
 * tag (`auto` is one, so it never collides with a language), and `Intl.DisplayNames` without a
 * fallback names no language it does not know (`xx`, `italiano`).
 */
export function languageOf(value: string): Language | null {
  try {
    const tag = Intl.getCanonicalLocales(value.trim().replaceAll("_", "-"))[0];
    languageNames ??= new Intl.DisplayNames(["en"], { type: "language", fallback: "none" });
    const name = tag ? languageNames.of(tag) : undefined;
    return tag && name ? { tag, name } : null;
  } catch {
    return null;
  }
}

/**
 * A `language` someone typed, as it is stored: empty or `auto` (any case) → `auto`, a
 * language → its canonical tag, anything else → null — an error for whoever typed it, never a
 * silent fallback.
 */
export function normalizeLanguage(raw: string): string | null {
  const value = raw.trim();
  if (value === "" || value.toLowerCase() === AUTO_LANGUAGE) return AUTO_LANGUAGE;
  return languageOf(value)?.tag ?? null;
}

/** A stored value read back (a hand-edited database, a restored backup): invalid is `auto`. */
export function parseLanguage(raw: unknown): string {
  return (typeof raw === "string" && normalizeLanguage(raw)) || AUTO_LANGUAGE;
}

// The settings that are a whole number: the range the CLI, the MCP tool and the dashboard accept,
// and the default.
export const NUMBER_SETTINGS = {
  max_per_day: { min: 1, max: 20, default: 2 },
  min_gap_minutes: { min: 0, max: 1440, default: 240 },
  nudge_every: { min: 0, max: 1000, default: 10 },
} as const;
export type NumberSetting = keyof typeof NUMBER_SETTINGS;

export function isNumberSetting(key: string): key is NumberSetting {
  return Object.hasOwn(NUMBER_SETTINGS, key);
}

/** The whole number a text is, or NaN. `parseInt` alone finds a 2 in "2.5" and a 12 in "12abc". */
export function wholeNumber(raw: string): number {
  return /^-?\d+$/.test(raw.trim()) ? Number.parseInt(raw, 10) : Number.NaN;
}

/** A number setting someone typed: the number, or null — an error for whoever typed it. */
export function parseNumberSetting(key: NumberSetting, raw: string): number | null {
  const { min, max } = NUMBER_SETTINGS[key];
  const value = wholeNumber(raw);
  return value >= min && value <= max ? value : null;
}

/**
 * A stored number read back (a hand-edited database, a restored backup): the fallback when it is
 * not a whole number, or is negative. One that is only out of its range is kept: it may be there
 * on purpose, from before the range was checked.
 */
export function storedNumber(raw: string | undefined, fallback: number): number {
  const value = wholeNumber(raw ?? "");
  return Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

export const SettingsSchema = z.object({
  max_per_day: z.number().int().default(NUMBER_SETTINGS.max_per_day.default),
  min_gap_minutes: z.number().int().default(NUMBER_SETTINGS.min_gap_minutes.default),
  ui_theme: UiThemeSchema.default("system"),
  ui_home: UiHomeSchema.default("auto"),
  // How many eligible interactions between lesson cues: 1 = every turn; 0 = off — no hook ever
  // asks for a lesson and the briefing tells the agent not to volunteer one, so lessons come only
  // when the user asks ("teach me something").
  nudge_every: z.number().int().min(0).default(NUMBER_SETTINGS.nudge_every.default),
  // Count interactions per chat session, or globally across sessions.
  nudge_scope: NudgeScopeSchema.default("session"),
  // Lesson cues while a course is active: `continue` (a course can last weeks — it must not
  // silence the coach), or `pause` until the course is completed or abandoned.
  nudge_in_course: NudgeInCourseSchema.default("continue"),
  // The lesson card's format in the chat (see LESSON_FORMATS).
  lesson_format: LessonFormatSchema.default(DEFAULT_LESSON_FORMAT),
  // The language lessons and courses are written in: `auto` or a canonical BCP 47 tag (see Language).
  language: z.string().default(AUTO_LANGUAGE),
  // Sender name proposed when sharing a lesson (null = not set → git user.name, then anonymous).
  share_name: z.string().nullable().default(null),
});
export type Settings = z.infer<typeof SettingsSchema>;

export interface RateLimitResult {
  allowed: boolean;
  reason?: string | null;
}

/** Validate/normalize a raw object into a Lesson (applies timestamp normalization + null coercion). */
// ── Courses ──────────────────────────────────────────────────────────────────
// A course grows from a lesson (usually one the user couldn't follow) or a free concept: the AI
// walks the prerequisite chain, then writes ONE self-contained HTML document with one section per
// step and teaches it step by step. The DB keeps the link and the progress; the document lives at
// ~/.devcoach/courses/<id>/index.html.
export const CourseStatusSchema = z.enum(["active", "completed", "abandoned"]);
export type CourseStatus = z.infer<typeof CourseStatusSchema>;
export const CourseStepKindSchema = z.enum(["concept", "example", "practice", "check"]);
export type CourseStepKind = z.infer<typeof CourseStepKindSchema>;
export const CourseStepStatusSchema = z.enum(["todo", "done", "skipped"]);
export type CourseStepStatus = z.infer<typeof CourseStepStatusSchema>;
export const PrerequisiteSchema = z.object({ concept: z.string().min(1), known: z.boolean() });
export type Prerequisite = z.infer<typeof PrerequisiteSchema>;

export const CourseStepSchema = z.object({
  course_id: z.string(),
  position: z.number().int().min(1),
  title: z.string().min(1),
  kind: CourseStepKindSchema,
  /** The `id` of the step's `<section>` inside the course document, e.g. `step-3`. */
  anchor: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  status: CourseStepStatusSchema.default("todo"),
  done_at: nullableStr,
});
export type CourseStep = z.infer<typeof CourseStepSchema>;

export const CourseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  lesson_id: nullableStr,
  topic_id: z.string().min(1),
  title: z.string().min(1),
  goal: nullableStr,
  prerequisites: z.array(PrerequisiteSchema).default([]),
  status: CourseStatusSchema.default("active"),
  created_at: z.string(),
  updated_at: z.string(),
  completed_at: nullableStr,
});
export type Course = z.infer<typeof CourseSchema>;
export type CourseWithSteps = Course & { steps: CourseStep[] };

export function parseLesson(input: unknown): Lesson {
  return LessonSchema.parse(input);
}
