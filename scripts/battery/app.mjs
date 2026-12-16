// The page of the user's own app, opened in a real browser against the real server
// (scripts/app-harness.mjs). It is not the installed app.
import { spawnSync } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { checks, REPO } from "./shared.mjs";

const { check, note, finish } = checks("the user's own app, in a browser");
const playwright =
  process.env.PLAYWRIGHT_MODULE ||
  globSync(join(homedir(), ".npm/_npx/*/node_modules/playwright/index.mjs"))[0];
const harness = join(REPO, "scripts", "app-harness.mjs");
const ready =
  check("Playwright is here (npx playwright --version once, or PLAYWRIGHT_MODULE)", playwright) &&
  check("the code is built", existsSync(join(REPO, "dist", "bin.js")));
if (ready) {
  const run = spawnSync(process.execPath, [harness, "--check"], {
    cwd: REPO,
    encoding: "utf8",
    timeout: 300_000,
    env: {
      ...process.env,
      PLAYWRIGHT_MODULE: playwright,
      PLAYWRIGHT_CHANNEL: process.env.PLAYWRIGHT_CHANNEL ?? "chrome",
    },
  });
  for (const line of run.stdout.split("\n").filter((one) => /^[✓✗]/.test(one)))
    check(line.slice(2), line.startsWith("✓"));
  if (run.status !== 0) note(run.stderr.trim().split("\n")[0]);
}
finish();
