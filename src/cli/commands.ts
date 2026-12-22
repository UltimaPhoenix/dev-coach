import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { text as readStream } from "node:stream/consumers";
import { Command, Option } from "commander";
import { TRANSPORTS, type Transport } from "../api/transport";
import { scanClaudeHistory } from "../core/claude-history";
import * as coach from "../core/coach";
import * as courses from "../core/courses";
import * as db from "../core/db";
import { detectStack, mergeStacks } from "../core/detect";
import { detectGitContext, detectGitUserName } from "../core/git";
import {
  isNumberSetting,
  LESSON_FORMATS,
  type LessonFormat,
  LessonFormatSchema,
  languageOf,
  NUMBER_SETTINGS,
  type NumberSetting,
  normalizeLanguage,
  parseLessonFormat,
  parseNumberSetting,
  wholeNumber,
} from "../core/models";
import {
  buildCourseSharePayload,
  buildSharePayload,
  encodeCourseShareCode,
  encodeShareCode,
  findCourseInvitation,
  invitationContents,
  noGoalToShare,
  renderCourseShareText,
  renderShareLink,
  renderShareMarkdownFile,
  renderShareText,
  resolveSharedBy,
  type SharedCourse,
  ShareInputError,
  sharedLessonFilename,
  shareLinkFor,
} from "../core/share";
import { fetchSharedInput, needsFetch } from "../core/share-fetch";
import { stripControlCharsDeep } from "../core/text";
import { isDateBound, localDate, localDateTime } from "../core/time";
import { VERSION } from "../version";
import { pickLessonFormat, renderCardPreview } from "./format-picker";
import { cmdAllowApi, cmdInstall, cmdUninstall, runDoctor, skillHint } from "./install";
import { openInBrowser } from "./open";
import { ask as askOn, cancellationNote, INTERRUPTED, orCancelled } from "./prompt";
import {
  type Column,
  c,
  colorize,
  confidenceBar,
  confidenceColor,
  readingWidth,
  renderTable,
  rule,
  sanitizeForTerminal,
  sanitizeLine,
} from "./term";

const log = (s = ""): void => {
  console.log(s);
};
const levelColor = (lvl: string): string =>
  lvl === "junior"
    ? c.green(lvl)
    : lvl === "mid"
      ? c.yellow(lvl)
      : lvl === "senior"
        ? c.red(lvl)
        : lvl;
const feedbackIcon = (fb: string | null): string =>
  fb === "know"
    ? ` ${c.green("✓")}`
    : fb === "understood"
      ? ` ${c.cyan("💡")}`
      : fb === "dont_know"
        ? ` ${c.red("✗")}`
        : "";
const feedbackLabel = (fb: string | null): string =>
  fb === "know"
    ? c.green("✓ I knew this")
    : fb === "understood"
      ? c.cyan("💡 Understood")
      : fb === "dont_know"
        ? c.red("✗ Couldn't follow")
        : c.dim("no feedback");
const FEEDBACK_VALUES = ["know", "understood", "dont_know", "clear"];

/**
 * A lesson (or course) with every string made inert for the terminal. A shared lesson is someone
 * else's text, and a row imported before the import-time strip may still carry escape sequences.
 */
const printable = <T extends object>(record: T): T => stripControlCharsDeep(record);
const senderLabel = (sharedBy: string | null): string => sharedBy ?? c.dim("anonymous");

// ── Display commands ─────────────────────────────────────────────────────────

/** Render the knowledge map as a Topic/Group/Confidence/Bar table (shared by `profile` + `setup`). */
function renderProfileTable(profile: ReturnType<typeof coach.getProfile>, title: string): string {
  const topicGroup = new Map<string, string>();
  for (const g of profile.groups) for (const t of g.topics) topicGroup.set(t, g.name);
  const rows = [...profile.knowledge]
    .sort((a, b) => b.confidence - a.confidence)
    .map((e) => {
      const color = confidenceColor(e.confidence);
      return [
        sanitizeLine(e.topic),
        sanitizeLine(topicGroup.get(e.topic) ?? "Other"),
        colorize(color, `${e.confidence}/10`),
        colorize(color, confidenceBar(e.confidence)),
      ];
    });
  return renderTable(
    title,
    [
      { header: "Topic" },
      { header: "Group" },
      { header: "Confidence", justify: "right" },
      { header: "Bar" },
    ],
    rows,
  );
}

/**
 * Read commands still work on a database a newer devcoach upgraded (the connection is
 * read-only); they end with one line saying so, so the silence of a refused write later is no
 * surprise. `compat` is captured inside the command's own connection.
 */
function readOnlyNotice(compat: db.SchemaCompat | null): void {
  if (compat) log(c.yellow(`→ ${db.readOnlyMessage(compat)}`));
}

function cmdProfile(): void {
  const { profile, compat } = db.withConnection((conn) => ({
    profile: coach.getProfile(conn),
    compat: db.compatOf(conn),
  }));
  log(renderProfileTable(profile, "Knowledge Map"));
  readOnlyNotice(compat);
}

interface LessonsOpts {
  period: string;
  category: string | null;
  project: string | null;
  repository: string | null;
  branch: string | null;
  commit: string | null;
  starred: boolean;
  imported: boolean;
  sharedBy: string | null;
  feedback: string | null;
  level: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  sort: string;
  order: string;
}

function cmdLessons(o: LessonsOpts): void {
  for (const [flag, value] of [
    ["--date-from", o.dateFrom],
    ["--date-to", o.dateTo],
  ] as const) {
    if (value != null && !isDateBound(value)) {
      log(c.red(`Invalid ${flag} '${value}'. Use YYYY-MM-DD or YYYY-MM-DDTHH:MM (local time).`));
      process.exit(1);
    }
  }
  let compat: db.SchemaCompat | null = null;
  const lessons = db.withConnection((conn) => {
    compat = db.compatOf(conn);
    return db.getLessons(conn, {
      period: o.period === "all" ? null : o.period,
      category: o.category,
      level: o.level,
      project: o.project,
      repository: o.repository,
      branch: o.branch,
      commit: o.commit,
      starred: o.starred ? true : null,
      imported: o.imported || o.sharedBy ? true : null,
      shared_by: o.sharedBy,
      feedback: o.feedback,
      date_from: o.dateFrom,
      date_to: o.dateTo,
      sort: o.sort,
      order: o.order,
    });
  });

  if (lessons.length === 0) {
    log(c.dim("No lessons found."));
    return;
  }
  const hasMeta = lessons.some((l) => l.project || l.branch || l.commit_hash);
  const columns: Column[] = [
    { header: "" },
    { header: "Date" },
    { header: "Topic" },
    { header: "Title" },
    { header: "Level", justify: "center" },
    { header: "Categories" },
  ];
  if (hasMeta) columns.push({ header: "Project" }, { header: "Branch" }, { header: "Commit" });
  const hasShared = lessons.some((l) => l.imported);
  if (hasShared) columns.push({ header: "Shared by" });
  const rows = lessons.map(printable).map((l) => {
    const row = [
      l.starred ? c.yellow("★") : c.dim("·"),
      localDate(l.timestamp),
      c.cyan(l.topic_id),
      l.title + feedbackIcon(l.feedback),
      levelColor(l.level),
      l.categories.join(", "),
    ];
    if (hasMeta) {
      row.push(
        l.project ?? "",
        l.branch ? c.magenta(l.branch) : "",
        l.commit_hash ? c.cyan(l.commit_hash.slice(0, 7)) : "",
      );
    }
    if (hasShared) row.push(l.imported ? senderLabel(l.shared_by) : "");
    return row;
  });
  log(renderTable("Lessons", columns, rows));
  readOnlyNotice(compat);
}

