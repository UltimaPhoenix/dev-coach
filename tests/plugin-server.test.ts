import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The devcoach of a Claude Code plugin, started by the Claude desktop app (core/plugin-server.ts):
// the entry `devcoach install --claude-desktop` writes when it runs from a plugin on a computer with
// no `devcoach` command (a workaround: dev-coach#268). The bundle in these plugin folders is a
// stand-in that says it ran.
const home = realpathSync(mkdtempSync(join(tmpdir(), "dc-plugins-")));
const root = join(home, ".claude", "plugins");
const folderOf = (version: string) => join(root, "cache", "ultimaphoenix", "devcoach", version);

// This process runs from the sources: here it is the plugin's bundle.
vi.mock("../src/core/runtime", async (original) => {
  const actual = await original<typeof import("../src/core/runtime")>();
  return {
    ...actual,
    describeRuntime: () => ({
      ...actual.describeRuntime(),
      entry: folderOf("3.0.0"),
      where: actual.classifyPath(join(folderOf("3.0.0"), "dist", "bin.js")),
    }),
  };
});

const { OPERATIONS } = await import("../src/api/operations");
const { cmdInstall, cmdUninstall, doctorLines } = await import("../src/cli/install");
const desktop = await import("../src/core/claude-desktop");
const server = await import("../src/core/plugin-server");

const ID = "devcoach@ultimaphoenix";
/** A link needs a privilege on Windows. */
const noLinks = process.platform === "win32";
/** A path as `connect` quotes it for a shell. */
const word = (path: string) => (process.platform === "win32" ? `"${path}"` : `'${path}'`);
const record = (...installs: object[]) =>
  writeFileSync(
    join(root, "installed_plugins.json"),
    JSON.stringify({ version: 2, plugins: installs.length ? { [ID]: installs } : {} }),
  );
const install = (version: string, scope = "user") => ({ scope, installPath: folderOf(version) });
function plugin(version: string): void {
  mkdirSync(join(folderOf(version), "dist"), { recursive: true });
  mkdirSync(join(folderOf(version), ".claude-plugin"), { recursive: true });
  writeFileSync(
    join(folderOf(version), ".claude-plugin", "plugin.json"),
    JSON.stringify({ name: "devcoach", version }),
  );
  writeFileSync(
    join(folderOf(version), "dist", "bin.js"),
    `console.log(JSON.stringify(["${version}", ...process.argv.slice(1)]));`,
  );
  writeFileSync(join(folderOf(version), "package.json"), '{"type":"module"}');
}
const TARGETS = { claudeCode: false, claudeDesktop: true, gemini: false, codex: false };
const entry = () => desktop.devcoachDesktopEntry();
/** Starts the registered entry, as the desktop app does. */
const start = () => {
  const { command, args } = entry() ?? { command: "", args: [] };
  return spawnSync(command, args, { encoding: "utf8" });
};
const quietly = async (run: () => Promise<unknown>) => {
  const lines: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((line = "") => {
    lines.push(String(line));
  });
  await run().finally(() => spy.mockRestore());
  return lines.join("\n");
};
const connect = () =>
  quietly(() => cmdInstall({ ...TARGETS, force: true, skipHook: false, transport: null }));

beforeEach(() => {
  vi.stubEnv("PATH", dirname(process.execPath) === "/usr/bin" ? "" : "/usr/bin:/bin");
  plugin("3.0.0");
  record(install("3.0.0"));
});

