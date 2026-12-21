// The user's own devcoach app (assets/references/app.md): an artifact in their Claude account,
// made from the page devcoach ships. This operation puts a ready copy of it on disk, so that a
// model has nothing to write: it publishes a file. An operation of its own, and not only a chapter
// of the skill, because a chat that has the server alone has no skill to read: asked for "a
// devcoach app", it wrote one itself, with another design and tools no app may call.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import {
  appReadiness,
  connectStep,
  devcoachCommand,
  type OnThisMachine,
} from "../../core/app-needs";
import { devcoachDesktopEntry, devcoachInDesktop } from "../../core/claude-desktop";
import * as db from "../../core/db";
import { claudePluginOf } from "../../core/plugin-server";
import { describeRuntime, hasCommand } from "../../core/runtime";
import { readSkillApp, readSkillReference } from "../../skill";
import { VERSION } from "../../version";
import { defineOperation, fail, ok } from "../operation";

const VIEWS = ["today", "lessons", "knowledge", "courses"] as const;
const TEMPLATE = "app/index.html";
const CONFIG = /(<script type="application\/json" id="devcoach-app-config">)[^<]*(<\/script>)/;
const MANIFEST =
  /(<script type="application\/json" id="claude-artifacts-manifest">)[^<]*(<\/script>)/;

/** What the page may use, as references/app.md declares it: that block is the only copy. */
function declaration(server: string, asksClaude: boolean): Record<string, unknown> | null {
  const block = /```json\r?\n([\s\S]*?)```/.exec(readSkillReference("app.md"))?.[1];
  if (!block) return null;
  const { sample, ...declared } = JSON.parse(block.replaceAll('"host:devcoach"', `"${server}"`));
  return asksClaude ? { ...declared, sample } : declared;
}

/** First in every answer: what the Claude desktop app has, before anything is published. */
const CHECK =
  "0) Read `desktop_app` first. If its `ready` is false, the app would open and not work: before " +
  "anything is published, tell the user what `tell_the_user` says, in their language, with its " +
  "commands and links as they are, and wait for their answer. On a yes to connecting, run " +
  "`connect` in your shell, exactly as it is (null, or no shell: the step is theirs), then have " +
  "them restart the Claude desktop app. Never offer another way to install devcoach. ";

const NEXT =
  `The page is ready: publish the FILE at \`path\`, whole and unchanged. ${CHECK}Do not write, ` +
  "retype, shorten or restyle the page: its design, its icons and its calls are devcoach's own, " +
  "tested together. " +
  "1) Not yet agreed? Say it in one message and wait for a yes: the page's code is uploaded to " +
  "their Claude account, private to them; their lessons are not, the app reads them from devcoach " +
  "on this machine; what they ask the coach inside the app goes to Claude on their account. " +
  "2) Publish it with the title `title`. With tools that take a file from disk, give them `path`. " +
  "In a chat that works in a sandbox, bring the file over first with the tool that copies files " +
  "from the user's device (such as device_stage_files), then publish that copy: it must have " +
  "`bytes` bytes and this `sha256`. If no tool can reach `path`, say so and stop: a page written " +
  "by hand is not this app. If they will publish it themselves, copy the file where they asked " +
  "(one copy command, nothing else in it) and give them `declaration`. " +
  "3) Declare exactly `declaration` as what the page may use, with no tool added. " +
  "4) Hand it over: the link; open it in the Claude desktop app and choose Install as app; it asks " +
  "for its permissions the first time each is used. A change the user asked for by name is made " +
  "after this, on the published page, keeping the rest as it is.";

/** With `custom`: the user asked for a page of their own design, and said so. */
const OWN =
  "For a user who chose 'from scratch'. Were they asked? If not, ask now, in one question, " +
  "whether to start from the ready app and change it (recommended) or to write a page of their " +
  `own from scratch, and build nothing until they answer. ${CHECK}` +
  "The file at `path` is devcoach's ready app: read it to see how a page reaches devcoach and " +
  "what it does with each answer and each refusal, and do not publish it. " +
  "1) Read `references/app.md` of the devcoach skill before you write (`get_skill` returns it): " +
  "its contract says which tools an app may call, what each read answers and the rules every app " +
  "keeps. 2) Say what is uploaded and wait for a yes, as for the ready app. 3) Write their page: " +
  "it reads devcoach through `host:` and the tools of `declaration`, asks for no `full-access`, " +
  "puts everything from devcoach or Claude in as text (lesson markdown through DOMPurify) and " +
  "opens a course in the dashboard with `open_ui`. 4) Declare `declaration`, or less: never a " +
  "tool that is not in it. 5) Hand it over as the ready app: the link, open it in the Claude " +
  "desktop app, Install as app.";

