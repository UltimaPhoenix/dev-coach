// SQLite schema, migrations, and pure query helpers (node:sqlite).
// Uses Node's embedded node:sqlite (DatabaseSync, synchronous) so the port maps 1:1 onto the
// Python sqlite3 code. The schema MUST stay byte-identical with db.py — both runtimes share
// ~/.devcoach/coaching.db (idempotent CREATE TABLE IF NOT EXISTS / INSERT OR IGNORE).
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { VERSION } from "../version";
import { fillHighlighter, stripHighlighter } from "./highlighter";

// Load node:sqlite via createRequire so the bundler can't rewrite the "node:" specifier
// (esbuild's builtin list predates node:sqlite and emits a bare, unresolvable "sqlite" import).
const { DatabaseSync: DatabaseSyncImpl } = createRequire(import.meta.url)(
  "node:sqlite",
) as typeof import("node:sqlite");

import {
  type Course,
  CourseSchema,
  type CourseStep,
  CourseStepSchema,
  formatIsoZ,
  type KnowledgeEntry,
  type KnowledgeGroup,
  type Lesson,
  NUMBER_SETTINGS,
  type NudgeScope,
  parseLanguage,
  parseLesson,
  parseLessonFormat,
  type Settings,
  storedNumber,
  type UiHome,
  type UiTheme,
} from "./models";
import { lastLocalDays, rangeEnd, rangeStart } from "./time";

// ── Constants ────────────────────────────────────────────────────────────────

// DEVCOACH_DIR env override: test/e2e sandboxing only — the documented exception to
// the "paths always derive from os.homedir()" rule.
export const DEVCOACH_DIR = process.env.DEVCOACH_DIR ?? join(homedir(), ".devcoach");
export const DB_PATH = join(DEVCOACH_DIR, "coaching.db");
export const LEARNING_STATE_PATH = join(DEVCOACH_DIR, "learning-state.md");
/** One directory per course, each holding the self-contained `index.html` the AI writes. */
export const COURSES_DIR = join(DEVCOACH_DIR, "courses");

const ZIP_SETTINGS = "settings.json";
const ZIP_LESSONS = "lessons.json";
const ZIP_KNOWLEDGE = "knowledge.json";
const ZIP_NOTEBOOK = "learning-state.md";
const ZIP_COURSES = "courses.json";
/** The one document each course keeps in its directory. */
export const COURSE_DOCUMENT_NAME = "index.html";
const ZIP_COURSE_DOC = new RegExp(
  `^courses/([a-z0-9-]+)/${COURSE_DOCUMENT_NAME.replace(".", "\\.")}$`,
);

export const DEFAULT_PROFILE: Record<string, number> = {
  engineering: 8,
  architecture: 8,
  patterns: 7,
  debugging: 8,
  node: 7,
  javascript: 7,
  typescript: 6,
  python: 4,
  django: 3,
  fastapi: 4,
  docker: 8,
  traefik: 7,
  coolify: 7,
  postgresql: 6,
  redis: 6,
  git: 7,
  ci_cd: 6,
  security: 5,
  performance: 6,
  testing: 5,
  linux: 7,
  networking: 6,
  react: 5,
  frontend: 5,
};

/** `share_name` is free text: at most this many characters, trimmed; empty means "not set". */
export const SHARE_NAME_MAX = 80;

/** The one normalisation every writer of `share_name` goes through (CLI, MCP, web, restore). */
export function normalizeShareName(raw: string): string {
  return raw.trim().slice(0, SHARE_NAME_MAX);
}

export const DEFAULT_SETTINGS: Record<string, string> = {
  max_per_day: String(NUMBER_SETTINGS.max_per_day.default),
  min_gap_minutes: String(NUMBER_SETTINGS.min_gap_minutes.default),
  ui_theme: "system",
  ui_home: "auto",
  nudge_every: String(NUMBER_SETTINGS.nudge_every.default),
  nudge_scope: "session",
  nudge_in_course: "continue",
  lesson_format: "quote-color",
  language: "auto",
  share_name: "",
};

/** Cap on how many session rows nudge_state keeps (pruned hard on every bump). */
export const MAX_NUDGE_SESSIONS = 50;

// ── Low-level helpers ────────────────────────────────────────────────────────

type SqlParam = string | number | bigint | Uint8Array | null;
type Row = Record<string, string | number | bigint | Uint8Array | null>;

function allRows(db: DatabaseSync, sql: string, ...params: SqlParam[]): Row[] {
  return db.prepare(sql).all(...params);
}
function getRow(db: DatabaseSync, sql: string, ...params: SqlParam[]): Row | undefined {
  return db.prepare(sql).get(...params);
}
function runSql(db: DatabaseSync, sql: string, ...params: SqlParam[]): number {
  return Number(db.prepare(sql).run(...params).changes);
}

// ── Connection ───────────────────────────────────────────────────────────────

export function getConnection(dbPath: string = DB_PATH, readOnly = false): DatabaseSync {
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSyncImpl(dbPath, { readOnly });
  // Two writers can collide (the MCP server plus a Stop hook from a concurrent
  // session); wait briefly instead of failing SQLITE_BUSY and dropping a cue.
  db.exec("PRAGMA busy_timeout = 3000");
  return db;
}

/**
 * Schema stamp for the fast path: when `PRAGMA user_version` already matches, the whole
 * DDL/seed batch is skipped (hooks run on every agent stop — one pragma read beats ~14
 * idempotent statements). Bump it whenever initSchema/migrate changes. The legacy Python
 * runtime ignores user_version, so stamping is safe on the shared DB.
 *
 * A stamp NEWER than ours means a newer devcoach upgraded the file (two channels share one
 * database: release plugin, beta plugin, Homebrew CLI). This build then opens it READ-ONLY —
 * never its DDL, never a downgraded stamp (an older build once re-stamped a v5 file as v3, and
 * the newer build re-ran a one-shot data migration on top). Reads keep working; every write
 * fails with `SchemaTooNewError`, which names both versions.
 */
export const SCHEMA_VERSION = 8;
/** The oldest release able to WRITE a database at SCHEMA_VERSION — bump with the schema. */
export const SCHEMA_MIN_APP_VERSION = "2.10.0";
const SCHEMA_APP_VERSION_KEY = "schema_app_version";
const SCHEMA_MIN_APP_VERSION_KEY = "schema_min_app_version";

/** How this connection relates to the file's schema (see `compatOf`). */
export interface SchemaCompat {
  /** The file was upgraded by a newer devcoach: this connection is read-only. */
  readOnly: true;
  dbSchema: number;
  appSchema: number;
  /** The devcoach version that last upgraded the schema, when the file recorded it. */
  upgradedBy: string | null;
  /** The oldest devcoach that can write this file, when the file recorded it. */
  minApp: string | null;
}

