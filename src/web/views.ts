// Server-rendered views (hono/html) — faithful Tailwind/Alpine markup.
// The original Tailwind classes + Alpine/HTMX attributes are reproduced verbatim; the browser-runtime
// Tailwind (static/vendor/tailwind.js) and vendored Alpine/HTMX/Flatpickr/marked render them identically.
import { html, raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { type CardPreview, cardPreview, type PreviewLine } from "../core/card-preview";
import type { CourseDocumentState } from "../core/courses";
import { HIGHLIGHTER_FILES } from "../core/highlighter";
import {
  type CourseWithSteps,
  type KnowledgeEntry,
  LESSON_FORMATS,
  type Lesson,
  type LessonFormat,
  languageOf,
  NUMBER_SETTINGS,
  type NumberSetting,
  type Settings,
} from "../core/models";
import type { DoctorHint } from "../core/runtime";
import type { SharedCourse, SharedLesson } from "../core/share";
import { localDate, localDateTime } from "../core/time";
import { LOGO } from "./logo";

type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

/** JSON encoded for safe embedding inside a <script> (mirrors Jinja's |tojson). */
function jsonForScript(v: unknown): string {
  return JSON.stringify(v ?? "").replace(
    /[<>&\u2028\u2029]/g,
    (ch) => String.raw`\u` + (ch.codePointAt(0) ?? 0).toString(16).padStart(4, "0"),
  );
}

/**
 * The script line that puts markdown into the element `id` of a page: the one way a lesson's text,
 * or the notebook's, becomes HTML here. The text may be somebody else's (an imported lesson, an
 * invitation still being previewed), and DOMPurify's defaults are not enough on these pages: htmx
 * acts on `data-hx-*` attributes, which are plain data attributes to a sanitiser, so a lesson could
 * have the dashboard send requests or load another site's page into itself. No data attribute stays,
 * nor a form, a button, a style or a popover; `class` does (code colours need it), so the box itself
 * keeps what is in it inside (`contain` in style.css: a lesson cannot cover the page). The element
 * carries `hx-disable` as well, and `layout` tells htmx to stay on this origin and run no script.
 * Pictures and players are left alone: they load from where the lesson says.
 */
function showMarkdown(id: string, text: string | null | undefined): string {
  return (
    `document.getElementById('${id}').innerHTML = DOMPurify.sanitize(marked.parse(${jsonForScript(text)}), ` +
    "{ ALLOW_DATA_ATTR: false, FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select'], FORBID_ATTR: ['style', 'popover', 'popovertarget'] });"
  );
}

/** CSS-selector-safe element id \u2014 topic/lesson ids are free text and may start with a digit. */
function domId(prefix: string, key: string): string {
  return (
    prefix + key.replace(/[^A-Za-z0-9_-]/g, (ch) => `_${(ch.codePointAt(0) ?? 0).toString(16)}`)
  );
}

/** The highlighter a lesson page loads: the library, then the languages added to it. */
const HIGHLIGHTER_SCRIPTS = raw(
  HIGHLIGHTER_FILES.map((file) => `<script src="/static/vendor/${file}"></script>`).join("\n"),
);

const MORE_ICON = html`<svg class="w-4 h-4" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true"><circle cx="4" cy="10" r="1.75"/><circle cx="10" cy="10" r="1.75"/><circle cx="16" cy="10" r="1.75"/></svg>`;

/**
 * The one "more" button, shared by the lessons toolbar and the lesson page: rare actions live behind
 * an icon button instead of standing in the toolbar. `attrs` is a static string of extra attributes
 * (never user data).
 */
function moreMenu(items: Html, className = "", attrs = ""): Html {
  return html`<div class="relative ${className}" ${raw(attrs)} x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open = false">
      <button type="button" @click="open = !open" :aria-expanded="open" aria-label="More actions" title="More actions" class="w-8 h-8 inline-flex items-center justify-center rounded-lg border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-accent-400 hover:text-gray-800 dark:hover:text-gray-100">${MORE_ICON}</button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-56 p-1" style="display:none">
        ${items}
      </div>
    </div>`;
}

/**
 * The delete confirmation, in the app's own style instead of the browser's confirm(): what is
 * about to go, that it cannot be undone, and a red button that says so. `show` / `close` are
 * static Alpine expressions.
 */
function dangerDialog(show: string, close: string, heading: Html, body: Html, footer: Html): Html {
  return html`<div x-show="${show}" style="display:none" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0" x-transition:enter-end="opacity-100" class="fixed inset-0 z-[80] flex items-center justify-center px-4">
    <div class="absolute inset-0 bg-gray-900/50 dark:bg-black/60" @click="${close}"></div>
    <div role="alertdialog" aria-modal="true" class="relative w-full max-w-md bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-xl p-5">
      <div class="flex items-start gap-3">
        <span class="w-9 h-9 rounded-full bg-rose-100 dark:bg-rose-900/40 text-rose-600 dark:text-rose-300 inline-flex items-center justify-center shrink-0" aria-hidden="true">🗑</span>
        <div class="min-w-0 flex-1">
          <h2 class="text-base font-semibold text-gray-900 dark:text-white">${heading}</h2>
          <div class="mt-1 text-sm text-gray-500 dark:text-gray-400 space-y-2">${body}</div>
        </div>
      </div>
      <div class="mt-5 flex justify-end gap-2">${footer}</div>
    </div>
  </div>`;
}

// ── Lesson format preview (Settings) ─────────────────────────────────────────
// The sample lesson as the chat would show it in one format. Every format is rendered; Alpine
// shows the one the select names. Tokens only (accent = devcoach's teal), like the rest.

const PREVIEW_ACCENT_EDGE = "border-accent-600 dark:border-accent-400";
const PREVIEW_PLAIN_EDGE = "border-gray-400 dark:border-gray-600";

function previewFrameClass(preview: CardPreview): string {
  const edge = preview.isPainted ? PREVIEW_ACCENT_EDGE : PREVIEW_PLAIN_EDGE;
  const italic = preview.isItalic ? " italic" : "";
  if (preview.frame === "box") return `border rounded px-3 py-2 ${edge}${italic}`;
  if (preview.frame === "rail") return `border-l-2 pl-3 ${edge}${italic}`;
  return italic.trim();
}

function previewLine(
  line: PreviewLine,
  preview: CardPreview,
): HtmlEscapedString | Promise<HtmlEscapedString> {
  const label = preview.isPainted
    ? "font-bold text-accent-700 dark:text-accent-300"
    : "text-gray-500 dark:text-gray-400";
  switch (line.kind) {
    case "blank":
      return html`<div class="h-3"></div>`;
    case "header":
      return html`<div><span class="${label}">${line.label}</span> <span class="text-gray-500 dark:text-gray-400">${line.meta}</span></div>`;
    case "band":
      return html`<div class="font-bold whitespace-nowrap">${line.text}</div>`;
    case "title":
      return html`<div><span class="font-bold">${line.text}</span>${line.meta}</div>`;
    case "tip":
      return html`<div>💡 <span class="${preview.frame === "none" ? "italic" : "font-bold"}">${line.label}</span> ${line.text}</div>`;
    default:
      return html`<div>${line.text}</div>`;
  }
}

function lessonFormatPreview(format: LessonFormat, current: LessonFormat) {
  const preview = cardPreview(format);
  const hidden = format === current ? "" : 'style="display:none"';
  return html`<div x-show="format === '${format}'" ${raw(hidden)} data-format-preview="${format}">
          <div class="rounded border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-950 px-3 py-3 font-mono text-xs xl:text-sm leading-relaxed text-gray-800 dark:text-gray-200 overflow-x-auto">
            <div class="${previewFrameClass(preview)}">${preview.lines.map((line) => previewLine(line, preview))}</div>
          </div>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">${preview.note}</p>
        </div>`;
}

// ── Layout (base.html) ───────────────────────────────────────────────────────

export function layout(o: {
  title: string;
  currentPath: string;
  uiTheme: string;
  head?: Html | string;
  scripts?: Html | string;
  body: Html;
  /** Use the whole viewport width (the course viewer) instead of the 7xl reading column. */
  wide?: boolean;
}): Html {
  const link = (href: string, label: string, active: boolean) =>
    html`<a href="${href}" class="text-gray-500 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white transition ${active ? "text-gray-900 dark:text-white font-semibold" : ""}">${label}</a>`;
  return html`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${o.title}</title>
  <link rel="icon" type="image/svg+xml" href="/static/favicon.svg" />
  <meta name="devcoach-theme" content="${o.uiTheme}" />
  <script>
    // Before first paint: the nav toggle's choice (this browser) wins over the saved setting;
    // "system" follows the OS. Saving Settings clears the toggle's choice.
    (function () {
      var serverTheme = document.querySelector('meta[name="devcoach-theme"]').content;
      var chosen = null;
      try { chosen = localStorage.getItem('theme-override'); } catch (e) {}
      var active = chosen || serverTheme;
      var dark = active === 'dark' || (active === 'system' && globalThis.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.classList.toggle('dark', dark);
    })();
  </script>
  <script src="/static/vendor/tailwind.js"></script>
  <script>
    // The palette lives in style.css as RGB triplets (--dc-gray-*, --dc-accent-*): Tailwind's
    // gray scale and the accent family point at them, light and dark.
    (function () {
      var scale = function (name) {
        var out = {};
        [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].forEach(function (n) {
          out[n] = 'rgb(var(--dc-' + name + '-' + n + ') / <alpha-value>)';
        });
        return out;
      };
      tailwind.config = { darkMode: 'class', theme: { extend: { colors: { gray: scale('gray'), accent: scale('accent') } } } };
    })();
  </script>
  <meta name="htmx-config" content='{"selfRequestsOnly":true,"allowEval":false,"allowScriptTags":false}' />
  <script src="/static/vendor/htmx.min.js"></script>
  <script src="/static/vendor/alpinejs.min.js" defer></script>
  <link rel="stylesheet" href="/static/style.css" />
  ${o.head ?? ""}
  <script>
    // Pages with code blocks ship the dark highlighter stylesheet: point it at the light one
    // before first paint when the page is light.
    (function () {
      var sheet = document.getElementById('hljs-theme');
      if (sheet && !document.documentElement.classList.contains('dark')) sheet.href = '/static/vendor/hljs-light.min.css';
    })();
  </script>
  <script>
    // Older devcoach on a newer database → the dashboard is read-only: one banner on every page.
    fetch('/ping').then(function (r) { return r.json(); }).then(function (p) {
      if (!p || !p.compat) return;
      var b = document.createElement('div');
      b.setAttribute('role', 'status');
      b.className = 'bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-200 border-b border-amber-300 dark:border-amber-700 px-6 py-2 text-sm';
      b.textContent = '⚠ Read-only: ' + p.compat.message;
      document.body.prepend(b);
    }).catch(function () {});
  </script>
</head>
<body class="bg-gray-50 dark:bg-gray-950 text-gray-900 dark:text-gray-100 min-h-screen font-mono transition-colors duration-200">
  <nav class="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800 px-6 py-3 flex items-center gap-6">
    <!-- Brand wordmark, mirrors the docs site (website/src/css/custom.css): "dev" in the
         theme foreground, "coach" in the teal accent (#0d9488 / #5eead4 = teal-600/300). -->
    <a href="/" class="inline-flex items-center gap-2 font-extrabold text-lg tracking-tight text-gray-900 dark:text-gray-100 hover:opacity-80 transition"
      >${raw(LOGO)}<span>dev<span class="text-teal-600 dark:text-teal-300">coach</span></span></a
    >
    ${link("/knowledge", "Profile", o.currentPath === "/knowledge")}
    ${link("/lessons", "Lessons", o.currentPath.includes("/lessons"))}
    ${link("/courses", "Courses", o.currentPath.includes("/courses"))}
    <div class="ml-auto flex items-center gap-1.5">
      <a href="/settings" title="Settings" ${o.currentPath === "/settings" ? raw('aria-current="page"') : ""} class="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-sm font-medium transition ${o.currentPath === "/settings" ? "bg-white dark:bg-gray-900 border-accent-400 text-gray-900 dark:text-white" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-accent-400 hover:text-gray-800 dark:hover:text-gray-100"}"><svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.56 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.65 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6h.09A1.7 1.7 0 0 0 10.1 3.1V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9v.09a1.7 1.7 0 0 0 1.56 1.03H21a2 2 0 1 1 0 4h-.09A1.7 1.7 0 0 0 19.4 15Z"/></svg><span>Settings</span></a>
      <!-- Shows the CURRENT scheme (both glyphs ship, the .dark class picks one: right from the
           first paint, no script needed); the label says what a click does. -->
      <button id="theme-toggle" onclick="toggleTheme()" title="Switch theme" aria-label="Switch theme"
              class="w-8 h-8 inline-flex items-center justify-center rounded-lg border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-accent-400 text-base leading-none"><span class="dark:hidden" aria-hidden="true">☀️</span><span class="hidden dark:inline" aria-hidden="true">🌙</span></button>
    </div>
  </nav>
  <main class="${o.wide ? "max-w-none" : "max-w-7xl"} mx-auto px-4 sm:px-6 py-8">${o.body}</main>
  <script>
    function isDark() { return document.documentElement.classList.contains('dark'); }
    function updateHljsTheme() {
      var link = document.getElementById('hljs-theme'); if (!link) return;
      link.href = isDark() ? '/static/vendor/hljs-dark.min.css' : '/static/vendor/hljs-light.min.css';
    }
    // The one place a theme is applied: class, the toggle's label, the highlighter, and the
    // dc:theme event other scripts listen to (the course viewer forwards it into its frame).
    function applyTheme(dark) {
      document.documentElement.classList.toggle('dark', dark);
      var b = document.getElementById('theme-toggle');
      if (b) {
        var label = dark ? 'Dark theme — switch to light' : 'Light theme — switch to dark';
        b.title = label;
        b.setAttribute('aria-label', label);
      }
      updateHljsTheme();
      document.dispatchEvent(new CustomEvent('dc:theme', { detail: { dark: dark } }));
    }
    function themeChoice() { try { return localStorage.getItem('theme-override'); } catch (e) { return null; } }
    function toggleTheme() {
      var dark = !isDark();
      try { localStorage.setItem('theme-override', dark ? 'dark' : 'light'); } catch (e) {}
      applyTheme(dark);
    }
    (function () {
      var serverTheme = document.querySelector('meta[name="devcoach-theme"]').content;
      // "System" follows the OS live, until the toggle makes a choice in this browser.
      globalThis.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function (e) {
        if (serverTheme === 'system' && !themeChoice()) applyTheme(e.matches);
      });
      applyTheme(isDark());
    })();
  </script>
  ${o.scripts ?? ""}
</body>
</html>`;
}

// ── First run and empty states ───────────────────────────────────────────────
// What a new user sees before the first lesson: pulled by the pages only, never echoed by a hook.
// The copy is host-neutral ("your agent"); Claude Code is named only next to the plugin's command.

/** The pacing settings, as the empty states describe them. */
export interface Pacing {
  maxPerDay: number;
  minGapMinutes: number;
  /** `nudge_every` 0: no lesson comes on its own. */
  cuesOff: boolean;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "4 hours", "1 hour 30 minutes", "15 minutes"; null when there is no gap. */
function gapPhrase(minutes: number): string | null {
  if (minutes <= 0) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return plural(m, "minute");
  return m ? `${plural(h, "hour")} ${plural(m, "minute")}` : plural(h, "hour");
}

/** "at most 2 a day, 4 hours apart" — or "at most 2 lessons a day, …" with a unit. */
function pacingPhrase(p: Pacing, unit?: string): string {
  const perDay = unit ? plural(p.maxPerDay, unit) : String(p.maxPerDay);
  const gap = gapPhrase(p.minGapMinutes);
  return `at most ${perDay} a day${gap ? `, ${gap} apart` : ""}`;
}

const inlineCode = (text: string) =>
  html`<code class="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-800 dark:text-gray-100 text-xs whitespace-nowrap">${text}</code>`;

/** Copies `text` from a data attribute, so nothing user-shaped ever sits in a JS literal. */
function copyButton(text: string): Html {
  return html`<button type="button" data-copy="${text}" x-data="{ done: false }" @click="navigator.clipboard.writeText($el.dataset.copy).then(() => { done = true; setTimeout(() => { done = false }, 1500) }, () => {})" x-text="done ? '✓ Copied' : 'Copy'" class="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-accent-400 hover:text-accent-700 dark:hover:text-accent-300">Copy</button>`;
}

/** Setting up happens in the agent: the words every host understands, then the plugin's command. */
function setupHint(): Html {
  return html`Say <em class="not-italic font-semibold text-gray-800 dark:text-gray-100">“set up devcoach”</em> to your agent. <span data-plugin-hint>With the Claude Code plugin, type ${inlineCode("/devcoach:setup")}.</span>`;
}

/** The one diagnostic for this install (`doctorHint`): a terminal command, or the plugin's own. */
function doctorLine(hint: DoctorHint, lead: string): Html {
  const command = html`<span class="inline-flex items-center gap-2">${inlineCode(hint.command)}${copyButton(hint.command)}</span>`;
  return html`<p data-doctor class="mt-5 text-gray-500 dark:text-gray-400 leading-relaxed">${lead}
    ${
      hint.where === "claude-code"
        ? html`<span data-plugin-hint>In Claude Code, run ${command}.</span>`
        : html`Run ${command} in a terminal.`
    }</p>`;
}

/** /knowledge before onboarding: an empty knowledge table means the profile was never set up. */
function firstRunBlock(doctor: DoctorHint): Html {
  return html`<section id="first-run" aria-labelledby="first-run-title" class="max-w-2xl mb-8 rounded-xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-sm p-5 sm:p-6 text-sm">
  <h2 id="first-run-title" class="text-lg font-bold text-gray-900 dark:text-gray-100 mb-2">Set up devcoach</h2>
  <p class="text-gray-700 dark:text-gray-300 leading-relaxed">Your profile is empty, so this map is too. ${setupHint()}</p>
  ${doctorLine(doctor, "Your agent does not know devcoach?")}
</section>`;
}

/** /lessons with no lesson and no filter: when lessons come, and what is missing if none did. */
function lessonsEmpty(d: { setUp: boolean; pacing: Pacing; doctor: DoctorHint }): Html {
  return html`<section id="lessons-empty" aria-labelledby="lessons-empty-title" class="max-w-xl mx-auto mt-8 sm:mt-12 text-sm">
  <h1 id="lessons-empty-title" class="text-xl font-bold text-gray-900 dark:text-gray-100 mb-3">No lessons yet</h1>
  <p class="text-gray-700 dark:text-gray-300 leading-relaxed">${
    d.pacing.cuesOff
      ? html`Lesson cues are off, so no lesson comes on its own: ask your agent for one (<em>teach me something</em>). Turn them back on in <a href="/settings" class="underline underline-offset-2 hover:text-gray-900 dark:hover:text-gray-100">Settings</a>.`
      : html`Lessons come after real work in your agent, ${pacingPhrase(d.pacing, "lesson")}. Change the pacing in <a href="/settings" class="underline underline-offset-2 hover:text-gray-900 dark:hover:text-gray-100">Settings</a>.`
  }</p>
  ${
    d.setUp
      ? ""
      : html`<p class="mt-4 rounded-lg border border-accent-200 dark:border-accent-800 bg-accent-50 dark:bg-accent-900/20 px-3 py-2 text-gray-700 dark:text-gray-200 leading-relaxed"><span class="font-semibold text-gray-900 dark:text-gray-100">First, set up your profile.</span> ${setupHint()}</p>`
  }
  ${doctorLine(d.doctor, "Nothing after a few tasks?")}
</section>`;
}

/** "a", "a and b", "a, b and c" — each item already marked up. */
function andList(items: Html[]): Html[] {
  return items.flatMap((item, i) =>
    i === 0 ? [item] : [html`${i === items.length - 1 ? " and " : ", "}`, item],
  );
}

// ── Profile (profile.html) ───────────────────────────────────────────────────

export interface ProfileData {
  categorised: Record<string, KnowledgeEntry[]>;
  allGroups: string[];
  stats: Record<string, unknown>;
  rateLimit: { allowed: boolean; reason?: string | null };
  pacing: Pacing;
  /** The diagnostic command for this install, shown in the first-run block. */
  doctor: DoctorHint;
  uiTheme: string;
}

export function profilePage(d: ProfileData): Html {
  // An empty knowledge table reliably means onboarding has not run (topics come only from it,
  // or from the Edit mode below). The stats line says nothing before the first lesson.
  const setUp = Object.values(d.categorised).some((topics) => topics.length > 0);
  const hasLessons = Number(d.stats.total_lessons ?? 0) > 0;
  const groupOptions = (current: string) =>
    d.allGroups
      .filter((g) => g !== "Other")
      .map((g) => html`<option value="${g}" ${g === current ? "selected" : ""}>${g}</option>`);

  const body = html`
<div id="knowledge-map" x-data="{ editMode: JSON.parse(localStorage.getItem('km-edit-mode') || 'false'), toggle() { this.editMode = !this.editMode; localStorage.setItem('km-edit-mode', this.editMode); } }">

<div class="flex items-center justify-between mb-6">
  <h1 class="text-2xl font-bold text-accent-600 dark:text-accent-400">Knowledge Map</h1>
  <div class="flex items-center gap-2">
    <div x-show="editMode" style="display:none" x-data="{ open: false }" class="relative">
      <button type="button" @click="open = !open"
              class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">+ Add group</button>
      <div x-show="open" @click.outside="open = false" class="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg p-3 w-56" style="display:none">
        <form method="post" action="/groups" hx-post="/groups" hx-target="#knowledge-map" hx-select="#knowledge-map" hx-swap="outerHTML" class="flex gap-2">
          <input type="text" name="group_name" placeholder="Group name…" required class="flex-1 text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-accent-500" />
          <button type="submit" class="px-3 py-1.5 rounded-lg text-sm font-medium bg-accent-600 text-white hover:bg-accent-500 transition">Add</button>
        </form>
      </div>
    </div>
    <div x-show="editMode" style="display:none" x-data="{ open: false }" class="relative">
      <button type="button" @click="open = !open" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">+ Add topic</button>
      <div x-show="open" @click.outside="open = false" class="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg p-4 w-72" style="display:none">
        <form method="post" action="/knowledge" hx-post="/knowledge" hx-target="#knowledge-map" hx-select="#knowledge-map" hx-swap="outerHTML" class="space-y-3">
          <div>
            <label for="add-topic-id" class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Topic ID</label>
            <input id="add-topic-id" type="text" name="topic" placeholder="e.g. rust_lifetimes" required class="w-full text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-accent-500" />
          </div>
          <div class="flex gap-2">
            <div class="w-24">
              <label for="add-topic-confidence" class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Confidence</label>
              <input id="add-topic-confidence" type="number" name="confidence" value="5" min="0" max="10" class="w-full text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-accent-500" />
            </div>
            <div class="flex-1">
              <label for="add-topic-group" class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Group</label>
              <select id="add-topic-group" name="group" class="w-full text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-accent-500">
                <option value="">Other (ungrouped)</option>
                ${groupOptions("")}
              </select>
            </div>
          </div>
          <button type="submit" class="w-full px-3 py-1.5 rounded-lg text-sm font-medium bg-accent-600 text-white hover:bg-accent-500 transition">Add</button>
        </form>
      </div>
    </div>
    <button type="button" @click="toggle()"
            :class="editMode ? 'bg-accent-600 text-white border-accent-600 hover:bg-accent-500' : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400'"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition">
      <span x-text="editMode ? '✓ Done' : '✎ Edit'">✎ Edit</span>
    </button>
  </div>
</div>

${
  hasLessons
    ? html`<div class="mb-6 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 dark:text-gray-400">
  <span><span class="font-semibold text-gray-800 dark:text-gray-100">${Number(d.stats.total_lessons ?? 0)}</span> lessons total</span>
  <span class="text-gray-300 dark:text-gray-600">·</span>
  <span><span class="font-semibold text-gray-800 dark:text-gray-100">${Number(d.stats.lessons_today ?? 0)}</span> today</span>
  <span class="text-gray-300 dark:text-gray-600">·</span>
  <span><span class="font-semibold text-gray-800 dark:text-gray-100">${Number(d.stats.lessons_this_week ?? 0)}</span> in the last 7 days</span>
  <span class="text-gray-300 dark:text-gray-600">·</span>
  <span title="The daily limit counts the last 24 hours"><span class="font-semibold text-gray-800 dark:text-gray-100">${Number(d.stats.lessons_last_24h ?? 0)}</span> / ${d.pacing.maxPerDay} in the last 24h</span>
  <span class="text-gray-300 dark:text-gray-600">·</span>
  ${
    d.rateLimit.allowed
      ? html`<span class="text-green-600 dark:text-green-400 font-medium">Available now</span>`
      : html`<span class="text-yellow-600 dark:text-yellow-400">${d.rateLimit.reason}</span>`
  }
</div>`
    : ""
}
${setUp ? "" : firstRunBlock(d.doctor)}

${Object.entries(d.categorised).map(([category, topics]) => {
  return html`
<section class="mb-6 group/section">
  <div class="flex items-center gap-2 mb-2 border-b border-gray-200 dark:border-gray-800 pb-1">
    <div class="flex items-center gap-1 flex-1 min-w-0">
      <h2 class="text-xs font-semibold uppercase tracking-widest text-gray-400 dark:text-gray-500 shrink-0">${category}</h2>
      ${
        category !== "Other"
          ? html`<form x-show="editMode" style="display:none" method="post" action="/groups/${encodeURIComponent(category)}/delete" hx-post="/groups/${encodeURIComponent(category)}/delete" hx-target="#knowledge-map" hx-select="#knowledge-map" hx-swap="outerHTML" hx-confirm="Remove group &quot;${category}&quot;? Topics will move to Other.">
          <button type="submit" class="text-xs text-gray-300 dark:text-gray-500 hover:text-red-500 dark:hover:text-red-400 transition w-4 text-center opacity-0 group-hover/section:opacity-100" title="Delete group">×</button>
        </form>`
          : ""
      }
    </div>
    <div x-show="editMode" style="display:none" x-data="{ open: false }" class="relative">
      <button type="button" @click="open = !open" class="text-xs text-gray-300 dark:text-gray-600 hover:text-accent-500 dark:hover:text-accent-400 transition px-1">+ topic</button>
      <div x-show="open" @click.outside="open = false" class="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg p-3 w-64" style="display:none">
        <form method="post" action="/knowledge" hx-post="/knowledge" hx-target="#knowledge-map" hx-select="#knowledge-map" hx-swap="outerHTML" class="space-y-2">
          <input type="hidden" name="group" value="${category !== "Other" ? category : ""}" />
          <input type="text" name="topic" placeholder="topic_id (e.g. rust_lifetimes)" required class="w-full text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-accent-500" />
          <div class="flex items-center gap-2">
            <label class="text-xs text-gray-400 dark:text-gray-500 shrink-0">Confidence</label>
            <input type="number" name="confidence" value="5" min="0" max="10" class="w-16 text-sm bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2 py-1 text-gray-800 dark:text-gray-100 focus:outline-none focus:ring-2 focus:ring-accent-500" />
            <button type="submit" class="flex-1 px-3 py-1.5 rounded-lg text-sm font-medium bg-accent-600 text-white hover:bg-accent-500 transition">Add</button>
          </div>
        </form>
      </div>
    </div>
  </div>
  <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-8 gap-y-0">
    ${topics.map((entry) => {
      const rowId = domId("topic-row-", entry.topic);
      const conf = entry.confidence;
      const pct = Math.trunc((conf / 10) * 100);
      const color = conf >= 7 ? "bg-green-500" : conf >= 4 ? "bg-yellow-500" : "bg-red-500";
      const textColor =
        conf >= 7
          ? "text-green-600 dark:text-green-400"
          : conf >= 4
            ? "text-yellow-600 dark:text-yellow-400"
            : "text-red-600 dark:text-red-400";
      return html`
    <div id="${rowId}" class="flex items-center gap-2 py-1.5 border-b border-gray-100 dark:border-gray-800/50 group/row">
      <div x-show="editMode" style="display:none" x-data="{ open: false }" class="relative shrink-0 flex items-center">
        <button type="button" @click="open = !open" class="text-xs text-gray-200 dark:text-gray-700 hover:text-accent-500 dark:hover:text-accent-400 transition w-4 text-center opacity-0 group-hover/row:opacity-100" title="Move to group">⇄</button>
        <div x-show="open" @click.outside="open = false" class="absolute left-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg p-1 w-40" style="display:none">
          <form method="post" action="/knowledge/${encodeURIComponent(entry.topic)}/group" hx-post="/knowledge/${encodeURIComponent(entry.topic)}/group" hx-target="#knowledge-map" hx-select="#knowledge-map" hx-swap="outerHTML">
            <select name="group" onchange="this.form.requestSubmit()" class="w-full text-xs bg-transparent text-gray-700 dark:text-gray-200 px-2 py-1 focus:outline-none">
              <option value="Other" ${category === "Other" ? "selected" : ""}>Other (ungrouped)</option>
              ${groupOptions(category)}
            </select>
          </form>
        </div>
      </div>
      <div class="flex items-center gap-1 flex-1 min-w-0">
        <a x-show="!editMode" href="/lessons?search=${encodeURIComponent(entry.topic)}" class="text-sm text-gray-700 dark:text-gray-200 min-w-0 truncate hover:text-accent-600 dark:hover:text-accent-400 hover:underline transition" title="${entry.topic}">${entry.topic}</a>
        <span x-show="editMode" style="display:none" class="text-sm text-gray-700 dark:text-gray-200 min-w-0 truncate" title="${entry.topic}">${entry.topic}</span>
        <form x-show="editMode" style="display:none" method="post" action="/knowledge/${encodeURIComponent(entry.topic)}/delete" hx-post="/knowledge/${encodeURIComponent(entry.topic)}/delete" hx-target="#knowledge-map" hx-select="#knowledge-map" hx-swap="outerHTML" hx-confirm="Remove ${entry.topic} from your knowledge map?" class="shrink-0 flex items-center">
          <button type="submit" class="text-xs text-gray-200 dark:text-gray-700 hover:text-red-500 dark:hover:text-red-400 transition w-4 text-center opacity-0 group-hover/row:opacity-100" title="Remove topic">×</button>
        </form>
      </div>
      <form x-show="editMode" style="display:none" method="post" action="/knowledge/${encodeURIComponent(entry.topic)}" hx-post="/knowledge/${encodeURIComponent(entry.topic)}" hx-target="#${rowId}" hx-select="#${rowId}" hx-swap="outerHTML" class="shrink-0 flex items-center">
        <input type="hidden" name="delta" value="-1" />
        <button class="text-xs text-gray-300 dark:text-gray-600 hover:text-red-500 dark:hover:text-red-400 transition w-5 text-center leading-none">−</button>
      </form>
      <div class="w-20 h-1.5 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden shrink-0">
        <div class="${color} h-full rounded-full transition-all" style="width: ${pct}%"></div>
      </div>
      <form x-show="editMode" style="display:none" method="post" action="/knowledge/${encodeURIComponent(entry.topic)}" hx-post="/knowledge/${encodeURIComponent(entry.topic)}" hx-target="#${rowId}" hx-select="#${rowId}" hx-swap="outerHTML" class="shrink-0 flex items-center">
        <input type="hidden" name="delta" value="1" />
        <button class="text-xs text-gray-300 dark:text-gray-600 hover:text-green-600 dark:hover:text-green-400 transition w-5 text-center leading-none">+</button>
      </form>
      <span class="text-xs font-bold ${textColor} w-5 text-right shrink-0">${conf}</span>
    </div>`;
    })}
  </div>
</section>`;
})}
</div>`;

  return layout({
    title: "Profile — devcoach",
    currentPath: "/knowledge",
    uiTheme: d.uiTheme,
    body,
  });
}

// ── Lessons (lessons.html) ───────────────────────────────────────────────────

export interface LessonsSelected {
  period: string;
  category: string;
  level: string;
  project: string;
  repository: string;
  branch: string;
  commit: string;
  starred: boolean;
  /** "" = all, "1" = shared with me, "0" = my own. */
  imported: string;
  /** Exact sender name; implies imported = "1". */
  shared_by: string;
  search: string;
  feedback: string;
  date_from: string;
  date_to: string;
  sort: string;
  order: string;
}

export interface LessonsData {
  /** `?import=1` — open the import popover (after an error, or from a deep link). */
  importOpen: boolean;
  importError: "invalid" | null;
  lessons: Lesson[];
  allCategories: string[];
  allProjects: string[];
  allRepositories: string[];
  allBranches: string[];
  allCommits: string[];
  /** Every sender of a shared lesson, one dropdown entry each. */
  allSharedBy: string[];
  s: LessonsSelected;
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
  uiTheme: string;
  /** Whether onboarding has run (the knowledge table is not empty). */
  setUp: boolean;
  pacing: Pacing;
  /** The diagnostic command for this install, shown when there is no lesson yet. */
  doctor: DoctorHint;
}

const PERIOD_LABELS: Record<string, string> = {
  all: "All time",
  today: "Today",
  week: "Last 7 days",
  month: "Last 30 days",
  year: "Last year",
};
const FEEDBACK_LABELS: Record<string, string> = {
  know: "✓ Knew it",
  understood: "💡 Understood",
  dont_know: "✗ Couldn't follow",
  none: "— No response",
};
const LEVEL_EMOJI: Record<string, string> = { junior: "🟢", mid: "🟡", senior: "🔴" };

function lessonsQs(s: LessonsSelected, overrides: Record<string, string> = {}): string {
  const params: Record<string, string> = {
    period: s.period,
    category: s.category,
    level: s.level,
    project: s.project,
    repository: s.repository,
    branch: s.branch,
    commit: s.commit,
    feedback: s.feedback,
    imported: s.imported,
    shared_by: s.shared_by,
    search: s.search,
    date_from: s.date_from,
    date_to: s.date_to,
    sort: s.sort,
    order: s.order,
  };
  if (s.starred) params.starred = "1";
  Object.assign(params, overrides);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  return `?${q.toString()}`;
}

interface ActiveFilter {
  label: string;
  /** The same list without this filter. */
  clear: string;
  /** A period or a date range — what "Search all time" drops. */
  time?: true;
  star?: true;
}

/** Lessons exist, the filters hide them all: name the filters, offer the two ways out. */
function filteredEmpty(s: LessonsSelected, filters: ActiveFilter[]): Html {
  const name = (f: ActiveFilter) =>
    html`<span class="font-semibold text-gray-700 dark:text-gray-200">${f.label}</span>`;
  const time = filters.find((f) => f.time);
  const others = andList(filters.filter((f) => !f.time).map(name));
  const linkClass =
    "text-accent-700 dark:text-accent-300 underline underline-offset-2 hover:text-accent-600 dark:hover:text-accent-200";
  return html`<section id="lessons-filtered-empty" class="max-w-lg mx-auto py-16 text-center text-sm text-gray-500 dark:text-gray-400">
  <p>${others.length ? html`No lessons match ${others}${time ? html` in ${name(time)}` : ""}.` : html`No lessons in ${time ? name(time) : ""}.`}</p>
  <p class="mt-2">${time ? html`<a href="${lessonsQs(s, { period: "all", date_from: "", date_to: "" })}" class="${linkClass}">Search all time</a> · ` : ""}<a href="/lessons" class="${linkClass}">Clear every filter</a></p>
</section>`;
}

export function lessonsPage(d: LessonsData): Html {
  const s = d.s;
  const customDate = Boolean(s.date_from || s.date_to);
  const periodLabel = customDate
    ? s.date_from && s.date_to
      ? `${s.date_from} → ${s.date_to}`
      : s.date_from
        ? `From ${s.date_from}`
        : `Until ${s.date_to}`
    : (PERIOD_LABELS[s.period] ?? "All time");
  const feedbackLabel = s.feedback ? (FEEDBACK_LABELS[s.feedback] ?? "Feedback") : "Feedback";
  const sharedLabel = s.shared_by
    ? `🤝 from ${s.shared_by}`
    : s.imported === "1"
      ? "🤝 Shared with me"
      : s.imported === "0"
        ? "👤 My own"
        : "🤝 Shared";
  // Every active filter once: the chips above the list and the sentence of the filtered-empty state.
  const candidates: (ActiveFilter | false | "")[] = [
    customDate && {
      label: `📅 ${periodLabel}`,
      clear: lessonsQs(s, { date_from: "", date_to: "" }),
      time: true,
    },
    s.period !== "all" &&
      !customDate && {
        label: `🕐 ${periodLabel}`,
        clear: lessonsQs(s, { period: "all" }),
        time: true,
      },
    s.feedback && {
      label: FEEDBACK_LABELS[s.feedback] ?? s.feedback,
      clear: lessonsQs(s, { feedback: "" }),
    },
    s.starred && { label: "★ Starred", clear: lessonsQs({ ...s, starred: false }), star: true },
    (s.imported || s.shared_by) && {
      label: sharedLabel,
      clear: lessonsQs(s, { imported: "", shared_by: "" }),
    },
    s.search && { label: `🔍 "${s.search}"`, clear: lessonsQs(s, { search: "" }) },
    s.category && { label: s.category, clear: lessonsQs(s, { category: "" }) },
    s.level && {
      label: `${LEVEL_EMOJI[s.level] ?? ""} ${s.level}`,
      clear: lessonsQs(s, { level: "" }),
    },
    s.project && { label: `📁 ${s.project}`, clear: lessonsQs(s, { project: "" }) },
    s.repository && { label: `⎇ ${s.repository}`, clear: lessonsQs(s, { repository: "" }) },
    s.branch && { label: `⎇ ${s.branch}`, clear: lessonsQs(s, { branch: "" }) },
    s.commit && { label: s.commit.slice(0, 7), clear: lessonsQs(s, { commit: "" }) },
  ];
  const activeFilters = candidates.filter((f): f is ActiveFilter => Boolean(f));
  const anyFilter = activeFilters.length > 0;
  // [imported value, sender, label] — the sender travels in data attributes, never in a JS literal.
  const sharedOptions: [string, string, string][] = [
    ["", "", "All lessons"],
    ["0", "", "👤 My own"],
    ["1", "", "🤝 Shared with me"],
    ...d.allSharedBy.map((name): [string, string, string] => ["1", name, `🤝 from ${name}`]),
  ];
  const levelTextColor: Record<string, string> = {
    junior: "text-teal-600 dark:text-teal-400 bg-teal-50 dark:bg-teal-900/20",
    mid: "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20",
    senior: "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-900/20",
  };

  const chip = (label: string, clearUrl: string) =>
    html`<span class="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-full text-xs bg-accent-50 dark:bg-accent-900/20 text-accent-700 dark:text-accent-300 border border-accent-200 dark:border-accent-800">${label}<a href="${clearUrl}" class="ml-0.5 w-4 h-4 flex items-center justify-center rounded-full hover:bg-accent-200 dark:hover:bg-accent-700 transition">×</a></span>`;

  const sortTh = (label: string, col: string, extra = "") => {
    const active = s.sort === col;
    const next = active && s.order === "desc" ? "asc" : "desc";
    return html`<th class="px-3 py-3 whitespace-nowrap relative overflow-hidden text-ellipsis ${extra}">
      <a href="${lessonsQs(s, { sort: col, order: next })}" class="hover:text-gray-700 dark:hover:text-gray-200 transition group/sort">${label}
        ${
          active
            ? html`<span class="text-accent-400">${s.order === "asc" ? "↑" : "↓"}</span>`
            : html`<span class="text-gray-200 dark:text-gray-700 group-hover/sort:text-gray-400 dark:group-hover/sort:text-gray-500 transition">↕</span>`
        }
      </a></th>`;
  };

  const caret = html`<svg class="w-3 h-3 opacity-60" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7"/></svg>`;

  const head = html`<link rel="stylesheet" href="/static/vendor/flatpickr.min.css" />
<style>
  .dark .flatpickr-calendar { background:rgb(var(--dc-gray-900)); border-color:rgb(var(--dc-gray-700)); }
  .dark .flatpickr-day { color:rgb(var(--dc-gray-200)); }
  .dark .flatpickr-day:hover { background:rgb(var(--dc-gray-800)); }
  .flatpickr-day.selected, .flatpickr-day.startRange, .flatpickr-day.endRange, .dark .flatpickr-day.inRange { background:rgb(var(--dc-accent-600)); border-color:rgb(var(--dc-accent-600)); color:white; }
  .flatpickr-day.today { border-color:rgb(var(--dc-accent-500)); }
  .dark .flatpickr-months, .dark .flatpickr-month { background:rgb(var(--dc-gray-900)); color:rgb(var(--dc-gray-200)); fill:rgb(var(--dc-gray-200)); }
  .dark .flatpickr-current-month, .dark .flatpickr-monthDropdown-months { color:rgb(var(--dc-gray-200)); background:rgb(var(--dc-gray-900)); }
  .dark .flatpickr-weekday { color:rgb(var(--dc-gray-400)); background:rgb(var(--dc-gray-900)); }
  .dark .flatpickr-prev-month svg, .dark .flatpickr-next-month svg { fill:rgb(var(--dc-gray-400)); }
</style>`;

  const countLabel =
    d.total === 0
      ? "No lessons"
      : d.totalPages === 1
        ? `${d.total} lesson${d.total !== 1 ? "s" : ""}`
        : `${(d.page - 1) * d.perPage + 1}–${Math.min(d.page * d.perPage, d.total)} of ${d.total}`;

  const pageIds = JSON.stringify(d.lessons.map((l) => l.id));
  const body = html`
<div :class="selectMode && 'dc-selecting'" x-data="{ selectMode: false, selected: [], confirmOpen: false, shareOpen: false, sharePos: { left: 0, top: null, bottom: null }, openShare(btn) { const r = btn.getBoundingClientRect(); const w = 320; const left = Math.max(8, Math.min(r.right - w, innerWidth - w - 8)); const below = innerHeight - r.bottom > 380; this.sharePos = { left, top: below ? r.bottom + 6 : null, bottom: below ? null : innerHeight - r.top + 6 }; this.shareOpen = true }, toggle(id) { const i = this.selected.indexOf(id); if (i < 0) this.selected.push(id); else this.selected.splice(i, 1) }, setAll(ids, on) { this.selected = on ? ids.slice() : [] }, selectedTitles() { const rows = Array.from(document.querySelectorAll('tr[data-id]')); return this.selected.map((id) => { const r = rows.find((x) => x.dataset.id === id); return r ? r.dataset.title : id }) }, leave() { this.selectMode = false; this.selected = []; this.shareOpen = false; this.confirmOpen = false } }" @keydown.escape.window="leave()">
<form id="filter-form" method="get" action="/lessons">
  <input type="hidden" name="period" id="h-period" value="${s.period}">
  <input type="hidden" name="date_from" id="h-date-from" value="${s.date_from}">
  <input type="hidden" name="date_to" id="h-date-to" value="${s.date_to}">
  <input type="hidden" name="feedback" id="h-feedback" value="${s.feedback}">
  <input type="hidden" name="starred" id="h-starred" value="${s.starred ? "1" : ""}">
  <input type="hidden" name="imported" id="h-imported" value="${s.imported}">
  <input type="hidden" name="shared_by" id="h-shared-by" value="${s.shared_by}">
  <input type="hidden" name="category" value="${s.category}">
  <input type="hidden" name="level" id="h-level" value="${s.level}">
  <input type="hidden" name="project" value="${s.project}">
  <input type="hidden" name="repository" value="${s.repository}">
  <input type="hidden" name="branch" value="${s.branch}">
  <input type="hidden" name="commit" value="${s.commit}">

  <div class="flex items-center gap-3 mb-4">
    <div class="relative flex-1">
      <span class="absolute inset-y-0 left-3.5 flex items-center text-gray-400 pointer-events-none text-sm">🔍</span>
      <input type="text" name="search" value="${s.search}" placeholder="Search lessons…" autocomplete="off" class="w-full pl-9 pr-10 py-3 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-800 dark:text-gray-100 placeholder-gray-400 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-accent-500 focus:border-transparent" />
      ${s.search ? html`<button type="submit" name="search" value="" class="absolute inset-y-0 right-3 flex items-center text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 text-xl leading-none">×</button>` : ""}
    </div>
    <p class="text-sm text-gray-400 dark:text-gray-500 whitespace-nowrap shrink-0">${countLabel}</p>
  </div>

  <div class="flex flex-wrap items-center gap-2 mb-3">
    <button type="button" onclick="var h=document.getElementById('h-starred'); h.value=h.value?'':'1'; document.getElementById('filter-form').submit()"
            class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition ${s.starred ? "bg-yellow-400 text-yellow-900 border-yellow-400" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-yellow-400 hover:text-yellow-500"}">★ Starred</button>

    <div class="relative" x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open = false">
      <button type="button" @click="open = !open" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition ${s.imported || s.shared_by ? "bg-accent-600 text-white border-accent-600" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400"}">${sharedLabel}${caret}</button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute left-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-52 p-1 overflow-hidden" style="display:none">
        ${sharedOptions.map(([val, name, lbl]) => {
          const active = s.imported === val && s.shared_by === name;
          return html`<button type="button" data-imported="${val}" data-shared-by="${name}" onclick="var d=this.dataset; document.getElementById('h-imported').value=d.imported; document.getElementById('h-shared-by').value=d.sharedBy; document.getElementById('filter-form').submit()" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center justify-between ${active ? "bg-accent-50 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 font-medium" : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"}"><span class="truncate">${lbl}</span>${active ? html`<span class="text-accent-500 ml-auto">✓</span>` : ""}</button>`;
        })}
      </div>
    </div>

    <div class="relative" x-data="periodPicker()" @keydown.escape="close()">
      <button type="button" @click="toggle()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition ${customDate || s.period !== "all" ? "bg-accent-600 text-white border-accent-600" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400"}">
        <span>📅</span><span x-text="label">${periodLabel}</span>${caret}
      </button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" x-transition:leave="transition ease-in duration-75" x-transition:leave-start="opacity-100 scale-100" x-transition:leave-end="opacity-0 scale-95" @click.outside="close()" class="absolute left-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-64 overflow-hidden" style="display:none">
        <div class="p-1">
          ${(Object.entries(PERIOD_LABELS) as [string, string][]).map(([val, lbl]) => {
            const sel = s.period === val && !customDate;
            return html`<button type="button" @click="selectPreset('${val}', '${lbl}')" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center justify-between ${sel ? "bg-accent-50 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 font-medium" : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"}">${lbl}${sel ? html`<span class="text-accent-500">✓</span>` : ""}</button>`;
          })}
        </div>
        <div class="border-t border-gray-100 dark:border-gray-800 p-1">
          <button type="button" @click="showCustom = !showCustom" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center justify-between ${customDate ? "bg-accent-50 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 font-medium" : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"}">
            <span>Custom range</span>
            <svg class="w-3 h-3 opacity-60 transition-transform" :class="showCustom ? 'rotate-180' : ''" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7"/></svg>
          </button>
          <div x-show="showCustom" class="px-2 pb-2 pt-1">
            <input type="text" x-ref="fp" placeholder="Select date range…" class="w-full text-xs bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg px-2 py-1.5 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-accent-500 cursor-pointer" />
          </div>
        </div>
      </div>
    </div>

    <div class="relative" x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open = false">
      <button type="button" @click="open = !open" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition ${s.feedback ? "bg-accent-600 text-white border-accent-600" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400"}">${feedbackLabel}${caret}</button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute left-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-44 p-1 overflow-hidden" style="display:none">
        ${(
          [
            ["", "All feedback"],
            ["know", "✓ Knew it"],
            ["understood", "💡 Understood"],
            ["dont_know", "✗ Couldn't follow"],
            ["none", "— No response"],
          ] as [string, string][]
        ).map(
          ([val, lbl]) =>
            html`<button type="button" onclick="document.getElementById('h-feedback').value='${val}'; document.getElementById('filter-form').submit()" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center justify-between ${s.feedback === val ? "bg-accent-50 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 font-medium" : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"}">${lbl}${s.feedback === val ? html`<span class="text-accent-500 ml-auto">✓</span>` : ""}</button>`,
        )}
      </div>
    </div>

    <div class="relative" x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open = false">
      <button type="button" @click="open = !open" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition ${s.level ? "bg-accent-600 text-white border-accent-600" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400"}">${s.level ? `${LEVEL_EMOJI[s.level] ?? ""} ${s.level}` : "Level"}${caret}</button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute left-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-40 p-1 overflow-hidden" style="display:none">
        ${(
          [
            ["", "All levels"],
            ["junior", "🟢 Junior"],
            ["mid", "🟡 Mid"],
            ["senior", "🔴 Senior"],
          ] as [string, string][]
        ).map(
          ([val, lbl]) =>
            html`<button type="button" onclick="document.getElementById('h-level').value='${val}'; document.getElementById('filter-form').submit()" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center justify-between ${s.level === val ? "bg-accent-50 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 font-medium" : "text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"}">${lbl}${s.level === val ? html`<span class="text-accent-500 ml-auto">✓</span>` : ""}</button>`,
        )}
      </div>
    </div>

    ${
      d.allCategories.length ||
      d.allProjects.length ||
      d.allRepositories.length ||
      d.allBranches.length ||
      d.allCommits.length
        ? html`<div class="relative" x-data="{ open: false }" @click.outside="open = false" @keydown.escape="open = false">
      <button type="button" @click="open = !open" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition ${s.category || s.project || s.repository || s.branch || s.commit ? "bg-accent-600 text-white border-accent-600" : "bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400"}">Filters${caret}</button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute left-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-64 p-3 space-y-2.5" style="display:none">
        ${d.allCategories.length ? html`<div><label class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Category</label><select name="category" onchange="this.form.submit()" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500"><option value="">All categories</option>${d.allCategories.map((cat) => html`<option value="${cat}" ${s.category === cat ? "selected" : ""}>${cat}</option>`)}</select></div>` : ""}
        ${d.allProjects.length ? html`<div><label class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Project</label><select name="project" onchange="this.form.submit()" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500"><option value="">All projects</option>${d.allProjects.map((p) => html`<option value="${p}" ${s.project === p ? "selected" : ""}>${p}</option>`)}</select></div>` : ""}
        ${d.allRepositories.length ? html`<div><label class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Repository</label><select name="repository" onchange="this.form.submit()" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500"><option value="">All repositories</option>${d.allRepositories.map((r) => html`<option value="${r}" ${s.repository === r ? "selected" : ""}>${r}</option>`)}</select></div>` : ""}
        ${d.allBranches.length ? html`<div><label class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Branch</label><input type="text" name="branch" value="${s.branch}" placeholder="e.g. main" list="branch-list" autocomplete="off" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500" /><datalist id="branch-list">${d.allBranches.map((b) => html`<option value="${b}">`)}</datalist></div>` : ""}
        ${d.allCommits.length ? html`<div><label class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Commit</label><input type="text" name="commit" value="${s.commit}" placeholder="hash prefix…" list="commit-list" autocomplete="off" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs font-mono focus:outline-none focus:ring-2 focus:ring-accent-500" /><datalist id="commit-list">${d.allCommits.map((c) => html`<option value="${c.slice(0, 7)}">`)}</datalist></div>` : ""}
        <button type="submit" class="w-full bg-accent-600 hover:bg-accent-500 text-white rounded-lg px-3 py-1.5 text-xs font-medium transition">Apply</button>
      </div>
    </div>`
        : ""
    }

    ${anyFilter ? html`<a href="/lessons" class="ml-auto text-xs text-gray-400 hover:text-gray-700 dark:hover:text-white transition">Clear all</a>` : ""}

    ${moreMenu(
      html`<button type="button" @click="selectMode = true; open = false" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center gap-2 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"><span class="w-4 h-4 inline-flex items-center justify-center shrink-0 text-[13px] leading-none" aria-hidden="true">🗑</span>Delete lessons…</button>
        <button type="button" @click="window.resetLessonColumns && window.resetLessonColumns(); open = false" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center gap-2 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"><svg class="w-4 h-4 shrink-0 text-gray-400 dark:text-gray-500" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><rect x="2.5" y="4" width="15" height="12" rx="2"/><path d="M7.5 4v12M12.5 4v12"/></svg>Reset column widths</button>`,
      anyFilter ? "" : "ml-auto",
      'x-show="!selectMode"',
    )}
    <button type="button" x-show="selectMode" style="display:none" @click="leave()" class="${anyFilter ? "" : "ml-auto"} inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400">✕ Cancel</button>
    <div class="relative" x-data="{ open: ${String(d.importOpen)} }" @click.outside="open = false" @keydown.escape="open = false">
      <button type="button" @click="open = !open" title="Import a lesson someone shared" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">＋ Import</button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-80 p-3 space-y-2.5" style="display:none">
        <p class="text-xs text-gray-500 dark:text-gray-400">Paste the lesson code, the link, a URL or the whole text — or drop a <code>.devcoach.md</code> anywhere on this page.</p>
        ${d.importError === "invalid" ? html`<p class="text-xs text-rose-600 dark:text-rose-400">That doesn't look like a devcoach lesson — copy the whole text again.</p>` : ""}
        <textarea name="text" form="import-form" rows="4" placeholder="devcoach:lesson:1:…" autocomplete="off" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500 font-mono" x-ref="importText" x-effect="if (open) $nextTick(() => $refs.importText.focus())"></textarea>
        <div class="flex items-center gap-2">
          <label class="cursor-pointer text-xs text-gray-500 dark:text-gray-400 hover:text-accent-600 dark:hover:text-accent-400 transition">📄 Choose file<input id="import-file" type="file" name="file" form="import-form" accept=".md,.json,.txt" class="hidden" onchange="document.getElementById('import-form').submit()" /></label>
          <button type="submit" form="import-form" class="ml-auto bg-accent-600 hover:bg-accent-500 text-white rounded-lg px-3 py-1.5 text-xs font-medium transition">Import</button>
        </div>
      </div>
    </div>
  </div>

  ${
    anyFilter
      ? html`<div class="flex flex-wrap gap-1.5 mb-4">
    ${activeFilters.map((f) =>
      f.star
        ? html`<span class="inline-flex items-center gap-1 pl-2.5 pr-1 py-0.5 rounded-full text-xs bg-yellow-50 dark:bg-yellow-900/20 text-yellow-700 dark:text-yellow-300 border border-yellow-200 dark:border-yellow-800">${f.label}<a href="${f.clear}" class="ml-0.5 w-4 h-4 flex items-center justify-center rounded-full hover:bg-yellow-200 dark:hover:bg-yellow-700 transition">×</a></span>`
        : chip(f.label, f.clear),
    )}
  </div>`
      : ""
  }
</form>
<form id="import-form" method="post" action="/lessons/import" enctype="multipart/form-data" class="hidden"><input type="hidden" name="from" value="lessons" /></form>
<div id="drop-hint" class="hidden fixed inset-0 z-[60] bg-accent-500/10 border-4 border-dashed border-accent-400 pointer-events-none items-center justify-center"><p class="bg-white dark:bg-gray-900 text-accent-700 dark:text-accent-300 font-semibold rounded-xl px-6 py-3 shadow-lg">Drop to import the lesson</p></div>

${
  d.lessons.length
    ? html`<div class="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
  <table class="w-full text-sm table-fixed" data-resizable="lessons">
    <colgroup>
      <col data-col="star" style="width:2.75rem" />
      <col data-col="date" data-min="96" style="width:8rem" />
      <col data-col="topic" data-min="88" class="hidden sm:table-column" style="width:11rem" />
      <col data-col="title" data-flex data-min="220" />
      <col data-col="level" data-min="88" style="width:5.5rem" />
      <col data-col="categories" data-min="120" class="hidden lg:table-column" style="width:24%" />
      <col data-col="feedback" data-min="112" class="hidden xl:table-column" style="width:7rem" />
      <col data-col="share" style="width:2.5rem" />
    </colgroup>
    <thead>
      <tr class="bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-800 text-left text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
        <th class="px-3 py-3"><input type="checkbox" tabindex="-1" aria-label="Select all on this page" class="dc-check" x-show="selectMode" style="display:none" :checked="selected.length > 0 && ${pageIds}.every((id) => selected.includes(id))" @change="setAll(${pageIds}, $event.target.checked)" /></th>
        ${sortTh("Date", "timestamp")}
        ${sortTh("Topic", "topic_id", "hidden sm:table-cell")}
        ${sortTh("Title", "title")}
        ${sortTh("Level", "level")}
        <th class="px-3 py-3 hidden lg:table-cell relative overflow-hidden text-ellipsis">Categories</th>
        ${sortTh("Feedback", "feedback", "hidden xl:table-cell")}
        <th class="px-2 py-3 w-8"><span class="sr-only">Share</span></th>
      </tr>
    </thead>
    <tbody class="divide-y divide-gray-100 dark:divide-gray-800">
      ${d.lessons.map((lesson) => {
        const rowId = domId("lesson-row-", lesson.id);
        const date = localDate(lesson.timestamp);
        const tip = localDateTime(lesson.timestamp);
        return html`<tr id="${rowId}" data-id="${lesson.id}" data-title="${lesson.title}" data-href="/lessons/${encodeURIComponent(lesson.id)}" class="hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors group cursor-pointer" tabindex="0" role="link" @click="if (selectMode) toggle($el.dataset.id); else if (!$event.target.closest('a, button, input, label')) window.location = $el.dataset.href" @keydown.enter="if (selectMode) toggle($el.dataset.id); else if ($event.target === $el) window.location = $el.dataset.href" @keydown.space.prevent="selectMode && toggle($el.dataset.id)" :class="selected.includes($el.dataset.id) && 'bg-accent-50 dark:bg-accent-900/20'">
        <td class="px-3 py-3">
          <form x-show="!selectMode" method="post" action="/lessons/${encodeURIComponent(lesson.id)}/star" hx-post="/lessons/${encodeURIComponent(lesson.id)}/star" hx-target="#${rowId}" hx-select="#${rowId}" hx-swap="outerHTML">
            <input type="hidden" name="starred" value="${lesson.starred ? "0" : "1"}" />
            <input type="hidden" name="next" value="/lessons${lessonsQs(s)}" />
            <button type="submit" title="${lesson.starred ? "Unstar" : "Star"}" class="w-6 text-lg text-center leading-none transition ${lesson.starred ? "text-yellow-400 hover:text-yellow-300" : "text-gray-300 dark:text-gray-600 hover:text-yellow-400"}">${lesson.starred ? "★" : "☆"}</button>
          </form>
          <input type="checkbox" tabindex="-1" aria-hidden="true" class="dc-check pointer-events-none" x-show="selectMode" style="display:none" :checked="selected.includes($el.closest('tr').dataset.id)" />
        </td>
        <td class="px-3 py-3 whitespace-nowrap tabular-nums relative group/date">
          <span class="text-gray-400 dark:text-gray-500 cursor-default" data-ts="${lesson.timestamp}">${date}</span>
          <div class="absolute z-10 bottom-full left-0 mb-1 px-2 py-1 rounded bg-gray-800 dark:bg-gray-700 text-white text-xs whitespace-nowrap pointer-events-none opacity-0 group-hover/date:opacity-100 transition-opacity duration-150">${tip}</div>
        </td>
        <td class="px-3 py-3 hidden sm:table-cell"><span class="block truncate text-xs font-mono text-cyan-600 dark:text-cyan-400">${lesson.topic_id}</span>${lesson.imported ? html`<span class="block text-[11px] text-gray-400 dark:text-gray-500 truncate max-w-[10rem]" title="This lesson was shared with you">🤝 ${lesson.shared_by ?? "anonymous"}</span>` : ""}</td>
        <td class="px-3 py-3"><a href="/lessons/${encodeURIComponent(lesson.id)}" class="font-semibold text-[15px] leading-snug text-gray-800 dark:text-gray-100 hover:text-accent-600 dark:hover:text-accent-400 transition line-clamp-2">${lesson.title}</a></td>
        <td class="px-3 py-3"><a href="${lessonsQs(s, { level: lesson.level })}" class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${levelTextColor[lesson.level] ?? ""} hover:ring-2 hover:ring-current hover:ring-offset-1 transition-shadow">${lesson.level}</a></td>
        <td class="px-3 py-3 hidden lg:table-cell"><div class="flex flex-wrap gap-1">${lesson.categories.map((cat) => html`<a href="${lessonsQs(s, { category: cat })}" class="inline-flex items-center px-1.5 py-0.5 rounded text-xs bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-accent-100 dark:hover:bg-accent-900/40 hover:text-accent-700 dark:hover:text-accent-300 transition-colors">${cat}</a>`)}</div></td>
        <td class="px-3 py-3 hidden xl:table-cell">${lesson.feedback === "know" ? html`<span class="text-xs text-teal-600 dark:text-teal-400 font-medium">✓ Knew it</span>` : lesson.feedback === "understood" ? html`<span class="text-xs text-accent-500 dark:text-accent-400 font-medium">💡 Understood</span>` : lesson.feedback === "dont_know" ? html`<span class="text-xs text-rose-500 dark:text-rose-400 font-medium">✗ Couldn't follow</span>` : ""}</td>
        <td class="px-2 py-3 text-center"><button type="button" hx-get="/lessons/${encodeURIComponent(lesson.id)}/share?format=panel" hx-target="#share-modal-body" hx-swap="innerHTML" @click="openShare($el)" title="Share this lesson" aria-label="Share this lesson" class="inline-flex text-gray-400 dark:text-gray-500 hover:text-accent-500 dark:hover:text-accent-400 transition opacity-0 group-hover:opacity-100 focus-visible:opacity-100"><svg class="w-4 h-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 14 14 6M8 6h6v6"/></svg></button></td>
      </tr>`;
      })}
    </tbody>
  </table>
</div>
${
  d.totalPages > 1
    ? html`<div class="flex items-center justify-between mt-4">
  <p class="text-xs text-gray-400 dark:text-gray-500">Page ${d.page} of ${d.totalPages}</p>
  <div class="flex items-center gap-1">
    ${
      d.page > 1
        ? html`<a href="${lessonsQs(s, { page: String(d.page - 1) })}" class="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-accent-400 transition">← Prev</a>`
        : html`<span class="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-100 dark:border-gray-800 text-gray-300 dark:text-gray-600 cursor-not-allowed">← Prev</span>`
    }
    ${pageNumbers(d.page, d.totalPages).map((p) =>
      p === 0
        ? html`<span class="text-gray-400 dark:text-gray-600 text-xs px-1">…</span>`
        : p === d.page
          ? html`<span class="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-accent-600 text-white border border-accent-600">${p}</span>`
          : html`<a href="${lessonsQs(s, { page: String(p) })}" class="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-accent-400 transition">${p}</a>`,
    )}
    ${
      d.page < d.totalPages
        ? html`<a href="${lessonsQs(s, { page: String(d.page + 1) })}" class="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-accent-400 transition">Next →</a>`
        : html`<span class="inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-100 dark:border-gray-800 text-gray-300 dark:text-gray-600 cursor-not-allowed">Next →</span>`
    }
  </div>
</div>`
    : ""
}`
    : anyFilter
      ? filteredEmpty(s, activeFilters)
      : lessonsEmpty(d)
}
<div x-show="selectMode" style="display:none" x-transition:enter="transition ease-out duration-150" x-transition:enter-start="opacity-0 translate-y-2" x-transition:enter-end="opacity-100 translate-y-0" class="fixed inset-x-0 bottom-0 z-50 border-t border-gray-200 dark:border-gray-800 bg-white/95 dark:bg-gray-900/95 backdrop-blur px-4 sm:px-6 py-3">
  <div class="max-w-7xl mx-auto flex items-center gap-3">
    <button type="button" @click="leave()" class="inline-flex items-center px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">Cancel</button>
    <div class="ml-auto flex items-center gap-3">
      <p class="text-sm text-gray-700 dark:text-gray-200 tabular-nums"><span x-text="selected.length"></span> selected</p>
      <button type="button" x-show="selected.length" style="display:none" @click="selected = []" class="text-xs text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 transition">Clear</button>
      <button type="button" :disabled="!selected.length" @click="confirmOpen = true" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-rose-600 text-white border-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:cursor-not-allowed">🗑 Delete selected</button>
    </div>
  </div>
</div>
${dangerDialog(
  "confirmOpen",
  "confirmOpen = false",
  html`<span x-text="selected.length === 1 ? 'Delete this lesson?' : 'Delete ' + selected.length + ' lessons?'"></span>`,
  html`<ul class="max-h-40 overflow-y-auto space-y-1 text-gray-700 dark:text-gray-200">
      <template x-for="t in selectedTitles().slice(0, 6)" :key="t"><li class="truncate">· <span x-text="t"></span></li></template>
    </ul>
    <p x-show="selected.length > 6" style="display:none" x-text="'…and ' + (selected.length - 6) + ' more'"></p>
    <p>They will be removed from your log. This cannot be undone.</p>`,
  html`<button type="button" @click="confirmOpen = false" class="inline-flex items-center px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">Cancel</button>
    <form method="post" action="/lessons/delete" class="contents">
      <template x-for="id in selected" :key="id"><input type="hidden" name="id" :value="id" /></template>
      <input type="hidden" name="next" value="/lessons${lessonsQs(s, { page: String(d.page) })}" />
      <button type="submit" :disabled="!selected.length" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-rose-600 text-white border-rose-600 hover:bg-rose-500" x-text="selected.length === 1 ? '🗑 Delete lesson' : '🗑 Delete ' + selected.length + ' lessons'">🗑 Delete</button>
    </form>`,
)}
<div x-show="shareOpen" style="display:none" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0" x-transition:enter-end="opacity-100" class="fixed inset-0 z-[70] pointer-events-none">
  <div @click.outside="shareOpen = false" :style="{ left: sharePos.left + 'px', top: sharePos.top != null ? sharePos.top + 'px' : 'auto', bottom: sharePos.bottom != null ? sharePos.bottom + 'px' : 'auto' }" role="dialog" aria-label="Share this lesson" class="absolute w-80 pointer-events-auto bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg p-4">
    <button type="button" @click="shareOpen = false" aria-label="Close" class="absolute top-2 right-2 w-7 h-7 inline-flex items-center justify-center rounded-lg text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition">✕</button>
    <div id="share-modal-body" class="space-y-3"><p class="text-xs text-gray-400 dark:text-gray-500">Loading…</p></div>
  </div>
</div>
</div>`;

  const scripts = html`<script src="/static/vendor/flatpickr.min.js"></script>
<script src="/static/relative-time.js"></script>
<script src="/static/table-resize.js"></script>
<script src="/static/share.js"></script>
<script>
function periodPicker() {
  return {
    open: false,
    showCustom: ${raw(customDate ? "true" : "false")},
    label: ${raw(jsonForScript(periodLabel))},
    fp: null,
    init() {
      const self = this;
      this.$watch('showCustom', val => {
        if (val && !this.fp) {
          this.fp = flatpickr(this.$refs.fp, {
            mode: 'range', dateFormat: 'Y-m-d', inline: false,
            ${raw(s.date_from ? `defaultDate: [${jsonForScript(s.date_from)}${s.date_to ? `, ${jsonForScript(s.date_to)}` : ""}],` : "")}
            onChange(dates) {
              if (dates.length === 2) {
                document.getElementById('h-date-from').value = self.fp.formatDate(dates[0], 'Y-m-d');
                document.getElementById('h-date-to').value = self.fp.formatDate(dates[1], 'Y-m-d');
                document.getElementById('h-period').value = '';
                document.getElementById('filter-form').submit();
              }
            }
          });
        }
      });
    },
    toggle() { this.open = !this.open; },
    close() { this.open = false; },
    selectPreset(val) {
      document.getElementById('h-period').value = val;
      document.getElementById('h-date-from').value = '';
      document.getElementById('h-date-to').value = '';
      document.getElementById('filter-form').submit();
    },
  };
}
</script>`;

  return layout({
    title: "Lessons — devcoach",
    currentPath: "/lessons",
    uiTheme: d.uiTheme,
    head,
    body,
    scripts,
  });
}

/** Windowed page list: 1, current±2, last, with 0 marking an ellipsis gap. */
function pageNumbers(page: number, totalPages: number): number[] {
  const out: number[] = [];
  let prev = 0;
  for (let p = 1; p <= totalPages; p++) {
    if (p === 1 || p === totalPages || (p >= page - 2 && p <= page + 2)) {
      if (prev && p - prev > 1) out.push(0);
      out.push(p);
      prev = p;
    }
  }
  return out;
}

// ── Lesson detail (lesson_detail.html) ───────────────────────────────────────

const REPO_DOMAINS: Record<string, string> = {
  github: "github.com",
  gitlab: "gitlab.com",
  bitbucket: "bitbucket.org",
};

/** Everything the share popover needs, pre-rendered server-side for the current name/context. */
export interface ShareState {
  id: string;
  open: boolean;
  name: string;
  includeContext: boolean;
  text: string;
  link: string;
}

/**
 * The popover's action row: the payloads travel as data-* attributes so a click copies
 * synchronously (Safari refuses clipboard writes after an await). Re-rendered by HTMX
 * whenever the name or the context checkbox changes.
 */
export function shareFragment(sh: ShareState): Html {
  const dl = `/lessons/${encodeURIComponent(sh.id)}/share?format=md&name=${encodeURIComponent(sh.name)}&include_context=${sh.includeContext ? "1" : "0"}`;
  return html`<div id="share-payloads" data-text="${sh.text}" data-link="${sh.link}" class="space-y-2">
  <div class="flex flex-wrap gap-2">
    <button type="button" onclick="copyShare('text', this)" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-gray-800 hover:bg-accent-100 dark:hover:bg-accent-900/40 text-gray-700 dark:text-gray-200 hover:text-accent-700 dark:hover:text-accent-300 transition">📋 Copy text</button>
    <button type="button" onclick="copyShare('link', this)" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-gray-800 hover:bg-accent-100 dark:hover:bg-accent-900/40 text-gray-700 dark:text-gray-200 hover:text-accent-700 dark:hover:text-accent-300 transition">🔗 Copy link</button>
    <a href="${dl}" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-gray-800 hover:bg-accent-100 dark:hover:bg-accent-900/40 text-gray-700 dark:text-gray-200 hover:text-accent-700 dark:hover:text-accent-300 transition">⬇ Download .md</a>
  </div>
  <p class="text-[11px] text-gray-400 dark:text-gray-500">${sh.name ? html`Shared by <span class="text-gray-600 dark:text-gray-300">${sh.name}</span>` : "Shared anonymously"} · ${sh.includeContext ? "includes project, branch and commit" : "only the lesson travels — no paths, no project"}.</p>
</div>`;
}

/**
 * The share panel (sender name, context toggle, the copy/download payloads). It lives inside the
 * lesson page's popover and, with `heading`, inside the lessons list's modal — the same route
 * (`?format=panel`) serves it there so the list never has to leave the page.
 */
export function sharePanel(lessonId: string, sh: ShareState, heading: string | null = null): Html {
  return html`
        <p class="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">Share this lesson</p>
        ${heading ? html`<p class="text-sm font-semibold text-gray-800 dark:text-gray-100 leading-snug">${heading}</p>` : ""}
        <form method="post" action="/lessons/${encodeURIComponent(lessonId)}/share" hx-post="/lessons/${encodeURIComponent(lessonId)}/share" hx-target="#share-payloads" hx-swap="outerHTML" hx-trigger="input delay:300ms, change" onsubmit="return false" class="space-y-2.5">
          <input type="hidden" name="persist" value="0" x-ref="persist" />
          <div>
            <label for="share-name" class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Your name</label>
            <input id="share-name" type="text" name="name" value="${sh.name}" maxlength="80" placeholder="anonymous" autocomplete="off" @input="$refs.persist.value = '0'" @change="$refs.persist.value = '1'" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500" />
          </div>
          <label class="flex items-start gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer"><input type="checkbox" name="include_context" value="1" ${sh.includeContext ? "checked" : ""} class="mt-0.5" /><span>Include where it happened <span class="text-gray-400 dark:text-gray-500">(project, branch, commit — never local paths)</span></span></label>
        </form>
        ${shareFragment(sh)}
`;
}

export function lessonDetailPage(d: {
  lesson: Lesson;
  uiTheme: string;
  share: ShareState;
  /** Flash after POST /lessons/import: freshly stored, or already in the log. */
  imported: "new" | "dup" | null;
  /** The course this lesson seeded, if any (newest). */
  course: { id: string; title: string; done: number; total: number; status: string } | null;
}): Html {
  const l = d.lesson;
  const sh = d.share;
  const levelClass =
    l.level === "junior"
      ? "text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/30 border-green-300 dark:border-green-700"
      : l.level === "mid"
        ? "text-yellow-700 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-900/30 border-yellow-300 dark:border-yellow-700"
        : "text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border-red-300 dark:border-red-700";

  const isLocal = l.repository_platform === "local";
  let repoUrl: string | null = null;
  if (isLocal && l.repository) repoUrl = `vscode://file/${l.repository}`;
  else if (l.repository_platform && REPO_DOMAINS[l.repository_platform] && l.repository)
    repoUrl = `https://${REPO_DOMAINS[l.repository_platform]}/${l.repository}`;
  let commitUrl: string | null = null;
  if (repoUrl && l.commit_hash && !isLocal) {
    commitUrl =
      l.repository_platform === "gitlab"
        ? `${repoUrl}/-/commit/${l.commit_hash}`
        : l.repository_platform === "bitbucket"
          ? `${repoUrl}/commits/${l.commit_hash}`
          : `${repoUrl}/commit/${l.commit_hash}`;
  }
  const hasMeta = Boolean(l.project || l.repository || l.branch || l.commit_hash || l.folder);
  const date = localDate(l.timestamp);
  const tip = localDateTime(l.timestamp);
  // One feedback POST re-renders both regions: the badge row (target) and, out of band,
  // the footer buttons — the markdown body is client-rendered, so a full-page swap would blank it.
  const feedbackHx = `hx-post="/lessons/${encodeURIComponent(l.id)}/feedback" hx-target="#lesson-meta" hx-select="#lesson-meta" hx-swap="outerHTML" hx-select-oob="#lesson-feedback:outerHTML"`;

  const body = html`
<div x-data="{ confirmOpen: false }" @keydown.escape.window="confirmOpen = false">
<div class="mb-4"><a href="/lessons" class="text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-white text-sm transition">← Back to lessons</a></div>
${
  d.imported
    ? html`<div class="mb-4 px-4 py-2 rounded-lg border text-sm bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-700 text-green-700 dark:text-green-300">${d.imported === "new" ? html`✓ Imported “${l.title}”${l.shared_by ? html`, shared by ${l.shared_by}` : ""}. It's in your log now — feedback works as usual and it never counts against your daily limit.` : html`“${l.title}” was already in your log — nothing changed.`}</div>`
    : ""
}
<div class="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-6">
  <div class="flex flex-wrap items-center gap-3 mb-2">
    <form id="lesson-star" method="post" action="/lessons/${encodeURIComponent(l.id)}/star" hx-post="/lessons/${encodeURIComponent(l.id)}/star" hx-target="#lesson-star" hx-select="#lesson-star" hx-swap="outerHTML">
      <input type="hidden" name="starred" value="${l.starred ? "0" : "1"}" />
      <input type="hidden" name="next" value="/lessons/${encodeURIComponent(l.id)}" />
      <button type="submit" title="${l.starred ? "Unstar" : "Star"}" class="w-6 text-center text-xl leading-none transition ${l.starred ? "text-yellow-400 hover:text-yellow-300" : "text-gray-300 dark:text-gray-600 hover:text-yellow-400"}">${l.starred ? "★" : "☆"}</button>
    </form>
    <h1 class="text-xl font-bold text-gray-900 dark:text-white flex-1 min-w-0">${l.title}</h1>
    <a href="/lessons?level=${l.level}" class="text-xs font-semibold px-2 py-0.5 rounded-full border ${levelClass} shrink-0 hover:ring-2 hover:ring-current hover:ring-offset-1 transition-shadow">${l.level}</a>
    ${moreMenu(
      html`<button type="button" @click="confirmOpen = true; open = false" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center gap-2 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 hover:!bg-rose-50 dark:hover:!bg-rose-900/30 hover:text-rose-700 dark:hover:text-rose-300"><span class="w-4 h-4 inline-flex items-center justify-center shrink-0 text-[13px] leading-none" aria-hidden="true">🗑</span>Delete lesson…</button>`,
      "shrink-0",
    )}
    <div class="relative shrink-0" x-data="{ open: ${String(sh.open)} }" @click.outside="open = false" @keydown.escape="open = false">
      <button type="button" @click="open = !open" title="Share this lesson" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">↗ Share</button>
      <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-80 p-4 space-y-3" style="display:none">
        ${sharePanel(l.id, sh)}
      </div>
    </div>
  </div>
  <div id="lesson-meta" class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 dark:text-gray-400 mb-5">
    <span class="relative group/date cursor-default">🗓 <span data-ts="${l.timestamp}">${date}</span>
      <span class="absolute z-10 bottom-full left-0 mb-1 px-2 py-1 rounded bg-gray-800 dark:bg-gray-700 text-white text-xs whitespace-nowrap pointer-events-none opacity-0 group-hover/date:opacity-100 transition-opacity duration-150">${tip}</span>
    </span>
    <span>🏷 <span class="text-cyan-600 dark:text-cyan-400">${l.topic_id}</span></span>
    ${l.imported ? html`<span title="This lesson was shared with you">🤝 shared by <span class="text-gray-700 dark:text-gray-200">${l.shared_by ?? "anonymous"}</span></span>` : ""}
    ${d.course ? html`<a href="/courses/${encodeURIComponent(d.course.id)}" title="${d.course.title}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-accent-50 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 border border-accent-200 dark:border-accent-700 hover:border-accent-400 transition">🎓 Course · ${d.course.done}/${d.course.total}${d.course.status === "completed" ? " ✓" : ""}</a>` : ""}
    ${l.categories.map((cat) => html`<a href="/lessons?category=${encodeURIComponent(cat)}" class="inline-block bg-gray-100 dark:bg-gray-800 hover:bg-accent-50 dark:hover:bg-accent-900/50 text-gray-600 dark:text-gray-300 text-xs rounded px-2 py-0.5 transition border border-gray-200 dark:border-gray-700 hover:border-accent-400 dark:hover:border-accent-600">${cat}</a>`)}
    ${
      l.feedback
        ? html`${
            l.feedback === "know"
              ? html`<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 border border-green-200 dark:border-green-700">✓ I knew this</span>`
              : l.feedback === "understood"
                ? html`<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-accent-100 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 border border-accent-200 dark:border-accent-700">💡 Understood</span>`
                : html`<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400 border border-red-200 dark:border-red-700">✗ Couldn't follow</span>`
          }
        <form method="post" action="/lessons/${encodeURIComponent(l.id)}/feedback" ${raw(feedbackHx)}><input type="hidden" name="feedback" value="clear" /><input type="hidden" name="next" value="/lessons/${encodeURIComponent(l.id)}" /><button type="submit" class="text-xs text-gray-400 dark:text-gray-600 hover:text-gray-600 dark:hover:text-gray-400 transition">Clear</button></form>`
        : ""
    }
  </div>
  <div class="my-5 pl-4 border-l-4 border-accent-400 dark:border-accent-500 bg-accent-50 dark:bg-accent-950/40 rounded-r-lg py-3 pr-4">
    <p class="text-xs font-semibold uppercase tracking-wide text-accent-500 dark:text-accent-400 mb-1">TL;DR</p>
    <div id="summary-content" hx-disable class="markdown-body text-sm text-accent-900 dark:text-accent-100"></div>
  </div>
  <div id="body-content" hx-disable class="markdown-body"></div>
  ${l.task_context ? html`<div class="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 text-sm text-gray-500 dark:text-gray-400"><span class="text-gray-400 dark:text-gray-500">Context:</span> ${l.task_context}</div>` : ""}
  ${
    hasMeta
      ? html`<div class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800"><div class="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-gray-400 dark:text-gray-500 font-mono">
    ${l.project ? html`<span><span class="text-gray-400 dark:text-gray-600">project</span> ${repoUrl ? html`<a href="${repoUrl}" ${!isLocal ? raw('target="_blank" rel="noopener"') : ""} class="text-gray-600 dark:text-gray-300 hover:text-accent-600 dark:hover:text-accent-400 transition">${l.project}</a>` : html`<span class="text-gray-600 dark:text-gray-300">${l.project}</span>`}</span>` : ""}
    ${l.repository ? html`<span class="inline-flex items-center gap-1"><span class="text-gray-400 dark:text-gray-600">repo</span>${l.repository_platform && REPO_DOMAINS[l.repository_platform] ? html`<img src="/static/vendor/icons/${l.repository_platform}.svg" class="w-3 h-3 dark:invert opacity-60 shrink-0" alt="" />` : ""}${repoUrl ? html`<a href="${repoUrl}" ${!isLocal ? raw('target="_blank" rel="noopener"') : ""} class="text-gray-600 dark:text-gray-300 hover:text-accent-600 dark:hover:text-accent-400 transition">${l.repository}</a>` : html`<span class="text-gray-600 dark:text-gray-300">${l.repository}</span>`}</span>` : ""}
    ${l.branch ? html`<span><span class="text-gray-400 dark:text-gray-600">branch</span> <span class="text-accent-600 dark:text-accent-400">${l.branch}</span></span>` : ""}
    ${l.commit_hash ? html`<span><span class="text-gray-400 dark:text-gray-600">commit</span> ${commitUrl ? html`<a href="${commitUrl}" target="_blank" rel="noopener" class="text-cyan-600 dark:text-cyan-400 hover:text-accent-600 dark:hover:text-accent-400 transition">${l.commit_hash.slice(0, 7)}</a>` : html`<span class="text-cyan-600 dark:text-cyan-400">${l.commit_hash.slice(0, 7)}</span>`}</span>` : ""}
    ${l.folder ? html`<span class="inline-flex items-center gap-1"><span class="text-gray-400 dark:text-gray-600">folder</span><a href="vscode://file/${l.folder}" class="inline-flex items-center gap-1 text-gray-600 dark:text-gray-300 hover:text-accent-600 dark:hover:text-accent-400 transition"><img src="/static/vendor/icons/vscode.svg" class="w-3.5 h-3.5 shrink-0" alt="" />${l.folder}</a></span>` : ""}
  </div></div>`
      : ""
  }
  <div id="lesson-feedback">${
    !l.feedback
      ? html`<div class="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 flex flex-wrap gap-2">
    <form method="post" action="/lessons/${encodeURIComponent(l.id)}/feedback" ${raw(feedbackHx)}><input type="hidden" name="feedback" value="know" /><input type="hidden" name="next" value="/lessons/${encodeURIComponent(l.id)}" /><button type="submit" class="px-3 py-1 rounded text-sm font-medium transition bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-green-100 dark:hover:bg-green-800 hover:text-green-700 dark:hover:text-white">✓ I knew this</button></form>
    <form method="post" action="/lessons/${encodeURIComponent(l.id)}/feedback" ${raw(feedbackHx)}><input type="hidden" name="feedback" value="understood" /><input type="hidden" name="next" value="/lessons/${encodeURIComponent(l.id)}" /><button type="submit" class="px-3 py-1 rounded text-sm font-medium transition bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-accent-100 dark:hover:bg-accent-900 hover:text-accent-700 dark:hover:text-white">💡 Understood</button></form>
    <form method="post" action="/lessons/${encodeURIComponent(l.id)}/feedback" ${raw(feedbackHx)}><input type="hidden" name="feedback" value="dont_know" /><input type="hidden" name="next" value="/lessons/${encodeURIComponent(l.id)}" /><button type="submit" class="px-3 py-1 rounded text-sm font-medium transition bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 hover:bg-red-100 dark:hover:bg-red-900 hover:text-red-700 dark:hover:text-white">✗ Couldn't follow</button></form>
  </div>`
      : ""
  }</div>
  <div class="mt-4 pt-4 border-t border-gray-100 dark:border-gray-800 text-xs text-gray-300 dark:text-gray-600">ID: ${l.id}</div>
</div>
${dangerDialog(
  "confirmOpen",
  "confirmOpen = false",
  html`Delete this lesson?`,
  html`<p class="text-gray-700 dark:text-gray-200 font-medium">“${l.title}”</p>
    <p>${l.imported ? html`It was shared with you${l.shared_by ? html` by ${l.shared_by}` : ""}; you can import it again later. ` : ""}It will be removed from your log. This cannot be undone.</p>`,
  html`<button type="button" @click="confirmOpen = false" class="inline-flex items-center px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">Cancel</button>
    <form method="post" action="/lessons/delete" class="contents">
      <input type="hidden" name="id" value="${l.id}" />
      <input type="hidden" name="next" value="/lessons" />
      <button type="submit" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-rose-600 text-white border-rose-600 hover:bg-rose-500">🗑 Delete lesson</button>
    </form>`,
)}
</div>`;

  const head = html`<link id="hljs-theme" rel="stylesheet" href="/static/vendor/hljs-dark.min.css" />`;
  const scripts = html`${HIGHLIGHTER_SCRIPTS}
<script src="/static/vendor/marked.min.js"></script>
<script src="/static/vendor/purify.min.js"></script>
<script src="/static/relative-time.js"></script>
<script src="/static/share.js"></script>
<script>
  updateHljsTheme();
  marked.setOptions({
    highlight: function(code, lang) {
      const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      return hljs.highlight(code, { language }).value;
    },
    breaks: true, gfm: true,
  });
  ${raw(showMarkdown("summary-content", l.summary))}
  ${raw(showMarkdown("body-content", l.body))}
</script>`;

  return layout({
    title: `${l.title} — devcoach`,
    currentPath: "/lessons",
    uiTheme: d.uiTheme,
    head,
    body,
    scripts,
  });
}

