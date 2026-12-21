// What a person can set, and what the hooks and the lesson card make of it.
import { MCP_APPS, refused } from "../sandbox.mjs";
import { lesson, withProfile } from "./samples.mjs";

const GOOD_SETTINGS = [
  ["max_per_day", "1"],
  ["max_per_day", "20"],
  ["min_gap_minutes", "0"],
  ["min_gap_minutes", "1440"],
  ["nudge_every", "0"],
  ["nudge_every", "1000"],
  ["nudge_scope", "global"],
  ["nudge_in_course", "pause"],
  ["lesson_format", "boxed"],
  ["lesson_format", "bands"],
  ["language", "it"],
  ["language", "pt-br"],
  ["language", "auto"],
  ["share_name", "Ada O'Neil"],
];
const WRONG_SETTINGS = [
  ["max_per_day", "0"],
  ["max_per_day", "21"],
  ["max_per_day", "abc"],
  ["min_gap_minutes", "-1"],
  ["min_gap_minutes", "1441"],
  ["nudge_every", "1001"],
  ["nudge_every", "2.5"],
  ["nudge_scope", "whatever"],
  ["lesson_format", "frame"],
  ["language", "klingonese-xx-!!"],
  ["made_up_key", "1"],
];
const STACK_TRACE = /at .*\(.*:\d+:\d+\)/;

function settings({ section, check, fresh }) {
  section("settings: good values, the limits, wrong values");
  const devcoach = withProfile(fresh("settings"));
  for (const [key, value] of GOOD_SETTINGS) {
    const { code, out } = devcoach.cli(["set", key, value]);
    check(`set ${key} ${value}`, code === 0, code === 0 ? "" : out.trim());
  }
  for (const [key, value] of WRONG_SETTINGS) {
    const { code, out } = devcoach.cli(["set", "--", key, value]);
    check(
      `set ${key} ${value}: refused, with no stack trace`,
      code !== 0 && !STACK_TRACE.test(out),
      `exit ${code}${code === 0 ? `: ${out.trim().slice(0, 100)}` : ""}`,
    );
  }
  const stored = devcoach.api("get_settings").result;
  check(
    "the refused values changed nothing",
    stored.max_per_day === 20 &&
      stored.min_gap_minutes === 1440 &&
      stored.nudge_every === 1000 &&
      stored.lesson_format === "bands",
    JSON.stringify(stored),
  );
  const viaApi = devcoach.api("update_settings", { key: "max_per_day", value: "99" });
  check("the same limit through devcoach api", refused(viaApi), viaApi.error);
}

function cues({ section, check, fresh }) {
  section(
    "cues: off, every N turns, plan mode, paused by a course, changed while a session is open",
  );
  const devcoach = withProfile(fresh("cues"));
  const set = (key, value) => devcoach.cli(["set", key, value]);
  const stop = (session, payload) => devcoach.hook("stop-hook", session, payload);

  set("min_gap_minutes", "0");
  set("nudge", "off");
  check("off: no cue", [1, 2, 3].every(() => stop() === "") && devcoach.hook("prompt-hook") === "");
  check("off: the briefing says so", devcoach.api("get_briefing").result.nudge === "off");

  set("nudge_every", "2");
  const [first, second] = [stop(), stop()];
  check("every 2: the cue comes at the second stop", first === "" && second.includes("devcoach"));
  // Two stops each: were they counted, the second one would bring the cue.
  const silentTwice = (session, payload) => [1, 2].every(() => stop(session, payload) === "");
  check("plan mode: silence", silentTwice("plan", { permission_mode: "plan" }));
  check("a forced continuation: silence", silentTwice("forced", { stop_hook_active: true }));

  set("nudge_every", "1");
  set("nudge_in_course", "pause");
  const course = devcoach.api("create_course", {
    title: "Course",
    topic_id: "sql",
    goal: "Read a query plan",
  });
  check("paused during a course", course.ok && stop("in-course") === "");
  set("nudge_in_course", "continue");
  check("back on without restarting anything", stop("in-course").includes("devcoach"));

  const damaged = devcoach.cli(["stop-hook"], { input: "{not json" });
  check("damaged hook input: no error, exit 0", damaged.code === 0 && !/Error/.test(damaged.out));

  set("max_per_day", "1");
  devcoach.api("log_lesson", lesson("only-one"));
  check("the day's limit is reached: silence", stop("after-the-limit") === "");
}

function declining({ section, check, fresh }) {
  section("declining: it holds for the whole turn, at any pace");
  const devcoach = withProfile(fresh("declining"));
  devcoach.cli(["set", "min_gap_minutes", "0"]);
  for (const every of [1, 2, 5]) {
    devcoach.cli(["set", "nudge_every", String(every)]);
    const session = `every-${every}`;
    for (let turn = 1; turn < every; turn++) devcoach.hook("stop-hook", session);
    const asked = devcoach.hook("prompt-hook", session) !== "";
    devcoach.api("skip_lesson", { reason: "no" });
    check(
      `nudge_every=${every}: once declined it is not asked again`,
      asked && devcoach.hook("stop-hook", session) === "",
    );
  }
}

async function cardFormats({ section, check, fresh }) {
  section("the card: drawn by the client, and a format changed while the server runs");
  const devcoach = withProfile(fresh("card"));
  devcoach.cli(["set", "min_gap_minutes", "0"]);
  await devcoach.withServer(MCP_APPS, async ({ call }) => {
    for (const format of ["quote-color", "boxed", "quote", "bands"]) {
      await call("update_settings", { key: "lesson_format", value: format });
      const briefing = (await call("get_briefing")).structuredContent;
      const saved = (await call("log_lesson", lesson(`app-${format}`))).structuredContent;
      check(
        `${format}: the client draws it`,
        briefing.lesson_format.name === format &&
          briefing.lesson_format.shown_by === "devcoach" &&
          saved.card_shown === true &&
          saved.lesson_format === format,
      );
    }
  });
  await devcoach.withServer({}, async ({ call }) => {
    const before = (await call("get_briefing")).structuredContent;
    devcoach.cli(["set", "lesson_format", "boxed"]);
    devcoach.cli(["set", "language", "it"]);
    const after = (await call("get_briefing")).structuredContent;
    check(
      "format and language set in a terminal: the running server sees them",
      before.lesson_format.name === "bands" &&
        after.lesson_format.name === "boxed" &&
        after.language?.tag === "it",
    );
    check("a client without MCP Apps: the model writes the card", !after.lesson_format.shown_by);
  });
}

export async function coaching(context) {
  settings(context);
  cues(context);
  declining(context);
  await cardFormats(context);
}
