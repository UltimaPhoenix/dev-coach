// What devcoach is given to store, and the state its data can be found in.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { accepted, OPERATIONS, refused } from "../sandbox.mjs";
import { lesson, withProfile } from "./samples.mjs";

const ONE_SECTION = '<!doctype html><section id="step-1">One</section>';
const NOT_A_DATABASE = "this is not a database";
const isWindows = process.platform === "win32";
const databaseOf = (devcoach) => join(devcoach.data, "coaching.db");

/** Opens a database file, hands it to `use`, and closes it: Windows cannot delete an open one. */
function withDatabase(file, options, use) {
  const database = new DatabaseSync(file, options);
  try {
    return use(database);
  } finally {
    database.close();
  }
}

function shellArguments({ section, check, fresh }) {
  section("devcoach api: arguments that are hard for a shell, and wrong ones");
  const devcoach = withProfile(fresh("shell"));
  const body =
    "It's \"quoted\", $HOME `id` \\n \\ %s {a:'b'} 🎓 ünï\n\n```js\nconst q = \"SELECT '\" + x;\n```";
  const saved = devcoach.api("log_lesson", lesson("hard", { title: "It's a 'títle' $ODD", body }));
  const found = devcoach.api("get_lessons", { search: "ODD" }).result;
  const [back] = Array.isArray(found) ? found : (found?.lessons ?? []);
  check(
    "the text comes back identical",
    saved.ok && back?.body === body,
    back?.body === body ? "" : JSON.stringify(back?.body ?? saved.error),
  );
  for (const [what, operation, argument] of [
    ["broken JSON", "log_lesson", "{a:1"],
    ["a list", "log_lesson", "[1]"],
    ["nothing", "log_lesson", ""],
    ["an unknown operation", "no_such_operation", {}],
  ]) {
    const answer = devcoach.api(operation, argument);
    check(
      `${what}: the error is JSON too`,
      refused(answer) && answer.code !== 0,
      String(answer.error).slice(0, 90),
    );
  }
  const viaStdin = devcoach.cli(["api", "get_profile", "-"], { input: "{}" });
  check("the arguments from stdin", JSON.parse(viaStdin.stdout).ok === true);
}

async function courseDocument({ section, check, note, fresh }) {
  section("the document of a course, and the files of the skill");
  const devcoach = withProfile(fresh("document"));
  const course = devcoach.api("create_course", {
    title: "Course",
    topic_id: "sql",
    goal: "Read a query plan",
  }).result;
  const save = (course_id, html) => devcoach.api("save_course_document", { course_id, html });
  for (const [what, id, html] of [
    ["an id with ../", "../../outside", ONE_SECTION],
    ["an unknown course", "unknown", ONE_SECTION],
    ["no sections", course.id, "<p>x</p>"],
  ]) {
    const answer = save(id, html);
    check(`${what}: refused`, refused(answer), String(answer.error).slice(0, 80));
  }
  // Through the server: no shell takes an argument this long.
  await devcoach.withServer({}, async ({ call }) => {
    const html = ONE_SECTION + "x".repeat(2 * 1024 * 1024);
    const answer = await call("save_course_document", { course_id: course.id, html });
    check("over 2 MB: refused", refused(answer));
  });

  if (isWindows) note("skipped on Windows, where a link needs a privilege: a link as the document");
  else {
    const target = join(devcoach.home, "target.txt");
    writeFileSync(target, "untouched");
    mkdirSync(course.course_dir, { recursive: true });
    rmSync(course.document_path, { force: true });
    symlinkSync(target, course.document_path);
    const answer = save(course.id, ONE_SECTION);
    check(
      "a symbolic link in place of the file: refused, and its target is untouched",
      refused(answer) && readFileSync(target, "utf8") === "untouched",
    );
    rmSync(course.document_path);
  }
  check("then it can be saved", save(course.id, ONE_SECTION).ok);
  const step = { course_id: course.id, title: "Nine", kind: "concept", anchor: "step-9" };
  check(
    "an anchor that is not there: the step is refused",
    refused(devcoach.api("add_course_step", step)),
  );
  for (const file of [
    "../SKILL.md",
    "app/../SKILL.md",
    "references/../../package.json",
    "/etc/passwd",
    "app/index.js",
  ])
    check(`get_skill ${file}: refused`, refused(devcoach.api("get_skill", { file })));
}

function oddFolderName({ section, check, fresh }) {
  section("a data folder with spaces, # and accents in its path");
  const devcoach = withProfile(fresh("C# test ü %20"));
  const course = devcoach.api("create_course", {
    title: "Course",
    topic_id: "sql",
    goal: "Read a query plan",
  }).result;
  devcoach.api("save_course_document", { course_id: course.id, html: ONE_SECTION });
  const link = course.how_to_open.file;
  check(
    "the link to the file is valid and opens that file",
    link === pathToFileURL(course.document_path).href && existsSync(new URL(link)),
  );
  check("doctor copes with it", devcoach.cli(["doctor"]).out.includes("database opens"));
}