function cmdLesson(id: string): void {
  const stored = db.withConnection((conn) => db.getLessonById(conn, id));
  if (stored === null) {
    log(c.red(`Lesson '${id}' not found.`));
    process.exit(1);
  }
  const lesson = printable(stored);
  log(rule(c.bold(lesson.title)));
  log(`${c.dim("ID:")}         ${lesson.id}`);
  log(`${c.dim("Date:")}        ${localDateTime(lesson.timestamp, { seconds: true })}`);
  log(`${c.dim("Topic:")}       ${lesson.topic_id}`);
  log(`${c.dim("Categories:")}  ${lesson.categories.join(", ")}`);
  log(`${c.dim("Level:")}       ${levelColor(lesson.level)}`);
  const starLabel = lesson.starred ? c.yellow("★ starred") : c.dim("☆ not starred");
  log(
    `${c.dim("Star:")}        ${starLabel}   ${c.dim("Feedback:")} ${feedbackLabel(lesson.feedback)}`,
  );
  if (lesson.imported) log(`${c.dim("Shared by:")}   ${senderLabel(lesson.shared_by)}`);
  if (lesson.task_context) log(`${c.dim("Context:")}     ${lesson.task_context}`);
  if (lesson.project || lesson.repository || lesson.branch || lesson.commit_hash || lesson.folder) {
    const parts: string[] = [];
    if (lesson.project) parts.push(`project=${lesson.project}`);
    if (lesson.repository) parts.push(`repo=${lesson.repository}`);
    if (lesson.branch) parts.push(`branch=${c.magenta(lesson.branch)}`);
    if (lesson.commit_hash) parts.push(`commit=${c.cyan(lesson.commit_hash.slice(0, 7))}`);
    if (lesson.folder) parts.push(`folder=${lesson.folder}`);
    log(`${c.dim("Git:")}         ${parts.join(" · ")}`);
  }
  log(rule());
  log(lesson.summary);
}

function cmdStar(id: string, starred: boolean): void {
  const found = db.withConnection((conn) => {
    if (db.getLessonById(conn, id) === null) return false;
    db.setStar(conn, id, starred);
    return true;
  });
  if (!found) {
    log(c.red(`Lesson '${id}' not found.`));
    process.exit(1);
  }
  log(
    starred
      ? `Lesson ${c.cyan(id)} → ${c.yellow("★ starred")}`
      : `Lesson ${c.cyan(id)} → ${c.dim("☆ unstarred")}`,
  );
}

function cmdDelete(id: string): void {
  const found = db.withConnection((conn) => db.deleteLesson(conn, id));
  if (!found) {
    log(c.red(`Lesson '${id}' not found.`));
    process.exit(1);
  }
  log(`Lesson ${c.cyan(id)} deleted.`);
}

const courseStatusLabel = (status: string): string =>
  status === "completed"
    ? c.green(status)
    : status === "abandoned"
      ? c.dim(status)
      : c.cyan(status);

function cmdCourses(): void {
  const list = db.withConnection((conn) => courses.listCourses(conn)).map(printable);
  if (list.length === 0) {
    log(c.dim("No courses yet. Start one in your agent: /devcoach:course, or say yes after a ❌."));
    return;
  }
  const columns: Column[] = [
    { header: "ID" },
    { header: "Title" },
    { header: "Progress", justify: "center" },
    { header: "Status" },
    { header: "Updated" },
  ];
  const rows = list.map((course) => {
    const p = courses.progress(course);
    return [
      c.cyan(course.id),
      course.title,
      `${p.done}/${p.total}`,
      courseStatusLabel(course.status),
      localDate(course.updated_at),
    ];
  });
  log(renderTable("Courses", columns, rows));
  if (list.some((course) => course.status === "abandoned")) {
    log(c.dim("Resume an abandoned course: devcoach course <id> --resume"));
  }
}

function cmdCourse(id: string, opts: { resume?: boolean } = {}): void {
  const stored = db.withConnection((conn) =>
    opts.resume ? courses.resumeCourse(conn, id) : courses.getCourse(conn, id),
  );
  if (stored === null) {
    log(c.red(`Course '${id}' not found.`));
    process.exit(1);
  }
  const course = printable(stored);
  const p = courses.progress(course);
  if (opts.resume) {
    log(
      course.status === "completed"
        ? c.green("Every step is done or skipped: the course is completed.")
        : c.green("Resumed: the course is active again, its steps as you left them."),
    );
  }
  log(rule(c.bold(course.title)));
  log(`${c.dim("ID:")}        ${course.id}`);
  log(
    `${c.dim("Topic:")}     ${c.cyan(course.topic_id)}   ${c.dim("Status:")} ${courseStatusLabel(course.status)}   ${c.dim("Progress:")} ${p.done}/${p.total}`,
  );
  if (course.status === "abandoned") {
    log(c.dim(`           Set aside. Resume it: devcoach course ${course.id} --resume`));
  }
  if (course.goal) log(`${c.dim("Goal:")}      ${course.goal}`);
  if (course.lesson_id) log(`${c.dim("From:")}      lesson ${c.cyan(course.lesson_id)}`);
  const doc = courses.courseDocument(course.id);
  log(
    `${c.dim("Document:")}  ${doc ?? c.dim(`not written yet → ${courses.documentPath(course.id)}`)}`,
  );
  if (course.prerequisites.length) {
    log(
      `${c.dim("Chain:")}     ${course.prerequisites
        .map((q) => (q.known ? c.green(`✓ ${q.concept}`) : c.red(`✗ ${q.concept}`)))
        .join(c.dim(" → "))}`,
    );
  }
  log("");
  if (course.steps.length === 0) {
    log(c.dim("No steps registered yet."));
    return;
  }
  for (const step of course.steps) {
    const icon =
      step.status === "done" ? c.green("●") : step.status === "skipped" ? c.dim("◌") : c.cyan("○");
    log(
      `  ${icon} ${step.position}. ${step.title}  ${c.dim(`${step.kind} · #${step.anchor}${step.status !== "todo" ? ` · ${step.status}` : ""}`)}`,
    );
  }
}

function cmdFeedback(id: string, feedback: string): void {
  if (!FEEDBACK_VALUES.includes(feedback)) {
    log(c.red(`Invalid feedback '${feedback}'. Use: ${FEEDBACK_VALUES.join(" | ")}`));
    process.exit(1);
  }
  const feedbackValue = feedback === "clear" ? null : feedback;
  const result = db.withConnection((conn) => coach.recordFeedback(conn, id, feedbackValue));
  if (result === null) {
    log(c.red(`Lesson '${id}' not found.`));
    process.exit(1);
  }
  let confLabel: string;
  if (feedbackValue === null) {
    confLabel = "feedback cleared";
  } else if (result.delta !== 0 && result.confidence !== null) {
    const oldConf = result.confidence - result.delta;
    confLabel = `${c.cyan(sanitizeLine(result.topic_id))} confidence: ${oldConf} → ${c.bold(String(result.confidence))}`;
  } else {
    confLabel = `${c.cyan(sanitizeLine(result.topic_id))} confidence unchanged`;
  }
  log(`Lesson ${c.cyan(id)} → ${feedbackLabel(feedbackValue)}  (${confLabel})`);
}

function cmdSettings(): void {
  const s = db.withConnection((conn) => db.getSettings(conn));
  const gapH = Math.floor(s.min_gap_minutes / 60);
  const gapM = s.min_gap_minutes % 60;
  const gapLabel = gapH ? `${gapH}h ${gapM}m` : `${gapM}m`;
  log(
    renderTable(
      "Settings",
      [{ header: "Key" }, { header: "Value", justify: "right" }],
      [
        ["max_per_day", String(s.max_per_day)],
        ["min_gap_minutes", `${s.min_gap_minutes} (${gapLabel})`],
        ["nudge_every", s.nudge_every === 0 ? "0 (off)" : String(s.nudge_every)],
        ["nudge_scope", s.nudge_scope],
        ["nudge_in_course", s.nudge_in_course],
        ["lesson_format", s.lesson_format],
        ["language", languageLabel(s.language)],
        ["share_name", s.share_name ?? c.dim("(unset → git user.name)")],
      ],
    ),
  );
}

