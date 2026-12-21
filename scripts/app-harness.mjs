// Runs the app template (assets/app/index.html) outside Claude, against a real devcoach.
//
// The Claude app gives an installed artifact `window.claude`: its devcoach tools, Claude, the
// desktop. This harness stands in for it: a page-side `window.claude` whose `mcp` forwards to a
// real `devcoach mcp` process on demo data in a temporary home, and which allows exactly the
// tools the skill's declaration lists (assets/references/app.md). Claude and the desktop are
// scripted stand-ins: they exercise the page's own code, they prove nothing about the platform.
//
//   node scripts/app-harness.mjs                 serve it and print the address (Ctrl+C stops)
//   node scripts/app-harness.mjs --check         drive it in a browser and assert; exit 1 on a miss
//   node scripts/app-harness.mjs --shots <dir>   capture each view, light and dark
//   --port <n>  (7921)    --outside  (no window.claude: a plain browser tab)
//
// Run after `npm run build`. --check and --shots need Playwright: `npm i --no-save playwright`,
// or PLAYWRIGHT_MODULE=<path to its index.mjs>; PLAYWRIGHT_CHANNEL=chrome uses an installed Chrome.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { strFromU8, unzipSync } from "fflate";
import { bin, fixture, hasFfmpeg, restoreDemo, root, shrinkPng } from "./lib/docs-capture.mjs";

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const PORT = Number(value("--port", "7921"));
const BASE = `http://127.0.0.1:${PORT}`;

// ── What the page is allowed: the skill's own declaration ───────────────────────────────────
const reference = readFileSync(join(root, "assets", "references", "app.md"), "utf8");
const declaration = JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(reference)[1]);
const { server: SERVER, tools: DECLARED } = declaration.mcp.servers[0];

