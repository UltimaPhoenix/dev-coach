// What the plugin's `cli` flavour lays over plugin/ (plugin-flavours/cli): command hooks on the
// plugin's own bundle that name the setup and the plugin's command, and that command itself.
// The plugin pipeline assembles the flavour; this file holds the files it waits for.
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { flavourNamed, writeCommands } from "../scripts/lib/plugin-flavours.mjs";
import { adoptTransport } from "../src/cli/transport";
import { readSkill } from "../src/skill";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (path: string): any => JSON.parse(readFileSync(path, "utf8"));

describe("the files of the plugin's cli flavour (plugin-flavours/cli)", () => {
  const flavour = join(root, "plugin-flavours", "cli");

  it("its hooks are argument vectors on the bundle, naming the setup and the plugin's command", () => {
    const hooks = readJson(join(flavour, "hooks", "hooks.json"));
    const entry = (event: string) => hooks.hooks[event][0].hooks[0];
    expect(entry("Stop")).toEqual({
      type: "command",
      command: "node",
      args: [
        `\${CLAUDE_PLUGIN_ROOT}/dist/bin.js`,
        "stop-hook",
        "--transport",
        "cli",
        "--command",
        "devcoach-cli",
      ],
      timeout: 60,
    });
    expect(entry("UserPromptSubmit").args.slice(1)).toEqual([
      "prompt-hook",
      "--transport",
      "cli",
      "--command",
      "devcoach-cli",
    ]);
    const env: NodeJS.ProcessEnv = {};
    adoptTransport(entry("Stop").args.slice(2), env);
    expect(env).toEqual({ DEVCOACH_TRANSPORT: "cli", DEVCOACH_COMMAND: "devcoach-cli" });
    // its hooks module is its own: the one that watches a server is not named here
    expect(hooks.modules).toEqual(["../skills/devcoach/hooks/register-cli.tsx"]);
  });

  it("its command is one no other devcoach on the PATH can answer for, and it says its name", () => {
    const shim = join(flavour, "bin", "devcoach-cli");
    const text = readFileSync(shim, "utf8");
    expect(text.startsWith("#!/bin/sh\n")).toBe(true);
    expect(text).toContain(
      'DEVCOACH_COMMAND=devcoach-cli exec node "$(dirname "$0")/../dist/bin.js" "$@"',
    );
    if (process.platform !== "win32") expect(statSync(shim).mode & 0o111).not.toBe(0);
    expect(readFileSync(join(flavour, "bin", "devcoach-cli.cmd"), "utf8")).toContain(
      'SET "DEVCOACH_COMMAND=devcoach-cli"',
    );
    // the skill of that flavour names the same command, and pre-approves it and nothing else
    expect(readSkill("cli", "devcoach-cli")).toContain("allowed-tools: Bash(devcoach-cli api *)");
  });

  it("its setup offers the permission rule with one question, and the grant is the user's", () => {
    const setupOf = (name: string) => {
      const dir = mkdtempSync(join(tmpdir(), "dc-commands-"));
      writeCommands(flavourNamed(name), dir);
      return readFileSync(join(dir, "setup.md"), "utf8").replace(/\s+/g, " ");
    };
    const setup = setupOf("cli");
    expect(setup).toContain("or no line about it"); // silence is not a rule in place
    expect(setup).toContain("Ask ONE yes/no question");
    expect(setup).toContain("run `devcoach-cli allow-api`");
    expect(setup).toContain("never work around a refusal");
    // the command that widens the permissions is not among the ones the rule covers
    expect(setup).toContain("allowed-tools: Bash(devcoach-cli api *) ");
    expect(setupOf("mcp")).not.toContain("allow-api"); // the server needs no rule
  });
});
