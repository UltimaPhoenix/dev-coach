// Runs the lesson card's drawing code under Claude Code's own test kit (`claude plugin test`):
// the tree the hook returns must be accepted on every surface (terminal, desktop app, VS Code,
// mobile), because one session can be watched from two of them at once. The kit judges the
// tree under each surface's rules; it does not paint it.
//
// The kit runs the `*.test.tsx` files of a plugin folder, and tests must not ship inside the
// plugin, so this stages a throwaway plugin: assets/hooks + tests/mod.
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const stage = mkdtempSync(join(tmpdir(), "devcoach-mod-"));
mkdirSync(join(stage, ".claude-plugin"));
writeFileSync(
  join(stage, ".claude-plugin", "plugin.json"),
  JSON.stringify({
    name: "devcoach-card",
    version: "0.0.0",
    description: "The lesson card's drawing code, staged for its tests.",
  }),
);
cpSync(join(root, "assets", "hooks"), join(stage, "hooks"), { recursive: true });
cpSync(join(root, "tests", "mod"), join(stage, "hooks"), { recursive: true });
writeFileSync(join(stage, "hooks", "hooks.json"), JSON.stringify({ modules: ["./register.tsx"] }));

// The installed Claude Code when there is one, else the published one (as CI validates the plugin).
const local = spawnSync("claude", ["--version"], { stdio: "ignore" }).status === 0;
const [command, ...prefix] = local ? ["claude"] : ["npx", "-y", "@anthropic-ai/claude-code@latest"];
const run = spawnSync(command, [...prefix, "plugin", "test", stage], {
  stdio: "inherit",
  cwd: stage,
});
rmSync(stage, { recursive: true, force: true });
process.exit(run.status ?? 1);
