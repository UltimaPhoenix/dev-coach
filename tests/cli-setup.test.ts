// The full-CLI setup: an agent with a shell and NO MCP server. `install --transport cli` writes
// hooks that say so, the skill for that transport and (asked, never on its own) one permission
// rule; it takes an MCP registration away, so that the two setups are never wired at once;
// `uninstall` is its inverse and `doctor` reads the setup back from the hook entries.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Scripted answers for install's questions (declared before the CLI is imported).
let answers: string[] = [];
/** A folder to say this devcoach runs from, as it does inside a plugin. Null: where it is. */
const runsFrom = vi.hoisted(() => ({ plugin: null as string | null }));
vi.mock("../src/core/runtime", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/core/runtime")>();
  return {
    ...real,
    describeRuntime: () =>
      real.describeRuntime(runsFrom.plugin ? { codePath: `${runsFrom.plugin}/dist/bin.js` } : {}),
  };
});
vi.mock("node:readline/promises", () => ({
  createInterface: () => ({
    question: async () => answers.shift() ?? "",
    close: () => {},
    once: () => {},
    off: () => {},
  }),
}));

import {
  API_PERMISSION_RULE,
  addApiPermission,
  apiPermissionIn,
  checkShellCommand,
  removeApiPermission,
} from "../src/cli/cli-setup";
import { runCli } from "../src/cli/commands";
import { inspectSkillCopy } from "../src/cli/skill-copy";
import { adoptTransport, hookFlags, transportNamedIn } from "../src/cli/transport";
import { DEFAULT_TRANSPORT, readSkill, readSkillFiles } from "../src/skill";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = (): string => process.env.HOME as string;
const at = (...path: string[]): string => join(home(), ...path);
const readJson = (path: string): any => JSON.parse(readFileSync(path, "utf8"));
const writeJson = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
};

const settings = (): string => at(".claude", "settings.json");
const claudeJson = (): string => at(".claude.json");
const claudeSkill = (): string => at(".claude", "skills", "devcoach");
const agentsSkill = (): string => at(".agents", "skills", "devcoach");
const geminiSettings = (): string => at(".gemini", "settings.json");
const codexHooks = (): string => at(".codex", "hooks.json");
const codexToml = (): string => at(".codex", "config.toml");

/** A throwaway PATH directory holding `name`: the only command a run will find. */
function fakeBin(name: string, script: string): string {
  const dir = mkdtempSync(join(tmpdir(), "dc-bin-"));
  writeFileSync(join(dir, name), script, { mode: 0o755 });
  return dir;
}
/** A `devcoach` the agent's shell would find, and that knows `api`. */
const devcoachOnPath = (): string => fakeBin("devcoach", "#!/bin/sh\nexit 0\n");

interface Run {
  out: string;
  code: number | null;
}
/** One CLI run with `path` as the whole PATH; `tty` decides whether install may ask. */
async function run(
  args: string[],
  path: string,
  tty = false,
  replies: string[] = [],
): Promise<Run> {
  const lines: string[] = [];
  const spies = [
    vi.spyOn(console, "log").mockImplementation((...a) => lines.push(a.join(" "))),
    vi.spyOn(console, "error").mockImplementation((...a) => lines.push(a.join(" "))),
    vi.spyOn(process.stdout, "write").mockImplementation(((chunk: any) => {
      lines.push(String(chunk));
      return true;
    }) as never),
    vi.spyOn(process.stderr, "write").mockImplementation(((chunk: any) => {
      lines.push(String(chunk));
      return true;
    }) as never),
  ];
  let code: number | null = null;
  const exit = vi.spyOn(process, "exit").mockImplementation(((c?: number) => {
    code = c ?? 0;
    throw new Error("__exit__");
  }) as never);
  const saved = { argv: process.argv, path: process.env.PATH, tty: process.stdin.isTTY };
  process.argv = ["node", "bin", ...args];
  process.env.PATH = path;
  process.stdin.isTTY = tty;
  answers = [...replies];
  try {
    await runCli();
  } catch (err) {
    if ((err as Error).message !== "__exit__") throw err;
  } finally {
    process.argv = saved.argv;
    process.env.PATH = saved.path;
    process.stdin.isTTY = saved.tty;
    for (const spy of [...spies, exit]) spy.mockRestore();
  }
  return { out: lines.join("\n"), code };
}

/** Every devcoach wiring a test may have left in this file's sandbox home. */
beforeEach(() => {
  for (const path of [".claude", ".claude.json", ".agents", ".gemini", ".codex"])
    rmSync(at(path), { recursive: true, force: true });
});

const hookCommands = (file: string, event: string): string[] =>
  (readJson(file).hooks?.[event] ?? []).flatMap((entry: any) =>
    entry.hooks.map((h: any) => [h.command, ...(h.args ?? [])].join(" ")),
  );

