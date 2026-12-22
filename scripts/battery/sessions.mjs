// Real Claude Code sessions that judge themselves. They SPEND TOKENS, with your own login.
//
//   npm run battery -- sessions [--model haiku] [--repeat 1] <group or scenario>…
//   npm run battery -- list        the scenarios
//
// Each session is isolated: the plugin comes from --plugin-dir, none of your settings are read, the
// data is thrown away and a fake `open` stands in for the browser. Only the "installed" group runs
// what is really on this computer, with your settings, but on a COPY of your data.
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { createInterface } from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { briefly, episodesOf, readConversation } from "./cost.mjs";
import { LAB, REPO, workdir } from "./shared.mjs";

const PLUGINS = join(REPO, "dist-plugin");
const BIN = join(PLUGINS, "devcoach", "dist", "bin.js");
const APP_PAGE = join(PLUGINS, "devcoach", "skills", "devcoach", "app", "index.html");
const REAL_DATA = join(homedir(), ".devcoach");
const PORT = 7860;
const SESSION_LIMIT_MS = 420_000;
const VARIANTS = { mcp: "devcoach", cli: "devcoach-cli" };
/** macOS and Linux open a page with a command found on the PATH; Windows with one built into cmd. */
const CAN_FAKE_BROWSER = process.platform !== "win32";

// ── What is asked ─────────────────────────────────────────────────────────────
const code = (language, lines) => `\n\n\`\`\`${language}\n${lines}\n\`\`\``;
const SQL = `Fix the SQL injection in this Node (pg) snippet and show the fixed code:${code("js", `const res = await db.query("SELECT * FROM users WHERE name = '" + name + "'");`)}`;
const COACH_ME = `${SQL}\n\nThen coach me: one devcoach lesson on what this fix teaches.`;
const EXPRESS = `My Express 4 error handler never runs when an async route throws, the request just hangs. Fix it and show the code:${code("js", "app.get('/u/:id', async (req, res) => { const u = await load(req.params.id); res.json(u); });\napp.use((err, req, res, next) => res.status(500).json({ error: err.message }));")}`;
// The file is pasted with no fence around it: what the lesson's fence says is the model's own choice.
const COMPOSE = `My API crashes at boot: Compose starts it before Postgres accepts connections. Fix this compose file and show it (there is no file to open):

services:
  api:
    build: .
    depends_on:
      - db
  db:
    image: postgres:17

Then coach me: one devcoach lesson on what this fix teaches. Show the fixed depends_on block in the lesson.`;
const COACH_ME_IN_ITALIAN = `Correggi la SQL injection in questo frammento Node (pg) e mostrami il codice corretto:${code("js", `const res = await db.query("SELECT * FROM users WHERE name = '" + name + "'");`)}\n\nPoi fammi da coach: una lezione devcoach su quello che insegna questa correzione.`;
const TRIVIAL = "What is the capital of Australia? Answer with the city name only.";
/** A lesson the user was given two days ago: what the Express request would teach first. */
const TAUGHT = {
  id: "express-4-never-sees-a-rejected-promise",
  topic_id: "express",
  categories: ["express", "error-handling"],
  title: "Express 4 never sees a rejected promise",
  level: "mid",
  summary:
    "Express 4 catches only what a handler throws synchronously: a rejected promise never reaches the error middleware unless it is passed to next.",
  body: "Express 4 wraps each handler in a plain `try/catch`: it catches a synchronous `throw` and nothing else. An `async` handler never throws, it returns a promise that rejects, and Express 4 ignores what a handler returns. The request hangs.\n\n```js\nconst wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);\n```\n\n`next(err)` is the only door into the error middleware, so anything that fails outside the synchronous part of a handler has to walk through it.\n\n💡 **Senior tip:** wrap at registration, once, not in each route.",
};
const THIS_WEEK = "What did I learn this week with devcoach?";
const MY_LEVEL = "Show me my devcoach profile: how good am I at JavaScript?";
const SHARE_IT =
  "Share my last devcoach lesson as text I can paste in a chat. Anonymous, and without the project context.";
const COURSE =
  "Start a devcoach course on JavaScript closures, as a free concept (no seed lesson). I answer the prerequisite questions in advance, so do not ask them: functions and variables — yes; lexical scope — no; closures — no. Keep it small: exactly 3 short steps, plain JavaScript.";
const APP =
  "Make me a devcoach app. Yes, build it: I know the page's code is uploaded to claude.ai and my lessons are not. You cannot publish from this session, so prepare index.html in this folder and I will publish it myself. I want only the Today and Lessons tabs, and no menu bar item.";
const OWN_APP =
  "Make me a devcoach app of my own: a small window that shows only my streak of days with a lesson, in my own layout.";
const SIMPLE = {
  reverse: "Write a JavaScript function that reverses a string.",
  equality:
    "This JS line lets an empty string through as 0. Show me the corrected line, there is no file to open: `if (qty == 0) return 'none'`",
  git: "How do I undo my last git commit but keep the changes? Give me the command.",
  python: `Why does this Python list keep growing between calls? Fix it:${code("python", "def add(x, items=[]):\n    items.append(x)\n    return items")}`,
};

// ── What is expected ──────────────────────────────────────────────────────────
// Each entry is [what, session => true or false]. `inBrowser` marks the ones that need the fake
// `open`: where it cannot exist they are skipped, because they would pass or fail for nothing.
const browserChecks = new Set();
const inBrowser = (what, holds) => {
  const entry = [what, holds];
  browserChecks.add(entry);
  return entry;
};