// ── A real devcoach, on demo data ───────────────────────────────────────────────────────────
const home = mkdtempSync(join(tmpdir(), "dc-app-"));
const env = restoreDemo(home);
const devcoach = spawn("node", [bin, "mcp"], { env, stdio: ["pipe", "pipe", "ignore"] });
const waiting = new Map();
createInterface({ input: devcoach.stdout }).on("line", (line) => {
  try {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  } catch {
    // not a JSON-RPC line
  }
});
let lastId = 0;
const rpc = (method, params) =>
  new Promise((resolve) => {
    const id = ++lastId;
    waiting.set(id, (message) =>
      resolve(
        message.result ?? {
          isError: true,
          content: [{ type: "text", text: message.error?.message ?? "error" }],
        },
      ),
    );
    devcoach.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
await rpc("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "app-harness", version: "1" },
});
devcoach.stdin.write(
  `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
);

// What the scripted Claude answers with: a real course document, from the screenshot fixture.
const demoCourse = strFromU8(
  unzipSync(readFileSync(fixture))["courses/from-a-cache-miss-to-a-stampede/index.html"],
);
const demoSteps = [...demoCourse.matchAll(/<section\b[^>]*\sid="(step-\d+)"/g)].map((m) => m[1]);

// ── The stand-in for window.claude, as page code ────────────────────────────────────────────
function runtime(SERVER, DECLARED, demoCourse, demoSteps) {
  const post = (method, params) =>
    fetch("/rpc", { method: "POST", body: JSON.stringify({ method, params }) }).then((r) =>
      r.json(),
    );
  const asResult = (answer) => {
    const text = answer.content?.find((block) => block.type === "text")?.text;
    if (answer.isError)
      throw { code: "tool_error", server: SERVER, message: text ?? "tool error", result: answer };
    let payload = answer.structuredContent;
    if (payload === undefined && text !== undefined) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }
    return { ...answer, payload };
  };
  const watchers = [];
  // ?refuse=<code>: every call is refused with that code, until the test clears it; "hang" = no
  // answer at all. A window opened by the install itself is refused with capability_disabled.
  const query = new URLSearchParams(location.search);
  window.__refuse = query.get("refuse");
  // ?installing=<ms>: the window the install opens, hidden and not connected for that long.
  const born = Date.now();
  const installing = () => Date.now() - born < Number(query.get("installing") ?? 0);
  const calls = [];
  window.__calls = calls;
  const asked = [];
  window.__asked = asked;
  const mcp = {
    async listTools() {
      const { tools } = await post("tools/list");
      return {
        servers: [
          {
            server: SERVER,
            authStatus: "connected",
            tools: tools
              .filter((t) => DECLARED.includes(t.name))
              .map((t) => ({
                name: t.name,
                description: t.description,
                annotations: t.annotations,
              })),
          },
        ],
      };
    },
    async callTool(server, tool, input) {
      if (installing()) {
        window.__tooEarly = (window.__tooEarly ?? 0) + 1;
        throw { code: "capability_disabled", server, message: "not connected" };
      }
      if (window.__refuse === "hang") return new Promise(() => {});
      if (window.__refuse) throw { code: window.__refuse, server, message: "refused" };
      if (server !== SERVER)
        throw { code: "server_not_connected", server, message: "no such server" };
      if (!DECLARED.includes(tool))
        throw { code: "not_in_manifest", server, message: `${tool} is not declared` };
      calls.push({ tool, input });
      return asResult(await post("tools/call", { name: tool, arguments: input ?? {} }));
    },
    watchTool(server, tool, input, handler) {
      const watcher = {
        tool,
        live: true,
        run: () =>
          mcp.callTool(server, tool, input).then(
            (result) => watcher.live && handler({ type: "data", result }),
            (error) => watcher.live && handler({ type: "error", error }),
          ),
      };
      watchers.push(watcher);
      queueMicrotask(watcher.run);
      return () => {
        watcher.live = false;
      };
    },
    async invalidate(_server, tool) {
      for (const watcher of watchers)
        if (watcher.live && (!tool || watcher.tool === tool)) watcher.run();
    },
  };

  // A scripted Claude: it calls the page's tools as Claude would, and answers from what they return.
  const lastUser = (input) =>
    typeof input === "string" ? input : input.filter((turn) => turn.role === "user").at(-1).content;
  const sample = async (input, options = {}) => {
    asked.push({
      input,
      tools: (options.tools ?? []).map((tool) => tool.name),
      modelTier: options.modelTier,
    });
    const question = lastUser(input);
    let text;
    if (typeof input === "string" && input.startsWith("Write the HTML document")) {
      text = demoCourse;
      // As slow as asked: the document arrives in pieces, and stopping stops it.
      for (let piece = 1; window.__pace && piece < 20; piece++) {
        await new Promise((resolve) => setTimeout(resolve, window.__pace));
        if (options.signal?.aborted) throw { code: "cancelled", message: "stopped" };
        options.onText?.({ text: text.slice(0, (text.length * piece) / 20), delta: "" });
      }
    } else if (
      /course|step by step/i.test(question) &&
      options.tools?.some((tool) => tool.name === "propose_course")
    ) {
      const said = await options.tools
        .find((tool) => tool.name === "propose_course")
        .execute({ topic: question }, { signal: options.signal });
      text = `I opened the course form for you. ${said}`;
    } else if (options.tools?.some((tool) => tool.name === "search_lessons")) {
      const found = await options.tools
        .find((tool) => tool.name === "search_lessons")
        .execute({ query: "" }, { signal: options.signal });
      text = `You have ${found.length} lessons. The latest is "${found[0]?.title}".`;
    } else {
      text = "A scripted answer.";
    }
    for (const size of [0.3, 0.7, 1])
      options.onText?.({ text: text.slice(0, Math.ceil(text.length * size)), delta: "" });
    return { text, truncated: false, modelTierApplied: options.modelTier ?? "default" };
  };
  sample.json = async (input) => {
    asked.push({ input, json: true });
    return {
      title: "From a cache miss to a stampede, again",
      topic_id: "caching",
      goal: "Explain why a hot key expiring can take the origin down.",
      prerequisites: ["cache TTL", "request concurrency"],
      steps: demoSteps.map((_, i) => ({
        title: `Step ${i + 1}`,
        kind: i === demoSteps.length - 1 ? "check" : "concept",
      })),
    };
  };
  sample.limits = async () => ({ maxPromptBytes: 262144, tools: { maxCount: 16 } });

  // The installed app's window: every call is recorded, nothing is drawn.
  const desktopLog = [];
  window.__desktop = desktopLog;
  const record =
    (name) =>
    async (...values) => {
      desktopLog.push({
        name,
        values: values.map((v) => (typeof v === "object" && v ? Object.keys(v) : v)),
        options: values[0],
      });
      return true;
    };
  const desktop = {
    install: { state: async () => "installed" },
    permissions: {
      state: async () => query.get("menu") ?? "granted",
      request: async () => {
        desktopLog.push({ name: "permissions.request" });
        return { "menu-bar": "granted" };
      },
    },
    window: {
      setOptions: record("window.setOptions"),
      show: record("window.show"),
      place: async () => {
        if (installing()) throw new Error("ECANCELED: the window is hidden");
        return { width: 1080, height: 720 };
      },
    },
    app: { dock: { setIcon: record("dock.setIcon") } },
    os: { platform: async () => query.get("platform") ?? "darwin" },
    tray: { set: record("tray.set"), remove: record("tray.remove") },
  };
  const capabilities = { mcp, sample, desktop };
  window.claude = { use: async (name) => capabilities[name] ?? null };
}

// ── The page, with the stand-in in front of its own script ──────────────────────────────────
const template = readFileSync(join(root, "assets", "app", "index.html"), "utf8");
const injected = `<script>(${runtime})(${[SERVER, DECLARED, demoCourse, demoSteps].map((v) => JSON.stringify(v).replaceAll("<", "\\u003c")).join(",")});</script>`;
const page = flag("--outside")
  ? template
  : template.replace('<script type="module">', `${injected}\n<script type="module">`);
const opened = [];

const http = createServer(async (request, response) => {
  if (request.method === "POST" && request.url === "/rpc") {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { method, params } = JSON.parse(body);
    // open_ui would start a dashboard and a browser on this machine: answered here instead.
    if (method === "tools/call" && params.name === "open_ui") {
      const url = `http://localhost:7860/courses/${params.arguments.course_id}`;
      opened.push(url);
      const answer = { url, dashboard: "running", opened: true };
      response.end(
        JSON.stringify({
          content: [{ type: "text", text: JSON.stringify(answer) }],
          structuredContent: answer,
        }),
      );
      return;
    }
    response.end(JSON.stringify(await rpc(method, params)));
    return;
  }
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(page);
});
await new Promise((resolve) => http.listen(PORT, "127.0.0.1", resolve));
const stop = () => {
  http.close();
  devcoach.kill();
};

