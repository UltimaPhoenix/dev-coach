// Install + doctor: the per-client config writers (Claude Code / Claude Desktop are the
// stable defaults; Gemini CLI and Codex CLI are beta targets) and the read-only wiring
// diagnosis. All three CLI clients share the same hook JSON layout ({hooks: {Event:
// [{hooks: [{type:"command", …}]}]}}), so one self-healing upsert serves every config
// file; what differs per client is only the file path, the event names, and the
// timeout unit (Claude/Codex: seconds, Gemini: milliseconds).
//
// Two setups per client, never both: `mcp` (a registered server carries the operations) and
// `cli` (no server: the agent runs `devcoach api` in its shell — the CLI clients only). A
// client's setup is what its hook entries say (`… stop-hook --transport cli`): install keeps
// it unless `--transport` asks for the other, and takes the other one's wiring away.
import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { createInterface } from "node:readline/promises";
import { currentTransport, devcoachCommand, type Transport } from "../api/transport";
import {
  claudeDesktopConfigPath,
  devcoachDesktopEntry,
  devcoachDesktopExtension,
  doubleRegistrationAdvice,
} from "../core/claude-desktop";
import * as coach from "../core/coach";
import * as db from "../core/db";
import {
  type ClaudePlugin,
  claudePluginOf,
  lastingNode,
  PLUGIN_SERVER,
  pluginServed,
  removePluginServer,
  startsPlugin,
  writePluginServer,
} from "../core/plugin-server";
import {
  classifyPath,
  describeRuntime,
  describeWhere,
  displayPath,
  type RuntimeInfo,
  shortenHome,
} from "../core/runtime";
import { localDateTime } from "../core/time";
import { DEFAULT_TRANSPORT, readSkillFiles, type SkillFile } from "../skill";
import { VERSION } from "../version";
import {
  API_PERMISSION_RULE,
  addApiPermission,
  apiPermissionIn,
  apiPermissionRule,
  CLI_PLUGIN_COMMAND,
  checkShellCommand,
  removeApiPermission,
} from "./cli-setup";
import { type Copy, copiesOf, copiesReport, entryTarget, type Found } from "./copies";
import {
  checkServerCommand,
  chooseServerCommand,
  claudeDesktopLogPath,
  describeLastError,
  type Finding,
  hookCommandFor,
  hookPrefixFor,
  readHostLog,
  resolveCommand,
  type ServerCommand,
} from "./mcp-command";
import { type ProjectPlugin, projectPlugins } from "./plugin-scopes";
import { ask, orCancelled } from "./prompt";
import { inspectSkillCopy, removeSkillCopy, type SkillCopy, writeSkillCopy } from "./skill-copy";
import { c, sanitizeLine } from "./term";
import { hookFlags, transportNamedIn } from "./transport";

/** Where this file's lines go: the console, unless the doctor's report is being collected. */
let write: (line: string) => void = (line) => console.log(line);

const log = (s = ""): void => {
  write(s);
};

interface McpConfig {
  mcpServers?: Record<string, unknown>;
  [k: string]: unknown;
}
interface HookCmd {
  type: string;
  command: string;
  /** Exec form (Claude Code, Windows): the argument vector, spawned without a shell. */
  args?: string[];
  timeout?: number;
}

/** A hook as one string, both forms — what the text-based ownership check reads. */
const hookText = (h: HookCmd): string => [h.command, ...(h.args ?? [])].join(" ");

/** The subcommands a devcoach hook runs, past and present (in an exec form, right after the script). */
const HOOK_SUBCOMMANDS =
  /^(?:stop-hook|prompt-hook|gemini-stop-hook|gemini-prompt-hook|codex-stop-hook|codex-prompt-hook|onboard-hook|lesson-ready)$/;
interface HookEntry {
  hooks?: HookCmd[];
}
interface HooksFile {
  hooks?: Record<string, HookEntry[] | undefined>;
  mcpServers?: Record<string, unknown>;
  enabledPlugins?: Record<string, boolean>;
  permissions?: { allow?: unknown; [k: string]: unknown };
  [k: string]: unknown;
}

const CLAUDE_CODE_SETTINGS = join(homedir(), ".claude", "settings.json");
const CLAUDE_CODE_SKILL_DIR = join(homedir(), ".claude", "skills", "devcoach");
const GEMINI_DIR = join(homedir(), ".gemini");
const GEMINI_SETTINGS = join(GEMINI_DIR, "settings.json");
const GEMINI_EXTENSION_MANIFEST = join(
  GEMINI_DIR,
  "extensions",
  "devcoach",
  "gemini-extension.json",
);
const CODEX_DIR = join(homedir(), ".codex");
const CODEX_HOOKS_JSON = join(CODEX_DIR, "hooks.json");
const CODEX_CONFIG_TOML = join(CODEX_DIR, "config.toml");
// The Agent Skills standard's cross-tool user directory: Codex reads it natively and
// Gemini CLI treats it as a precedence alias of ~/.gemini/skills — one copy serves both.
const AGENTS_SKILL_DIR = join(homedir(), ".agents", "skills", "devcoach");

// PATH lookups go through resolveCommand: `;`-separated with PATHEXT on Windows.
const findOnPath = (bin: string): string | null => resolveCommand(bin);

/** A token cmd.exe will read back as one argument. */
const quoteForCmd = (s: string): string => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/**
 * Run a client's own CLI (`claude mcp add …`). Null when it is not on the PATH or cannot be
 * started — on Windows the npm-installed clients are `.cmd` shims, which only start through a
 * shell (a plain spawn fails with ENOENT), so the caller falls back to editing the file.
 */
function runClientCli(bin: string, args: string[]): SpawnSyncReturns<string> | null {
  const resolved = findOnPath(bin);
  if (!resolved) return null;
  const viaShell = /\.(cmd|bat)$/i.test(resolved);
  const res = viaShell
    ? spawnSync(quoteForCmd(resolved), args.map(quoteForCmd), { encoding: "utf8", shell: true })
    : spawnSync(resolved, args, { encoding: "utf8" });
  return res.error ? null : res;
}

/**
 * The devcoach entry script running right now, symlinks resolved — except a Scoop `current`
 * junction (`…\apps\<app>\current\…`, whatever the Scoop root is called): that path is the one
 * `scoop update` keeps valid, its target is not.
 */
function runningEntry(): string {
  const raw = process.argv[1] ?? "";
  if (process.platform === "win32" && /[\\/]apps[\\/][^\\/]+[\\/]current[\\/]/i.test(raw))
    return raw;
  try {
    return realpathSync(raw);
  } catch {
    return raw;
  }
}

/** The Node running this install: resolved out of an ephemeral per-shell directory (fnm). */
function stableExecPath(): string {
  const exec = process.execPath;
  if (!classifyPath(exec).ephemeral) return exec;
  try {
    return realpathSync(exec);
  } catch {
    return exec;
  }
}

/** The command a host starts devcoach with — see `chooseServerCommand`. */
function detectInstallMethod(): ServerCommand {
  return chooseServerCommand({
    hit: findOnPath("devcoach"),
    entry: runningEntry(),
    execPath: stableExecPath(),
    platform: process.platform,
  });
}

/**
 * The Claude Code plugin this runs from, on a computer with no `devcoach` command; else null.
 * Here and below, what serves a plugin's user in Claude Desktop is a workaround: dev-coach#268.
 */
function servingPlugin(): ClaudePlugin | null {
  return terminalCommand() ? null : claudePluginOf(describeRuntime().entry);
}

/**
 * What Claude Desktop starts: the `devcoach` command, as every host does. With no command, and run
 * from a Claude Code plugin, that plugin's own copy — never a second devcoach through npx.
 */
function desktopServer(method: ServerCommand): { command: string; args: string[] } {
  const plugin = servingPlugin();
  return plugin
    ? { command: lastingNode(), args: [writePluginServer(plugin), "mcp"] }
    : { command: method.command, args: method.args };
}

/** True when Claude Desktop's entry is the one that starts a plugin's copy (dev-coach#268). */
function desktopStartsPlugin(): boolean {
  const entry = devcoachDesktopEntry();
  return entry !== null && startsPlugin(entry);
}

/** The prefix of a shell-form hook on this computer — see `hookPrefixFor`. */
function hookPrefix(): string {
  return hookPrefixFor(findOnPath("devcoach"));
}

/**
 * Register the MCP server through a beta client's own CLI (`gemini mcp add` / `codex
 * mcp add`) — the client then owns scope and file placement. Returns "" when the
 * client binary is not on PATH so the caller can fall back. (`installViaClaudeCli`
 * stays separate to keep its long-standing output byte-stable.)
 */
function installViaClientCli(bin: string, addArgs: string[], removeArgs: string[] | null): string {
  if (removeArgs) runClientCli(bin, removeArgs);
  const res = runClientCli(bin, addArgs);
  if (!res) return "";
  if (res.status === 0) return `${c.green("✓")} Registered via \`${bin} mcp add\``;
  const combined = `${res.stderr ?? ""}${res.stdout ?? ""}`.toLowerCase();
  if (combined.includes("already")) {
    return `${c.yellow("Already registered")} in ${bin} (use --force to overwrite)`;
  }
  return `${c.red(`${bin} mcp add failed:`)} ${(res.stderr || res.stdout || "").trim()}`;
}

function installViaClaudeCli(scope: string, force: boolean): string {
  if (force) runClientCli("claude", ["mcp", "remove", "--scope", scope, "devcoach"]);
  const m = detectInstallMethod();
  const res = runClientCli("claude", [
    "mcp",
    "add",
    "--scope",
    scope,
    "devcoach",
    m.command,
    "--",
    ...m.args,
  ]);
  if (!res) return "";
  if (res.status === 0)
    return `${c.green("✓")} Registered via \`claude mcp add\` (scope: ${scope})`;
  const combined = `${res.stderr ?? ""}${res.stdout ?? ""}`.toLowerCase();
  if (combined.includes("already")) {
    return `${c.yellow("Already registered")} in Claude Code (use --force to overwrite)`;
  }
  return `${c.red("claude mcp add failed:")} ${(res.stderr || res.stdout || "").trim()}`;
}

// Read a JSON config file safely: missing → empty object; malformed → error (never overwrite it).
type JsonRead<T> = { ok: true; data: T } | { ok: false; error: string };
function readJsonFile<T extends object>(path: string): JsonRead<T> {
  if (!existsSync(path)) return { ok: true, data: {} as T };
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    return { ok: true, data: (parsed ?? {}) as T };
  } catch {
    return {
      ok: false,
      error: `${c.red("✗")} ${path} is not valid JSON — fix it and re-run (left unchanged)`,
    };
  }
}

function installTo(path: string, entry: object, force: boolean): string {
  const read = readJsonFile<McpConfig>(path);
  if (!read.ok) return read.error;
  const data = read.data;
  data.mcpServers ??= {};
  const servers = data.mcpServers;
  if (servers.devcoach && !force) {
    return `${c.yellow("Already registered")} in ${path} (use --force to overwrite)`;
  }
  servers.devcoach = entry;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  return `${c.green("✓")} Installed into ${path}`;
}

/**
 * A hook's shell form for one setup: `<devcoach> <subcommand>`, and for the CLI setup the flag
 * that says so after it (`… stop-hook --transport cli`, see `hookFlags`).
 */
function shellHook(subcommand: string, transport: Transport): string {
  return [hookPrefix(), subcommand, ...hookFlags(transport)].join(" ");
}

/** One Claude Code hook: shell form, or the exec form on Windows (see `hookCommandFor`). */
function claudeHook(
  method: ServerCommand,
  subcommand: string,
  timeout: number,
  transport: Transport,
): HookCmd {
  const form = hookCommandFor(method, subcommand, shellHook(subcommand, transport));
  if (form.args) form.args.push(...hookFlags(transport));
  return { type: "command", ...form, timeout };
}

/** The exact hook layout devcoach owns in Claude Code: one merged Stop entry + the priming hook. */
function desiredHooks(method: ServerCommand, transport: Transport): Record<string, HookEntry> {
  return {
    Stop: { hooks: [claudeHook(method, "stop-hook", 60, transport)] },
    UserPromptSubmit: { hooks: [claudeHook(method, "prompt-hook", 30, transport)] },
  };
}

/** Gemini CLI's stop/prompt pair (AfterAgent/BeforeAgent) — timeouts in milliseconds. */
function desiredGeminiHooks(transport: Transport): Record<string, HookEntry> {
  const hook = (subcommand: string, timeout: number): HookEntry => ({
    hooks: [{ type: "command", command: shellHook(subcommand, transport), timeout }],
  });
  return {
    AfterAgent: hook("gemini-stop-hook", 60000),
    BeforeAgent: hook("gemini-prompt-hook", 30000),
  };
}

/** Codex CLI cloned Claude Code's hook schema: same event names, timeouts in seconds. */
function desiredCodexHooks(transport: Transport): Record<string, HookEntry> {
  const hook = (subcommand: string, timeout: number): HookEntry => ({
    hooks: [{ type: "command", command: shellHook(subcommand, transport), timeout }],
  });
  return {
    Stop: hook("codex-stop-hook", 60),
    UserPromptSubmit: hook("codex-prompt-hook", 30),
  };
}

// The Claude Code plugin comes in two flavours that can be installed: `devcoach`, which starts
// its own MCP server, and `devcoach-cli`, which has none (command hooks, and the agent runs
// `devcoach-cli api` in its shell). Both bring the pacing hooks and the skill.
const CLI_PLUGIN = "devcoach-cli";
const DEVCOACH_PLUGINS = new Set(["devcoach", CLI_PLUGIN]);

