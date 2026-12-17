// The Claude Desktop extension, without the app. It runs on the Node inside Claude Desktop, which
// refuses to start other programs as Node: the dashboard has to run in the server's own process.
// Here the process says it is Electron, and runs the bundle the plugin and the extension share.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { startServer } from "./mcp-client.mjs";
import { checks, REPO, tilde, workdir } from "./shared.mjs";

const { check, section, allPassed, finish } = checks("the Claude Desktop extension, simulated");
const bundle = join(REPO, "dist-plugin", "devcoach", "dist", "bin.js");
if (!existsSync(bundle)) throw new Error(`no ${tilde(bundle)}: run \`npm run battery -- build\``);

const POSE_AS_ELECTRON = `data:text/javascript,${encodeURIComponent(`
  const own = Object.getOwnPropertyDescriptor(process, "versions");
  const value = { ...process.versions, electron: "40.0.0" };
  Object.defineProperty(process, "versions", { ...own, value });
`)}`;

/** A port nobody listens on, so that an answer can only come from the dashboard started here. */
const freePort = () =>
  new Promise((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
const wait = (ms, value) => new Promise((resolve) => setTimeout(resolve, ms, value));

const port = await freePort();
const dashboard = () =>
  fetch(`http://127.0.0.1:${port}/lessons`, { signal: AbortSignal.timeout(1500) }).then(
    (response) => response.status,
    () => "closed",
  );
/** Waits up to three seconds for the dashboard to be as wanted, and says how it is. */
async function dashboardWhen(wanted) {
  for (let tries = 0; tries < 30 && (await dashboard()) !== wanted; tries += 1) await wait(100);
  return dashboard();
}

section("the dashboard on Claude Desktop's Node");
const home = workdir("extension-home");
const env = {
  ...process.env,
  HOME: home,
  USERPROFILE: home,
  DEVCOACH_DIR: join(workdir("extension"), "data"),
};
let strays = 0;
const onStray = () => {
  strays += 1;
};
const server = startServer(process.execPath, ["--import", POSE_AS_ELECTRON, bundle, "mcp"], env, {
  onStray,
});
await server.initialize("claude-ai");
await server.call("open_ui", { port });
check("the dashboard opens", (await dashboardWhen(200)) === 200);
await server.call("stop_ui", { port });
check("and stops", (await dashboardWhen("closed")) === "closed");
await server.call("open_ui", { port });
await dashboardWhen(200);
server.closeInput();
const end = await Promise.race([server.exited, wait(5000, "still running")]);
check(
  "nothing is left running once the chat is closed",
  end === 0 && (await dashboard()) === "closed",
  String(end),
);
check("nothing but the protocol on its channel", strays === 0, String(strays));
server.kill();
if ((await dashboard()) !== "closed")
  spawnSync(process.execPath, [bundle, "ui", "--stop", "--port", String(port)], { env });

const entry = {
  id: "extension/dashboard",
  area: "dashboard",
  agent: "claude-desktop",
  level: "protocol",
  install: "extension",
  outcome: allPassed() ? "ok" : "failed",
};
console.log(`@check ${JSON.stringify(entry)}`);
finish();