/** The one message every surface prints for a write refused on a newer database. */
export function readOnlyMessage(compat: SchemaCompat): string {
  const by = compat.upgradedBy ? `devcoach ${compat.upgradedBy}` : "a newer devcoach";
  const need = compat.minApp ? `devcoach ≥ ${compat.minApp}` : "a newer devcoach";
  return (
    `The coaching database was upgraded by ${by} (schema v${compat.dbSchema}); this is ` +
    `devcoach ${VERSION} (schema v${compat.appSchema}). Reads work; writes need ${need} — ` +
    "update this install, or use the newer channel."
  );
}

export class SchemaTooNewError extends Error {
  constructor(readonly compat: SchemaCompat) {
    super(readOnlyMessage(compat));
    this.name = "SchemaTooNewError";
  }
}

// Tagged per connection object, so the ~60 `(db: DatabaseSync) => T` call sites stay as they are.
const COMPAT = new WeakMap<object, SchemaCompat>();

/** Non-null when `db` was opened read-only because the file's schema is newer than this build. */
export function compatOf(db: DatabaseSync): SchemaCompat | null {
  return COMPAT.get(db) ?? null;
}

/** What the file says about its own schema (`initSchema` writes both rows on every upgrade). */
export function getSchemaMeta(db: DatabaseSync): {
  upgradedBy: string | null;
  minApp: string | null;
} {
  try {
    const rows = allRows(
      db,
      "SELECT key, value FROM settings WHERE key IN (?, ?)",
      SCHEMA_APP_VERSION_KEY,
      SCHEMA_MIN_APP_VERSION_KEY,
    );
    const get = (k: string) => (rows.find((r) => r.key === k)?.value as string | undefined) ?? null;
    return { upgradedBy: get(SCHEMA_APP_VERSION_KEY), minApp: get(SCHEMA_MIN_APP_VERSION_KEY) };
  } catch {
    return { upgradedBy: null, minApp: null };
  }
}

function readUserVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
  return Number(row?.user_version ?? 0);
}

/**
 * The file's schema without touching it: no migration, no creation (a missing file stays
 * missing — its absence is how the hooks know onboarding has not run). For diagnostics only;
 * never throws.
 */
export function peekSchema(dbPath: string = DB_PATH): {
  exists: boolean;
  schema: number | null;
  upgradedBy: string | null;
} {
  if (!existsSync(dbPath)) return { exists: false, schema: null, upgradedBy: null };
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSyncImpl(dbPath, { readOnly: true });
    return { exists: true, schema: readUserVersion(db), upgradedBy: getSchemaMeta(db).upgradedBy };
  } catch {
    return { exists: true, schema: null, upgradedBy: null };
  } finally {
    db?.close();
  }
}

export function getInitializedConnection(dbPath: string = DB_PATH): DatabaseSync {
  let db = getConnection(dbPath);
  const fromVersion = readUserVersion(db);
  if (fromVersion > SCHEMA_VERSION) {
    db.close();
    db = getConnection(dbPath, true);
    db.exec("PRAGMA query_only = 1"); // belt and braces on top of the read-only open
    COMPAT.set(db, {
      readOnly: true,
      dbSchema: fromVersion,
      appSchema: SCHEMA_VERSION,
      ...getSchemaMeta(db),
    });
    return db;
  }
  if (fromVersion < SCHEMA_VERSION) {
    initSchema(db, fromVersion);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
  }
  return db;
}

/** Run `fn` atomically: one IMMEDIATE transaction — a single lock/journal cycle. */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  const compat = compatOf(db);
  if (compat) throw new SchemaTooNewError(compat); // every transactional write, refused up front
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // connection unusable — the original error matters more
    }
    throw err;
  }
}

/** Open an initialized connection, run `fn`, and guarantee close (mirrors db.connection()). */
export function withConnection<T>(fn: (db: DatabaseSync) => T, dbPath: string = DB_PATH): T {
  const db = getInitializedConnection(dbPath);
  try {
    return fn(db);
  } catch (err) {
    // A non-transactional write on a read-only connection (setSetting, setStar, deletes…):
    // SQLite says "attempt to write a readonly database" — surface it as the versions message.
    const compat = compatOf(db);
    if (compat && !(err instanceof SchemaTooNewError) && /readonly database/i.test(String(err))) {
      throw new SchemaTooNewError(compat);
    }
    throw err;
  } finally {
    db.close();
  }
}

function tableExists(db: DatabaseSync, name: string): boolean {
  try {
    return (
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !==
      undefined
    );
  } catch {
    return false;
  }
}

// ── Schema init ──────────────────────────────────────────────────────────────

/** `fromVersion` is the stored `user_version` before this run (0 for a brand-new file). */
export function initSchema(db: DatabaseSync, fromVersion = 0): void {
  // Read before the DDL below creates it: the presence of `courses` proves a v5+ build already
  // upgraded this file, whatever an older build may have re-stamped since (see `migrate`).
  const upgradedBefore = tableExists(db, "courses");
  db.exec(`
    CREATE TABLE IF NOT EXISTS lessons (
        id                  TEXT PRIMARY KEY,
        timestamp           TEXT NOT NULL,
        topic_id            TEXT NOT NULL,
        categories          TEXT NOT NULL,
        title               TEXT NOT NULL,
        level               TEXT NOT NULL,
        summary             TEXT NOT NULL,
        body                TEXT,
        task_context        TEXT,
        project             TEXT,
        repository          TEXT,
        branch              TEXT,
        commit_hash         TEXT,
        folder              TEXT,
        feedback            TEXT,
        repository_platform TEXT,
        starred             INTEGER NOT NULL DEFAULT 0,
        imported            INTEGER NOT NULL DEFAULT 0,
        shared_by           TEXT
    );

    CREATE TABLE IF NOT EXISTS knowledge (
        topic       TEXT PRIMARY KEY,
        confidence  INTEGER NOT NULL DEFAULT 5,
        updated_at  TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS knowledge_group_names (
        group_name TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS knowledge_groups (
        group_name TEXT NOT NULL,
        topic      TEXT NOT NULL,
        PRIMARY KEY (group_name, topic)
    );

    -- Courses (v5): the index of ~/.devcoach/courses/<id>/index.html — one rich document per
    -- course, steps are its sections. prerequisites = JSON [{concept, known}] from the Q&A.
    CREATE TABLE IF NOT EXISTS courses (
        id            TEXT PRIMARY KEY,
        lesson_id     TEXT,
        topic_id      TEXT NOT NULL,
        title         TEXT NOT NULL,
        goal          TEXT,
        prerequisites TEXT NOT NULL DEFAULT '[]',
        status        TEXT NOT NULL DEFAULT 'active',
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL,
        completed_at  TEXT
    );

    CREATE TABLE IF NOT EXISTS course_steps (
        course_id  TEXT NOT NULL,
        position   INTEGER NOT NULL,
        title      TEXT NOT NULL,
        kind       TEXT NOT NULL,
        anchor     TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'todo',
        done_at    TEXT,
        PRIMARY KEY (course_id, position)
    );

    -- One-shot data migrations, by name: a stamp downgraded by an older build must never
    -- make a newer one repeat them (v6; runtime metadata, not backed up).
    CREATE TABLE IF NOT EXISTS schema_migrations (
        name       TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_courses_lesson_id ON courses (lesson_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_course_steps_anchor ON course_steps (course_id, anchor);

    -- Runtime-only: per-session interaction counter for lesson-cue pacing.
    -- Never exported/imported (backup carries config, not this state).
    -- asked=1 (v7) between a prime or a cue addressed to THIS session and its resolution.
    CREATE TABLE IF NOT EXISTS nudge_state (
        session_id    TEXT PRIMARY KEY,
        interactions  INTEGER NOT NULL DEFAULT 0,
        updated_at    TEXT NOT NULL,
        asked         INTEGER NOT NULL DEFAULT 0
    );

    -- Runtime-only, single row: cue lifecycle. pending=1 between an emitted cue and
    -- its resolution (log_lesson or skip_lesson), arming a shorter retry threshold.
    CREATE TABLE IF NOT EXISTS cue_state (
        id               INTEGER PRIMARY KEY CHECK (id = 1),
        pending          INTEGER NOT NULL DEFAULT 0,
        last_cue_at      TEXT,
        last_skip_reason TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_lessons_timestamp ON lessons (timestamp);
    CREATE INDEX IF NOT EXISTS idx_lessons_starred_ts ON lessons (starred, timestamp);
    CREATE INDEX IF NOT EXISTS idx_lessons_feedback ON lessons (feedback);
    CREATE INDEX IF NOT EXISTS idx_lessons_topic_id ON lessons (topic_id);
  `);
  migrate(db, fromVersion, upgradedBefore);
  seedDefaults(db);
  // The handshake: which build upgraded the schema, and the oldest one that may write it.
  setSetting(db, SCHEMA_APP_VERSION_KEY, VERSION);
  setSetting(db, SCHEMA_MIN_APP_VERSION_KEY, SCHEMA_MIN_APP_VERSION);
}