/** The plugin's name in an `enabledPlugins` id: `devcoach-cli@ultimaphoenix` → `devcoach-cli`. */
function pluginNameOf(id: string): string {
  const at = id.lastIndexOf("@");
  return at < 0 ? id : id.slice(0, at);
}

/** True for the flavour with no MCP server. */
const isCliPlugin = (id: string): boolean => pluginNameOf(id) === CLI_PLUGIN;

/**
 * The enabled devcoach Claude Code plugins (`devcoach@<marketplace>`, `devcoach-cli@<marketplace>`),
 * release and beta alike.
 */
function enabledDevcoachPlugins(data: HooksFile): string[] {
  return Object.entries(data.enabledPlugins ?? {})
    .filter(([id, enabled]) => enabled && DEVCOACH_PLUGINS.has(pluginNameOf(id)))
    .map(([id]) => id);
}

/** True when a devcoach Claude Code plugin is enabled — it ships the same hooks. */
function pluginHooksActive(data: HooksFile): boolean {
  return enabledDevcoachPlugins(data).length > 0;
}

/**
 * The devcoach plugins a project's own settings turn on and the user's do not (`userPlugins`):
 * Claude Code runs them in that project and nowhere else. A plugin the user's settings enable
 * too is one plugin everywhere, and not in this list.
 */
function projectOnlyPlugins(userPlugins: string[]): ProjectPlugin[] {
  const installed = readJsonFile<object>(CLAUDE_INSTALLED_PLUGINS);
  if (!installed.ok) return [];
  return projectPlugins(installed.data, (id) => DEVCOACH_PLUGINS.has(pluginNameOf(id))).filter(
    (plugin) => !userPlugins.includes(plugin.id),
  );
}

/** `~/work/api`, or the first three of several and a mark that there are more. */
function foldersOf(plugins: ProjectPlugin[]): string {
  const folders = [...new Set(plugins.map((plugin) => displayPath(sanitizeLine(plugin.folder))))];
  return `${folders.slice(0, 3).join(", ")}${folders.length > 3 ? ", …" : ""}`;
}

/** The project-only plugins, one group per plugin id, in the order found. */
function byPlugin(plugins: ProjectPlugin[]): [string, ProjectPlugin[]][] {
  const groups = new Map<string, ProjectPlugin[]>();
  for (const plugin of plugins) groups.set(plugin.id, [...(groups.get(plugin.id) ?? []), plugin]);
  return [...groups];
}

const projectCount = (plugins: ProjectPlugin[]): string => {
  const count = new Set(plugins.map((plugin) => plugin.folder)).size;
  return `${count} project${count === 1 ? "" : "s"}`;
};

/** True when the devcoach Gemini extension is installed — it ships the same hooks + skill. */
function geminiExtensionActive(): boolean {
  return existsSync(GEMINI_EXTENSION_MANIFEST);
}

/**
 * Match any devcoach hook command, past or present: the installed binary (`devcoach`,
 * `npx -y devcoach`) AND dev-tree layouts (`node …/dev-coach/dist/bin.js`), across every
 * hook-subcommand generation. A bare `includes("devcoach")` missed the dev-tree paths
 * (they spell it `dev-coach`), leaving stale entries behind to double-count interactions.
 * Require binary hint + subcommand so a user hook that merely mentions devcoach never
 * matches. The `-` in `gemini-stop-hook`/`codex-stop-hook` is a word boundary, so the
 * per-client subcommands match without widening the pattern.
 */
function isDevcoachHookCommand(cmd: string): boolean {
  return (
    /dev-?coach/i.test(cmd) && /\b(?:stop-hook|prompt-hook|onboard-hook|lesson-ready)\b/.test(cmd)
  );
}

/**
 * Ours, in either form. The exec form is recognised by its shape — a `bin.js` run with one of
 * our subcommands — because nothing in it needs to be called devcoach (install.ps1's
 * `-InstallDir D:\tools\dc`, a system node.exe): a text-only match would leave such hooks
 * unowned, and every re-run of `devcoach install` would add a second Stop entry.
 */
function isDevcoachHook(h: HookCmd): boolean {
  if (isDevcoachHookCommand(hookText(h))) return true;
  const args = h.args ?? [];
  return /[\\/]bin\.js$/i.test(args[0] ?? "") && HOOK_SUBCOMMANDS.test(args[1] ?? "");
}

/**
 * Install (or repair) a devcoach-owned hook pair in a client's JSON hooks file. The
 * entries are fully devcoach-owned — like the skill, a stale or legacy layout (two Stop
 * entries, npx prefix, missing timeout) is normalized WITHOUT --force; user hooks and
 * other events are untouched.
 */
function upsertOwnedHooks(path: string, desired: Record<string, HookEntry>): string {
  const read = readJsonFile<HooksFile>(path);
  if (!read.ok) return read.error;
  const data = read.data;
  data.hooks ??= {};
  const hooks = data.hooks;
  let changed = false;
  for (const [event, desiredEntry] of Object.entries(desired)) {
    hooks[event] ??= [];
    const list = hooks[event];
    const ours = list
      .map((e, i): [HookEntry, number] => [e, i])
      .filter(([e]) => (e.hooks ?? []).some((h) => isDevcoachHook(h)))
      .map(([, i]) => i);
    const [only] = ours;
    if (
      ours.length === 1 &&
      only !== undefined &&
      JSON.stringify(list[only]) === JSON.stringify(desiredEntry)
    )
      continue;
    for (const i of ours.toReversed()) list.splice(i, 1);
    list.push(desiredEntry);
    changed = true;
  }
  if (!changed) return `${c.yellow("Already installed")} in ${path} (current layout)`;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  return `${c.green("✓")} Hooks installed into ${path} (${Object.keys(desired).join(" + ")})`;
}

function installHook(method: ServerCommand, transport: Transport): string {
  const read = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  if (!read.ok) return read.error;
  if (pluginHooksActive(read.data)) {
    return (
      `${c.yellow("Skipped")} — the devcoach plugin already provides the hooks ` +
      "(installing both would double-count interactions)"
    );
  }
  return upsertOwnedHooks(CLAUDE_CODE_SETTINGS, desiredHooks(method, transport));
}

function installGeminiHook(transport: Transport): string {
  if (geminiExtensionActive()) {
    return (
      `${c.yellow("Skipped")} — the devcoach Gemini extension already provides the hooks ` +
      "(installing both would double-count interactions)"
    );
  }
  return upsertOwnedHooks(GEMINI_SETTINGS, desiredGeminiHooks(transport));
}

// ── Skill ────────────────────────────────────────────────────────────────────
// A skill copy (~/.claude/skills/devcoach, ~/.agents/skills/devcoach) is devcoach's own
// folder; `skill-copy.ts` tells its state by its content. `install` writes a missing copy,
// proposes the refresh of an outdated one (asks on a terminal; without one, or with --force,
// refreshes and says what changed) and never writes into a link. Beside an enabled devcoach
// plugin the Claude Code copy is a second skill (`devcoach` next to the plugin's
// `devcoach:devcoach`): install does not write it, and offers to remove one already there.

/** Indent of the lines under a step (`  Skill…       ` + 2). */
const UNDER = " ".repeat(17);

type OutdatedCopy = Extract<SkillCopy, { state: "outdated" }>;
type LinkedCopy = Extract<SkillCopy, { state: "unmanaged" }>;

/** Install's memory across one run: a copy declined once is not asked about again. */
interface SkillRun {
  force: boolean;
  declined: Set<string>;
}

const SETUP_NAME: Record<Transport, string> = { mcp: "MCP", cli: "CLI" };
const otherTransport = (transport: Transport): Transport => (transport === "cli" ? "mcp" : "cli");

/** The skill files a copy holds in one setup: SKILL.md says how an operation is called there. */
const shippedFor = (transport: Transport): SkillFile[] => readSkillFiles(transport);

/**
 * True when the copy in `dir` is, byte for byte, the skill of the OTHER setup: devcoach's own
 * text, written before the client changed setup. Nothing of the user's is in it.
 */
function writtenForOtherSetup(dir: string, transport: Transport): boolean {
  return inspectSkillCopy(dir, shippedFor(otherTransport(transport))).state === "current";
}

/** " (written by 2.10.0)", or nothing when the copy has no stamp. */
const writtenBy = (stamp: string | null): string =>
  stamp ? ` (written by ${sanitizeLine(stamp)})` : "";

/** What differs in an outdated copy: one line per kind, at most `cap` file names in all. */
function differences(copy: OutdatedCopy, cap = 5): string[] {
  const kinds: [string, string[]][] = [
    ["changed", copy.changed],
    ["missing", copy.absent],
    ["no longer shipped", copy.stale],
  ];
  let budget = cap;
  const lines: string[] = [];
  for (const [label, files] of kinds) {
    if (!files.length) continue;
    const shown = files.slice(0, budget).map(sanitizeLine);
    budget -= shown.length;
    const more = files.length - shown.length;
    const names = shown.length ? `: ${shown.join(", ")}${more ? ` and ${more} more` : ""}` : "";
    lines.push(`${files.length} ${label}${names}`);
  }
  return lines;
}

/** "a link to /src/dev-coach/assets", or "its SKILL.md is a link to …" — after "<folder>: ". */
function linkNote(dir: string, copy: LinkedCopy): string {
  const what = copy.link === dir ? "a link" : "its SKILL.md is a link";
  return `${what}${copy.target ? ` to ${sanitizeLine(copy.target)}` : ""}`;
}

// Install is safe to run again: every step looks at what is there before it writes.
const INSTALL_STOPPED =
  "Stopped: the steps listed above are done. Run devcoach install again for the rest.";

/** Enter says yes: for a [Y/n] question, where the default is what install would do anyway. */
const ENTER_IS_YES = /^(y(es)?)?$/i;
/** Only a typed y says yes: for a [y/N] question, where Enter must never grant anything. */
const TYPED_YES = /^y(es)?$/i;

/** A yes/no question of `install` on the terminal; Ctrl+C stops the install there. */
async function askYes(question: string, yes: RegExp = ENTER_IS_YES): Promise<boolean> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return yes.test((await ask(rl, question)).trim());
  } catch (err) {
    return orCancelled(err, INSTALL_STOPPED);
  } finally {
    rl.close();
  }
}

/** Write the copy in `dir`; `done` on success, the reason on a failure (the old copy stays). */
function writeCopy(dir: string, done: string, transport: Transport): string {
  try {
    writeSkillCopy(dir, shippedFor(transport));
    return done;
  } catch (err) {
    return `${c.red("✗")} Could not write ${displayPath(dir)}: ${(err as Error).message}`;
  }
}

/** The `Skill…` step for the copy in `dir`, written for `transport`. */
async function installSkillCopy(
  dir: string,
  run: SkillRun,
  transport: Transport = DEFAULT_TRANSPORT,
): Promise<void> {
  const shown = displayPath(dir);
  const copy = inspectSkillCopy(dir, shippedFor(transport));
  const step = (s: string): void => log(`  Skill…       ${s}`);
  if (copy.state === "current") return step(`${c.green("✓")} Up to date in ${shown}`);
  if (copy.state === "missing")
    return step(writeCopy(dir, `${c.green("✓")} Installed into ${shown}`, transport));
  if (copy.state === "unmanaged")
    return step(`${c.yellow("Skipped")} — ${shown}: ${linkNote(dir, copy)}, left as it is`);
  // The client changes setup: the copy is devcoach's own skill for the other one, so there is
  // nothing of the user's to ask about.
  if (writtenForOtherSetup(dir, transport)) {
    const done = `${c.green("✓")} Rewritten for the ${SETUP_NAME[transport]} setup in ${shown}`;
    return step(writeCopy(dir, done, transport));
  }
  step(`${c.yellow("Out of date")} in ${shown}${writtenBy(copy.stamp)}`);
  for (const line of differences(copy)) log(`${UNDER}${line}`);
  const asked = !run.force && Boolean(process.stdin.isTTY);
  if (run.declined.has(dir) || (asked && !(await askYes(`${UNDER}Update it? [Y/n] `)))) {
    run.declined.add(dir);
    log(`${UNDER}${c.yellow("Kept")} as it is — devcoach doctor will keep showing it out of date`);
    return;
  }
  log(`${UNDER}${writeCopy(dir, `${c.green("✓")} Updated ${shown}`, transport)}`);
}

/**
 * The Claude Code `Skill…` step. With a devcoach plugin enabled the plugin brings the skill:
 * a copy in ~/.claude/skills would be a second one, so it is offered for removal on a terminal.
 */
async function installClaudeCodeSkill(run: SkillRun, transport: Transport): Promise<void> {
  const settings = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  if (!settings.ok || !pluginHooksActive(settings.data))
    return installSkillCopy(CLAUDE_CODE_SKILL_DIR, run, transport);
  log(`  Skill…       ${c.yellow("Skipped")} — bundled with the devcoach plugin`);
  const copy = inspectSkillCopy(CLAUDE_CODE_SKILL_DIR);
  if (copy.state === "missing") return;
  const shown = displayPath(CLAUDE_CODE_SKILL_DIR);
  const theirs = [...new Set(enabledDevcoachPlugins(settings.data).map(pluginNameOf))]
    .map((name) => `${name}:devcoach`)
    .join(" and ");
  log(
    `${UNDER}${c.yellow("→")} ${shown} is a second devcoach skill: Claude Code loads both ` +
      `devcoach and the plugin's ${theirs}`,
  );
  if (copy.state === "unmanaged") {
    log(
      `${UNDER}${linkNote(CLAUDE_CODE_SKILL_DIR, copy)}, left as it is: remove the link yourself`,
    );
    return;
  }
  if (!process.stdin.isTTY) {
    log(
      `${UNDER}Left in place (no terminal to ask) — run ${c.bold("devcoach install --claude-code")} ` +
        "in a terminal to remove it",
    );
    return;
  }
  if (!(await askYes(`${UNDER}Remove the copy? [Y/n] `))) {
    log(`${UNDER}${c.yellow("Kept")} — devcoach doctor will keep showing the two skills`);
    return;
  }
  log(`${UNDER}${removeSkillDir(CLAUDE_CODE_SKILL_DIR)}`);
}