describe("a hook entry names its setup", () => {
  it("the flag: nothing for the MCP setup, `--transport cli` for the other", () => {
    expect(hookFlags("mcp")).toEqual([]);
    expect(hookFlags("cli")).toEqual(["--transport", "cli"]);
    expect(transportNamedIn(["--transport", "cli"])).toBe("cli");
    expect(transportNamedIn("devcoach stop-hook --transport cli".split(" "))).toBe("cli");
    expect(transportNamedIn(["--transport", "pigeon"])).toBeNull();
    expect(transportNamedIn(["--transport"])).toBeNull();
    expect(transportNamedIn([])).toBeNull();
    expect(DEFAULT_TRANSPORT).toBe("mcp");
  });

  it("a hook process adopts what its entry says: the flags win over the inherited variables", () => {
    const env: NodeJS.ProcessEnv = {};
    adoptTransport([], env);
    expect(env).toEqual({});
    adoptTransport(["--transport", "cli"], env);
    expect(env).toEqual({ DEVCOACH_TRANSPORT: "cli" });
    adoptTransport(["--transport", "mcp", "--command", "devcoach-cli"], env);
    expect(env).toEqual({ DEVCOACH_TRANSPORT: "mcp", DEVCOACH_COMMAND: "devcoach-cli" });
    // a flag that names nothing leaves the process as it was
    adoptTransport(["--transport", "pigeon", "--command", "--transport"], env);
    adoptTransport(["--command"], env);
    expect(env).toEqual({ DEVCOACH_TRANSPORT: "mcp", DEVCOACH_COMMAND: "devcoach-cli" });
  });

  it("src/bin.ts adopts it before the hooks load", () => {
    const bin = readFileSync(join(root, "src", "bin.ts"), "utf8");
    const adopted = bin.indexOf("adoptTransport(process.argv.slice(3))");
    expect(adopted).toBeGreaterThan(0);
    expect(adopted).toBeLessThan(bin.indexOf('import("./cli/hooks")'));
    // what bin.ts loads before anything else imports nothing that could fail on an old Node
    const source = readFileSync(join(root, "src", "cli", "transport.ts"), "utf8");
    expect([...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1])).toEqual(["../api/transport"]);
    expect(readFileSync(join(root, "src", "api", "transport.ts"), "utf8")).not.toMatch(/^import /m);
  });

  // The real process: the cue a model reads names commands only when the entry says so.
  it("the real hook process words its cue for the setup its entry names", () => {
    const tsx = join(root, "node_modules", "tsx", "dist", "cli.mjs");
    const hook = (args: string[], env: Record<string, string> = {}): string => {
      const fresh = mkdtempSync(join(tmpdir(), "dc-hook-"));
      const ran = spawnSync(process.execPath, [tsx, join(root, "src", "bin.ts"), ...args], {
        cwd: root,
        encoding: "utf8",
        input: JSON.stringify({ session_id: "s1", permission_mode: "default" }),
        env: { ...process.env, HOME: fresh, USERPROFILE: fresh, NO_COLOR: "1", ...env },
      });
      expect(ran.status).toBe(0);
      return JSON.parse(ran.stdout).hookSpecificOutput.additionalContext;
    };
    expect(hook(["stop-hook"])).toContain("call get_onboarding");
    const cli = hook(["stop-hook", "--transport", "cli"]);
    expect(cli).toContain("run `devcoach api get_onboarding`");
    expect(cli).not.toContain("MCP tool");
    expect(hook(["stop-hook", "--transport", "cli", "--command", "devcoach-cli"])).toContain(
      "run `devcoach-cli api get_onboarding`",
    );
    // the variable alone still selects the setup; the entry's flag wins over it
    expect(hook(["stop-hook"], { DEVCOACH_TRANSPORT: "cli" })).toContain(
      "devcoach api get_onboarding",
    );
    expect(hook(["stop-hook", "--transport", "mcp"], { DEVCOACH_TRANSPORT: "cli" })).toContain(
      "call get_onboarding",
    );
  });
});

describe("the permission rule", () => {
  it("is added beside the user's own rules and removed alone", () => {
    const data: any = { permissions: { allow: ["Bash(npm run *)"], deny: ["Read(./.env)"] }, x: 1 };
    expect(apiPermissionIn(data)).toBeNull();
    addApiPermission(data);
    expect(data.permissions.allow).toEqual(["Bash(npm run *)", "Bash(devcoach api *)"]);
    expect(apiPermissionIn(data)).toBe(API_PERMISSION_RULE);
    expect(removeApiPermission(data)).toBe(true);
    expect(data).toEqual({
      permissions: { allow: ["Bash(npm run *)"], deny: ["Read(./.env)"] },
      x: 1,
    });
    expect(removeApiPermission(data)).toBe(false);

    const bare: any = {};
    addApiPermission(bare);
    expect(bare).toEqual({ permissions: { allow: [API_PERMISSION_RULE] } });
    expect(removeApiPermission(bare)).toBe(true);
    expect(bare).toEqual({}); // what install created goes whole
    expect(removeApiPermission({ permissions: { allow: "nonsense" } })).toBe(false);
  });

  it("a wider rule of the user's already covers it, and is never removed", () => {
    for (const rule of ["Bash(devcoach *)", "Bash(devcoach api:*)", "Bash(devcoach:*)", "Bash"]) {
      const data = { permissions: { allow: [rule] } };
      expect(apiPermissionIn(data)).toBe(rule);
      expect(removeApiPermission(data)).toBe(rule === API_PERMISSION_RULE);
      expect(data.permissions.allow).toEqual([rule]);
    }
    expect(apiPermissionIn({ permissions: { allow: ["Bash(devcoach apix *)"] } })).toBeNull();
  });

  it("is the rule the CLI skill pre-approves for its own turn, and no wider", () => {
    const skill = readSkill("cli").replaceAll("\r\n", "\n");
    const frontMatter = skill.slice(0, skill.indexOf("\n---\n", 4));
    expect(frontMatter.endsWith(`allowed-tools: ${API_PERMISSION_RULE}`)).toBe(true);
    expect(readSkill("mcp")).not.toContain("allowed-tools");
  });
});