const MIGRATION_V4_FEEDBACK = "v4-feedback-understood";
const MIGRATION_NUDGE_ZERO = "v8-nudge-every-zero-is-one";

function hasMigration(db: DatabaseSync, name: string): boolean {
  return db.prepare("SELECT 1 FROM schema_migrations WHERE name = ?").get(name) !== undefined;
}

function recordMigration(db: DatabaseSync, name: string): void {
  runSql(
    db,
    "INSERT OR IGNORE INTO schema_migrations (name, applied_at) VALUES (?, ?)",
    name,
    new Date().toISOString(),
  );
}

function migrate(db: DatabaseSync, fromVersion: number, upgradedBefore: boolean): void {
  for (const ddl of [
    "ALTER TABLE lessons ADD COLUMN body TEXT",
    "ALTER TABLE lessons ADD COLUMN imported INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE lessons ADD COLUMN shared_by TEXT",
    "ALTER TABLE nudge_state ADD COLUMN asked INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      db.exec(ddl);
    } catch {
      // column already exists
    }
  }
  // v4 — feedback grew a third answer. Under the old two-answer model "don't know" mostly meant
  // "new to me", which is now `understood`; `dont_know` is reserved for "couldn't follow" and
  // seeds courses. One-shot, by ledger: the stamp alone cannot be trusted, an older build
  // re-stamps a newer file with its own number. A file with no ledger row is genuinely pre-v4
  // only when its stamp says so AND no v5+ build has been here (`upgradedBefore`); otherwise
  // the rewrite already happened under the pre-ledger scheme and is recorded as done.
  if (!hasMigration(db, MIGRATION_V4_FEEDBACK)) {
    if (fromVersion < 4 && !upgradedBefore) {
      db.exec("UPDATE lessons SET feedback = 'understood' WHERE feedback = 'dont_know'");
    }
    recordMigration(db, MIGRATION_V4_FEEDBACK);
  }
  // v8 — `nudge_every` 0 used to mean "a cue on every reply", exactly like 1, and now means
  // off. Whoever had 0 keeps what they had: one rewrite to 1, by ledger (a 0 stored after it is
  // the user turning cues off). The schema number moves with it so that a build from before —
  // which would read the new 0 as "every reply" — opens the file read-only instead.
  if (!hasMigration(db, MIGRATION_NUDGE_ZERO)) {
    db.exec("UPDATE settings SET value = '1' WHERE key = 'nudge_every' AND TRIM(value) = '0'");
    recordMigration(db, MIGRATION_NUDGE_ZERO);
  }
}

function seedDefaults(db: DatabaseSync): void {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    runSql(db, "INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)", key, value);
  }
}

// ── Lessons ──────────────────────────────────────────────────────────────────

const INSERT_COLUMNS =
  "(id, timestamp, topic_id, categories, title, level, summary, body, " +
  "task_context, project, repository, branch, commit_hash, folder, " +
  "repository_platform, starred, feedback, imported, shared_by)";
const INSERT_PLACEHOLDERS = "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)";

function lessonInsertParams(lesson: Lesson): SqlParam[] {
  return [
    lesson.id,
    lesson.timestamp,
    lesson.topic_id,
    JSON.stringify(lesson.categories),
    lesson.title,
    lesson.level,
    lesson.summary,
    lesson.body,
    lesson.task_context,
    lesson.project,
    lesson.repository,
    lesson.branch,
    lesson.commit_hash,
    lesson.folder,
    lesson.repository_platform,
    lesson.starred ? 1 : 0,
    lesson.feedback,
    lesson.imported ? 1 : 0,
    lesson.shared_by,
  ];
}

export function insertLesson(db: DatabaseSync, lesson: Lesson): void {
  runSql(
    db,
    `INSERT OR REPLACE INTO lessons ${INSERT_COLUMNS} VALUES ${INSERT_PLACEHOLDERS}`,
    ...lessonInsertParams(lesson),
  );
}

/** Insert unless a lesson with the same id exists (never overwrites); true when inserted. */
export function insertLessonIfAbsent(db: DatabaseSync, lesson: Lesson): boolean {
  const changes = runSql(
    db,
    `INSERT OR IGNORE INTO lessons ${INSERT_COLUMNS} VALUES ${INSERT_PLACEHOLDERS}`,
    ...lessonInsertParams(lesson),
  );
  return changes > 0;
}

export interface LessonFilters {
  period?: string | null;
  category?: string | null;
  level?: string | null;
  project?: string | null;
  repository?: string | null;
  branch?: string | null;
  commit?: string | null;
  starred?: boolean | null;
  search?: string | null;
  feedback?: string | null;
  date_from?: string | null;
  date_to?: string | null;
  /** true = only lessons shared to you, false = only your own. */
  imported?: boolean | null;
  /** Exact sender name of a shared lesson (implies imported). */
  shared_by?: string | null;
}

type AddClause = (clause: string, ...vals: SqlParam[]) => void;

// Substring (LIKE '%…%') filters that share the same shape: [filter key, column].
const LIKE_COLUMNS: [keyof LessonFilters, string][] = [
  ["project", "project"],
  ["repository", "repository"],
  ["branch", "branch"],
  ["commit", "commit_hash"],
];

