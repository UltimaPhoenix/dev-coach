// Hono web dashboard — pages rendered by views.ts (faithful Tailwind/Alpine markup).
// Bound to 127.0.0.1; forms use the POST→303 redirect pattern. One guard runs before every route
// (`refusal`): requests for another host name and writes started by another site never reach one.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, extname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { type ServerType, serve } from "@hono/node-server";
import { type Context, Hono } from "hono";
import { devcoachCommand } from "../api/transport";
import { c, trustedLink } from "../cli/term";
import * as coach from "../core/coach";
import * as courses from "../core/courses";
import * as db from "../core/db";
import { detectGitUserName } from "../core/git";
import { hasCode, hasHighlighter, highlighterBlock } from "../core/highlighter";
import {
  type CourseWithSteps,
  isNumberSetting,
  type KnowledgeEntry,
  type Lesson,
  NUMBER_SETTINGS,
  type NumberSetting,
  normalizeLanguage,
  parseLessonFormat,
  parseNumberSetting,
  type UiHome,
} from "../core/models";
import { type Channel, describeRuntime, doctorHint } from "../core/runtime";
import {
  buildCourseSharePayload,
  buildSharePayload,
  decodeShareCode,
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
  type SharedLesson,
  ShareInputError,
  sharedLessonFilename,
  shareLinkFor,
} from "../core/share";
import { fetchSharedInput, needsFetch } from "../core/share-fetch";
import { VERSION } from "../version";
import {
  type CourseShareState,
  courseDetailPage,
  courseInvitationPage,
  courseShareFragment,
  coursesPage,
  type InvitationLessonOutcome,
  importPage,
  type LessonsSelected,
  lessonDetailPage,
  lessonsPage,
  profilePage,
  readOnlyPage,
  type ShareState,
  settingsPage,
  shareFragment,
  sharePanel,
} from "./views";

const PER_PAGE = 25;

function safeRedirect(url: string | undefined, fallback = "/lessons"): string {
  if (url?.startsWith("/") && !url.startsWith("//")) return url;
  return fallback;
}

/**
 * Read a parsed-form field as a string. A missing field or a File upload yields the
 * fallback rather than `String(file)` → "[object Object]".
 */
function textField(body: Record<string, unknown>, key: string, fallback = ""): string {
  const v = body[key];
  return typeof v === "string" ? v : fallback;
}

// ── Static assets ────────────────────────────────────────────────────────────

const here = dirname(fileURLToPath(import.meta.url));
// prod: dist/bin.js → ../assets/static · dev: src/web/app.ts → ../../assets/static
const STATIC_DIR =
  [join(here, "../assets/static"), join(here, "../../assets/static")].find((p) => existsSync(p)) ??
  join(here, "../assets/static");

/**
 * True when `file` is inside `dir`. A folder beside it whose name only starts the same way
 * (`static-old` next to `static`) is not: a bare `startsWith(dir)` let that one through.
 */
export function isInside(dir: string, file: string): boolean {
  return file.startsWith(dir.endsWith(sep) ? dir : dir + sep);
}

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
};

// The docs site's share page may only talk to the dashboard through this one endpoint: it probes
// GET /ping to say "your dashboard is running". The headers are the whole CORS surface of the app.
const SHARE_SITE_ORIGIN = "https://ultimaphoenix.github.io";
const PING_HEADERS = {
  "access-control-allow-origin": SHARE_SITE_ORIGIN,
  "access-control-allow-methods": "GET, OPTIONS",
  "access-control-allow-private-network": "true",
  "cache-control": "no-store",
  vary: "Origin",
};

/**
 * True when the browser says another site started the request. `same-site` counts: another server
 * on 127.0.0.1 is another site here. No header means no browser (curl, the CLI, tests): allowed.
 */
function isCrossSite(c: { req: { header(name: string): string | undefined } }): boolean {
  const site = c.req.header("sec-fetch-site");
  return site !== undefined && site !== "same-origin" && site !== "none";
}

/** The names a browser uses to reach the dashboard (it listens on 127.0.0.1 only). */
const DASHBOARD_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
/** The methods that only read; every other one changes something. */
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Why the dashboard turns a request away before any route sees it, or null to let it through.
 * - Host: a page served under another name that resolves to 127.0.0.1 (DNS rebinding) would be
 *   same-origin with the dashboard, so it could read and change everything. Refused, reads too.
 * - Writes: no form or script on another site changes anything — the docs site's share page
 *   included, which any script on that origin can drive once Chrome has been allowed local network
 *   access. That page only ever reads: the GET /ping probe (and its OPTIONS preflight) and the link
 *   to the GET /lessons/import preview, whose "Add to my lessons" is the dashboard's own POST.
 */
function refusal(c: Context): string | null {
  if (!DASHBOARD_HOSTS.has(new URL(c.req.url).hostname)) {
    return "Forbidden: the devcoach dashboard answers on 127.0.0.1 and localhost only.";
  }
  if (!READ_METHODS.has(c.req.method) && isCrossSite(c)) {
    return "Forbidden: another website cannot change your devcoach dashboard.";
  }
  return null;
}

// `git config user.name` is a subprocess; it does not change while the dashboard runs, so it is
// read once per process instead of on every lesson page view.
let gitUserNameCache: string | null | undefined;
function gitUserName(): string | null {
  if (gitUserNameCache === undefined) gitUserNameCache = detectGitUserName();
  return gitUserNameCache;
}

/**
 * The share popover's state for a lesson: the payload is built and encoded once; the text and
 * link renderings (what the fragment needs) are derived from that single code, and the
 * `.devcoach.md` file is rendered only by the download route.
 */