async function installGeminiSkill(run: SkillRun, transport: Transport): Promise<void> {
  if (geminiExtensionActive()) {
    log(`  Skill…       ${c.yellow("Skipped")} — bundled with the devcoach Gemini extension`);
    return;
  }
  await installSkillCopy(AGENTS_SKILL_DIR, run, transport);
}

/** True when a devcoach hook is wired for `event` in the JSON hooks file at `path`. */
function hasDevcoachHooks(path: string, event: string): boolean {
  const read = readJsonFile<HooksFile>(path);
  return (
    read.ok &&
    (read.data.hooks?.[event] ?? []).some((e) => (e.hooks ?? []).some((h) => isDevcoachHook(h)))
  );
}

/** The setup one devcoach hook entry names: its flag, or the default when it carries none. */
function transportOfHook(hook: HookCmd): Transport {
  return transportNamedIn(hookText(hook).split(/\s+/)) ?? DEFAULT_TRANSPORT;
}

/**
 * The setup a client is wired with: what its devcoach hook entries say, in the JSON hooks file
 * at `path`. Null when it has none (never installed there, or a plugin / extension brings the
 * hooks). The hooks are the one record of it — nothing else is stored.
 */
function wiredTransport(path: string): Transport | null {
  const read = readJsonFile<HooksFile>(path);
  const ours = read.ok ? collectDevcoachHooks(read.data) : [];
  if (!ours.length) return null;
  const named = ours.map(({ cmd }) => transportOfHook(cmd));
  return named.find((transport) => transport !== DEFAULT_TRANSPORT) ?? DEFAULT_TRANSPORT;
}

/** The setup the shared ~/.agents skill copy is read in: Gemini CLI's, else Codex CLI's. */
function agentsTransport(): Transport {
  return wiredTransport(GEMINI_SETTINGS) ?? wiredTransport(CODEX_HOOKS_JSON) ?? DEFAULT_TRANSPORT;
}

/** True when Gemini CLI or Codex CLI has devcoach hooks in its own config: they read ~/.agents. */
function agentsSkillWired(): boolean {
  return (
    hasDevcoachHooks(GEMINI_SETTINGS, "AfterAgent") || hasDevcoachHooks(CODEX_HOOKS_JSON, "Stop")
  );
}

/** The command that refreshes ~/.agents/skills/devcoach, for the client that is wired. */
function agentsSkillFix(): string {
  if (hasDevcoachHooks(GEMINI_SETTINGS, "AfterAgent") && !geminiExtensionActive())
    return "devcoach install --gemini";
  if (hasDevcoachHooks(CODEX_HOOKS_JSON, "Stop") || geminiExtensionActive())
    return "devcoach install --codex";
  return "devcoach install --gemini (or --codex)";
}

/** True when a devcoach plugin is enabled in Claude Code's user settings. */
function claudePluginEnabled(): boolean {
  const read = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  return read.ok && pluginHooksActive(read.data);
}

/** One-line upgrade hint for the welcome screen and `stats` — empty string when nothing to say. */
export function skillHint(): string {
  const claude = inspectSkillCopy(
    CLAUDE_CODE_SKILL_DIR,
    shippedFor(wiredTransport(CLAUDE_CODE_SETTINGS) ?? DEFAULT_TRANSPORT),
  );
  if ((claude.state === "current" || claude.state === "outdated") && claudePluginEnabled()) {
    return `${c.yellow("→")} Claude Code loads two devcoach skills (the plugin's and ${displayPath(CLAUDE_CODE_SKILL_DIR)}) — run ${c.bold("devcoach install --claude-code")} to remove the copy.`;
  }
  return (
    copyHint("Claude Code", claude, "devcoach install", () =>
      hasDevcoachHooks(CLAUDE_CODE_SETTINGS, "Stop"),
    ) ||
    // Gemini and Codex read the same ~/.agents/skills copy — one hint covers both.
    copyHint(
      "Gemini/Codex",
      inspectSkillCopy(AGENTS_SKILL_DIR, shippedFor(agentsTransport())),
      agentsSkillFix(),
      agentsSkillWired,
    )
  );
}

function copyHint(name: string, copy: SkillCopy, cmd: string, hooked: () => boolean): string {
  if (copy.state === "outdated") {
    return `${c.yellow("→")} The devcoach ${name} skill is out of date — run ${c.bold(cmd)} to refresh it.`;
  }
  // Only nudge users who already wired devcoach hooks for the target: others would see a false alarm.
  if (copy.state === "missing" && hooked()) {
    return `${c.yellow("→")} The devcoach ${name} skill is not installed — run ${c.bold(cmd)} to add it.`;
  }
  return "";
}

// ── Install ──────────────────────────────────────────────────────────────────

export interface InstallOpts {
  claudeCode: boolean;
  claudeDesktop: boolean;
  gemini: boolean;
  codex: boolean;
  force: boolean;
  skipHook: boolean;
  /** `--transport`: the setup asked for. Absent, each client keeps the one it is wired with. */
  transport?: Transport | null;
  /**
   * `--allow-api` / `--no-allow-api`: Claude Code's permission rule for `devcoach api` (the CLI
   * setup). Absent, install asks on a terminal and adds nothing without one.
   */
  allowApi?: boolean | null;
}

/** The setup install gives a client: the one asked for, else the one it has, else this process's. */
function setupFor(asked: Transport | null | undefined, hooksFile: string): Transport {
  return asked ?? wiredTransport(hooksFile) ?? currentTransport();
}

const CLI_SETUP_NOTE = "  — CLI setup: no MCP server, the agent runs `devcoach api` in its shell";

const FINDING_MARK = { ok: c.green("✓"), warn: c.yellow("→"), bad: c.red("✗") } as const;

/**
 * The `Command…` step of the CLI setup: the agent's shell must be able to run `devcoach api`.
 * False when it could not — the client is then left exactly as it was.
 */
function shellCommandStep(): boolean {
  const check = checkShellCommand(findOnPath("devcoach"));
  check.findings.forEach((finding, i) => {
    const said = `${FINDING_MARK[finding.level]} ${finding.text}`;
    log(i === 0 ? `  Command…     ${said}` : `${UNDER}${said}`);
  });
  if (!check.ok) log(`${UNDER}Nothing was changed for this client.`);
  return check.ok;
}

/** Gemini CLI or Codex CLI, as the other reader of the shared ~/.agents skill copy. */
interface SkillSharer {
  name: string;
  hooksFile: string;
  /** It is being set up in this very run, for the same setup. */
  inRun: boolean;
}

/**
 * Gemini CLI and Codex CLI read ONE skill copy, and a copy is written for one setup. Null when
 * `transport` suits the other client too (no devcoach hooks there, the same setup, or it changes
 * in this run); else what to tell the user — and this client is then left as it was.
 */
function sharedSkillConflict(transport: Transport, other: SkillSharer): string | null {
  const theirs = wiredTransport(other.hooksFile);
  if (other.inRun || theirs === null || theirs === transport) return null;
  return (
    `${c.red("✗")} ${other.name} is wired for the ${SETUP_NAME[theirs]} setup, and both read one ` +
    `skill copy (${displayPath(AGENTS_SKILL_DIR)}), which is written for one setup. Switch both ` +
    `in one run: ${c.bold(`devcoach install --gemini --codex --transport ${transport}`)}. ` +
    "Nothing was changed for this client."
  );
}

/** True when the JSON config at `path` registers an MCP server named devcoach. */
function hasMcpEntry(path: string): boolean {
  const read = readJsonFile<McpConfig>(path);
  return read.ok && read.data.mcpServers?.devcoach !== undefined;
}

/**
 * The `MCP server…` step of the CLI setup: this setup runs no server, so a registration an
 * earlier install left goes — through the client's own CLI, else `fallback`. Nothing is run
 * when the client's config shows none (its CLI answers "removed" either way).
 */
function dropMcpRegistration(registered: boolean, remove: () => string): string {
  return registered ? remove() : `${c.green("✓")} None registered`;
}

/** True when ~/.codex/config.toml has devcoach's server table (a text scan: TOML is never parsed). */
function codexTomlHasServer(): boolean {
  const toml = existsSync(CODEX_CONFIG_TOML) ? readFileSync(CODEX_CONFIG_TOML, "utf8") : "";
  return /\[mcp_servers\.devcoach\]/.test(toml);
}

// The Claude Code permission rule of the CLI setup. Claude Code asks before it runs a shell
// command no rule allows; the skill pre-approves `devcoach api` only for the turn that loads it
// (its `allowed-tools`), so the calls made outside one — onboarding, a cue declined at once, the
// answer under a lesson — are asked about each time. A rule widens what the agent may do on its
// own, so install never adds it unasked: a question on a terminal whose default is No (a grant
// of permissions is not something Enter gives: only a typed y adds it), a flag without one.

const API_RULE_COMMAND = c.bold("devcoach install --allow-api");
const API_RULE_LATER = `add it later with ${API_RULE_COMMAND}`;

/** The `Permission…` step: offer the rule, or follow `--allow-api` / `--no-allow-api`. */
async function installApiPermission(allow: boolean | null): Promise<void> {
  const step = (said: string): void => log(`  Permission…  ${said}`);
  const read = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  if (!read.ok) return step(read.error);
  const shown = displayPath(CLAUDE_CODE_SETTINGS);
  const covering = apiPermissionIn(read.data);
  if (covering) return step(`${c.green("✓")} Already allowed by ${covering} in ${shown}`);
  const leftOut =
    `${c.yellow("Left out")} — Claude Code will ask before a \`devcoach api\` call made ` +
    `outside the skill's turn; ${API_RULE_LATER}`;
  if (allow === false) return step(leftOut);
  if (allow === null) {
    step("Claude Code asks before it runs a shell command no rule allows. The skill pre-approves");
    log(`${UNDER}\`devcoach api\` for the turn that loads it; a rule covers the other calls`);
    log(`${UNDER}(onboarding, a cue declined at once, your answer under a lesson):`);
    log(`${UNDER}  ${c.bold(API_PERMISSION_RULE)}  in permissions.allow of ${shown}`);
    log(`${UNDER}It lets the agent run \`devcoach api …\` unasked — every coaching operation,`);
    log(`${UNDER}deleting a lesson or a topic included — and no other command.`);
    if (!process.stdin.isTTY) {
      log(`${UNDER}${c.yellow("Not added")} (no terminal to ask) — ${API_RULE_LATER}`);
      return;
    }
    if (!(await askYes(`${UNDER}Add it? [y/N] `, TYPED_YES))) {
      log(`${UNDER}${leftOut}`);
      return;
    }
  }
  addApiPermission(read.data);
  mkdirSync(dirname(CLAUDE_CODE_SETTINGS), { recursive: true });
  writeFileSync(CLAUDE_CODE_SETTINGS, `${JSON.stringify(read.data, null, 2)}\n`);
  const added = `${c.green("✓")} Added ${API_PERMISSION_RULE} to permissions.allow in ${shown}`;
  if (allow === null) log(`${UNDER}${added}`);
  else step(added);
}

/** Take `command`'s permission rule out of Claude Code's settings; null when it was not there. */
function dropApiPermission(command = "devcoach"): string | null {
  const read = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  if (!read.ok || !existsSync(CLAUDE_CODE_SETTINGS)) return null;
  if (!removeApiPermission(read.data, command)) return null;
  writeFileSync(CLAUDE_CODE_SETTINGS, `${JSON.stringify(read.data, null, 2)}\n`);
  return (
    `${c.green("✓")} Removed ${apiPermissionRule(command)} from permissions.allow in ` +
    displayPath(CLAUDE_CODE_SETTINGS)
  );
}

/**
 * `devcoach allow-api [--remove]`: the rule and nothing else, for whoever has the plugin with no
 * server and never runs `install`. The rule is for the command's own name (`devcoach-cli` there).
 * It is a command apart, outside `devcoach api`, on purpose: no rule covers it, so when an agent
 * runs it Claude Code asks the user, and no agent can widen its own permissions unseen.
 */
export function cmdAllowApi(opts: { remove: boolean }): void {
  const command = devcoachCommand();
  const rule = apiPermissionRule(command);
  const shown = displayPath(CLAUDE_CODE_SETTINGS);
  if (opts.remove) {
    log(dropApiPermission(command) ?? `${rule} is not in ${shown}: nothing to remove`);
    return;
  }
  const read = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  if (!read.ok) {
    log(read.error);
    process.exit(1);
  }
  const covering = apiPermissionIn(read.data, command);
  if (covering) {
    log(`${c.green("✓")} Already allowed by ${covering} in ${shown}`);
    return;
  }
  addApiPermission(read.data, command);
  mkdirSync(dirname(CLAUDE_CODE_SETTINGS), { recursive: true });
  writeFileSync(CLAUDE_CODE_SETTINGS, `${JSON.stringify(read.data, null, 2)}\n`);
  log(`${c.green("✓")} Added ${rule} to permissions.allow in ${shown}`);
  log(
    `Claude Code runs \`${command} api …\` without asking: every coaching operation, deleting a ` +
      `lesson or a topic included, and no other command. Take it back: ${c.bold(`${command} allow-api --remove`)}`,
  );
}

/**
 * Said under the hooks install has just written for the user: a project whose own settings
 * enable a devcoach plugin now has both, and counts every interaction twice. Install goes on —
 * the user's Claude Code is every other project too — and says where, and what to do.
 */