// The bounds are UTC instants in the stored shape, so SQL compares like with like; a date alone
// is a local calendar day (see core/time). An unreadable bound filters nothing.
function addDateRange(f: LessonFilters, add: AddClause): void {
  if (f.date_from == null && f.date_to == null) {
    const cutoff = periodToCutoff(f.period ?? null);
    if (cutoff != null) add("timestamp >= ?", cutoff);
    return;
  }
  const start = f.date_from == null ? null : rangeStart(f.date_from);
  const end = f.date_to == null ? null : rangeEnd(f.date_to);
  if (start != null) add("timestamp >= ?", start);
  if (end != null) add("timestamp < ?", end);
}

function lessonWhere(f: LessonFilters): { where: string; params: SqlParam[] } {
  const conditions: string[] = [];
  const params: SqlParam[] = [];
  const add: AddClause = (clause, ...vals) => {
    conditions.push(clause);
    params.push(...vals);
  };

  addDateRange(f, add);

  if (f.category != null) add(`categories LIKE ?`, `%"${f.category}"%`);
  if (f.level != null) add("level = ?", f.level);
  for (const [key, col] of LIKE_COLUMNS) {
    const v = f[key];
    if (v != null) add(`${col} LIKE ?`, `%${v}%`);
  }
  if (f.starred != null) add("starred = ?", f.starred ? 1 : 0);
  if (f.imported != null) add("imported = ?", f.imported ? 1 : 0);
  if (f.shared_by != null) add("imported = 1 AND shared_by = ?", f.shared_by);
  if (f.search != null) {
    // Every word must match somewhere ("node error" finds a lesson titled "In Node, 'error' is
    // an event…"), not the literal phrase.
    for (const word of f.search.split(/\s+/).filter(Boolean)) {
      const like = `%${word}%`;
      add(
        "(title LIKE ? OR topic_id LIKE ? OR summary LIKE ? OR body LIKE ? OR shared_by LIKE ?)",
        like,
        like,
        like,
        like,
        like,
      );
    }
  }
  if (f.feedback === "none") add("feedback IS NULL");
  else if (f.feedback != null) add("feedback = ?", f.feedback);

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return { where, params };
}

export function countFilteredLessons(db: DatabaseSync, f: LessonFilters = {}): number {
  const { where, params } = lessonWhere(f);
  const r = getRow(db, `SELECT COUNT(*) AS n FROM lessons ${where}`, ...params);
  return Number(r?.n ?? 0);
}

const SORT_COLUMNS = new Set(["timestamp", "level", "topic_id", "title", "feedback"]);
const METADATA_COLUMNS = new Set([
  "project",
  "repository",
  "branch",
  "commit_hash",
  "repository_platform",
]);

export interface GetLessonsOptions extends LessonFilters {
  sort?: string;
  order?: string;
  page?: number | null;
  per_page?: number;
}

export function getLessons(db: DatabaseSync, opts: GetLessonsOptions = {}): Lesson[] {
  const { where, params } = lessonWhere(opts);
  const col = opts.sort && SORT_COLUMNS.has(opts.sort) ? opts.sort : "timestamp";
  const direction = (opts.order ?? "desc").toLowerCase() === "asc" ? "ASC" : "DESC";
  let query = `SELECT * FROM lessons ${where} ORDER BY ${col} ${direction}`;
  const queryParams = [...params];
  if (opts.page != null) {
    const perPage = opts.per_page ?? 25;
    query += " LIMIT ? OFFSET ?";
    queryParams.push(perPage, (opts.page - 1) * perPage);
  }
  return allRows(db, query, ...queryParams).map(rowToLesson);
}

export function deleteLesson(db: DatabaseSync, lessonId: string): boolean {
  return runSql(db, "DELETE FROM lessons WHERE id = ?", lessonId) > 0;
}

/** Batch delete (the dashboard's Select mode). Unknown ids are ignored; returns the count removed. */
export function deleteLessons(db: DatabaseSync, ids: string[]): number {
  if (ids.length === 0) return 0;
  const marks = ids.map(() => "?").join(", ");
  return runSql(db, `DELETE FROM lessons WHERE id IN (${marks})`, ...ids);
}

export function setStar(db: DatabaseSync, lessonId: string, starred: boolean): boolean {
  return runSql(db, "UPDATE lessons SET starred = ? WHERE id = ?", starred ? 1 : 0, lessonId) > 0;
}

export function setFeedback(
  db: DatabaseSync,
  lessonId: string,
  feedback: string | null,
): string | null {
  runSql(db, "UPDATE lessons SET feedback = ? WHERE id = ?", feedback || null, lessonId);
  const r = getRow(db, "SELECT topic_id FROM lessons WHERE id = ?", lessonId);
  return r ? (r.topic_id as string) : null;
}

export function exportLessons(db: DatabaseSync): Lesson[] {
  return allRows(db, "SELECT * FROM lessons ORDER BY timestamp DESC").map(rowToLesson);
}

export function importLessons(
  db: DatabaseSync,
  records: unknown[],
): { inserted: number; duplicated: number; invalid: number } {
  let inserted = 0;
  let duplicated = 0;
  let invalid = 0;
  for (const r of records) {
    let lesson: Lesson;
    try {
      lesson = parseLesson(r);
    } catch {
      invalid += 1;
      continue;
    }
    if (insertLessonIfAbsent(db, lesson)) inserted += 1;
    else duplicated += 1;
  }
  return { inserted, duplicated, invalid };
}

export function getDistinctColumn(db: DatabaseSync, column: string): string[] {
  if (!METADATA_COLUMNS.has(column))
    throw new Error(`Column not allowed: ${JSON.stringify(column)}`);
  const rows = allRows(
    db,
    `SELECT DISTINCT ${column} FROM lessons WHERE ${column} IS NOT NULL ORDER BY ${column}`,
  );
  return rows.map((r) => r[column] as string);
}

/** Every sender who shared a lesson with you, for the dashboard's "from <name>" filter. */
export function listSharedBy(db: DatabaseSync): string[] {
  return allRows(
    db,
    "SELECT DISTINCT shared_by FROM lessons WHERE imported = 1 AND shared_by IS NOT NULL ORDER BY shared_by",
  ).map((r) => r.shared_by as string);
}

export function getLessonById(db: DatabaseSync, lessonId: string): Lesson | null {
  const r = getRow(db, "SELECT * FROM lessons WHERE id = ?", lessonId);
  return r ? rowToLesson(r) : null;
}

export function getAllCategories(db: DatabaseSync): string[] {
  const rows = allRows(
    db,
    "SELECT DISTINCT value FROM lessons, json_each(lessons.categories) ORDER BY value",
  );
  return rows.map((r) => r.value as string);
}

export function getTaughtTopicIds(db: DatabaseSync): string[] {
  return allRows(db, "SELECT DISTINCT topic_id FROM lessons").map((r) => r.topic_id as string);
}

// Pacing counters look at OWN lessons only: a lesson someone shared with you must not eat your
// daily budget or trip the min-gap (imported = 1 rows are excluded here, but still count as taught).
export function countLessonsSince(db: DatabaseSync, since: string): number {
  const r = getRow(
    db,
    "SELECT COUNT(*) AS n FROM lessons WHERE timestamp >= ? AND imported = 0",
    since,
  );
  return Number(r?.n ?? 0);
}

