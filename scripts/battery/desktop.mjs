// Claude Desktop: starts the devcoach server the way the app does, from the app's own configuration
// and with the PATH an app gets, on a COPY of the data, and shows what the app's log says. It only
// reads the configuration and the log, and does not see the app: a drawn card is looked at by hand.
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { startServer } from "./mcp-client.mjs";
import { MCP_APPS } from "./sandbox.mjs";
import { checks, workdir } from "./shared.mjs";

const { check, section, note, allPassed, finish } = checks("Claude Desktop, without the app");
const home = homedir();
const CONFIG = join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json");
const LOG = join(home, "Library", "Logs", "Claude", "mcp-server-devcoach.log");
const PATHS = {
  "with the PATH of a Mac that has Homebrew":
    "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
  "with the minimal PATH of an app opened from the Dock": "/usr/bin:/bin:/usr/sbin:/sbin",
};
const withoutHome = (text) => String(text).replaceAll(home, "~");

function skip(reason) {
  note(`Skipped: ${reason}`);
  finish();
}

const claudeDesktopIsHere = () =>
  ["/Applications", join(home, "Applications")].some((dir) => existsSync(join(dir, "Claude.app")));

const configuredEntry = () =>
  existsSync(CONFIG) ? JSON.parse(readFileSync(CONFIG, "utf8")).mcpServers?.devcoach : undefined;

/** A copy of the data the entry uses, so that the server under test never writes to the real one. */
function copyOfTheData({ env }) {
  const copy = join(workdir("desktop"), "data");
  const real = env?.DEVCOACH_DIR ?? join(home, ".devcoach");
  if (existsSync(real)) cpSync(real, copy, { recursive: true });
  else mkdirSync(copy);
  return copy;
}

/** Starts the configured server with that PATH, checks it, and returns the version it declares. */
async function tryServer(entry, data, PATH) {
  const env = { HOME: home, PATH, ...entry.env, DEVCOACH_DIR: data };
  const server = startServer(entry.command, entry.args ?? [], env);
  try {
    const version = (await server.initialize("claude-ai", MCP_APPS))?.serverInfo?.version;
    const whyNot = withoutHome(server.errors().trim().split("\n")[0]);
    if (!check("the server starts", Boolean(version), version ?? whyNot)) return undefined;
    const tools = (await server.request("tools/list", {}))?.tools ?? [];
    note(`${tools.length} tools`);
    const briefing = (await server.call("get_briefing"))?.structuredContent;
    check("it reads the profile", Boolean(briefing?.profile));
    if (tools.find((tool) => tool.name === "log_lesson")?._meta?.ui)
      check("the app draws the card", briefing?.lesson_format?.shown_by === "devcoach");
    else note("this version has no card drawn by the app yet");
    return version;
  } finally {
    server.kill();
  }
}

function showLog() {
  section("Claude Desktop's log");
  if (!existsSync(LOG)) {
    note("there is none yet");
    return;
  }
  const telling = readFileSync(LOG, "utf8")
    .trim()
    .split("\n")
    .filter((line) => /devcoach \d|error|fail|spawn/i.test(line));
  for (const line of telling.slice(-6)) note(withoutHome(line).slice(0, 220));
}

if (process.platform !== "darwin") skip("this check knows where Claude Desktop is on macOS only");
if (!claudeDesktopIsHere()) skip("Claude Desktop is not on this computer");

const entry = configuredEntry();
if (!entry)
  skip(
    "devcoach is not in its configuration (`npm run lab` adds it; `extension` is a check apart)",
  );

check(
  "devcoach is in the configuration",
  entry.command,
  withoutHome([entry.command, ...(entry.args ?? [])].join(" ")),
);
// The version tried is the one Claude Desktop is configured with, not the one of the code.
let build = "?";
const data = copyOfTheData(entry);
for (const [title, PATH] of Object.entries(PATHS)) {
  section(title);
  build = (await tryServer(entry, data, PATH)) ?? build;
}
showLog();
const result = {
  id: "desktop",
  area: "server",
  agent: "claude-desktop",
  level: "protocol",
  build,
  commit: null,
  install: "as configured on this computer",
  outcome: allPassed() ? "ok" : "failed",
};
console.log(`@check ${JSON.stringify(result)}`);
finish();