function noteProjectPlugins(): void {
  for (const [id, inProjects] of byPlugin(projectOnlyPlugins([])))
    log(
      `${UNDER}${c.yellow("→")} ${id} is enabled for ${projectCount(inProjects)} ` +
        `(${foldersOf(inProjects)}): there its hooks fire beside these, and interactions are ` +
        `double-counted. Enable it for the user and run ` +
        `${c.bold("devcoach uninstall --claude-code")}, or disable it there (${c.bold("/plugin")}).`,
    );
}

/** Claude Code in the CLI setup: no server (one an earlier install left goes), hooks, skill, rule. */
async function installClaudeCodeCli(
  o: InstallOpts,
  method: ServerCommand,
  skills: SkillRun,
): Promise<void> {
  log(c.bold("Claude Code") + c.dim(CLI_SETUP_NOTE));
  const settings = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  if (settings.ok && pluginHooksActive(settings.data)) {
    log(
      `  ${c.yellow("Skipped")} — the devcoach plugin is enabled: it brings its own hooks, skill ` +
        "and way to reach devcoach. Disable it (/plugin) to use this setup.",
    );
    return;
  }
  if (!shellCommandStep()) return;
  const config = join(homedir(), ".claude.json");
  const dropped = dropMcpRegistration(
    hasMcpEntry(config),
    () =>
      removeViaClientCli("claude", ["mcp", "remove", "--scope", "user", "devcoach"]) ||
      removeMcpEntry(config),
  );
  log(`  MCP server…  ${dropped}`);
  if (!o.skipHook) {
    log(`  Hooks…       ${installHook(method, "cli")}`);
    noteProjectPlugins();
  }
  await installSkillCopy(CLAUDE_CODE_SKILL_DIR, skills, "cli");
  await installApiPermission(o.allowApi ?? null);
}

/** Gemini CLI in the CLI setup: the same hooks with the flag, the shared skill, no server. */
async function installGeminiCli(o: InstallOpts, skills: SkillRun): Promise<void> {
  log(c.bold("Gemini CLI (beta)") + c.dim(CLI_SETUP_NOTE));
  if (geminiExtensionActive()) {
    log(
      `  ${c.yellow("Skipped")} — the devcoach Gemini extension is installed: it brings its own ` +
        "hooks, skill and MCP server. Remove it (gemini extensions uninstall devcoach) to use " +
        "this setup.",
    );
    return;
  }
  const conflict = sharedSkillConflict("cli", {
    name: "Codex CLI",
    hooksFile: CODEX_HOOKS_JSON,
    inRun: o.codex,
  });
  if (conflict) return log(`  ${conflict}`);
  if (!shellCommandStep()) return;
  const dropped = dropMcpRegistration(
    hasMcpEntry(GEMINI_SETTINGS),
    () =>
      removeViaClientCli("gemini", ["mcp", "remove", "-s", "user", "devcoach"]) ||
      removeMcpEntry(GEMINI_SETTINGS),
  );
  log(`  MCP server…  ${dropped}`);
  if (!o.skipHook) log(`  Hooks…       ${installGeminiHook("cli")}`);
  await installSkillCopy(AGENTS_SKILL_DIR, skills, "cli");
  log(
    `  ${c.yellow("→")} Gemini CLI asks before it runs a shell command: allow \`devcoach api\` ` +
      "when it does.",
  );
}

/** Codex CLI in the CLI setup: hooks.json and the shared skill — and no TOML to write by hand. */
async function installCodexCli(o: InstallOpts, skills: SkillRun): Promise<void> {
  log(c.bold("Codex CLI (beta)") + c.dim(CLI_SETUP_NOTE));
  const conflict = sharedSkillConflict("cli", {
    name: "Gemini CLI",
    hooksFile: GEMINI_SETTINGS,
    inRun: o.gemini,
  });
  if (conflict) return log(`  ${conflict}`);
  if (!shellCommandStep()) return;
  // devcoach never writes Codex's TOML, so it never edits it either: without the codex CLI the
  // table an MCP install had the user add is theirs to delete.
  const dropped = dropMcpRegistration(
    codexTomlHasServer(),
    () =>
      removeViaClientCli("codex", ["mcp", "remove", "devcoach"]) ||
      `${c.yellow("Manual step")} — codex CLI not found. Delete the [mcp_servers.devcoach] table from ${CODEX_CONFIG_TOML}`,
  );
  log(`  MCP server…  ${dropped}`);
  if (!o.skipHook)
    log(`  Hooks…       ${upsertOwnedHooks(CODEX_HOOKS_JSON, desiredCodexHooks("cli"))}`);
  await installSkillCopy(AGENTS_SKILL_DIR, skills, "cli");
  log(`  ${c.yellow("→")} Codex asks once to trust new hooks — approve devcoach on the next run.`);
  log(
    `  ${c.yellow("→")} Codex asks before it runs a shell command it has no rule for: allow ` +
      "`devcoach api` when it does.",
  );
}

/**
 * The `MCP server…` step beside a plugin or an extension, which brings what its agent needs to
 * reach devcoach: one registered as well offers every tool twice. None is added, and the one an
 * earlier install left is offered for removal, as the second skill copy is.
 */
async function leaveServerTo(
  bringer: string,
  second: { in: string; remove: () => string; byHand: string },
  force: boolean,
): Promise<void> {
  const step = (said: string): void => log(`  MCP server…  ${said}`);
  step(`${c.yellow("Skipped")} — ${bringer} brings what it needs to reach devcoach`);
  if (!hasMcpEntry(second.in)) return;
  log(
    `${UNDER}${c.yellow("→")} ${displayPath(second.in)} registers a second devcoach server: ` +
      "every tool is offered twice",
  );
  if (!force && !process.stdin.isTTY) {
    log(`${UNDER}Left in place (no terminal to ask) — remove it: ${c.bold(second.byHand)}`);
    return;
  }
  if (!force && !(await askYes(`${UNDER}Remove it? [Y/n] `))) {
    log(`${UNDER}${c.yellow("Kept")} — devcoach doctor will keep showing it`);
    return;
  }
  log(`${UNDER}${second.remove()}`);
}

export async function cmdInstall(o: InstallOpts): Promise<void> {
  // Bare `devcoach install` keeps its original meaning: the Claude pair. The beta
  // targets (--gemini, --codex) are opt-in and can be combined with any other flag.
  const anyExplicit = o.claudeCode || o.claudeDesktop || o.gemini || o.codex;
  const doCode = o.claudeCode || !anyExplicit;
  const codeSetup = setupFor(o.transport, CLAUDE_CODE_SETTINGS);
  const geminiSetup = setupFor(o.transport, GEMINI_SETTINGS);
  const codexSetup = setupFor(o.transport, CODEX_HOOKS_JSON);
  // Claude Desktop's chat has no shell and no hooks: an MCP server is its only way to devcoach,
  // so a bare install includes it only beside a Claude Code that is set up that way too.
  const doDesktop = o.claudeDesktop ? o.transport !== "cli" : !anyExplicit && codeSetup === "mcp";
  const viaServer =
    doDesktop ||
    (doCode && codeSetup === "mcp") ||
    (o.gemini && geminiSetup === "mcp") ||
    (o.codex && codexSetup === "mcp");
  const method = detectInstallMethod();
  const m = { command: method.command, args: method.args };
  const skills: SkillRun = { force: o.force, declined: new Set() };
  let needsRestart = false;
  const starts =
    !doCode && servingPlugin()
      ? "your Claude Code plugin's own copy"
      : `${m.command} ${m.args.join(" ")}`;

  log(
    c.bold("Setting up devcoach") +
      c.dim(viaServer ? `  (${starts})` : "  (CLI setup: no MCP server)"),
  );
  if (method.note) log(c.yellow(`  ${method.note}`));
  log();

  if (doCode && codeSetup === "cli") {
    await installClaudeCodeCli(o, method, skills);
    log();
  } else if (doCode) {
    log(c.bold("Claude Code"));
    // "user" scope = all projects — matches the user-level Stop hooks (~/.claude/settings.json).
    const codeConfig = join(homedir(), ".claude.json");
    if (claudePluginEnabled()) {
      const byHand = ["mcp", "remove", "--scope", "user", "devcoach"];
      await leaveServerTo(
        "the devcoach plugin",
        {
          in: codeConfig,
          remove: () => removeViaClientCli("claude", byHand) || removeMcpEntry(codeConfig),
          byHand: `claude ${byHand.join(" ")}`,
        },
        o.force,
      );
    } else {
      let msg = installViaClaudeCli("user", o.force);
      if (!msg) {
        msg = installTo(codeConfig, { type: "stdio", env: {}, ...m }, o.force);
        needsRestart = true;
      }
      log(`  MCP server…  ${msg}`);
    }
    if (!o.skipHook) {
      log(`  Hooks…       ${installHook(method, "mcp")}`);
      // beside a plugin the user enabled, no hook was written: nothing new to count twice
      if (!claudePluginEnabled()) noteProjectPlugins();
    }
    await installClaudeCodeSkill(skills, "mcp");
    // Back from the CLI setup: the rule that let the agent run `devcoach api` unasked goes too.
    const dropped = dropApiPermission();
    if (dropped) log(`  Permission…  ${dropped}`);
    else if (o.allowApi)
      log(
        `  Permission…  ${c.yellow("Skipped")} — --allow-api belongs to the CLI setup ` +
          `(${c.bold("devcoach install --transport cli --allow-api")})`,
      );
    log();
  }

  if (doDesktop) {
    log(c.bold("Claude Desktop"));
    const extension = devcoachDesktopExtension();
    if (extension) {
      // A config entry beside the extension, under the same name, stops Desktop from starting either.
      log(
        `  MCP server…  ${c.yellow("Skipped")} — the devcoach extension is installed in Claude Desktop`,
      );
      if (hasDesktopConfigEntry()) {
        for (const line of doubleRegistrationAdvice(claudeDesktopConfigPath()))
          log(`  ${c.red("✗")} ${line}`);
      }
    } else {
      const server = desktopServer(method);
      // dev-coach#268: an entry that starts a plugin's copy is devcoach's own, so it is renewed.
      const force = o.force || desktopStartsPlugin();
      log(`  MCP server…  ${installTo(claudeDesktopConfigPath(), server, force)}`);
      needsRestart = true;
    }
    log();
  } else if (o.claudeDesktop) {
    log(c.bold("Claude Desktop"));
    log(
      `  ${c.yellow("Skipped")} — the CLI setup is for agents with a shell. Claude Desktop's chat ` +
        "has none: it reaches devcoach through an MCP server only " +
        `(${c.bold("devcoach install --claude-desktop --transport mcp")}, or the extension).`,
    );
    log();
  }

  if (o.gemini && geminiSetup === "cli") {
    await installGeminiCli(o, skills);
    log();
  } else if (o.gemini) {
    log(c.bold("Gemini CLI (beta)"));
    const conflict = sharedSkillConflict("mcp", {
      name: "Codex CLI",
      hooksFile: CODEX_HOOKS_JSON,
      inRun: o.codex,
    });
    if (conflict) log(`  ${conflict}`);
    else {
      const byHand = ["mcp", "remove", "-s", "user", "devcoach"];
      if (geminiExtensionActive()) {
        await leaveServerTo(
          "the devcoach Gemini extension",
          {
            in: GEMINI_SETTINGS,
            remove: () => removeViaClientCli("gemini", byHand) || removeMcpEntry(GEMINI_SETTINGS),
            byHand: `gemini ${byHand.join(" ")}`,
          },
          o.force,
        );
      } else {
        const msg =
          installViaClientCli(
            "gemini",
            ["mcp", "add", "-s", "user", "devcoach", m.command, ...m.args],
            o.force ? byHand : null,
          ) || installTo(GEMINI_SETTINGS, m, o.force);
        log(`  MCP server…  ${msg}`);
      }
      if (!o.skipHook) log(`  Hooks…       ${installGeminiHook("mcp")}`);
      await installGeminiSkill(skills, "mcp");
    }
    log();
  }

  if (o.codex && codexSetup === "cli") {
    await installCodexCli(o, skills);
    log();
  } else if (o.codex) {
    log(c.bold("Codex CLI (beta)"));
    const conflict = sharedSkillConflict("mcp", {
      name: "Gemini CLI",
      hooksFile: GEMINI_SETTINGS,
      inRun: o.gemini,
    });
    if (conflict) log(`  ${conflict}`);
    else {
      let msg = installViaClientCli(
        "codex",
        ["mcp", "add", "devcoach", "--", m.command, ...m.args],
        o.force ? ["mcp", "remove", "devcoach"] : null,
      );
      if (!msg) {
        // Codex stores MCP servers in TOML, which devcoach deliberately does not write —
        // hand the user the exact snippet instead of risking their config.
        msg =
          `${c.yellow("Manual step")} — codex CLI not found. Add to ${CODEX_CONFIG_TOML}:\n` +
          `                 [mcp_servers.devcoach]\n` +
          `                 command = "${m.command}"\n` +
          `                 args = [${m.args.map((a) => `"${a}"`).join(", ")}]`;
      }
      log(`  MCP server…  ${msg}`);
      if (!o.skipHook)
        log(`  Hooks…       ${upsertOwnedHooks(CODEX_HOOKS_JSON, desiredCodexHooks("mcp"))}`);
      await installSkillCopy(AGENTS_SKILL_DIR, skills, "mcp");
      log(
        `  ${c.yellow("→")} Codex asks once to trust new hooks — approve devcoach on the next run.`,
      );
    }
    log();
  }

  installCopies();
  if (needsRestart) log(`${c.yellow("→")} Restart Claude Desktop to pick up the new server.\n`);
  log(
    c.dim(
      "Tip: run devcoach backup to export your profile, lessons and settings.\n" +
        "     run devcoach restore <file> to import a backup on a new machine.\n" +
        "     After upgrading devcoach (npm, Homebrew), re-run devcoach install to refresh the skill.",
    ),
  );
}

