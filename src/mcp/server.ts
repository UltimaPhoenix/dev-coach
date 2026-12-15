// MCP server on the official MCP TypeScript SDK v2 (@modelcontextprotocol/server).
// 29 tools, 11 resources, and the devcoach_instructions prompt. Tools follow the build-mcp-server
// review: title + hint annotations, tight Zod schemas with .describe(), outputSchema/structuredContent
// for model returns, isError on failure. log_lesson is a pure save (never elicits);
// feedback arrives next turn via submit_feedback.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { scanClaudeHistory, scanRecentProjectWindow } from "../core/claude-history";
import * as coach from "../core/coach";
import * as courses from "../core/courses";
import * as db from "../core/db";
import { detectStack, mergeStacks } from "../core/detect";
import { detectGitContext, detectGitUserName } from "../core/git";
import {
  CourseStatusSchema,
  CourseStepKindSchema,
  CourseStepStatusSchema,
  type CourseWithSteps,
  confidenceInputSchema,
  FeedbackSchema,
  type Language,
  LESSON_FORMATS,
  type Lesson,
  type LessonFormat,
  LessonFormatSchema,
  LevelSchema,
  languageOf,
  NudgeInCourseSchema,
  NudgeScopeSchema,
  normalizeLanguage,
  parseLesson,
  RepositoryPlatformSchema,
  UiHomeSchema,
  UiThemeSchema,
  writtenAs,
} from "../core/models";
import { stripCardChrome } from "../core/prompts";
import {
  type Channel,
  dashboardCommand,
  describeRuntime,
  displayPath,
  runtimeLine,
} from "../core/runtime";
import {
  buildSharePayload,
  encodeShareCode,
  renderShareLink,
  renderShareMarkdownFile,
  renderShareText,
  resolveSharedBy,
  ShareInputError,
  sharedLessonFilename,
} from "../core/share";
import { fetchSharedInput, isHttpUrl } from "../core/share-fetch";
import { isDateBound, localClock, localIso } from "../core/time";
import {
  readLessonFormat,
  readSkill,
  readSkillFiles,
  readSkillReferences,
  skillFilePath,
} from "../skill";
import { VERSION } from "../version";

// ── Result helpers ───────────────────────────────────────────────────────────

const txt = (s: string) => ({ type: "text" as const, text: s });
const jsonText = (v: unknown) => ({ content: [txt(JSON.stringify(v))] });
const errResult = (msg: string) => ({ isError: true, content: [txt(msg)] });
const structured = (v: Record<string, unknown>) => ({
  content: [txt(JSON.stringify(v))],
  structuredContent: v,
});

/** A course by id, or null: an unknown id, an id that is not one, a database that cannot be read. */
function readCourse(id: string): ReturnType<typeof courses.getCourse> {
  try {
    return db.withConnection((c) => courses.getCourse(c, id));
  } catch {
    return null;
  }
}

/** The port `devcoach ui` listens on when none is given. */
const DEFAULT_UI_PORT = 7860;

/**
 * The ways back into a course, for the hand-over: what to say, what to type, what to click.
 * Data and not prose, because none of it can be guessed: the terminal command depends on how
 * this devcoach was installed, the slash command exists only in the Claude Code plugin, and a
 * path becomes a link only as a real file URL.
 */
export function courseHowToOpen(courseId: string, channel: Channel) {
  return {
    prompt: "open my course",
    slash_command: channel === "claude-plugin" ? "/devcoach:course continue" : null,
    terminal: dashboardCommand(channel),
    page: `http://localhost:${DEFAULT_UI_PORT}/courses/${encodeURIComponent(courseId)}`,
    file: pathToFileURL(courses.documentPath(courseId)).href,
  };
}

const DASHBOARD_START_MS = 5000;
const DASHBOARD_POLL_MS = 150;

/** Whether the dashboard just started on `port` answers before the wait runs out. */
export async function dashboardAnswers(
  port: number,
  ping: (port: number) => Promise<unknown>,
  waitMs = DASHBOARD_START_MS,
): Promise<boolean> {
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    if (await ping(port)) return true;
    await new Promise((resolve) => setTimeout(resolve, DASHBOARD_POLL_MS));
  }
  return false;
}

/**
 * What open_ui answers: a sentence for the clients that read text, fields for those that read
 * data. Asked to open and not opened means no devcoach dashboard answered on the port — it is
 * another program's, or the start failed — and the answer says so in both forms.
 */
export function openUiAnswer(o: {
  port: number;
  page: string;
  running: boolean;
  openAsked: boolean;
  opened: boolean;
}) {
  const home = `http://localhost:${o.port}`;
  const silent = o.openAsked && !o.opened;
  const note = silent
    ? `No devcoach dashboard answered on port ${o.port}, so nothing was opened: the port may ` +
      "belong to another program. Try another port."
    : null;
  const said = [
    o.running ? `devcoach UI is already running at ${home}` : `devcoach UI starting at ${home}`,
    ...(o.page === home ? [] : [`Course page: ${o.page}`]),
    ...(o.opened ? ["Opened in the browser."] : []),
    ...(note ? [note] : []),
  ].join("\n");
  return {
    content: [txt(said)],
    structuredContent: {
      url: o.page,
      dashboard: o.running ? "running" : silent ? "not answering" : "started",
      opened: o.opened,
      ...(note ? { note } : {}),
    },
  };
}

// ── Output schemas (z.object, no transforms — they describe the JSON Claude sees) ─

const lessonOutput = z.object({
  id: z.string(),
  timestamp: z.string(),
  topic_id: z.string(),
  categories: z.array(z.string()),
  title: z.string(),
  level: LevelSchema,
  summary: z.string(),
  body: z.string().nullable(),
  task_context: z.string().nullable(),
  project: z.string().nullable(),
  repository: z.string().nullable(),
  branch: z.string().nullable(),
  commit_hash: z.string().nullable(),
  folder: z.string().nullable(),
  repository_platform: RepositoryPlatformSchema.nullable(),
  starred: z.boolean(),
  feedback: FeedbackSchema.nullable(),
  imported: z.boolean(),
  shared_by: z.string().nullable(),
});

// log_lesson's output adds a model-facing self-check. It must live in
// structuredContent: when a tool returns structured output, Claude Code surfaces
// THAT to the model and drops the plain-text content blocks — an instruction
// placed there is never seen (verified via session transcripts).
const logLessonOutput = lessonOutput.extend({
  reply_check: z.string(),
  // The format the card is written in: what the client's painter draws it as.
  lesson_format: LessonFormatSchema,
});