function shareState(
  lesson: Lesson,
  settingName: string | null,
  o: { name?: string | null; includeContext?: boolean; open?: boolean },
): { state: ShareState; payload: SharedLesson } {
  const sharedBy = resolveSharedBy({
    explicit: o.name ?? null,
    setting: settingName,
    gitUserName: gitUserName(),
  });
  const includeContext = o.includeContext ?? false;
  const payload = buildSharePayload(lesson, { includeContext, sharedBy });
  const code = encodeShareCode(payload);
  return {
    payload,
    state: {
      id: lesson.id,
      open: o.open ?? false,
      name: sharedBy ?? "",
      includeContext,
      text: renderShareText(payload, code),
      link: renderShareLink(payload, code),
    },
  };
}

/**
 * The course share popover's state: the invitation is built and encoded once for the current
 * name and choice. Only the title, the topic, the goal and (when chosen) the lesson the course
 * grew from go into it; `buildCourseSharePayload` reads nothing else of the course, and makes no
 * invitation when neither a goal nor a lesson would travel.
 */
function courseShareState(
  course: CourseWithSteps,
  seed: Lesson | null,
  settingName: string | null,
  o: { name?: string | null; includeLesson?: boolean; open?: boolean },
): CourseShareState {
  const sharedBy = resolveSharedBy({
    explicit: o.name ?? null,
    setting: settingName,
    gitUserName: gitUserName(),
  });
  const includeLesson = o.includeLesson ?? true;
  const payload = buildCourseSharePayload(course, includeLesson ? seed : null, { sharedBy });
  const code = payload && encodeCourseShareCode(payload);
  return {
    id: course.id,
    open: o.open ?? false,
    name: sharedBy ?? "",
    hasLesson: seed !== null,
    includeLesson,
    invitation:
      payload && code
        ? {
            text: renderCourseShareText(payload, code),
            link: shareLinkFor(code),
            contents: invitationContents(payload),
          }
        : null,
    refusal: noGoalToShare(course.title),
  };
}

/** What became of the lesson a course invitation starts from, for the invitation page. */
function invitationOutcome(lesson: coach.SharedImportResult | null): {
  outcome: InvitationLessonOutcome;
  lessonId: string | null;
} {
  if (!lesson) return { outcome: "none", lessonId: null };
  const lessonId = lesson.lesson?.id ?? null;
  if (lesson.inserted) return { outcome: "imported", lessonId };
  return { outcome: lesson.duplicated ? "already_in_log" : "invalid", lessonId };
}

/** Where `/` lands: the lessons list is the daily activity, but only once there is one to show. */
export function resolveHomePath(home: UiHome, hasLessons: boolean): "/lessons" | "/knowledge" {
  if (home === "lessons") return "/lessons";
  if (home === "knowledge") return "/knowledge";
  return hasLessons ? "/lessons" : "/knowledge";
}

function uiTheme(): string {
  try {
    return db.withConnection((c) => db.getSettings(c).ui_theme);
  } catch {
    return "system";
  }
}

// ── App ──────────────────────────────────────────────────────────────────────

export interface AppOptions {
  /** Invoked by POST /shutdown after the response is sent (startUi wires the graceful stop). */
  onShutdown?: () => void;
  /** How this devcoach was installed (default: the running process) — picks the diagnostic
   *  command the first-run pages show. */
  channel?: Channel;
}