// ── Doctor ───────────────────────────────────────────────────────────────────

type Reporter = {
  ok: (s: string) => void;
  warn: (s: string) => void;
  bad: (s: string) => void;
};

/** Collect every devcoach hook entry from a JSON hooks file, keyed by event. */
function collectDevcoachHooks(data: HooksFile): OwnedHook[] {
  const ours: OwnedHook[] = [];
  for (const [event, entries] of Object.entries(data.hooks ?? {})) {
    for (const e of entries ?? []) {
      for (const h of e.hooks ?? []) {
        if (isDevcoachHook(h)) ours.push({ event, cmd: h });
      }
    }
  }
  return ours;
}

/** Shared per-command sanity checks (binary exists, npx warning, timeout present). */
function checkHookCommands(r: Reporter, ours: OwnedHook[], fix: string): void {
  for (const { cmd } of ours) {
    const text = hookText(cmd);
    const bin = cmd.args ? cmd.command : (cmd.command.split(" ")[0] ?? "");
    if (isAbsolute(bin) && !existsSync(bin))
      r.bad(`hook command not found: ${bin} — re-run ${c.bold(fix)}`);
    const script = cmd.args?.[0];
    if (script && isAbsolute(script) && !existsSync(script))
      r.bad(`hook script not found: ${script} — re-run ${c.bold(fix)}`);
    if (text.startsWith("npx "))
      r.warn("hook runs via npx — needs the npx cache (or network) on every stop");
    if (platform() === "win32" && !cmd.args && fix === "devcoach install")
      r.warn(
        "shell-form hook on Windows — needs Git Bash (PowerShell refuses npx.ps1); " +
          `re-run ${c.bold(fix)} to switch to the exec form (node.exe + script)`,
      );
    if (cmd.timeout == null) r.warn(`hook entry has no timeout (${text})`);
  }
}

/** An `mcpServers.devcoach` value as `{command, args}`, or null when it is not one. */
function asServerEntry(value: unknown): { command: string; args: string[] } | null {
  const v = value as { command?: unknown; args?: unknown } | null | undefined;
  if (!v || typeof v.command !== "string") return null;
  const args = Array.isArray(v.args)
    ? v.args.filter((a): a is string => typeof a === "string")
    : [];
  return { command: v.command, args };
}

function report(r: Reporter, findings: Finding[]): void {
  for (const f of findings) r[f.level](f.text);
}

type OwnedHook = { event: string; cmd: HookCmd };

/** True when a client's devcoach hooks put it in the CLI setup (any entry carrying the flag). */
const inCliSetup = (ours: OwnedHook[]): boolean =>
  ours.some(({ cmd }) => transportOfHook(cmd) === "cli");

/**
 * What doctor says of any client in the CLI setup: that it is one, whether its hook entries
 * agree, and whether the agent's shell can run `devcoach api`. `fix` is the client's install.
 */
function doctorCliSetup(r: Reporter, ours: OwnedHook[], fix: string): void {
  r.ok("CLI setup: no MCP server, the agent runs `devcoach api` in its shell");
  if (ours.some(({ cmd }) => transportOfHook(cmd) !== "cli"))
    r.warn(
      `the hook entries disagree about the setup (only some carry --transport cli) — run ` +
        `${c.bold(fix)} to rewrite them`,
    );
  report(r, checkShellCommand(findOnPath("devcoach")).findings);
}

/** "both setups are wired": a devcoach MCP server registered beside the CLI setup's hooks. */
const bothWired = (where: string, remedy: string): string =>
  `both setups are wired: a devcoach MCP server is registered too (${where}), so the agent has ` +
  `two ways to reach devcoach — ${remedy}`;

/** The project folders whose own (local-scope) Claude Code config registers a devcoach server. */
function localMcpRegistrations(config: McpConfig): string[] {
  const projects = (config.projects ?? {}) as Record<string, McpConfig | null | undefined>;
  return Object.entries(projects)
    .filter(([, project]) => asServerEntry(project?.mcpServers?.devcoach) !== null)
    .map(([folder]) => folder);
}

/**
 * A devcoach MCP server registered in Claude Code beside a setup that has none: user scope, and
 * each project's own (local) scope. `remedy` is how the user-scope one goes.
 */
function doctorServerBesideCli(r: Reporter, remedy: string): void {
  const config = readJsonFile<McpConfig>(join(homedir(), ".claude.json"));
  if (config.ok && asServerEntry(config.data.mcpServers?.devcoach))
    r.bad(bothWired("user scope, ~/.claude.json", remedy));
  const local = config.ok ? localMcpRegistrations(config.data) : [];
  if (local.length)
    r.bad(
      bothWired(
        `for ${local.length} project${local.length === 1 ? "" : "s"}: ` +
          `${local.slice(0, 3).map(sanitizeLine).join(", ")}${local.length > 3 ? ", …" : ""}`,
        "in each: claude mcp remove --scope local devcoach",
      ),
    );
}

/** Claude Code in the CLI setup: the shell command, a server left beside it, the permission rule. */
function doctorClaudeCodeCli(r: Reporter, ours: OwnedHook[], settings: HooksFile): void {
  doctorCliSetup(r, ours, "devcoach install");
  doctorServerBesideCli(
    r,
    `run ${c.bold("devcoach install")} to remove it (or: claude mcp remove --scope user devcoach)`,
  );
  const rule = apiPermissionIn(settings);
  if (rule) r.ok(`permission rule ${rule}: Claude Code runs \`devcoach api\` without asking`);
  else
    r.warn(
      "no permission rule for `devcoach api`: Claude Code asks before a call made outside the " +
        `skill's turn — add it with ${API_RULE_COMMAND}`,
    );
}

/**
 * Claude Code with the plugin's CLI flavour: it has no server, so one registered beside it is
 * the other setup; and its command has a permission rule of its own name. No `devcoach` need be
 * on the PATH here, so the remedies name Claude Code's own commands.
 */
function doctorCliPlugin(r: Reporter, settings: HooksFile): void {
  doctorServerBesideCli(r, `remove it: ${c.bold("claude mcp remove --scope user devcoach")}`);
  doctorCliPluginRule(r, settings);
}

/** Whether Claude Code may run that plugin's command without asking. */
function doctorCliPluginRule(r: Reporter, settings: HooksFile): void {
  const rule = apiPermissionIn(settings, CLI_PLUGIN_COMMAND);
  if (rule)
    r.ok(`permission rule ${rule}: Claude Code runs \`${CLI_PLUGIN_COMMAND} api\` without asking`);
  else
    r.warn(
      `no permission rule for \`${CLI_PLUGIN_COMMAND} api\`: Claude Code asks before a call made ` +
        `outside the skill's turn, and refuses it where nobody can answer — run ` +
        `${c.bold(`/${CLI_PLUGIN_COMMAND}:setup`)}, which offers ` +
        `"${apiPermissionRule(CLI_PLUGIN_COMMAND)}" for permissions.allow in ` +
        displayPath(CLAUDE_CODE_SETTINGS),
    );
}

/** True when claude_desktop_config.json registers a server named devcoach. */
function hasDesktopConfigEntry(): boolean {
  const read = readJsonFile<McpConfig>(claudeDesktopConfigPath());
  return read.ok && asServerEntry(read.data.mcpServers?.devcoach) !== null;
}

/**
 * Claude Desktop starts devcoach from claude_desktop_config.json with its OWN PATH — which it
 * prints in its log at every start. When the log shows it, the command is resolved on exactly
 * that PATH; the log's last error line is shown as well (`Failed to spawn process: …`).
 */
/**
 * The Claude desktop app hands the servers of its own config to the Code sessions opened in it,
 * beside Claude Code's (its documentation says so, and a session opened there listed every
 * devcoach tool twice: a server named `devcoach` and the plugin's). Nothing is broken by it and
 * nothing is counted twice — the hooks are the plugin's alone — so it is said as a fact, with
 * the one case where the entry can go: the chat is what needs it.
 */
function desktopBesidePlugin(plugins: string[]): string[] {
  const withServer = plugins.filter((id) => !isCliPlugin(id));
  if (!withServer.length) return [];
  return [
    "Code sessions opened in the Claude desktop app load this server beside Claude Code's own " +
      `(${withServer.join(", ")}): devcoach's tools are listed twice there. Replies are still ` +
      "counted once: the hooks are the plugin's alone.",
    "The chat needs this entry. If you only open Code sessions in the app, remove it: " +
      c.bold(`${terminalCommand() ? "devcoach" : "npx -y devcoach"} uninstall --claude-desktop`),
  ];
}

function doctorClaudeDesktop(r: Reporter, codePlugins: string[]): void {
  log(c.bold("\nClaude Desktop"));
  const configPath = claudeDesktopConfigPath();
  const read = readJsonFile<McpConfig>(configPath);
  if (!read.ok) {
    r.bad(`${configPath} is not valid JSON — Claude Desktop cannot read it`);
    return;
  }
  const entry = asServerEntry(read.data.mcpServers?.devcoach);
  const extension = devcoachDesktopExtension();
  if (extension) {
    r.ok(`installed as an extension${extension.version ? ` (devcoach ${extension.version})` : ""}`);
    // The one way to break it: a config entry under the same name beside the extension.
    if (entry) for (const line of doubleRegistrationAdvice(configPath)) r.bad(line);
    if (existsSync(claudeDesktopLogPath())) log(`    log: ${claudeDesktopLogPath()}`);
    return;
  }
  if (!entry) {
    // Not an error: most setups use devcoach from Claude Code only.
    const plugin = servingPlugin();
    const how = plugin
      ? `${c.bold(`/${plugin.id.split("@")[0]}:app connect`)} in Claude Code (it starts the plugin's own devcoach)`
      : c.bold("devcoach install --claude-desktop");
    log(c.dim(`    not registered — add it with ${how}`));
    return;
  }
  r.ok(`registered: ${[entry.command, ...entry.args].join(" ")}`);
  // dev-coach#268
  if (startsPlugin(entry)) {
    const served = pluginServed();
    if (served?.folder) r.ok(`it starts the devcoach of the Claude Code plugin ${served.id}`);
    else if (served)
      r.bad(
        `the Claude Code plugin it starts (${served.id}) is not installed — reinstall ` +
          "the plugin, or remove this entry from the file",
      );
    else
      r.bad(
        `the file it runs is gone (${displayPath(PLUGIN_SERVER)}) — connect devcoach again: ` +
          "/devcoach:app connect in Claude Code, or devcoach install --claude-desktop",
      );
  }
  const logPath = claudeDesktopLogPath();
  const hostLog = existsSync(logPath)
    ? readHostLog(tailOf(logPath))
    : { path: null, lastError: null, lastErrorAt: null, ranSince: false };
  report(
    r,
    checkServerCommand(entry, {
      path: hostLog.path ?? undefined,
      pathSource: hostLog.path ? "Claude Desktop's PATH (from its log)" : "this shell's PATH",
    }),
  );
  if (existsSync(logPath)) {
    log(`    log: ${logPath}`);
    const lastError = describeLastError(hostLog);
    if (lastError) log(`    ${lastError}`);
  }
  for (const line of desktopBesidePlugin(codePlugins)) log(`    ${line}`);
}

/** The last 256 KB of a log — enough for the latest starts, cheap on a years-old file. */
function tailOf(path: string): string {
  try {
    const text = readFileSync(path, "utf8");
    return text.length > 256 * 1024 ? text.slice(-256 * 1024) : text;
  } catch {
    return "";
  }
}

function doctorGemini(r: Reporter): void {
  log(c.bold("\nGemini CLI wiring (beta)"));
  const read = readJsonFile<HooksFile>(GEMINI_SETTINGS);
  const extOn = geminiExtensionActive();
  if (!read.ok) {
    r.bad(`${GEMINI_SETTINGS} is not valid JSON — hooks cannot run`);
    return;
  }
  const ours = collectDevcoachHooks(read.data);
  if (extOn && ours.length) {
    r.bad(
      "devcoach hooks are registered TWICE (extension + settings.json) — interactions are " +
        "double-counted. Uninstall the extension or remove the settings.json entries.",
    );
  } else if (extOn) {
    r.ok("hooks provided by the devcoach Gemini extension");
  } else if (!ours.length) {
    r.warn(`no devcoach hooks in ${GEMINI_SETTINGS} — run ${c.bold("devcoach install --gemini")}`);
  } else {
    if (ours.some((o) => o.event === "AfterAgent")) r.ok("AfterAgent stop hook wired");
    else r.warn(`no AfterAgent stop hook — run ${c.bold("devcoach install --gemini")}`);
    if (ours.some((o) => o.event === "BeforeAgent")) r.ok("BeforeAgent priming hook wired");
    else
      r.warn(
        `no BeforeAgent priming hook — run ${c.bold("devcoach install --gemini")} ` +
          "(lessons land more reliably)",
      );
    checkHookCommands(r, ours, "devcoach install --gemini");
  }
  if (!extOn && inCliSetup(ours)) {
    doctorCliSetup(r, ours, "devcoach install --gemini");
    if (read.data.mcpServers?.devcoach)
      r.bad(bothWired("settings.json", `run ${c.bold("devcoach install --gemini")} to remove it`));
    return;
  }
  if (read.data.mcpServers?.devcoach) r.ok("MCP server registered (settings.json)");
  else
    r.warn(
      "MCP server not found in settings.json — it may be registered elsewhere " +
        `(check with ${c.bold("gemini mcp list")})`,
    );
}