/**
 * The self-check log_lesson answers with. The card must show the lesson that was saved: a model
 * writes the lesson twice (the tool's arguments, then the reply) and nothing else ties the two —
 * a real session saved three English paragraphs and showed an Italian card with a tip.
 */
function cardReplyCheck(language: Language | null): string {
  const inLanguage = language ? `, ${language.name} (${language.tag})` : "";
  return (
    "Saved — but saving does NOT display anything. The user sees ONLY plain text you " +
    "write in your reply; the title/body inside this tool call's ARGUMENTS are invisible " +
    "to them, and having composed them does not count as having shown the card. Did you " +
    "already write the full card (in the lesson format the briefing gave you: its header, the " +
    "title, then the body you saved) as plain reply text, outside any tool call? If yes: output " +
    "nothing. If no: write the card now, as the final text of your reply. The card shows the " +
    `saved body word for word, in the same language${inLanguage}: a tip appears in the card ` +
    "only if it is in the saved body, and nothing that was not saved goes in the card. " +
    "Never write it twice."
  );
}

/** The active lesson format and the text of its file: what a model follows to write the card. */
function lessonFormatPayload(name: LessonFormat): { name: string; instructions: string } {
  return { name, instructions: readLessonFormat(writtenAs(name)) };
}

/** `language` as the model gets it: null when `auto`, else the language and its rule. */
const languageOutput = z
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

/** Present when this devcoach is older than the database it opened (read-only, see core/db). */
const compatOutput = z
  .object({
    readOnly: z.literal(true),
    dbSchema: z.number().int(),
    appSchema: z.number().int(),
    upgradedBy: z.string().nullable(),
    minApp: z.string().nullable(),
  })
  .nullable()
  .optional();

const profileOutput = z.object({
  knowledge: z.array(z.object({ topic: z.string(), confidence: z.number().int() })),
  groups: z.array(z.object({ name: z.string(), topics: z.array(z.string()) })),
  compat: compatOutput,
});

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

const topicConfidenceOutput = z.object({ topic: z.string(), confidence: z.number().int() });

const statsOutput = z.object({
  total_lessons: z.number().int(),
  lessons_today: z.number().int(),
  lessons_this_week: z.number().int(),
  lessons_last_24h: z.number().int(),
  imported_lessons: z.number().int(),
  weakest_topics: z.array(topicConfidenceOutput),
  strongest_topics: z.array(topicConfidenceOutput),
});

/** The skill's files a caller may ask for by path: markdown, and the app template. */
const SKILL_FILE_RE = /^(references|formats)\/[a-z-]+\.md$|^app\/[a-z-]+\.html$/;

const skillOutput = z.object({
  file: z.string(),
  content: z.string(),
  // Where the file is on this machine: a caller with file tools copies it instead of retyping.
  path: z.string().nullable(),
  files: z.array(z.string()),
  how_to_read: z.string(),
});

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

/** A `get_lessons` date bound: a local date or an ISO 8601 date-time, as core/time reads them. */
const dateBound = z
  .string()
  .refine(isDateBound, "Use YYYY-MM-DD or an ISO 8601 date-time such as 2026-12-06T14:30")
  .nullish();

const deepScanOutput = z.object({
  window_months: z.number().int(),
  cutoff: z.string(),
  candidate_count: z.number().int(),
  over_soft_limit: z.boolean(),
  candidates: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      last_activity: z.string().nullable(),
      prompt_count: z.number().int(),
    }),
  ),
});

// ── Times the model reads ────────────────────────────────────────────────────
// Stored times are UTC instants. The model gets them on the user's clock, as the same instant with
// its offset (`2026-12-05T23:30:00Z` → `2026-12-06T00:30:00+01:00`): the date it repeats, compares
// with `time.now` or turns into a `date_from` is then the user's, with no conversion to get wrong.

const localOrNull = (instant: string | null): string | null =>
  instant == null ? null : localIso(instant);

function lessonForModel<T extends { timestamp: string }>(lesson: T): T {
  return { ...lesson, timestamp: localIso(lesson.timestamp) };
}

function stepForModel<T extends { done_at: string | null }>(step: T): T {
  return { ...step, done_at: localOrNull(step.done_at) };
}

function courseForModel<T extends CourseWithSteps>(course: T): T {
  return {
    ...course,
    created_at: localIso(course.created_at),
    updated_at: localIso(course.updated_at),
    completed_at: localOrNull(course.completed_at),
    steps: course.steps.map(stepForModel),
  };
}

function projectsForModel<T extends { last_activity: string | null }>(projects: T[]): T[] {
  return projects.map((p) => ({ ...p, last_activity: localOrNull(p.last_activity) }));
}

// ── JSON resource helper ─────────────────────────────────────────────────────

function jsonResource(uri: URL, payload: unknown) {
  return {
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(payload) }],
  };
}

// ── State payloads (shared by the get_* tools and the devcoach:// resources) ──
// The skill reads state through the tools: every client resolves tool names on its own,
// while a resource read needs the client-specific server name (plugin:devcoach:devcoach
// under the Claude Code plugin, devcoach as a plain MCP entry) — a model guessing it
// wrong fails the read. Builders never throw; failures come back as { error }.

type Payload = Record<string, unknown>;

function profilePayload(): Payload {
  try {
    return db.withConnection((c) => ({ ...coach.getProfile(c), compat: db.compatOf(c) }));
  } catch (err) {
    return { error: String(err) };
  }
}

