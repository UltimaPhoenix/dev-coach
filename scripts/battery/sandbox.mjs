// A devcoach that lives in a folder of its own: its commands, its hooks, its MCP server. It never
// reads or writes the real setup of this computer.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "./mcp-client.mjs";

/** How many operations devcoach offers, as MCP tools and through the shell alike. */
export const OPERATIONS = 33;

/** What a client that draws the lesson card itself says about itself (MCP Apps). */
export const MCP_APPS = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
};

const COMMAND_TIMEOUT_MS = 60_000;

/** True when devcoach did what `api` or a tool call asked. */
export const accepted = (answer) =>
  Boolean(answer) && answer.ok !== false && !answer.isError && !answer.error;

/** True when devcoach itself said no: a crash or a silence is no refusal. */
export const refused = (answer) => Boolean(answer) && !accepted(answer) && !answer.notJson;

/** The JSON in `text`, or undefined. */
export function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** This computer's environment without its devcoach settings, and with every home inside `home`. */
function isolatedEnv(home, data) {
  const inherited = Object.entries(process.env).filter(([name]) => !name.startsWith("DEVCOACH_"));
  return {
    ...Object.fromEntries(inherited),
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    XDG_CONFIG_HOME: join(home, ".config"),
    DEVCOACH_DIR: data,
    DEVCOACH_CLAUDE_DIR: join(home, "claude-history"),
    NO_COLOR: "1",
  };
}

/** The devcoach of `bin`, with its home and its data in `folder`. */
export function sandbox(folder, bin) {
  const home = join(folder, "home");
  const data = join(folder, "data");
  for (const dir of [home, data]) mkdirSync(dir, { recursive: true });
  const env = isolatedEnv(home, data);

  /** Runs a command to its end; one that never ends is neither a success nor a refusal. */
  function cli(args, { input = "", extraEnv = {} } = {}) {
    const run = spawnSync(process.execPath, [bin, ...args], {
      env: { ...env, ...extraEnv },
      encoding: "utf8",
      input,
      timeout: COMMAND_TIMEOUT_MS,
    });
    if (run.status === null) throw run.error ?? new Error(`${args[0]}: killed, ${run.signal}`);
    return { code: run.status, stdout: run.stdout, out: run.stdout + run.stderr };
  }

  /** Runs a command beside the others and resolves with its exit code. */
  function start(args, input = "") {
    const child = spawn(process.execPath, [bin, ...args], {
      env,
      stdio: ["pipe", "ignore", "ignore"],
    });
    child.stdin.on("error", () => {}); // a command that reads no input may end before it is sent
    child.stdin.end(input);
    return new Promise((resolve) => child.on("close", resolve));
  }

  /** One operation through the shell. `body` is an object, or text to send exactly as it is. */
  function api(operation, body) {
    const json = typeof body === "string" ? body : JSON.stringify(body);
    const { code, stdout, out } = cli(["api", operation, ...(body === undefined ? [] : [json])]);
    const answer = parsed(stdout) ?? { ok: false, notJson: true, error: out.slice(0, 120) };
    return { ...answer, code };
  }

  /** What a hook prints: an empty string is silence. */
  const hook = (name, session = "s1", payload = {}) =>
    cli([name], { input: JSON.stringify({ session_id: session, ...payload }) }).stdout.trim();

  /** Starts the MCP server, talks to it as a client with these capabilities, and stops it. */
  async function withServer(capabilities, conversation) {
    const server = startServer(process.execPath, [bin, "mcp"], env);
    try {
      const hello = await server.initialize("devcoach-battery", capabilities);
      return await conversation({ rpc: server.request, call: server.call, hello });
    } finally {
      server.kill();
    }
  }

  return { home, data, cli, start, api, hook, withServer };
}