export function createApp(opts: AppOptions = {}): Hono {
  const app = new Hono();
  const doctor = doctorHint(
    opts.channel ?? describeRuntime().where.channel,
    devcoachCommand(), // the plugin with no server goes by a name of its own
  );

  // A write refused because a newer devcoach upgraded the database: say so, with both versions,
  // instead of a bare 500. Everything else keeps Hono's default behaviour.
  app.onError((err, c) => {
    if (err instanceof db.SchemaTooNewError) return c.html(readOnlyPage(err.message), 503);
    console.error(err);
    return c.text("Internal Server Error", 500);
  });

  app.use(async (c, next) => {
    const refused = refusal(c);
    if (refused) return c.text(refused, 403);
    await next();
  });

  app.get("/static/*", (c) => {
    const rel = decodeURIComponent(c.req.path.slice("/static/".length));
    const filePath = join(STATIC_DIR, rel);
    if (!isInside(STATIC_DIR, filePath)) return c.notFound();
    try {
      const data = readFileSync(filePath);
      // Local dashboard: always revalidate, so a rebuilt script or stylesheet shows up on reload.
      return new Response(new Uint8Array(data), {
        headers: {
          "content-type": CONTENT_TYPES[extname(filePath)] ?? "application/octet-stream",
          "cache-control": "no-cache",
        },
      });
    } catch {
      return c.notFound();
    }
  });

  // ── Ping (the docs site's share page asks "is a dashboard running?") ─────
  app.get("/ping", (c) => {
    // `compat` is non-null when this devcoach is older than the database (read-only): the
    // layout's banner reads it here, so every page carries the notice with no per-route work.
    let compat: (db.SchemaCompat & { message: string }) | null = null;
    try {
      compat = db.withConnection((conn) => {
        const found = db.compatOf(conn);
        return found ? { ...found, message: db.readOnlyMessage(found) } : null;
      });
    } catch {
      // no database yet, or unreadable — the dashboard pages report that themselves
    }
    return c.json({ ok: true, version: VERSION, compat }, 200, PING_HEADERS);
  });
  app.options("/ping", (c) => c.body(null, 204, PING_HEADERS));

  // ── Shutdown (`devcoach ui --stop`, the stop_ui tool) ─────────────────────
  // The dashboard started by the MCP open_ui tool is detached from any terminal, so Ctrl-C cannot
  // reach it; this is its off switch (a web page elsewhere cannot stop it: see `refusal`).
  app.post("/shutdown", (c) => {
    setTimeout(() => opts.onShutdown?.(), 50); // answer first, then close
    return c.json({ ok: true });
  });
  app.get("/shutdown", (c) => c.text("Method Not Allowed", 405));

  // ── Home: a router, not a page (302 — the answer depends on state) ──────────
  app.get("/", (c) => {
    const { home, hasLessons } = db.withConnection((conn) => ({
      home: db.getSettings(conn).ui_home,
      hasLessons: db.countFilteredLessons(conn) > 0,
    }));
    return c.redirect(resolveHomePath(home, hasLessons), 302);
  });

  // ── Profile (the knowledge map) ─────────────────────────────────────────────
  app.get("/knowledge", (c) => {
    const { profile, stats, rateLimit, settings } = db.withConnection((conn) => ({
      profile: coach.getProfile(conn),
      stats: coach.getStats(conn),
      rateLimit: coach.checkRateLimit(conn),
      settings: db.getSettings(conn),
    }));
    const topicGroup = new Map<string, string>();
    for (const g of profile.groups) for (const t of g.topics) topicGroup.set(t, g.name);
    const categorised: Record<string, KnowledgeEntry[]> = {};
    for (const g of profile.groups) categorised[g.name] = [];
    for (const e of profile.knowledge) {
      const key = topicGroup.get(e.topic) ?? "Other";
      const list = categorised[key] ?? [];
      list.push(e);
      categorised[key] = list;
    }
    return c.html(
      profilePage({
        categorised,
        allGroups: profile.groups.map((g) => g.name),
        stats,
        rateLimit,
        pacing: {
          maxPerDay: settings.max_per_day,
          minGapMinutes: settings.min_gap_minutes,
          cuesOff: settings.nudge_every === 0,
        },
        doctor,
        uiTheme: settings.ui_theme,
      }),
    );
  });

  app.post("/knowledge", async (c) => {
    const body = await c.req.parseBody();
    const topic = textField(body, "topic").trim();
    if (topic) {
      const confidence = Number.parseInt(textField(body, "confidence", "5"), 10) || 5;
      const group = textField(body, "group").trim();
      db.withConnection((conn) => {
        db.upsertKnowledge(conn, topic, confidence);
        if (group && group !== "Other") db.assignTopicToGroup(conn, topic, group);
      });
    }
    return c.redirect("/knowledge", 303);
  });

  app.post("/knowledge/:topic/delete", (c) => {
    db.withConnection((conn) => db.deleteKnowledge(conn, c.req.param("topic")));
    return c.redirect("/knowledge", 303);
  });

  app.post("/knowledge/:topic/group", async (c) => {
    const group = textField(await c.req.parseBody(), "group").trim();
    const topic = c.req.param("topic");
    db.withConnection((conn) => {
      if (group && group !== "Other") db.assignTopicToGroup(conn, topic, group);
      else db.unassignTopicFromGroup(conn, topic);
    });
    return c.redirect("/knowledge", 303);
  });

  app.post("/knowledge/:topic", async (c) => {
    const delta = Number.parseInt(textField(await c.req.parseBody(), "delta", "0"), 10) || 0;
    db.withConnection((conn) => coach.applyKnowledgeDelta(conn, c.req.param("topic"), delta));
    return c.redirect("/knowledge", 303);
  });

  app.post("/groups", async (c) => {
    const name = textField(await c.req.parseBody(), "group_name").trim();
    if (name && name !== "Other") db.withConnection((conn) => db.addGroup(conn, name));
    return c.redirect("/knowledge", 303);
  });

  app.post("/groups/:group_name/delete", (c) => {
    db.withConnection((conn) => db.deleteGroup(conn, c.req.param("group_name")));
    return c.redirect("/knowledge", 303);
  });

  // ── Lessons (static sub-paths before :lesson_id) ───────────────────────────
  app.get("/lessons/export", () => {
    const records = db.withConnection((conn) => db.exportLessons(conn));
    return new Response(JSON.stringify(records, null, 2), {
      headers: {
        "content-type": "application/json",
        "content-disposition": "attachment; filename=devcoach-lessons.json",
      },
    });
  });

  // One import endpoint for everything: the settings page's lessons.json upload (legacy, answered
  // with the settings flash), the lessons page's paste box / file picker / drop, and the
  // "Add to my lessons" button of the preview page. A URL in `text` is fetched server-side.
  app.post("/lessons/import", async (c) => {
    const body = await c.req.parseBody();
    const fromLessons = textField(body, "from") === "lessons";
    const invalid = () =>
      c.redirect(
        fromLessons
          ? "/lessons?import=1&error=invalid"
          : "/settings?imported=0&skipped=0&invalid=1",
        303,
      );
    // A browser posts an untouched <input type=file> as a zero-byte File — that is "no file".
    const file = body.file;
    const upload = file instanceof File && file.size > 0 ? await file.text() : null;
    let text = upload ?? textField(body, "text").trim();
    try {
      if (needsFetch(text)) text = await fetchSharedInput(text);
      // A course invitation: the lesson it starts from joins the log, the course is the
      // visitor's own coach's to write. The page says so (a re-post stores nothing twice).
      const invitation = findCourseInvitation(text);
      if (invitation) {
        const r = db.withConnection((conn) => coach.importCourseInvitation(conn, invitation));
        return c.html(
          courseInvitationPage({
            code: encodeCourseShareCode(r.invitation),
            invitation: r.invitation,
            stored: invitationOutcome(r.lesson),
            uiTheme: uiTheme(),
          }),
        );
      }
      const r = db.withConnection((conn) => coach.importSharedInput(conn, text));
      if (r.kind === "lessons" || !r.lesson) {
        return c.redirect(
          `/settings?imported=${r.inserted}&skipped=${r.duplicated}&invalid=${r.invalid}`,
          303,
        );
      }
      return c.redirect(
        `/lessons/${encodeURIComponent(r.lesson.id)}?imported=${r.inserted ? "1" : "dup"}`,
        303,
      );
    } catch (err) {
      if (err instanceof ShareInputError) return invalid();
      throw err;
    }
  });

  // Deep link from the docs site's share page (and a plain paste form): renders a preview and
  // NEVER writes — the lesson is stored only by the preview's own POST above (another site's POST is
  // turned away by `refusal`).
  app.get("/lessons/import", (c) => {
    const code = (c.req.query("code") ?? "").trim();
    let preview: SharedLesson | null = null;
    let error: string | null = null;
    if (code) {
      try {
        // The share page sends a course invitation here too: shown, never stored from a GET.
        const invitation = findCourseInvitation(code);
        if (invitation) {
          return c.html(
            courseInvitationPage({
              // Written again from what was read: the page offers it to copy into a chat, so words
              // a link put around the code must not travel with it, unseen.
              code: encodeCourseShareCode(invitation),
              invitation,
              stored: null,
              uiTheme: uiTheme(),
            }),
          );
        }
        preview = decodeShareCode(code);
      } catch (err) {
        error = err instanceof ShareInputError ? err.message : "That code could not be read.";
      }
    }
    return c.html(importPage({ code, preview, error, uiTheme: uiTheme() }));
  });

  app.get("/lessons", (c) => {
    const q = c.req.query();
    const validLevels = new Set(["junior", "mid", "senior"]);
    const level = q.level && validLevels.has(q.level) ? q.level : "";
    const dateFrom = q.date_from || "";
    const dateTo = q.date_to || "";
    const starred = q.starred === "1";
    const importedQ = q.imported === "1" ? "1" : q.imported === "0" ? "0" : "";
    const sharedBy = q.shared_by || null;
    const sort = q.sort || "timestamp";
    const order = q.order === "asc" ? "asc" : "desc";
    let page = Math.max(1, Number.parseInt(q.page ?? "1", 10) || 1);
    const period = q.period || "all";

    const filters = {
      period: dateFrom || dateTo ? null : period !== "all" ? period : null,
      category: q.category || null,
      level: level || null,
      project: q.project || null,
      repository: q.repository || null,
      branch: q.branch || null,
      commit: q.commit || null,
      starred: starred ? true : null,
      imported: sharedBy || importedQ === "1" ? true : importedQ === "0" ? false : null,
      shared_by: sharedBy,
      search: q.search || null,
      feedback: q.feedback || null,
      date_from: dateFrom || null,
      date_to: dateTo || null,
    };

    const data = db.withConnection((conn) => {
      const total = db.countFilteredLessons(conn, filters);
      const totalPages = Math.max(1, Math.ceil(total / PER_PAGE));
      page = Math.min(page, totalPages);
      return {
        total,
        totalPages,
        lessons: db.getLessons(conn, { ...filters, sort, order, page, per_page: PER_PAGE }),
        allCategories: db.getAllCategories(conn),
        allProjects: db.getDistinctColumn(conn, "project"),
        allRepositories: db.getDistinctColumn(conn, "repository"),
        allBranches: db.getDistinctColumn(conn, "branch"),
        allCommits: db.getDistinctColumn(conn, "commit_hash"),
        allSharedBy: db.listSharedBy(conn),
        settings: db.getSettings(conn),
        // Only the no-lesson state asks; an empty knowledge table means onboarding never ran.
        setUp: total > 0 || Object.keys(db.getAllKnowledge(conn)).length > 0,
      };
    });

    const s: LessonsSelected = {
      period,
      category: q.category || "",
      level,
      project: q.project || "",
      repository: q.repository || "",
      branch: q.branch || "",
      commit: q.commit || "",
      starred,
      imported: sharedBy ? "1" : importedQ,
      shared_by: sharedBy ?? "",
      search: q.search || "",
      feedback: q.feedback || "",
      date_from: dateFrom,
      date_to: dateTo,
      sort,
      order,
    };

    const importError = q.error === "invalid" ? "invalid" : null;
    return c.html(
      lessonsPage({
        importOpen: q.import === "1",
        importError,
        lessons: data.lessons,
        allCategories: data.allCategories,
        allProjects: data.allProjects,
        allRepositories: data.allRepositories,
        allBranches: data.allBranches,
        allCommits: data.allCommits,
        allSharedBy: data.allSharedBy,
        s,
        page,
        perPage: PER_PAGE,
        total: data.total,
        totalPages: data.totalPages,
        uiTheme: data.settings.ui_theme,
        setUp: data.setUp,
        pacing: {
          maxPerDay: data.settings.max_per_day,
          minGapMinutes: data.settings.min_gap_minutes,
          cuesOff: data.settings.nudge_every === 0,
        },
        doctor,
      }),
    );
  });

  app.post("/lessons/:lesson_id/star", async (c) => {
    const body = await c.req.parseBody();
    db.withConnection((conn) => db.setStar(conn, c.req.param("lesson_id"), body.starred === "1"));
    return c.redirect(safeRedirect(textField(body, "next") || undefined), 303);
  });

  app.post("/lessons/:lesson_id/feedback", async (c) => {
    const body = await c.req.parseBody();
    const fb = textField(body, "feedback");
    if (!["", "clear", "know", "understood", "dont_know"].includes(fb)) {
      return c.text("Unknown feedback value", 400);
    }
    const value = fb === "" || fb === "clear" ? null : fb;
    db.withConnection((conn) => coach.recordFeedback(conn, c.req.param("lesson_id"), value));
    return c.redirect(safeRedirect(textField(body, "next") || undefined), 303);
  });

  // One route for both surfaces: the list's Select mode posts many `id` fields, the lesson page's
  // ⋯ menu posts one. Unknown ids are ignored. Imported lessons go the same way; the same share can be imported
  // again afterwards (duplicate detection only looks at rows that still exist).
  app.post("/lessons/delete", async (c) => {
    const body = await c.req.parseBody({ all: true });
    const raw = body.id;
    const ids = (Array.isArray(raw) ? raw : [raw]).filter(
      (v): v is string => typeof v === "string" && v !== "",
    );
    db.withConnection((conn) => db.deleteLessons(conn, ids));
    return c.redirect(safeRedirect(textField(body, "next") || undefined), 303);
  });

  // Share payloads: `?format=text|link` → text/plain, `md` → the .devcoach.md attachment,
  // no format → the #share-payloads fragment (HTMX re-render when name/context change).
  // POST carries name + include_context from the popover form; it remembers the name only when
  // the form says so (`persist=1`, sent on the input's change event — not on every keystroke).
  // The GET variants (fragment, formats, the download link) render with the name they carry but
  // never persist it. Same-origin only, reads included: a page elsewhere must not read a share (its
  // POST is already refused by `refusal`, which leaves the GETs to this check).
  app.on(["GET", "POST"], "/lessons/:lesson_id/share", async (c: Context) => {
    if (isCrossSite(c)) return c.text("Forbidden", 403);
    let name: string | undefined;
    let includeContext: boolean;
    let persist = false;
    if (c.req.method === "POST") {
      const body = await c.req.parseBody();
      name = textField(body, "name");
      includeContext = textField(body, "include_context") === "1";
      persist = textField(body, "persist") === "1";
    } else {
      name = c.req.query("name");
      includeContext = c.req.query("include_context") === "1";
    }
    const found = db.withConnection((conn) => {
      const lesson = db.getLessonById(conn, c.req.param("lesson_id") ?? "");
      if (!lesson) return null;
      if (persist && name !== undefined) {
        db.setSetting(conn, "share_name", db.normalizeShareName(name));
      }
      return { lesson, settingName: db.getSettings(conn).share_name };
    });
    if (!found) return c.text("Lesson not found", 404);
    const { state, payload } = shareState(found.lesson, found.settingName, {
      name,
      includeContext,
    });
    const format = c.req.query("format");
    if (format === "text") return c.text(state.text);
    if (format === "link") return c.text(state.link);
    if (format === "md") {
      return new Response(renderShareMarkdownFile(payload), {
        headers: {
          "content-type": "text/markdown; charset=utf-8",
          "content-disposition": `attachment; filename="${sharedLessonFilename(payload)}"`,
        },
      });
    }
    if (format === "panel") return c.html(sharePanel(found.lesson.id, state, found.lesson.title));
    return c.html(shareFragment(state));
  });

  app.get("/lessons/:lesson_id", (c) => {
    const found = db.withConnection((conn) => {
      const lesson = db.getLessonById(conn, c.req.param("lesson_id"));
      if (!lesson) return null;
      const settings = db.getSettings(conn);
      const seeded = courses.listCourses(conn, { lesson_id: lesson.id })[0];
      const course = seeded
        ? {
            id: seeded.id,
            title: seeded.title,
            status: seeded.status,
            ...courses.progress(seeded),
          }
        : null;
      return { lesson, course, settingName: settings.share_name, uiTheme: settings.ui_theme };
    });
    if (!found) return c.html("<h1>Lesson not found</h1>", 404);
    const q = c.req.query();
    const imported = q.imported === "1" ? "new" : q.imported === "dup" ? "dup" : null;
    return c.html(
      lessonDetailPage({
        lesson: found.lesson,
        uiTheme: found.uiTheme,
        share: shareState(found.lesson, found.settingName, { open: q.share === "1" }).state,
        imported,
        course: found.course,
      }),
    );
  });

  // ── Courses ────────────────────────────────────────────────────────────────
  // The viewer. The course document is model-written HTML: it is served as its own resource
  // under a CSP that sandboxes it (also when opened top-level), forbids every network channel
  // (default-src 'none', form-action 'none') and never inlined into a dashboard page. `eval` is
  // allowed so a course can run the reader's own edits of a JS example: inside this sandbox
  // (opaque origin, no network, no forms, no navigation) it reaches nothing more than inline code.
  const COURSE_DOC_HEADERS = {
    "content-type": "text/html; charset=utf-8",
    "content-security-policy":
      "sandbox allow-scripts allow-forms; default-src 'none'; " +
      "script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data:; " +
      "font-src data:; form-action 'none'; base-uri 'none'; frame-ancestors 'self'",
    "referrer-policy": "no-referrer",
    "x-content-type-options": "nosniff",
    "cache-control": "no-cache",
  };
  // Appended to every served document: the frame reports its height and current step to the
  // course page (see assets/static/course-frame.js). The file on disk is never modified.
  const COURSE_FRAME_SCRIPT = (() => {
    try {
      return `\n<script>${readFileSync(join(STATIC_DIR, "course-frame.js"), "utf8")}</script>\n`;
    } catch {
      return "";
    }
  })();

  app.get("/courses", (c) => {
    const data = db.withConnection((conn) => ({
      courses: courses.listCourses(conn).map((course) => ({
        ...course,
        document: courses.documentState(course),
        lesson_title: course.lesson_id
          ? (db.getLessonById(conn, course.lesson_id)?.title ?? null)
          : null,
      })),
      uiTheme: db.getSettings(conn).ui_theme,
    }));
    return c.html(coursesPage(data));
  });

  app.get("/courses/:course_id/index.html", (c) => {
    const id = c.req.param("course_id");
    if (!courses.COURSE_ID_RE.test(id)) return c.notFound();
    const path = courses.courseDocument(id);
    if (!path) return c.notFound();
    try {
      const file = readFileSync(path);
      const text = file.toString("utf8");
      // A document written before the highlighter existed (or whose placeholder is still
      // empty) is highlighted on the way out, like the bridge: the file is not modified.
      const highlighter =
        !hasHighlighter(text) && hasCode(text) ? `\n${highlighterBlock() ?? ""}` : "";
      const page = Buffer.concat([file, Buffer.from(COURSE_FRAME_SCRIPT + highlighter)]);
      // A fresh Headers object per response: @hono/node-server writes Content-Length INTO a
      // plain headers object it is handed, so a shared constant would pin every later document
      // to the first one's length (observed: documents cut short at the same byte count).
      return new Response(new Uint8Array(page), { headers: new Headers(COURSE_DOC_HEADERS) });
    } catch {
      return c.notFound();
    }
  });

  app.get("/courses/:course_id", (c) => {
    const id = c.req.param("course_id");
    const found = db.withConnection((conn) => {
      const course = courses.getCourse(conn, id);
      if (!course) return null;
      const seed = course.lesson_id ? db.getLessonById(conn, course.lesson_id) : null;
      const settings = db.getSettings(conn);
      return {
        course,
        lessonTitle: seed?.title ?? null,
        uiTheme: settings.ui_theme,
        share: courseShareState(course, seed, settings.share_name, {
          open: c.req.query("share") === "1",
        }),
      };
    });
    if (!found) return c.html("<h1>Course not found</h1>", 404);
    const firstTodo = found.course.steps.find((s) => s.status === "todo")?.position ?? 1;
    const selected = Number.parseInt(c.req.query("step") ?? "", 10) || firstTodo;
    return c.html(
      courseDetailPage({
        ...found,
        selected,
        document: courses.documentState(found.course),
      }),
    );
  });

  // A course's invitation (see core/share.ts): `?format=text|link` → text/plain, no format → the
  // #share-payloads fragment the popover re-renders. The popover's POST carries the name, the
  // lesson choice (an unchecked box posts nothing: left out) and `persist`, as the lesson's does.
  // A GET keeps the lesson unless `include_lesson=0`. With neither a goal nor a lesson there is
  // nothing to share: 422 and how to get a goal. The popover's lesson left out is the one
  // refusal the fragment shows itself, its buttons off (HTMX does not swap an error in).
  // Same-origin only, reads included.
  app.on(["GET", "POST"], "/courses/:course_id/share", async (c: Context) => {
    if (isCrossSite(c)) return c.text("Forbidden", 403);
    let name: string | undefined;
    let includeLesson: boolean;
    let persist = false;
    if (c.req.method === "POST") {
      const body = await c.req.parseBody();
      name = textField(body, "name");
      includeLesson = textField(body, "include_lesson") === "1";
      persist = textField(body, "persist") === "1";
    } else {
      name = c.req.query("name");
      includeLesson = c.req.query("include_lesson") !== "0";
    }
    const found = db.withConnection((conn) => {
      const course = courses.getCourse(conn, c.req.param("course_id") ?? "");
      if (!course) return null;
      if (persist && name !== undefined) {
        db.setSetting(conn, "share_name", db.normalizeShareName(name));
      }
      const seed = course.lesson_id ? db.getLessonById(conn, course.lesson_id) : null;
      return { course, seed, settingName: db.getSettings(conn).share_name };
    });
    if (!found) return c.text("Course not found", 404);
    const state = courseShareState(found.course, found.seed, found.settingName, {
      name,
      includeLesson,
    });
    const format = c.req.query("format");
    if (!state.invitation && (format || !state.hasLesson)) return c.text(state.refusal, 422);
    if (format === "text") return c.text(state.invitation?.text ?? "");
    if (format === "link") return c.text(state.invitation?.link ?? "");
    return c.html(courseShareFragment(state));
  });

  app.post("/courses/:course_id/steps/:position", async (c) => {
    const body = await c.req.parseBody();
    const status = textField(body, "status");
    if (!["todo", "done", "skipped"].includes(status)) return c.text("Unknown status", 400);
    const position = Number.parseInt(c.req.param("position"), 10);
    const id = c.req.param("course_id");
    const updated = db.withConnection((conn) =>
      Number.isFinite(position)
        ? courses.setStepStatus(conn, id, position, status as "todo" | "done" | "skipped")
        : null,
    );
    if (!updated) return c.text("Step not found", 404);
    return c.redirect(
      safeRedirect(textField(body, "next") || undefined, `/courses/${encodeURIComponent(id)}`),
      303,
    );
  });

  // The way back from `abandoned`: the course opens again on its first step not done.
  app.post("/courses/:course_id/resume", (c) => {
    const id = c.req.param("course_id");
    const resumed = db.withConnection((conn) => courses.resumeCourse(conn, id));
    if (!resumed) return c.text("Course not found", 404);
    return c.redirect(`/courses/${encodeURIComponent(id)}`, 303);
  });

  app.post("/courses/delete", async (c) => {
    const body = await c.req.parseBody();
    db.withConnection((conn) => courses.deleteCourse(conn, textField(body, "id")));
    return c.redirect("/courses", 303);
  });

  // ── Settings ───────────────────────────────────────────────────────────────
  app.get("/settings/export", () => {
    const data = db.withConnection((conn) => db.createBackupZip(conn));
    return new Response(new Uint8Array(data), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": "attachment; filename=devcoach-backup.zip",
      },
    });
  });

  app.post("/settings/import", async (c) => {
    const file = (await c.req.parseBody()).file;
    if (!(file instanceof File)) return c.redirect("/settings?imported=0&skipped=0&invalid=1", 303);
    const data = new Uint8Array(await file.arrayBuffer());
    const r = db.withConnection((conn) => db.restoreBackupZip(conn, data));
    return c.redirect(
      `/settings?imported=${r.lessons}&skipped=${r.skipped}&invalid=${r.invalid}&groups=${r.groups}&notebook=${r.learning_state}`,
      303,
    );
  });

  app.get("/settings/notebook/download", () => {
    const content = existsSync(db.LEARNING_STATE_PATH)
      ? readFileSync(db.LEARNING_STATE_PATH, "utf8")
      : "";
    return new Response(content, {
      headers: {
        "content-type": "text/markdown",
        "content-disposition": "attachment; filename=devcoach-notebook.md",
      },
    });
  });

  app.post("/settings/notebook", async (c) => {
    const body = await c.req.parseBody();
    mkdirSync(dirname(db.LEARNING_STATE_PATH), { recursive: true });
    writeFileSync(db.LEARNING_STATE_PATH, textField(body, "content"), "utf8");
    return c.redirect(
      safeRedirect(textField(body, "next") || undefined, "/settings?notebook_saved=1"),
      303,
    );
  });

  app.post("/settings", async (c) => {
    const body = await c.req.parseBody();
    let theme = textField(body, "ui_theme", "system");
    if (!["system", "dark", "light"].includes(theme)) theme = "system";
    let home = textField(body, "ui_home", "auto");
    if (!["auto", "lessons", "knowledge"].includes(home)) home = "auto";
    let nudgeScope = textField(body, "nudge_scope", "session");
    if (nudgeScope !== "session" && nudgeScope !== "global") nudgeScope = "session";
    const nudgeInCourse = textField(body, "nudge_in_course") === "pause" ? "pause" : "continue";
    const lessonFormat = parseLessonFormat(textField(body, "lesson_format"));
    // Numbers and the language are typed: a number out of its range, or a language nobody knows, is
    // reported and the stored one stays; nothing is saved in its place.
    const refused = new URLSearchParams();
    const language = normalizeLanguage(textField(body, "language"));
    db.withConnection((conn) => {
      for (const key of Object.keys(NUMBER_SETTINGS) as NumberSetting[]) {
        const number = parseNumberSetting(key, textField(body, key, db.DEFAULT_SETTINGS[key]));
        if (number === null) refused.append("invalid_number", key);
        else db.setSetting(conn, key, String(number));
      }
      db.setSetting(conn, "ui_theme", theme);
      db.setSetting(conn, "ui_home", home);
      db.setSetting(conn, "nudge_scope", nudgeScope);
      db.setSetting(conn, "nudge_in_course", nudgeInCourse);
      db.setSetting(conn, "lesson_format", lessonFormat);
      if (language === null) refused.append("invalid_language", "1");
      else db.setSetting(conn, "language", language);
      db.setSetting(conn, "share_name", db.normalizeShareName(textField(body, "share_name")));
    });
    return c.redirect(refused.size > 0 ? `/settings?${refused}` : "/settings", 303);
  });

  app.get("/settings", (c) => {
    const settings = db.withConnection((conn) => db.getSettings(conn));
    const notebookContent = existsSync(db.LEARNING_STATE_PATH)
      ? readFileSync(db.LEARNING_STATE_PATH, "utf8")
      : "";
    const q = c.req.query();
    const flash =
      q.imported !== undefined
        ? {
            imported: Number(q.imported ?? 0),
            skipped: Number(q.skipped ?? 0),
            invalid: Number(q.invalid ?? 0),
            groups: Number(q.groups ?? 0),
            notebook: Number(q.notebook ?? 0),
          }
        : null;
    return c.html(
      settingsPage({
        settings,
        notebookContent,
        notebookPath: db.LEARNING_STATE_PATH,
        uiTheme: settings.ui_theme,
        flash,
        invalidNumbers: (c.req.queries("invalid_number") ?? []).filter(isNumberSetting),
        invalidLanguage: q.invalid_language !== undefined,
      }),
    );
  });

  return app;
}