function doctorCodex(r: Reporter): void {
  log(c.bold("\nCodex CLI wiring (beta)"));
  const read = readJsonFile<HooksFile>(CODEX_HOOKS_JSON);
  if (!read.ok) {
    r.bad(`${CODEX_HOOKS_JSON} is not valid JSON — hooks cannot run`);
    return;
  }
  const ours = collectDevcoachHooks(read.data);
  if (!ours.length) {
    r.warn(`no devcoach hooks in ${CODEX_HOOKS_JSON} — run ${c.bold("devcoach install --codex")}`);
  } else {
    if (ours.some((o) => o.event === "Stop")) r.ok("Stop hook wired");
    else r.warn(`no Stop hook — run ${c.bold("devcoach install --codex")}`);
    if (ours.some((o) => o.event === "UserPromptSubmit"))
      r.ok("UserPromptSubmit priming hook wired");
    else
      r.warn(
        `no UserPromptSubmit priming hook — run ${c.bold("devcoach install --codex")} ` +
          "(lessons land more reliably)",
      );
    checkHookCommands(r, ours, "devcoach install --codex");
    r.warn("Codex runs hooks only after you trust them once — check the prompt on the next run");
  }
  // MCP config is TOML — a text scan is enough for a read-only diagnosis.
  if (inCliSetup(ours)) {
    doctorCliSetup(r, ours, "devcoach install --codex");
    if (codexTomlHasServer())
      r.bad(
        bothWired(
          "config.toml",
          `remove it: codex mcp remove devcoach (or delete the [mcp_servers.devcoach] table)`,
        ),
      );
    return;
  }
  if (codexTomlHasServer()) r.ok("MCP server registered (config.toml)");
  else
    r.warn(
      "MCP server not found in config.toml — it may be registered elsewhere " +
        `(check with ${c.bold("codex mcp list")})`,
    );
}

const CLAUDE_INSTALLED_PLUGINS = join(homedir(), ".claude", "plugins", "installed_plugins.json");

interface PluginInstall {
  scope?: unknown;
  installPath?: unknown;
  version?: unknown;
}

/** Where Claude Code installed an enabled plugin: its installed_plugins.json record, user scope first. */
function installedPlugin(id: string): PluginInstall | undefined {
  const read = readJsonFile<{ plugins?: Record<string, unknown> }>(CLAUDE_INSTALLED_PLUGINS);
  const record = read.ok ? read.data.plugins?.[id] : undefined;
  const installs = (Array.isArray(record) ? record : [record]) as (PluginInstall | undefined)[];
  return installs.find((i) => i?.scope === "user") ?? installs[0];
}

/**
 * The plugin's CLI flavour, told from the folder Claude Code installed: its bundle runs the hooks
 * as commands and answers `devcoach-cli api`, the command in its bin/ folder. No server to start.
 */
function doctorCliPluginWiring(r: Reporter, named: string, path: unknown): void {
  const setup = `no MCP server, the agent runs \`${CLI_PLUGIN_COMMAND} api\` in its shell`;
  if (typeof path !== "string") {
    r.ok(`hooks provided by the devcoach CLI plugin (${named}): ${setup}`);
  } else if (!existsSync(join(path, "dist", "bin.js"))) {
    r.bad(
      `${named} has no devcoach bundle in ${displayPath(path)} (dist/bin.js) — its hooks and ` +
        `its command cannot run. Reinstall the plugin (${c.bold("/plugin")}).`,
    );
  } else if (!existsSync(join(path, "bin", CLI_PLUGIN_COMMAND))) {
    r.bad(
      `${named} has no bin/${CLI_PLUGIN_COMMAND} in ${displayPath(path)} — the agent's shell ` +
        `cannot find the command its skill names. Reinstall the plugin (${c.bold("/plugin")}).`,
    );
  } else {
    r.ok(`${named}: its own bundle runs the hooks as commands; ${setup}`);
  }
}

/**
 * How an enabled devcoach plugin is wired, told from the folder Claude Code installed: its own
 * bundle started directly with the hooks as calls on that server (3.0 and later), or the
 * launcher of the plugins before it, which installed devcoach from npm on first use.
 */
function doctorPluginWiring(
  r: Reporter,
  plugins: string[],
  fromPlugin: boolean,
  fromCliPlugin: boolean,
): void {
  if (!plugins.length) {
    // No enabled plugin in settings.json, yet this code runs from a plugin's folder: a session
    // started with --plugin-dir, or a Claude Code configuration kept somewhere else.
    if (fromCliPlugin)
      r.ok(
        "hooks provided by this plugin: commands on its own bundle, and no MCP server " +
          `(the agent runs \`${CLI_PLUGIN_COMMAND} api\` in its shell)`,
      );
    else if (fromPlugin)
      r.ok("hooks provided by this plugin: calls on its own MCP server (mcp_tool)");
    return;
  }
  for (const id of plugins) {
    const version = installedPluginVersion(id);
    pluginWiring(r, id, version, installedPlugin(id)?.installPath);
  }
}

/** What one enabled plugin runs, told from the folder Claude Code installed it in. */
function pluginWiring(r: Reporter, id: string, version: string | null, path: unknown): void {
  const named = `${id}${version ? ` ${version}` : ""}`;
  if (isCliPlugin(id)) {
    doctorCliPluginWiring(r, named, path);
  } else if (typeof path !== "string") {
    r.ok(`hooks provided by the devcoach plugin (${named})`);
  } else if (existsSync(join(path, "dist", "bin.js"))) {
    r.ok(
      `${named}: its own bundle is the server, and its hooks are calls on that server (mcp_tool)`,
    );
  } else if (existsSync(join(path, "scripts", "launch.mjs"))) {
    r.warn(
      `${named} starts devcoach through a launcher that installs it from npm on first use — ` +
        `update the plugin (${c.bold("/plugin")}): newer ones run their own bundle`,
    );
  } else {
    r.bad(
      `${named} has no devcoach bundle in ${displayPath(path)} (dist/bin.js) — its server ` +
        `cannot start. Reinstall the plugin (${c.bold("/plugin")}).`,
    );
  }
}

/**
 * Plugins enabled for a project only, with nothing set up for the user: a setup that works, in
 * those projects. Said as it is, instead of "no devcoach hooks — run devcoach install", which
 * would wire the user's Claude Code beside the plugin and count every interaction twice there.
 */
function doctorProjectPlugins(r: Reporter, elsewhere: ProjectPlugin[]): void {
  for (const [id, inProjects] of byPlugin(elsewhere)) {
    const first = inProjects[0];
    pluginWiring(r, id, pluginVersionAt(first?.installPath, first?.version), first?.installPath);
    log(
      `    enabled for ${projectCount(inProjects)} only (${foldersOf(inProjects)}): lessons come ` +
        `there. For every project, enable it for the user (${c.bold("/plugin")}).`,
    );
  }
}

/**
 * Plugins enabled for a project beside what the user's settings already run everywhere (`beside`):
 * in those projects both sets of hooks fire. `remedy` is what to do about it.
 */
function doctorProjectPluginsBeside(
  r: Reporter,
  elsewhere: ProjectPlugin[],
  beside: string,
  remedy: string,
): void {
  for (const [id, inProjects] of byPlugin(elsewhere))
    r.bad(
      `${id} is also enabled for ${projectCount(inProjects)} (${foldersOf(inProjects)}) — there ` +
        `its hooks fire beside ${beside}, and interactions are double-counted. ${remedy}`,
    );
}

/**
 * The version of an enabled Claude Code plugin, read from where Claude Code installed it: the
 * `installPath` its installed_plugins.json records (user scope first), then that record. Only
 * that folder is read — the older versions Claude Code keeps in its cache are not devcoach's.
 */
function installedPluginVersion(id: string): string | null {
  const install = installedPlugin(id);
  return pluginVersionAt(install?.installPath, install?.version);
}

/** A plugin's version: its manifest in the folder it is installed in, else what was recorded. */
function pluginVersionAt(installPath: unknown, recorded: unknown): string | null {
  if (typeof installPath !== "string") return null;
  const manifest = readJsonFile<{ version?: unknown }>(
    join(installPath, ".claude-plugin", "plugin.json"),
  );
  const version = (manifest.ok ? manifest.data.version : undefined) ?? recorded;
  return typeof version === "string" ? sanitizeLine(version) : null;
}

function geminiExtensionVersion(): string | null {
  const read = readJsonFile<{ version?: unknown }>(GEMINI_EXTENSION_MANIFEST);
  return read.ok && typeof read.data.version === "string" ? sanitizeLine(read.data.version) : null;
}

/** One line of doctor's Skills section: a ✓, a →, or plain information; `details` go under it. */
interface SkillLine {
  mark: "ok" | "warn" | "info";
  text: string;
  details?: string[];
}

/**
 * A copy devcoach manages, read against the skill of the setup its client is wired with; null
 * when there is nothing to say (missing, its client not wired).
 */
function copyLine(
  dir: string,
  transport: Transport,
  fix: string,
  wired: boolean,
): SkillLine | null {
  const shown = displayPath(dir);
  const copy = inspectSkillCopy(dir, shippedFor(transport));
  if (copy.state === "outdated" && writtenForOtherSetup(dir, transport)) {
    return {
      mark: "warn",
      text:
        `${shown}: written for the ${SETUP_NAME[otherTransport(transport)]} setup, and its client ` +
        `is wired for the ${SETUP_NAME[transport]} one — run ${c.bold(fix)}`,
    };
  }
  switch (copy.state) {
    case "missing":
      return wired ? { mark: "warn", text: `${shown}: not installed — run ${c.bold(fix)}` } : null;
    case "current":
      return { mark: "ok", text: `${shown}: up to date${writtenBy(copy.stamp)}` };
    case "unmanaged":
      return {
        mark: "info",
        text: `${shown}: ${linkNote(dir, copy)} — not managed by devcoach, left as it is`,
      };
    case "outdated":
      return {
        mark: "warn",
        text: `${shown}: out of date${writtenBy(copy.stamp)} — run ${c.bold(fix)}`,
        details: differences(copy),
      };
  }
}

/** Gemini CLI and Codex CLI wired for different setups: their one skill copy suits one of them. */
function sharedSkillDisagreement(): SkillLine | null {
  const gemini = wiredTransport(GEMINI_SETTINGS);
  const codex = wiredTransport(CODEX_HOOKS_JSON);
  if (gemini === null || codex === null || gemini === codex) return null;
  return {
    mark: "warn",
    text:
      `Gemini CLI is wired for the ${SETUP_NAME[gemini]} setup and Codex CLI for the ` +
      `${SETUP_NAME[codex]} one, and both read ${displayPath(AGENTS_SKILL_DIR)} — run ` +
      c.bold(`devcoach install --gemini --codex --transport ${gemini}`),
  };
}

/** The Claude Code copy beside an enabled devcoach plugin: Claude Code loads both skills. */
function secondSkillLine(
  copy: Exclude<SkillCopy, { state: "missing" }>,
  plugins: string[],
): SkillLine {
  const theirs = [...new Set(plugins.map((id) => `${pluginNameOf(id)}:devcoach`))].join(" and ");
  const shown = displayPath(CLAUDE_CODE_SKILL_DIR);
  const remedy =
    copy.state === "unmanaged"
      ? `${linkNote(CLAUDE_CODE_SKILL_DIR, copy)}: remove the link`
      : `delete that folder (with devcoach on the PATH, ${c.bold("devcoach install --claude-code")} removes it)`;
  return {
    mark: "warn",
    text:
      `two devcoach skills in Claude Code: devcoach from ${shown}` +
      `${copy.state === "unmanaged" ? "" : writtenBy(copy.stamp)} and ${theirs} from the ` +
      `plugin — ${remedy}`,
  };
}

/**
 * Every skill copy devcoach manages, told by its content, then the bundled skills devcoach can
 * see but does not manage (the plugin's, the Gemini extension's). Read-only, like all of doctor.
 */
function doctorSkills(r: Reporter, plugins: string[], elsewhere: ProjectPlugin[]): void {
  log(c.bold("\nSkills"));
  const claude = inspectSkillCopy(CLAUDE_CODE_SKILL_DIR);
  const lines: (SkillLine | null)[] = [
    plugins.length && claude.state !== "missing"
      ? secondSkillLine(claude, plugins)
      : copyLine(
          CLAUDE_CODE_SKILL_DIR,
          wiredTransport(CLAUDE_CODE_SETTINGS) ?? DEFAULT_TRANSPORT,
          "devcoach install",
          hasDevcoachHooks(CLAUDE_CODE_SETTINGS, "Stop"),
        ),
    sharedSkillDisagreement(),
    copyLine(AGENTS_SKILL_DIR, agentsTransport(), agentsSkillFix(), agentsSkillWired()),
    ...plugins.map((plugin): SkillLine => {
      const version = installedPluginVersion(plugin);
      return {
        mark: "info",
        text: `${pluginNameOf(plugin)}:devcoach — the plugin's skill (${plugin}${version ? ` ${version}` : ""}), updated with the plugin`,
      };
    }),
    // a plugin a project enables brings its skill to that project, and to no other
    ...byPlugin(elsewhere).map(([plugin, inProjects]): SkillLine => {
      const version = pluginVersionAt(inProjects[0]?.installPath, inProjects[0]?.version);
      return {
        mark: "info",
        text:
          `${pluginNameOf(plugin)}:devcoach — the plugin's skill (${plugin}${version ? ` ${version}` : ""}), ` +
          `in ${foldersOf(inProjects)}, updated with the plugin`,
      };
    }),
  ];
  if (geminiExtensionActive()) {
    const version = geminiExtensionVersion();
    lines.push({
      mark: "info",
      text: `devcoach — the Gemini extension's skill${version ? ` (${version})` : ""}, updated with the extension`,
    });
  }
  const said = lines.filter((line): line is SkillLine => line !== null);
  if (!said.length)
    said.push({
      mark: "info",
      text: c.dim("none installed — devcoach install adds one with the hooks"),
    });
  for (const { mark, text, details } of said) {
    if (mark === "info") log(`    ${text}`);
    else r[mark](text);
    for (const detail of details ?? []) log(`      ${detail}`);
  }
}

