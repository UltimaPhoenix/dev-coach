// How the hooks behave under every way of installing devcoach (hooks/installs.mjs): when they ask
// for the setup or a lesson, and when they stay silent. One result for each install.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { assertBuilt, BROKEN, INSTALLS, newComputer, run } from "./hooks/installs.mjs";
import { checks, workdir } from "./shared.mjs";

const { check, note, finish } = checks("hooks by install");
if (process.platform === "win32") {
  note("Skipped: the installs and their hook commands run through /bin/sh here, not on Windows");
  finish();
}
assertBuilt();
const computers = workdir("hooks");

const CASES = {
  wired: "wired, once for each event",
  setup: "no profile: asks for the setup",
  belowThreshold: "below the threshold: silent",
  threshold: "at the threshold: asks for the lesson",
  wording: "the cue names devcoach as this install has it",
  primed: "the prompt before the threshold: says it ahead",
  planMode: "plan mode: silent",
  continuation: "a continued stop: silent",
  restart: "after a lesson: counts from zero",
  dailyLimit: "daily limit reached: silent",
  off: "cues off: silent",
  brokenPayload: "a broken payload: no error, exit 0",
  newerDatabase: "a newer database: silent",
  declined: "declined: not asked again in the same turn",
};
const LESSON = {
  id: "x1",
  topic_id: "sql",
  categories: ["sql"],
  title: "T",
  level: "mid",
  summary: "s",
  body: "b",
};

function isJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}
const isSilent = ({ text, code }) => code === 0 && text === "";
const isCue = ({ text, code }) =>
  code === 0 && text.startsWith("{") && isJson(text) && text.includes("devcoach");

/** devcoach's own command line on the data of one install: what leads from a case to the next. */
const commandLineOf =
  (env, program) =>
  (...args) => {
    const done = run(env, process.execPath, [program, ...args]);
    if (done.status !== 0) throw new Error(`devcoach ${args.join(" ")}: ${done.stderr}`);
  };

/** Tries the cases in an order that matters: each starts from what the one before leaves. */
async function tryCases({ fire, devcoach, dataDir, cueSays, cueNeverSays }, passed) {
  const set = (key, value) => devcoach("set", key, value);
  const stop = (session, more = {}) =>
    fire("stop", { session_id: session, hook_event_name: "Stop", ...more });
  const prompt = (session) =>
    fire("prompt", { session_id: session, hook_event_name: "UserPromptSubmit", prompt: "x" });

  passed.setup = isCue(await stop("new"));

  devcoach("knowledge-add", "sql", "--confidence", "4");
  devcoach("knowledge-add", "javascript", "--confidence", "5");
  writeFileSync(join(dataDir, "learning-state.md"), "# n\n");
  set("nudge_every", "2");
  set("min_gap_minutes", "0");
  passed.belowThreshold = isSilent(await stop("a"));
  passed.primed = isCue(await prompt("a"));
  const cue = await stop("a");
  passed.threshold = isCue(cue);
  passed.wording = cue.text.includes(cueSays) && !cueNeverSays?.test(cue.text);

  await stop("plan", { permission_mode: "plan" });
  passed.planMode = isSilent(await stop("plan", { permission_mode: "plan" }));
  passed.continuation = isSilent(await stop("a", { stop_hook_active: true }));

  devcoach("api", "log_lesson", JSON.stringify(LESSON));
  await stop("a", { stop_hook_active: true });
  passed.restart = isSilent(await stop("a")) && isCue(await stop("a"));

  set("nudge_every", "1"); // from here any stop that counts would ask
  passed.continuation &&= isSilent(await stop("continued", { stop_hook_active: true }));

  passed.declined = true;
  for (let turn = 1; turn <= 3 && passed.declined; turn += 1) {
    const primed = isCue(await prompt("declined"));
    devcoach("api", "skip_lesson", JSON.stringify({ reason: "no" }));
    passed.declined = primed && isSilent(await stop("declined"));
  }

  set("max_per_day", "1");
  passed.dailyLimit = isSilent(await stop("limit"));

  set("max_per_day", "20");
  set("nudge", "off");
  passed.off = isSilent(await stop("off")) && isSilent(await prompt("off"));

  set("nudge_every", "1");
  const toBroken = await fire("stop", BROKEN);
  passed.brokenPayload = toBroken.code === 0 && (toBroken.text === "" || isJson(toBroken.text));

  const database = new DatabaseSync(join(dataDir, "coaching.db"));
  database.exec("PRAGMA user_version = 99");
  database.close();
  passed.newerDatabase = isSilent(await stop("newer"));
}

const median = (times) => times.sort((a, b) => a - b)[Math.floor(times.length / 2)];

/** Installs devcoach on a new computer and tries every case there. */
async function tryInstall(folder, { install, cueSays, cueNeverSays }) {
  const computer = newComputer(join(computers, folder));
  const hooks = await install(computer);
  const { stop, prompt } = hooks.entries;
  const passed = { wired: stop.length === 1 && prompt.length === 1 };
  const times = [];
  const fire = async (hook, payload) => {
    const start = Date.now();
    const answer = await hooks.fire(hook, payload);
    times.push(Date.now() - start);
    return answer;
  };
  const devcoach = commandLineOf(computer.env, hooks.program);
  const dataDir = computer.env.DEVCOACH_DIR;
  try {
    if (passed.wired) await tryCases({ fire, devcoach, dataDir, cueSays, cueNeverSays }, passed);
    else note(`hooks found: ${stop.length} at the stop, ${prompt.length} at the prompt`);
  } catch (error) {
    note(`stopped halfway: ${error.message.slice(0, 200)}`);
  } finally {
    hooks.close?.();
  }
  return { passed, time: median(times) ?? "-" };
}

const total = Object.keys(CASES).length;
let number = 0;
for (const [name, { agent, ...how }] of Object.entries(INSTALLS)) {
  number += 1;
  const { passed, time } = await tryInstall(`install-${number}`, how);
  const missing = Object.keys(CASES).filter((one) => !passed[one]);
  const failures = missing.map((one) => CASES[one]).join("; ");
  const result = {
    id: "hooks",
    area: "hooks",
    agent,
    install: name,
    outcome: missing.length ? "failed" : "ok",
    level: "protocol",
    detail: failures || `${total} checks`,
  };
  console.log(`@check ${JSON.stringify(result)}`);
  const score = `${total - missing.length}/${total} · ${time} ms`;
  check(name, !missing.length, failures ? `${score} · NOT: ${failures}` : score);
}
finish();
