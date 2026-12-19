// The lesson card as HTML, for the MCP App that draws it in chat clients (Claude Desktop).
// Pure functions, no DOM: the tests load this file as it is.
import { mark, svg } from "../logo/shapes.mjs";

const LOGO = svg(mark("var(--dc-teal)", "var(--dc-text)"), 'class="logo" aria-hidden="true"');
const LABEL = `${LOGO}devcoach`;

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text as HTML text: the five characters that could open markup, escaped. */
export function escapeHtml(text) {
  return String(text ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

const FORMATS = ["quote-color", "boxed", "quote", "bands"];

/** A lesson format the card knows; anything else is the default. */
export function cardFormat(name) {
  return FORMATS.includes(name) ? name : "quote-color";
}

/**
 * The lesson out of a tool call: `log_lesson`'s arguments while it runs, its structured result
 * once it has answered. Null when there is no lesson to show (an error, a call still empty).
 */
export function lessonOf(data) {
  if (!data || typeof data !== "object") return null;
  const { title, topic_id: topic, level, body, summary, lesson_format: format } = data;
  const text = typeof body === "string" && body.trim() ? body : summary;
  if (typeof title !== "string" || !title.trim() || typeof text !== "string" || !text.trim()) {
    return null;
  }
  return {
    title: title.trim(),
    topic: typeof topic === "string" ? topic : "",
    level: typeof level === "string" ? level : "",
    body: text,
    format: cardFormat(format),
  };
}

/**
 * What colours a fenced block, as marked's `highlight` option: the code marked up by
 * highlight.js when the fence names a language the library has. Anything else (no language, a
 * language it lacks, no library) is left to marked, which keeps the text as it is: the card
 * never guesses, because a guess colours prose and program output.
 */
export function colourWith(hljs) {
  return (code, language) =>
    language && hljs?.getLanguage(language) ? hljs.highlight(code, { language }).value : undefined;
}

/**
 * The lesson's markdown as HTML that is safe to insert: marked, then DOMPurify, so the
 * sanitiser sees the highlighter's markup too. Code takes its colours when the whole lesson is
 * here, not on each frame of a draft: a block still being written would change colour as it
 * grows. `page` holds the three libraries the page inlines (its `window`).
 */
export function renderBody(lesson, page) {
  const highlight = lesson.writing ? undefined : colourWith(page.hljs);
  return page.DOMPurify.sanitize(page.marked.parse(lesson.body, { highlight }));
}

const textOf = (value) => (typeof value === "string" ? value : "");

/**
 * The lesson as far as it has been written: `log_lesson`'s arguments while the model is still
 * producing them. Any part may be missing or cut short, so nothing is required of it.
 */
export function draftOf(data) {
  const part = data && typeof data === "object" ? data : {};
  return {
    title: textOf(part.title).trim(),
    topic: textOf(part.topic_id),
    level: textOf(part.level),
    body: textOf(part.body),
    format: cardFormat(part.lesson_format),
    writing: true,
  };
}

/**
 * The card's markup. `bodyHtml` is the lesson's markdown already rendered AND sanitised by the
 * caller; every other value is escaped here.
 */
export function cardHtml(lesson, bodyHtml) {
  const meta = [lesson.topic, lesson.level].filter(Boolean).map(escapeHtml).join(" · ");
  const title = lesson.title ? `<h1 class="title">${escapeHtml(lesson.title)}</h1>` : "";
  const writing = lesson.writing
    ? `<span class="writing" role="status"><i class="spin"></i>writing the lesson…</span>`
    : "";
  const body = `<div class="body">${bodyHtml}</div>`;
  if (lesson.format === "bands") {
    return [
      `<article class="card bands">`,
      `<p class="band"><span>${LABEL}</span>${writing}</p>`,
      title,
      body,
      `<p class="band">${meta}</p>`,
      `</article>`,
    ].join("");
  }
  const sep = meta ? ` · ${meta}` : "";
  return [
    `<article class="card ${lesson.format}">`,
    `<p class="head"><span class="label">${LABEL}</span><span class="meta">${sep}</span>${writing}</p>`,
    title,
    body,
    `</article>`,
  ].join("");
}