// ── Import (GET /lessons/import) ─────────────────────────────────────────────

const LEVEL_BADGE: Record<string, string> = {
  junior:
    "text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-900/30 border-green-300 dark:border-green-700",
  mid: "text-yellow-700 dark:text-yellow-400 bg-yellow-50 dark:bg-yellow-900/30 border-yellow-300 dark:border-yellow-700",
  senior:
    "text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/30 border-red-300 dark:border-red-700",
};

/** Renders a shared lesson's markdown (someone else's text: sanitized) into the page's two slots. */
function sharedLessonScripts(lesson: { summary: string; body: string | null } | null): Html {
  return html`${HIGHLIGHTER_SCRIPTS}
<script src="/static/vendor/marked.min.js"></script>
<script src="/static/vendor/purify.min.js"></script>
<script src="/static/share.js"></script>
<script>
  updateHljsTheme();
  marked.setOptions({
    highlight: function(code, lang) {
      const language = lang && hljs.getLanguage(lang) ? lang : 'plaintext';
      return hljs.highlight(code, { language }).value;
    },
    breaks: true, gfm: true,
  });
  ${
    lesson
      ? raw(`${showMarkdown("summary-content", lesson.summary)}
  ${showMarkdown("body-content", lesson.body)}`)
      : ""
  }
</script>`;
}