describe("the command the agent's shell must find", () => {
  const has = (): boolean => true;
  it("is refused when absent, in npx's cache, or older than `api`", () => {
    expect(checkShellCommand(null, has)).toMatchObject({ ok: false });
    expect(checkShellCommand(null, has).findings[0]?.text).toContain("is not on this shell's PATH");
    const npx = checkShellCommand("/Users/x/.npm/_npx/abc/node_modules/.bin/devcoach", has);
    expect(npx.ok).toBe(false);
    expect(npx.findings[0]?.text).toContain("npx's cache");
    const old = checkShellCommand("/opt/homebrew/bin/devcoach", () => false);
    expect(old.ok).toBe(false);
    expect(old.findings[0]?.text).toContain("has no `api` command");
  });

  it("is accepted where it lasts; an fnm shell directory is said", () => {
    const ok = checkShellCommand("/opt/homebrew/bin/devcoach", has);
    expect(ok).toEqual({
      ok: true,
      findings: [
        { level: "ok", text: "the agent's shell finds `devcoach`: /opt/homebrew/bin/devcoach" },
      ],
    });
    const fnm = checkShellCommand("/Users/x/.local/state/fnm_multishells/1_2/bin/devcoach", has);
    expect(fnm.ok).toBe(true);
    expect(fnm.findings.map((f) => f.level)).toEqual(["ok", "warn"]);
  });

  it("asks the real command: one that answers `api --help` has it", () => {
    expect(checkShellCommand(join(devcoachOnPath(), "devcoach")).ok).toBe(true);
    const old = join(fakeBin("devcoach", "#!/bin/sh\nexit 2\n"), "devcoach");
    expect(checkShellCommand(old).ok).toBe(false);
  });
});

