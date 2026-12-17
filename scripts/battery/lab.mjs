#!/usr/bin/env node
// devcoach lab: tries the unpublished builds of devcoach on this Mac, one install at a time, and
// puts everything back as it was. Nothing is published: not to npm, nor GitHub, nor a marketplace.
//
// Every command the lab runs ends up in logs/lab.log with its date, exit code and output, next to
// the state of the computer before and after each action: if something goes wrong, start there.
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { stripVTControlCharacters } from "node:util";
import { localTime } from "./history.mjs";
import { LAB, NODE_BIN, tilde } from "./shared.mjs";

const HELP = `usage: npm run lab               the menu
       npm run lab -- --status   only the state of this computer (changes nothing)
       npm run lab -- --dry-run  the menu, but the commands are only shown

It installs what "npm run battery -- build" left in ${tilde(LAB)} (DEVCOACH_LAB names another folder).
macOS only: it switches Homebrew, Claude Code and Claude Desktop.`;

const asked = (flag) => process.argv.includes(flag);
if (asked("--help")) {
  console.log(HELP);
  process.exit(0);
}
if (process.platform !== "darwin") {
  console.log("The lab works on macOS only: it switches Homebrew and Claude Desktop installs.");
  console.log("The checks that change no install run everywhere: npm run battery -- all");
  process.exit(1);
}

const HOME = homedir();
const LOG = join(LAB, "logs", "lab.log");
const BUILDS = join(LAB, "build");
const MARKET = join(LAB, "marketplace");
const MARKET_NAME = "devcoach-lab";
const PLAYGROUND = join(LAB, "playground");
const BACKUPS = join(LAB, "backups");
/** The starting point: what the first backup saw. Written once, never overwritten. */
const ORIGINAL = join(BACKUPS, "original.json");
const DATA = join(HOME, ".devcoach");
const CLAUDE_JSON = join(HOME, ".claude.json");
const CLAUDE_SETTINGS = join(HOME, ".claude", "settings.json");
const DESKTOP_CONFIG = join(
  HOME,
  "Library",
  "Application Support",
  "Claude",
  "claude_desktop_config.json",
);
const TARBALL = (() => {
  const files = existsSync(BUILDS) ? readdirSync(BUILDS) : [];
  const last = files
    .filter((file) => /^devcoach-.*\.tgz$/.test(file))
    .sort()
    .at(-1);
  return last ? join(BUILDS, last) : null;
})();
const TEST_VERSION = TARBALL ? basename(TARBALL).replace(/^devcoach-|\.tgz$/g, "") : "?";
/** Where the published installs come back from. */
const BETA_MARKET = {
  name: "ultimaphoenix-beta",
  source: "UltimaPhoenix/claude-plugins-marketplace-beta",
};
const BREW_FORMULA = "ultimaphoenix/tap/devcoach";

let dryRun = asked("--dry-run");

// ── The log ───────────────────────────────────────────────────────────────────
mkdirSync(dirname(LOG), { recursive: true });
const log = (text) => appendFileSync(LOG, `${text.replace(/\n$/, "")}\n`);
const say = (text = "") => {
  console.log(text);
  log(text);
};
const dateForName = () => localTime().replace(/[: ]/g, "-");
const quote = (arg) =>
  /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${String(arg).replaceAll("'", "'\\''")}'`;

/** Homebrew does only what it is asked: it neither removes Node with devcoach nor cleans up. */
const QUIET_BREW = {
  ...process.env,
  HOMEBREW_NO_AUTOREMOVE: "1",
  HOMEBREW_NO_INSTALL_CLEANUP: "1",
  HOMEBREW_NO_ENV_HINTS: "1",
};
const SHOWN_LINES = 14;

/** A step that could not be done, or that was refused: the action stops and says why. */
class StepError extends Error {}
const cancelled = () => new StepError("cancelled by you, nothing has changed");

