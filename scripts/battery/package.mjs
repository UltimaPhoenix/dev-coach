// The npm package installed from scratch: the server introduces itself, its tools, the card, the
// courses, and the same operations through the shell.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { accepted, MCP_APPS, OPERATIONS, refused, sandbox } from "./sandbox.mjs";
import { checks, LAB, workdir } from "./shared.mjs";

const CARD_PAGE = "ui://devcoach/lesson-card.html";
const COURSE_HTML =
  '<!doctype html><section id="step-1"><h2>One</h2></section><section id="step-2"><h2>Two</h2></section>';

/** The package of the lab, named devcoach-<version>.tgz. */
function findPackage() {
  const builds = join(LAB, "build");
  const file = existsSync(builds) && readdirSync(builds).find((f) => /^devcoach-.*\.tgz$/.test(f));
  if (!file) throw new Error(`no package in ${builds}: run \`npm run battery -- build\``);
  return { file, path: join(builds, file), version: file.replace(/^devcoach-|\.tgz$/g, "") };
}

/** Installs it in `folder` and returns its entry script. */
function install({ file, path }, folder) {
  copyFileSync(path, join(folder, file)); // a relative name needs no quotes in a Windows shell
  const quiet = ["--silent", "--no-audit", "--no-fund"];
  const done = spawnSync("npm", ["install", ...quiet, "--prefix", ".", `./${file}`], {
    cwd: folder,
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  if (done.status !== 0) throw new Error(`npm install failed: ${done.stderr || done.error}`);
  return join(folder, "node_modules", "devcoach", "dist", "bin.js");
}

const lesson = (id) => ({
  id,
  topic_id: "sqlite",
  categories: ["sqlite"],
  title: `Lesson ${id}`,
  level: "mid",
  summary: "s",
  body: "A body.\n\n💡 **Senior tip:** a tip.",
});

const { section, check, finish } = checks("the package, installed from scratch");
const folder = workdir("package");
const built = findPackage();
const bin = install(built, folder);

async function theServer({ rpc, call, hello }) {
  const { version } = hello.serverInfo;
  check("the server says its version", version === built.version, version);
  const { tools } = await rpc("tools/list", {});
  check(`${OPERATIONS} tools`, tools.length === OPERATIONS, String(tools.length));
  const tool = (name) => tools.find((one) => one.name === name);
  const openUi = tool("open_ui").inputSchema.properties;
  check(
    "open_ui takes course_id and open",
    ["port", "course_id", "open"].every((name) => name in openUi),
  );
  check(
    "every get_* tool is read-only",
    tools
      .filter((one) => one.name.startsWith("get_"))
      .every((one) => one.annotations?.readOnlyHint === true),
  );
  check(
    "log_lesson names the card's page",
    tool("log_lesson")._meta?.ui?.resourceUri === CARD_PAGE,
  );
  const { resources } = await rpc("resources/list", {});
  check(
    "the card's page is a resource",
    resources.some((one) => one.uri === CARD_PAGE),
    `${resources.length} resources`,
  );
  const saved = (await call("log_lesson", lesson("plain-one"))).structuredContent;
  check(
    "without MCP Apps the model writes the card",
    !saved.card_shown && /write the card now/.test(saved.reply_check),
  );
  check(
    "and log_lesson names what it saved, without sending the lesson back",
    saved.id === "plain-one" && Boolean(saved.topic_id) && saved.body === undefined,
    Object.keys(saved).join(", "),
  );
}

/** Makes a course over MCP, checking each step, and returns its id. */
async function aCourse({ call }) {
  const created = await call("create_course", {
    title: "Integration course",
    topic_id: "sqlite",
    goal: "Read a query plan",
  });
  const { id, how_to_open, reply_check } = created.structuredContent;
  check(
    "create_course answers how_to_open and the hand-over",
    how_to_open?.prompt === "open my course" && /ask ONE yes\/no question/.test(reply_check),
    how_to_open?.terminal,
  );
  const document = { course_id: id, html: COURSE_HTML };
  const stored = (await call("save_course_document", document)).structuredContent;
  check(
    "save_course_document stores it once",
    stored?.sections?.join() === "step-1,step-2" &&
      refused(await call("save_course_document", document)),
  );
  const step = { course_id: id, title: "One", kind: "concept", anchor: "step-1" };
  check("its sections register as steps", accepted(await call("add_course_step", step)));
  check(
    "open_ui refuses an unknown course and starts nothing",
    refused(await call("open_ui", { course_id: "nope" })),
  );
  return id;
}

/** What the user's own app takes from devcoach; returns the app's page. */
async function whatTheAppReads({ call }) {
  const skillFile = async (file) => (await call("get_skill", { file })).structuredContent;
  const { content, path } = await skillFile("app/index.html");
  check(
    "get_skill serves the app template, with its path",
    content.startsWith("<!DOCTYPE html>") &&
      existsSync(path) &&
      readFileSync(path, "utf8") === content,
  );
  const contract = (await skillFile("references/course.md")).content;
  check(
    "the course contract the app cuts out is there",
    contract.includes("\n## 4. ") && contract.includes("\n## 5. "),
  );
  const stats = (await call("get_stats")).structuredContent;
  check(
    "get_stats has what the app reads",
    ["total_lessons", "lessons_today", "lessons_this_week", "imported_lessons"].every(
      (name) => name in stats,
    ),
  );
  return content;
}

function theShell({ api }, { courseId, appPage }) {
  const listed = api("--json");
  const names = (listed.result?.operations ?? listed.result ?? []).map((one) => one.name);
  check(
    `devcoach api lists the same ${OPERATIONS} operations`,
    listed.code === 0 && names.length === OPERATIONS && names.includes("save_course_document"),
    String(names.length),
  );
  const template = api("get_skill", { file: "app/index.html" });
  check(
    "the app template is served through the shell too",
    template.code === 0 && template.ok === true && template.result.content === appPage,
  );
  const courses = api("get_courses");
  check(
    "a course made over MCP is read through the shell",
    courses.code === 0 &&
      courses.ok &&
      courses.result.courses.some((one) => one.id === courseId && one.steps.length === 1),
  );
}

async function theCard({ rpc, call }) {
  const briefing = (await call("get_briefing")).structuredContent;
  check(
    "with MCP Apps the briefing says the client shows the card",
    briefing.lesson_format?.shown_by === "devcoach",
  );
  const saved = (await call("log_lesson", lesson("apps-one"))).structuredContent;
  check(
    "with MCP Apps log_lesson says the card is shown",
    saved.card_shown === true && /Do NOT write the card/.test(saved.reply_check),
  );
  check(
    "and its answer holds the lesson, which the card's page draws",
    typeof saved.title === "string" && typeof saved.body === "string",
  );
  const page = (await rpc("resources/read", { uri: CARD_PAGE })).contents?.[0];
  check(
    "the card's page is one self-contained document",
    page?.mimeType === "text/html;profile=mcp-app" &&
      page.text.length > 20_000 &&
      !/src="https?:/.test(page.text),
    `${Math.round((page?.text.length ?? 0) / 1024)} KB`,
  );
}

section("a client that shows text only, and the shell beside it");
const plain = sandbox(join(folder, "plain"), bin);
await plain.withServer({}, async (client) => {
  await theServer(client);
  const courseId = await aCourse(client);
  const appPage = await whatTheAppReads(client);
  theShell(plain, { courseId, appPage });
});
section("a client that draws the card itself (MCP Apps)");
await sandbox(join(folder, "apps"), bin).withServer(MCP_APPS, theCard);
finish();