describe("install --transport cli: Claude Code", () => {
  it("is refused, with nothing written, when the agent's shell could not run `devcoach api`", async () => {
    const none = await run(
      ["install", "--transport", "cli"],
      mkdtempSync(join(tmpdir(), "dc-nobin-")),
    );
    expect(none.out).toContain("CLI setup: no MCP server");
    expect(none.out).toContain("✗ `devcoach` is not on this shell's PATH");
    expect(none.out).toContain("Nothing was changed for this client.");
    const old = await run(
      ["install", "--transport", "cli"],
      fakeBin("devcoach", "#!/bin/sh\nexit 2\n"),
    );
    expect(old.out).toContain("has no `api` command");
    for (const path of [settings(), claudeSkill(), claudeJson()])
      expect(existsSync(path)).toBe(false);
  });

  it("writes hooks that say so and the CLI skill, registers no server and removes an earlier one", async () => {
    const path = devcoachOnPath();
    writeJson(claudeJson(), {
      mcpServers: { devcoach: { type: "stdio", command: "devcoach", args: ["mcp"] }, other: {} },
    });
    writeJson(settings(), {
      hooks: { Stop: [{ hooks: [{ type: "command", command: "my-tool" }] }] },
    });
    const r = await run(["install", "--transport", "cli"], path);
    expect(r.out).toContain("Setting up devcoach  (CLI setup: no MCP server)");
    expect(r.out).toContain(`✓ the agent's shell finds \`devcoach\`: ${join(path, "devcoach")}`);
    expect(r.out).toContain(`MCP server…  ✓ Removed from ${claudeJson()}`);
    expect(r.out).toContain("Hooks installed");
    expect(r.out).not.toContain("Claude Desktop"); // a chat with no shell is not part of it
    expect(existsSync(at("Library")) || existsSync(at(".config", "Claude"))).toBe(false);

    expect(readJson(claudeJson()).mcpServers).toEqual({ other: {} });
    const stop = hookCommands(settings(), "Stop");
    expect(stop).toEqual(["my-tool", `${join(path, "devcoach")} stop-hook --transport cli`]);
    expect(hookCommands(settings(), "UserPromptSubmit")).toEqual([
      `${join(path, "devcoach")} prompt-hook --transport cli`,
    ]);
    expect(inspectSkillCopy(claudeSkill(), readSkillFiles("cli")).state).toBe("current");
    expect(inspectSkillCopy(claudeSkill()).state).toBe("outdated"); // it is not the MCP skill

    // no terminal: the rule is described, never added
    expect(r.out).toContain(
      "Bash(devcoach api *)  in permissions.allow of ~/.claude/settings.json",
    );
    expect(r.out).toContain("deleting a lesson or a topic included — and no other command.");
    expect(r.out).toContain("Not added (no terminal to ask)");
    expect(readJson(settings()).permissions).toBeUndefined();
  });

  it("the permission rule: asked on a terminal with No as the default, a flag without one, never twice", async () => {
    const path = devcoachOnPath();
    // a grant of permissions is not something Enter gives: the default is No
    for (const reply of ["", "n", "maybe"]) {
      const no = await run(["install", "--transport", "cli"], path, true, [reply]);
      expect(no.out).toContain("Left out — Claude Code will ask before a `devcoach api` call");
      expect(readJson(settings()).permissions).toBeUndefined();
    }
    // a typed y adds it; the setup is kept without naming it again
    const yes = await run(["install"], path, true, ["y"]);
    expect(yes.out).toContain("CLI setup: no MCP server");
    expect(yes.out).toContain("✓ Added Bash(devcoach api *) to permissions.allow");
    expect(readJson(settings()).permissions).toEqual({ allow: ["Bash(devcoach api *)"] });
    const again = await run(["install"], path, true, []);
    expect(again.out).toContain("✓ Already allowed by Bash(devcoach api *)");
    expect(again.out).toContain("Already installed"); // the hooks too
    expect(readJson(settings()).permissions.allow).toHaveLength(1);

    // the flags, for a scripted install
    writeJson(settings(), {});
    expect((await run(["install", "--transport", "cli", "--no-allow-api"], path)).out).toContain(
      "Permission…  Left out",
    );
    expect(readJson(settings()).permissions).toBeUndefined();
    const flagged = await run(["install", "--allow-api"], path);
    expect(flagged.out).toContain("Permission…  ✓ Added Bash(devcoach api *)");
    expect(readJson(settings()).permissions.allow).toEqual(["Bash(devcoach api *)"]);
    expect((await run(["install", "--transport", "pigeon"], path)).code).toBe(2);
  });

  it("doctor: the setup, the command, the rule — and no complaint about a missing server", async () => {
    const path = devcoachOnPath();
    await run(["install", "--transport", "cli"], path);
    const plain = (await run(["doctor"], path)).out;
    expect(plain).toContain(
      "✓ CLI setup: no MCP server, the agent runs `devcoach api` in its shell",
    );
    expect(plain).toContain(`✓ the agent's shell finds \`devcoach\`: ${join(path, "devcoach")}`);
    expect(plain).toContain("→ no permission rule for `devcoach api`");
    expect(plain).toContain("✓ ~/.claude/skills/devcoach: up to date");
    expect(plain).not.toContain("MCP server not found");
    expect(plain).not.toContain("both setups are wired");

    await run(["install", "--allow-api"], path);
    expect((await run(["doctor"], path)).out).toContain(
      "✓ permission rule Bash(devcoach api *): Claude Code runs `devcoach api` without asking",
    );
    // the agent's shell no longer finds it
    const lost = (await run(["doctor"], mkdtempSync(join(tmpdir(), "dc-nobin-")))).out;
    expect(lost).toContain("✗ `devcoach` is not on this shell's PATH");
  });

  it("doctor names both setups wired at once, in each place a server can be registered", async () => {
    const path = devcoachOnPath();
    await run(["install", "--transport", "cli"], path);
    const entry = { type: "stdio", command: "devcoach", args: ["mcp"] };
    writeJson(claudeJson(), {
      mcpServers: { devcoach: entry },
      projects: { "/work/a": { mcpServers: { devcoach: entry } }, "/work/b": { mcpServers: {} } },
    });
    const both = (await run(["doctor"], path)).out;
    expect(both).toContain(
      "✗ both setups are wired: a devcoach MCP server is registered too (user scope, ~/.claude.json)",
    );
    expect(both).toContain("registered too (for 1 project: /work/a)");
    expect(both).toContain("claude mcp remove --scope local devcoach");
    // a bare install keeps the CLI setup and takes the user-scope registration away
    const fixed = await run(["install"], path);
    expect(fixed.out).toContain(`MCP server…  ✓ Removed from ${claudeJson()}`);
    expect((await run(["doctor"], path)).out).not.toContain("user scope, ~/.claude.json");
  });

  it("back to the MCP setup: the server, plain hooks, the MCP skill — and the rule goes", async () => {
    const path = devcoachOnPath();
    await run(["install", "--transport", "cli", "--allow-api"], path);
    const back = await run(["install", "--transport", "mcp", "--claude-code"], path);
    expect(back.out).toContain("MCP server…  ✓ Installed into");
    expect(back.out).toContain("✓ Rewritten for the MCP setup in ~/.claude/skills/devcoach");
    expect(back.out).toContain("Permission…  ✓ Removed Bash(devcoach api *)");
    expect(readJson(claudeJson()).mcpServers.devcoach.args).toEqual(["mcp"]);
    expect(hookCommands(settings(), "Stop")).toEqual([`${join(path, "devcoach")} stop-hook`]);
    expect(readJson(settings()).permissions).toBeUndefined();
    expect(inspectSkillCopy(claudeSkill()).state).toBe("current");
    // the rule belongs to the CLI setup: asked for beside an MCP one, it is not written
    const stray = await run(["install", "--claude-code", "--allow-api"], path);
    expect(stray.out).toContain("Skipped — --allow-api belongs to the CLI setup");
    expect(readJson(settings()).permissions).toBeUndefined();
    // and forward again: the copy is devcoach's own text for the other setup, so nobody is asked
    const forward = await run(["install", "--transport", "cli"], path, true, ["n"]);
    expect(forward.out).toContain("✓ Rewritten for the CLI setup in ~/.claude/skills/devcoach");
    expect(forward.out).not.toContain("Update it?");
    expect(inspectSkillCopy(claudeSkill(), readSkillFiles("cli")).state).toBe("current");
  });

  it("doctor says when the skill copy is the other setup's; an edited one is still asked about", async () => {
    const path = devcoachOnPath();
    await run(["install", "--transport", "cli"], path);
    // hooks rewritten by hand to the MCP form: the copy now belongs to the other setup
    const data = readJson(settings());
    for (const event of ["Stop", "UserPromptSubmit"])
      data.hooks[event][0].hooks[0].command = data.hooks[event][0].hooks[0].command.replace(
        " --transport cli",
        "",
      );
    writeJson(settings(), data);
    expect((await run(["doctor"], path)).out).toContain(
      "~/.claude/skills/devcoach: written for the CLI setup, and its client is wired for the MCP one",
    );
    writeFileSync(join(claudeSkill(), "SKILL.md"), "edited by hand\n");
    const asked = await run(["install", "--transport", "cli", "--no-allow-api"], path, true, ["n"]);
    expect(asked.out).toContain("Out of date in ~/.claude/skills/devcoach");
    expect(asked.out).toContain("Kept as it is");
    expect(readFileSync(join(claudeSkill(), "SKILL.md"), "utf8")).toBe("edited by hand\n");
  });

  it("hook entries that disagree about the setup are said; exec-form entries are read too", async () => {
    const path = devcoachOnPath();
    const exec = (subcommand: string, flags: string[]) => ({
      hooks: [
        {
          type: "command",
          command: "C:\\Program Files\\nodejs\\node.exe",
          args: ["D:\\tools\\dc\\app\\dist\\bin.js", subcommand, ...flags],
          timeout: 60,
        },
      ],
    });
    writeJson(settings(), {
      hooks: {
        Stop: [exec("stop-hook", ["--transport", "cli"])],
        UserPromptSubmit: [exec("prompt-hook", [])],
      },
    });
    const doctor = (await run(["doctor"], path)).out;
    expect(doctor).toContain("✓ CLI setup: no MCP server");
    expect(doctor).toContain("the hook entries disagree about the setup");
    // install keeps the setup the entries name, in this platform's form
    await run(["install", "--no-allow-api"], path);
    expect(hookCommands(settings(), "Stop")).toHaveLength(1);
    expect(hookCommands(settings(), "Stop")[0]).toContain("stop-hook --transport cli");
    expect(hookCommands(settings(), "UserPromptSubmit")[0]).toContain(
      "prompt-hook --transport cli",
    );
    // uninstall owns the flagged exec form as well
    writeJson(settings(), { hooks: { Stop: [exec("stop-hook", ["--transport", "cli"])] } });
    await run(["uninstall", "--claude-code"], path);
    expect(readJson(settings()).hooks).toBeUndefined();
  });

  it("uninstall is the inverse: hooks, skill and devcoach's own rule, nothing of the user's", async () => {
    const path = devcoachOnPath();
    writeJson(settings(), { permissions: { allow: ["Bash(npm run *)"] }, model: "x" });
    await run(["install", "--transport", "cli", "--allow-api"], path);
    expect(readJson(settings()).permissions.allow).toEqual([
      "Bash(npm run *)",
      "Bash(devcoach api *)",
    ]);
    const gone = await run(["uninstall", "--claude-code"], path);
    expect(gone.out).toContain("Hooks removed");
    expect(gone.out).toContain("Removed ~/.claude/skills/devcoach");
    expect(gone.out).toContain("Permission…  ✓ Removed Bash(devcoach api *)");
    expect(readJson(settings())).toEqual({
      permissions: { allow: ["Bash(npm run *)"] },
      model: "x",
    });
    expect(existsSync(claudeSkill())).toBe(false);
    // nothing to remove the second time, and no line about a rule that is not there
    expect((await run(["uninstall", "--claude-code"], path)).out).not.toContain("Permission…");
  });

  it("stays out where the plugin or a chat without a shell is concerned", async () => {
    const path = devcoachOnPath();
    writeJson(settings(), { enabledPlugins: { "devcoach@ultimaphoenix": true } });
    const plugin = await run(["install", "--transport", "cli"], path);
    expect(plugin.out).toContain(
      "Skipped — the devcoach plugin is enabled: it brings its own hooks",
    );
    expect(readJson(settings())).toEqual({ enabledPlugins: { "devcoach@ultimaphoenix": true } });
    expect(existsSync(claudeSkill())).toBe(false);

    const desktop = await run(["install", "--claude-desktop", "--transport", "cli"], path);
    expect(desktop.out).toContain("Claude Desktop");
    expect(desktop.out).toContain("Skipped — the CLI setup is for agents with a shell");
    expect(desktop.out).not.toContain("Installed into");
  });

  it("DEVCOACH_TRANSPORT selects the setup of a first install; what is wired wins after", async () => {
    const path = devcoachOnPath();
    process.env.DEVCOACH_TRANSPORT = "cli";
    try {
      expect((await run(["install", "--claude-code"], path)).out).toContain(
        "CLI setup: no MCP server",
      );
    } finally {
      delete process.env.DEVCOACH_TRANSPORT;
    }
    expect(hookCommands(settings(), "Stop")[0]).toContain("--transport cli");
    await run(["install", "--transport", "mcp", "--claude-code"], path);
    process.env.DEVCOACH_TRANSPORT = "cli";
    try {
      const kept = await run(["install", "--claude-code"], path);
      expect(kept.out).not.toContain("CLI setup");
    } finally {
      delete process.env.DEVCOACH_TRANSPORT;
    }
    expect(hookCommands(settings(), "Stop")[0]).not.toContain("--transport");
  });
});

