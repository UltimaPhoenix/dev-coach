// Every way of installing devcoach, each done on a computer of its own, and the hooks it leaves.
// Their commands come from the files the install really writes (hooks.json, settings.json, …).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { startServer } from "../mcp-client.mjs";
import { LAB, NODE_BIN, REPO, tilde } from "../shared.mjs";

/** A payload no hook can read. */
export const BROKEN = "{broken";
const WRONG_TYPES = { session_id: 5, stop_hook_active: [] };

// ── What the build leaves ────────────────────────────────────────────────────

/** The one `devcoach-<version>…` file with this ending in a folder. */
function builtFile(dir, ending) {
  const files = existsSync(dir) ? readdirSync(dir) : [];
  const name = files.find((file) => file.startsWith("devcoach-") && file.endsWith(ending));
  return join(dir, name ?? `devcoach-<version>${ending}`);
}
const BUILT = {
  npm: builtFile(join(LAB, "build"), ".tgz"),
  zip: builtFile(join(REPO, "dist-standalone"), ".zip"),
  plugin: join(REPO, "dist-plugin", "devcoach"),
  cliPlugin: join(REPO, "dist-plugin", "devcoach-cli"),
  codexPlugin: join(REPO, "dist-plugin", "devcoach-codex"),
  geminiExtension: join(REPO, "dist-gemini", "devcoach"),
};

/** A missing build says nothing about devcoach: the script stops instead of failing a check. */
export function assertBuilt() {
  const missing = Object.values(BUILT).filter((path) => !existsSync(path));
  if (missing.length)
    throw new Error(`no ${missing.map(tilde).join(", ")}: run \`npm run battery -- build\``);
}

const programOf = (plugin) => join(plugin, "dist", "bin.js");

// ── A computer for each install ──────────────────────────────────────────────

const CLAUDE_DESKTOP = "Library/Application Support/Claude";
const NPM_PACKAGES = join(process.env.npm_config_cache ?? join(homedir(), ".npm"), "_cacache");

/** A new home with the agents' folders, and on the PATH node, npm and what gets installed there. */
export function newComputer(home) {
  const bin = join(home, "bin");
  for (const folder of ["bin", ".claude", ".gemini", ".codex", CLAUDE_DESKTOP])
    mkdirSync(join(home, folder), { recursive: true });
  for (const tool of ["node", "npm", "npx"]) symlinkSync(join(NODE_BIN, tool), join(bin, tool));
  // The packages npm already has, but not what npx installed: that has to be the build under test.
  const npmCache = join(home, "npm-cache");
  mkdirSync(npmCache);
  if (existsSync(NPM_PACKAGES)) symlinkSync(NPM_PACKAGES, join(npmCache, "_cacache"));
  const env = {
    HOME: home,
    PATH: [bin, join(home, "npm", "bin"), "/usr/bin", "/bin"].join(":"),
    DEVCOACH_DIR: join(home, ".devcoach"),
    DEVCOACH_CLAUDE_DIR: join(home, "claude-history"),
    NO_COLOR: "1",
    npm_config_cache: npmCache,
    npm_config_prefix: join(home, "npm"),
  };
  return { home, bin, env };
}

/** Runs from the repository: there `npx devcoach` is the build under test, not the published one. */
export const run = (env, command, args, input = "") =>
  spawnSync(command, args, { env, input, cwd: REPO, encoding: "utf8", timeout: 60_000 });

const whatWentWrong = (done) => done.stderr || done.error?.message || `exit ${done.status}`;