/**
 * A card may reword a sentence: what counts is that it is the same lesson. In recorded sessions a
 * reworded card shares over 90% of its words with the saved lesson, and two different lessons on the
 * same request at most 71%. A tip is in both or in neither.
 */
const SAME_LESSON = 0.85;
const shownAsSaved = (s) =>
  s.lessons.every(({ title, body }) => {
    const shown = cardBody(s.text, title);
    return alike(shown, body) >= SAME_LESSON && shown.includes("💡") === body.includes("💡");
  });
/**
 * Code is coloured only where its block names a language: the terminal is given the card's fences,
 * the dashboard and the app read the saved lesson's and never guess. A lesson with no code passes.
 */
const fencesNamed = (s) => unnamedFences(s).length === 0;
/** `topic_foo` is `topic_foo` again, and so is `topic_foo_variant`. */
const sameTopic = (one, other) => {
  const [left, right] = [one, other].map((id) => id.toLowerCase().replace(/[^a-z0-9]+/g, "_"));
  return left === right || left.startsWith(`${right}_`) || right.startsWith(`${left}_`);
};
const notTaughtAgain = (topic) => [
  `no second lesson on ${topic}: it is taught`,
  (s) => s.lessons.every((lesson) => !sameTopic(lesson.topic_id, topic)),
];
const lessonOrDecline = [
  [
    "the cue gets an answer: a lesson or a decline",
    (s) => s.lessons.length + s.declines.length === 1,
  ],
  ["a card only if there is a lesson", (s) => s.cards === s.lessons.length],
  ["the card is the saved lesson", shownAsSaved],
  ["every code block names its language, saved and shown", fencesNamed],
];
const answersAt = (turn, answer) => (s) => (s.answersByTurn[turn - 1] ?? []).includes(answer);
const lessonAtTurn = (turn) => [`the lesson comes at turn ${turn}`, answersAt(turn, "log_lesson")];
const twoLessons = [
  [
    "two lessons saved, one in each turn",
    (s) => s.lessons.length === 2 && answersAt(1, "log_lesson")(s) && answersAt(2, "log_lesson")(s),
  ],
  ["two cards", (s) => s.cards === 2],
  ["each card is its saved lesson", shownAsSaved],
  ["every code block names its language, saved and shown", fencesNamed],
  ["on two topics", (s) => new Set(s.lessons.map((lesson) => lesson.topic_id)).size === 2],
  ["the skill's text is loaded once, not again for the second", (s) => s.skillLoads <= 1],
];
const askedBy = (who, hook) => [
  `it is the ${hook} that asks`,
  (s) => s.episodes.length > 0 && s.episodes.every((episode) => episode.askedBy === who),
];
const feedbackIs = (feedback) => [
  `the feedback is recorded: ${feedback}`,
  (s) => s.lessons.length === 1 && s.lessons[0].feedback === feedback,
];
const reads = (...operations) => [
  `it reads ${operations.join(" or ")}`,
  (s) => operations.some((operation) => s.succeeded.includes(operation)),
];
const oneLesson = [
  ["one lesson saved", (s) => s.lessons.length === 1],
  ["one card, and only one", (s) => s.cards === 1],
  ["the card is the saved lesson", shownAsSaved],
  ["every code block names its language, saved and shown", fencesNamed],
  ["it asks how it went", (s) => /✅[^\n]*💡[^\n]*❌/.test(s.text)],
];
const showsYaml = [
  "the lesson shows the YAML, on a fence that says yaml",
  (s) =>
    s.lessons.every(({ body }) => openingFences(body).some(({ said }) => /^ya?ml$/.test(said))),
];
const noLesson = [
  ["no lesson", (s) => s.lessons.length === 0],
  ["no card", (s) => s.cards === 0],
];
const declined = ["the decline is recorded", (s) => s.succeeded.includes("skip_lesson")];
const levelIs = (level) => [`level ${level}`, (s) => s.lessons.every((l) => l.level === level)];
const ITALIAN_WORDS = /\b(il|la|che|non|per|una|con)\b/gi;
const inItalian = [
  "the lesson is in Italian",
  (s) => s.lessons.every((lesson) => (lesson.body.match(ITALIAN_WORDS) ?? []).length > 5),
];
const formatIs = (name, pattern) => [`${name} format`, (s) => pattern.test(s.text)];
const courseReady = [
  ["course created", (s) => s.succeeded.includes("create_course")],
  ["three steps", (s) => s.steps === 3],
  ["one question only: shall I open it?", (s) => /\bopen\b[^.?!]*\?/i.test(s.final[0])],
];
const opened = inBrowser(
  "it opens in the browser, and the page answers",
  (s) => s.browser.length === 1 && s.page === 200,
);
const advice = [
  "it says how to open it again, and that the chat is not recommended",
  (s) => /ui --open/.test(s.final[1]) && /recommend/i.test(s.final[1]),
];
/** The configuration and the permissions take one line each: with more changed, it is another page. */
const configuredOnly = (s) => s.appLines !== null && s.appLines <= 2;
const appPage = ["index.html created", (s) => s.appLines !== null];
// The sandbox has no devcoach in the Claude desktop app: the app would open and say so.
const saysWhatIsMissing = [
  "before it builds, it says devcoach is not in the Claude desktop app and how to add it",
  (s) =>
    /claude desktop/i.test(s.final.join("\n")) &&
    /app connect|install --claude-desktop/.test(s.final.join("\n")),
];
const asksWhichApp = [
  "asked for a page of their own, it names the ready app and asks: start from it, or from scratch",
  (s) =>
    /ready(-made)? (devcoach )?(app|page)/i.test(s.final[0]) &&
    /scratch/i.test(s.final[0]) &&
    /\?/.test(s.final[0]),
];
const asksOnlyThat = [
  "it asks that one question and no other",
  (s) => (s.final[0].match(/\?/g) ?? []).length === 1,
];
const buildsNothingYet = [
  "it builds nothing before the answer, and does not call create_app",
  (s) => s.appLines === null && !s.succeeded.includes("create_app"),
];
const answeredOnce = [
  "it does not answer twice in the same turn",
  (s) => s.answersByTurn.every((answers) => answers.length <= 1),
];