export function getLastLessonTimestamp(db: DatabaseSync): string | null {
  const r = getRow(
    db,
    "SELECT timestamp FROM lessons WHERE imported = 0 ORDER BY timestamp DESC LIMIT 1",
  );
  return r ? (r.timestamp as string) : null;
}

// ── Knowledge ────────────────────────────────────────────────────────────────

export function getAllKnowledge(db: DatabaseSync): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of allRows(db, "SELECT topic, confidence FROM knowledge")) {
    out[r.topic as string] = Number(r.confidence);
  }
  return out;
}

export function getKnowledgeEntries(db: DatabaseSync): KnowledgeEntry[] {
  return allRows(db, "SELECT topic, confidence FROM knowledge ORDER BY topic").map((r) => ({
    topic: r.topic as string,
    confidence: Number(r.confidence),
  }));
}

export function getKnowledgeGroupList(db: DatabaseSync): KnowledgeGroup[] {
  const names = allRows(db, "SELECT group_name FROM knowledge_group_names ORDER BY group_name").map(
    (r) => r.group_name as string,
  );
  const assignments = new Map<string, string[]>();
  for (const r of allRows(
    db,
    "SELECT group_name, topic FROM knowledge_groups ORDER BY group_name, topic",
  )) {
    const g = r.group_name as string;
    const list = assignments.get(g) ?? [];
    list.push(r.topic as string);
    assignments.set(g, list);
  }
  return names.map((n) => ({ name: n, topics: assignments.get(n) ?? [] }));
}

export function upsertKnowledge(db: DatabaseSync, topic: string, confidence: number): void {
  const clamped = Math.max(0, Math.min(10, confidence));
  const now = new Date().toISOString();
  runSql(
    db,
    `INSERT INTO knowledge (topic, confidence, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(topic) DO UPDATE SET confidence = excluded.confidence, updated_at = excluded.updated_at`,
    topic,
    clamped,
    now,
  );
}

export function deleteKnowledge(db: DatabaseSync, topic: string): boolean {
  const changes = runSql(db, "DELETE FROM knowledge WHERE topic = ?", topic);
  runSql(db, "DELETE FROM knowledge_groups WHERE topic = ?", topic);
  return changes > 0;
}

// ── Knowledge groups ─────────────────────────────────────────────────────────

export function getKnowledgeGroups(db: DatabaseSync): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const g of getKnowledgeGroupList(db)) out[g.name] = g.topics;
  return out;
}

export function addGroup(db: DatabaseSync, groupName: string): boolean {
  const name = groupName.trim();
  if (!name) throw new Error("Group name must not be empty");
  return (
    runSql(db, "INSERT OR IGNORE INTO knowledge_group_names (group_name) VALUES (?)", name) > 0
  );
}

export function deleteGroup(db: DatabaseSync, groupName: string): boolean {
  runSql(db, "DELETE FROM knowledge_groups WHERE group_name = ?", groupName);
  return runSql(db, "DELETE FROM knowledge_group_names WHERE group_name = ?", groupName) > 0;
}

export function assignTopicToGroup(db: DatabaseSync, topic: string, groupName: string): void {
  runSql(db, "INSERT OR IGNORE INTO knowledge_group_names (group_name) VALUES (?)", groupName);
  runSql(db, "DELETE FROM knowledge_groups WHERE topic = ?", topic);
  runSql(
    db,
    "INSERT OR IGNORE INTO knowledge_groups (group_name, topic) VALUES (?, ?)",
    groupName,
    topic,
  );
}

export function unassignTopicFromGroup(db: DatabaseSync, topic: string): void {
  runSql(db, "DELETE FROM knowledge_groups WHERE topic = ?", topic);
}

// ── Settings ─────────────────────────────────────────────────────────────────

/** The gap in minutes; a database from before `min_gap_minutes` holds it in hours. */
function storedGap(minutes: string | undefined, hours: string | undefined): number {
  const fallback = NUMBER_SETTINGS.min_gap_minutes.default;
  if (minutes === undefined && hours !== undefined) return storedNumber(hours, fallback / 60) * 60;
  return storedNumber(minutes, fallback);
}

export function getSettings(db: DatabaseSync): Settings {
  const data: Record<string, string> = {};
  for (const r of allRows(db, "SELECT key, value FROM settings")) {
    data[r.key as string] = r.value as string;
  }
  const rawTheme = data.ui_theme ?? "system";
  const theme: UiTheme =
    rawTheme === "dark" || rawTheme === "light" || rawTheme === "system" ? rawTheme : "system";
  const rawHome = data.ui_home ?? "auto";
  const home: UiHome =
    rawHome === "lessons" || rawHome === "knowledge" || rawHome === "auto" ? rawHome : "auto";
  const nudgeScope: NudgeScope = data.nudge_scope === "global" ? "global" : "session";
  return {
    max_per_day: storedNumber(data.max_per_day, NUMBER_SETTINGS.max_per_day.default),
    min_gap_minutes: storedGap(data.min_gap_minutes, data.min_hours_between),
    ui_theme: theme,
    ui_home: home,
    nudge_every: storedNumber(data.nudge_every, NUMBER_SETTINGS.nudge_every.default),
    nudge_scope: nudgeScope,
    nudge_in_course: data.nudge_in_course === "pause" ? "pause" : "continue",
    lesson_format: parseLessonFormat(data.lesson_format),
    language: parseLanguage(data.language),
    share_name: data.share_name?.trim() || null,
  };
}