/**
 * The receiving end of a share link (the docs page sends the browser here with `?code=`) and
 * the plain paste form. Rendering is read-only: the lesson is stored only when the visitor
 * clicks "Add to my lessons", a same-origin POST.
 */
export function importPage(d: {
  code: string;
  preview: SharedLesson | null;
  error: string | null;
  uiTheme: string;
}): Html {
  const p = d.preview;
  const pasteForm = html`<form id="import-form" method="post" action="/lessons/import" enctype="multipart/form-data" class="space-y-3">
  <input type="hidden" name="from" value="lessons" />
  <textarea name="text" rows="5" placeholder="devcoach:lesson:1:… — or the link, a URL, or the whole card" autocomplete="off" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500 font-mono"></textarea>
  <div class="flex items-center gap-3">
    <label class="cursor-pointer text-xs text-gray-500 dark:text-gray-400 hover:text-accent-600 dark:hover:text-accent-400 transition">📄 Choose a .devcoach.md file<input id="import-file" type="file" name="file" accept=".md,.json,.txt" class="hidden" onchange="document.getElementById('import-form').submit()" /></label>
    <button type="submit" class="ml-auto bg-accent-600 hover:bg-accent-500 text-white font-semibold rounded-lg px-4 py-2 text-sm transition">Import</button>
  </div>
  <p class="text-xs text-gray-400 dark:text-gray-500">You can also drop the file anywhere on this page.</p>
</form>`;

  const body = html`
<div class="mb-4"><a href="/lessons" class="text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-white text-sm transition">← Back to lessons</a></div>
<div class="${p ? "max-w-5xl" : "max-w-3xl"} mx-auto bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-6">
  <p class="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-4">${p ? "Someone shared a lesson with you" : "Import a shared lesson"}</p>
  ${d.error ? html`<div class="mb-4 px-4 py-2 rounded-lg border text-sm bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-700 text-rose-700 dark:text-rose-300">${d.error}</div>` : ""}
  ${
    p
      ? html`<div class="flex flex-wrap items-center gap-3 mb-2">
    <h1 class="text-xl font-bold text-gray-900 dark:text-white flex-1 min-w-0">${p.lesson.title}</h1>
    <span class="text-xs font-semibold px-2 py-0.5 rounded-full border ${LEVEL_BADGE[p.lesson.level] ?? ""} shrink-0">${p.lesson.level}</span>
  </div>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 dark:text-gray-400 mb-5">
    <span>🏷 <span class="text-cyan-600 dark:text-cyan-400">${p.lesson.topic_id}</span></span>
    ${p.lesson.categories.map((cat) => html`<span class="inline-block bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 text-xs rounded px-2 py-0.5 border border-gray-200 dark:border-gray-700">${cat}</span>`)}
    <span>🤝 shared by <span class="text-gray-700 dark:text-gray-200">${p.shared_by ?? "anonymous"}</span> · ${localDate(p.shared_at)}</span>
  </div>
  <div class="my-5 pl-4 border-l-4 border-accent-400 dark:border-accent-500 bg-accent-50 dark:bg-accent-950/40 rounded-r-lg py-3 pr-4">
    <p class="text-xs font-semibold uppercase tracking-wide text-accent-500 dark:text-accent-400 mb-1">TL;DR</p>
    <div id="summary-content" hx-disable class="markdown-body text-sm text-accent-900 dark:text-accent-100"></div>
  </div>
  <details class="group" open ${p.lesson.body ? "" : "hidden"}>
    <summary class="cursor-pointer text-sm text-accent-600 dark:text-accent-400 hover:text-accent-500 select-none">Full lesson</summary>
    <div id="body-content" hx-disable class="markdown-body mt-3"></div>
  </details>
  ${p.lesson.task_context ? html`<div class="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 text-sm text-gray-500 dark:text-gray-400"><span class="text-gray-400 dark:text-gray-500">Context:</span> ${p.lesson.task_context}</div>` : ""}
  <form method="post" action="/lessons/import" class="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 flex flex-wrap items-center gap-3">
    <input type="hidden" name="from" value="lessons" />
    <input type="hidden" name="text" value="${d.code}" />
    <button type="submit" class="bg-accent-600 hover:bg-accent-500 text-white font-semibold rounded-lg px-4 py-2 text-sm transition">＋ Add to my lessons</button>
    <p class="text-xs text-gray-400 dark:text-gray-500">Nothing is saved until you click. It joins your log like your own lessons and never counts against the daily limit.</p>
  </form>`
      : pasteForm
  }
</div>`;

  const head = html`<link id="hljs-theme" rel="stylesheet" href="/static/vendor/hljs-dark.min.css" />`;
  const scripts = sharedLessonScripts(p?.lesson ?? null);

  return layout({
    title: p ? `${p.lesson.title} — devcoach` : "Import a lesson — devcoach",
    currentPath: "/lessons",
    uiTheme: d.uiTheme,
    head,
    body,
    scripts,
  });
}