/** Runs a command, shows it and logs all of it. It never asks anything: stdin is closed. */
function run(command, args = [], { optional = false, cwd = LAB } = {}) {
  const shown = tilde([command, ...args].map(quote).join(" "));
  say(`  $ ${cwd === LAB ? "" : `(in ${tilde(cwd)}) `}${shown}`);
  if (dryRun) {
    say("    (dry run: not executed)");
    return;
  }
  const start = Date.now();
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 900_000,
    cwd,
    env: QUIET_BREW,
  });
  const output = stripVTControlCharacters(`${result.stdout ?? ""}${result.stderr ?? ""}`).trimEnd();
  const lines = output ? output.split("\n") : [];
  for (const line of lines.slice(-SHOWN_LINES)) console.log(`    ${line}`);
  if (lines.length > SHOWN_LINES)
    console.log(`    … (${lines.length - SHOWN_LINES} lines above, all of them in the log)`);
  for (const line of lines) log(`    ${line}`);
  const exit = result.error ? result.error.code : result.status;
  log(`    → exit ${exit} in ${Date.now() - start} ms`);
  if (exit === 0) return;
  if (!optional) throw new StepError(`the command failed (exit ${exit}): ${shown}`);
  say("    (it did not work: going on, this step can be missed)");
}

// ── The state of this computer ────────────────────────────────────────────────
/** A read that changes nothing: it is not shown, what it finds goes into the state. */
function probe(command, args = []) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
    cwd: LAB,
  });
  return { ok: !result.error && result.status === 0, out: `${result.stdout ?? ""}`.trim() };
}
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const readJson = (path) => {
  try {
    return parsed(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

function installedCommand() {
  const which = probe("which", ["devcoach"]);
  if (!which.ok) return null;
  const target = realpathSync(which.out);
  let origin = "other";
  if (target.includes("/Cellar/devcoach/")) origin = "Homebrew";
  else if (target.includes("/lib/node_modules/devcoach/")) origin = "npm global";
  const version = probe(which.out, ["--version"]).out.replace(/^devcoach\s*/, "") || "?";
  return { path: which.out, version, origin };
}

/** Every devcoach plugin of Claude Code, or null when claude does not answer. */
function installedPlugins() {
  const listed = parsed(probe("claude", ["plugin", "list", "--json"]).out);
  if (!Array.isArray(listed)) return null;
  return listed
    .filter((plugin) => /^devcoach(-cli)?@/.test(plugin.id ?? ""))
    .map(({ id, version, scope, enabled, projectPath }) => ({
      id,
      version,
      scope,
      enabled,
      folder: projectPath ?? null,
    }));
}

function knownMarketplaces() {
  const listed = parsed(probe("claude", ["plugin", "marketplace", "list", "--json"]).out);
  return Array.isArray(listed) ? listed.map((market) => market.name) : null;
}

function readState() {
  const brew = probe("brew", ["list", "--versions", "devcoach"]);
  const npm = parsed(probe("npm", ["ls", "-g", "devcoach", "--depth=0", "--json"]).out);
  const hooks = JSON.stringify(readJson(CLAUDE_SETTINGS)?.hooks ?? {});
  const database = join(DATA, "coaching.db");
  const serverIn = (file) => {
    const server = readJson(file)?.mcpServers?.devcoach;
    return server ? [server.command, ...(server.args ?? [])].join(" ") : null;
  };
  return {
    when: localTime(),
    command: installedCommand(),
    homebrew: brew.ok ? brew.out.replace(/^devcoach\s*/, "") : null,
    npmGlobal: npm?.dependencies?.devcoach?.version ?? null,
    plugins: installedPlugins(),
    marketplaces: knownMarketplaces(),
    claudeCode: serverIn(CLAUDE_JSON),
    claudeDesktop: serverIn(DESKTOP_CONFIG),
    hooksInSettings: (hooks.match(/devcoach/g) ?? []).length,
    skillCopied: existsSync(join(HOME, ".claude", "skills", "devcoach", "SKILL.md")),
    data: existsSync(database)
      ? `${tilde(DATA)} (${Math.round(statSync(database).size / 1024)} KB)`
      : null,
  };
}
const pluginsOf = (state) => state.plugins ?? [];
const userPlugins = (state) => pluginsOf(state).filter((plugin) => plugin.scope === "user");
/** "enabled" depends on the folder one looks from: here it counts that the plugin is installed. */
const projectPlugins = (state) => pluginsOf(state).filter((plugin) => plugin.scope !== "user");
const foldersOf = (plugins) => new Set(plugins.map((plugin) => plugin.folder)).size;
const hasMarket = (state, name) => (state.marketplaces ?? []).includes(name);
const fromBeta = (plugin) => plugin.id.endsWith(`@${BETA_MARKET.name}`);

const row = (label, value) => `  ${label.padEnd(25)} ${value || "none"}`;

function describe(state) {
  const { command } = state;
  const inProjects = projectPlugins(state);
  const inUser = userPlugins(state)
    .map((plugin) => `${plugin.id} ${plugin.version}${plugin.enabled ? "" : " (off)"}`)
    .join(", ");
  const ourMarkets = (state.marketplaces ?? []).filter((name) => /phoenix|devcoach/.test(name));
  const rows = [
    row(
      "devcoach command",
      command && `${tilde(command.path)} · ${command.version} (${command.origin})`,
    ),
    row(
      "Plugin in Claude Code",
      state.plugins === null ? "not readable (claude does not answer)" : inUser,
    ),
  ];
  if (inProjects.length)
    rows.push(
      row("", `installed in ${foldersOf(inProjects)} project folder(s) too (listed in the log)`),
    );
  rows.push(
    row("devcoach marketplaces", ourMarkets.join(", ")),
    row("Server in Claude Code", state.claudeCode && tilde(state.claudeCode)),
    row("Server in Claude Desktop", state.claudeDesktop && tilde(state.claudeDesktop)),
    row(
      "Copied hooks and skill",
      `${state.hooksInSettings} hooks, skill ${state.skillCopied ? "yes" : "no"}`,
    ),
    row("Data", state.data),
  );
  return rows.join("\n");
}
const startingPoint = () =>
  existsSync(ORIGINAL)
    ? `starting point saved on ${readJson(ORIGINAL).when}`
    : "none yet: the first one will be the starting point";
const describeNow = (state) =>
  `Now on this computer\n${describe(state)}\n${row("Backup", startingPoint())}`;

function snapshot(label) {
  const state = readState();
  log(`--- state ${label} (${state.when})`);
  // One plugin per line in the log: there can be many, one for each project folder.
  const plugins = state.plugins?.map((plugin) =>
    [
      `${plugin.id} ${plugin.version}`,
      plugin.scope,
      ...(plugin.enabled ? [] : ["off"]),
      ...(plugin.folder ? [tilde(plugin.folder)] : []),
    ].join(" · "),
  );
  log(JSON.stringify({ ...state, plugins: plugins ?? null }, null, 2));
  return state;
}

// ── Backup, clean-up, restore ─────────────────────────────────────────────────
/** Copies the data and the configuration to backups/<date>. The first one is the starting point. */
function backup() {
  const state = snapshot("at the backup");
  const dir = join(BACKUPS, dateForName());
  say(`Backup in ${tilde(dir)}`);
  if (dryRun) {
    say("  (dry run: nothing copied)");
    return;
  }
  mkdirSync(join(dir, "config"), { recursive: true });
  writeFileSync(join(dir, "state.json"), `${JSON.stringify(state, null, 2)}\n`);
  if (existsSync(DATA)) {
    cpSync(DATA, join(dir, "data"), { recursive: true });
    say(`  data copied: ${tilde(DATA)} → data/`);
  }
  if (state.command)
    run(state.command.path, ["backup", join(dir, "devcoach-backup.zip")], { optional: true });
  for (const file of [CLAUDE_JSON, CLAUDE_SETTINGS, DESKTOP_CONFIG]) {
    if (!existsSync(file)) continue;
    const copy = join(dir, "config", basename(file));
    copyFileSync(file, copy);
    chmodSync(copy, 0o600);
    say(`  configuration copied: ${tilde(file)}`);
  }
  if (existsSync(ORIGINAL)) return;
  const original = { when: state.when, folder: dir, state };
  writeFileSync(ORIGINAL, `${JSON.stringify(original, null, 2)}\n`);
  say("  this is the starting point: “Put everything back” returns here.");
}

/**
 * Removing the beta marketplace also uninstalls the plugin from the project folders that have it,
 * and deletes its data there: it says so, and the marketplace stays unless the answer is yes.
 */
async function askBetaMarket(state) {
  if (!hasMarket(state, BETA_MARKET.name)) return false;
  const folders = foldersOf(projectPlugins(state).filter(fromBeta));
  if (folders)
    say(
      `  Removing the marketplace ${BETA_MARKET.name} uninstalls the plugin from ${folders} project folder(s) too. The restore puts them back.`,
    );
  return yes(`Remove the marketplace ${BETA_MARKET.name} too?`);
}

/** Removes every devcoach from this computer. The data in ~/.devcoach stays. */
function clean(state, { withBetaMarket }) {
  const optional = { optional: true };
  // The command itself first, while it exists: it removes its server from Claude Code and Claude
  // Desktop, its hooks and its copy of the skill.
  if (state.command) run(state.command.path, ["uninstall"], optional);
  for (const plugin of userPlugins(state))
    run("claude", ["plugin", "uninstall", plugin.id, "--scope", "user"], optional);
  const markets = [MARKET_NAME, ...(withBetaMarket ? [BETA_MARKET.name] : [])];
  for (const name of markets.filter((market) => hasMarket(state, market)))
    run("claude", ["plugin", "marketplace", "remove", name], optional);
  if (state.homebrew) run("brew", ["uninstall", "devcoach"]);
  if (state.npmGlobal) run("npm", ["uninstall", "-g", "devcoach"]);
  if (dryRun) return;
  const after = readState();
  if (after.claudeCode) run("claude", ["mcp", "remove", "devcoach", "--scope", "user"], optional);
  if (after.claudeDesktop) {
    say(`  ! Claude Desktop still has a devcoach entry (${tilde(after.claudeDesktop)}).`);
    say("    It points to a command that is gone: harmless, and the next install rewrites it.");
  }
}

/** The plugins still here. A dry run has removed nothing: the user's count as gone. */
const remainingPlugins = () =>
  (installedPlugins() ?? []).filter((plugin) => !dryRun || plugin.scope !== "user");
const samePlugin = (one) => (other) =>
  one.id === other.id && one.scope === other.scope && one.folder === other.folder;

/** The published plugins of the starting point: the user's, then those of the project folders. */
function restorePlugins(had) {
  const published = pluginsOf(had).filter((plugin) => !plugin.id.endsWith(`@${MARKET_NAME}`));
  const missing = () => {
    const here = remainingPlugins();
    return published.filter((plugin) => !here.some(samePlugin(plugin)));
  };
  const marketIsGone = !knownMarketplaces()?.includes(BETA_MARKET.name);
  if (marketIsGone && missing().some(fromBeta))
    run("claude", ["plugin", "marketplace", "add", BETA_MARKET.source]);
  for (const plugin of missing().filter((one) => one.scope === "user"))
    run("claude", ["plugin", "install", plugin.id, "--scope", "user"]);
  for (const plugin of missing().filter((one) => one.scope !== "user")) {
    if (!plugin.folder || !existsSync(plugin.folder)) {
      say(`  ! ${tilde(plugin.folder)} is gone: the plugin is not put back there.`);
      continue;
    }
    run("claude", ["plugin", "install", plugin.id, "--scope", plugin.scope], {
      cwd: plugin.folder,
      optional: true,
    });
  }
}

/** Brings back the installs of the starting point, in their latest published version. */
function restoreInstall(had) {
  restorePlugins(had);
  if (had.homebrew) run("brew", ["install", BREW_FORMULA]);
  if (had.npmGlobal) run("npm", ["install", "-g", "devcoach"]);
  if (!had.homebrew && !had.npmGlobal) return;
  // With the plugin on, devcoach registers only the server (Claude Code and Claude Desktop): the
  // hooks belong to the plugin.
  run("devcoach", ["install", "--force"]);
  run("devcoach", ["doctor"], { optional: true });
}

/** Puts back the data of the starting backup. Today's data is moved aside, never deleted. */
function restoreData(original) {
  const saved = join(original.folder, "data");
  if (!existsSync(saved))
    throw new StepError(`the starting backup holds no data (${tilde(saved)})`);
  const aside = `${DATA}.before-restore-${dateForName()}`;
  say(`  today's data goes to ${tilde(aside)}, then the data of ${original.when} comes back`);
  if (dryRun) return;
  if (existsSync(DATA)) renameSync(DATA, aside);
  cpSync(saved, DATA, { recursive: true });
}

// ── What can be installed ─────────────────────────────────────────────────────
function pluginSetup(plugin, title, notes) {
  return {
    title,
    needs: join(MARKET, ".claude-plugin", "marketplace.json"),
    install() {
      run("claude", ["plugin", "marketplace", "add", MARKET]);
      run("claude", ["plugin", "install", `${plugin}@${MARKET_NAME}`, "--scope", "user"]);
    },
    next: [
      "Close the open Claude Code sessions and start a new one in a neutral folder:",
      `    cd ${tilde(PLAYGROUND)} && claude`,
      ...notes,
      "Claude Desktop has no devcoach until you use 5 or the restore.",
    ],
  };
}
const SETUPS = {
  mcp: pluginSetup("devcoach", "Test plugin, MCP variant (Claude Code)", [
    "Try: a technical task (the lesson comes, the card is the last thing), a trivial question (no",
    "lesson), /devcoach:doctor, /devcoach:course and then “yes” to “open it now?”.",
  ]),
  cli: pluginSetup("devcoach-cli", "Test plugin, CLI variant with no server (Claude Code)", [
    "Here devcoach is not a server: Claude uses it from the shell with “devcoach-cli api …”.",
    "Try the same things as in the MCP variant; the commands are called /devcoach-cli:…",
  ]),
  command: {
    title: "Test command + Claude Desktop (the lesson's card, the app)",
    needs: TARBALL ?? join(BUILDS, "devcoach-<version>.tgz"),
    install() {
      run("npm", ["install", "-g", TARBALL]);
      run("devcoach", ["--version"]);
      // Registers the server in Claude Code and in Claude Desktop, with hooks and skill.
      run("devcoach", ["install", "--transport", "mcp", "--force"]);
      run("devcoach", ["doctor"], { optional: true });
    },
    next: [
      "Restart Claude Desktop (quit it and open it again): it now uses the test build.",
      "Try there: ask for a lesson (“coach me”) → devcoach draws the card, the text is not repeated.",
      "In a terminal: devcoach --version, devcoach doctor, devcoach ui --open.",
      "The desktop app also needs a page in your own Claude account: ask Claude for a devcoach app.",
    ],
  },
};

// ── Claude Desktop only ───────────────────────────────────────────────────────
// The light test: it changes only the “devcoach” entry of Claude Desktop. The build goes to
// desktop/, starts with the full path of Node (Claude Desktop may not have it on its PATH) and works
// on a copy of the data. Homebrew, Claude Code and ~/.devcoach are not touched.
const DESKTOP_LAB = join(LAB, "desktop");
const DESKTOP_DATA = join(LAB, "desktop-data");
const DESKTOP_BEFORE = join(BACKUPS, "desktop-before.json");
const NODE = join(NODE_BIN, "node");
const desktopEntry = () => readJson(DESKTOP_CONFIG)?.mcpServers?.devcoach ?? null;
const onDesktopTest = () =>
  Boolean(desktopEntry()?.args?.some((arg) => String(arg).startsWith(DESKTOP_LAB)));

/** Changes the devcoach entry alone; the rest of the file stays as it is at this moment. */
function writeDesktopEntry(entry) {
  const config = existsSync(DESKTOP_CONFIG) ? readJson(DESKTOP_CONFIG) : {};
  if (config === null)
    throw new StepError(`${tilde(DESKTOP_CONFIG)} is not valid JSON, it stays untouched`);
  const { devcoach: _before, ...others } = config.mcpServers ?? {};
  const mcpServers = entry ? { ...others, devcoach: entry } : others;
  const shown = entry ? tilde([entry.command, ...(entry.args ?? [])].join(" ")) : "removed";
  say(`  ${tilde(DESKTOP_CONFIG)}: devcoach → ${shown}`);
  if (dryRun) return;
  mkdirSync(dirname(DESKTOP_CONFIG), { recursive: true });
  const fresh = `${DESKTOP_CONFIG}.lab`;
  writeFileSync(fresh, `${JSON.stringify({ ...config, mcpServers }, null, 2)}\n`, { mode: 0o600 });
  renameSync(fresh, DESKTOP_CONFIG);
}

/** What “Put Claude Desktop back” returns to: the entry of before, whatever it was. */
function rememberDesktopEntry() {
  if (dryRun || onDesktopTest()) return;
  mkdirSync(BACKUPS, { recursive: true });
  const before = { when: localTime(), entry: desktopEntry() };
  writeFileSync(DESKTOP_BEFORE, `${JSON.stringify(before, null, 2)}\n`, { mode: 0o600 });
}

const DESKTOP_NEXT = `
Then open Claude Desktop and, in a new chat:
  1. write “coach me: one lesson on a topic of my profile”. ONE card has to appear, drawn under the
     call to devcoach, and the text of the lesson is not repeated below it.
  2. write “set the lesson format to boxed”, then ask for another lesson: a closed frame.
  3. switch between light and dark: the card follows.
  4. write “a course on closures in JavaScript, 3 steps”: at the end it asks whether to open it.
  If something is wrong: the log is ~/Library/Logs/Claude/mcp-server-devcoach.log. 8 goes back.`;

async function desktopOn() {
  if (!TARBALL)
    throw new StepError(`the test build is missing (${tilde(BUILDS)}), nothing has changed`);
  say("Quit Claude Desktop (Cmd+Q) before you go on: you open it again at the end.");
  if (!(await yes("Go on?"))) throw cancelled();
  run("npm", ["install", "--prefix", DESKTOP_LAB, "--no-audit", "--no-fund", TARBALL]);
  const bin = join(DESKTOP_LAB, "node_modules", "devcoach", "dist", "bin.js");
  if (!existsSync(DESKTOP_DATA) && existsSync(DATA)) {
    say(`  copying the data: ${tilde(DATA)} → ${tilde(DESKTOP_DATA)}`);
    if (!dryRun) cpSync(DATA, DESKTOP_DATA, { recursive: true });
  }
  rememberDesktopEntry();
  writeDesktopEntry({
    command: NODE,
    args: [bin, "mcp"],
    env: { DEVCOACH_DIR: DESKTOP_DATA },
  });
  run(NODE, [bin, "--version"]);
  say(DESKTOP_NEXT);
}

async function desktopOff() {
  if (!onDesktopTest())
    throw new StepError("Claude Desktop is not using the test build, nothing to put back");
  const before = readJson(DESKTOP_BEFORE);
  if (!before)
    throw new StepError(`${tilde(DESKTOP_BEFORE)} is missing: the entry of before is not known`);
  say("Quit Claude Desktop (Cmd+Q) before you go on.");
  if (!(await yes("Put back the devcoach entry that was there before?"))) throw cancelled();
  writeDesktopEntry(before.entry);
  say(`  the test data stays in ${tilde(DESKTOP_DATA)}; yours was not touched.`);
}

// ── Questions ─────────────────────────────────────────────────────────────────
// The answers come one line at a time, from the keyboard or from a file given as input.
const input = createInterface({ input: process.stdin });
const typed = [];
const waiting = [];
let inputEnded = false;
input.on("line", (line) => {
  const next = waiting.shift();
  if (next) next(line);
  else typed.push(line);
});
input.on("close", () => {
  inputEnded = true;
  for (const next of waiting.splice(0)) next("q");
});
const nextLine = () => {
  if (typed.length) return typed.shift();
  return inputEnded ? "q" : new Promise((resolve) => waiting.push(resolve));
};
async function ask(question) {
  process.stdout.write(question);
  const answer = (await nextLine()).trim();
  if (!process.stdin.isTTY) process.stdout.write(`${answer}\n`);
  log(`${question}${answer}`);
  return answer;
}
const yes = async (question) => (await ask(`${question} [y/N] `)).toLowerCase().startsWith("y");

// ── The actions ───────────────────────────────────────────────────────────────
const marker = () => (dryRun ? " · DRY RUN" : "");

async function action(title, body) {
  say(`\n══ ${title} · ${localTime()}${marker()}`);
  snapshot(`before “${title}”`);
  try {
    await body();
    say(`✓ Done: ${title}`);
  } catch (error) {
    if (!(error instanceof StepError)) log(String(error?.stack ?? error));
    say(`✗ Stopped: ${error.message}`);
    say(`  Everything that ran is in ${tilde(LOG)}.`);
    say(
      "  The state below says where the computer is; “Put everything back” starts from any point.",
    );
  }
  say(`\n${describeNow(snapshot(`after “${title}”`))}`);
}

function setup({ title, needs, install, next }) {
  return action(`Install: ${title}`, async () => {
    const state = readState();
    say("It removes what is here now (the data stays), then installs the test build.");
    const inProjects = foldersOf(projectPlugins(state));
    if (inProjects)
      say(
        `  Note: the devcoach plugin stays installed in ${inProjects} project folder(s). Try the build in ${tilde(PLAYGROUND)}.`,
      );
    // What the install needs is checked before anything is removed.
    if (!existsSync(needs))
      throw new StepError(`the test build is missing (${tilde(needs)}), nothing has changed`);
    if (state.plugins === null)
      throw new StepError("“claude” does not answer (is it on the PATH?), nothing has changed");
    if (!(await yes("Go on?"))) throw cancelled();
    if (!existsSync(ORIGINAL)) backup();
    const withBetaMarket = await askBetaMarket(state);
    clean(state, { withBetaMarket });
    install();
    if (!dryRun) mkdirSync(PLAYGROUND, { recursive: true });
    say("\nThen:");
    for (const line of next) say(`  ${line}`);
  });
}

async function removeAll() {
  const state = readState();
  const question = "Remove devcoach's command, plugins and servers from this computer?";
  if (!(await yes(`${question} The data stays.`))) throw cancelled();
  if (!existsSync(ORIGINAL)) backup();
  const withBetaMarket = await askBetaMarket(state);
  clean(state, { withBetaMarket });
}

async function restoreAll() {
  const original = readJson(ORIGINAL);
  if (!original)
    throw new StepError("there is no starting backup to go back to, nothing has changed");
  say(`Starting point: ${original.when}.`);
  say("The versions will be the latest published ones, which can be newer than those of then.");
  if (!(await yes("Remove the test builds and bring back the installs of before?")))
    throw cancelled();
  clean(readState(), { withBetaMarket: false });
  restoreInstall(original.state);
  const question = `Bring back the data (lessons, profile) of ${original.when} too?`;
  if (await yes(`${question} Today's, with the lessons of the tests, is set aside.`))
    restoreData(original);
  say(`\nAt the starting point it was\n${describe(original.state)}`);
  say(`  If an entry is missing now, the files of then are in ${tilde(original.folder)}/config.`);
  say("\nThen: restart Claude Desktop and the Claude Code sessions.");
}

function runBattery() {
  spawnSync(process.execPath, [join(import.meta.dirname, "run.mjs"), "all"], { stdio: "inherit" });
}
const showLog = () => console.log(readFileSync(LOG, "utf8").split("\n").slice(-45).join("\n"));
const switchDryRun = () => {
  dryRun = !dryRun;
};

// ── The menu ──────────────────────────────────────────────────────────────────
const CHOICES = {
  1: () => action("Backup", async () => backup()),
  2: () => action("Remove every devcoach", removeAll),
  3: () => setup(SETUPS.mcp),
  4: () => setup(SETUPS.cli),
  5: () => setup(SETUPS.command),
  6: () => action("Put everything back", restoreAll),
  7: () => action("Try Claude Desktop only", desktopOn),
  8: () => action("Put Claude Desktop back", desktopOff),
  9: runBattery,
  l: showLog,
  d: switchDryRun,
};
const menuText = () => `
  1  Back up the data and the configuration
  2  Remove every devcoach from this computer (the data stays)
  3  Install: ${SETUPS.mcp.title}
  4  Install: ${SETUPS.cli.title}
  5  Install: ${SETUPS.command.title}
  6  Put everything back as it was at the starting point
  7  Try Claude Desktop only (touches neither Homebrew nor Claude Code, uses a copy of the data)
  8  Put Claude Desktop back as it was
  9  Run the battery of checks (touches no install, spends no tokens)
  l  Last lines of the log      d  Dry run: ${dryRun ? "ON (the commands are only shown)" : "off"}      q  Quit`;

async function menu() {
  say(`\n════ devcoach lab · session of ${localTime()} · test build ${TEST_VERSION}${marker()}`);
  say(`Log: ${tilde(LOG)}   (nothing the lab does is published)`);
  for (;;) {
    console.log(`\n${describeNow(readState())}`);
    console.log(menuText());
    const choice = (await ask("\nChoice: ")).toLowerCase();
    if (choice === "q") return;
    if (Object.hasOwn(CHOICES, choice)) await CHOICES[choice]();
    else console.log("Not a choice.");
  }
}

if (asked("--status")) console.log(describeNow(readState()));
else await menu();
input.close();