function cmdStats(): void {
  const { stats, rateLimit, settings, compat } = db.withConnection((conn) => ({
    stats: coach.getStats(conn),
    rateLimit: coach.checkRateLimit(conn),
    settings: db.getSettings(conn),
    compat: db.compatOf(conn),
  }));
  const num = (k: string): number => Number(stats[k] ?? 0);
  const rlLabel = rateLimit.allowed ? c.green("Available now") : c.yellow(rateLimit.reason ?? "");
  log(
    renderTable(
      "Coaching Stats",
      [{ header: "Metric" }, { header: "Value", justify: "right" }],
      [
        ["Total lessons", String(num("total_lessons"))],
        ["Lessons today", String(num("lessons_today"))],
        ["Lessons in the last 7 days", String(num("lessons_this_week"))],
        ["Daily limit (last 24h)", `${num("lessons_last_24h")} / ${settings.max_per_day}`],
        ["Next lesson", rlLabel],
      ],
      false,
    ),
  );

  const confidenceNote = (confidence: number): string => c.dim(`(${confidence})`);
  const weakest = (stats.weakest_topics ?? []) as { topic: string; confidence: number }[];
  const strongest = (stats.strongest_topics ?? []) as { topic: string; confidence: number }[];
  if (weakest.length || strongest.length) {
    const rows: string[][] = [];
    for (let i = 0; i < Math.max(weakest.length, strongest.length); i++) {
      const w = weakest[i];
      const s = strongest[i];
      rows.push([
        w ? `${c.red(sanitizeLine(w.topic))} ${confidenceNote(w.confidence)}` : "",
        s ? `${c.green(sanitizeLine(s.topic))} ${confidenceNote(s.confidence)}` : "",
      ]);
    }
    log(
      renderTable(undefined, [{ header: "Weakest topics" }, { header: "Strongest topics" }], rows),
    );
  }

  const hint = skillHint();
  if (hint) log(`\n${hint}`);
  readOnlyNotice(compat);
}

/** `set nudge on|off`: the two words for `nudge_every` — off is 0, on restores the default pace. */
function cmdSetNudge(value: string): void {
  if (value !== "on" && value !== "off") {
    log(c.red(`Invalid nudge '${value}'. Use: on | off`));
    process.exit(1);
  }
  const every = db.withConnection((conn) => {
    const current = db.getSettings(conn).nudge_every;
    const turnedOn = current === 0 ? NUMBER_SETTINGS.nudge_every.default : current;
    const next = value === "off" ? 0 : turnedOn;
    if (next !== current) db.setSetting(conn, "nudge_every", String(next));
    return next;
  });
  log(c.green(`Set nudge_every = ${every}`));
  noteCues(every);
}

/** What a `nudge_every` means for the person who just set it. */
function noteCues(every: number): void {
  if (every === 0) {
    console.error(c.dim("Lesson cues are off: ask your agent for a lesson when you want one."));
  } else if (every === 1) {
    console.error(c.dim("A lesson cue on every reply, within the daily limit and the gap."));
  }
}

/** `auto`, or a language tag with its English name: `it (Italian)`. */
function languageLabel(setting: string): string {
  const language = languageOf(setting);
  return language ? `${language.tag} (${language.name})` : setting;
}

/** The card of a lesson format, as the chat would show it: printed after a choice. */
function logLessonFormatPreview(format: LessonFormat): void {
  log("");
  for (const line of renderCardPreview(format, Math.min(readingWidth(), 76))) log(line);
}

/**
 * `devcoach set <key> [value]`. Without a value, `lesson_format` opens the picker (a list of the
 * formats and a preview of the highlighted one); any other key needs its value.
 */
async function cmdSetOrPick(key: string, value: string | undefined): Promise<void> {
  if (value !== undefined) {
    cmdSet(key, value);
    if (key === "lesson_format") logLessonFormatPreview(parseLessonFormat(value));
    return;
  }
  if (key !== "lesson_format" || !process.stdin.isTTY) {
    const usage =
      key === "lesson_format"
        ? `lesson_format needs a value here: ${LESSON_FORMATS.join(" | ")}`
        : `Missing value. Use: devcoach set ${key} <value>`;
    log(c.red(usage));
    process.exit(2); // a usage error, as a missing argument is
  }
  const current = db.withConnection((conn) => db.getSettings(conn).lesson_format);
  const choice = await pickLessonFormat(current, { input: process.stdin, output: process.stdout });
  if (choice === null) {
    log(c.dim(`Unchanged: lesson_format = ${current}`));
    return;
  }
  db.withConnection((conn) => db.setSetting(conn, "lesson_format", choice));
  log(c.green(`Set lesson_format = ${choice}`));
}

/** The settings whose value is one word of a fixed list, with the words `devcoach set` takes. */
const WORD_SETTINGS: Record<string, readonly string[]> = {
  nudge_scope: ["session", "global"],
  nudge_in_course: ["continue", "pause"],
  lesson_format: LESSON_FORMATS,
};

function cmdSet(key: string, value: string): void {
  if (key === "nudge") {
    cmdSetNudge(value);
    return;
  }
  const validKeys = [
    "max_per_day",
    "min_gap_minutes",
    "nudge_every",
    "nudge_scope",
    "nudge_in_course",
    "lesson_format",
    "language",
    "share_name",
  ];
  if (!validKeys.includes(key)) {
    log(c.red(`Unknown key '${key}'. Valid keys: ${validKeys.join(", ")}`));
    process.exit(1);
  }
  const words = WORD_SETTINGS[key];
  if (words && !words.includes(value)) {
    log(c.red(`Invalid ${key} '${value}'. Use: ${words.join(" | ")}`));
    process.exit(1);
  }
  if (key === "share_name") {
    if (value.trim().length > db.SHARE_NAME_MAX) {
      log(c.red(`share_name must be at most ${db.SHARE_NAME_MAX} characters.`));
      process.exit(1);
    }
    const name = db.normalizeShareName(value);
    db.withConnection((conn) => db.setSetting(conn, key, name));
    log(name ? c.green(`Set share_name = ${name}`) : c.green("Cleared share_name"));
    return;
  }
  if (key === "language") {
    cmdSetLanguage(value);
    return;
  }
  if (isNumberSetting(key)) {
    cmdSetNumber(key, value);
    return;
  }
  db.withConnection((conn) => db.setSetting(conn, key, value));
  log(c.green(`Set ${key} = ${value}`));
}

/** `set <number setting> <n>`: a whole number within the setting's range; anything else is refused. */
function cmdSetNumber(key: NumberSetting, value: string): void {
  const n = parseNumberSetting(key, value);
  if (n === null) {
    const { min, max } = NUMBER_SETTINGS[key];
    let hint = "";
    if (key === "nudge_every") hint = " (0 = off)";
    // No lessons a day means "stop the lessons", and another setting does that.
    if (key === "max_per_day" && wholeNumber(value) === 0) {
      hint = "; to stop the lessons: devcoach set nudge off";
    }
    log(c.red(`Invalid ${key} '${value}'. Use a whole number from ${min} to ${max}${hint}.`));
    process.exit(1);
  }
  db.withConnection((conn) => db.setSetting(conn, key, String(n)));
  log(c.green(`Set ${key} = ${n}`));
  if (key === "nudge_every") noteCues(n);
}

/** `set language <tag|auto>`: stored canonical (`IT` → `it`); a tag nobody speaks is refused. */
function cmdSetLanguage(value: string): void {
  const language = normalizeLanguage(value);
  if (language === null) {
    log(
      c.red(
        `Invalid language '${value}'. Use a language tag (it, en, de, pt-BR, zh-Hant) or auto.`,
      ),
    );
    process.exit(1);
  }
  db.withConnection((conn) => db.setSetting(conn, "language", language));
  log(c.green(`Set language = ${languageLabel(language)}`));
}