describe("the plugin's own devcoach in the Claude desktop app", () => {
  it("tells a plugin's folder from any other", () => {
    expect(server.claudePluginOf(folderOf("3.0.0"))).toEqual({ id: ID, root });
    expect(server.claudePluginOf(join(home, "node_modules", "devcoach"))).toBeNull();
    expect(server.claudePluginOf(join(home, ".claude", "plugins", "x", "y", "z"))).toBeNull();
  });

  it("install registers it, and the entry runs the copy Claude Code records now", async () => {
    expect(await connect()).toContain("your Claude Code plugin's own copy");
    expect(entry()?.args).toEqual([server.PLUGIN_SERVER, "mcp"]);
    expect(JSON.stringify(entry())).not.toMatch(/npx|3\.0\.0/); // no download, no versioned folder
    const bundle = (version: string) => join(folderOf(version), "dist", "bin.js");
    expect(JSON.parse(start().stdout)).toEqual(["3.0.0", bundle("3.0.0"), "mcp"]);
    expect(desktop.devcoachInDesktop()).toEqual({ presence: "entry", version: "3.0.0" });

    plugin("3.0.1"); // an update: a new folder, and the user's install before a project's
    record(install("3.0.0", "project"), install("3.0.1"));
    expect(JSON.parse(start().stdout)[0]).toBe("3.0.1");
    expect(server.pluginServed()).toEqual({ id: ID, folder: folderOf("3.0.1") });
    expect(desktop.devcoachInDesktop().version).toBe("3.0.1");
    expect(doctorLines().join("\n")).toContain(
      `it starts the devcoach of the Claude Code plugin ${ID}`,
    );
  });

  it("says why it cannot start, and installs nothing", async () => {
    await connect();
    const failure = () => {
      const { status, stdout, stderr } = start();
      expect([status, stdout]).toEqual([1, ""]);
      return stderr;
    };
    record();
    expect(failure()).toBe(
      `devcoach cannot start: the Claude Code plugin ${ID} is no longer installed.\n`,
    );
    expect(server.pluginServed()).toEqual({ id: ID, folder: null });
    expect(desktop.devcoachInDesktop()).toEqual({ presence: "missing", version: null });
    expect(doctorLines().join("\n")).toContain(
      `the Claude Code plugin it starts (${ID}) is not installed`,
    );
    record(install("9.9.9"));
    expect(failure()).toContain("is not complete: no ");
    writeFileSync(join(root, "installed_plugins.json"), "{ not json");
    expect(failure()).toContain("Claude Code's list of plugins cannot be read");
    const text = readFileSync(server.PLUGIN_SERVER, "utf8");
    expect(text).not.toMatch(/child_process|npm |npx|fetch\(/);
  });

  it("passes over a broken line of Claude Code's record, and a folder that is gone", async () => {
    await connect();
    writeFileSync(
      join(root, "installed_plugins.json"),
      JSON.stringify({
        plugins: { [ID]: [null, { scope: "user" }, install("9.9.9"), install("3.0.0", "project")] },
      }),
    );
    expect(JSON.parse(start().stdout)[0]).toBe("3.0.0");
    expect(server.pluginServed()?.folder).toBe(folderOf("3.0.0"));
  });

  it("an entry with nothing left to start is no devcoach: it is offered again, and renewed", async () => {
    await connect();
    rmSync(server.PLUGIN_SERVER); // the data folder deleted to start over
    expect(desktop.devcoachInDesktop().presence).toBe("missing");
    expect(doctorLines().join("\n")).toContain("the file it runs is gone");
    const again = () =>
      quietly(() => cmdInstall({ ...TARGETS, force: false, skipHook: false, transport: null }));
    await again();
    expect(desktop.devcoachInDesktop()).toEqual({ presence: "entry", version: "3.0.0" });

    record(); // the plugin removed, then a `devcoach` command installed: no --force needed
    const bin = mkdtempSync(join(tmpdir(), "dc-bin-"));
    writeFileSync(join(bin, noLinks ? "devcoach.cmd" : "devcoach"), "", { mode: 0o755 });
    vi.stubEnv("PATH", bin);
    await again();
    expect(entry()?.args).not.toContain(server.PLUGIN_SERVER);
  });

  it("the entry goes with the data it needs, and the file stays while the entry may be there", async () => {
    await connect();
    const config = desktop.claudeDesktopConfigPath();
    const good = readFileSync(config, "utf8");
    writeFileSync(config, "{ not json");
    const remove = (what: object) =>
      quietly(async () =>
        cmdUninstall({ ...TARGETS, all: false, data: false, yes: true, ...what }),
      );
    await remove({});
    expect(existsSync(server.PLUGIN_SERVER)).toBe(true);
    writeFileSync(config, good);
    await remove({ claudeCode: true, claudeDesktop: false, data: true });
    expect(entry()).toBeNull();
    expect(existsSync(server.PLUGIN_SERVER)).toBe(false);
  });

  it("create_app offers it, doctor names the step, and uninstall takes it away", async () => {
    await connect();
    const out = await quietly(async () =>
      cmdUninstall({ ...TARGETS, all: false, data: false, yes: true }),
    );
    expect(out).toContain("Claude Desktop");
    expect(entry()).toBeNull();
    expect(server.pluginServed()).toBeNull();
    expect(doctorLines().join("\n")).toContain("add it with /devcoach:app connect in Claude Code");
    const operation = OPERATIONS.find((one) => one.name === "create_app");
    const answer = await operation?.run(operation.input.parse({}));
    if (!answer?.ok) throw new Error("create_app failed");
    const made = answer.result as { path: string; desktop_app: { connect: string } };
    const bundle = join(folderOf("3.0.0"), "dist", "bin.js");
    expect(made.desktop_app.connect).toBe(`node ${word(bundle)} install --claude-desktop`);
    const page = readFileSync(made.path, "utf8");
    expect(page).toContain('"connect":{"where":"claude-code","run":"/devcoach:app connect"}');
    expect(page).not.toContain(home); // the page is uploaded: no path of this computer in it
  });

  it.skipIf(noLinks)("a devcoach command on the PATH is the one it registers", async () => {
    const bin = mkdtempSync(join(tmpdir(), "dc-bin-"));
    symlinkSync(process.execPath, join(bin, "devcoach")); // any program will do
    vi.stubEnv("PATH", bin);
    await connect();
    expect(entry()).toEqual({ command: join(bin, "devcoach"), args: ["mcp"] });
  });

  it.skipIf(noLinks)("starts Node by a path that outlives an upgrade of it", () => {
    const bin = mkdtempSync(join(tmpdir(), "dc-node-"));
    symlinkSync(process.execPath, join(bin, "node"));
    expect(server.lastingNode(`/no/such:${bin}`)).toBe(join(bin, "node"));
    expect(server.lastingNode("/no/such")).toBe(realpathSync(process.execPath));
    expect(server.lastingNode("", "/no/such/node")).toBe("/no/such/node");
  });
});