/**
 * Stop accepting, let in-flight responses finish for `graceMs`, then cut what is left.
 * Resolves once the server is closed; never rejects.
 */
export function gracefulShutdown(server: ServerType, graceMs = 2000): Promise<void> {
  // serve() returns an http.Server here; the union type also admits http2 servers, which lack
  // the connection helpers — hence the optional calls.
  const http = server as Partial<import("node:http").Server> & ServerType;
  return new Promise((resolve) => {
    const deadline = setTimeout(() => {
      http.closeAllConnections?.();
    }, graceMs);
    // A keep-alive socket turns idle the moment its response ends; sweep those every 100 ms so
    // close() completes as soon as the last in-flight response is out, not at the deadline.
    const sweep = setInterval(() => http.closeIdleConnections?.(), 100);
    server.close(() => {
      clearTimeout(deadline);
      clearInterval(sweep);
      resolve();
    });
    http.closeIdleConnections?.();
  });
}

export interface StartUiOptions {
  /** Called with the dashboard URL once it listens (used by `--open`). */
  onReady?: (url: string) => void;
  /** Install SIGINT/SIGTERM/SIGHUP handlers that shut down gracefully (default: true). */
  handleSignals?: boolean;
  /** Called when the port cannot be bound (default: print the message and exit with `exitCode`). */
  onListenError?: (failure: ListenFailure) => void;
  /** Print nothing: in the MCP server's own process stdout belongs to the protocol. */
  quiet?: boolean;
}