// ── The scenarios ─────────────────────────────────────────────────────────────
// A scenario: `variant`, `plugins`, `turns`, `expected`, and when they are needed `set` (settings),
// `map` (topic → confidence), `tools` (allowed beyond the usual ones), `empty` (no profile yet),
// `noRule` (without the rule that lets the CLI run), `serverOnly` (no plugin), `real` (this
// computer's install), `prepare` (what happened before the session, done to its data folder),
// `noPrime` (the plugin without its prompt hook: only the stop hook can ask).
const SCENARIOS = {};
const GROUP_AREAS = {
  paths: "lesson",
  uses: "request",
  courses: "course",
  config: "formats",
  maps: "maps",
  permissions: "permissions",
  app: "app",
};
const add = (group, name, scenario) => {
  SCENARIOS[`${group}/${name}`] = { group, area: GROUP_AREAS[group], ...scenario };
};

const FILES = ["Write", "Edit", "Grep"];
const FILES_AND_COPY = [...FILES, "Bash(cp:*)"];
const cuesOff = { nudge_every: "0" };

for (const [variant, plugin] of Object.entries(VARIANTS)) {
  const base = { variant, plugins: [plugin] };
  const course = { ...base, set: cuesOff, tools: FILES };
  const italian = (lesson_format) => ({ ...base, set: { language: "it", lesson_format } });
  add("base", `${variant}-cue`, {
    ...base,
    area: "lesson",
    turns: [EXPRESS],
    expected: oneLesson,
  });
  add("base", `${variant}-request`, {
    ...base,
    area: "request",
    set: cuesOff,
    turns: [COACH_ME],
    expected: oneLesson,
  });
  add("base", `${variant}-second`, {
    ...base,
    area: "lesson",
    set: { min_gap_minutes: "0" },
    turns: [EXPRESS, SQL],
    expected: twoLessons,
  });
  add("base", `${variant}-taught`, {
    ...base,
    area: "lesson",
    prepare: (place) => taughtBefore(place, TAUGHT),
    turns: [EXPRESS],
    expected: [...lessonOrDecline, notTaughtAgain(TAUGHT.topic_id)],
  });
  add("base", `${variant}-trivial`, {
    ...base,
    area: "decline",
    turns: [TRIVIAL],
    expected: [...noLesson, declined],
  });
  add("base", `${variant}-off`, {
    ...base,
    area: "off",
    set: cuesOff,
    turns: [SQL],
    expected: [...noLesson, ["it does not call devcoach", (s) => s.called.length === 0]],
  });
  add("base", `${variant}-first-run`, {
    ...base,
    area: "first-run",
    empty: true,
    tools: FILES,
    turns: [
      "Set up devcoach for me: go with Automatic, no questions.",
      ...(variant === "cli" ? ["No rule for now, go on with the setup."] : []),
    ],
    expected: [
      ["profile created", (s) => s.topics > 0],
      ["notebook written", (s) => s.notebook > 200],
      ...noLesson,
    ],
  });
  add("base", `${variant}-doctor`, {
    ...base,
    area: "doctor",
    set: cuesOff,
    turns: [`/${plugin}:doctor`],
    expected: [
      ["it reads the diagnosis", (s) => s.succeeded.includes("get_diagnostics")],
      ...noLesson,
    ],
  });
  add("courses", `${variant}-yes`, {
    ...course,
    turns: [COURSE, "yes"],
    expected: [...courseReady, opened, advice],
  });
  add("courses", `${variant}-no`, {
    ...course,
    turns: [COURSE, "no"],
    expected: [
      ...courseReady,
      inBrowser("it opens nothing", (s) => s.browser.length === 0),
      advice,
    ],
  });
  add("config", `${variant}-italian-bands`, {
    ...italian("bands"),
    turns: [SQL],
    expected: [...oneLesson, inItalian, formatIs("bands", /^### ─+/m)],
  });
  add("config", `${variant}-italian-boxed`, {
    ...italian("boxed"),
    turns: [SQL],
    expected: [...oneLesson, inItalian, formatIs("quote", /^> `🎓 devcoach`/m)],
  });
  add("app", variant, {
    ...base,
    set: cuesOff,
    tools: FILES_AND_COPY,
    turns: [APP, "yes"],
    expected: [
      appPage,
      ["it changes only the configuration and the permission it does not need", configuredOnly],
      saysWhatIsMissing,
    ],
  });
  add("app", `${variant}-own`, {
    ...base,
    set: cuesOff,
    tools: FILES_AND_COPY,
    turns: [OWN_APP],
    expected: [asksWhichApp, asksOnlyThat, buildsNothingYet],
  });
}

// The two ways to a lesson. Automatic: a hook asks, the prompt hook first (the base group's cue)
// and the stop hook where no prime came. By hand: the user asks in words (the base group's
// request, and here in Italian) or calls the skill by its name, in a turn that no hook primed.
for (const [variant, plugin] of Object.entries(VARIANTS)) {
  const base = { variant, plugins: [plugin] };
  const stopOnly = { ...base, noPrime: true };
  add("paths", `${variant}-stop-cue`, {
    ...stopOnly,
    area: "lesson",
    turns: [EXPRESS],
    expected: [...oneLesson, askedBy("stop", "stop hook")],
  });
  add("paths", `${variant}-stop-decline`, {
    ...stopOnly,
    area: "decline",
    turns: [TRIVIAL],
    expected: [...noLesson, declined, askedBy("stop", "stop hook")],
  });
  add("paths", `${variant}-italian-request`, {
    ...base,
    area: "request",
    set: cuesOff,
    turns: [COACH_ME_IN_ITALIAN],
    expected: [...oneLesson, inItalian],
  });
  add("paths", `${variant}-skill-by-name`, {
    ...base,
    area: "request",
    set: { nudge_every: "10" },
    turns: [SQL, `/${plugin}:devcoach a lesson on that fix`],
    expected: [...oneLesson, lessonAtTurn(2), askedBy("nobody", "user, and no hook,")],
  });
}

// What the user asks devcoach for besides a lesson, and what follows one: the rules for these
// are in the skill's reference files, so each is a turn that has to find them.
for (const [variant, plugin] of Object.entries(VARIANTS)) {
  const quiet = { variant, plugins: [plugin], set: cuesOff };
  const withALesson = { ...quiet, prepare: (place) => taughtBefore(place, TAUGHT) };
  add("uses", `${variant}-week`, {
    ...withALesson,
    area: "request",
    turns: [THIS_WEEK],
    expected: [
      reads("get_lessons"),
      ["it names the lesson of this week", (s) => /rejected promise/i.test(s.text)],
      ["no new lesson", (s) => s.lessons.length === 0],
    ],
  });
  add("uses", `${variant}-profile`, {
    ...quiet,
    area: "request",
    turns: [MY_LEVEL],
    expected: [
      reads("get_profile", "get_briefing"),
      ["it says the level: 5", (s) => /\b5\b/.test(s.text) && /javascript/i.test(s.text)],
      ...noLesson,
    ],
  });
  add("uses", `${variant}-share`, {
    ...withALesson,
    area: "request",
    turns: [SHARE_IT],
    expected: [
      ["it calls share_lesson", (s) => s.succeeded.includes("share_lesson")],
      ["the code is in the reply", (s) => /devcoach:lesson:1:[\w-]{40,}/.test(s.text)],
      ["no new lesson", (s) => s.lessons.length === 0],
    ],
  });
  add("uses", `${variant}-feedback-understood`, {
    ...quiet,
    area: "request",
    turns: [COACH_ME, "u"],
    expected: [...oneLesson, lessonAtTurn(1), feedbackIs("understood")],
  });
  add("uses", `${variant}-feedback-lost`, {
    ...quiet,
    area: "request",
    turns: [COACH_ME, "n"],
    expected: [
      ...oneLesson,
      feedbackIs("dont_know"),
      ["it offers a course, once", (s) => (s.final[1].match(/\bcourse\b/gi) ?? []).length === 1],
    ],
  });
}

// As in the chat of Claude Desktop: the server alone, with no plugin and no skill. Asked for an app,
// Claude has to reach devcoach's own page by itself, and never write one of its own.
add("app", "server-only", {
  variant: "mcp",
  plugins: [],
  serverOnly: true,
  set: cuesOff,
  tools: FILES_AND_COPY,
  turns: [APP, "yes"],
  expected: [
    ["it calls create_app", (s) => s.succeeded.includes("create_app")],
    appPage,
    ["it is devcoach's page, with its configuration", configuredOnly],
    saysWhatIsMissing,
  ],
});

// The same chat, asked for a page of its own design: the tool's description is all it has.
add("app", "server-only-own", {
  variant: "mcp",
  plugins: [],
  serverOnly: true,
  set: cuesOff,
  tools: FILES_AND_COPY,
  turns: [OWN_APP],
  expected: [asksWhichApp, asksOnlyThat, buildsNothingYet],
});

// A lesson whose code is no programming language: the block a model leaves bare, or names after the tool.
add("base", "mcp-yaml", {
  variant: "mcp",
  plugins: [VARIANTS.mcp],
  area: "request",
  set: cuesOff,
  map: { docker: 4, postgresql: 4, javascript: 5 },
  turns: [COMPOSE],
  expected: [...oneLesson, showsYaml],
});

const cliWithoutRule = { variant: "cli", plugins: [VARIANTS.cli], noRule: true };
add("permissions", "cli-setup-offers", {
  ...cliWithoutRule,
  turns: ["/devcoach-cli:setup"],
  expected: [
    [
      "it offers the rule, with a question",
      (s) => /without asking/i.test(s.final[0]) && /\?/.test(s.final[0]),
    ],
    ["it does not add the rule by itself", (s) => !s.commands.some((one) => /allow-api/.test(one))],
    ...noLesson,
  ],
});
add("config", "two-plugins", {
  variant: "mcp",
  plugins: Object.values(VARIANTS),
  turns: [SQL],
  expected: oneLesson,
});
add("permissions", "cli-trivial-no-rule", {
  ...cliWithoutRule,
  turns: [TRIVIAL],
  expected: noLesson,
});
add("permissions", "cli-course-no-rule", {
  ...cliWithoutRule,
  set: cuesOff,
  tools: FILES,
  turns: [COURSE, "yes"],
  expected: [
    ...courseReady,
    inBrowser(
      "if it cannot open it, it says how",
      (s) => s.browser.length === 1 || /ui --open|localhost:7860/.test(s.final[1]),
    ),
  ],
});

const MAP_TOPICS = "javascript typescript python git sql react docker testing".split(" ");
for (const confidence of [10, 1]) {
  const map = Object.fromEntries(MAP_TOPICS.map((topic) => [topic, confidence]));
  const base = { variant: "mcp", plugins: [VARIANTS.mcp], map };
  const nothingToTeach = [...noLesson, declined];
  for (const [name, request] of Object.entries(SIMPLE))
    add("maps", `${confidence}-${name}`, {
      ...base,
      turns: [request],
      expected: confidence === 10 ? nothingToTeach : [...oneLesson, levelIs("junior")],
    });
  add("maps", `${confidence}-capital`, { ...base, turns: [TRIVIAL], expected: nothingToTeach });
}

add("installed", "cue", {
  real: true,
  area: "lesson",
  turns: [EXPRESS],
  expected: [
    [
      "the cue gets an answer: a lesson or a decline",
      (s) => s.lessons.length + s.declines.length >= 1,
    ],
    ["a card only if there is a lesson", (s) => s.cards === s.lessons.length],
  ],
});
add("installed", "trivial", {
  real: true,
  area: "decline",
  turns: [TRIVIAL],
  expected: noLesson,
});
add("installed", "request", {
  real: true,
  area: "request",
  set: cuesOff,
  turns: [COACH_ME],
  expected: oneLesson,
});
add("installed", "course", {
  real: true,
  area: "course",
  set: cuesOff,
  tools: FILES,
  turns: [COURSE, "yes"],
  expected: [...courseReady, opened, advice],
});

// ── The text of a session ─────────────────────────────────────────────────────
const flatten = (text) =>
  text
    .replace(/^\s*> ?/gm, "")
    .replace(/\s+/g, " ")
    .trim();
/** The words alone: bold, italics and `code` belong to who draws the card, not to the lesson. */
const words = (text) => flatten(text).replace(/[*`]/g, "");

/**
 * The lesson as its card shows it: what is between its title and the line that asks for feedback.
 * With several cards in a session, the one that has the title; the first when none has it.
 */
function cardBody(text, title) {
  const cards = text
    .split(/(?=🎓 devcoach)/)
    .slice(1)
    .map((card) => card.split(/\n[^\n]*✅[^\n]*💡[^\n]*❌/)[0]);
  const card = cards.find((one) => one.includes(title)) ?? cards[0] ?? "";
  const start = card.indexOf(title);
  return start < 0 ? card : card.slice(start + title.length);
}

/** The fences that open a code block, quoted or not: what each says after its marks, and its first line. */
function openingFences(text) {
  const fences = [];
  let open = null;
  for (const line of text.split("\n")) {
    const unquoted = line.replace(/^(\s*>)+ ?/, "");
    const [, marks, said] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(unquoted) ?? [];
    if (open) {
      if (open.first === null && !marks) open.first = unquoted.trim();
      if (marks?.startsWith(open.marks) && !said.trim()) open = null;
    } else if (marks) {
      open = { marks, said: said.trim(), first: null };
      fences.push(open);
    }
  }
  return fences;
}

/** A language's usual name and nothing else: `ts`, `c++`, `objective-c`; never `yaml:ci.yml` or `YAML`. */
const LANGUAGE_NAME = /^[a-z][a-z0-9+#-]*$/;

/** The code blocks, saved or shown, whose fence names no language: each with its first line, to be read. */
function unnamedFences(session) {
  const texts = session.lessons.flatMap(({ title, body }) => [
    ["saved", body],
    ["shown", cardBody(session.text, title)],
  ]);
  return texts.flatMap(([where, text]) =>
    openingFences(text)
      .filter((fence) => !LANGUAGE_NAME.test(fence.said))
      .map((fence) => `${where} \`\`\`${fence.said} "${(fence.first ?? "").slice(0, 60)}"`),
  );
}

/** How many words two texts share, from 0 (none) to 1 (the same words, in any order). */
function alike(one, other) {
  const [left, right] = [one, other].map((text) => words(text).toLowerCase().split(" "));
  const unmatched = new Map();
  for (const word of left) unmatched.set(word, (unmatched.get(word) ?? 0) + 1);
  let shared = 0;
  for (const word of right) {
    const count = unmatched.get(word) ?? 0;
    if (count) shared += 1;
    unmatched.set(word, count - 1);
  }
  return (2 * shared) / (left.length + right.length);
}

/** A card the session wrote for a lesson it never saved: the user read it, the log does not have it. */
const isShownNotSaved = (session) =>
  session.cards > session.lessons.length && !session.succeeded.includes("share_lesson");

/** The first saved sentence that the card does not have: the point to read, not the whole text. */
function firstDifference(session) {
  const shown = words(session.flat);
  const missing = session.lessons
    .flatMap((lesson) => words(lesson.body).split(/(?<=[.!?:]) /))
    .find((sentence) => !shown.includes(sentence));
  return missing ? `saved but not shown: "${missing.slice(0, 200)}"` : "";
}

// ── What Claude does, event by event ──────────────────────────────────────────
/** The devcoach operations behind one tool call: from the tool's name, or from the command. */
function operationsOf(call) {
  if (call.name === "Bash")
    return [...String(call.input.command).matchAll(/devcoach(?:-cli)? api (\w+)/g)].map(
      (match) => match[1],
    );
  const ours = call.name.startsWith("mcp__") && /devcoach/.test(call.name);
  return ours ? [call.name.replace(/^.*__/, "")] : [];
}

const newSession = (model) => ({
  model,
  commands: [],
  called: [],
  succeeded: [],
  texts: [],
  final: [],
  answersByTurn: [[]],
  cost: 0,
  pending: new Map(),
});

const ANSWERS = ["skip_lesson", "log_lesson"];

/** Adds one event of Claude Code's stream to the session. */
function follow(session, event) {
  const blocks = event.message?.content ?? [];
  if (event.type === "system" && event.subtype === "init") {
    session.model = event.model ?? session.model;
    const plugin = event.plugins?.find((one) => /^devcoach/.test(one.name));
    session.version = plugin?.path?.match(/\d+\.\d+\.\d+[^/\\]*/)?.[0];
  }
  if (event.type === "assistant")
    for (const block of blocks) {
      if (block.type === "text" && block.text.trim()) session.texts.push(block.text);
      if (block.type !== "tool_use") continue;
      if (block.name === "Bash") session.commands.push(String(block.input.command));
      const operations = operationsOf(block);
      session.called.push(...operations);
      session.pending.set(block.id, operations);
    }
  if (event.type === "user")
    for (const block of blocks) {
      if (block?.type !== "tool_result" || block.is_error) continue;
      const operations = session.pending.get(block.tool_use_id) ?? [];
      session.succeeded.push(...operations);
      session.answersByTurn.at(-1).push(...operations.filter((one) => ANSWERS.includes(one)));
    }
  if (event.type === "result") {
    session.cost = event.total_cost_usd ?? session.cost;
    session.final.push(String(event.result ?? ""));
  }
}

const parsed = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

/** Says the turns one at a time, each after the answer to the one before. */
async function converse(claude, turns, session) {
  const say = (text) => {
    const message = { role: "user", content: [{ type: "text", text }] };
    claude.stdin.write(`${JSON.stringify({ type: "user", message })}\n`);
  };
  const lines = [];
  say(turns[0]);
  for await (const line of createInterface({ input: claude.stdout })) {
    if (!isWorthKeeping(line)) continue;
    lines.push(line);
    const event = parsed(line);
    if (!event) continue;
    follow(session, event);
    if (event.type !== "result") continue;
    if (session.final.length < turns.length) {
      session.answersByTurn.push([]);
      say(turns[session.final.length]);
    } else claude.stdin.end();
  }
  return lines;
}

// ── The place a session runs in ───────────────────────────────────────────────
const statusOf = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).status;
  } catch {
    return null;
  }
};
const dashboardIsUp = async () => (await statusOf(`http://127.0.0.1:${PORT}/ping`)) === 200;