/** True when devcoach is set up in an agent that is not Claude Code. */
function wiredInAnotherAgent(): boolean {
  return (
    hasDevcoachHooks(GEMINI_SETTINGS, "AfterAgent") ||
    geminiExtensionActive() ||
    hasDevcoachHooks(CODEX_HOOKS_JSON, "Stop") ||
    hasDesktopConfigEntry() ||
    devcoachDesktopExtension() !== null
  );
}

/**
 * The `devcoach` a terminal runs. npx puts the folder of the copy it fetched first on the PATH of
 * what it runs, so inside `npx devcoach install` the first hit is that temporary copy: the
 * lookup leaves those folders out, as a terminal does not have them.
 */
function terminalCommand(): string | null {
  const separator = process.platform === "win32" ? ";" : ":";
  const path = (process.env.PATH ?? "")
    .split(separator)
    .filter((dir) => classifyPath(dir).channel !== "npx")
    .join(separator);
  return resolveCommand("devcoach", { path });
}

/**
 * Every copy of devcoach this computer starts: the command on the PATH, the enabled Claude Code
 * plugins, a server entry in Claude Code or Claude Desktop, the Claude Desktop and Gemini
 * extensions, and the copy that runs now (left out when nothing else starts it and it is no
 * installed copy: npx's temporary one, a source checkout).
 */
function copiesHere(runtime: RuntimeInfo): Copy[] {
  const found: Found[] = [];
  const installed = !runtime.where.ephemeral && runtime.where.channel !== "source";
  found.push({ use: "", file: runtime.entry, version: VERSION, current: true, installed });
  const onPath = terminalCommand();
  if (onPath) found.push({ use: "the `devcoach` command", file: onPath });
  const settings = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  for (const id of settings.ok ? enabledDevcoachPlugins(settings.data) : []) {
    const path = installedPlugin(id)?.installPath;
    if (typeof path === "string")
      found.push({
        use: `Claude Code plugin ${id}`,
        file: path,
        version: installedPluginVersion(id),
      });
  }
  for (const plugin of projectOnlyPlugins(settings.ok ? enabledDevcoachPlugins(settings.data) : []))
    if (plugin.installPath)
      found.push({
        use: `Claude Code plugin ${plugin.id} in ${displayPath(sanitizeLine(plugin.folder))}`,
        file: plugin.installPath,
        version: pluginVersionAt(plugin.installPath, plugin.version),
      });
  const codeConfig = readJsonFile<McpConfig>(join(homedir(), ".claude.json"));
  const desktopConfig = readJsonFile<McpConfig>(claudeDesktopConfigPath());
  const entries: [string, unknown][] = [
    ["Claude Code server entry", codeConfig.ok ? codeConfig.data.mcpServers?.devcoach : null],
    ["Claude Desktop entry", desktopConfig.ok ? desktopConfig.data.mcpServers?.devcoach : null],
  ];
  for (const [use, value] of entries) {
    const entry = asServerEntry(value);
    // dev-coach#268: an entry that starts a plugin's copy names no package of its own.
    const served = entry && startsPlugin(entry) ? pluginServed()?.folder : null;
    if (served) found.push({ use, file: served, version: pluginVersionAt(served, null) });
    const target = entry && !startsPlugin(entry) ? entryTarget(entry, resolveCommand) : null;
    if (target) found.push({ use, ...target });
  }
  const extension = devcoachDesktopExtension();
  if (extension)
    found.push({
      use: "Claude Desktop extension",
      file: extension.dir,
      version: extension.version,
    });
  if (geminiExtensionActive())
    found.push({
      use: "Gemini CLI extension",
      file: dirname(GEMINI_EXTENSION_MANIFEST),
      version: geminiExtensionVersion(),
    });
  return copiesOf(found);
}

const COPIES_HEADING = "Copies of devcoach on this computer";

/**
 * Doctor's list of the copies, when there is more than one. Several copies are a normal setup;
 * what the list adds is their versions, and one note when they are not the same.
 */
function doctorCopies(r: Reporter, runtime: RuntimeInfo): void {
  const { rows, findings } = copiesReport(copiesHere(runtime), db.DEVCOACH_DIR);
  if (!rows.length) return;
  log(c.bold(`\n${COPIES_HEADING}`));
  for (const row of rows) log(`    ${row}`);
  report(r, findings);
}

/**
 * The end of an install: the copies as the install leaves them, so the command it has just
 * written into an agent stands beside what the other agents run. It writes the `devcoach` of the
 * PATH, which can be an older one than a plugin or an extension, and said nothing of it.
 */
function installCopies(): void {
  const copies = copiesHere(describeRuntime());
  const { rows, findings } = copiesReport(copies, db.DEVCOACH_DIR, "install");
  if (!rows.length) return;
  log(c.bold(COPIES_HEADING));
  for (const row of rows) log(`  ${row}`);
  for (const finding of findings) log(`  ${FINDING_MARK[finding.level]} ${finding.text}`);
  log();
}

/**
 * Read-only diagnosis of the devcoach ⇄ agent wiring (Claude Code always; Gemini CLI
 * and Codex CLI when their config dirs exist), ending with a verdict on whether the
 * next eligible stop would cue a lesson and why. Always exits 0 — doctor reports
 * problems, it never is one.
 */
export function cmdDoctor(): void {
  const r: Reporter = {
    ok: (s: string): void => log(`  ${c.green("✓")} ${s}`),
    warn: (s: string): void => log(`  ${c.yellow("→")} ${s}`),
    bad: (s: string): void => log(`  ${c.red("✗")} ${s}`),
  };
  const { ok, warn, bad } = r;

  log(`\n${c.bold("devcoach doctor")} ${c.dim(`v${VERSION}`)}\n`);

  log(c.bold("Environment"));
  const runtime = describeRuntime();
  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
  if (nodeMajor >= 24) ok(`Node ${process.versions.node} via ${runtime.nodeManager} (≥ 24)`);
  else bad(`Node ${process.versions.node} — devcoach needs Node ≥ 24 (embedded node:sqlite)`);
  ok(`this devcoach: ${describeWhere(runtime.where)} (${runtime.entry})`);
  doctorCopies(r, runtime);

  log(c.bold("\nClaude Code wiring"));
  const read = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
  if (!read.ok) {
    bad(`${CLAUDE_CODE_SETTINGS} is not valid JSON — hooks cannot run`);
  } else {
    // The plugin is on when settings.json enables one, or when this very code runs from a
    // plugin's folder (a --plugin-dir session, a configuration kept outside ~/.claude).
    const fromPlugin = runtime.where.channel === "claude-plugin";
    // …and that plugin is the flavour with no server when it carries that flavour's command.
    const fromCliPlugin = fromPlugin && existsSync(join(runtime.entry, "bin", CLI_PLUGIN_COMMAND));
    const pluginOn = pluginHooksActive(read.data) || fromPlugin;
    const ours = collectDevcoachHooks(read.data);
    const plugins = enabledDevcoachPlugins(read.data);
    // Only the CLI flavour is on: no server is expected, and one registered is the other setup.
    const cliPluginOnly = plugins.length ? plugins.every(isCliPlugin) : fromCliPlugin;
    // The plugin this code runs from can be one the user's settings do not name: enabled for a
    // project, or for one session. Beside the plugin with the server it is the second setup.
    const cliPluginBeside = fromCliPlugin && plugins.length > 0 && !plugins.some(isCliPlugin);
    const mcpRead = readJsonFile<McpConfig>(join(homedir(), ".claude.json"));
    const codeEntry = mcpRead.ok ? asServerEntry(mcpRead.data.mcpServers?.devcoach) : null;
    // A plugin a project turns on by itself: Claude Code runs it there, whatever the user has.
    const elsewhere = projectOnlyPlugins(plugins);
    const notInClaudeCode =
      !pluginOn && !ours.length && !codeEntry && !elsewhere.length && wiredInAnotherAgent();
    if (plugins.length > 1) {
      // Release + beta channel both on, or both flavours: each ships the pacing hooks, so every
      // stop counts twice — and with both flavours the agent is also told two ways to call.
      const bothFlavours = plugins.some(isCliPlugin) && !plugins.every(isCliPlugin);
      bad(
        `${plugins.length} devcoach plugins enabled (${plugins.join(", ")}) — their hooks fire ` +
          "twice and interactions are double-counted. " +
          (bothFlavours
            ? "They are the two setups at once (one starts an MCP server, the other has the " +
              "agent run commands), so the agent is told two ways to reach devcoach. "
            : "") +
          "Keep one enabled (/plugin).",
      );
    }
    if (cliPluginBeside)
      bad(
        `the ${CLI_PLUGIN_COMMAND} plugin runs here beside ${plugins.join(", ")} — both sets of hooks ` +
          "fire, and the agent is told two ways to reach devcoach. Keep one enabled (/plugin).",
      );
    if (pluginOn && ours.length) {
      bad(
        "devcoach hooks are registered TWICE (plugin + settings.json) — interactions are " +
          `double-counted. Keep the plugin and run ${c.bold("devcoach uninstall --claude-code")}: it ` +
          `removes the ${ours.length} devcoach ${ours.length === 1 ? "entry" : "entries"} under "hooks" in ` +
          `${displayPath(CLAUDE_CODE_SETTINGS)} (${[...new Set(ours.map((o) => o.event))].join(", ")}) ` +
          "and leaves the plugin alone. Or disable the plugin.",
      );
      doctorPluginWiring(r, plugins, fromPlugin, fromCliPlugin);
    } else if (pluginOn) {
      doctorPluginWiring(r, plugins, fromPlugin, fromCliPlugin);
    } else if (!ours.length && elsewhere.length) {
      doctorProjectPlugins(r, elsewhere);
    } else if (!ours.length) {
      // Someone who works in another agent has nothing to fix here.
      if (notInClaudeCode)
        log(
          c.dim(
            "    not set up here. If you use Claude Code, install the devcoach plugin, or run ",
          ) + c.bold("devcoach install --claude-code"),
        );
      else bad(`no devcoach hooks in ${CLAUDE_CODE_SETTINGS} — run ${c.bold("devcoach install")}`);
    } else {
      const legacy = ours.filter(({ cmd }) => /onboard-hook|lesson-ready/.test(hookText(cmd)));
      const stopCount = ours.filter((o) => o.event === "Stop").length;
      if (legacy.length)
        warn(
          `legacy two-entry Stop layout — run ${c.bold("devcoach install")} to merge into one ` +
            "stop-hook entry (fewer spawns per stop)",
        );
      else if (stopCount > 1)
        warn(
          `${stopCount} devcoach Stop entries — interactions are counted ${stopCount}× per stop; ` +
            `run ${c.bold("devcoach install")} to keep only the current one`,
        );
      else ok(`Stop hook wired (${stopCount} entry)`);
      if (!ours.some((o) => o.event === "UserPromptSubmit"))
        warn(
          `no UserPromptSubmit priming hook — run ${c.bold("devcoach install")} to add it ` +
            "(lessons land more reliably)",
        );
      else ok("UserPromptSubmit priming hook wired");
      checkHookCommands(r, ours, "devcoach install");
    }

    if (elsewhere.length && pluginOn)
      doctorProjectPluginsBeside(
        r,
        elsewhere,
        plugins.length ? plugins.join(", ") : "the plugin that runs here",
        `Keep one enabled there (${c.bold("/plugin")}).`,
      );
    else if (elsewhere.length && ours.length)
      doctorProjectPluginsBeside(
        r,
        elsewhere,
        `the devcoach hooks in ${displayPath(CLAUDE_CODE_SETTINGS)}`,
        `Enable it for the user and run ${c.bold("devcoach uninstall --claude-code")}, or ` +
          `disable it there (${c.bold("/plugin")}).`,
      );

    if (pluginOn && cliPluginOnly) {
      doctorCliPlugin(r, read.data);
    } else if (codeEntry && pluginOn) {
      // The plugin brings its own server: a plain entry beside it is a second devcoach, and
      // the model is offered every tool twice.
      bad(
        `devcoach is registered TWICE as an MCP server (the plugin's own + "devcoach" in ` +
          `~/.claude.json) — every tool is offered twice. Remove the entry: ${c.bold("claude mcp remove devcoach")}`,
      );
    } else if (!pluginOn && inCliSetup(ours)) {
      doctorClaudeCodeCli(r, ours, read.data);
    } else if (codeEntry) {
      ok("MCP server registered (user scope)");
      report(r, checkServerCommand(codeEntry, { pathSource: "this shell's PATH" }));
    } else if (!pluginOn && !notInClaudeCode && !elsewhere.length)
      warn(
        "MCP server not found in ~/.claude.json — it may be registered elsewhere " +
          `(check with ${c.bold("claude mcp get devcoach")})`,
      );
    if (cliPluginBeside) doctorCliPluginRule(r, read.data);
  }

  const userPlugins = read.ok ? enabledDevcoachPlugins(read.data) : [];
  if (existsSync(claudeDesktopConfigPath()) || devcoachDesktopExtension())
    doctorClaudeDesktop(r, userPlugins);

  // The beta targets appear only when their config dir exists — a Claude-only setup
  // keeps the exact pre-0.10 doctor output.
  if (existsSync(GEMINI_DIR)) doctorGemini(r);
  if (existsSync(CODEX_DIR)) doctorCodex(r);
  doctorSkills(r, userPlugins, projectOnlyPlugins(userPlugins));

  log(c.bold("\nDatabase & pacing"));
  if (!existsSync(db.DB_PATH)) {
    warn(`no database yet (${db.DB_PATH}) — onboarding runs on the first technical task`);
    log();
    return;
  }
  try {
    db.withConnection((conn) => {
      ok(`database opens (${db.DB_PATH})`);
      const compat = db.compatOf(conn);
      if (compat) {
        bad(db.readOnlyMessage(compat));
        log(
          `    this build is READ-ONLY on it: hooks cannot count interactions, lessons cannot be ` +
            `saved — update this install (brew upgrade devcoach / npm, or the plugin) or run the newer channel`,
        );
      } else {
        const meta = db.getSchemaMeta(conn);
        ok(
          `schema v${db.SCHEMA_VERSION}` +
            (meta.upgradedBy ? `, last upgraded by devcoach ${meta.upgradedBy}` : ""),
        );
      }
      if (db.isOnboardingComplete(conn).knowledge_ready) ok("onboarding complete");
      else warn("onboarding not complete — the next stop cues it");
      const settings = db.getSettings(conn);
      log(
        `    settings: max_per_day=${settings.max_per_day} · min_gap_minutes=${settings.min_gap_minutes} · ` +
          `nudge_every=${settings.nudge_every} · nudge_scope=${settings.nudge_scope}`,
      );
      const sessions = db.listNudgeSessions(conn);
      const total = sessions.reduce((sum, s) => sum + s.interactions, 0);
      log(
        `    pacing: ${sessions.length} session(s) counted, ${total} interaction(s) total` +
          (sessions[0]
            ? ` — latest ${sessions[0].session_id.slice(0, 8)}… at ${sessions[0].interactions}`
            : ""),
      );
      const cue = db.getCueState(conn);
      if (cue.pending) {
        const armedFor = settings.nudge_scope === "session" ? " for the session it asked" : "";
        const since = cue.last_cue_at ? ` since ${localDateTime(cue.last_cue_at)}` : "";
        warn(`a cue is pending${since} (retry threshold armed${armedFor})`);
      } else if (cue.last_skip_reason)
        log(`    last skip: "${sanitizeLine(cue.last_skip_reason)}"`);
      const rate = coach.checkRateLimit(conn);
      if (rate.allowed) ok("rate limit: allowed");
      else warn(`rate limit: ${rate.reason}`);

      log(c.bold("\nVerdict"));
      const verdict = coach.explainCue(conn, sessions[0]?.session_id ?? null);
      if (verdict.wouldCue) ok("the next eligible stop WOULD cue a lesson");
      else warn("the next eligible stop would NOT cue a lesson:");
      for (const reason of verdict.reasons) log(`      · ${reason}`);
    });
  } catch (err) {
    bad(`database check failed: ${err}`);
  }
  log();
}