function cmdKnowledgeAdd(topic: string, confidence: number, group: string | null): void {
  const t = topic.trim();
  if (!t) {
    log(c.red("Topic name must not be empty."));
    process.exit(1);
  }
  db.withConnection((conn) => {
    db.upsertKnowledge(conn, t, confidence);
    if (group && group !== "Other") db.assignTopicToGroup(conn, t, group);
  });
  const groupLabel = group && group !== "Other" ? ` → ${c.cyan(group)}` : "";
  log(`${c.green("Added")} ${c.bold(t)} (confidence ${c.cyan(String(confidence))})${groupLabel}`);
}

function cmdKnowledgeRemove(topic: string): void {
  const removed = db.withConnection((conn) => db.deleteKnowledge(conn, topic));
  log(
    removed
      ? `${c.green("Removed")} ${c.bold(topic)} from knowledge map`
      : c.yellow(`Topic '${topic}' not found.`),
  );
}

function cmdGroupAdd(name: string): void {
  const groupName = name.trim();
  if (!groupName || groupName === "Other") {
    log(c.red("Invalid group name."));
    process.exit(1);
  }
  db.withConnection((conn) => db.addGroup(conn, groupName));
  log(
    `${c.green(`Group '${c.cyan(groupName)}' ready.`)} Assign topics with: devcoach group-assign <topic> "${groupName}"`,
  );
}

function cmdGroupRemove(name: string): void {
  const count = db.withConnection((conn) => db.deleteGroup(conn, name));
  log(
    count
      ? `${c.green(`Removed group '${c.cyan(name)}'`)}`
      : c.yellow(`Group '${name}' not found.`),
  );
}

function cmdGroupAssign(topic: string, group: string): void {
  const ok = db.withConnection((conn) => {
    const row = conn.prepare("SELECT topic FROM knowledge WHERE topic = ?").get(topic);
    if (row === undefined) return false;
    if (group === "Other") db.unassignTopicFromGroup(conn, topic);
    else db.assignTopicToGroup(conn, topic, group);
    return true;
  });
  if (!ok) {
    log(c.red(`Topic '${topic}' not in knowledge map. Add it first.`));
    process.exit(1);
  }
  log(
    group === "Other"
      ? `${c.green("Moved")} ${c.bold(topic)} → Other (ungrouped)`
      : `${c.green("Moved")} ${c.bold(topic)} → ${c.cyan(group)}`,
  );
}

function cmdBackup(output: string): void {
  const { lessonsCount, knowledgeCount, data } = db.withConnection((conn) => ({
    lessonsCount: db.exportLessons(conn).length,
    knowledgeCount: db.getKnowledgeEntries(conn).length,
    data: db.createBackupZip(conn),
  }));
  writeFileSync(output, data);
  const notebookNote = existsSync(db.LEARNING_STATE_PATH) ? " + notebook" : "";
  log(
    `${c.green("Backup saved:")} ${output}  (${c.cyan(String(lessonsCount))} lessons, ${c.cyan(String(knowledgeCount))} topics${notebookNote})`,
  );
}

function cmdRestore(input: string): void {
  if (!existsSync(input)) {
    log(c.red(`File not found: ${input}`));
    process.exit(1);
  }
  const result = db.withConnection((conn) => db.restoreBackupZip(conn, readFileSync(input)));
  if (result.settings) log(`${c.green("✓")} Settings restored`);
  if (result.topics)
    log(`${c.green("✓")} Knowledge map restored (${c.cyan(String(result.topics))} topics)`);
  const parts = [`${c.cyan(String(result.lessons))} imported`];
  if (result.skipped) parts.push(`${c.yellow(String(result.skipped))} duplicates skipped`);
  if (result.invalid) parts.push(`${c.red(String(result.invalid))} rejected (invalid)`);
  log(`${c.green("✓")} Lessons: ${parts.join(", ")}`);
  if (result.learning_state) log(`${c.green("✓")} Notebook restored`);
}

// ── Lesson sharing ───────────────────────────────────────────────────────────

const note = (s: string): void => {
  // Hints go to stderr so `devcoach share --link | devcoach import -` pipes stay clean.
  console.error(c.dim(s));
};

interface ShareOpts {
  last?: boolean;
  link?: boolean;
  file?: string | boolean;
  withContext?: boolean;
  by?: string;
  anonymous?: boolean;
  course?: string;
  withoutLesson?: boolean;
}

function cmdShare(id: string | undefined, o: ShareOpts): void {
  if (o.by !== undefined && o.anonymous) {
    log(c.red("Use either --by <name> or --anonymous, not both."));
    process.exit(1);
  }
  if (o.course !== undefined) {
    cmdShareCourse(o.course, o);
    return;
  }
  if (o.withoutLesson) {
    log(c.red("--without-lesson is for a course: devcoach share --course <id> --without-lesson"));
    process.exit(2);
  }
  if (!id && !o.last) {
    log(c.red("Give a lesson id, or --last for the most recent one."));
    process.exit(2);
  }
  const found = db.withConnection((conn) => {
    const lesson = o.last
      ? (db.getLessons(conn, { imported: false, page: 1, per_page: 1 })[0] ?? null)
      : db.getLessonById(conn, id as string);
    if (!lesson) return null;
    const settings = db.getSettings(conn);
    const sharedBy = resolveSharedBy({
      explicit: o.by ?? null,
      anonymous: o.anonymous,
      setting: settings.share_name,
      gitUserName: detectGitUserName(),
    });
    let remembered = false;
    if (o.by?.trim() && !settings.share_name) {
      db.setSetting(conn, "share_name", db.normalizeShareName(o.by));
      remembered = true;
    }
    const payload = buildSharePayload(lesson, { includeContext: Boolean(o.withContext), sharedBy });
    return { payload, remembered };
  });
  if (!found) {
    log(c.red(o.last ? "No lessons to share yet." : `Lesson '${id}' not found.`));
    process.exit(1);
  }
  const { payload, remembered } = found;
  if (o.file !== undefined && o.file !== false) {
    const path = typeof o.file === "string" ? o.file : sharedLessonFilename(payload);
    writeFileSync(path, renderShareMarkdownFile(payload));
    log(`${c.green("Saved:")} ${path}`);
  } else if (o.link) {
    log(renderShareLink(payload));
  } else {
    log(sanitizeForTerminal(renderShareText(payload)));
    if (encodeShareCode(payload).length > 16_000) {
      note("Long lesson — prefer --file for a friendlier hand-off.");
    }
  }
  if (remembered)
    note("(remembered as share_name — change it with: devcoach set share_name <name>)");
  if (payload.shared_by === null) {
    note("Shared anonymously (set a name with: devcoach set share_name <name>)");
  }
}

/**
 * A course travels as an invitation: what it is about, and the lesson it grew from unless
 * `--without-lesson`. Text (default) or a link; never a file, never context, never the course.
 */
function cmdShareCourse(id: string, o: ShareOpts): void {
  const refused = [
    o.file !== undefined && o.file !== false && "--file",
    o.withContext && "--with-context",
    o.last && "--last",
  ].filter(Boolean);
  if (refused.length > 0) {
    log(
      c.red(
        `${refused.join(", ")}: not for a course. A course travels as an invitation — text, or --link.`,
      ),
    );
    process.exit(2);
  }
  const found = db.withConnection((conn) => {
    const course = courses.getCourse(conn, id);
    if (!course) return null;
    const seed =
      !o.withoutLesson && course.lesson_id ? db.getLessonById(conn, course.lesson_id) : null;
    const settings = db.getSettings(conn);
    const sharedBy = resolveSharedBy({
      explicit: o.by ?? null,
      anonymous: o.anonymous,
      setting: settings.share_name,
      gitUserName: detectGitUserName(),
    });
    const payload = buildCourseSharePayload(course, seed, { sharedBy });
    const remembered = Boolean(payload && o.by?.trim() && !settings.share_name);
    if (remembered) db.setSetting(conn, "share_name", db.normalizeShareName(o.by ?? ""));
    return { payload, remembered, title: course.title };
  });
  if (!found) {
    log(c.red(`Course '${id}' not found — devcoach courses lists them.`));
    process.exit(1);
  }
  const { payload, remembered } = found;
  if (!payload) {
    log(c.red(sanitizeForTerminal(noGoalToShare(found.title))));
    process.exit(1);
  }
  const code = encodeCourseShareCode(payload);
  log(o.link ? shareLinkFor(code) : sanitizeForTerminal(renderCourseShareText(payload, code)));
  note(
    `Travels: ${invitationContents(payload)}. Never the course page, its steps, your progress or your answers.`,
  );
  if (remembered)
    note("(remembered as share_name — change it with: devcoach set share_name <name>)");
  if (payload.shared_by === null) {
    note("Shared anonymously (set a name with: devcoach set share_name <name>)");
  }
}

