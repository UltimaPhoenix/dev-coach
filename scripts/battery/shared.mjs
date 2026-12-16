// What the checks share: where things are, a work folder, how a result is counted.
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The code under test: this checkout, or the one DEVCOACH_REPO names. */
export const REPO = resolve(
  process.env.DEVCOACH_REPO ?? join(dirname(fileURLToPath(import.meta.url)), "..", ".."),
);

/** Where builds, results and the history go: outside the repository, one for all its worktrees. */
export const LAB = resolve(process.env.DEVCOACH_LAB ?? join(homedir(), "devcoach-lab"));

/** A text as it is shown: the home folder as ~. */
export const tilde = (text) => String(text).replaceAll(homedir(), "~");

/** The folder that holds node, npm and npx: a stable one, not one with a version in its name. */
export const NODE_BIN =
  ["/opt/homebrew/bin", "/usr/local/bin"].find((dir) => existsSync(join(dir, "node"))) ??
  dirname(process.execPath);

/** The folders made below with mkdtemp: nothing else is ever deleted on exit. */
const made = [];

/** A new work folder, deleted at the end unless KEEP=1. BATTERY_DIR puts them in one place. */
export function workdir(name) {
  if (process.env.BATTERY_DIR) {
    const dir = join(process.env.BATTERY_DIR, name);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    return dir;
  }
  const dir = mkdtempSync(join(tmpdir(), `devcoach-${name}-`));
  if (!made.length)
    process.on("exit", () => {
      if (process.env.KEEP === "1") return;
      for (const one of made) rmSync(one, { recursive: true, force: true });
    });
  made.push(dir);
  return dir;
}

/**
 * The checks of one script. `finish()` prints the count and, as its last line, the one run.mjs
 * reads (`@result {json}`); the exit code is 1 when something failed.
 */
export function checks(name) {
  let passed = 0;
  const failed = [];
  return {
    section: (title) => console.log(`\n── ${title}`),
    note: (text) => console.log(`  ${text}`),
    check(what, ok, detail = "") {
      if (ok) passed += 1;
      else failed.push(detail ? `${what}: ${detail}` : what);
      console.log(`${ok ? "✓" : "✗"} ${what}${detail ? ` — ${detail}` : ""}`.slice(0, 260));
      return Boolean(ok);
    },
    allPassed: () => failed.length === 0,
    finish() {
      console.log(`\n${passed} passed, ${failed.length} failed`);
      for (const one of failed) console.log(`  ✗ ${one.slice(0, 300)}`);
      console.log(`@result ${JSON.stringify({ name, passed, failed })}`);
      process.exit(failed.length ? 1 : 0);
    },
  };
}