/**
 * `devcoach doctor` as the command and `get_diagnostics` run it: `cmdDoctor`'s report, with the
 * home folder written short on every line. The report is read beyond the terminal — pasted into
 * an issue, handed to the agent's model when the agent makes the diagnosis — and the home folder
 * carries the user's name. Done on the way out, so it holds whatever wrote the line (a path, a
 * command, an error quoted from a log) and for the lines added later.
 */
export function runDoctor(): void {
  const out = write;
  write = (line) => out(shortenHome(line));
  try {
    cmdDoctor();
  } finally {
    write = out;
  }
}

/**
 * The doctor's lines as it would print them, kept instead of printed: the same run, for a caller
 * that is not a terminal (the get_diagnostics operation, through `cli/diagnostics.ts`).
 */
export function doctorLines(): string[] {
  const lines: string[] = [];
  const toConsole = write;
  write = (line) => lines.push(...line.split("\n"));
  try {
    runDoctor();
  } finally {
    write = toConsole;
  }
  return lines;
}

// ── Uninstall ────────────────────────────────────────────────────────────────
// The exact inverse of `install`: every devcoach-owned entry (MCP registration, hook
// entries, skill dirs) is removed from each client, user content is never touched, and
// the coaching data survives unless --data is given. Homebrew formulae have no uninstall
// hook, so `brew uninstall` cannot run this — the formula's caveats point here instead.

/** Remove `mcpServers.devcoach` from a JSON config file; other keys are untouched. */
function removeMcpEntry(path: string): string {
  if (!existsSync(path)) return `${c.yellow("Not registered")} (${path} does not exist)`;
  const read = readJsonFile<McpConfig>(path);
  if (!read.ok) return read.error;
  const servers = read.data.mcpServers;
  if (!servers?.devcoach) return `${c.yellow("Not registered")} in ${path}`;
  delete servers.devcoach;
  writeFileSync(path, `${JSON.stringify(read.data, null, 2)}\n`);
  return `${c.green("✓")} Removed from ${path}`;
}

/** Unregister through a client's own CLI; "" when the binary is not on PATH (caller falls back). */
function removeViaClientCli(bin: string, removeArgs: string[]): string {
  const res = runClientCli(bin, removeArgs);
  if (!res) return "";
  const combined = `${res.stderr ?? ""}${res.stdout ?? ""}`.toLowerCase();
  if (res.status === 0) return `${c.green("✓")} Removed via \`${bin} mcp remove\``;
  if (/not found|no .*server|does not exist|no such/.test(combined)) {
    return `${c.yellow("Not registered")} in ${bin}`;
  }
  return `${c.red(`${bin} mcp remove failed:`)} ${(res.stderr || res.stdout || "").trim()}`;
}

/** Drop every devcoach-owned hook entry from a client's JSON hooks file; user hooks stay. */
function removeOwnedHooks(path: string): string {
  if (!existsSync(path)) return `${c.yellow("No hooks")} (${path} does not exist)`;
  const read = readJsonFile<HooksFile>(path);
  if (!read.ok) return read.error;
  const hooks = read.data.hooks ?? {};
  const cleared: string[] = [];
  for (const [event, list] of Object.entries(hooks)) {
    if (!list) continue;
    const kept = list.filter((e) => !(e.hooks ?? []).some((h) => isDevcoachHook(h)));
    if (kept.length === list.length) continue;
    cleared.push(event);
    if (kept.length) hooks[event] = kept;
    else delete hooks[event];
  }
  if (cleared.length === 0) return `${c.yellow("No devcoach hooks")} in ${path}`;
  if (Object.keys(hooks).length === 0) delete read.data.hooks;
  writeFileSync(path, `${JSON.stringify(read.data, null, 2)}\n`);
  return `${c.green("✓")} Hooks removed from ${path} (${cleared.join(" + ")})`;
}

/** Delete a skill copy devcoach writes, whole; a symbolic link goes itself, never its target. */
function removeSkillDir(dir: string): string {
  const removed = removeSkillCopy(dir);
  if (!removed) return `${c.yellow("Not installed")} (${displayPath(dir)})`;
  const note = removed === "link" ? " (a link: what it points to is left as it is)" : "";
  return `${c.green("✓")} Removed ${displayPath(dir)}${note}`;
}

export interface UninstallOpts {
  claudeCode: boolean;
  claudeDesktop: boolean;
  gemini: boolean;
  codex: boolean;
  all: boolean;
  data: boolean;
  yes: boolean;
}

async function confirmDeleteData(yes: boolean): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    log(
      `${c.yellow("→")} Not a terminal — pass --yes to delete ${db.DEVCOACH_DIR} without a prompt.`,
    );
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await ask(
      rl,
      `Delete ${db.DEVCOACH_DIR} — every lesson, your profile and the notebook? [y/N] `,
    );
    return /^y(es)?$/i.test(answer.trim());
  } catch (err) {
    return orCancelled(err, "Cancelled: your lessons, profile and notebook were not deleted.");
  } finally {
    rl.close();
  }
}

export async function cmdUninstall(o: UninstallOpts): Promise<void> {
  // Bare `devcoach uninstall` mirrors bare `install`: the Claude pair. --all covers every client.
  const anyExplicit = o.claudeCode || o.claudeDesktop || o.gemini || o.codex;
  const doCode = o.all || o.claudeCode || !anyExplicit;
  // dev-coach#268: with the data goes the file that entry runs, so the entry goes too.
  const doDesktop = o.all || o.claudeDesktop || !anyExplicit || (o.data && desktopStartsPlugin());
  const doGemini = o.all || o.gemini;
  const doCodex = o.all || o.codex;

  log(c.bold("Removing devcoach from your agents"));
  log();

  if (doCode) {
    log(c.bold("Claude Code"));
    const settings = readJsonFile<HooksFile>(CLAUDE_CODE_SETTINGS);
    const plugins = settings.ok ? enabledDevcoachPlugins(settings.data) : [];
    if (plugins.length) {
      // What a plugin brought leaves with the plugin: name it as Claude Code knows it.
      const names = [...new Set(plugins.map(pluginNameOf))];
      const brought = plugins.every(isCliPlugin)
        ? "hooks and skill"
        : "hooks, skill and MCP server";
      log(
        `  ${c.yellow("→")} The devcoach plugin is enabled — its ${brought} go away with ` +
          `${names.map((name) => `/plugin uninstall ${name}`).join(" and ")}; only user-level entries are removed here.`,
      );
    }
    let msg = removeViaClientCli("claude", ["mcp", "remove", "--scope", "user", "devcoach"]);
    if (!msg) msg = removeMcpEntry(join(homedir(), ".claude.json"));
    log(`  MCP server…  ${msg}`);
    log(`  Hooks…       ${removeOwnedHooks(CLAUDE_CODE_SETTINGS)}`);
    log(`  Skill…       ${removeSkillDir(CLAUDE_CODE_SKILL_DIR)}`);
    // The CLI setup's rules, when devcoach added them: what let the agent run `… api` unasked.
    for (const command of ["devcoach", CLI_PLUGIN_COMMAND]) {
      const dropped = dropApiPermission(command);
      if (dropped) log(`  Permission…  ${dropped}`);
    }
    log();
  }

  if (doDesktop) {
    log(c.bold("Claude Desktop"));
    log(`  MCP server…  ${removeMcpEntry(claudeDesktopConfigPath())}`);
    // dev-coach#268: a config that could not be read may still have the entry that runs the file
    if (readJsonFile<McpConfig>(claudeDesktopConfigPath()).ok) removePluginServer();
    log(`  ${c.yellow("→")} Restart Claude Desktop to drop the server.`);
    log();
  }

  if (doGemini) {
    log(c.bold("Gemini CLI (beta)"));
    let msg = removeViaClientCli("gemini", ["mcp", "remove", "-s", "user", "devcoach"]);
    if (!msg) msg = removeMcpEntry(GEMINI_SETTINGS);
    log(`  MCP server…  ${msg}`);
    log(`  Hooks…       ${removeOwnedHooks(GEMINI_SETTINGS)}`);
    if (geminiExtensionActive()) {
      log(
        `  ${c.yellow("→")} The devcoach Gemini extension is installed — remove it with: gemini extensions uninstall devcoach`,
      );
    }
    log();
  }

  if (doCodex) {
    log(c.bold("Codex CLI (beta)"));
    // The CLI setup never had the user write a server table: say "not registered" when none is there.
    const neverRegistered = wiredTransport(CODEX_HOOKS_JSON) === "cli" && !codexTomlHasServer();
    let msg = removeViaClientCli("codex", ["mcp", "remove", "devcoach"]);
    if (!msg) {
      // devcoach never writes Codex's TOML, so it never edits it either.
      msg = neverRegistered
        ? `${c.yellow("Not registered")} in ${CODEX_CONFIG_TOML}`
        : `${c.yellow("Manual step")} — codex CLI not found. Delete the [mcp_servers.devcoach] table from ${CODEX_CONFIG_TOML}`;
    }
    log(`  MCP server…  ${msg}`);
    log(`  Hooks…       ${removeOwnedHooks(CODEX_HOOKS_JSON)}`);
    log();
  }

  if (doGemini || doCodex) {
    // Gemini and Codex share ~/.agents/skills/devcoach: keep it while the other client still uses it.
    const stillUsed =
      (!doGemini && hasDevcoachHooks(GEMINI_SETTINGS, "AfterAgent")) ||
      (!doCodex && hasDevcoachHooks(CODEX_HOOKS_JSON, "Stop"));
    log(c.bold("Shared skill (Gemini + Codex)"));
    log(
      `  Skill…       ${stillUsed ? `${c.yellow("Kept")} — still used by the other client (${AGENTS_SKILL_DIR})` : removeSkillDir(AGENTS_SKILL_DIR)}`,
    );
    log();
  }

  if (o.data) {
    log(c.bold("Coaching data"));
    if (!existsSync(db.DEVCOACH_DIR)) {
      log(`  ${c.yellow("Nothing to delete")} (${db.DEVCOACH_DIR} does not exist)`);
    } else if (await confirmDeleteData(o.yes)) {
      rmSync(db.DEVCOACH_DIR, { recursive: true, force: true });
      log(`  ${c.green("✓")} Deleted ${db.DEVCOACH_DIR}`);
    } else {
      log(`  ${c.yellow("Kept")} ${db.DEVCOACH_DIR}`);
    }
    log();
  } else {
    log(
      c.dim(
        `Your lessons, profile and notebook are still in ${db.DEVCOACH_DIR} — keep them for a\n` +
          "reinstall, or delete them with: devcoach uninstall --data  (devcoach backup first).",
      ),
    );
  }
  log(
    c.dim(
      "Then remove the program itself: brew uninstall devcoach · npm uninstall -g devcoach · " +
        "scoop uninstall devcoach · %LOCALAPPDATA%\\devcoach\\uninstall.ps1\n" +
        "(npx: nothing to remove).",
    ),
  );
}