/** A step before devcoach comes in: when it fails there is nothing to check, so the script stops. */
function prepare(env, command, ...args) {
  const done = run(env, command, args);
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${whatWentWrong(done)}`);
}

/** devcoach installing itself: when it fails it is shown, and the hooks it did not write are missed. */
function selfInstall(env, command, ...args) {
  const done = run(env, command, args);
  if (done.status !== 0) console.log(`  ${command} ${args.join(" ")}: ${whatWentWrong(done)}`);
}

// ── The hooks an install leaves ──────────────────────────────────────────────

const EVENTS = {
  "claude-code": { stop: "Stop", prompt: "UserPromptSubmit" },
  "codex-cli": { stop: "Stop", prompt: "UserPromptSubmit" },
  "gemini-cli": { stop: "AfterAgent", prompt: "BeforeAgent" },
};
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const quoted = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** A text of a hooks file with its ${variables} replaced, as the agent does. */
const filled = (text, fill) => text.replace(/\$\{(\w+)\}/g, (_, name) => fill(name));
/** Fills what these variables name, and leaves any other as it is written. */
const fillFrom = (variables) => (name) => variables[name] ?? `\${${name}}`;

/** devcoach's entries for the two events in a hooks file. */
function entriesIn(file, agent) {
  const hooks = existsSync(file) ? readJson(file).hooks : {};
  const of = (event) =>
    (hooks?.[event] ?? [])
      .flatMap((group) => group.hooks)
      .filter((hook) => /devcoach|bin\.js/.test(JSON.stringify(hook)));
  return { stop: of(EVENTS[agent].stop), prompt: of(EVENTS[agent].prompt) };
}

/** What a hook answered: `{}` is its way to say nothing. */
const answerOf = (text, code) => ({ text: text === "{}" ? "" : text, code });

/** Hooks that are commands: the payload on stdin, the answer on stdout. */
function commandHooks(env, file, agent, variables = {}) {
  const entries = entriesIn(file, agent);
  const fill = fillFrom(variables);
  const commandLine = ({ command, args }) =>
    args
      ? [command, ...args].map((part) => quoted(filled(part, fill))).join(" ")
      : filled(command, fill);
  return {
    entries,
    fire(hook, payload) {
      const input = payload === BROKEN ? payload : JSON.stringify(payload);
      const done = run(env, "/bin/sh", ["-c", commandLine(entries[hook][0])], input);
      return answerOf((done.stdout ?? "").trim(), done.status);
    },
  };
}

/** Hooks that are tools of the running server: the payload fills the input of their entry. */
async function toolHooks(env, plugin) {
  const { command, args, env: own } = readJson(join(plugin, ".mcp.json")).mcpServers.devcoach;
  const fill = fillFrom({ CLAUDE_PLUGIN_ROOT: plugin });
  const serverArgs = args.map((arg) => filled(arg, fill));
  const server = startServer(command, serverArgs, { ...env, ...own });
  await server.initialize("devcoach-battery");
  const entries = entriesIn(join(plugin, "hooks", "hooks.json"), "claude-code");
  const inputFrom = ({ input }, payload) =>
    Object.fromEntries(
      Object.entries(input).map(([key, value]) => [
        key,
        filled(value, (name) => String(payload[name] ?? "")),
      ]),
    );
  return {
    entries,
    async fire(hook, payload) {
      const [entry] = entries[hook];
      const input = payload === BROKEN ? WRONG_TYPES : inputFrom(entry, payload);
      const answer = await server.call(entry.tool, input);
      if (!answer) throw new Error(`the server did not answer ${entry.tool}`);
      return answerOf(answer.isError ? "" : (answer.content?.[0]?.text ?? ""), 0);
    },
    close: server.kill,
  };
}

// ── The installs ─────────────────────────────────────────────────────────────

function copyPlugin(built, home) {
  const plugin = join(home, "plugin");
  cpSync(built, plugin, { recursive: true });
  return plugin;
}

async function pluginWithServer({ home, env }) {
  const plugin = copyPlugin(BUILT.plugin, home);
  return { ...(await toolHooks(env, plugin)), program: programOf(plugin) };
}

/** A plugin or an extension whose hooks.json names its own folder with one of these variables. */
const pluginWithCommands =
  (built, agent, ...variables) =>
  ({ home, env }) => {
    const plugin = copyPlugin(built, home);
    const itsFolder = Object.fromEntries(variables.map((name) => [name, plugin]));
    const hooks = commandHooks(env, join(plugin, "hooks", "hooks.json"), agent, itsFolder);
    return { ...hooks, program: programOf(plugin) };
  };

const npmInstall = (env, ...options) =>
  prepare(env, "npm", "install", "-g", "--silent", ...options, BUILT.npm);

const npmCommand = ({ env }) => npmInstall(env);

/** What the formula leaves: the package in the Cellar, and its program linked on the PATH. */
function homebrewCommand({ home, bin, env }) {
  const cellar = join(home, "opt", "Cellar", "devcoach", "9.9.9", "libexec");
  npmInstall(env, "--prefix", cellar);
  const program = programOf(join(cellar, "lib", "node_modules", "devcoach"));
  chmodSync(program, 0o755);
  symlinkSync(program, join(bin, "devcoach"));
}

function standaloneCommand({ home, env }) {
  const app = join(home, "app");
  prepare(env, "unzip", "-q", BUILT.zip, "-d", app);
  chmodSync(join(app, "devcoach"), 0o755);
  env.PATH = `${app}:${env.PATH}`;
}

const SETTINGS = {
  "claude-code": ".claude/settings.json",
  "gemini-cli": ".gemini/settings.json",
  "codex-cli": ".codex/hooks.json",
};
const hooksInSettings = ({ home, env }, agent) => ({
  ...commandHooks(env, join(home, SETTINGS[agent]), agent),
  program: programOf(BUILT.plugin),
});

/** A `devcoach` put on the PATH by `addCommand`, which then installs itself in the agent. */
const commandThenInstall =
  (addCommand, agent, ...options) =>
  (computer) => {
    addCommand(computer);
    selfInstall(computer.env, "devcoach", "install", ...options);
    return hooksInSettings(computer, agent);
  };

function npxThenInstall(computer) {
  selfInstall(computer.env, "npx", "-y", `file:${BUILT.npm}`, "install", "--claude-code");
  return hooksInSettings(computer, "claude-code");
}

/**
 * `cueSays` is how a cue names devcoach to the agent: by a tool where there is a server, by the
 * command where there is none. `install` gives the hook entries, a way to fire them, and a devcoach
 * program to work on the same data. The names must not change: the history pairs the results of an
 * install by its name.
 */
export const INSTALLS = {
  "Claude Code plugin · MCP": {
    agent: "claude-code",
    cueSays: "skip_lesson",
    cueNeverSays: /devcoach(-cli)? api/,
    install: pluginWithServer,
  },
  "Claude Code plugin · CLI": {
    agent: "claude-code",
    cueSays: "devcoach-cli api",
    install: pluginWithCommands(BUILT.cliPlugin, "claude-code", "CLAUDE_PLUGIN_ROOT"),
  },
  "npm + devcoach install": {
    agent: "claude-code",
    cueSays: "skip_lesson",
    install: commandThenInstall(npmCommand, "claude-code", "--claude-code", "--transport", "mcp"),
  },
  "npm + install --transport cli": {
    agent: "claude-code",
    cueSays: "devcoach api",
    install: commandThenInstall(
      npmCommand,
      "claude-code",
      "--claude-code",
      "--transport",
      "cli",
      "--no-allow-api",
    ),
  },
  "Homebrew + devcoach install": {
    agent: "claude-code",
    cueSays: "skip_lesson",
    install: commandThenInstall(homebrewCommand, "claude-code", "--claude-code"),
  },
  "standalone zip (Windows/Scoop)": {
    agent: "claude-code",
    cueSays: "skip_lesson",
    install: commandThenInstall(standaloneCommand, "claude-code", "--claude-code"),
  },
  "npx (as install writes it)": {
    agent: "claude-code",
    cueSays: "skip_lesson",
    install: npxThenInstall,
  },
  "Gemini CLI extension": {
    agent: "gemini-cli",
    cueSays: "skip_lesson",
    install: pluginWithCommands(BUILT.geminiExtension, "gemini-cli", "extensionPath"),
  },
  "npm + install --gemini": {
    agent: "gemini-cli",
    cueSays: "skip_lesson",
    install: commandThenInstall(npmCommand, "gemini-cli", "--gemini"),
  },
  "Codex CLI plugin": {
    agent: "codex-cli",
    cueSays: "skip_lesson",
    install: pluginWithCommands(
      BUILT.codexPlugin,
      "codex-cli",
      "PLUGIN_ROOT",
      "CLAUDE_PLUGIN_ROOT",
    ),
  },
  "npm + install --codex": {
    agent: "codex-cli",
    cueSays: "skip_lesson",
    install: commandThenInstall(npmCommand, "codex-cli", "--codex"),
  },
};