/** What this machine has for the app: the command a terminal runs, the plugin this is, the entry. */
function onThisMachine(): OnThisMachine {
  const { entry: folder, where } = describeRuntime();
  const plugin = claudePluginOf(folder); // dev-coach#268
  // This very copy may be the command's, on a PATH shorter than a terminal's.
  const own = hasCommand(where.channel)
    ? { path: "devcoach", version: VERSION, channel: where.channel }
    : null;
  return {
    command: devcoachCommand() ?? own,
    plugin: plugin && { ...plugin, folder },
    entry: devcoachDesktopEntry(),
    canary: /-next\./.test(VERSION),
  };
}

export const createApp = defineOperation({
  name: "create_app",
  title: "Create the devcoach App",
  description:
    "The user's own devcoach app: a desktop app (an artifact they install) with their lessons, " +
    "knowledge and courses. Call this FIRST whenever the user asks for a devcoach app, or for a " +
    "page, a dashboard or a widget of their own over their devcoach data ('make me a devcoach " +
    "app'). devcoach ships the page, designed and tested: this writes a ready copy on this machine " +
    "and returns its path, what to declare, the steps, and whether the Claude desktop app has " +
    "devcoach in it (`desktop_app`): the app works only with devcoach connected there, and " +
    "`connect` does it with the devcoach they already have, on their yes. Never write such a page " +
    "yourself. When the user asks for " +
    "something this app is not (their own layout, a widget), ask ONE question before any call: " +
    "start from this ready app and change it (recommended), or a page of their own from " +
    "scratch. Only the answer 'from scratch' is a reason for `custom: true`.",
  input: z.object({
    views: z
      .array(z.enum(VIEWS))
      .min(1)
      .nullish()
      .describe("The tabs, in order. Omit for all four: today, lessons, knowledge, courses"),
    ask: z
      .boolean()
      .nullish()
      .describe("The panel that asks Claude about the lessons (default on)"),
    courses: z.boolean().nullish().describe("The form that has a new course written (default on)"),
    menu_bar: z
      .boolean()
      .nullish()
      .describe("An item in the menu bar, or by the clock on Windows (default on)"),
    icon: z
      .enum(["auto", "black", "white"])
      .nullish()
      .describe("auto (default) follows the system's light or dark theme"),
    server: z
      .string()
      .regex(/^[A-Za-z0-9_-]+$/)
      .nullish()
      .describe("devcoach's name among the Claude desktop app's local servers (default devcoach)"),
    custom: z
      .boolean()
      .nullish()
      .describe(
        "true only when the user, asked whether to start from the ready app or from scratch, " +
          "chose from scratch: the file is then the reference to read, not the page to publish " +
          "(default false)",
      ),
  }),
  output: z.object({
    path: z.string(),
    title: z.string(),
    bytes: z.number(),
    sha256: z.string(),
    declaration: z.record(z.string(), z.unknown()),
    desktop_app: z.object({
      devcoach: z.enum(["extension", "entry", "both", "missing", "no_claude_desktop"]),
      version: z.string().nullable(),
      ready: z.boolean(),
      tell_the_user: z.array(z.string()),
      connect: z.string().nullable(),
    }),
    reply_check: z.string(),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    const template = readSkillApp().find((file) => file.path === TEMPLATE)?.content;
    const server = `host:${args.server ?? "devcoach"}`;
    const ask = args.ask ?? true;
    const courses = args.courses ?? true;
    const menuBar = args.menu_bar ?? true;
    const declared = declaration(server, ask || courses);
    if (!template || !declared || !CONFIG.test(template) || !MANIFEST.test(template)) {
      return fail("create_app: this devcoach was installed without its app page. Reinstall it.");
    }
    const found = devcoachInDesktop();
    const here = onThisMachine();
    const config = {
      server,
      views: [...new Set(args.views ?? VIEWS)],
      ask,
      courses,
      menuBar,
      icon: args.icon ?? "auto",
      connect: connectStep(found, here),
    };
    const page = template
      .replace(CONFIG, (_, open, close) => `${open}${JSON.stringify(config)}${close}`)
      .replace(MANIFEST, (_, open, close) => {
        return `${open}${JSON.stringify({ permissions: menuBar ? ["menu-bar"] : [] })}${close}`;
      });
    const folder = join(db.DEVCOACH_DIR, "app");
    const path = join(folder, "index.html");
    try {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path, page);
    } catch (err) {
      return fail(`create_app: could not write ${path} (${(err as Error).message}).`, err);
    }
    return ok({
      path,
      title: "devcoach",
      bytes: Buffer.byteLength(page),
      sha256: createHash("sha256").update(page).digest("hex"),
      declaration: declared,
      desktop_app: {
        devcoach: found.presence,
        version: found.version,
        ...appReadiness(found, here),
      },
      reply_check: args.custom ? OWN : NEXT,
    });
  },
});