function briefingPayload(): Payload {
  try {
    let notebook = "";
    try {
      if (existsSync(db.LEARNING_STATE_PATH))
        notebook = readFileSync(db.LEARNING_STATE_PATH, "utf8");
    } catch {
      // notebook unreadable — deliver the rest of the briefing without it
    }
    const data = db.withConnection((c) => {
      const knowledgeReady = db.isOnboardingComplete(c).knowledge_ready;
      const notebookReady = notebook.length > 0;
      const rate = coach.checkRateLimit(c);
      const rateLimit: Record<string, unknown> = {
        allowed: rate.allowed,
        total_lessons: db.countFilteredLessons(c),
      };
      if (rate.reason != null) rateLimit.reason = rate.reason;
      const settings = db.getSettings(c);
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
        lesson_format: lessonFormatPayload(settings.lesson_format),
        // The language of lessons and courses: null = the user's language (`auto`).
        language: languagePayload(settings.language),
        taught_topics: coach.listTaughtTopics(c),
        profile: coach.getProfile(c),
        // Non-null when this devcoach is older than the file: reads work, writes will fail.
        compat: db.compatOf(c),
      };
    });
    // The model has no clock: `time` is what it dates the notebook with and calls "today".
    return { ...data, notebook, notebook_path: db.LEARNING_STATE_PATH, time: localClock() };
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

function onboardingPayload(): Payload {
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

/** Tool result for a state payload: { error } becomes an isError result, anything else is structured. */
const stateResult = (tool: string, payload: Payload) =>
  typeof payload.error === "string"
    ? errResult(`${tool} failed: ${payload.error}`)
    : structured(payload);

// ── Server ───────────────────────────────────────────────────────────────────

export function createServer(): McpServer {
  const server = new McpServer(
    { name: "devcoach", version: VERSION },
    {
      instructions:
        "Progressive technical coaching server. " +
        "Use the devcoach_instructions prompt for full coaching behaviour guidelines. " +
        "Read coaching state with the get_briefing / get_onboarding / get_profile tools; the " +
        "devcoach:// resources expose the same data for clients that browse resources. " +
        "share_lesson hands a lesson to another person (text, link or file); import_lesson stores " +
        "one they were given.",
    },
  );

  // ── Tools ──────────────────────────────────────────────────────────────────

  server.registerTool(
    "log_lesson",
    {
      title: "Log Lesson",
      description:
        "Save a delivered lesson to the coaching log. Git metadata (project, repository, branch, " +
        "commit_hash, folder, repository_platform) is auto-detected from the workspace when omitted. " +
        "timestamp is always stamped server-side with the current time — there is no argument for it. " +
        "Returns the saved Lesson with all resolved fields.",
      inputSchema: z.object({
        id: z.string().describe("Unique lesson id (uuid or random string)"),
        topic_id: z.string().describe("Primary topic id, e.g. 'python'"),
        categories: z.array(z.string()).describe("Category tags, e.g. ['python','performance']"),
        title: z.string().describe("Short lesson title"),
        level: LevelSchema.describe("Difficulty level: junior | mid | senior"),
        summary: z.string().describe("1-3 sentence summary shown in the lesson card"),
        body: z
          .string()
          .min(1)
          .describe(
            "The lesson exactly as the card will show it under the title, as clean markdown: " +
              "the prose and, when the lesson has one, its `💡 **Senior tip:**` as the last " +
              "line. The card then shows this text word for word, in the same language. NOT the " +
              "card's chrome: no '>' quote markers, no `🎓 devcoach` header, no title/topic/level " +
              "line (those are their own fields), no feedback line. Required, non-empty.",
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
      outputSchema: logLessonOutput,
      annotations: {
        title: "Log Lesson",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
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
            args.repository_platform ??
            git.repository_platform ??
            usage.repository_platform ??
            null,
        });
        const settings = db.withConnection((c) => {
          db.insertLesson(c, lesson);
          // A lesson was delivered → the cue is answered: the asked counters restart.
          const current = db.getSettings(c);
          db.resetNudge(c, current.nudge_scope);
          return current;
        });
        const replyCheck = cardReplyCheck(languageOf(settings.language));

        // Deliberately NO elicitation here: the card-last flow means log_lesson runs
        // BEFORE the card is visible, so an inline "Did that land?" dialog asked about
        // a lesson the user had not seen yet (observed live in Claude Code) — and the
        // null fallback then printed the text prompt too, asking twice. Feedback is
        // collected under the card as a text line and recorded next turn via
        // submit_feedback.
        // The card is chat output the server cannot verify, so the result carries a
        // conditional self-check instead of hook machinery: a model that skipped the
        // card prints it now; one that printed it stops. Never echo the rendered card
        // here — after the tool-approval pause the model re-printed the echo,
        // doubling the card.
        return {
          content: [
            txt(`Lesson saved. ${replyCheck}`),
            txt(JSON.stringify(lessonForModel(lesson))),
          ],
          structuredContent: {
            ...lessonForModel(lesson),
            reply_check: replyCheck,
            lesson_format: settings.lesson_format,
          },
        };
      } catch (err) {
        return errResult(`log_lesson failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "update_knowledge",
    {
      title: "Update Knowledge",
      description:
        "Adjust the confidence score for a topic by delta (e.g. +1 or -1). Returns the new " +
        "confidence (0-10). Creates the topic at confidence 5 if it does not exist.",
      inputSchema: z.object({
        topic: z.string().describe("Topic id, e.g. 'python'"),
        delta: z.number().int().describe("Signed change to apply, e.g. +1 or -1"),
      }),
      annotations: {
        title: "Update Knowledge",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const v = db.withConnection((c) => coach.applyKnowledgeDelta(c, args.topic, args.delta));
        return { content: [txt(String(v))] };
      } catch (err) {
        return errResult(`update_knowledge failed for '${args.topic}': ${err}`);
      }
    },
  );

  server.registerTool(
    "get_lessons",
    {
      title: "Get Lessons",
      description:
        "Query the coaching lesson history. All filters combine. period defaults to all; " +
        "date_from/date_to override period; limit caps results newest-first (0 = all). Each " +
        "timestamp is on the user's clock, with its UTC offset: its date is the user's date.",
      inputSchema: z.object({
        period: z
          .enum(["today", "week", "month", "year", "all"])
          .nullish()
          .describe(
            "Whole local calendar days, today included: today, or the last 7 / 30 / 365 days",
          ),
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
        date_to: dateBound.describe(
          "Upper bound, same forms (a date includes its whole local day)",
        ),
        limit: z.number().int().default(10).describe("Max lessons, newest first. Pass 0 for all."),
      }),
      annotations: {
        title: "Get Lessons",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => {
      try {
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
        return jsonText(lessons.map(lessonForModel));
      } catch {
        return jsonText([]);
      }
    },
  );

  server.registerTool(
    "star_lesson",
    {
      title: "Star Lesson",
      description:
        "Set the starred (favourite) flag on a lesson. Returns true if found and updated. Idempotent.",
      inputSchema: z.object({
        lesson_id: z.string().describe("Lesson id"),
        starred: z.boolean().describe("true to favourite, false to unmark"),
      }),
      annotations: {
        title: "Star Lesson",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const found = db.withConnection((c) => db.setStar(c, args.lesson_id, args.starred));
        return { content: [txt(String(found))] };
      } catch (err) {
        return errResult(`star_lesson failed for '${args.lesson_id}': ${err}`);
      }
    },
  );

  server.registerTool(
    "delete_lesson",
    {
      title: "Delete Lesson",
      description: "Permanently delete a lesson by id. Returns true if found and deleted.",
      inputSchema: z.object({ lesson_id: z.string().describe("Lesson id to delete") }),
      annotations: {
        title: "Delete Lesson",
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const found = db.withConnection((c) => db.deleteLesson(c, args.lesson_id));
        return { content: [txt(String(found))] };
      } catch (err) {
        return errResult(`delete_lesson failed for '${args.lesson_id}': ${err}`);
      }
    },
  );

  server.registerTool(
    "submit_feedback",
    {
      title: "Submit Feedback",
      description:
        "Record the user's answer under a lesson card. know = already knew it (confidence +1); " +
        "understood = new and now clear (no confidence change); dont_know = couldn't follow this " +
        "session (no confidence change; the lesson becomes a course seed); clear = remove the " +
        "answer. Idempotent — repeating the stored answer changes nothing.",
      inputSchema: z.object({
        lesson_id: z.string().describe("Lesson id"),
        feedback: z
          .enum(["know", "understood", "dont_know", "clear"])
          .describe("know | understood | dont_know | clear"),
      }),
      annotations: {
        title: "Submit Feedback",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const feedbackValue = args.feedback === "clear" ? null : args.feedback;
        const result = db.withConnection((c) =>
          coach.recordFeedback(c, args.lesson_id, feedbackValue),
        );
        return { content: [txt(String(result !== null))] };
      } catch (err) {
        return errResult(`submit_feedback failed for '${args.lesson_id}': ${err}`);
      }
    },
  );

  server.registerTool(
    "skip_lesson",
    {
      title: "Skip Lesson",
      description:
        "Decline a lesson cue: call this when the coaching hook asked for a lesson but the " +
        "completed work does not warrant one (pure questions, chat, nothing technical). " +
        "Re-arms the pacing counter so the cue is not repeated immediately. " +
        "Never call it after delivering a lesson — log_lesson already resolves the cue.",
      inputSchema: z.object({
        reason: z
          .string()
          .min(1)
          .describe("One line: why no lesson was warranted (shown in `devcoach doctor`)"),
      }),
      annotations: {
        title: "Skip Lesson",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        db.withConnection((c) => db.clearCuePending(c, db.getSettings(c).nudge_scope, args.reason));
        return { content: [txt("Cue skipped — pacing re-armed. Output nothing to the user.")] };
      } catch (err) {
        return errResult(`skip_lesson failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "add_topic",
    {
      title: "Add Topic",
      description:
        "Add a topic to the knowledge map, or update its confidence if it exists. Optionally assign " +
        "to a group (auto-created). Prefer a single-word topic id. Idempotent.",
      inputSchema: z.object({
        topic: z.string().describe("Topic id — prefer a single word, max 3 words"),
        confidence: confidenceInputSchema
          .default(5)
          .describe("Initial confidence 0-10 (default 5)"),
        group: z.string().nullish().describe("Optional group name; 'Other' if omitted"),
      }),
      annotations: {
        title: "Add Topic",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        db.withConnection((c) => {
          db.upsertKnowledge(c, args.topic, args.confidence);
          if (args.group && args.group !== "Other")
            db.assignTopicToGroup(c, args.topic, args.group);
        });
        return { content: [txt("true")] };
      } catch (err) {
        return errResult(`add_topic failed for '${args.topic}': ${err}`);
      }
    },
  );

  server.registerTool(
    "remove_topic",
    {
      title: "Remove Topic",
      description: "Remove a topic from the knowledge map entirely. Returns true if it existed.",
      inputSchema: z.object({ topic: z.string().describe("Topic id to remove") }),
      annotations: {
        title: "Remove Topic",
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const found = db.withConnection((c) => db.deleteKnowledge(c, args.topic));
        return { content: [txt(String(found))] };
      } catch (err) {
        return errResult(`remove_topic failed for '${args.topic}': ${err}`);
      }
    },
  );

  server.registerTool(
    "add_group",
    {
      title: "Add Group",
      description:
        "Create a new (initially empty) knowledge group. Idempotent — returns true either way.",
      inputSchema: z.object({ name: z.string().describe("Group name, e.g. 'Machine Learning'") }),
      annotations: {
        title: "Add Group",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        db.withConnection((c) => db.addGroup(c, args.name.trim()));
        return { content: [txt("true")] };
      } catch (err) {
        return errResult(`add_group failed for '${args.name}': ${err}`);
      }
    },
  );

  server.registerTool(
    "remove_group",
    {
      title: "Remove Group",
      description:
        "Delete a knowledge group. Its topics move to Other. Returns true if it existed.",
      inputSchema: z.object({ name: z.string().describe("Group name to delete") }),
      annotations: {
        title: "Remove Group",
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const found = db.withConnection((c) => db.deleteGroup(c, args.name));
        return { content: [txt(String(found))] };
      } catch (err) {
        return errResult(`remove_group failed for '${args.name}': ${err}`);
      }
    },
  );

  server.registerTool(
    "update_settings",
    {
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
      inputSchema: z.object({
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
      outputSchema: settingsOutput,
      annotations: {
        title: "Update Settings",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => {
      const save = (v: string) =>
        structured(
          db.withConnection((c) => {
            db.setSetting(c, args.key, v);
            return db.getSettings(c);
          }),
        );
      if (args.key === "share_name") {
        if (args.value.trim().length > db.SHARE_NAME_MAX) {
          return errResult(`share_name must be at most ${db.SHARE_NAME_MAX} characters`);
        }
        return save(db.normalizeShareName(args.value));
      }
      if (args.key === "nudge_scope") {
        if (args.value !== "session" && args.value !== "global") {
          return errResult("nudge_scope must be 'session' or 'global'");
        }
        return save(args.value);
      }
      if (args.key === "nudge_in_course") {
        if (args.value !== "continue" && args.value !== "pause") {
          return errResult("nudge_in_course must be 'continue' or 'pause'");
        }
        return save(args.value);
      }
      if (args.key === "lesson_format") {
        if (!LessonFormatSchema.safeParse(args.value).success) {
          return errResult(`lesson_format must be one of: ${LESSON_FORMATS.join(", ")}`);
        }
        return save(args.value);
      }
      if (args.key === "language") {
        const language = normalizeLanguage(args.value);
        if (language === null) {
          return errResult(
            `'${args.value}' is not a language tag devcoach knows, so the language setting was not ` +
              "changed. Use a BCP 47 tag such as it, en, de or pt-BR, or auto to let lessons " +
              "and courses follow the user's language.",
          );
        }
        return save(language);
      }
      const intVal = Number.parseInt(args.value, 10);
      if (Number.isNaN(intVal)) return errResult(`Value must be an integer, got '${args.value}'`);
      if (args.key === "max_per_day" && !(intVal >= 1 && intVal <= 20)) {
        return errResult("max_per_day must be between 1 and 20");
      }
      if (args.key === "min_gap_minutes" && !(intVal >= 0 && intVal <= 1440)) {
        return errResult("min_gap_minutes must be between 0 and 1440");
      }
      if (args.key === "nudge_every" && !(intVal >= 0 && intVal <= 1000)) {
        return errResult("nudge_every must be between 0 and 1000");
      }
      return save(String(intVal));
    },
  );

  server.registerTool(
    "open_ui",
    {
      title: "Open UI",
      description:
        "Launch the devcoach web dashboard in the background. port must be 1024-65535. With " +
        "course_id the address is that course's page (it shows the first step still to do); " +
        "with open: true the page is also opened in the user's default browser — pass it only " +
        "when the user asked to see the page.",
      inputSchema: z.object({
        port: z.number().int().default(7860).describe("Port (default 7860)"),
        course_id: z
          .string()
          .nullish()
          .describe("A course id: answer with (and open) that course's page, not the home page"),
        open: z
          .boolean()
          .default(false)
          .describe("Also open the page in the user's default browser (default false)"),
      }),
      annotations: {
        title: "Open UI",
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args) => {
      const port = args.port;
      if (!(port >= 1024 && port <= 65535)) {
        return { content: [txt(`error: port ${port} is out of valid range (1024-65535)`)] };
      }
      const home = `http://localhost:${port}`;
      let page = home;
      if (args.course_id) {
        const course = readCourse(args.course_id);
        if (!course) {
          return errResult(`open_ui: course '${args.course_id}' not found — call get_courses`);
        }
        page = `${home}/courses/${encodeURIComponent(course.id)}`;
      }
      // A detached child on a busy port would just die unseen (stdio is ignored) — say so instead.
      const { pingUi } = await import("../web/app");
      const running = Boolean(await pingUi(port));
      if (!running) {
        const child = spawn(
          process.execPath,
          [process.argv[1] ?? "", "ui", "--port", String(port)],
          {
            detached: true,
            stdio: "ignore",
            windowsHide: true, // a detached child would open its own console window on Windows
          },
        );
        child.unref();
      }
      // A browser pointed at a port nothing answers on shows an error page, and one pointed at
      // another program's port shows that program: open only what a devcoach dashboard serves.
      let opened = false;
      if (args.open && (running || (await dashboardAnswers(port, pingUi)))) {
        const { openInBrowser } = await import("../cli/open");
        openInBrowser(page);
        opened = true;
      }
      return openUiAnswer({ port, page, running, openAsked: args.open, opened });
    },
  );

  server.registerTool(
    "stop_ui",
    {
      title: "Stop UI",
      description:
        "Stop the devcoach web dashboard listening on port (whoever started it — open_ui or a " +
        "terminal). Graceful: in-flight requests finish first. Reports stopped=false when nothing " +
        "is running there. port must be 1024-65535.",
      inputSchema: z.object({
        port: z.number().int().default(7860).describe("Port (default 7860)"),
      }),
      annotations: {
        title: "Stop UI",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      const port = args.port;
      if (!(port >= 1024 && port <= 65535)) {
        return { content: [txt(`error: port ${port} is out of valid range (1024-65535)`)] };
      }
      const { stopUi } = await import("../web/app");
      const stopped = await stopUi(port);
      return {
        content: [
          txt(
            stopped
              ? `devcoach UI on port ${port} stopped`
              : `No devcoach UI is running on port ${port}`,
          ),
        ],
        structuredContent: { stopped, port },
      };
    },
  );

  server.registerTool(
    "complete_onboarding",
    {
      title: "Complete Onboarding",
      description:
        "Save the user's initial knowledge profile and mark onboarding complete. Wipes any " +
        "default-seeded profile. topics: {topic_id: confidence_0_to_10}. groups: {group_name: [topic_id,...]} " +
        "(topics not in any group go to 'Other'). Ensures learning-state.md exists and is non-empty " +
        "(a placeholder if needed) — there is no notebook argument here. Write the real personalized " +
        "notebook yourself right after, directly to the path in devcoach://onboarding's notebook_path " +
        "field. Returns the updated Profile.",
      inputSchema: z.object({
        topics: z.record(z.string(), confidenceInputSchema).describe("{topic_id: confidence 0-10}"),
        groups: z
          .record(z.string(), z.array(z.string()))
          .optional()
          .describe("{group_name: [topic_id, ...]}"),
      }),
      outputSchema: profileOutput,
      annotations: {
        title: "Complete Onboarding",
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const profile = db.withConnection((c) => {
          c.exec(
            "DELETE FROM knowledge; DELETE FROM knowledge_groups; DELETE FROM knowledge_group_names;",
          );
          for (const [topic, confidence] of Object.entries(args.topics)) {
            db.upsertKnowledge(c, topic, Math.max(0, Math.min(10, confidence)));
          }
          if (args.groups) {
            for (const [groupName, topics] of Object.entries(args.groups)) {
              for (const t of topics) {
                if (t in args.topics) db.assignTopicToGroup(c, t, groupName);
              }
            }
          }
          return coach.getProfile(c);
        });
        // Ensure the notebook file exists and is non-empty the INSTANT the profile is
        // saved — same call, same guarantee as before (never a window where
        // knowledge_ready is true but no notebook file exists at all). The skill
        // overwrites this placeholder with the real personalized notebook right after,
        // writing directly to LEARNING_STATE_PATH with its own file tools.
        mkdirSync(dirname(db.LEARNING_STATE_PATH), { recursive: true });
        if (!existsSync(db.LEARNING_STATE_PATH) || statSync(db.LEARNING_STATE_PATH).size === 0) {
          writeFileSync(db.LEARNING_STATE_PATH, "# devcoach — Coaching Notebook\n");
        }
        return structured(profile);
      } catch (err) {
        return errResult(`complete_onboarding failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "preview_deep_scan",
    {
      title: "Preview Deep Scan",
      description:
        "Cheap, metadata-only pre-check for 'Automatic (Deep)' onboarding. Counts and lists Claude " +
        "Code projects whose last recorded activity falls within a rolling window (months back from " +
        "now) — a real date window, not a fixed top-N. Reads no prompt/conversation text, only " +
        "project paths and activity timestamps. Call this BEFORE spawning the deep-read subagent: " +
        "over_soft_limit true means there are enough candidates that the user should be asked " +
        "whether to narrow the window, proceed anyway, or pick specific projects.",
      inputSchema: z.object({
        months: z
          .number()
          .int()
          .min(1)
          .max(24)
          .default(3)
          .describe("Rolling window size in months, counting back from now"),
      }),
      outputSchema: deepScanOutput,
      annotations: {
        title: "Preview Deep Scan",
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => {
      try {
        const scan = scanRecentProjectWindow(args.months);
        return structured({
          ...scan,
          cutoff: localIso(scan.cutoff),
          candidates: projectsForModel(scan.candidates),
        });
      } catch (err) {
        return errResult(`preview_deep_scan failed: ${err}`);
      }
    },
  );

  // ── State reads — tools, not resources (tool names resolve in every client) ──

  const readOnly = (title: string) => ({
    title,
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  });

  server.registerTool(
    "get_briefing",
    {
      title: "Lesson Briefing",
      description:
        "Everything needed before delivering a lesson, in ONE call: onboarding status, rate limit, " +
        "taught topics, knowledge profile, the coaching notebook text and its notebook_path, and " +
        "the user's local time. Same data as the devcoach://briefing resource — call the tool, it " +
        "needs no server name.",
      inputSchema: z.object({}),
      annotations: readOnly("Lesson Briefing"),
    },
    () => stateResult("get_briefing", briefingPayload()),
  );

  server.registerTool(
    "get_onboarding",
    {
      title: "Onboarding Status & Detected Stack",
      description:
        "Onboarding status (knowledge_ready, notebook_ready, needs_onboarding), the stack detected " +
        "across the full Claude Code history with per-project provenance, the default topics, " +
        "the notebook_path and the user's local time. Same data as the devcoach://onboarding " +
        "resource.",
      inputSchema: z.object({}),
      annotations: readOnly("Onboarding Status & Detected Stack"),
    },
    () => stateResult("get_onboarding", onboardingPayload()),
  );

  server.registerTool(
    "get_profile",
    {
      title: "Knowledge Profile",
      description:
        "Current knowledge map: topics with confidence 0–10 and their groups. Same data as the " +
        "devcoach://profile resource.",
      inputSchema: z.object({}),
      outputSchema: profileOutput,
      annotations: readOnly("Knowledge Profile"),
    },
    () => stateResult("get_profile", profilePayload()),
  );

  // ── For clients ──────────────────────────────────────────────────────────
  // An app a user builds on devcoach (references/app.md) reaches the server the way a page
  // does: tools only. It reads no resource, has no skill folder and writes no file. These are
  // the reads the resources had and the tools did not, and the skill's own files on request.

  server.registerTool(
    "get_stats",
    {
      title: "Coaching Stats",
      description:
        "Counts of lessons (all, today, the last 7 days, the last 24 hours, shared with the " +
        "user) and the five weakest and strongest topics. Same data as the devcoach://stats " +
        "resource.",
      inputSchema: z.object({}),
      outputSchema: statsOutput,
      annotations: readOnly("Coaching Stats"),
    },
    () => {
      try {
        return stateResult(
          "get_stats",
          db.withConnection((c) => coach.getStats(c)),
        );
      } catch (err) {
        return errResult(`get_stats failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "get_settings",
    {
      title: "Get Settings",
      description:
        "The coaching settings as they are now: pacing, lesson format, language, dashboard " +
        "theme, share name. Same data as the devcoach://settings resource; update_settings " +
        "changes one.",
      inputSchema: z.object({}),
      outputSchema: settingsOutput,
      annotations: readOnly("Get Settings"),
    },
    () => {
      try {
        return structured(db.withConnection((c) => db.getSettings(c)));
      } catch (err) {
        return errResult(`get_settings failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "get_skill",
    {
      title: "Get Coaching Skill",
      description:
        "A file of the devcoach skill, for a caller that has no devcoach skill folder to read: " +
        "an agent in a chat client, or an app built on devcoach. No arguments: the main " +
        "instructions. `file`: a file they name — references/course.md, references/app.md, " +
        "formats/quote.md, app/index.html (the app template). An agent that has the skill " +
        "loads that and does not need this.",
      inputSchema: z.object({
        file: z
          .string()
          .regex(SKILL_FILE_RE, "Use a path such as references/course.md or app/index.html")
          .nullish()
          .describe("A file the skill names, e.g. references/app.md. Omit for SKILL.md"),
      }),
      outputSchema: skillOutput,
      annotations: readOnly("Get Coaching Skill"),
    },
    (args) => {
      const files = readSkillFiles();
      const names = files.map((file) => file.path);
      const wanted = files.find((file) => file.path === (args.file ?? "SKILL.md"));
      if (!wanted) {
        return errResult(`get_skill: no file ${args.file}. The files are: ${names.join(", ")}`);
      }
      return structured({
        file: wanted.path,
        content: wanted.content,
        path: skillFilePath(wanted.path),
        files: names,
        how_to_read:
          "Follow `content` as your instructions. Where it says to read a file in this " +
          "skill's directory, call get_skill with that file. A file to publish or copy " +
          "(app/index.html) is at `path`: copy it with your file tools when you have them, " +
          "instead of retyping `content`.",
      });
    },
  );

  // ── Lesson sharing ───────────────────────────────────────────────────────

  server.registerTool(
    "share_lesson",
    {
      title: "Share Lesson",
      description:
        "Hand a lesson to another person. transport 'text' (default) returns the card plus a one-line " +
        "code to paste anywhere; 'link' a server-less URL that previews the lesson and imports it " +
        "into their dashboard; 'file' the contents of a .devcoach.md file. Only title, summary, " +
        "body, topic, categories and level travel unless include_context is true; local paths " +
        "never do. Pick the lesson with get_lessons first.",
      inputSchema: z.object({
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
      outputSchema: shareOutput,
      annotations: readOnly("Share Lesson"),
    },
    (args) => {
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
          return errResult(
            `share_lesson: lesson '${args.lesson_id}' not found — call get_lessons to pick one`,
          );
        }
        return structured({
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
        return errResult(`share_lesson failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "import_lesson",
    {
      title: "Import Lesson",
      description:
        "Store a lesson someone shared. Pass whatever the user handed you, verbatim: the " +
        "devcoach:lesson:1:… code, the whole copied card, the share link, a URL to the lesson " +
        "text, the contents of a .devcoach.md file, or a lessons JSON export. The lesson joins the " +
        "coaching log as their own (feedback works as usual) but never counts against the daily " +
        "limit; re-importing the same share is reported as a duplicate, not an error.",
      inputSchema: z.object({
        payload: z
          .string()
          .min(1)
          .describe("The code, link, URL, card text, file text or JSON — verbatim"),
      }),
      outputSchema: importOutput,
      annotations: {
        title: "Import Lesson",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async (args) => {
      try {
        const raw =
          isHttpUrl(args.payload) && !args.payload.includes("#devcoach:lesson:")
            ? await fetchSharedInput(args.payload)
            : args.payload;
        const result = db.withConnection((c) => coach.importSharedInput(c, raw));
        return structured({
          ...result,
          lesson: result.lesson && lessonForModel(result.lesson),
          reply_check: IMPORT_REPLY_CHECK,
        });
      } catch (err) {
        if (err instanceof ShareInputError) return errResult(`import_lesson: ${err.message}`);
        return errResult(`import_lesson failed: ${err}`);
      }
    },
  );

  // ── Courses ──────────────────────────────────────────────────────────────
  // A course is one rich, self-contained HTML document the model writes itself (like the
  // notebook) at the path create_course returns; add_course_step registers each section as a
  // step, update_course_progress tracks it, get_courses reads it all back. The dashboard shows
  // the document in a sandboxed frame — the server never inlines or sanitises it.
  // Plain z.object mirrors of the course models (no transforms/defaults — JSON Schema).
  const courseStepOutput = z.object({
    course_id: z.string(),
    position: z.number().int(),
    title: z.string(),
    kind: CourseStepKindSchema,
    anchor: z.string(),
    status: CourseStepStatusSchema,
    done_at: z.string().nullable(),
  });
  const courseOutput = z.object({
    id: z.string(),
    lesson_id: z.string().nullable(),
    topic_id: z.string(),
    title: z.string(),
    goal: z.string().nullable(),
    prerequisites: z.array(z.object({ concept: z.string(), known: z.boolean() })),
    status: CourseStatusSchema,
    created_at: z.string(),
    updated_at: z.string(),
    completed_at: z.string().nullable(),
    steps: z.array(courseStepOutput),
  });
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

  server.registerTool(
    "create_course",
    {
      title: "Create Course",
      description:
        "Start a step-by-step course, usually from a lesson the user couldn't follow. Pass the " +
        "prerequisite chain you explored ([{concept, known}], top-down). Returns the course row, " +
        "course_dir and document_path — write the document there yourself, then call " +
        "add_course_step for each section.",
      inputSchema: z.object({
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
      outputSchema: courseOutput.extend({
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
      annotations: {
        title: "Create Course",
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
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
        return structured({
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
        return errResult(`create_course failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "save_course_document",
    {
      title: "Save Course Document",
      description:
        "Store the HTML document of a course just created, for a caller that has no file " +
        "tools (an app built on devcoach). Written once: a course that already has its " +
        "document is refused, never replaced. Returns the section ids found, to register " +
        "with add_course_step. An agent with file tools writes document_path itself and does " +
        "not need this.",
      inputSchema: z.object({
        course_id: z.string().describe("Course id (from create_course)"),
        html: z
          .string()
          .min(1)
          .describe('The whole document: one <section id="step-N"> per step, self-contained'),
      }),
      outputSchema: z.object({
        course_id: z.string(),
        document_path: z.string(),
        bytes: z.number().int(),
        sections: z.array(z.string()),
      }),
      annotations: {
        title: "Save Course Document",
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (args) => {
      try {
        const saved = db.withConnection((c) => courses.saveDocument(c, args.course_id, args.html));
        return structured({
          course_id: args.course_id,
          document_path: saved.path,
          bytes: saved.bytes,
          sections: saved.anchors,
        });
      } catch (err) {
        return errResult(`save_course_document failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "add_course_step",
    {
      title: "Add Course Step",
      description:
        "Register a step of a course: the section with id=<anchor> must already exist in the " +
        "course document. Appended by default; pass `after` to insert it after that step (0 = first) — " +
        "the following steps are renumbered.",
      inputSchema: z.object({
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
      outputSchema: courseOutput.extend({ step: courseStepOutput }),
      annotations: {
        title: "Add Course Step",
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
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
        return structured(out);
      } catch (err) {
        return errResult(`add_course_step failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "update_course_progress",
    {
      title: "Update Course Progress",
      description:
        "With position: set that step to todo | done | skipped (the course completes itself once " +
        "every step is done or skipped). Without position: set the course to active | completed | " +
        "abandoned.",
      inputSchema: z.object({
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
      outputSchema: courseOutput,
      annotations: {
        title: "Update Course Progress",
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const out = db.withConnection((c) => {
          if (args.position != null) {
            const status = CourseStepStatusSchema.parse(args.status);
            return courses.setStepStatus(c, args.course_id, args.position, status);
          }
          return courses.setCourseStatus(c, args.course_id, CourseStatusSchema.parse(args.status));
        });
        if (!out) {
          return errResult(
            `update_course_progress: course '${args.course_id}'${
              args.position != null ? ` step ${args.position}` : ""
            } not found — call get_courses`,
          );
        }
        return structured(courseForModel(out));
      } catch (err) {
        return errResult(`update_course_progress failed: ${err}`);
      }
    },
  );

  server.registerTool(
    "get_courses",
    {
      title: "Get Courses",
      description:
        "List courses with their steps and progress; filter by id, seed lesson or status. " +
        "'continue the course' = status active. document says where the course's page stands: " +
        "ready, writing (a model is on it: do not start it again) or missing (left unfinished).",
      inputSchema: z.object({
        course_id: z.string().nullish().describe("One course"),
        lesson_id: z.string().nullish().describe("Courses seeded by this lesson"),
        status: CourseStatusSchema.nullish().describe("active | completed | abandoned"),
      }),
      outputSchema: z.object({
        courses: z.array(
          courseOutput.extend({
            course_dir: z.string(),
            document: z.enum(["ready", "writing", "missing"]),
          }),
        ),
      }),
      annotations: readOnly("Get Courses"),
    },
    (args) => {
      try {
        const list = db.withConnection((c) => {
          if (args.course_id) {
            const one = courses.getCourse(c, args.course_id);
            return one ? [one] : [];
          }
          return courses.listCourses(c, { lesson_id: args.lesson_id, status: args.status });
        });
        return structured({
          courses: list.map((course) => ({
            ...courseForModel(course),
            course_dir: courses.courseDir(course.id),
            document: courses.documentState(course),
          })),
        });
      } catch {
        return structured({ courses: [] });
      }
    },
  );

  // ── Resources ────────────────────────────────────────────────────────────

  const meta = (title: string, description: string) => ({
    title,
    description,
    mimeType: "application/json",
  });

  server.registerResource(
    "profile",
    "devcoach://profile",
    meta("Knowledge Profile", "Current knowledge map — topics, confidence scores, and groups."),
    (uri) => jsonResource(uri, profilePayload()),
  );

  server.registerResource(
    "notebook",
    "devcoach://notebook",
    {
      title: "Coaching Notebook",
      description:
        "The coaching notebook (learning-state.md): observations, recurring patterns, " +
        "recommended focus, and open hypotheses about the user. Read it to decide what to teach.",
      mimeType: "text/markdown",
    },
    (uri) => {
      let text = "";
      try {
        if (existsSync(db.LEARNING_STATE_PATH)) text = readFileSync(db.LEARNING_STATE_PATH, "utf8");
      } catch {
        // notebook not readable yet — return empty
      }
      return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] };
    },
  );

  server.registerResource(
    "settings",
    "devcoach://settings",
    meta("Settings", "Current coaching settings (rate limits, UI theme)."),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db.withConnection((c) => db.getSettings(c)),
        );
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  server.registerResource(
    "recent-lessons",
    "devcoach://lessons/recent",
    meta("Recent Lessons", "Last 10 lessons from the current week."),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db
            .withConnection((c) => db.getLessons(c, { period: "week", page: 1, per_page: 10 }))
            .map(lessonForModel),
        );
      } catch (err) {
        return jsonResource(uri, [{ error: String(err) }]);
      }
    },
  );

  server.registerResource(
    "stats",
    "devcoach://stats",
    meta("Stats", "Aggregate coaching statistics: counts and weakest/strongest topics."),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db.withConnection((c) => coach.getStats(c)),
        );
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  server.registerResource(
    "taught-topics",
    "devcoach://taught-topics",
    meta(
      "Taught Topics",
      "All topic_ids already taught — read before selecting a new lesson topic.",
    ),
    (uri) => {
      try {
        return jsonResource(
          uri,
          db.withConnection((c) => coach.listTaughtTopics(c)),
        );
      } catch {
        return jsonResource(uri, []);
      }
    },
  );

  server.registerResource(
    "rate-limit",
    "devcoach://rate-limit",
    meta("Rate Limit", "Current rate-limit status and running lesson total."),
    (uri) => {
      try {
        const { r, total } = db.withConnection((c) => ({
          r: coach.checkRateLimit(c),
          total: db.countFilteredLessons(c),
        }));
        const payload: Record<string, unknown> = { allowed: r.allowed, total_lessons: total };
        if (r.reason != null) payload.reason = r.reason;
        return jsonResource(uri, payload);
      } catch (err) {
        return jsonResource(uri, {
          allowed: false,
          reason: `Rate limit check unavailable: ${err}`,
        });
      }
    },
  );

  server.registerResource(
    "briefing",
    "devcoach://briefing",
    meta(
      "Lesson Briefing",
      "Everything needed before delivering a lesson in ONE read: onboarding status, " +
        "rate limit, taught topics, knowledge profile, and the coaching notebook.",
    ),
    (uri) => jsonResource(uri, briefingPayload()),
  );

  server.registerResource(
    "context",
    "devcoach://context",
    meta("Workspace Context", "Auto-detected git context and most-used lesson metadata defaults."),
    (uri) => {
      try {
        const git = detectGitContext();
        const usage = db.withConnection((c) => db.getUsageDefaults(c));
        return jsonResource(uri, { git, usage_defaults: usage });
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  server.registerResource(
    "onboarding",
    "devcoach://onboarding",
    meta(
      "Onboarding",
      "Onboarding status, the stack detected across the full Claude Code history " +
        "(with per-project provenance), and project topic defaults.",
    ),
    (uri) => jsonResource(uri, onboardingPayload()),
  );

  server.registerResource(
    "lesson",
    new ResourceTemplate("devcoach://lessons/{lesson_id}", { list: undefined }),
    meta("Lesson", "A single lesson by id."),
    (uri, variables) => {
      try {
        const lessonId = String(variables.lesson_id);
        const lesson = db.withConnection((c) => db.getLessonById(c, lessonId));
        if (!lesson) return jsonResource(uri, { error: `Lesson '${lessonId}' not found` });
        return jsonResource(uri, lessonForModel(lesson));
      } catch (err) {
        return jsonResource(uri, { error: String(err) });
      }
    },
  );

  // ── Prompt ───────────────────────────────────────────────────────────────

  server.registerPrompt(
    "devcoach_instructions",
    {
      title: "devcoach coaching instructions",
      description:
        "Full coaching instructions for the devcoach skill (SKILL.md plus its reference files).",
    },
    () => {
      // Clients without a skill directory (Claude Desktop) can't do progressive
      // disclosure — inline the reference files after the main instructions.
      const refs = readSkillReferences()
        .map((r) => `\n\n---\n\n<!-- reference: ${r.name} -->\n\n${r.content}`)
        .join("");
      return {
        messages: [{ role: "user", content: { type: "text", text: readSkill() + refs } }],
      };
    },
  );

  return server;
}

/**
 * The startup line: which devcoach, on which Node, installed how, on which data. Every MCP host
 * copies a server's stderr into its log, and hosts have stopped logging payloads (Claude Desktop
 * only writes method names since 2026-07), so without this line a shared log cannot say which
 * devcoach was running. stderr only — stdout is the protocol.
 */
export function startupLine(): string {
  const schema = db.peekSchema();
  const data = schema.exists
    ? `schema ${schema.schema ?? "?"}` +
      (schema.schema !== null && schema.schema > db.SCHEMA_VERSION
        ? `, read-only: upgraded by devcoach ${schema.upgradedBy ?? "newer"}`
        : "")
    : "no database yet";
  return runtimeLine("mcp", describeRuntime(), [`data ${displayPath(db.DEVCOACH_DIR)} (${data})`]);
}

export async function runStdio(): Promise<void> {
  process.stderr.write(`${startupLine()}\n`);
  const server = createServer();
  server.server.oninitialized = () => {
    const client = server.server.getClientVersion();
    process.stderr.write(
      `devcoach ${VERSION} mcp · client ${client ? `${client.name} ${client.version}` : "unknown"}\n`,
    );
  };
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