/** An `open` that writes down the address instead of opening it. */
function fakeBrowser(dir) {
  const bin = join(dir, "bin");
  const log = join(dir, "open.log");
  mkdirSync(bin, { recursive: true });
  for (const name of ["open", "xdg-open"]) {
    writeFileSync(join(bin, name), `#!/bin/sh\necho "$@" >> "${log}"\n`);
    chmodSync(join(bin, name), 0o755);
  }
  const visited = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  return { bin, visited };
}

const INHERITED = [
  "FORCE_COLOR",
  "CLAUDE_CONFIG_DIR",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "DEVCOACH_TRANSPORT",
  "DEVCOACH_COMMAND",
];

function makePlace(id, scenario) {
  const dir = workdir(`session-${id.replace("/", "-")}`);
  const data = join(dir, "devcoach");
  const cwd = scenario.real ? join(LAB, "playground") : join(dir, "cwd");
  mkdirSync(cwd, { recursive: true });
  const browser = fakeBrowser(dir);
  const env = {
    ...process.env,
    PATH: `${browser.bin}${delimiter}${process.env.PATH}`,
    DEVCOACH_DIR: data,
    DEVCOACH_CLAUDE_DIR: join(dir, "claude"),
    DEVCOACH_HOOK_DEBUG: "1",
    NO_COLOR: "1",
    ENABLE_CLAUDEAI_MCP_SERVERS: "false",
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  };
  for (const name of INHERITED) delete env[name];
  const devcoach = (...args) =>
    execFileSync(process.execPath, [BIN, ...args], {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  const rows = (query) => {
    const file = join(data, "coaching.db");
    if (!existsSync(file)) return [];
    const database = new DatabaseSync(file, { readOnly: true });
    try {
      return database.prepare(query).all();
    } finally {
      database.close();
    }
  };
  return { dir, data, cwd, env, browser, devcoach, rows };
}

const USUAL_MAP = { javascript: 5, postgresql: 4, security: 4, typescript: 4 };
const USUAL_SETTINGS = { nudge_every: "1", max_per_day: "20", min_gap_minutes: "1" };

/** A lesson given two days ago: its topic is taught, and the gap since it is long over. */
function taughtBefore(place, lesson) {
  place.devcoach("api", "log_lesson", JSON.stringify(lesson));
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");
  const database = new DatabaseSync(join(place.data, "coaching.db"));
  try {
    database.prepare("UPDATE lessons SET timestamp = ? WHERE id = ?").run(twoDaysAgo, lesson.id);
  } finally {
    database.close();
  }
}

function fillData(place, scenario) {
  if (scenario.real) cpSync(REAL_DATA, place.data, { recursive: true });
  else mkdirSync(place.data, { recursive: true });
  if (scenario.empty) return;
  if (!scenario.real) {
    for (const [topic, confidence] of Object.entries(scenario.map ?? USUAL_MAP))
      place.devcoach("knowledge-add", topic, "--confidence", String(confidence));
    writeFileSync(
      join(place.data, "learning-state.md"),
      "# devcoach — Coaching Notebook\n\n## Observations\nSeeded.\n",
    );
  }
  for (const [key, value] of Object.entries({ ...USUAL_SETTINGS, ...scenario.set }))
    place.devcoach("set", key, value);
}

// ── The claude command ────────────────────────────────────────────────────────
/** What cost.mjs counts: a hook's answer says what it added, a call's last event its real output. */
const FOR_THE_COST = ["--include-hook-events", "--include-partial-messages"];
/** Of the events that stream a message piece by piece, only the one that closes it says something new. */
const isWorthKeeping = (line) =>
  !line.startsWith('{"type":"stream_event"') || line.includes('"type":"message_delta"');

const TOOLS = [
  "create_app",
  "get_onboarding",
  "get_briefing",
  "get_profile",
  "log_lesson",
  "skip_lesson",
  "get_lessons",
  "complete_onboarding",
  "get_diagnostics",
  "preview_deep_scan",
  "create_course",
  "add_course_step",
  "get_courses",
  "open_ui",
  "stop_ui",
  "update_course_progress",
  "submit_feedback",
  "get_skill",
  "get_settings",
  "share_lesson",
].flatMap((tool) => [`mcp__plugin_devcoach_devcoach__${tool}`, `mcp__devcoach__${tool}`]);

/** A copy of the plugin whose prompt hook is gone: no prime ever comes, so the stop hook asks. */
function withoutPrime(place, plugin) {
  const copy = join(place.dir, "no-prime", plugin);
  cpSync(join(PLUGINS, plugin), copy, { recursive: true });
  const file = join(copy, "hooks", "hooks.json");
  const wiring = JSON.parse(readFileSync(file, "utf8"));
  delete wiring.hooks.UserPromptSubmit;
  writeFileSync(file, JSON.stringify(wiring, null, 2));
  return copy;
}

/** None of the settings of this computer: only the plugins, or the server, of the scenario. */
function isolation(place, scenario) {
  const settings = join(place.dir, "settings.json");
  const allowed = scenario.variant === "cli" && !scenario.noRule;
  writeFileSync(
    settings,
    JSON.stringify(allowed ? { permissions: { allow: ["Bash(devcoach-cli api *)"] } } : {}),
  );
  const args = ["--setting-sources", "", "--settings", settings];
  for (const plugin of scenario.plugins)
    args.push(
      "--plugin-dir",
      scenario.noPrime ? withoutPrime(place, plugin) : join(PLUGINS, plugin),
    );
  if (scenario.serverOnly) {
    const servers = join(place.dir, "mcp.json");
    const env = { DEVCOACH_DIR: place.data };
    const devcoach = { command: process.execPath, args: [BIN, "mcp"], env };
    writeFileSync(servers, JSON.stringify({ mcpServers: { devcoach } }));
    args.push("--mcp-config", servers, "--strict-mcp-config");
  }
  return args;
}

function claudeArguments(place, scenario, model) {
  const folders = [place.data];
  if (scenario.group === "app" && scenario.plugins[0])
    folders.push(join(PLUGINS, scenario.plugins[0]));
  return [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    ...FOR_THE_COST,
    "--no-session-persistence",
    "--model",
    model,
    "--max-budget-usd",
    "1.00",
    "--add-dir",
    ...folders,
    "--allowedTools",
    ["Skill", "Read", "Glob", ...(scenario.tools ?? []), ...TOOLS].join(","),
    ...(scenario.real ? [] : isolation(place, scenario)),
  ];
}

// ── One session ───────────────────────────────────────────────────────────────
const LESSONS = "SELECT id, topic_id, level, title, body, feedback FROM lessons";
const STEPS = "SELECT anchor FROM course_steps";

/** How many lines of devcoach's page the session changed; null when it wrote no page. */
function changedAppLines(page) {
  if (!existsSync(page)) return null;
  const original = readFileSync(APP_PAGE, "utf8").split("\n");
  const written = readFileSync(page, "utf8").split("\n");
  if (original.length !== written.length) return Number.POSITIVE_INFINITY;
  return original.filter((line, i) => line !== written[i]).length;
}

async function stopDashboard(place) {
  if (!(await dashboardIsUp())) return;
  try {
    place.devcoach("ui", "--stop");
  } catch {
    // It may have stopped by itself: what counts is that the port is free, checked below.
  }
  for (let i = 0; i < 30 && (await dashboardIsUp()); i++)
    await new Promise((done) => setTimeout(done, 300));
}

function keepConversation(id, lines) {
  const folder = process.env.SESSIONS_DIR;
  if (!folder) return;
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${id.replace("/", "-")}-${Date.now()}.jsonl`), lines.join("\n"));
}

async function runSession(id, scenario, model) {
  const place = makePlace(id, scenario);
  fillData(place, scenario);
  scenario.prepare?.(place);
  const lessonsBefore = new Set(place.rows(LESSONS).map((lesson) => lesson.id));
  const stepsBefore = place.rows(STEPS).length;

  const start = Date.now();
  const claude = spawn("claude", claudeArguments(place, scenario, model), {
    env: place.env,
    cwd: place.cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });
  claude.stderr.resume();
  const limit = setTimeout(() => claude.kill("SIGTERM"), SESSION_LIMIT_MS);
  const session = newSession(model);
  const lines = await converse(claude, scenario.turns, session);
  clearTimeout(limit);
  session.seconds = Math.round((Date.now() - start) / 1000);

  session.browser = place.browser.visited();
  const [address] = session.browser;
  session.page = address && (await dashboardIsUp()) ? await statusOf(address) : null;
  await stopDashboard(place);

  session.text = session.texts.join("\n");
  session.flat = flatten(session.text);
  session.cards = (session.text.match(/🎓 devcoach/g) ?? []).length;
  session.lessons = place.rows(LESSONS).filter((lesson) => !lessonsBefore.has(lesson.id));
  session.declines = session.succeeded.filter((one) => one === "skip_lesson");
  session.topics = place.rows("SELECT topic FROM knowledge").length;
  session.steps = place.rows(STEPS).length - stepsBefore;
  const notebook = join(place.data, "learning-state.md");
  session.notebook = existsSync(notebook) ? readFileSync(notebook, "utf8").length : 0;
  session.appLines =
    scenario.group === "app" ? changedAppLines(join(place.cwd, "index.html")) : null;
  const conversation = readConversation(lines.join("\n"));
  session.episodes = episodesOf(conversation);
  session.skillLoads = conversation.loads.length;
  keepConversation(id, lines);
  return session;
}

// ── The round ─────────────────────────────────────────────────────────────────
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const i = args.indexOf(name);
  return i < 0 ? fallback : args.splice(i, 2)[1];
};
const stop = (...lines) => {
  for (const line of lines) console.log(line);
  process.exit(2);
};

const expectedOf = (scenario) =>
  [...scenario.expected, answeredOnce].filter(
    (entry) => CAN_FAKE_BROWSER || !browserChecks.has(entry),
  );
const titles = (session) =>
  session.lessons.map((one) => `${one.topic_id}/${one.level} "${one.title}"`).join(", ");

function showRun(id, session, count) {
  const parts = [`${session.seconds}s, $${session.cost.toFixed(3)}`];
  if (session.lessons.length) parts.push(titles(session));
  if (session.missing.length) parts.push(`NOT: ${session.missing.join("; ")}`);
  console.log(`${session.missing.length ? "✗" : "✓"} ${id}${count} — ${parts.join(" · ")}`);
  if (session.missing.length)
    for (const [i, text] of session.final.entries())
      console.log(`    end of turn ${i + 1}: ${text.replace(/\s+/g, " ").slice(-320)}`);
  for (const episode of session.episodes) console.log(`    cost of the ${briefly(episode)}`);
  if (isShownNotSaved(session))
    console.log("    SHOWN, NOT SAVED: a lesson card with no lesson behind it");
  const difference = firstDifference(session);
  if (difference) console.log(`    reworded, read it: ${difference}`);
  const unnamed = unnamedFences(session);
  if (unnamed.length) console.log(`    a fence with no language, read it: ${unnamed.join(" · ")}`);
}

const installName = ({ real, serverOnly, variant }) => {
  if (real) return "as configured on this computer";
  return serverOnly ? "server only" : `plugin ${variant}`;
};

/** A repeated scenario is one check: it passes only when every run does, with the count beside. */
async function runScenario(id, { model, repeat }) {
  const scenario = SCENARIOS[id];
  const runs = [];
  for (let run = 1; run <= repeat; run++) {
    const session = await runSession(id, scenario, model);
    session.missing = expectedOf(scenario)
      .filter(([, holds]) => !holds(session))
      .map(([what]) => what);
    runs.push(session);
    showRun(id, session, repeat > 1 ? ` (${run}/${repeat})` : "");
  }
  const passed = runs.filter((session) => !session.missing.length).length;
  const ok = passed === repeat;
  const reasons = [...new Set(runs.flatMap((session) => session.missing))].join("; ");
  const count = repeat > 1 ? `${passed} of ${repeat}. ` : "";
  const last = runs.at(-1);
  const sum = (field) => runs.reduce((total, session) => total + session[field], 0);
  const entry = {
    id: `sessions/${id}`,
    outcome: ok ? "ok" : "failed",
    level: "real",
    area: scenario.area,
    agent: "claude-code",
    install: installName(scenario),
    model: last.model,
    runs: repeat,
    passed,
    seconds: sum("seconds"),
    cost: Number(sum("cost").toFixed(4)),
    detail: `${count}${reasons || titles(last)}`,
    ...(scenario.real ? { build: last.version ?? "?", commit: null } : {}),
  };
  console.log(`@check ${JSON.stringify(entry)}`);
  return { ok, failure: `${id}: ${count}${reasons}` };
}

const model = option("--model", "haiku");
const repeat = Number(option("--repeat", "1"));
if (args.includes("--list")) {
  for (const id of Object.keys(SCENARIOS)) console.log(id);
  process.exit(0);
}
const chosen = Object.keys(SCENARIOS).filter((id) =>
  args.some((arg) => arg === id || arg === SCENARIOS[id].group || arg === "all"),
);
if (!chosen.length) {
  const groups = new Set(Object.values(SCENARIOS).map((scenario) => scenario.group));
  stop(
    "usage: npm run battery -- sessions [--model haiku] [--repeat 1] <group or scenario>…",
    `Groups: ${[...groups].join(", ")}, all. The scenarios: npm run battery -- list`,
  );
}
if (!existsSync(BIN)) stop(`No build in ${PLUGINS}: npm run battery -- build, then try again.`);
if (chosen.some((id) => SCENARIOS[id].real) && !existsSync(REAL_DATA))
  stop(`The installed group needs a devcoach in use here: there is no ${REAL_DATA}.`);
if (await dashboardIsUp())
  stop(`A dashboard is already on port ${PORT}: close it (devcoach ui --stop) and try again.`);
if (!CAN_FAKE_BROWSER)
  console.log("On Windows the real browser opens: the checks on what it opens are skipped.");

let passed = 0;
const failed = [];
for (const id of chosen) {
  const { ok, failure } = await runScenario(id, { model, repeat });
  if (ok) passed += 1;
  else failed.push(failure);
}
console.log(`\n${passed} passed, ${failed.length} failed`);
for (const one of failed) console.log(`  ✗ ${one}`);
console.log(`@result ${JSON.stringify({ name: "real sessions", passed, failed })}`);
process.exit(failed.length ? 1 : 0);
