// Build and pack the Gemini CLI extension: the self-contained bundle (scripts/lib/
// self-contained.mjs) with gemini-extension/'s files around it — the manifest that starts the
// MCP server straight from the bundle, the command hooks on the bundle, the skill. Nothing is
// installed at run time. Gemini's release-based install flow (`gemini extensions install
// <repo-url>`) prefers a GitHub Release asset over a clone when one is attached; the manifest
// must sit at the ROOT of the archive, so the zip holds the extension's contents directly.
// Run `node scripts/sync-plugin.mjs` first (the gemini:zip npm script does).
//   → dist-gemini/devcoach/                               the extension as installed
//   → dist-gemini/devcoach-gemini-extension-<version>.zip
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { zipSync } from "fflate";
import { assertSelfContained, root, stageSelfContained, version } from "./lib/self-contained.mjs";

const out = process.env.DEVCOACH_DIST_GEMINI ?? join(root, "dist-gemini");
const extension = join(out, "devcoach");
rmSync(extension, { recursive: true, force: true });
mkdirSync(extension, { recursive: true });
stageSelfContained(extension);
assertSelfContained(extension, "gemini extension bundle");
cpSync(join(root, "gemini-extension"), extension, { recursive: true });

const files = {};
const addTree = (absDir, archiveDir) => {
  for (const entry of readdirSync(absDir).sort()) {
    const abs = join(absDir, entry);
    const arc = archiveDir ? `${archiveDir}/${entry}` : entry;
    if (statSync(abs).isDirectory()) addTree(abs, arc);
    else files[arc] = new Uint8Array(readFileSync(abs));
  }
};
addTree(extension, "");

const file = join(out, `devcoach-gemini-extension-${version}.zip`);
writeFileSync(file, zipSync(files, { level: 9 }));
console.log(`packed ${relative(root, file)} (${Object.keys(files).length} files)`);