/** Why `startUi` could not listen, already worded for the terminal. */
export interface ListenFailure {
  message: string;
  exitCode: number;
  /** Set when a devcoach dashboard already answers on that port. */
  existingUrl?: string;
}

/** Is a devcoach dashboard answering on `port`? Its version when yes, null otherwise. */
export async function pingUi(
  port: number,
  fetchImpl: typeof fetch = fetch,
): Promise<{ version: string } | null> {
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/ping`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { ok?: unknown; version?: unknown };
    // `{ ok: true }` alone is what any program's health check says; every devcoach adds its version.
    return body.ok === true && typeof body.version === "string" ? { version: body.version } : null;
  } catch {
    return null;
  }
}

/**
 * Turn a `listen` error into one clear line plus a hint: a dashboard already running on the port
 * (exit 0 — the user can open it, or stop it), another process on the port, a privileged port, or
 * anything else.
 */
export async function explainListenError(
  port: number,
  err: NodeJS.ErrnoException,
  ping: typeof pingUi = pingUi,
): Promise<ListenFailure> {
  if (err.code === "EADDRINUSE") {
    const running = await ping(port);
    if (running) {
      const url = `http://localhost:${port}`;
      const version = running.version ? ` (v${running.version})` : "";
      return {
        existingUrl: url,
        exitCode: 0,
        message: `${c.yellow("devcoach UI is already running at")} ${c.cyan(trustedLink(url))}${version}\n${c.dim(
          "Open it there, start another with --port <n>, or stop it with: devcoach ui --stop",
        )}`,
      };
    }
    return {
      exitCode: 1,
      message: `${c.red(`✗ Port ${port} is already in use by another process`)}\n${c.dim(
        "Pick another port: devcoach ui --port <n>",
      )}`,
    };
  }
  if (err.code === "EACCES") {
    return {
      exitCode: 1,
      message: c.red(`✗ Port ${port} is not allowed (permission denied) — use a port ≥ 1024`),
    };
  }
  return {
    exitCode: 1,
    message: c.red(`✗ Could not start the devcoach UI on port ${port}: ${err.message}`),
  };
}