// ── Settings (settings.html) ─────────────────────────────────────────────────

export const GAP_OPTIONS: [number, string][] = [
  [0, "No cooldown"],
  [15, "15 minutes"],
  [30, "30 minutes"],
  [60, "1 hour"],
  [90, "1 hour 30 min"],
  [120, "2 hours"],
  [180, "3 hours"],
  [240, "4 hours"],
  [360, "6 hours"],
  [480, "8 hours"],
  [720, "12 hours"],
  [1440, "24 hours"],
];

/**
 * The gaps the list offers, with the stored one among them: a gap set elsewhere (45 minutes) would
 * leave nothing selected, the browser would show "No cooldown", and the next save would store it.
 */
function gapOptions(stored: number): [number, string][] {
  if (GAP_OPTIONS.some(([minutes]) => minutes === stored)) return GAP_OPTIONS;
  const own: [number, string] = [stored, `${stored} minutes`];
  return [...GAP_OPTIONS, own].sort(([a], [b]) => a - b);
}

/**
 * The languages *Language of lessons and courses* offers, by tag. The page shows each by its full name and
 * never the tag; any other language can be set with `devcoach set language <tag>`.
 */
export const LANGUAGE_SETTING_CHOICES = [
  "ar",
  "bn",
  "bg",
  "ca",
  "zh-Hans",
  "zh-Hant",
  "hr",
  "cs",
  "da",
  "nl",
  "en",
  "fi",
  "fr",
  "de",
  "el",
  "he",
  "hi",
  "hu",
  "id",
  "it",
  "ja",
  "ko",
  "no",
  "fa",
  "pl",
  "pt",
  "pt-BR",
  "ro",
  "ru",
  "sr",
  "sk",
  "es",
  "sv",
  "th",
  "tr",
  "uk",
  "vi",
]; // prettier-ignore