function newerDatabase({ section, check, fresh }) {
  section("a database written by a newer devcoach");
  const devcoach = withProfile(fresh("newer"));
  // Every stop would cue: only the guard on the version can keep the hooks silent.
  devcoach.cli(["set", "min_gap_minutes", "0"]);
  devcoach.cli(["set", "nudge_every", "1"]);
  const file = databaseOf(devcoach);
  withDatabase(file, {}, (database) => database.exec("PRAGMA user_version = 99"));
  check(
    "reading works, writing does not",
    devcoach.api("get_profile").ok === true &&
      refused(devcoach.api("log_lesson", lesson("refused"))),
  );
  check(
    "the hooks are silent",
    devcoach.hook("stop-hook") === "" && devcoach.hook("prompt-hook") === "",
  );
  const version = withDatabase(file, { readOnly: true }, (database) =>
    database.prepare("PRAGMA user_version").get(),
  );
  check("its version is not lowered", version.user_version === 99);
  check("set: exit 3", devcoach.cli(["set", "nudge_every", "5"]).code === 3);
}

async function damagedDatabase({ section, check, fresh }) {
  section("a database file that is not a database");
  const devcoach = fresh("damaged");
  writeFileSync(databaseOf(devcoach), NOT_A_DATABASE);
  const hook = devcoach.cli(["stop-hook"], { input: '{"session_id":"s1"}' });
  check("the hook does not disturb", hook.code === 0 && hook.stdout.trim() === "");
  const complaint = devcoach
    .cli(["doctor"])
    .out.split("\n")
    .find((line) => /✗.*database/i.test(line));
  check("doctor says so", complaint, complaint?.trim());
  check("it is not overwritten", readFileSync(databaseOf(devcoach), "utf8") === NOT_A_DATABASE);
  await devcoach.withServer({}, async ({ rpc, call }) => {
    const listed = await rpc("tools/list", {});
    check("the server starts all the same", listed?.tools?.length === OPERATIONS);
    const answer = await call("log_lesson", lesson("refused"));
    check(
      "log_lesson answers with an error and does not crash",
      refused(answer),
      answer?.content?.[0]?.text?.slice(0, 90),
    );
  });
}

function readOnlyFolder({ section, check, note, fresh }) {
  section("a data folder that cannot be written");
  if (isWindows || process.getuid() === 0)
    return note("skipped: Windows and root ignore the permission bits these checks rely on");
  const devcoach = withProfile(fresh("read-only"));
  chmodSync(databaseOf(devcoach), 0o444);
  chmodSync(devcoach.data, 0o555);
  try {
    const answer = devcoach.api("log_lesson", lesson("refused"));
    check("the error can be read", refused(answer), answer.error);
    const hook = devcoach.cli(["stop-hook"], { input: '{"session_id":"s1"}' });
    check("the hooks do not disturb", hook.code === 0);
  } finally {
    chmodSync(devcoach.data, 0o755); // or the work folder could not be deleted
  }
}

function noDatabase({ section, check, fresh }) {
  section("no database yet");
  const onboarding = fresh("first-start").api("get_onboarding");
  check(
    "the first start asks for the onboarding",
    onboarding.ok && onboarding.result.knowledge_ready === false,
  );
}

async function parallelWrites({ section, check, fresh }) {
  section("many writers at once");
  const devcoach = withProfile(fresh("parallel"));
  devcoach.cli(["set", "min_gap_minutes", "0"]);
  const eight = (start) => Array.from({ length: 8 }, (_, i) => start(i));
  await devcoach.withServer({}, async ({ call }) => {
    const commands = [
      ...eight((i) =>
        devcoach.start(["api", "log_lesson", JSON.stringify(lesson(`from-shell-${i}`))]),
      ),
      ...eight((i) => devcoach.start(["stop-hook"], JSON.stringify({ session_id: `s${i}` }))),
    ];
    const calls = eight((i) => call("log_lesson", lesson(`from-server-${i}`)));
    const exits = await Promise.all(commands);
    const answers = await Promise.all(calls);
    const { saved } = withDatabase(databaseOf(devcoach), { readOnly: true }, (database) =>
      database.prepare("SELECT COUNT(*) AS saved FROM lessons").get(),
    );
    check(
      "8 from the shell, 8 from the server and 8 hooks together: 16 lessons saved",
      saved === 16 && exits.every((code) => code === 0) && answers.every(accepted),
      `${saved} lessons`,
    );
  });
}

export async function data(context) {
  shellArguments(context);
  await courseDocument(context);
  oddFolderName(context);
  newerDatabase(context);
  await damagedDatabase(context);
  readOnlyFolder(context);
  noDatabase(context);
  await parallelWrites(context);
}