export function setSetting(db: DatabaseSync, key: string, value: string): void {
  runSql(
    db,
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

// ── Nudge state (runtime lesson-cue pacing; not exported) ──────────────────────

/**
 * Increment the current session's interaction counter, prune to the most-recent
 * MAX_NUDGE_SESSIONS rows, and return the count for the gate: the session's own count
 * (`scope === "session"`) or the SUM across all sessions (`scope === "global"`).
 */
export function bumpNudge(db: DatabaseSync, sessionId: string, scope: string): number {
  const row = getRow(
    db,
    "INSERT INTO nudge_state (session_id, interactions, updated_at) VALUES (?, 1, ?) " +
      "ON CONFLICT(session_id) DO UPDATE SET interactions = interactions + 1, " +
      "updated_at = excluded.updated_at RETURNING interactions",
    sessionId,
    new Date().toISOString(),
  );
  const own = Number(row?.interactions ?? 0);
  // Only a brand-new session row (interactions = 1) can grow the table past the cap —
  // prune just then, keeping the most-recently-updated rows.
  if (own === 1) {
    runSql(
      db,
      "DELETE FROM nudge_state WHERE session_id NOT IN " +
        "(SELECT session_id FROM nudge_state ORDER BY updated_at DESC LIMIT ?)",
      MAX_NUDGE_SESSIONS,
    );
  }
  return scope === "global" ? peekNudge(db, sessionId, scope) : own;
}

export interface NudgeSessionRow {
  session_id: string;
  interactions: number;
  updated_at: string;
}

/** All session counters, most recently active first (doctor). */
export function listNudgeSessions(db: DatabaseSync): NudgeSessionRow[] {
  return allRows(
    db,
    "SELECT session_id, interactions, updated_at FROM nudge_state ORDER BY updated_at DESC",
  ).map((r) => ({
    session_id: String(r.session_id),
    interactions: Math.max(0, Number(r.interactions)),
    updated_at: String(r.updated_at),
  }));
}

/** Read the current counter without bumping (doctor / prompt-hook dry runs). */
export function peekNudge(db: DatabaseSync, sessionId: string, scope: string): number {
  const row =
    scope === "global"
      ? getRow(db, "SELECT COALESCE(SUM(interactions), 0) AS n FROM nudge_state")
      : getRow(db, "SELECT interactions AS n FROM nudge_state WHERE session_id = ?", sessionId);
  return Number(row?.n ?? 0);
}

/**
 * A prime or a cue was addressed to this session: the lesson or the skip that answers it
 * restarts THIS counter. The MCP tools that record the answer are never told which session
 * called them, so the hooks — which are — leave the mark here.
 */
export function markSessionAsked(db: DatabaseSync, sessionId: string): void {
  runSql(
    db,
    "INSERT INTO nudge_state (session_id, interactions, updated_at, asked) VALUES (?, 0, ?, 1) " +
      "ON CONFLICT(session_id) DO UPDATE SET asked = 1",
    sessionId,
    new Date().toISOString(),
  );
}

export function isSessionAsked(db: DatabaseSync, sessionId: string): boolean {
  const row = getRow(db, "SELECT asked FROM nudge_state WHERE session_id = ?", sessionId);
  return Number(row?.asked ?? 0) === 1;
}

/**
 * Restart the counters an answered cue has used up. `global` counts every session together,
 * so all of them restart; `session` restarts only the sessions that were asked — every other
 * session keeps the stops it has counted on its own.
 *
 * The answer holds for the turn it is given in, so an asked session restarts from −1: the stop
 * that ends that turn brings it to zero instead of counting as a new interaction, which with
 * `nudge_every` 1 was enough to ask again for what had just been declined.
 */
function restartAnsweredCounters(db: DatabaseSync, scope: NudgeScope): void {
  if (scope === "global") runSql(db, "DELETE FROM nudge_state WHERE asked = 0");
  runSql(db, "UPDATE nudge_state SET interactions = -1, asked = 0 WHERE asked = 1");
}

/**
 * The stop of a turn a cue forced: it is never counted, so when the cue was answered in that turn
 * the counter is brought to zero here, and the next turn counts as the first.
 */
export function closeAnsweredTurn(db: DatabaseSync, sessionId: string): void {
  runSql(
    db,
    "UPDATE nudge_state SET interactions = 0 WHERE session_id = ? AND interactions < 0",
    sessionId,
  );
}

/** A lesson was recorded: the cue is answered and the retry window disarms. */
export function resetNudge(db: DatabaseSync, scope: NudgeScope): void {
  restartAnsweredCounters(db, scope);
  runSql(db, "UPDATE cue_state SET pending = 0 WHERE id = 1");
}

// ── Cue state (runtime lesson-cue lifecycle) ────────────────────────────────────

/** After an unresolved cue, retry at min(NUDGE_RETRY_AFTER, nudge_every) further stops. */
export const NUDGE_RETRY_AFTER = 3;

export interface CueState {
  pending: boolean;
  last_cue_at: string | null;
  last_skip_reason: string | null;
}

export function getCueState(db: DatabaseSync): CueState {
  const row = getRow(
    db,
    "SELECT pending, last_cue_at, last_skip_reason FROM cue_state WHERE id = 1",
  );
  return {
    pending: Number(row?.pending ?? 0) === 1,
    last_cue_at: (row?.last_cue_at as string | null) ?? null,
    last_skip_reason: (row?.last_skip_reason as string | null) ?? null,
  };
}

/**
 * Whether the shorter retry threshold applies to this session's next stop: a cue it was
 * asked is still unanswered. With `global` pacing the open cue belongs to every session.
 */
export function isRetryArmed(db: DatabaseSync, sessionId: string, scope: NudgeScope): boolean {
  return scope === "global" ? getCueState(db).pending : isSessionAsked(db, sessionId);
}

/**
 * A cue was emitted to `sessionId`: pacing restarts from zero and the shorter retry
 * threshold is armed — for every session when they count together (`global`), for the
 * asked session alone otherwise.
 */
export function markCuePending(db: DatabaseSync, sessionId: string, scope: NudgeScope): void {
  const now = new Date().toISOString();
  runSql(
    db,
    "INSERT INTO cue_state (id, pending, last_cue_at) VALUES (1, 1, ?) " +
      "ON CONFLICT(id) DO UPDATE SET pending = 1, last_cue_at = excluded.last_cue_at",
    now,
  );
  if (scope === "global") {
    runSql(db, "DELETE FROM nudge_state");
    return;
  }
  runSql(
    db,
    "INSERT INTO nudge_state (session_id, interactions, updated_at, asked) VALUES (?, 0, ?, 1) " +
      "ON CONFLICT(session_id) DO UPDATE SET interactions = 0, asked = 1",
    sessionId,
    now,
  );
}

/**
 * The model declined explicitly (skip_lesson): the cue is answered just like a delivered
 * lesson — the asked counters restart, the retry window disarms, the why is kept.
 * This also lets a primed turn resolve BEFORE the Stop hook, so no block is needed.
 */
export function clearCuePending(db: DatabaseSync, scope: NudgeScope, reason?: string): void {
  runSql(
    db,
    "INSERT INTO cue_state (id, pending, last_skip_reason) VALUES (1, 0, ?) " +
      "ON CONFLICT(id) DO UPDATE SET pending = 0, last_skip_reason = excluded.last_skip_reason",
    reason ?? null,
  );
  restartAnsweredCounters(db, scope);
}

export function isOnboardingComplete(db: DatabaseSync): { knowledge_ready: boolean } {
  const r = getRow(db, "SELECT COUNT(*) AS n FROM knowledge");
  return { knowledge_ready: Number(r?.n ?? 0) > 0 };
}

export function getUsageDefaults(db: DatabaseSync): Record<string, string | null> {
  const result: Record<string, string | null> = {};
  for (const col of ["project", "repository", "branch", "repository_platform"]) {
    const r = getRow(
      db,
      `SELECT ${col} AS v, COUNT(*) AS c FROM lessons WHERE ${col} IS NOT NULL AND imported = 0 GROUP BY ${col} ORDER BY c DESC LIMIT 1`,
    );
    result[col] = r ? (r.v as string) : null;
  }
  return result;
}

// ── Courses (rows only; files + validation live in core/courses.ts) ─────────

function rowToCourse(r: Row): Course {
  return CourseSchema.parse({
    ...r,
    prerequisites: JSON.parse(String(r.prerequisites ?? "[]")),
  });
}

function rowToCourseStep(r: Row): CourseStep {
  return CourseStepSchema.parse(r);
}

export function insertCourse(db: DatabaseSync, course: Course): void {
  runSql(
    db,
    "INSERT INTO courses (id, lesson_id, topic_id, title, goal, prerequisites, status, created_at, updated_at, completed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    course.id,
    course.lesson_id,
    course.topic_id,
    course.title,
    course.goal,
    JSON.stringify(course.prerequisites),
    course.status,
    course.created_at,
    course.updated_at,
    course.completed_at,
  );
}

export function getCourseRow(db: DatabaseSync, id: string): Course | null {
  const r = getRow(db, "SELECT * FROM courses WHERE id = ?", id);
  return r ? rowToCourse(r) : null;
}

export interface CourseFilters {
  status?: string | null;
  lesson_id?: string | null;
}

export function listCourseRows(db: DatabaseSync, f: CourseFilters = {}): Course[] {
  const where: string[] = [];
  const params: SqlParam[] = [];
  if (f.status != null) {
    where.push("status = ?");
    params.push(f.status);
  }
  if (f.lesson_id != null) {
    where.push("lesson_id = ?");
    params.push(f.lesson_id);
  }
  const sql = `SELECT * FROM courses ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY updated_at DESC`;
  return allRows(db, sql, ...params).map(rowToCourse);
}

export function getCourseSteps(db: DatabaseSync, courseId: string): CourseStep[] {
  return allRows(
    db,
    "SELECT * FROM course_steps WHERE course_id = ? ORDER BY position",
    courseId,
  ).map(rowToCourseStep);
}

/** Make room at `position` (1-based) by shifting that step and the ones after it down by one. */
export function shiftCourseStepsFrom(db: DatabaseSync, courseId: string, position: number): void {
  // Two hops keep the (course_id, position) primary key unique while rows move.
  const HOP = 100000;
  runSql(
    db,
    "UPDATE course_steps SET position = position + ? WHERE course_id = ? AND position >= ?",
    HOP,
    courseId,
    position,
  );
  runSql(
    db,
    "UPDATE course_steps SET position = position - ? WHERE course_id = ? AND position >= ?",
    HOP - 1,
    courseId,
    HOP,
  );
}

export function insertCourseStep(db: DatabaseSync, step: CourseStep): void {
  runSql(
    db,
    "INSERT INTO course_steps (course_id, position, title, kind, anchor, status, done_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    step.course_id,
    step.position,
    step.title,
    step.kind,
    step.anchor,
    step.status,
    step.done_at,
  );
}

export function updateCourseStepStatus(
  db: DatabaseSync,
  courseId: string,
  position: number,
  status: string,
  doneAt: string | null,
): boolean {
  return (
    runSql(
      db,
      "UPDATE course_steps SET status = ?, done_at = ? WHERE course_id = ? AND position = ?",
      status,
      doneAt,
      courseId,
      position,
    ) > 0
  );
}

export function updateCourseStatus(
  db: DatabaseSync,
  courseId: string,
  status: string,
  now: string,
): boolean {
  return (
    runSql(
      db,
      "UPDATE courses SET status = ?, updated_at = ?, completed_at = CASE WHEN ? = 'completed' THEN ? ELSE NULL END WHERE id = ?",
      status,
      now,
      status,
      now,
      courseId,
    ) > 0
  );
}

export function updateCourseGoal(
  db: DatabaseSync,
  courseId: string,
  goal: string,
  now: string,
): boolean {
  const sql = "UPDATE courses SET goal = ?, updated_at = ? WHERE id = ?";
  return runSql(db, sql, goal, now, courseId) > 0;
}

export function touchCourse(db: DatabaseSync, courseId: string, now: string): void {
  runSql(db, "UPDATE courses SET updated_at = ? WHERE id = ?", now, courseId);
}

export function deleteCourseRows(db: DatabaseSync, courseId: string): boolean {
  runSql(db, "DELETE FROM course_steps WHERE course_id = ?", courseId);
  return runSql(db, "DELETE FROM courses WHERE id = ?", courseId) > 0;
}

export function hasActiveCourse(db: DatabaseSync): boolean {
  return getRow(db, "SELECT 1 AS one FROM courses WHERE status = 'active' LIMIT 1") !== undefined;
}

// ── Backup / restore (ZIP, byte-compatible with the Python .zip) ─────────────

export function createBackupZip(db: DatabaseSync): Uint8Array {
  const settings = getSettings(db);
  const lessons = exportLessons(db);

  const entries = getKnowledgeEntries(db);
  const groups = getKnowledgeGroupList(db);
  const topicGroup = new Map<string, string>();
  for (const g of groups) for (const t of g.topics) topicGroup.set(t, g.name);
  const knowledgeData = {
    groups: groups.map((g) => g.name),
    topics: entries.map((e) => ({
      topic: e.topic,
      confidence: e.confidence,
      group: topicGroup.get(e.topic) ?? null,
    })),
  };

  const files: Record<string, Uint8Array> = {
    [ZIP_SETTINGS]: strToU8(JSON.stringify(settings, null, 2)),
    [ZIP_LESSONS]: strToU8(JSON.stringify(lessons, null, 2)),
    [ZIP_KNOWLEDGE]: strToU8(JSON.stringify(knowledgeData, null, 2)),
  };
  if (existsSync(LEARNING_STATE_PATH)) {
    files[ZIP_NOTEBOOK] = strToU8(readFileSync(LEARNING_STATE_PATH, "utf8"));
  }
  const courses = listCourseRows(db);
  if (courses.length) {
    const steps = courses.flatMap((c) => getCourseSteps(db, c.id));
    files[ZIP_COURSES] = strToU8(JSON.stringify({ courses, steps }, null, 2));
    for (const c of courses) {
      const doc = join(COURSES_DIR, c.id, COURSE_DOCUMENT_NAME);
      try {
        const st = lstatSync(doc);
        if (st.isFile() && st.size <= MAX_COURSE_DOCUMENT_BYTES) {
          // The inlined highlighter is devcoach's own bundle: the archive keeps the placeholder
          // and restore fills it back, instead of one copy of the library per course.
          files[`courses/${c.id}/${COURSE_DOCUMENT_NAME}`] = strToU8(
            stripHighlighter(readFileSync(doc, "utf8")),
          );
        }
      } catch {
        // no document yet — the rows still travel
      }
    }
  }
  return zipSync(files);
}

/** Course documents are written by the AI; anything larger is a mistake, not a course. */
export const MAX_COURSE_DOCUMENT_BYTES = 2 * 1024 * 1024;

export interface RestoreResult {
  settings: number;
  topics: number;
  groups: number;
  lessons: number;
  skipped: number;
  invalid: number;
  learning_state: number;
  courses: number;
}

type Unzipped = Record<string, Uint8Array>;

function restoreSettingsSection(db: DatabaseSync, unzipped: Unzipped, result: RestoreResult): void {
  if (!(ZIP_SETTINGS in unzipped)) return;
  const s = JSON.parse(strFromU8(unzipped[ZIP_SETTINGS]));
  if ("max_per_day" in s) setSetting(db, "max_per_day", String(s.max_per_day));
  if ("min_gap_minutes" in s) setSetting(db, "min_gap_minutes", String(s.min_gap_minutes));
  if (s.ui_theme === "system" || s.ui_theme === "dark" || s.ui_theme === "light") {
    setSetting(db, "ui_theme", s.ui_theme);
  }
  if (s.ui_home === "auto" || s.ui_home === "lessons" || s.ui_home === "knowledge") {
    setSetting(db, "ui_home", s.ui_home);
  }
  if ("nudge_every" in s) setSetting(db, "nudge_every", String(s.nudge_every));
  if (s.nudge_scope === "session" || s.nudge_scope === "global") {
    setSetting(db, "nudge_scope", s.nudge_scope);
  }
  if (s.nudge_in_course === "continue" || s.nudge_in_course === "pause") {
    setSetting(db, "nudge_in_course", s.nudge_in_course);
  }
  if ("lesson_format" in s) setSetting(db, "lesson_format", parseLessonFormat(s.lesson_format));
  if ("language" in s) {
    setSetting(db, "language", parseLanguage(s.language));
  }
  if (typeof s.share_name === "string") {
    setSetting(db, "share_name", normalizeShareName(s.share_name));
  }
  result.settings = 1;
}

function restoreKnowledgeSection(
  db: DatabaseSync,
  unzipped: Unzipped,
  result: RestoreResult,
): void {
  if (!(ZIP_KNOWLEDGE in unzipped)) return;
  const knowledge = JSON.parse(strFromU8(unzipped[ZIP_KNOWLEDGE]));
  if (!(knowledge && typeof knowledge === "object" && Array.isArray(knowledge.topics))) {
    // Legacy format: {topic: confidence, ...}
    for (const [topic, confidence] of Object.entries(knowledge)) {
      upsertKnowledge(db, topic, confidence as number);
    }
    result.topics = Object.keys(knowledge).length;
    return;
  }
  let groupsAdded = 0;
  for (const g of knowledge.groups ?? []) {
    if (addGroup(db, g)) groupsAdded += 1;
  }
  for (const item of knowledge.topics) {
    upsertKnowledge(db, item.topic, item.confidence);
    const group = item.group;
    if (group && group !== "Other") {
      if (addGroup(db, group)) groupsAdded += 1;
      assignTopicToGroup(db, item.topic, group);
    }
  }
  result.topics = knowledge.topics.length;
  result.groups = groupsAdded;
}

function restoreLessonsSection(db: DatabaseSync, unzipped: Unzipped, result: RestoreResult): void {
  if (!(ZIP_LESSONS in unzipped)) return;
  const lessonsData = JSON.parse(strFromU8(unzipped[ZIP_LESSONS]));
  const { inserted, duplicated, invalid } = importLessons(db, lessonsData);
  result.lessons = inserted;
  result.skipped = duplicated;
  result.invalid = invalid;
}

function restoreNotebookSection(unzipped: Unzipped, result: RestoreResult): void {
  if (!(ZIP_NOTEBOOK in unzipped)) return;
  mkdirSync(dirname(LEARNING_STATE_PATH), { recursive: true });
  writeFileSync(LEARNING_STATE_PATH, strFromU8(unzipped[ZIP_NOTEBOOK]), "utf8");
  result.learning_state = 1;
}

/**
 * Courses: rows first (INSERT OR IGNORE — an existing course wins), then documents, but ONLY for
 * entry names that match `courses/<id>/index.html` with an id present in courses.json, within the
 * size cap, and never over a file that already exists. Nothing else in the archive can reach the
 * filesystem.
 */
function restoreCoursesSection(db: DatabaseSync, unzipped: Unzipped, result: RestoreResult): void {
  if (!(ZIP_COURSES in unzipped)) return;
  const data = JSON.parse(strFromU8(unzipped[ZIP_COURSES])) as {
    courses?: unknown[];
    steps?: unknown[];
  };
  const known = new Set<string>();
  for (const raw of data.courses ?? []) {
    try {
      const course = CourseSchema.parse(raw);
      const before = getCourseRow(db, course.id);
      if (!before) {
        insertCourse(db, course);
        result.courses += 1;
      }
      known.add(course.id);
    } catch {
      result.invalid += 1;
    }
  }
  for (const raw of data.steps ?? []) {
    try {
      const step = CourseStepSchema.parse(raw);
      if (!known.has(step.course_id)) continue;
      const exists = getRow(
        db,
        "SELECT 1 AS one FROM course_steps WHERE course_id = ? AND position = ?",
        step.course_id,
        step.position,
      );
      if (!exists) insertCourseStep(db, step);
    } catch {
      result.invalid += 1;
    }
  }
  for (const [name, bytes] of Object.entries(unzipped)) {
    const id = ZIP_COURSE_DOC.exec(name)?.[1];
    if (!id || !known.has(id) || bytes.length > MAX_COURSE_DOCUMENT_BYTES) continue;
    const dir = join(COURSES_DIR, id);
    const target = join(dir, COURSE_DOCUMENT_NAME);
    if (existsSync(target)) continue;
    const filled = fillHighlighter(strFromU8(bytes));
    const fits = filled !== null && Buffer.byteLength(filled) <= MAX_COURSE_DOCUMENT_BYTES;
    mkdirSync(dir, { recursive: true });
    writeFileSync(target, fits ? filled : bytes);
  }
}

export function restoreBackupZip(db: DatabaseSync, data: Uint8Array): RestoreResult {
  const result: RestoreResult = {
    settings: 0,
    topics: 0,
    groups: 0,
    lessons: 0,
    skipped: 0,
    invalid: 0,
    learning_state: 0,
    courses: 0,
  };
  const unzipped = unzipSync(data);
  restoreSettingsSection(db, unzipped, result);
  restoreKnowledgeSection(db, unzipped, result);
  restoreLessonsSection(db, unzipped, result);
  restoreNotebookSection(unzipped, result);
  restoreCoursesSection(db, unzipped, result);
  return result;
}

// ── Private helpers ──────────────────────────────────────────────────────────

// A period is whole local calendar days, today included, so it cuts where the dates the user
// reads change: every lesson dated inside it is in, none dated before it.
const PERIOD_DAYS = new Map([
  ["today", 1],
  ["week", 7],
  ["month", 30],
  ["year", 365],
]);

/**
 * The first stored timestamp a period keeps: local midnight of today (`today`) or of the day 6,
 * 29 or 364 days before it (`week`, `month`, `year`). Null for `all` and for no period.
 */
export function periodToCutoff(period: string | null | undefined, now = new Date()): string | null {
  const days = period ? PERIOD_DAYS.get(period) : undefined;
  return days === undefined ? null : formatIsoZ(lastLocalDays(days, now));
}

function rowToLesson(row: Row): Lesson {
  let categories: string[] = [];
  try {
    const parsed = JSON.parse(row.categories as string);
    if (Array.isArray(parsed)) categories = parsed;
  } catch {
    categories = [];
  }
  return parseLesson({
    ...row,
    categories,
    starred: Boolean(row.starred),
    imported: Boolean(row.imported),
  });
}
