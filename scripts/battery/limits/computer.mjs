// What devcoach finds on the computer: a port already taken, its own plugin, an earlier install,
// settings files that are damaged. The home folder is always the work folder's.
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { parsed } from "../sandbox.mjs";
import { withProfile } from "./samples.mjs";

const isWindows = process.platform === "win32";
const BROKEN_JSON = "{ broken,,";
const DASHBOARD_START_MS = 10_000;
/** A hook of the CLI setup: one command line, or a list of arguments on Windows. */
const NAMES_CLI = /transport cli|"cli"/;

/** A server on a port of the system's choice: the port is free on any computer. */
async function listen(answer) {
  const server = createServer(answer).listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}

async function freePort() {
  const server = await listen();
  const { port } = server.address();
  server.close();
  await once(server, "close");
  return port;
}

async function dashboardAnswers(port) {
  const deadline = Date.now() + DASHBOARD_START_MS;
  while (Date.now() < deadline) {
    const ping = await fetch(`http://127.0.0.1:${port}/ping`).catch(() => null);
    if (ping?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function dashboardPorts({ section, check, fresh }) {
  section("the dashboard's port");
  const devcoach = withProfile(fresh("ports"));
  const otherProgram = await listen((_request, response) => response.end("another program"));
  const taken = otherProgram.address().port;
  await devcoach.withServer({}, async ({ call }) => {
    const created = await call("create_course", {
      title: "Course",
      topic_id: "sql",
      goal: "Read a query plan",
    });
    const course_id = created.structuredContent.id;
    const start = Date.now();
    const answer = (await call("open_ui", { port: taken, course_id, open: true }))
      .structuredContent;
    check(
      "taken by another program: the browser is not opened, and the answer says so",
      answer?.opened === false && /Try another port/.test(answer?.note ?? ""),
      `${Date.now() - start} ms`,
    );
    for (const port of [80, 70000]) {
      const refusal = await call("open_ui", { port });
      check(`port ${port}: refused`, /out of valid range/.test(refusal.content[0].text));
    }
    const stopped = (await call("stop_ui", { port: taken })).structuredContent?.stopped;
    check("stop_ui does not stop another program", stopped === false);
  });
  otherProgram.close();

  const port = await freePort();
  await devcoach.withServer({}, async ({ call }) => {
    const first = (await call("open_ui", { port })).structuredContent;
    await dashboardAnswers(port);
    const second = (await call("open_ui", { port })).structuredContent;
    check(
      "a second start on the same port finds the running one",
      first?.dashboard === "started" && second?.dashboard === "running",
    );
    const stopped = (await call("stop_ui", { port })).structuredContent?.stopped;
    check("stop_ui stops it", stopped === true);
  });
}

/** Claude Code's files in a home folder, read again at each question. */
function claudeCode(home) {
  const read = (file) => (existsSync(file) ? parsed(readFileSync(file, "utf8")) : undefined);
  const settingsFile = join(home, ".claude", "settings.json");
  const skillFolder = join(home, ".claude", "skills", "devcoach");
  const settings = () => read(settingsFile) ?? {};
  return {
    settingsFile,
    settings,
    server: () => read(join(home, ".claude.json"))?.mcpServers?.devcoach,
    stopHooks: () => JSON.stringify(settings().hooks ?? {}).match(/stop-hook/g)?.length ?? 0,
    hasSkill: () => existsSync(skillFolder),
    skill: () => readFileSync(join(skillFolder, "SKILL.md"), "utf8"),
  };
}

/** The line of an output that matches, as the detail of a check. */
const lineWith = (out, pattern) =>
  out
    .split("\n")
    .find((line) => pattern.test(line))
    ?.trim();

function besideThePlugin({ section, check, fresh }) {
  section("beside the plugin: nothing twice, and the permission rule");
  const devcoach = fresh("plugin");
  const claude = claudeCode(devcoach.home);
  mkdirSync(dirname(claude.settingsFile), { recursive: true });
  for (const plugin of ["devcoach", "devcoach-cli"]) {
    const enabledPlugins = { [`${plugin}@ultimaphoenix`]: true };
    writeFileSync(claude.settingsFile, JSON.stringify({ enabledPlugins }));
    // An empty PATH: the real `claude` of this computer must not be found.
    const { out } = devcoach.cli(["install", "--claude-code"], { extraEnv: { PATH: "" } });
    check(
      `install with the ${plugin} plugin: no second server`,
      /Skipped/.test(out) && !claude.server() && !claude.settings().hooks,
      lineWith(out, /MCP server/),
    );
  }
  const extraEnv = { DEVCOACH_COMMAND: "devcoach-cli" };
  devcoach.cli(["allow-api"], { extraEnv });
  const permissions = JSON.stringify(claude.settings().permissions);
  check(
    "allow-api adds one rule, its own",
    permissions === '{"allow":["Bash(devcoach-cli api *)"]}',
    permissions,
  );
  devcoach.cli(["allow-api", "--remove"], { extraEnv });
  check("and takes it away", claude.settings().permissions === undefined);
}

/** Puts a `devcoach` command that runs `bin` in a new folder, and returns that folder. */
function commandFolder(parent, bin) {
  const folder = join(parent, "bin");
  mkdirSync(folder);
  const [name, script] = isWindows
    ? ["devcoach.cmd", `@"${process.execPath}" "${bin}" %*\r\n`]
    : ["devcoach", `#!/bin/sh\nexec "${process.execPath}" "${bin}" "$@"\n`];
  writeFileSync(join(folder, name), script, { mode: 0o755 });
  return folder;
}

/** Runs devcoach with that command as the only one on the PATH: no real `claude` is found. */
function installer(devcoach, bin) {
  const extraEnv = {
    PATH: commandFolder(dirname(devcoach.home), bin),
    DEVCOACH_DIR: join(devcoach.home, ".devcoach"),
  };
  return (...args) => devcoach.cli(args, { extraEnv });
}

function changesOfSetup({ section, check, fresh, bin }) {
  section("install: from one setup to the other, and back out");
  const devcoach = fresh("install");
  const claude = claudeCode(devcoach.home);
  const run = installer(devcoach, bin);
  const toClaudeCode = (...options) => run("install", "--claude-code", ...options);

  toClaudeCode("--transport", "mcp");
  check(
    "mcp: the server and the hook",
    claude.server() && claude.stopHooks() === 1,
    `${JSON.stringify(claude.server())?.slice(0, 80)} · ${claude.stopHooks()} hook`,
  );
  toClaudeCode("--transport", "mcp");
  check("again: nothing twice", claude.stopHooks() === 1);

  toClaudeCode("--transport", "cli", "--allow-api");
  const hooks = claude.settings().hooks;
  check(
    "mcp → cli: the server is gone, the hook names the setup",
    !claude.server() && claude.stopHooks() === 1 && NAMES_CLI.test(JSON.stringify(hooks)),
    `server ${JSON.stringify(claude.server())} · ${JSON.stringify(hooks?.Stop)?.slice(0, 120)}`,
  );
  const { permissions } = claude.settings();
  check(
    "cli: the rule covers devcoach api only",
    JSON.stringify(permissions?.allow) === '["Bash(devcoach api *)"]',
    JSON.stringify(permissions),
  );
  check("cli: the skill speaks of the shell", /devcoach api/.test(claude.skill()));
  toClaudeCode();
  check(
    "with no --transport it stays cli",
    !claude.server() && NAMES_CLI.test(JSON.stringify(claude.settings().hooks?.Stop)),
  );

  toClaudeCode("--transport", "mcp");
  check(
    "cli → mcp: the server is back, one hook, the skill speaks of tools",
    claude.server() &&
      claude.stopHooks() === 1 &&
      !/devcoach api get_briefing/.test(claude.skill()),
    `rules left: ${JSON.stringify(claude.settings().permissions?.allow ?? [])}`,
  );
  run("uninstall", "--claude-code");
  check(
    "uninstall: nothing is left",
    !claude.server() && claude.stopHooks() === 0 && !claude.hasSkill(),
    JSON.stringify(claude.settings()),
  );
}

function desktopFolder(home) {
  if (process.platform === "darwin") return join(home, "Library", "Application Support", "Claude");
  return isWindows ? join(home, "AppData", "Roaming", "Claude") : join(home, ".config", "Claude");
}

function damagedSettings({ section, check, fresh, bin }) {
  section("install: settings files that are damaged");
  const devcoach = fresh("damaged-settings");
  const run = installer(devcoach, bin);
  for (const [what, file, options, said] of [
    [
      "Claude Code's settings.json",
      claudeCode(devcoach.home).settingsFile,
      ["--claude-code", "--transport", "mcp"],
      /Hooks/,
    ],
    [
      "Claude Desktop's configuration",
      join(desktopFolder(devcoach.home), "claude_desktop_config.json"),
      ["--claude-desktop"],
      /server/i,
    ],
  ]) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, BROKEN_JSON);
    const { out } = run("install", ...options);
    check(
      `${what}: not overwritten`,
      readFileSync(file, "utf8") === BROKEN_JSON,
      lineWith(out, said),
    );
  }
}

export async function computer(context) {
  await dashboardPorts(context);
  besideThePlugin(context);
  changesOfSetup(context);
  damagedSettings(context);
}