describe("doctor, where Claude Code is not the agent in use", () => {
  it("says it is not set up, with no red mark, when another agent is; red when none is", async () => {
    const claudeCode = async () => {
      const out = (await run(["doctor"], devcoachOnPath())).out;
      const from = out.indexOf("Claude Code wiring");
      return out.slice(from, out.indexOf("\n\n", from));
    };
    for (const path of [settings(), claudeJson(), geminiSettings(), codexHooks()])
      rmSync(path, { force: true });
    expect(await claudeCode()).toContain("✗ no devcoach hooks");

    writeJson(geminiSettings(), {
      hooks: {
        AfterAgent: [{ hooks: [{ type: "command", command: "devcoach gemini-stop-hook" }] }],
      },
    });
    const wiring = await claudeCode();
    expect(wiring).toContain("not set up here. If you use Claude Code");
    expect(wiring).not.toMatch(/✗|MCP server not found/);
  });
});

// The plugin's CLI flavour (`devcoach-cli@<marketplace>`): the same hooks and skill as the
// other plugin, no server, and a command of its own name. Install stays out of its way and the
// doctor reads it for what it is.
describe("the plugin's CLI flavour, as install and doctor see it", () => {
  const ID = "devcoach-cli@ultimaphoenix";
  const installPath = (): string =>
    at(".claude", "plugins", "cache", "ultimaphoenix", "devcoach-cli", "9.9.9");
  /** The flavour as Claude Code installs it: a manifest, the bundle, the command. */
  function installCliPlugin(extra: Record<string, boolean> = {}): void {
    writeJson(join(installPath(), ".claude-plugin", "plugin.json"), {
      name: "devcoach-cli",
      version: "9.9.9",
    });
    for (const file of ["dist/bin.js", "bin/devcoach-cli"]) {
      mkdirSync(dirname(join(installPath(), file)), { recursive: true });
      writeFileSync(join(installPath(), file), "");
    }
    writeJson(at(".claude", "plugins", "installed_plugins.json"), {
      version: 2,
      plugins: { [ID]: [{ scope: "user", installPath: installPath(), version: "9.9.9" }] },
    });
    writeJson(settings(), { enabledPlugins: { [ID]: true, ...extra } });
  }

  it("allow-api: adds the rule of the command's own name, once, and takes back only that one", async () => {
    installCliPlugin();
    writeJson(settings(), {
      enabledPlugins: { [ID]: true },
      permissions: { allow: ["Bash(npm run *)"], deny: ["Read(.env)"] },
    });
    process.env.DEVCOACH_COMMAND = "devcoach-cli"; // what bin/devcoach-cli sets
    try {
      const added = (await run(["allow-api"])).out;
      expect(added).toContain("✓ Added Bash(devcoach-cli api *) to permissions.allow");
      expect(added).toContain("deleting a lesson or a topic included, and no other command");
      expect(readJson(settings())).toEqual({
        enabledPlugins: { [ID]: true },
        permissions: {
          allow: ["Bash(npm run *)", "Bash(devcoach-cli api *)"],
          deny: ["Read(.env)"],
        },
      });
      expect((await run(["allow-api"])).out).toContain("✓ Already allowed by");
      expect(readJson(settings()).permissions.allow).toHaveLength(2);

      expect((await run(["allow-api", "--remove"])).out).toContain(
        "✓ Removed Bash(devcoach-cli api *)",
      );
      expect(readJson(settings()).permissions.allow).toEqual(["Bash(npm run *)"]);
      // a wider rule is the user's own: it covers the calls, and devcoach never removes it
      writeJson(settings(), { permissions: { allow: ["Bash(devcoach-cli *)"] } });
      expect((await run(["allow-api"])).out).toContain("Already allowed by Bash(devcoach-cli *)");
      expect((await run(["allow-api", "--remove"])).out).toContain("nothing to remove");
      expect(readJson(settings()).permissions.allow).toEqual(["Bash(devcoach-cli *)"]);

      // a settings file that is not JSON is never overwritten
      writeFileSync(settings(), "{ broken");
      expect((await run(["allow-api"])).code).toBe(1);
      expect(readFileSync(settings(), "utf8")).toBe("{ broken");
    } finally {
      delete process.env.DEVCOACH_COMMAND;
    }
  });

  it("doctor: its wiring, its skill, its permission rule — and no server expected", async () => {
    const path = devcoachOnPath();
    installCliPlugin();
    const plain = (await run(["doctor"], path)).out;
    expect(plain).toContain(
      `✓ ${ID} 9.9.9: its own bundle runs the hooks as commands; no MCP server, the agent runs ` +
        "`devcoach-cli api` in its shell",
    );
    expect(plain).toContain("→ no permission rule for `devcoach-cli api`");
    expect(plain).toContain("run /devcoach-cli:setup, which offers");
    expect(plain).toContain(
      '"Bash(devcoach-cli api *)" for permissions.allow in ~/.claude/settings.json',
    );
    expect(plain).toContain(`devcoach-cli:devcoach — the plugin's skill (${ID} 9.9.9)`);
    expect(plain).not.toContain("MCP server not found");
    expect(plain).not.toContain("mcp_tool");

    // the rule under the plugin's own command name is the one that counts
    writeJson(settings(), {
      enabledPlugins: { [ID]: true },
      permissions: { allow: ["Bash(devcoach api *)", "Bash(devcoach-cli api *)"] },
    });
    expect((await run(["doctor"], path)).out).toContain(
      "✓ permission rule Bash(devcoach-cli api *): Claude Code runs `devcoach-cli api` without asking",
    );
    writeJson(settings(), {
      enabledPlugins: { [ID]: true },
      permissions: { allow: ["Bash(devcoach api *)"] },
    });
    expect((await run(["doctor"], path)).out).toContain(
      "→ no permission rule for `devcoach-cli api`",
    );
  });

  it("doctor: a server registered beside it is the other setup, not a second server", async () => {
    const path = devcoachOnPath();
    installCliPlugin();
    writeJson(claudeJson(), { mcpServers: { devcoach: { command: "devcoach", args: ["mcp"] } } });
    const both = (await run(["doctor"], path)).out;
    expect(both).toContain(
      "✗ both setups are wired: a devcoach MCP server is registered too (user scope, ~/.claude.json)",
    );
    expect(both).toContain("remove it: claude mcp remove --scope user devcoach");
    expect(both).not.toContain("registered TWICE as an MCP server");
  });

  it("doctor, run from this plugin while the settings name the other: two setups, and its rule", async () => {
    const path = devcoachOnPath();
    installCliPlugin();
    // enabled for a project, or for one session: the user's settings name the server's plugin only
    writeJson(settings(), { enabledPlugins: { "devcoach@ultimaphoenix": true } });
    runsFrom.plugin = installPath();
    try {
      const plain = (await run(["doctor"], path)).out;
      expect(plain).toContain(
        "✗ the devcoach-cli plugin runs here beside devcoach@ultimaphoenix — both sets of hooks fire",
      );
      expect(plain).toContain("→ no permission rule for `devcoach-cli api`");
    } finally {
      runsFrom.plugin = null;
    }
    expect((await run(["doctor"], path)).out).not.toContain("runs here beside");
  });

  it("doctor: a folder without the bundle or without the command is said", async () => {
    const path = devcoachOnPath();
    installCliPlugin();
    rmSync(join(installPath(), "bin"), { recursive: true });
    expect((await run(["doctor"], path)).out).toContain(`✗ ${ID} 9.9.9 has no bin/devcoach-cli`);
    rmSync(join(installPath(), "dist"), { recursive: true });
    expect((await run(["doctor"], path)).out).toContain(`✗ ${ID} 9.9.9 has no devcoach bundle`);
    // a plugin Claude Code has no install record for is still named for what it is
    rmSync(at(".claude", "plugins", "installed_plugins.json"));
    expect((await run(["doctor"], path)).out).toContain(
      `✓ hooks provided by the devcoach CLI plugin (${ID}): no MCP server`,
    );
  });

  it("doctor: both flavours enabled are the two setups at once, counted twice", async () => {
    const path = devcoachOnPath();
    installCliPlugin({ "devcoach@ultimaphoenix": true });
    const both = (await run(["doctor"], path)).out;
    expect(both).toContain(`2 devcoach plugins enabled (${ID}, devcoach@ultimaphoenix)`);
    expect(both).toContain("interactions are double-counted. They are the two setups at once");
    expect(both).toContain("Keep one enabled (/plugin).");
    // two channels of ONE flavour keep the line they had
    writeJson(settings(), {
      enabledPlugins: { "devcoach@ultimaphoenix": true, "devcoach@ultimaphoenix-beta": true },
    });
    const twice = (await run(["doctor"], path)).out;
    expect(twice).toContain("2 devcoach plugins enabled");
    expect(twice).not.toContain("two setups at once");
  });

  it("install and uninstall leave what the plugin brings to the plugin", async () => {
    const path = devcoachOnPath();
    installCliPlugin();
    const cli = await run(["install", "--transport", "cli"], path);
    expect(cli.out).toContain("Skipped — the devcoach plugin is enabled: it brings its own hooks");
    const mcp = await run(["install", "--claude-code", "--skip-hook"], path);
    expect(mcp.out).toContain("Skipped — bundled with the devcoach plugin");
    expect(readJson(settings()).hooks).toBeUndefined();
    expect(existsSync(claudeSkill())).toBe(false);
    const gone = await run(["uninstall", "--claude-code"], path);
    expect(gone.out).toContain(
      "its hooks and skill go away with /plugin uninstall devcoach-cli; only user-level entries",
    );
    expect(readJson(settings()).enabledPlugins).toEqual({ [ID]: true });
  });
});

