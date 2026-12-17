// Run the hooks-module tests of a built plugin flavour with Claude Code's own test kit:
//   node scripts/test-plugin-mods.mjs            (the cli flavour, built into a temp folder)
// Local only, like the e2e sessions: it needs `claude` on the PATH (no model call, no login).
// The tests live in tests/mods/*.modtest.tsx — named so that vitest leaves them alone — and are
// copied beside the BUILT module as *.test.tsx, which is where `claude plugin test` looks.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPlugins } from "./build-plugin.mjs";
import { root } from "./lib/self-contained.mjs";

// Which flavour each test file is for, by its name: `cli-painter.modtest.tsx` → cli.
const tests = readdirSync(join(root, "tests", "mods")).filter((f) => f.endsWith(".modtest.tsx"));
const flavours = [...new Set(tests.map((file) => file.split("-")[0]))];
const out = mkdtempSync(join(tmpdir(), "devcoach-mods-"));
let failed = false;
try {
  const built = buildPlugins(flavours, out);
  for (const [flavour, dir] of Object.entries(built)) {
    for (const file of tests.filter((name) => name.startsWith(`${flavour}-`))) {
      const target = join(dir, "skills", "devcoach", "hooks", file.replace(".modtest.", ".test."));
      cpSync(join(root, "tests", "mods", file), target);
    }
    const run = spawnSync("claude", ["plugin", "test", dir], { stdio: "inherit" });
    if (run.error) {
      console.error(`could not run \`claude plugin test\`: ${run.error.message}`);
      failed = true;
    } else if (run.status !== 0) failed = true;
  }
} finally {
  rmSync(out, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