function readClipboard(): string {
  const candidates: [string, string[]][] =
    process.platform === "darwin"
      ? [["pbpaste", []]]
      : process.platform === "win32"
        ? [["powershell", ["-NoProfile", "-Command", "Get-Clipboard"]]]
        : [
            ["wl-paste", ["--no-newline"]],
            ["xclip", ["-selection", "clipboard", "-o"]],
            ["xsel", ["--clipboard", "--output"]],
          ];
  for (const [cmd, args] of candidates) {
    try {
      const out = execFileSync(cmd, args, {
        encoding: "utf8",
        timeout: 3000,
        stdio: ["ignore", "pipe", "ignore"],
      });
      if (out.trim()) return out;
    } catch {
      // tool missing or empty clipboard — try the next one
    }
  }
  throw new ShareInputError(
    "Clipboard is empty or unavailable — pass the code, a link or a file, or pipe it: devcoach import -",
  );
}

/** Whatever the user gave us: nothing (clipboard), "-" (stdin), a file, a URL, or the text itself. */
async function readImportSource(source: string | undefined): Promise<string> {
  if (source === undefined) return readClipboard();
  if (source === "-") return readStream(process.stdin);
  if (existsSync(source)) return readFileSync(source, "utf8");
  // A share link carries the lesson (or the course invitation) in its fragment — decoded locally.
  if (needsFetch(source)) return fetchSharedInput(source);
  return source;
}

async function cmdImport(source: string | undefined): Promise<void> {
  try {
    const raw = await readImportSource(source);
    const invitation = findCourseInvitation(raw);
    if (invitation) {
      printCourseInvitation(invitation);
      return;
    }
    const result = db.withConnection((conn) => coach.importSharedInput(conn, raw));
    if (result.kind === "lessons") {
      const parts = [`${c.cyan(String(result.inserted))} imported`];
      if (result.duplicated)
        parts.push(`${c.yellow(String(result.duplicated))} duplicates skipped`);
      if (result.invalid) parts.push(`${c.red(String(result.invalid))} rejected (invalid)`);
      log(`${c.green("✓")} Lessons: ${parts.join(", ")}`);
      return;
    }
    if (!result.lesson) {
      log(c.red("Could not store the lesson."));
      process.exit(1);
    }
    const lesson = printable(result.lesson);
    const who = lesson.shared_by ? `shared by ${lesson.shared_by}` : "shared anonymously";
    if (result.duplicated) {
      log(`${c.yellow("Already in your log")} as ${c.cyan(lesson.id)} (${who})`);
    } else {
      log(
        `${c.green("✓ Imported")} ${c.bold(`"${lesson.title}"`)} (${who}) as ${c.cyan(lesson.id)} — topic ${c.cyan(lesson.topic_id)}`,
      );
    }
    if (result.topic_tracked === false) {
      note(
        `Topic '${lesson.topic_id}' is not in your knowledge map — track it with: devcoach knowledge-add ${lesson.topic_id}`,
      );
    }
  } catch (err) {
    if (!(err instanceof ShareInputError)) throw err;
    log(c.red(err.message));
    process.exit(1);
  }
}

/**
 * A course invitation: the lesson it starts from, when it has one, joins the log; the course is
 * the user's own coach's to write, so the answer says how to hand the invitation to the agent.
 */
function printCourseInvitation(shared: SharedCourse): void {
  const { invitation, lesson } = db.withConnection((conn) =>
    coach.importCourseInvitation(conn, shared),
  );
  const { course, shared_by } = printable(invitation);
  const who = shared_by ? `from ${shared_by}` : "shared anonymously";
  const seed = lesson?.lesson ? printable(lesson.lesson) : null;
  const label = seed ? c.green("✓ Course invitation") : c.cyan("Course invitation");
  const title = c.bold(`"${course.title}"`);
  log(`${label} ${title} (${who})`);
  if (course.goal) log(`  ${c.dim("Goal:")}   ${course.goal}`);
  else if (!seed) log(`  ${c.dim("Goal:")}   not given: your coach asks what you want to learn`);
  log(`  ${c.dim("Topic:")}  ${c.cyan(course.topic_id)}`);
  if (seed) {
    const state = lesson?.inserted ? c.green("imported") : c.yellow("already in your log");
    log(`  ${c.dim("Starts from the lesson")} "${seed.title}" — ${state} as ${c.cyan(seed.id)}`);
  } else if (lesson) {
    log(`  ${c.red("The lesson it starts from could not be stored.")}`);
  } else {
    log("  It comes without a lesson, so nothing was saved: keep the invitation.");
  }
  log("");
  log(
    "Your own coach writes this course for you: it asks what you already know first. To start " +
      "it, paste the same invitation to your agent.",
  );
}

// ── Setup wizard (interactive) ───────────────────────────────────────────────