// Names as a list wants them: "Portuguese (Brazil)" sits beside "Portuguese", where the
// dialect name the model is told ("Brazilian Portuguese") would be filed under B.
let languageLabels: Intl.DisplayNames | undefined;

/**
 * The options of *Language of lessons and courses*, sorted by name: the offered languages, plus the stored
 * one when it is not among them (set from the CLI or by the agent), so saving the form keeps it.
 */
function languageSettingOptions(current: string): Array<{ tag: string; label: string }> {
  languageLabels ??= new Intl.DisplayNames(["en"], {
    type: "language",
    languageDisplay: "standard",
    fallback: "none",
  });
  const names = languageLabels;
  const stored = languageOf(current)?.tag;
  return [...new Set([...LANGUAGE_SETTING_CHOICES, ...(stored ? [stored] : [])])]
    .map((tag) => ({ tag, label: names.of(tag) ?? tag }))
    .sort((a, b) => a.label.localeCompare(b.label, "en"));
}

/**
 * The caption under the lesson preview: the language lessons are written in, named as the list
 * names it. The page script redraws it from the selected option when the choice changes.
 */
const LANGUAGE_CAPTION = {
  auto: "Written in the language you write in.",
  named: "Written in {name}.",
};

/** The caption for the stored setting: `auto`, or a language the list holds (it adds the stored one). */
function languageCaption(stored: string): string {
  const language = languageSettingOptions(stored).find((option) => option.tag === stored);
  return language
    ? LANGUAGE_CAPTION.named.replace("{name}", language.label)
    : LANGUAGE_CAPTION.auto;
}

