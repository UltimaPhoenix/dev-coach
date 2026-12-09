// Pack the Claude Code plugin into downloadable zips — two layouts, one payload, per flavour:
//
//   dist-plugin/<dir>-plugin-archive-<version>.zip  the plugin ROOT at the top of the zip
//       (.claude-plugin/plugin.json, dist/bin.js, hooks/, skills/, …): the shape an `archive`
//       marketplace source expects. BOTH marketplaces pin this one, by URL and sha256 — the
//       built bundle is a build product, so no git ref holds a working plugin any more.
//   dist-plugin/<dir>-plugin-<version>.zip          offline install: a self-contained
//       marketplace — .claude-plugin/marketplace.json (source "./plugin") at the root + the
//       plugin under plugin/, so after `unzip` a user runs `/plugin marketplace add <dir>`.
//       This layout is NOT a plugin archive (its root has no plugin.json), which once left the
//       beta plugin installed but inert.
//
// <dir> is the flavour's folder (scripts/lib/plugin-flavours.mjs): `devcoach` for the default
// `mcp` flavour, so its two zips keep the names every release has used. `--flavour` is
// repeatable. Run `node scripts/sync-plugin.mjs` first (the plugin:zip npm script does).
// DEVCOACH_DIST_PLUGIN overrides the output directory (tests).
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { zipSync } from "fflate";
import { buildPlugins, optionValues } from "./build-plugin.mjs";
import { FLAVOURS } from "./lib/plugin-flavours.mjs";
import { root, version } from "./lib/self-contained.mjs";
import { devcoachEntry, MARKETPLACE_DESCRIPTION, MARKETPLACE_OWNER } from "./marketplace-entry.mjs";

// A file the plugin runs by name (the cli flavour's bin/devcoach-cli) must come out of the zip
// executable: fflate writes the Unix mode when told the entry was made on Unix (`os: 3`).
const EXECUTABLE = { os: 3, attrs: (0o100755 << 16) >>> 0 };

// Collect files into flat { "archive/path": bytes } maps (fflate's zipSync shape); a file that
// is executable on disk is `[bytes, options]`, so that it still is after `unzip`.
const collect = (absDir, archiveDir, into) => {
  for (const entry of readdirSync(absDir).sort()) {
    const abs = join(absDir, entry);
    const arc = archiveDir ? `${archiveDir}/${entry}` : entry;
    const stat = statSync(abs);
    if (stat.isDirectory()) collect(abs, arc, into);
    else {
      const bytes = new Uint8Array(readFileSync(abs));
      into[arc] = stat.mode & 0o111 ? [bytes, EXECUTABLE] : bytes;
    }
  }
  return into;
};

/** The one-plugin marketplace an offline zip carries: the flavour's entry, at ./plugin. */
const offlineMarketplace = (name) =>
  new TextEncoder().encode(
    `${JSON.stringify(
      {
        name: "devcoach",
        description: MARKETPLACE_DESCRIPTION,
        owner: MARKETPLACE_OWNER,
        plugins: [{ ...devcoachEntry(version, "./plugin"), name }],
      },
      null,
      2,
    )}\n`,
  );

const out = process.env.DEVCOACH_DIST_PLUGIN ?? join(root, "dist-plugin");
const names = optionValues(process.argv.slice(2), "--flavour");
mkdirSync(out, { recursive: true });
for (const [flavour, dir] of Object.entries(buildPlugins(names.length ? names : ["mcp"], out))) {
  const { name, dir: label } = FLAVOURS[flavour];
  const pluginRoot = collect(dir, "", {});
  const marketplace = { ".claude-plugin/marketplace.json": offlineMarketplace(name) };
  for (const [path, bytes] of Object.entries(pluginRoot)) marketplace[`plugin/${path}`] = bytes;
  for (const [file, files] of [
    [`${label}-plugin-${version}.zip`, marketplace],
    [`${label}-plugin-archive-${version}.zip`, pluginRoot],
  ]) {
    writeFileSync(join(out, file), zipSync(files, { level: 9 }));
    console.log(`packed ${relative(root, join(out, file))} (${Object.keys(files).length} files)`);
  }
}
