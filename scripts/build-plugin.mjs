// Build the Claude Code plugin: the self-contained bundle with a flavour's wiring around it.
//   node scripts/build-plugin.mjs                       →  dist-plugin/devcoach/        (mcp)
//   node scripts/build-plugin.mjs --flavour codex       →  dist-plugin/devcoach-codex/
//   node scripts/build-plugin.mjs --flavour mcp --flavour codex --out <dir>
// The result is the plugin as a user gets it: `claude --plugin-dir dist-plugin/devcoach`,
// `claude plugin validate dist-plugin/devcoach --strict`. Nothing in it is installed at run
// time. Run `node scripts/sync-plugin.mjs` first (the plugin:build npm script does).
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { assemblePlugin, flavourNamed } from "./lib/plugin-flavours.mjs";
import { assertSelfContained, root, stageSelfContained } from "./lib/self-contained.mjs";

/** Build `names` under `out`, one bundle for all of them. Returns each built folder by flavour. */
export function buildPlugins(names, out) {
  const flavours = names.map((name) => [name, flavourNamed(name)]);
  const bundle = mkdtempSync(join(tmpdir(), "devcoach-plugin-bundle-"));
  try {
    stageSelfContained(bundle);
    assertSelfContained(bundle, "plugin bundle");
    return Object.fromEntries(
      flavours.map(([name, flavour]) => [
        name,
        assemblePlugin(flavour, bundle, join(out, flavour.dir)),
      ]),
    );
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
}

/** Every value of a repeatable `--name value` option. */
export function optionValues(argv, name) {
  return argv.flatMap((arg, i) => (arg === name && argv[i + 1] ? [argv[i + 1]] : []));
}

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const argv = process.argv.slice(2);
  const names = optionValues(argv, "--flavour");
  const out =
    optionValues(argv, "--out")[0] ?? process.env.DEVCOACH_DIST_PLUGIN ?? join(root, "dist-plugin");
  const built = buildPlugins(names.length ? names : ["mcp"], out);
  for (const [name, dir] of Object.entries(built))
    console.log(`built ${relative(root, dir)} (${name})`);
}
