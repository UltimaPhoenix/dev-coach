// The view of devcoach's lesson card: runs inside the frame a chat client opens for the
// `log_lesson` tool (an MCP App, protocol 2026-01-26). It only draws: the lesson arrives with
// the tool call.
//
// It speaks the view's side of the protocol itself, in JSON-RPC over postMessage, instead of
// bundling the MCP Apps SDK: the SDK would add 650 KB (zod, the MCP client) to a page that
// receives three notifications. The SDK stays the reference: the local host used to check this
// page (scripts/lesson-app/host.html) is built on its AppBridge.
import { cardHtml, lessonOf } from "./card.mjs";

const PROTOCOL_VERSION = "2026-01-26";
const host = window.parent;
const root = document.getElementById("lesson");
const pending = new Map();
let nextId = 1;

const send = (message) => host.postMessage({ jsonrpc: "2.0", ...message }, "*");
const notify = (method, params = {}) => send({ method, params });
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    send({ id, method, params });
  });

/** Markdown → HTML that is safe to insert: marked, then DOMPurify (both inlined in the page). */
const renderMarkdown = (markdown) => window.DOMPurify.sanitize(window.marked.parse(markdown));

function show(data) {
  const lesson = lessonOf(data);
  if (!lesson) return;
  root.innerHTML = cardHtml(lesson, renderMarkdown(lesson.body));
  root.hidden = false;
}

/** The host's theme, colours and fonts, where it gives them. */
function applyHost(context) {
  const page = document.documentElement;
  if (context?.theme === "dark" || context?.theme === "light") {
    page.dataset.theme = context.theme;
    page.style.colorScheme = context.theme;
  }
  for (const [name, value] of Object.entries(context?.styles?.variables ?? {})) {
    if (name.startsWith("--") && typeof value === "string") page.style.setProperty(name, value);
  }
  const fonts = context?.styles?.css?.fonts;
  if (typeof fonts === "string" && !document.getElementById("host-fonts")) {
    const style = document.createElement("style");
    style.id = "host-fonts";
    style.textContent = fonts;
    document.head.append(style);
  }
}

const notifications = {
  // The arguments arrive first (the card shows at once); the saved lesson replaces them.
  "ui/notifications/tool-input": (params) => show(params?.arguments),
  "ui/notifications/tool-result": (params) => {
    if (!params?.isError) show(params?.structuredContent);
  },
  "ui/notifications/host-context-changed": applyHost,
};
// What the host may ask of a view that offers no tools of its own.
const answers = { ping: () => ({}), "ui/resource-teardown": () => ({}) };

window.addEventListener("message", (event) => {
  const message = event.data;
  if (event.source !== host || message?.jsonrpc !== "2.0") return;
  if (message.method === undefined) {
    const waiting = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) waiting?.reject(message.error);
    else waiting?.resolve(message.result);
  } else if (message.id === undefined) {
    notifications[message.method]?.(message.params);
  } else if (answers[message.method]) {
    send({ id: message.id, result: answers[message.method]() });
  } else {
    send({ id: message.id, error: { code: -32601, message: "Method not found" } });
  }
});

// The frame is as tall as the card: tell the host whenever that changes.
let lastHeight = 0;
new ResizeObserver(() => {
  const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
  if (height === lastHeight) return;
  lastHeight = height;
  notify("ui/notifications/size-changed", { height });
}).observe(document.documentElement);

const session = await request("ui/initialize", {
  protocolVersion: PROTOCOL_VERSION,
  appInfo: { name: "devcoach lesson card", version: "1.0.0" },
  appCapabilities: {},
});
applyHost(session?.hostContext);
notify("ui/notifications/initialized");