async function cmdSetup(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (msg: string, def = ""): Promise<string> => {
    const suffix = def ? ` [${def}]` : "";
    const val = (await askOn(rl, `${msg}${suffix}: `)).trim();
    return val || def;
  };
  const askInt = async (msg: string, def: number, lo: number, hi: number): Promise<number> => {
    for (;;) {
      const raw = await ask(msg, String(def));
      const v = wholeNumber(raw);
      if (v >= lo && v <= hi) return v;
      log(c.red(`Must be ${lo}–${hi}.`));
    }
  };
  const askLessonFormat = async (current: LessonFormat): Promise<LessonFormat> => {
    for (;;) {
      const parsed = LessonFormatSchema.safeParse(await ask("Format", current));
      if (parsed.success) return parsed.data;
      log(c.red(`Use: ${LESSON_FORMATS.join(" | ")}`));
    }
  };

  try {
    log(rule(c.bold("devcoach setup")));

    log(`\n${c.bold("Step 1")} — Restore from backup`);
    const backupPath = await ask("Path to existing backup zip (Enter to skip)", "");
    if (backupPath) {
      if (!existsSync(backupPath)) {
        log(c.red(`File not found: ${backupPath}`));
        process.exit(1);
      }
      const result = db.withConnection((conn) =>
        db.restoreBackupZip(conn, readFileSync(backupPath)),
      );
      log(
        `${c.green("✓")} Restored: ${result.topics} topics, ${result.lessons} lessons${result.learning_state ? ", notebook" : ""}`,
      );
      log(c.green("Setup complete!"));
      return;
    }

    log(`\n${c.bold("Step 2")} — Build your knowledge profile`);
    const mode = (
      await ask("Mode: [a]utomatic (detect from files) / [m]anual (type your stack)", "a")
    ).toLowerCase();
    const topics: Record<string, number> = {};

    if (mode.startsWith("a")) {
      const git = detectGitContext();
      const cwd = git.folder ?? process.cwd();
      const scan = scanClaudeHistory();
      const detected = mergeStacks(detectStack(cwd), scan.detected_stack);
      const keys = Object.keys(detected).sort((a, b) => a.localeCompare(b));
      if (scan.scanned_projects > 0) {
        log(
          `\n${c.dim(`Scanned ${scan.scanned_projects} Claude Code project(s) from your history:`)}`,
        );
        for (const p of scan.projects.slice(0, 8)) {
          log(c.dim(`  ${p.name} — ${p.topics.join(", ") || "no stack signals"}`));
        }
      }
      if (keys.length) {
        log(`\n${c.dim(`Detected (history + ${c.cyan(cwd)}):`)}`);
        for (const topic of keys) {
          const defaultConf = detected[topic] ?? 5;
          const raw = await ask(
            `  ${c.cyan(topic)} (Enter=keep, 0-10=override, s=skip)`,
            String(defaultConf),
          );
          if (raw.toLowerCase() === "s") continue;
          const v = Number.parseInt(raw, 10);
          topics[topic] = Number.isNaN(v) ? defaultConf : Math.max(0, Math.min(10, v));
        }
      } else {
        log(c.dim("No technology files detected in current directory."));
      }
      const extra = await ask("\nAdd additional topics (comma-separated, or Enter to skip)", "");
      for (const t of extra
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean)) {
        topics[t] = await askInt(`  Confidence for ${c.cyan(t)}`, 5, 0, 10);
      }
    } else {
      log(c.dim("\nEnter topics: 'topic_id confidence' (e.g. python 7). Blank line when done."));
      for (;;) {
        const entry = (await ask("Topic (Enter when done)", "")).trim();
        if (!entry) break;
        const parts = entry.split(/\s+/);
        const t = parts[0] ?? "";
        const v = Number.parseInt(parts[1] ?? "", 10);
        const conf = Number.isNaN(v) ? 5 : Math.max(0, Math.min(10, v));
        topics[t] = conf;
        log(`  ${c.green("+")} ${c.cyan(t)} → ${conf}`);
      }
    }

    const groups: Record<string, string[]> = {};
    if (Object.keys(topics).length) {
      log(`\n${c.bold("Step 3")} — Organise into groups`);
      const doGroups = (await ask("Organise topics into groups? [y/N]", "n")).toLowerCase();
      if (doGroups.startsWith("y")) {
        const existingGroups: string[] = [];
        for (const t of Object.keys(topics).sort((a, b) => a.localeCompare(b))) {
          const suggestion = existingGroups.length ? existingGroups.join(", ") : "(none yet)";
          const g = await ask(
            `  Group for ${c.cyan(t)}  existing: ${c.dim(suggestion)}  (Enter=Other)`,
            "",
          );
          if (g && g !== "Other") {
            const list = groups[g] ?? [];
            list.push(t);
            groups[g] = list;
            if (!existingGroups.includes(g)) existingGroups.push(g);
          }
        }
      }
    }

    log(`\n${c.bold("Step 4")} — Rate-limit settings`);
    // Enter keeps what is there: the defaults the first time, the user's own values after that.
    const current = db.withConnection((conn) => db.getSettings(conn));
    const askSetting = (msg: string, key: NumberSetting): Promise<number> => {
      const range = NUMBER_SETTINGS[key];
      return askInt(msg, current[key], range.min, range.max);
    };
    const maxPerDay = await askSetting("Max lessons per day", "max_per_day");
    const minGap = await askSetting("Min gap between lessons (minutes)", "min_gap_minutes");

    log(`\n${c.bold("Step 5")} — Lesson card`);
    log(c.dim("  quote-color  a quote, in devcoach's teal where your client can paint it"));
    log(c.dim("  boxed        a quote, in a closed teal frame where your client can paint it"));
    log(c.dim("  quote        the plain quote"));
    log(c.dim("  bands        two dash bands, the card of earlier versions"));
    const lessonFormat = await askLessonFormat(current.lesson_format);
    logLessonFormatPreview(lessonFormat);
    log(c.dim("\n  Change it later, with a preview of each: devcoach set lesson_format"));

    const profile = db.withConnection((conn) => {
      conn.exec(
        "DELETE FROM knowledge; DELETE FROM knowledge_groups; DELETE FROM knowledge_group_names;",
      );
      for (const [t, conf] of Object.entries(topics)) db.upsertKnowledge(conn, t, conf);
      for (const [g, ts] of Object.entries(groups))
        for (const t of ts) db.assignTopicToGroup(conn, t, g);
      db.setSetting(conn, "max_per_day", String(maxPerDay));
      db.setSetting(conn, "min_gap_minutes", String(minGap));
      db.setSetting(conn, "lesson_format", lessonFormat);
      return coach.getProfile(conn);
    });

    log(renderProfileTable(profile, "Knowledge Profile"));
    log(`\n${c.green("Setup complete!")} ${Object.keys(topics).length} topics saved.`);
  } catch (err) {
    // The wizard saves once, after the last question: leaving any question leaves no trace.
    orCancelled(err, "Setup cancelled: nothing was saved.");
  } finally {
    rl.close();
  }
}

// ── Hooks ────────────────────────────────────────────────────────────────────
// The hooks as processes live in ./hooks (a lean chunk loaded by src/bin.ts without
// the full CLI bundle) and what they decide in ../api/hooks; imported here for Commander
// registration, re-exported for the tests and for API stability.
import { cmdLessonReady, cmdOnboardHook, cmdPromptHook, cmdStopHook } from "./hooks";

export { buildLessonCue, type HookPayload, parseHookPayload } from "../api/hooks";
export { cmdLessonReady, cmdOnboardHook, cmdPromptHook, cmdStopHook };

// ── Welcome ──────────────────────────────────────────────────────────────────

function printWelcome(): void {
  const commands: [string, string][] = [
    ["mcp", "Start the MCP server (stdio) for Claude Code / Claude Desktop"],
    ["ui [--port N] [--open|--stop]", "Launch the web dashboard  (default port: 7860)"],
    ["setup", "First-run wizard: import backup or build your knowledge profile"],
    ["install", "Register MCP server + hooks + skill (Claude default; --gemini/--codex beta)"],
    [
      "uninstall",
      "Remove the MCP server, hooks and skill (--all: every agent; --data: wipe ~/.devcoach)",
    ],
    ["onboard-hook", "Claude Code Stop hook: cue onboarding when no profile exists"],
    ["lesson-ready", "Claude Code Stop hook: cue a lesson when one is due"],
    ["doctor", "Diagnose the agent wiring — explains why a lesson would(n't) fire"],
    ["profile", "Show the knowledge map"],
    ["stats", "Coaching statistics and rate-limit status"],
    ["settings / set", "Show / update settings (max_per_day | min_gap_minutes)"],
    ["lessons / lesson", "List past lessons / show one in detail"],
    ["courses / course", "List your courses / show one with its steps"],
    ["star / unstar / delete", "Manage a lesson"],
    ["feedback <id>", "Record know / understood / dont_know feedback"],
    ["share / import", "Hand a lesson to a teammate / add a shared lesson to your log"],
    ["knowledge-add / -remove", "Add / remove a topic"],
    ["group-add / -remove / -assign", "Manage knowledge groups"],
    ["backup / restore", "Export / import a full backup zip"],
  ];
  log(`\n${c.bold(`devcoach ${c.dim(`v${VERSION}`)}`)}`);
  for (const [cmd, desc] of commands)
    log(`  ${c.cyan(`devcoach ${cmd}`.padEnd(32))} ${c.dim(desc)}`);
  log(
    `\n${c.dim("Run")} ${c.bold("devcoach <command> --help")} ${c.dim("for per-command options.")}\n`,
  );
  const hint = skillHint();
  if (hint) log(`${hint}\n`);
}

// ── Dispatch (Commander) ─────────────────────────────────────────────────────

function str(v: string | undefined): string | null {
  return v ?? null;
}

interface LessonsCliOpts {
  period?: string;
  category?: string;
  project?: string;
  repository?: string;
  branch?: string;
  commit?: string;
  starred?: boolean;
  imported?: boolean;
  from?: string;
  feedback?: string;
  level?: string;
  dateFrom?: string;
  dateTo?: string;
  sort?: string;
  order?: string;
}