const SETTINGS_CARD =
  "bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-6";
const SETTINGS_HEADING =
  "text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-5";

/**
 * One titled group of the settings form. `placement` is a static class string: where the group
 * sits in the two-column grid of a wide window (one column below lg, in source order).
 */
function settingsGroup(id: string, title: string, placement: string, fields: Html): Html {
  return html`<section id="${id}" aria-labelledby="${id}-title" class="${SETTINGS_CARD} ${placement}">
      <h2 id="${id}-title" class="${SETTINGS_HEADING}">${title}</h2>
      <div class="space-y-4">${fields}</div>
    </section>`;
}

// ── Courses (GET /courses, GET /courses/:id) ────────────────────────────────

const COURSE_STATUS_BADGE: Record<string, string> = {
  active:
    "bg-accent-50 dark:bg-accent-900/30 text-accent-700 dark:text-accent-300 border-accent-200 dark:border-accent-700",
  completed:
    "bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400 border-green-200 dark:border-green-700",
  abandoned:
    "bg-gray-100 dark:bg-gray-800 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-700",
};
const STEP_ICON: Record<string, string> = { todo: "○", done: "●", skipped: "◌" };

function statusBadge(status: string): Html {
  return html`<span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${COURSE_STATUS_BADGE[status] ?? COURSE_STATUS_BADGE.abandoned}">${status}</span>`;
}

/** A course being written: a ring that stands still, and turns only where motion is welcome. */
const WRITING_MARK = html`<span class="inline-block w-3 h-3 shrink-0 rounded-full border-2 border-gray-300 dark:border-gray-600 border-t-accent-500 dark:border-t-accent-400 motion-safe:animate-spin" aria-hidden="true"></span>`;

/** The page of something still being written looks again by itself, until it is there. */
const LOOK_AGAIN = html`<script>setTimeout(() => location.reload(), 4000)</script>`;

export interface CoursesData {
  courses: (CourseWithSteps & { lesson_title: string | null; document: CourseDocumentState })[];
  uiTheme: string;
}