if (!flag("--check") && !flag("--shots")) {
  console.log(
    `The devcoach app on demo data: ${BASE}\nAllowed tools (from references/app.md): ${DECLARED.join(", ")}`,
  );
  process.on("SIGINT", () => {
    stop();
    process.exit(0);
  });
} else {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? "playwright");
  const browser = await chromium.launch(
    process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {},
  );
  let failed = 0;
  const check = (name, ok, detail = "") => {
    if (!ok) failed++;
    console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`);
  };
  const tool = async (name, input = {}) => {
    const answer = await rpc("tools/call", { name, arguments: input });
    return answer.structuredContent ?? JSON.parse(answer.content[0].text);
  };
  const tab = (view, name) => view.getByRole("tab", { name }).click();
  try {
    if (flag("--check")) {
      const view = await browser.newPage({ viewport: { width: 1180, height: 820 } });
      const errors = [];
      view.on("pageerror", (error) => errors.push(error.message));
      view.on("console", (message) => message.type() === "error" && errors.push(message.text()));
      await view.goto(BASE);
      await view.waitForSelector(".numbers b");

      const before = await tool("get_lessons", { limit: 0 });
      check(
        "today shows the numbers",
        (await view.locator(".numbers b").first().textContent()) === String(before.length),
        `${before.length} lessons`,
      );
      const waiting = before.filter((lesson) => !lesson.imported && !lesson.feedback).slice(0, 5);
      check(
        "today lists the lessons that wait for an answer, with their three buttons",
        (await view.locator(".columns button.small").count()) === waiting.length * 3,
        `${waiting.length} lessons`,
      );
      // an element that reaches the page as text is written [object …]
      const asText = [];
      for (const name of ["Today", "Lessons", "Knowledge", "Courses"]) {
        await tab(view, name);
        if (/\[object |undefined/.test((await view.locator("#view").textContent()) ?? ""))
          asText.push(name);
      }
      check("every tab is drawn whole", asText.length === 0, asText.join(", "));
      await tab(view, "Lessons");
      check("lessons are listed", (await view.locator(".row").count()) === before.length);
      await view.locator(".row").first().click();
      check(
        "a lesson opens with its text",
        ((await view.locator(".lesson .md").textContent()) ?? "").length > 200,
      );
      check(
        "lesson markdown is sanitized HTML",
        (await view.locator(".lesson .md p, .lesson .md pre").count()) > 0,
      );

      check(
        "its code is coloured, its level and its tags are there",
        (await view.locator(".lesson pre .hljs-keyword").count()) > 0 &&
          (await view.locator(".lesson .chip.level").count()) === 1 &&
          (await view.locator(".lesson button.tag").count()) === before[0].categories.length,
      );
      const tag = before[0].categories[0];
      await view.locator(".lesson button.tag").first().click();
      check(
        "a tag finds the lessons that carry it",
        (await view.locator(".row").count()) ===
          before.filter((l) =>
            `${l.title} ${l.topic_id} ${l.categories.join(" ")} ${l.summary} ${l.shared_by ?? ""}`
              .toLowerCase()
              .includes(tag.toLowerCase()),
          ).length,
        tag,
      );
      await view.locator("#search").fill("");
      await view.locator(".tools").getByRole("button", { name: "senior" }).click();
      check(
        "a level filters the list, each level in its colour",
        (await view.locator(".row").count()) === before.filter((l) => l.level === "senior").length,
      );
      await view.locator(".tools").getByRole("button", { name: "senior" }).click();

      const first = before[0];
      await view.getByRole("button", { name: first.starred ? "★ Starred" : "☆ Star" }).click();
      await view.waitForFunction(
        (label) => document.querySelector(".lesson .actions button")?.textContent === label,
        first.starred ? "☆ Star" : "★ Starred",
      );
      check(
        "a star reaches devcoach",
        (await tool("get_lessons", { limit: 0 }))[0].starred === !first.starred,
      );
      await view.locator(".lesson").getByRole("button", { name: "💡 Understood" }).click();
      await view.waitForFunction(() =>
        [...document.querySelectorAll(".lesson .actions button.on")].some((button) =>
          button.textContent.includes("Understood"),
        ),
      );
      check(
        "feedback reaches devcoach",
        (await tool("get_lessons", { limit: 0 }))[0].feedback === "understood",
      );

      await tab(view, "Knowledge");
      check(
        "knowledge shows the topics",
        (await view.locator(".topic").count()) === (await tool("get_profile")).knowledge.length,
      );
      await tab(view, "Courses");
      const coursesBefore = (await tool("get_courses")).courses;
      check(
        "courses are listed",
        (await view.locator(".grid .card").count()) === coursesBefore.length,
      );
      await view.getByRole("button", { name: "Open course" }).first().click();
      await view.waitForFunction(() => window.__calls.some((call) => call.tool === "open_ui"));
      check(
        "a course opens in the dashboard",
        opened.length === 1 && opened[0].includes("/courses/"),
        opened[0],
      );

      // A course set aside in a chat comes back from the app, on a click, as it was left.
      const aside = coursesBefore.find((course) => course.status === "active");
      await tool("update_course_progress", { course_id: aside.id, status: "abandoned" });
      await view.locator("#refresh").click();
      const resume = view.getByRole("button", { name: "Resume" });
      await resume.waitFor();
      check(
        "an abandoned course offers to resume it, and only that one",
        (await resume.count()) === 1 &&
          /You set it aside\. Resume it to go on from step \d/.test(
            (await view.locator(".grid .card").filter({ has: resume }).textContent()) ?? "",
          ),
      );
      await resume.click();
      await resume.waitFor({ state: "detached" });
      const back = (await tool("get_courses", { course_id: aside.id })).courses[0];
      check(
        "resuming makes it active again, its steps as they were",
        back.status === "active" &&
          back.steps.map((step) => step.status).join() ===
            aside.steps.map((step) => step.status).join(),
        `${back.status}: ${back.steps.map((step) => step.status).join(" ")}`,
      );
      const resumed = await view.evaluate(() =>
        window.__calls.filter((call) => call.tool === "update_course_progress"),
      );
      check(
        "the app resumes and ticks no step off",
        resumed.length === 1 &&
          JSON.stringify(resumed[0].input) ===
            JSON.stringify({ course_id: aside.id, status: "active" }),
        JSON.stringify(resumed.map((call) => call.input)),
      );

      await view.getByRole("button", { name: "Ask" }).click();
      await view.locator("#ask-box").fill("What did I learn last?");
      await view.getByRole("button", { name: "Send" }).click();
      await view.waitForFunction(() =>
        /You have \d+ lessons/.test(document.querySelector("#talk")?.textContent ?? ""),
      );
      const asked = await view.evaluate(() => window.__asked.at(-1));
      check(
        "asking gives Claude read tools only",
        asked.tools.join() === "search_lessons,read_lesson,get_profile,list_courses,propose_course",
        asked.tools.join(", "),
      );

      await view.locator("#ask-box").fill("Teach me cache stampedes step by step");
      await view.getByRole("button", { name: "Send" }).click();
      await view.waitForSelector("#course-topic");
      check(
        "asking for a course opens the form, and creates nothing",
        (await tool("get_courses")).courses.length === coursesBefore.length,
      );
      await view.getByRole("button", { name: "Plan it" }).click();
      await view.getByRole("button", { name: "Write it" }).waitFor();
      check(
        "the form says which tab it belongs to",
        (await view.getByRole("tab", { name: "Courses" }).getAttribute("aria-selected")) === "true",
      );
      await view.getByRole("button", { name: "Yes" }).first().click();

      // A course takes minutes: it must be plain that it is being written, on every tab.
      await view.evaluate(() => {
        window.__pace = 120;
      });
      await view.getByRole("button", { name: "Write it" }).click();
      const progress = view.locator('[data-progress="sheet"]');
      await view.waitForFunction(() =>
        /Writing step 2 of/.test(document.querySelector('[data-progress="sheet"]')?.textContent),
      );
      check(
        "while it is written, the sheet says the step, the size and the time",
        /Writing step \d of \d · \d+ KB · \d:\d\d/.test((await progress.textContent()) ?? ""),
        (await progress.textContent()) ?? "",
      );
      check(
        "the steps already written are ticked",
        (await view.locator(".step.done").count()) >= 1 &&
          (await view.locator(".step.now").count()) === 1,
      );
      // The Courses tab is also the list of the courses: coming back to it must show this one.
      await tab(view, "Courses");
      const draft = view.locator("#draft");
      check(
        "the Courses tab shows it first, above the courses already there",
        /Being written now/.test((await draft.textContent()) ?? "") &&
          /Writing step \d of \d/.test((await draft.textContent()) ?? "") &&
          (await view.locator(".grid .card").count()) === coursesBefore.length,
      );
      await draft.getByRole("button", { name: "Show" }).click();
      check("and leads back to it", await progress.isVisible());
      await tab(view, "Lessons");
      const line = view.locator("#job");
      check(
        "another tab keeps a line about it, with its course",
        /Writing step \d of \d.*From a cache miss/.test((await line.textContent()) ?? ""),
        (await line.locator(".what").textContent()) ?? "",
      );
      await line.getByRole("button", { name: "Stop" }).click();
      await view.waitForFunction(() =>
        /The plan is ready/.test(document.querySelector("#job")?.textContent),
      );
      check(
        "stopping keeps the plan and creates nothing",
        (await tool("get_courses")).courses.length === coursesBefore.length,
      );
      await line.getByRole("button", { name: "Look at it" }).click();
      await view.evaluate(() => {
        window.__pace = 25;
      });
      await view.getByRole("button", { name: "Write it" }).click();
      await tab(view, "Knowledge");
      await line.getByRole("button", { name: "Open it" }).waitFor();
      check(
        "the end reaches whichever tab is open",
        /is ready: \d steps/.test((await line.textContent()) ?? "") &&
          (await view.locator(".topic").count()) > 0,
        (await line.locator(".what").textContent()) ?? "",
      );
      const coursesAfter = (await tool("get_courses")).courses;
      const written = coursesAfter.find(
        (course) => !coursesBefore.some((old) => old.id === course.id),
      );
      check(
        "the course is stored with its steps",
        written?.steps.length === demoSteps.length,
        `${written?.id}: ${written?.steps.length} steps`,
      );
      check(
        "its prerequisites carry the answers",
        JSON.stringify(written?.prerequisites) ===
          JSON.stringify([
            { concept: "cache TTL", known: true },
            { concept: "request concurrency", known: false },
          ]),
      );
      await line.getByRole("button", { name: "Open it" }).click();
      await line.waitFor({ state: "hidden" });
      check(
        "the new course opens on request",
        opened.at(-1)?.endsWith(`/courses/${written?.id}`),
        opened.at(-1),
      );

      const used = [
        ...new Set(await view.evaluate(() => window.__calls.map((call) => call.tool))),
      ].sort();
      check(
        "every call was a declared tool",
        used.every((name) => DECLARED.includes(name)),
        used.join(", "),
      );
      const desktop = await view.evaluate(() => window.__desktop.map((entry) => entry.name));
      check(
        "the installed app sets its icon and its menu bar item",
        desktop.includes("dock.setIcon") && desktop.includes("tray.set"),
      );
      // Each system gets its own drawing; Windows does not recolour the one near its clock.
      const icons = {};
      const set = await browser.newPage({ viewport: { width: 1180, height: 820 } });
      set.on("pageerror", (error) => errors.push(error.message));
      await set.goto(BASE);
      await set.getByRole("button", { name: "Settings" }).click();
      const stored = () => tool("get_settings");
      const saved = (key) =>
        set
          .locator(".set, .card h2")
          .filter({ has: set.locator(".saved") })
          .first()
          .waitFor({ timeout: 4000 })
          .then(
            () => stored().then((now) => now[key]),
            () => "never saved",
          );
      await set.getByRole("tab", { name: "Today" }).click();
      await set.evaluate(() => {
        const last = window.__desktop.findLast((entry) => entry.name === "tray.set");
        last.options.menu.find((item) => item.label === "Settings…").click();
      });
      const fromIcon = await set.locator(".formats").count();
      await set.getByRole("tab", { name: "Today" }).click();
      await set.keyboard.press("Meta+,");
      check(
        "settings open from the icon's menu and with the Mac's shortcut too",
        fromIcon === 1 && (await set.locator(".formats").count()) === 1,
      );
      await set.getByLabel("Minimum gap between lessons").selectOption("60");
      check("a setting is saved when it changes", (await saved("min_gap_minutes")) === 60);
      await set.getByRole("button", { name: /Quote in a teal frame/ }).click();
      await set.waitForFunction(() => document.querySelector(".formats .on .boxed"));
      check("the card's look is picked by its picture", (await stored()).lesson_format === "boxed");
      await set.getByLabel("Language of lessons and courses").selectOption("it");
      await set.waitForFunction(
        () =>
          document.querySelector("#set-language")?.value === "it" &&
          document.querySelector(".saved"),
      );
      await set.getByLabel("Your name, for sharing").fill("Ada");
      await set.getByLabel("Your name, for sharing").press("Enter");
      await set.waitForFunction(
        () =>
          document.querySelector("#set-share_name")?.value === "Ada" &&
          document.querySelector(".saved"),
      );
      const now = await stored();
      check("language and name are saved too", now.language === "it" && now.share_name === "Ada");
      await set.evaluate(() => {
        window.__refuse = "cancelled";
      });
      await set.getByLabel("Max lessons per day").selectOption("5");
      await set.getByRole("alert").waitFor({ timeout: 4000 });
      check(
        "a change not confirmed says so, and the setting shows what is stored",
        (await set.locator("#set-max_per_day").inputValue()) === String(now.max_per_day) &&
          (await stored()).max_per_day === now.max_per_day,
      );
      await set.close();

      // The install opens the window hidden and not connected yet: the page waits, then just works.
      const born = await browser.newPage();
      await born.goto(`${BASE}/?installing=2600&menu=prompt`);
      const works = await born.waitForSelector(".numbers b", { timeout: 8000 }).then(
        () => true,
        () => false,
      );
      const early = await born.evaluate(() => window.__tooEarly ?? 0);
      check("opened by its own install, it waits and then works by itself", works && early === 0);
      await born.locator(".numbers").first().click();
      const requested = () =>
        born.evaluate(() => window.__desktop.some((c) => c.name === "permissions.request"));
      const unasked = !(await requested());
      await born.getByRole("button", { name: "Show in the menu bar" }).click();
      await born.waitForFunction(() => window.__desktop.some((c) => c.name === "tray.set"));
      check(
        "the menu bar is asked for from its own button, not from any click",
        unasked && (await requested()) && (await born.locator("#menu-bar").isHidden()),
      );
      await born.close();

      // Any other refusal of the first reads: say so, and recover.
      for (const code of ["capability_disabled", "server_not_connected", "upstream_error"]) {
        const refused = await browser.newPage();
        await refused.goto(`${BASE}/?refuse=${code}`);
        const again = refused.locator("#notice").getByRole("button", { name: "Try again" });
        const told = await again.waitFor({ timeout: 4000 }).then(
          () => true,
          () => false,
        );
        check(
          `refused with ${code}, it says so instead of loading for ever`,
          told && (await refused.locator("#view .spin").count()) === 0,
          ((await refused.locator("#notice").textContent()) ?? "").slice(0, 60),
        );
        if (told) {
          await refused.evaluate(() => {
            window.__refuse = null;
          });
          await again.click();
          const back = await refused.waitForSelector(".numbers b", { timeout: 4000 }).then(
            () => true,
            () => false,
          );
          check(
            "…and Try again brings it back",
            back && (await refused.locator("#notice").isHidden()),
          );
        }
        await refused.close();
      }
      const slow = await browser.newPage();
      await slow.clock.install();
      await slow.goto(`${BASE}/?refuse=hang`);
      await slow.waitForSelector("#view .spin");
      await slow.clock.fastForward(11_000);
      check(
        "no answer at all: after ten seconds it offers to try again",
        (await slow.locator("#view").getByRole("button", { name: "Try again" }).count()) === 1,
      );
      await slow.close();

      for (const platform of ["darwin", "win32"]) {
        const app = await browser.newPage();
        await app.goto(`${BASE}/?platform=${platform}`);
        await app.waitForFunction(() =>
          window.__desktop.some((entry) => entry.name === "tray.set"),
        );
        icons[platform] = await app.evaluate(async () => {
          const last = (name) => window.__desktop.findLast((entry) => entry.name === name);
          const tray = last("tray.set").options;
          const picture = new Image();
          picture.src = tray.icon;
          await picture.decode();
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = picture.width;
          const context = canvas.getContext("2d");
          context.drawImage(picture, 0, 0);
          const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
          const seen = [...data].some((value, i) => i % 4 < 3 && value > 60 && data[i | 3] > 200);
          return {
            app: last("dock.setIcon").values[0],
            coloured: seen,
            template: tray.iconIsTemplate !== false,
          };
        });
        await app.close();
      }
      const { darwin, win32 } = icons;
      check(
        "the Mac gets its tile and a black shape for the menu bar",
        darwin.template && !darwin.coloured && darwin.app.length < 256 * 1024,
        `${Math.round(darwin.app.length / 1024)} KB`,
      );
      check(
        "Windows gets its own icon, and a coloured one by the clock",
        !win32.template && win32.coloured && win32.app !== darwin.app,
        `${Math.round(win32.app.length / 1024)} KB`,
      );
      for (const platform of ["darwin", "win32"]) {
        const app = await browser.newPage({ colorScheme: "light" });
        await app.goto(`${BASE}/?platform=${platform}`);
        const shown = () =>
          app.evaluate(() =>
            window.__desktop.filter((c) => c.name === "dock.setIcon").map((c) => c.values[0]),
          );
        await app.waitForFunction(() => window.__desktop.some((c) => c.name === "dock.setIcon"));
        await app.emulateMedia({ colorScheme: "dark" });
        await app
          .waitForFunction(
            () => window.__desktop.filter((c) => c.name === "dock.setIcon").length > 1,
            null,
            { timeout: 3000 },
          )
          .catch(() => {});
        const [light, dark] = await shown();
        check(`${platform}: the icon follows the theme while it is open`, dark && light !== dark);
        await app.close();
      }
      check("no page error", errors.length === 0, errors.join(" | "));

      const outside = await browser.newPage();
      await outside.route("**/*", (route) =>
        route.request().url() === `${BASE}/`
          ? route.fulfill({ contentType: "text/html", body: template })
          : route.continue(),
      );
      await outside.goto(BASE);
      await outside.waitForSelector("#notice:not([hidden])");
      check(
        "outside Claude it says where to open it",
        (await outside.locator("#notice").textContent()).includes("Claude desktop app"),
      );
    }
    if (flag("--shots")) {
      // The docs' pictures (docs/screenshots/app-*.png): the same geometry as the dashboard's.
      const dir = value("--shots");
      mkdirSync(dir, { recursive: true });
      const shrink = hasFfmpeg();
      for (const scheme of ["light", "dark"]) {
        const view = await browser.newPage({
          viewport: { width: 1180, height: 720 },
          colorScheme: scheme,
          deviceScaleFactor: 2,
        });
        await view.goto(BASE);
        await view.waitForSelector(".numbers b");
        const shot = async (name) => {
          const file = join(dir, `app-${name}-${scheme}.png`);
          await view.screenshot({ path: file });
          if (shrink) shrinkPng(file);
        };
        await shot("today");
        await tab(view, "Lessons");
        await view.locator(".row").nth(1).click();
        await shot("lesson");
        await view.getByRole("button", { name: "Settings" }).click();
        await shot("settings");
        await tab(view, "Courses");
        await view.getByRole("button", { name: "Ask" }).click();
        await view.locator("#ask-box").fill("What did I learn last?");
        await view.getByRole("button", { name: "Send" }).click();
        await view.waitForFunction(() =>
          /You have \d+ lessons/.test(document.querySelector("#talk")?.textContent ?? ""),
        );
        await shot("ask");
        await view.close();
      }
      console.log(`Captured into ${dir}`);
    }
  } finally {
    await browser.close();
    stop();
  }
  process.exit(failed ? 1 : 0);
}