function buildProgram(): Command {
  const program = new Command();
  // exitOverride before adding subcommands so they inherit it — every parse/help/version
  // path then throws to runCli's catch instead of calling process.exit directly.
  program.exitOverride();
  program
    .name("devcoach")
    .description("devcoach — learn from the code your AI writes")
    .version(`devcoach ${VERSION}`, "-v, --version", "output the version number")
    .allowExcessArguments(false)
    .showHelpAfterError("(add --help for usage)")
    // Default action when no subcommand is given: branded welcome screen.
    .action(() => printWelcome());

  // The MCP server (SDK + zod schemas) and the web UI (Hono + views) are the two heavy
  // corners of the bundle — loaded on demand so plain CLI commands never parse them.
  program
    .command("mcp")
    .description("Start the MCP server (stdio transport)")
    .action(async () => {
      const { runStdio } = await import("../mcp/server");
      await runStdio();
    });

  program.command("profile").description("Show the knowledge map").action(cmdProfile);

  program
    .command("lessons")
    .description("List past lessons")
    .option("--period <period>", "today | week | month | year | all", "all")
    .option("--category <category>", "Filter by category tag")
    .option("--project <project>", "Filter by project (fuzzy)")
    .option("--repository <repository>", "Filter by repository (fuzzy)")
    .option("--branch <branch>", "Filter by branch (fuzzy)")
    .option("--commit <commit>", "Filter by commit hash prefix (fuzzy)")
    .option("--starred", "Show only starred lessons")
    .option("--imported", "Show only lessons shared with you")
    .option("--from <name>", "Show only lessons shared by this person")
    .option("--feedback <feedback>", "know | understood | dont_know | none")
    .option("--level <level>", "junior | mid | senior")
    .option("--date-from <date>", "Show lessons on or after this local date (YYYY-MM-DD[THH:MM])")
    .option("--date-to <date>", "Show lessons on or before this local date (YYYY-MM-DD[THH:MM])")
    .option("--sort <column>", "timestamp | level | topic_id | title | feedback", "timestamp")
    .option("--order <order>", "asc | desc", "desc")
    .action((opts: LessonsCliOpts) =>
      cmdLessons({
        period: opts.period ?? "all",
        category: str(opts.category),
        project: str(opts.project),
        repository: str(opts.repository),
        branch: str(opts.branch),
        commit: str(opts.commit),
        starred: Boolean(opts.starred),
        imported: Boolean(opts.imported),
        sharedBy: str(opts.from),
        feedback: str(opts.feedback),
        level: str(opts.level),
        dateFrom: str(opts.dateFrom),
        dateTo: str(opts.dateTo),
        sort: opts.sort ?? "timestamp",
        order: opts.order ?? "desc",
      }),
    );

  program
    .command("lesson")
    .description("Show a single lesson in detail")
    .argument("<id>", "Lesson ID")
    .action((id: string) => cmdLesson(id));

  program
    .command("courses")
    .description("List your step-by-step courses")
    .action(() => cmdCourses());

  program
    .command("course")
    .description("Show a course: steps, progress, document path")
    .argument("<id>", "Course ID")
    .option("--resume", "Take an abandoned course up again where you left it, then show it")
    .action((id: string, opts: { resume?: boolean }) => cmdCourse(id, opts));

  program
    .command("star")
    .description("Mark a lesson as starred")
    .argument("<id>", "Lesson ID")
    .action((id: string) => cmdStar(id, true));

  program
    .command("unstar")
    .description("Remove the starred mark from a lesson")
    .argument("<id>", "Lesson ID")
    .action((id: string) => cmdStar(id, false));

  program
    .command("delete")
    .description("Permanently delete a lesson")
    .argument("<id>", "Lesson ID")
    .action((id: string) => cmdDelete(id));

  program
    .command("feedback")
    .description("Record your answer under a lesson: know / understood / dont_know")
    .argument("<id>", "Lesson ID")
    .argument("<value>", "know | understood | dont_know | clear")
    .action((id: string, value: string) => cmdFeedback(id, value));

  program
    .command("share")
    .description("Share a lesson: copyable text (default), --link, or a .devcoach.md file")
    .argument("[id]", "Lesson ID (or use --last)")
    .option("--last", "Share the most recent lesson")
    .option("--link", "Print the share link only")
    .option("--file [path]", "Write a .devcoach.md file (default: <lesson-id>.devcoach.md)")
    .option("--with-context", "Include project/branch/commit/task context (off by default)")
    .option("--by <name>", "Sender name (remembered as share_name when unset)")
    .option("--anonymous", "Share without a sender name")
    .option(
      "--course <id>",
      "Invite someone to a course instead: its title, topic, goal and starting lesson travel, never the course",
    )
    .option("--without-lesson", "With --course: leave out the lesson the course started from")
    .action((id: string | undefined, opts: ShareOpts) => cmdShare(id, opts));

  program
    .command("import")
    .description(
      "Import a shared lesson: a devcoach:lesson code, a share link, a URL, a .devcoach.md or " +
        "lessons .json file, - for stdin — or the clipboard when omitted. A course invitation " +
        "(devcoach:course code) stores the lesson it starts from, when it has one",
    )
    .argument("[source]", "Code, link, URL, file path, or - (stdin); omit to read the clipboard")
    .action((source: string | undefined) => cmdImport(source));

  program.command("settings").description("Show current settings").action(cmdSettings);

  program
    .command("stats")
    .description("Coaching statistics and rate-limit status")
    .action(cmdStats);

  program
    .command("set")
    .description(
      "Update a setting: max_per_day | min_gap_minutes | nudge_every | nudge_scope | " +
        "nudge_in_course | lesson_format | language | share_name. Lesson cues: nudge off | nudge on",
    )
    .argument("<key>", "Setting key")
    .argument("[value]", "New value (lesson_format without one opens a picker with previews)")
    .action((key: string, value: string | undefined) => cmdSetOrPick(key, value));

  program
    .command("knowledge-add")
    .description("Add or update a topic in the knowledge map")
    .argument("<topic>", "Topic ID")
    .option("--confidence <n>", "Initial confidence 0-10", "5")
    .option("--group <group>", "Assign to a named group")
    .action((topic: string, opts: { confidence?: string; group?: string }) =>
      cmdKnowledgeAdd(
        topic,
        Math.max(0, Math.min(10, Number.parseInt(opts.confidence ?? "5", 10) || 5)),
        str(opts.group),
      ),
    );

  program
    .command("knowledge-remove")
    .description("Remove a topic from the knowledge map")
    .argument("<topic>", "Topic ID")
    .action((topic: string) => cmdKnowledgeRemove(topic));

  program
    .command("group-add")
    .description("Register a new knowledge group")
    .argument("<name>", "Group name")
    .action((name: string) => cmdGroupAdd(name));

  program
    .command("group-remove")
    .description("Delete a knowledge group (topics move to Other)")
    .argument("<name>", "Group name")
    .action((name: string) => cmdGroupRemove(name));

  program
    .command("group-assign")
    .description("Move a topic to a group")
    .argument("<topic>", "Topic ID")
    .argument("<group>", "Group name (use 'Other' to ungroup)")
    .action((topic: string, group: string) => cmdGroupAssign(topic, group));

  program
    .command("backup")
    .description("Export a full backup (settings + knowledge + lessons) as zip")
    .argument("[file]", "Output zip path", "devcoach-backup.zip")
    .action((file: string) => cmdBackup(file));

  program
    .command("restore")
    .description("Restore from a backup zip file")
    .argument("<file>", "Path to backup zip")
    .action((file: string) => cmdRestore(file));

  program
    .command("install")
    .description(
      "Register the MCP server + hooks + skill in Claude Code / Claude Desktop " +
        "(default), Gemini CLI (--gemini, beta), or Codex CLI (--codex, beta). " +
        "--transport cli sets an agent up with no MCP server: it runs devcoach api in its shell",
    )
    .option("--claude-code", "Target Claude Code only")
    .option("--claude-desktop", "Target Claude Desktop only")
    .option("--gemini", "Target Google Gemini CLI (beta)")
    .option("--codex", "Target OpenAI Codex CLI (beta)")
    .addOption(
      new Option(
        "--transport <setup>",
        "How the agent reaches devcoach: mcp (a registered server) or cli (no server, it runs " +
          "devcoach api in its shell). Without it each agent keeps the setup it has (mcp at first)",
      ).choices([...TRANSPORTS]),
    )
    .option(
      "--allow-api",
      "CLI setup, Claude Code: add the permission rule for devcoach api without asking",
    )
    .option("--no-allow-api", "CLI setup, Claude Code: do not add the rule, and do not ask")
    .option("--force", "Overwrite existing devcoach entry")
    .option("--skip-hook", "Register MCP server only — skip the hooks")
    .action(
      (opts: {
        claudeCode?: boolean;
        claudeDesktop?: boolean;
        gemini?: boolean;
        codex?: boolean;
        transport?: Transport;
        allowApi?: boolean;
        force?: boolean;
        skipHook?: boolean;
      }) =>
        cmdInstall({
          claudeCode: Boolean(opts.claudeCode),
          claudeDesktop: Boolean(opts.claudeDesktop),
          gemini: Boolean(opts.gemini),
          codex: Boolean(opts.codex),
          transport: opts.transport ?? null,
          allowApi: opts.allowApi ?? null,
          force: Boolean(opts.force),
          skipHook: Boolean(opts.skipHook),
        }),
    );

  program
    .command("uninstall")
    .description(
      "Remove devcoach's MCP server, hooks and skill from Claude Code / Claude Desktop " +
        "(default), Gemini CLI (--gemini), Codex CLI (--codex) or every agent (--all). " +
        "Coaching data is kept unless --data is given. Run it before brew/npm uninstall.",
    )
    .option("--claude-code", "Target Claude Code only")
    .option("--claude-desktop", "Target Claude Desktop only")
    .option("--gemini", "Also remove from Google Gemini CLI (beta)")
    .option("--codex", "Also remove from OpenAI Codex CLI (beta)")
    .option("--all", "Every agent: Claude Code, Claude Desktop, Gemini CLI, Codex CLI")
    .option("--data", "Also delete ~/.devcoach (lessons, profile, notebook) — asks first")
    .option("--yes", "Do not ask before deleting the data (with --data)")
    .action(
      async (opts: {
        claudeCode?: boolean;
        claudeDesktop?: boolean;
        gemini?: boolean;
        codex?: boolean;
        all?: boolean;
        data?: boolean;
        yes?: boolean;
      }) =>
        cmdUninstall({
          claudeCode: Boolean(opts.claudeCode),
          claudeDesktop: Boolean(opts.claudeDesktop),
          gemini: Boolean(opts.gemini),
          codex: Boolean(opts.codex),
          all: Boolean(opts.all),
          data: Boolean(opts.data),
          yes: Boolean(opts.yes),
        }),
    );

  program
    .command("allow-api")
    .description(
      "CLI setup: let Claude Code run devcoach api without asking (one rule in its settings)",
    )
    .option("--remove", "Take the rule back")
    .action((opts: { remove?: boolean }) => cmdAllowApi({ remove: Boolean(opts.remove) }));

  program
    .command("doctor")
    .description("Diagnose the devcoach ⇄ agent wiring and the lesson pacing state")
    .action(runDoctor);

  program
    .command("ui")
    .description(
      "Launch the web dashboard (Ctrl+C stops it gracefully; --stop stops a running one)",
    )
    .option("--port <port>", "Port", "7860")
    .option("-o, --open", "Open the dashboard in your default browser")
    .option("--stop", "Stop the dashboard running on --port (e.g. one started by your agent)")
    .action(async (opts: { port?: string; open?: boolean; stop?: boolean }) => {
      const port = Number.parseInt(opts.port ?? "7860", 10) || 7860;
      const { explainNotStopped, startUi, stopUi } = await import("../web/app");
      if (opts.stop) {
        log(
          (await stopUi(port))
            ? c.green(`✓ devcoach UI on port ${port} stopped`)
            : c.yellow(await explainNotStopped(port)),
        );
        return;
      }
      startUi(port, {
        onReady: (url) => {
          if (opts.open) openInBrowser(url);
        },
        onListenError: (failure) => {
          console.error(failure.message);
          // The port belongs to a running dashboard: --open still means "show me the dashboard".
          if (opts.open && failure.existingUrl) openInBrowser(failure.existingUrl);
          process.exit(failure.exitCode);
        },
      });
    });

  program
    .command("setup")
    .description("First-run wizard: import backup or build your knowledge profile")
    .action(cmdSetup);

  // What an agent's shell calls in the full-CLI setup. src/bin.ts hands `api` to ./api before
  // Commander ever loads; this entry is why `devcoach --help` lists it, and it passes every
  // word through untouched (./api reads its own flags, and answers its own --help).
  program
    .command("api")
    .description(
      "Run one coaching operation and print its answer as JSON: what an agent calls from " +
        "its shell when no MCP server is set up (devcoach api --help)",
    )
    .argument("[arguments...]", "<operation> [<json-arguments> | -], or --json [<operation>]")
    .helpOption(false)
    .allowUnknownOption()
    .action(async (_given: string[], _opts: unknown, command: Command) => {
      const { runApi } = await import("./api");
      await runApi(command.args);
    });

  // Hooks — hidden from help; exit 0 always (silent, or a JSON directive on stdout).
  // Wrapped in arrows: Commander passes (options, command) to actions, which would
  // otherwise clobber the HookPayload default parameter.
  program
    .command("stop-hook", { hidden: true })
    .description("Claude Code Stop hook: onboarding check + lesson cue in one spawn")
    .action(() => cmdStopHook());
  program
    .command("prompt-hook", { hidden: true })
    .description("Claude Code UserPromptSubmit hook: prime the model when a lesson is due")
    .action(() => cmdPromptHook());
  program
    .command("gemini-stop-hook", { hidden: true })
    .description("Gemini CLI AfterAgent hook: onboarding check + lesson cue in one spawn")
    .action(() => cmdStopHook(undefined, "gemini"));
  program
    .command("gemini-prompt-hook", { hidden: true })
    .description("Gemini CLI BeforeAgent hook: prime the model when a lesson is due")
    .action(() => cmdPromptHook(undefined, "gemini"));
  program
    .command("codex-stop-hook", { hidden: true })
    .description("Codex CLI Stop hook: onboarding check + lesson cue in one spawn")
    .action(() => cmdStopHook(undefined, "codex"));
  program
    .command("codex-prompt-hook", { hidden: true })
    .description("Codex CLI UserPromptSubmit hook: prime the model when a lesson is due")
    .action(() => cmdPromptHook(undefined, "codex"));
  program
    .command("onboard-hook", { hidden: true })
    .description("Claude Code Stop hook: cue onboarding (legacy two-entry layout)")
    .action(() => cmdOnboardHook());
  program
    .command("lesson-ready", { hidden: true })
    .description("Claude Code Stop hook: signal a lesson is due (legacy two-entry layout)")
    .action(() => cmdLessonReady());

  return program;
}

/**
 * The user left a question with Ctrl+C or Ctrl+D. The cursor is still on the question's line:
 * end it, say what the stop left behind, and exit the way an interrupted command does.
 */
function stopCancelled(note: string): never {
  process.stdout.write("\n");
  console.error(c.yellow(note));
  process.exit(INTERRUPTED);
}

export async function runCli(): Promise<void> {
  const program = buildProgram();
  try {
    await program.parseAsync(process.argv);
  } catch (err) {
    const cancelled = cancellationNote(err);
    if (cancelled !== null) stopCancelled(cancelled);
    const code = (err as { code?: string }).code ?? "";
    // Only Commander's own errors are handled here. Anything else (a real handler error, or a
    // handler that already called process.exit) propagates untouched.
    if (!code.startsWith("commander.")) throw err;
    // Help/version are not errors — Commander already wrote the output; exit cleanly.
    if (
      code === "commander.helpDisplayed" ||
      code === "commander.help" ||
      code === "commander.version"
    ) {
      return;
    }
    // Parse/usage errors: Commander already printed a friendly message; exit 2.
    process.exit(2);
  }
}