describe("install --transport cli: Gemini CLI and Codex CLI", () => {
  it("Gemini: flagged hooks, the shared CLI skill, and an earlier server entry removed", async () => {
    const path = devcoachOnPath();
    writeJson(geminiSettings(), {
      mcpServers: { devcoach: { command: "devcoach", args: ["mcp"] } },
      theme: "x",
    });
    const r = await run(["install", "--gemini", "--transport", "cli"], path);
    expect(r.out).toContain("Gemini CLI (beta)  — CLI setup");
    expect(r.out).toContain(`MCP server…  ✓ Removed from ${geminiSettings()}`);
    expect(r.out).toContain("allow `devcoach api` when it does");
    const saved = readJson(geminiSettings());
    expect(saved.mcpServers).toEqual({});
    expect(saved.theme).toBe("x");
    expect(hookCommands(geminiSettings(), "AfterAgent")).toEqual([
      `${join(path, "devcoach")} gemini-stop-hook --transport cli`,
    ]);
    expect(hookCommands(geminiSettings(), "BeforeAgent")[0]).toContain(
      "gemini-prompt-hook --transport cli",
    );
    expect(inspectSkillCopy(agentsSkill(), readSkillFiles("cli")).state).toBe("current");

    const doctor = (await run(["doctor"], path)).out;
    expect(doctor).toContain("Gemini CLI wiring (beta)");
    expect(doctor).toContain("✓ CLI setup: no MCP server");
    expect(doctor).not.toContain("MCP server not found in settings.json");
    expect(doctor).toContain("✓ ~/.agents/skills/devcoach: up to date");
    // a server entry put back beside it is named
    writeJson(geminiSettings(), { ...readJson(geminiSettings()), mcpServers: { devcoach: {} } });
    expect((await run(["doctor"], path)).out).toContain(
      "both setups are wired: a devcoach MCP server is registered too (settings.json)",
    );
  });

  it("Codex: hooks.json and the skill, and no TOML table to write or delete", async () => {
    const path = devcoachOnPath();
    const r = await run(["install", "--codex", "--transport", "cli"], path);
    expect(r.out).toContain("Codex CLI (beta)  — CLI setup");
    expect(r.out).toContain("MCP server…  ✓ None registered");
    expect(r.out).not.toContain("Manual step");
    expect(r.out).not.toContain("[mcp_servers.devcoach]");
    expect(hookCommands(codexHooks(), "Stop")).toEqual([
      `${join(path, "devcoach")} codex-stop-hook --transport cli`,
    ]);
    expect(inspectSkillCopy(agentsSkill(), readSkillFiles("cli")).state).toBe("current");
    const doctor = (await run(["doctor"], path)).out;
    expect(doctor).toContain("Codex CLI wiring (beta)");
    expect(doctor).not.toContain("MCP server not found in config.toml");

    // a table an MCP install had the user write is theirs to delete: both setups are named
    writeFileSync(codexToml(), '[mcp_servers.devcoach]\ncommand = "devcoach"\n');
    expect((await run(["doctor"], path)).out).toContain("registered too (config.toml)");
    expect((await run(["install", "--codex"], path)).out).toContain(
      "Manual step — codex CLI not found. Delete the [mcp_servers.devcoach] table",
    );
    rmSync(codexToml());
    const gone = await run(["uninstall", "--codex"], path);
    expect(gone.out).toContain(`MCP server…  Not registered in ${codexToml()}`);
    expect(readJson(codexHooks()).hooks).toBeUndefined();
    expect(existsSync(agentsSkill())).toBe(false);
  });

  it("the two read one skill copy: a setup that would suit only one of them is refused", async () => {
    const path = devcoachOnPath();
    await run(["install", "--gemini", "--force"], path); // Gemini on the MCP setup
    const refused = await run(["install", "--codex", "--transport", "cli"], path);
    expect(refused.out).toContain(
      "✗ Gemini CLI is wired for the MCP setup, and both read one skill copy",
    );
    expect(refused.out).toContain("devcoach install --gemini --codex --transport cli");
    expect(existsSync(codexHooks())).toBe(false);
    expect(inspectSkillCopy(agentsSkill()).state).toBe("current"); // still the MCP skill

    // both in one run change together
    const both = await run(["install", "--gemini", "--codex", "--transport", "cli"], path);
    expect(both.out).not.toContain("both read one skill copy");
    expect(hookCommands(geminiSettings(), "AfterAgent")[0]).toContain("--transport cli");
    expect(hookCommands(codexHooks(), "Stop")[0]).toContain("--transport cli");
    expect(inspectSkillCopy(agentsSkill(), readSkillFiles("cli")).state).toBe("current");
    // …and the same guard the other way round
    const back = await run(["install", "--gemini", "--transport", "mcp"], path);
    expect(back.out).toContain("✗ Codex CLI is wired for the CLI setup");
    expect(hookCommands(geminiSettings(), "AfterAgent")[0]).toContain("--transport cli");

    // doctor says it when the two were wired apart by hand
    const data = readJson(codexHooks());
    data.hooks.Stop[0].hooks[0].command = data.hooks.Stop[0].hooks[0].command.replace(
      " --transport cli",
      "",
    );
    data.hooks.UserPromptSubmit[0].hooks[0].command =
      data.hooks.UserPromptSubmit[0].hooks[0].command.replace(" --transport cli", "");
    writeJson(codexHooks(), data);
    expect((await run(["doctor"], path)).out).toContain(
      "Gemini CLI is wired for the CLI setup and Codex CLI for the MCP one, and both read ~/.agents/skills/devcoach",
    );
  });

  it("the Gemini extension brings its own setup: install stays out", async () => {
    const path = devcoachOnPath();
    writeJson(at(".gemini", "extensions", "devcoach", "gemini-extension.json"), {
      version: "9.9.9",
    });
    const r = await run(["install", "--gemini", "--transport", "cli"], path);
    expect(r.out).toContain("Skipped — the devcoach Gemini extension is installed");
    expect(existsSync(geminiSettings())).toBe(false);
    expect(existsSync(agentsSkill())).toBe(false);
  });
});