export function startUi(port: number, opts: StartUiOptions = {}): ServerType {
  let stopping = false;
  // Stop accepting, drain, and let the process end on its own once the server is closed (nothing
  // else keeps the event loop alive: DB connections are per request). Signals add a hard exit so
  // a second Ctrl-C always wins.
  const stop = (why: string, exitAfter: boolean): void => {
    if (stopping) {
      if (exitAfter) process.exit(130);
      return;
    }
    stopping = true;
    if (process.stdout.isTTY && !opts.quiet) console.log(c.dim(`devcoach UI stopping (${why})…`));
    void gracefulShutdown(server).then(() => {
      if (exitAfter) process.exit(0);
    });
  };
  const app = createApp({ onShutdown: () => stop("stop requested", false) });
  const server = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, (info) => {
    const url = `http://localhost:${info.port}`;
    if (!opts.quiet) {
      console.log(`devcoach UI running at ${c.cyan(trustedLink(url))}`);
      if (process.stdout.isTTY) console.log(c.dim("Press Ctrl+C to stop"));
    }
    opts.onReady?.(url);
  });
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const onSignal: Record<(typeof signals)[number], () => void> = {
    SIGINT: () => stop("SIGINT", true),
    SIGTERM: () => stop("SIGTERM", true),
    SIGHUP: () => stop("SIGHUP", true),
  };
  if (opts.handleSignals !== false) {
    for (const sig of signals) process.on(sig, onSignal[sig]);
  }
  // serve() calls listen() at once and reports failures (EADDRINUSE, EACCES, …) as an 'error'
  // event on the next tick; without a listener Node prints a stack trace and dies.
  server.once("error", (err: NodeJS.ErrnoException) => {
    for (const sig of signals) process.off(sig, onSignal[sig]);
    void explainListenError(port, err).then((failure) => {
      if (opts.onListenError) {
        opts.onListenError(failure);
        return;
      }
      console.error(failure.message);
      process.exit(failure.exitCode);
    });
  });
  return server;
}

const STOP_WAIT_MS = 2000;
const STOP_POLL_MS = 50;

/**
 * Stop the dashboard on `port`: true once it no longer answers, false when none is there or it
 * stayed (`explainNotStopped` tells the two apart).
 */
export async function stopUi(
  port: number,
  fetchImpl: typeof fetch = fetch,
  waitMs = STOP_WAIT_MS,
): Promise<boolean> {
  // The port may be another program's, and some of those honour POST /shutdown too.
  if (!(await pingUi(port, fetchImpl))) return false;
  try {
    const res = await fetchImpl(`http://127.0.0.1:${port}/shutdown`, {
      method: "POST",
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return false;
  } catch {
    return false;
  }
  // The dashboard answers first and closes just after: "stopped" means the port is free again.
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, STOP_POLL_MS));
    if (!(await pingUi(port, fetchImpl))) return true;
  }
  return false;
}

/** One line for a `stopUi` that returned false: no dashboard on the port, or one that stayed. */
export async function explainNotStopped(port: number): Promise<string> {
  return (await pingUi(port))
    ? `devcoach UI on port ${port} did not stop: it is still running`
    : `No devcoach UI is running on port ${port}`;
}
