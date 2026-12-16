// Lint, types, the tests with their coverage floor, and the docs site's tests.
import { spawnSync } from "node:child_process";
import { checks, REPO } from "./shared.mjs";

const { check, finish } = checks("code");
const npm = (...args) => {
  const run = spawnSync("npm", args, {
    cwd: REPO,
    encoding: "utf8",
    env: { ...process.env, NO_COLOR: "1" },
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
  });
  return { ok: run.status === 0, text: `${run.stdout}${run.stderr}` };
};
const failures = (text) =>
  [...new Set(text.match(/^\s*(?:FAIL|✖) .*$/gm) ?? [])].slice(0, 5).join(" | ");

let run = npm("run", "lint");
check("lint", run.ok, run.text.match(/Checked \d+ files/)?.[0]);
run = npm("run", "typecheck");
check("types", run.ok, run.text.match(/error TS\d+.*/)?.[0]);
run = npm("run", "test:cov");
const tests = run.text.match(/Tests\s+(.*)/)?.[1];
const lines = run.text.match(/All files.*\|\s*([\d.]+)\s*\|\s*\S*\s*$/m)?.[1] ?? "?";
check(
  "tests and the coverage floor",
  run.ok,
  run.ok ? `${tests} · lines ${lines}%` : failures(run.text),
);
run = npm("test", "--prefix", "website");
const passed = run.text.match(/pass (\d+)/)?.[1];
check("the site's tests", run.ok, run.ok ? `${passed} passed` : failures(run.text));
finish();
