// The user's own devcoach app (assets/references/app.md): an artifact in their Claude account,
// made from the page devcoach ships. This operation puts a ready copy of it on disk, so that a
// model has nothing to write: it publishes a file. An operation of its own, and not only a chapter
// of the skill, because a chat that has the server alone has no skill to read: asked for "a
// devcoach app", it wrote one itself, with another design and tools no app may call.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import * as db from "../../core/db";
import { readSkillApp, readSkillReference } from "../../skill";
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

const NEXT =
  "The page is ready: publish the FILE at `path`, whole and unchanged. Do not write, retype, " +
  "shorten or restyle it: its design, its icons and its calls are devcoach's own, tested together. " +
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

export const createApp = defineOperation({
  name: "create_app",
  title: "Create the devcoach App",
  description:
    "The user's own devcoach app: a desktop app (an artifact they install) with their lessons, " +
    "knowledge and courses. Call this FIRST whenever the user asks for a devcoach app, or for a " +
    "page, a dashboard or a widget of their own over their devcoach data ('make me a devcoach " +
    "app'). devcoach ships the page, designed and tested: this writes a ready copy on this machine " +
    "and returns its path, what to declare and the steps. Never write such a page yourself.",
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
  }),
  output: z.object({
    path: z.string(),
    title: z.string(),
    bytes: z.number(),
    sha256: z.string(),
    declaration: z.record(z.string(), z.unknown()),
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
    const config = {
      server,
      views: [...new Set(args.views ?? VIEWS)],
      ask,
      courses,
      menuBar,
      icon: args.icon ?? "auto",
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
      reply_check: NEXT,
    });
  },
});