export function coursesPage(d: CoursesData): Html {
  const body = html`
<div class="flex items-center justify-between mb-6">
  <h1 class="text-2xl font-bold text-accent-600 dark:text-accent-400">Courses</h1>
  <p class="text-sm text-gray-400 dark:text-gray-500">${d.courses.length} course${d.courses.length !== 1 ? "s" : ""}</p>
</div>
${
  d.courses.length
    ? html`<div class="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
  <!-- Below sm the table is a list: each course is a block (title, then progress · status · updated
       on one line), so nothing is cut or overlaps in a narrow window. From sm up, the table. -->
  <table class="block sm:table w-full text-sm sm:table-fixed">
    <colgroup class="hidden sm:table-column-group"><col style="width:46%" /><col style="width:22%" /><col style="width:14%" /><col style="width:8rem" /></colgroup>
    <thead class="hidden sm:table-header-group">
      <tr class="bg-gray-50 dark:bg-gray-800/60 border-b border-gray-200 dark:border-gray-800 text-left text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
        <th class="px-4 py-3">Course</th><th class="px-3 py-3">Progress</th><th class="px-3 py-3">Status</th><th class="px-3 py-3">Updated</th>
      </tr>
    </thead>
    <tbody class="block sm:table-row-group divide-y divide-gray-100 dark:divide-gray-800">
      ${d.courses.map((c) => {
        const done = c.steps.filter((s) => s.status !== "todo").length;
        const pct = c.steps.length ? Math.round((done / c.steps.length) * 100) : 0;
        return html`<tr class="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:table-row sm:p-0 hover:bg-gray-50 dark:hover:bg-gray-800/40 transition-colors cursor-pointer" tabindex="0" role="link" data-href="/courses/${encodeURIComponent(c.id)}" @click="if (!$event.target.closest('a, button')) window.location = $el.dataset.href" @keydown.enter="window.location = $el.dataset.href">
        <td class="block w-full sm:table-cell sm:w-auto sm:px-4 sm:py-3">
          <a href="/courses/${encodeURIComponent(c.id)}" class="font-semibold text-gray-800 dark:text-gray-100 hover:text-accent-600 dark:hover:text-accent-400 transition sm:line-clamp-2">${c.title}</a>
          ${c.lesson_id ? html`<span class="block text-[11px] text-gray-400 dark:text-gray-500 sm:truncate">from <a href="/lessons/${encodeURIComponent(c.lesson_id)}" class="hover:text-accent-500 hover:underline">${c.lesson_title ?? c.lesson_id}</a></span>` : ""}
        </td>
        <td class="block flex-1 min-w-[7rem] sm:table-cell sm:px-3 sm:py-3">
          <div class="flex items-center gap-2"><div class="flex-1 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden"><div class="h-full bg-accent-500" style="width:${pct}%"></div></div><span class="text-xs tabular-nums text-gray-500 dark:text-gray-400 shrink-0">${done}/${c.steps.length}</span></div>
        </td>
        <td class="block sm:table-cell sm:px-3 sm:py-3">${c.document === "writing" ? html`<span class="inline-flex items-center gap-1.5 text-xs text-accent-600 dark:text-accent-400">${WRITING_MARK} being written</span>` : c.document === "missing" ? html`<span class="text-xs text-gray-400 dark:text-gray-500">not finished</span>` : statusBadge(c.status)}</td>
        <td class="block sm:table-cell sm:px-3 sm:py-3 whitespace-nowrap text-gray-400 dark:text-gray-500 tabular-nums"><span data-ts="${c.updated_at}">${localDate(c.updated_at)}</span></td>
      </tr>`;
      })}
    </tbody>
  </table>
</div>`
    : html`<div class="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-8 text-center">
  <p class="text-3xl mb-3">🎓</p>
  <p class="text-gray-700 dark:text-gray-200 font-medium">No courses yet.</p>
  <p class="text-sm text-gray-500 dark:text-gray-400 mt-2 max-w-md mx-auto">A course starts in your agent: answer <span class="font-mono">n</span> (couldn't follow) under a lesson card and say yes to the offer, or run <span class="font-mono">/devcoach:course</span> on any lesson or concept. The AI first asks what you already know, then writes the course here.</p>
</div>`
}`;
  const scripts = html`<script src="/static/relative-time.js"></script>${d.courses.some((c) => c.document === "writing") ? LOOK_AGAIN : ""}`;
  return layout({
    title: "Courses — devcoach",
    currentPath: "/courses",
    uiTheme: d.uiTheme,
    body,
    scripts,
  });
}

/** The 503 a write gets when this devcoach is older than the database (see core/db). */
export function readOnlyPage(message: string): Html {
  return html`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>Read-only — devcoach</title>
<link rel="stylesheet" href="/static/style.css" /></head>
<body style="font-family: ui-monospace, monospace; max-width: 40rem; margin: 4rem auto; padding: 0 1rem; line-height: 1.5">
<h1 style="font-size: 1.25rem">This devcoach is older than your database</h1>
<p>${message}</p>
<p><a href="javascript:history.back()">← Back</a></p>
</body></html>`;
}

export interface CourseDetailData {
  course: CourseWithSteps;
  lessonTitle: string | null;
  /** The share popover: the course's invitation, rendered for the current name. */
  share: CourseShareState;
  /** 1-based position of the step shown in the frame. */
  selected: number;
  document: CourseDocumentState;
  uiTheme: string;
}

/**
 * An abandoned course is set aside, not gone: what it holds is kept as it was left, and this is
 * the way back. Its steps are not ticked off while it is set aside; resuming opens it on the
 * first step not done (or completes it, when none is left).
 */
function resumeNotice(c: CourseWithSteps): Html {
  const next = c.steps.find((s) => s.status === "todo");
  const done = c.steps.filter((s) => s.status !== "todo").length;
  const where = next
    ? `Resume it to go on from step ${next.position} · ${next.title}.`
    : c.steps.length
      ? "Every step is done or skipped: resuming marks it completed."
      : "Resume it to take it up again.";
  return html`<div role="status" class="mb-5 flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3 rounded-xl border bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800 text-sm">
  <p class="flex-1 min-w-[16rem] text-gray-600 dark:text-gray-300"><span class="font-medium text-gray-900 dark:text-white">You set this course aside.</span> ${c.steps.length ? `Your steps are as you left them, ${done} of ${c.steps.length} done. ` : ""}${where}</p>
  <form method="post" action="/courses/${encodeURIComponent(c.id)}/resume" class="shrink-0">
    <button type="submit" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium bg-accent-600 text-white hover:bg-accent-500 transition"><span aria-hidden="true">▶</span> Resume course</button>
  </form>
</div>`;
}

export function courseDetailPage(d: CourseDetailData): Html {
  const c = d.course;
  const done = c.steps.filter((s) => s.status !== "todo").length;
  const current = c.steps.find((s) => s.position === d.selected) ?? c.steps[0];
  const frameSrc = `/courses/${encodeURIComponent(c.id)}/index.html${current ? `#${current.anchor}` : ""}`;
  const stepAction = (position: number, status: string, label: string, cls: string) =>
    html`<form method="post" action="/courses/${encodeURIComponent(c.id)}/steps/${position}" class="inline"><input type="hidden" name="status" value="${status}" /><input type="hidden" name="next" value="/courses/${encodeURIComponent(c.id)}?step=${position}" /><button type="submit" class="${cls}">${label}</button></form>`;
  const btn =
    "inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400";
  // The document carries its own title and intro, so the page adds nothing above it: a slim
  // sticky bar (back · title · status · progress · ⋯) that is only navigation, a pinned step
  // list at the side, and the frame itself — the page scrolls as one.
  const body = html`
<div x-data="{ confirmOpen: false }" @keydown.escape.window="confirmOpen = false">
<div class="sticky top-0 z-20 -mx-4 sm:-mx-6 -mt-8 mb-5 px-4 sm:px-6 h-12 flex items-center gap-3 bg-gray-50/95 dark:bg-gray-950/95 backdrop-blur border-b border-gray-200 dark:border-gray-800">
  <a href="/courses" title="Back to courses" class="text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-white text-sm transition shrink-0">←</a>
  <span class="text-sm font-semibold text-gray-900 dark:text-white truncate min-w-0">${c.title}</span>
  ${statusBadge(c.status)}
  <span class="text-xs text-gray-500 dark:text-gray-400 shrink-0">${done}/${c.steps.length} steps</span>
  ${courseShareButton(c.id, d.share)}
  ${moreMenu(
    html`<button type="button" @click="confirmOpen = true; open = false" class="w-full text-left px-3 py-2 rounded-lg text-sm transition flex items-center gap-2 text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 hover:!bg-rose-50 dark:hover:!bg-rose-900/30 hover:text-rose-700 dark:hover:text-rose-300"><span class="w-4 h-4 inline-flex items-center justify-center shrink-0 text-[13px] leading-none" aria-hidden="true">🗑</span>Delete course…</button>`,
    "shrink-0",
  )}
</div>
${c.status === "abandoned" ? resumeNotice(c) : ""}
<div class="grid grid-cols-1 lg:grid-cols-[15rem_minmax(0,1fr)] gap-6 lg:gap-8">
  <aside id="course-steps" class="lg:sticky lg:top-16 self-start">
    <p class="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 px-2 mb-2">Steps</p>
    ${
      c.steps.length
        ? html`<ol class="space-y-0.5">${c.steps.map(
            (
              s,
            ) => html`<li data-anchor="${s.anchor}" class="rounded-lg px-2 py-1.5 ${current && s.position === current.position ? "bg-accent-50 dark:bg-accent-900/30" : ""}">
        <a href="/courses/${encodeURIComponent(c.id)}?step=${s.position}" data-anchor="${s.anchor}" class="flex items-start gap-2 text-sm">
          <span class="${s.status === "done" ? "text-green-500" : s.status === "skipped" ? "text-gray-400" : "text-accent-400"}">${STEP_ICON[s.status] ?? "○"}</span>
          <span class="min-w-0 flex-1"><span class="block text-gray-800 dark:text-gray-100">${s.position}. ${s.title}</span><span class="block text-[11px] text-gray-400 dark:text-gray-500">${s.kind}${s.status !== "todo" ? ` · ${s.status}` : ""}</span></span>
        </a>
        ${
          c.status === "abandoned"
            ? ""
            : html`<div data-step-actions class="flex flex-wrap gap-1.5 mt-2 pl-6 ${current && s.position === current.position ? "" : "hidden"}">
          ${s.status !== "done" ? stepAction(s.position, "done", "✓ Mark done", `${btn} hover:border-green-400 hover:text-green-700 dark:hover:text-green-300`) : stepAction(s.position, "todo", "↺ Reopen", btn)}
          ${s.status === "todo" ? stepAction(s.position, "skipped", "Skip", btn) : ""}
        </div>`
        }
      </li>`,
          )}</ol>`
        : html`<p class="text-sm text-gray-500 dark:text-gray-400 px-2">No steps registered yet.</p>`
    }
    <details class="mt-4 px-2 text-xs text-gray-500 dark:text-gray-400">
      <summary class="cursor-pointer font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 select-none">About this course</summary>
      <div class="mt-2 space-y-2">
        <p>🏷 <span class="text-cyan-600 dark:text-cyan-400">${c.topic_id}</span></p>
        ${c.lesson_id ? html`<p>from <a href="/lessons/${encodeURIComponent(c.lesson_id)}" class="text-gray-700 dark:text-gray-200 hover:text-accent-500 hover:underline">${d.lessonTitle ?? c.lesson_id}</a></p>` : ""}
        ${c.goal ? html`<p class="text-gray-600 dark:text-gray-300">${c.goal}</p>` : ""}
        ${
          c.prerequisites.length
            ? html`<div class="flex flex-wrap items-center gap-1" title="The prerequisite chain explored before writing the course">
          ${c.prerequisites.map((p) => html`<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border ${p.known ? "bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-300 border-green-200 dark:border-green-800" : "bg-rose-50 dark:bg-rose-900/20 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800"}">${p.known ? "✓" : "✗"} ${p.concept}</span>`)}
        </div>`
            : ""
        }
      </div>
    </details>
  </aside>
  <div class="min-w-0">
    ${
      d.document === "ready"
        ? html`<iframe id="course-frame" src="${frameSrc}" title="${c.title}" sandbox="allow-scripts allow-forms" referrerpolicy="no-referrer" scrolling="no" class="w-full block min-h-[40vh]"></iframe>`
        : html`<div role="status" class="p-8 text-center text-sm text-gray-500 dark:text-gray-400 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl"><p class="text-3xl mb-3">✍️</p>${
            d.document === "writing"
              ? html`<p class="inline-flex items-center gap-2 text-gray-700 dark:text-gray-200 font-medium">${WRITING_MARK} Your agent is writing this course</p><p class="mt-2">It takes a few minutes. The page looks again by itself, and the course appears here.</p>`
              : html`The course was never finished: its document is missing. Ask your agent to continue the course — it writes <span class="font-mono">index.html</span> in the course folder, and it appears here.`
          }</div>`
    }
  </div>
</div>
${dangerDialog(
  "confirmOpen",
  "confirmOpen = false",
  html`Delete this course?`,
  html`<p class="text-gray-700 dark:text-gray-200 font-medium">“${c.title}”</p>
    <p>The course, its steps and its document folder will be removed. This cannot be undone.${c.lesson_id ? " The lesson it grew from stays." : ""}</p>`,
  html`<button type="button" @click="confirmOpen = false" class="inline-flex items-center px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">Cancel</button>
    <form method="post" action="/courses/delete" class="contents">
      <input type="hidden" name="id" value="${c.id}" />
      <button type="submit" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-rose-600 text-white border-rose-600 hover:bg-rose-500">🗑 Delete course</button>
    </form>`,
)}
</div>`;
  return layout({
    title: `${c.title} — devcoach`,
    currentPath: "/courses",
    uiTheme: d.uiTheme,
    body,
    scripts: html`<script src="/static/share.js"></script>${
      d.document === "writing" ? LOOK_AGAIN : html`<script src="/static/course-viewer.js"></script>`
    }`,
    wide: true,
  });
}

// ── Course invitations (share a course: what it is about, never the course) ──

/** Everything the course share popover needs, pre-rendered server-side for the current choices. */
export interface CourseShareState {
  id: string;
  open: boolean;
  name: string;
  /** The course grew from a lesson that is still in the log, so it can travel with the invitation. */
  hasLesson: boolean;
  includeLesson: boolean;
  /** What the buttons copy; null = neither a goal nor a lesson would travel: nothing to share. */
  invitation: { text: string; link: string; contents: string } | null;
  /** Why there is nothing to share, and what to say in chat to change that. */
  refusal: string;
}

const SHARE_ACTION =
  "inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-100 dark:bg-gray-800 enabled:hover:bg-accent-100 dark:enabled:hover:bg-accent-900/40 text-gray-700 dark:text-gray-200 enabled:hover:text-accent-700 dark:enabled:hover:text-accent-300 disabled:opacity-50 disabled:cursor-not-allowed transition";

/** The invitation's copy buttons and what travels; re-rendered by HTMX when a choice changes. */
export function courseShareFragment(sh: CourseShareState): Html {
  const inv = sh.invitation;
  const off = inv ? "" : "disabled";
  const sender = sh.name
    ? html`Shared by <span class="text-gray-600 dark:text-gray-300">${sh.name}</span>`
    : "Shared anonymously";
  return html`<div id="share-payloads" data-text="${inv?.text ?? ""}" data-link="${inv?.link ?? ""}" class="space-y-2">
  <div class="flex flex-wrap gap-2">
    <button type="button" onclick="copyShare('text', this)" class="${SHARE_ACTION}" ${off}>📋 Copy text</button>
    <button type="button" onclick="copyShare('link', this)" class="${SHARE_ACTION}" ${off}>🔗 Copy link</button>
  </div>
  ${inv ? html`<p class="text-[11px] text-gray-400 dark:text-gray-500">${sender} · travels: ${inv.contents}.</p>` : html`<p role="status" class="text-xs leading-snug text-gray-600 dark:text-gray-300">${sh.refusal}</p>`}
</div>`;
}

export function courseSharePanel(courseId: string, sh: CourseShareState): Html {
  const action = `/courses/${encodeURIComponent(courseId)}/share`;
  return html`
        <p class="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">Share this course</p>
        <p class="text-xs text-gray-500 dark:text-gray-400 leading-snug">An invitation: their own coach writes the course for them, from what they already know. Your course page, its steps, your progress and your answers stay here.</p>
        <form method="post" action="${action}" hx-post="${action}" hx-target="#share-payloads" hx-swap="outerHTML" hx-trigger="input delay:300ms, change" onsubmit="return false" class="space-y-2.5">
          <input type="hidden" name="persist" value="0" x-ref="persist" />
          <div>
            <label for="share-name" class="block text-xs text-gray-400 dark:text-gray-500 mb-1">Your name</label>
            <input id="share-name" type="text" name="name" value="${sh.name}" maxlength="80" placeholder="anonymous" autocomplete="off" @input="$refs.persist.value = '0'" @change="$refs.persist.value = '1'" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 rounded-lg px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-accent-500" />
          </div>
          ${sh.hasLesson ? html`<label class="flex items-start gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer"><input type="checkbox" name="include_lesson" value="1" ${sh.includeLesson ? "checked" : ""} class="mt-0.5" /><span>Include the lesson it started from <span class="text-gray-400 dark:text-gray-500">(the lesson only — never its project or paths)</span></span></label>` : ""}
        </form>
        ${courseShareFragment(sh)}
`;
}

/**
 * ↗ Share on the course's bar. A course with nothing to share keeps it, turned off: pressing it
 * opens the one line that says why and what to tell the coach (a `disabled` button would say
 * nothing to a keyboard or a finger).
 */
function courseShareButton(courseId: string, sh: CourseShareState): Html {
  const canShare = sh.invitation !== null || sh.hasLesson;
  const look = canShare
    ? "text-gray-700 dark:text-gray-200 hover:border-accent-400"
    : "text-gray-400 dark:text-gray-500 cursor-not-allowed";
  return html`<div class="relative shrink-0 ml-auto" x-data="{ open: ${String(sh.open)} }" @click.outside="open = false" @keydown.escape="open = false">
    <button type="button" @click="open = !open" title="${canShare ? "Invite someone to this course" : sh.refusal}" ${canShare ? "" : raw('aria-disabled="true" aria-describedby="share-refusal"')} class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 ${look}">↗ Share</button>
    <div x-show="open" x-transition:enter="transition ease-out duration-100" x-transition:enter-start="opacity-0 scale-95" x-transition:enter-end="opacity-100 scale-100" class="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded-xl shadow-lg w-80 p-4 space-y-3" style="display:none">
      ${canShare ? courseSharePanel(courseId, sh) : html`<p id="share-refusal" class="text-xs leading-snug text-gray-600 dark:text-gray-300">${sh.refusal}</p>`}
    </div>
  </div>`;
}

/** What became of the lesson an invitation starts from, once it was taken in. */
export type InvitationLessonOutcome = "imported" | "already_in_log" | "invalid" | "none";

const INVITATION_BANNERS: Record<InvitationLessonOutcome, { text: string; tone: string }> = {
  imported: {
    text: "✓ The lesson it starts from is in your log now. It never counts against your daily limit.",
    tone: "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-700 text-green-700 dark:text-green-300",
  },
  already_in_log: {
    text: "The lesson it starts from was already in your log.",
    tone: "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300",
  },
  invalid: {
    text: "The lesson it starts from could not be stored.",
    tone: "bg-rose-50 dark:bg-rose-900/20 border-rose-200 dark:border-rose-700 text-rose-700 dark:text-rose-300",
  },
  none: {
    text: "It comes without a lesson, so nothing was saved. Keep the invitation: your agent needs it.",
    tone: "bg-gray-50 dark:bg-gray-800 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300",
  },
};

function invitationBanner(stored: {
  outcome: InvitationLessonOutcome;
  lessonId: string | null;
}): Html {
  const banner = INVITATION_BANNERS[stored.outcome];
  const open = stored.lessonId
    ? html` <a href="/lessons/${encodeURIComponent(stored.lessonId)}" class="underline">Open it</a>`
    : "";
  return html`<div class="mb-4 px-4 py-2 rounded-lg border text-sm ${banner.tone}">${banner.text}${open}</div>`;
}

/**
 * A course someone shared: the invitation, never a course. Opened from a share link (`stored`
 * null: nothing is saved until the visitor clicks) or after an import (the lesson it starts
 * from, when it has one, is in the log). The course itself is written by the visitor's own coach, in their agent.
 */
export function courseInvitationPage(d: {
  code: string;
  invitation: SharedCourse;
  stored: { outcome: InvitationLessonOutcome; lessonId: string | null } | null;
  uiTheme: string;
}): Html {
  const inv = d.invitation;
  const seed = inv.lesson?.lesson ?? null;
  const who = inv.shared_by ?? "Someone";
  const stored = d.stored;
  const flash = stored ? invitationBanner(stored) : "";
  const body = html`
<div class="mb-4"><a href="/lessons" class="text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-white text-sm transition">← Back to lessons</a></div>
<div class="max-w-3xl mx-auto bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-6">
  <p class="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-4">${who} invites you to a course</p>
  ${flash}
  <h1 class="text-xl font-bold text-gray-900 dark:text-white mb-2">🎓 ${inv.course.title}</h1>
  <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-500 dark:text-gray-400 mb-5">
    <span>🏷 <span class="text-cyan-600 dark:text-cyan-400">${inv.course.topic_id}</span></span>
    <span>🤝 shared by <span class="text-gray-700 dark:text-gray-200">${inv.shared_by ?? "anonymous"}</span> · ${localDate(inv.shared_at)}</span>
  </div>
  ${
    inv.course.goal?.trim()
      ? html`<div class="my-5 pl-4 border-l-4 border-accent-400 dark:border-accent-500 bg-accent-50 dark:bg-accent-950/40 rounded-r-lg py-3 pr-4">
    <p class="text-xs font-semibold uppercase tracking-wide text-accent-500 dark:text-accent-400 mb-1">Goal</p>
    <p class="text-sm text-accent-900 dark:text-accent-100">${inv.course.goal}</p>
  </div>`
      : ""
  }
  ${
    seed
      ? html`<div class="mt-5 rounded-lg border border-gray-200 dark:border-gray-700 p-4">
    <p class="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500 mb-2">Starts from the lesson</p>
    <div class="flex flex-wrap items-center gap-3 mb-2">
      <p class="font-semibold text-gray-800 dark:text-gray-100 flex-1 min-w-0">${seed.title}</p>
      <span class="text-xs font-semibold px-2 py-0.5 rounded-full border ${LEVEL_BADGE[seed.level] ?? ""} shrink-0">${seed.level}</span>
    </div>
    <div id="summary-content" hx-disable class="markdown-body text-sm"></div>
    <details class="mt-2" ${seed.body ? "" : "hidden"}>
      <summary class="cursor-pointer text-sm text-accent-600 dark:text-accent-400 hover:text-accent-500 select-none">Full lesson</summary>
      <div id="body-content" hx-disable class="markdown-body mt-3"></div>
    </details>
  </div>`
      : ""
  }
  ${
    inv.course.goal?.trim() || seed
      ? ""
      : html`<p class="my-5 text-sm text-gray-600 dark:text-gray-300">The invitation does not say what the course is for: your coach first asks what you want to be able to do.</p>`
  }
  <div class="mt-6 pt-4 border-t border-gray-100 dark:border-gray-800 space-y-3">
    <p class="text-sm text-gray-600 dark:text-gray-300">A course is written for one person. <strong class="text-gray-800 dark:text-gray-100">Your coach writes yours</strong>: it asks what you already know, one question at a time, then writes the course here, under Courses. Nothing of ${who === "Someone" ? "the sender" : who}'s course came with this invitation — not its page, not its steps, not their answers.</p>
    <div id="share-payloads" data-text="${d.code}" class="flex flex-wrap items-center gap-3">
      <button type="button" onclick="copyShare('text', this)" class="bg-accent-600 hover:bg-accent-500 text-white font-semibold rounded-lg px-4 py-2 text-sm transition">📋 Copy invitation</button>
      <p class="text-xs text-gray-400 dark:text-gray-500">Then paste it to your agent: it offers to start the course.</p>
    </div>
    ${
      seed && !stored
        ? html`<form method="post" action="/lessons/import" class="flex flex-wrap items-center gap-3">
      <input type="hidden" name="from" value="lessons" />
      <input type="hidden" name="text" value="${d.code}" />
      <button type="submit" class="inline-flex items-center px-3 py-1.5 rounded-lg text-sm font-medium border transition bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:border-accent-400">＋ Add the lesson to my lessons</button>
      <p class="text-xs text-gray-400 dark:text-gray-500">Nothing is saved until you click.</p>
    </form>`
        : ""
    }
  </div>
</div>`;

  const head = html`<link id="hljs-theme" rel="stylesheet" href="/static/vendor/hljs-dark.min.css" />`;
  const scripts = sharedLessonScripts(seed);

  return layout({
    title: `${inv.course.title} — devcoach`,
    currentPath: "/lessons",
    uiTheme: d.uiTheme,
    head,
    body,
    scripts,
  });
}

export interface SettingsData {
  settings: Settings;
  notebookContent: string;
  notebookPath: string;
  uiTheme: string;
  flash?: {
    imported: number;
    skipped: number;
    invalid: number;
    groups: number;
    notebook: number;
  } | null;
  /** The numbers typed out of their range: the other settings were saved, these were not. */
  invalidNumbers?: NumberSetting[];
  /** The language typed on the form was not one: the other settings were saved, it was not. */
  invalidLanguage?: boolean;
}

const NUMBER_SETTING_LABELS: Record<NumberSetting, string> = {
  max_per_day: "Max lessons per day",
  min_gap_minutes: "Minimum gap between lessons",
  nudge_every: "Interactions between lessons",
};

/** What a save left out, above the form. */
function refusedNotice(text: string): Html {
  return html`<div role="alert" class="mb-4 px-4 py-2 rounded-lg border text-sm bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-700 text-yellow-800 dark:text-yellow-300">
  ${text}
</div>`;
}

function refusedNumberNotice(key: NumberSetting): Html {
  const { min, max } = NUMBER_SETTINGS[key];
  return refusedNotice(
    `${NUMBER_SETTING_LABELS[key]} takes a whole number from ${min} to ${max}, so it was not changed; the other settings were saved.`,
  );
}

export function settingsPage(d: SettingsData): Html {
  const gap = d.settings.min_gap_minutes;
  const themeRadios: [string, string, string][] = [
    ["system", "System", "🌓"],
    ["light", "Light", "☀️"],
    ["dark", "Dark", "🌙"],
  ];
  const homeRadios: [string, string, string][] = [
    ["auto", "Auto", "🏠"],
    ["lessons", "Lessons", "📚"],
    ["knowledge", "Knowledge map", "🧭"],
  ];
  const f = d.flash;

  const pacingFields = html`<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div class="grid grid-rows-subgrid row-span-3 gap-y-0">
          <label for="max-per-day" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">${NUMBER_SETTING_LABELS.max_per_day}</label>
          <input id="max-per-day" type="number" name="max_per_day" min="${NUMBER_SETTINGS.max_per_day.min}" max="${NUMBER_SETTINGS.max_per_day.max}" value="${d.settings.max_per_day}" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500" />
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">Lessons in a 24h window.</p>
        </div>
        <div class="grid grid-rows-subgrid row-span-3 gap-y-0">
          <label for="min-gap-minutes" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">${NUMBER_SETTING_LABELS.min_gap_minutes}</label>
          <select id="min-gap-minutes" name="min_gap_minutes" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500">
            ${gapOptions(gap).map(([val, lbl]) => html`<option value="${val}" ${gap === val ? "selected" : ""}>${lbl}</option>`)}
          </select>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">Minimum gap between lessons.</p>
        </div>
      </div>
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div class="grid grid-rows-subgrid row-span-3 gap-y-0">
          <label for="nudge-every" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">${NUMBER_SETTING_LABELS.nudge_every}</label>
          <input id="nudge-every" type="number" name="nudge_every" min="${NUMBER_SETTINGS.nudge_every.min}" max="${NUMBER_SETTINGS.nudge_every.max}" value="${d.settings.nudge_every}" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500" />
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">A cue at most once every N replies. 0 turns cues off: lessons only when you ask for one.</p>
        </div>
        <div class="grid grid-rows-subgrid row-span-3 gap-y-0">
          <label for="nudge-scope" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">Count interactions</label>
          <select id="nudge-scope" name="nudge_scope" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500">
            <option value="session" ${d.settings.nudge_scope === "session" ? "selected" : ""}>Per chat session</option>
            <option value="global" ${d.settings.nudge_scope === "global" ? "selected" : ""}>Globally</option>
          </select>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">Per-chat or across all sessions.</p>
        </div>
      </div>
      <div>
        <label for="nudge-in-course" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">While a course is in progress</label>
        <select id="nudge-in-course" name="nudge_in_course" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500">
          <option value="continue" ${d.settings.nudge_in_course === "continue" ? "selected" : ""}>Lesson cues keep coming</option>
          <option value="pause" ${d.settings.nudge_in_course === "pause" ? "selected" : ""}>Lesson cues wait until the course is over</option>
        </select>
        <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">A course can last weeks; by default it does not silence the coach.</p>
      </div>`;

  // Format, then language, one per row: half a column is too narrow for their longest choices.
  // The preview under them, switched by the select.
  const lessonCardFields = html`<div x-data="{ format: '${d.settings.lesson_format}' }" class="space-y-4">
        <div>
          <label for="lesson-format" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">Lesson card in the chat</label>
          <select id="lesson-format" name="lesson_format" x-model="format" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500">
            <option value="quote-color" ${d.settings.lesson_format === "quote-color" ? "selected" : ""}>Quote in devcoach's teal</option>
            <option value="boxed" ${d.settings.lesson_format === "boxed" ? "selected" : ""}>Quote in a teal frame</option>
            <option value="quote" ${d.settings.lesson_format === "quote" ? "selected" : ""}>Plain quote</option>
            <option value="bands" ${d.settings.lesson_format === "bands" ? "selected" : ""}>Dash bands (earlier versions)</option>
          </select>
        </div>
        <div>
          <label for="language" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">Language of lessons and courses</label>
          <select id="language" name="language" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500">
            <option value="auto" ${d.settings.language === "auto" ? "selected" : ""}>Auto (default)</option>
            ${languageSettingOptions(d.settings.language).map(
              (language) =>
                html`<option value="${language.tag}" ${language.tag === d.settings.language ? "selected" : ""}>${language.label}</option>`,
            )}
          </select>
          <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">Auto follows the language you write in. Any other choice puts every lesson and course in that language.</p>
        </div>
        <div>
          <p class="text-xs text-gray-500 dark:text-gray-400 mb-1">How a lesson looks in the chat with this format:</p>
          ${LESSON_FORMATS.map((format) => lessonFormatPreview(format, d.settings.lesson_format))}
          <p id="language-caption" data-language-caption aria-live="polite" class="text-xs text-gray-500 dark:text-gray-400 mt-2">${languageCaption(d.settings.language)}</p>
        </div>
      </div>`;

  const dashboardFields = html`<fieldset class="border-0 p-0 m-0">
        <legend class="block text-sm text-gray-600 dark:text-gray-400 mb-1">UI theme</legend>
        <div class="flex gap-2">
          ${themeRadios.map(
            ([value, label, icon]) => html`<label class="flex-1 cursor-pointer">
            <input type="radio" name="ui_theme" value="${value}" ${d.settings.ui_theme === value ? "checked" : ""} class="sr-only peer" />
            <span class="flex flex-col items-center justify-center gap-1 px-3 py-2 rounded border border-gray-300 dark:border-gray-700 peer-checked:border-accent-500 peer-checked:bg-accent-50 dark:peer-checked:bg-accent-900/30 peer-checked:text-accent-700 dark:peer-checked:text-accent-300 text-gray-500 dark:text-gray-400 text-xs font-medium transition select-none"><span class="text-base leading-none">${icon}</span>${label}</span>
          </label>`,
          )}
        </div>
        <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">System follows your OS preference.</p>
      </fieldset>
      <fieldset class="border-0 p-0 m-0">
        <legend class="block text-sm text-gray-600 dark:text-gray-400 mb-1">Home page</legend>
        <div class="flex gap-2">
          ${homeRadios.map(
            ([value, label, icon]) => html`<label class="flex-1 cursor-pointer">
            <input type="radio" name="ui_home" value="${value}" ${d.settings.ui_home === value ? "checked" : ""} class="sr-only peer" />
            <span class="flex flex-col items-center justify-center gap-1 px-3 py-2 rounded border border-gray-300 dark:border-gray-700 peer-checked:border-accent-500 peer-checked:bg-accent-50 dark:peer-checked:bg-accent-900/30 peer-checked:text-accent-700 dark:peer-checked:text-accent-300 text-gray-500 dark:text-gray-400 text-xs font-medium transition select-none"><span class="text-base leading-none">${icon}</span>${label}</span>
          </label>`,
          )}
        </div>
        <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">Auto opens Lessons once you have one, the knowledge map before.</p>
      </fieldset>`;

  const sharingFields = html`<div>
        <label for="share-name" class="block text-sm text-gray-600 dark:text-gray-400 mb-1">Your name (for sharing)</label>
        <input id="share-name" type="text" name="share_name" maxlength="80" value="${d.settings.share_name ?? ""}" placeholder="git user.name when empty" autocomplete="off" class="w-full bg-gray-50 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white rounded px-3 py-2 text-sm focus:outline-none focus:border-accent-500" />
        <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">Proposed as the sender when you share a lesson. Empty → your git name.</p>
      </div>`;

  // A narrow window stacks the groups in source order. From lg: Pacing over Dashboard on the left,
  // Lesson card over Sharing on the right; the two groups that span two rows absorb the difference,
  // so both columns end on the same line.
  const body = html`
<h1 class="text-2xl font-bold mb-6 text-accent-600 dark:text-accent-400">Settings</h1>
${
  f
    ? html`<div class="mb-4 px-4 py-2 rounded-lg border text-sm ${f.invalid ? "bg-yellow-50 dark:bg-yellow-900/20 border-yellow-200 dark:border-yellow-700 text-yellow-800 dark:text-yellow-300" : "bg-green-50 dark:bg-green-900/20 border-green-200 dark:border-green-700 text-green-700 dark:text-green-300"}">
  ${f.imported} lesson${f.imported !== 1 ? "s" : ""} imported.${f.skipped ? ` ${f.skipped} skipped (already in DB).` : ""}${f.invalid ? ` ${f.invalid} rejected (failed validation).` : ""}${f.groups ? ` ${f.groups} group${f.groups !== 1 ? "s" : ""} added.` : ""}${f.notebook ? " Notebook restored." : ""}
</div>`
    : ""
}
${(d.invalidNumbers ?? []).map(refusedNumberNotice)}
${
  d.invalidLanguage
    ? refusedNotice(
        "That is not a language tag devcoach knows, so the language of lessons and courses was not changed; the other settings were saved. Use a tag such as it, en or pt-BR, or auto.",
      )
    : ""
}
<form method="post" action="/settings" onsubmit="try { localStorage.removeItem('theme-override') } catch (e) {}">
  <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
    ${settingsGroup("group-pacing", "Pacing", "lg:col-start-1 lg:row-start-1", pacingFields)}
    ${settingsGroup("group-lesson-card", "Lesson card", "lg:col-start-2 lg:row-start-1 lg:row-span-2", lessonCardFields)}
    ${settingsGroup("group-dashboard", "Dashboard", "lg:col-start-1 lg:row-start-2 lg:row-span-2", dashboardFields)}
    ${settingsGroup("group-sharing", "Sharing", "lg:col-start-2 lg:row-start-3", sharingFields)}
  </div>
  <div class="mt-6 pt-6 border-t border-gray-200 dark:border-gray-800 flex flex-wrap items-center gap-x-4 gap-y-2">
    <button type="submit" class="bg-accent-600 hover:bg-accent-500 text-white font-semibold rounded px-4 py-2 text-sm transition">Save settings</button>
    <p class="text-xs text-gray-500 dark:text-gray-400">Saves Pacing, Lesson card, Dashboard and Sharing together.</p>
  </div>
</form>

<div class="mt-6 space-y-6">
  <section aria-labelledby="backup-title" class="${SETTINGS_CARD}">
    <h2 id="backup-title" class="${SETTINGS_HEADING}">Backup &amp; Restore</h2>
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-5">
      <div class="flex flex-col gap-1">
        <p class="text-sm font-medium text-gray-700 dark:text-gray-200">Full backup</p>
        <p class="text-xs text-gray-400 dark:text-gray-500">Settings + knowledge map + lessons + coaching notebook as a zip file.</p>
        <a href="/settings/export" class="mt-auto inline-flex items-center justify-center gap-1.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium rounded px-4 py-2 text-sm transition">↓ Download backup</a>
      </div>
      <div class="flex flex-col gap-1">
        <p class="text-sm font-medium text-gray-700 dark:text-gray-200">Restore backup</p>
        <p class="text-xs text-gray-400 dark:text-gray-500">Overwrites settings, knowledge map &amp; coaching notebook; duplicate lessons are skipped.</p>
        <form method="post" action="/settings/import" enctype="multipart/form-data" class="mt-auto flex flex-col xl:flex-row gap-2">
          <input id="file-restore" type="file" name="file" accept=".zip,.json" class="hidden" onchange="updateLabel('file-restore','label-restore','restore-submit')" />
          <label id="label-restore" for="file-restore" class="xl:flex-1 min-w-0 cursor-pointer block text-center bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium rounded px-3 py-2 text-sm transition truncate">Choose file…</label>
          <button id="restore-submit" type="submit" disabled class="bg-accent-600 hover:bg-accent-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium rounded px-3 py-2 text-sm transition">Restore</button>
        </form>
      </div>
      <div class="flex flex-col gap-1">
        <p class="text-sm font-medium text-gray-700 dark:text-gray-200">Lessons only</p>
        <p class="text-xs text-gray-400 dark:text-gray-500">Export just the lesson log as JSON (no settings).</p>
        <a href="/lessons/export" class="mt-auto inline-flex items-center justify-center gap-1.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium rounded px-4 py-2 text-sm transition">↓ Download lessons</a>
      </div>
      <div class="flex flex-col gap-1">
        <p class="text-sm font-medium text-gray-700 dark:text-gray-200">Import lessons</p>
        <p class="text-xs text-gray-400 dark:text-gray-500">Merge a lessons JSON file; duplicates are skipped.</p>
        <form method="post" action="/lessons/import" enctype="multipart/form-data" class="mt-auto flex flex-col xl:flex-row gap-2">
          <input id="file-import" type="file" name="file" accept=".json" class="hidden" onchange="updateLabel('file-import','label-import','import-submit')" />
          <label id="label-import" for="file-import" class="xl:flex-1 min-w-0 cursor-pointer block text-center bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium rounded px-3 py-2 text-sm transition truncate">Choose file…</label>
          <button id="import-submit" type="submit" disabled class="bg-accent-600 hover:bg-accent-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium rounded px-3 py-2 text-sm transition">Import</button>
        </form>
      </div>
    </div>
  </section>

  <div class="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl p-6" x-data="{ nbMode: 'preview' }">
    <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
      <p class="text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">Coaching Notebook</p>
      <div class="flex items-center gap-2">
        <div class="flex rounded border border-gray-200 dark:border-gray-700 overflow-hidden text-xs font-medium">
          <button type="button" @click="nbMode = 'preview'" :class="nbMode === 'preview' ? 'bg-accent-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'" class="px-3 py-1.5 transition">Preview</button>
          <button type="button" @click="nbMode = 'source'" :class="nbMode === 'source' ? 'bg-accent-600 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'" class="px-3 py-1.5 transition border-l border-gray-200 dark:border-gray-700">Source</button>
        </div>
        <a href="/settings/notebook/download" class="inline-flex items-center gap-1.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium rounded px-3 py-1.5 text-xs transition">↓ Download</a>
        <a href="vscode://file/${d.notebookPath}" title="Open in VS Code" class="inline-flex items-center gap-1.5 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-700 dark:text-gray-200 font-medium rounded px-3 py-1.5 text-xs transition"><img src="/static/vscode.svg" class="w-4 h-4" alt="VS Code" />Open in VS Code</a>
      </div>
    </div>
    <div x-show="nbMode === 'preview'" id="notebook-preview-settings" hx-disable class="markdown-body min-h-24"></div>
    <pre x-show="nbMode === 'source'" style="display:none" class="text-xs font-mono bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded p-3 overflow-x-auto whitespace-pre-wrap text-gray-700 dark:text-gray-200 min-h-24">${d.notebookContent}</pre>
</div>`;

  const scripts = html`<script src="/static/vendor/marked.min.js"></script>
<script src="/static/vendor/purify.min.js"></script>
<script>
function updateLabel(inputId, labelId, submitId) {
  var input = document.getElementById(inputId);
  document.getElementById(labelId).textContent = input.files.length ? input.files[0].name : 'Choose file…';
  document.getElementById(submitId).disabled = !input.files.length;
}
// The caption under the preview names the language picked, as the list names it.
(function () {
  var captions = ${raw(jsonForScript(LANGUAGE_CAPTION))};
  var select = document.getElementById('language');
  var caption = document.getElementById('language-caption');
  select.addEventListener('change', function () {
    var picked = select.options[select.selectedIndex];
    caption.textContent = select.value === 'auto' ? captions.auto : captions.named.replace('{name}', picked.text);
  });
})();
marked.setOptions({ breaks: true, gfm: true });
${raw(showMarkdown("notebook-preview-settings", d.notebookContent))}
</script>`;

  return layout({
    title: "Settings — devcoach",
    currentPath: "/settings",
    uiTheme: d.uiTheme,
    body,
    scripts,
  });
}
