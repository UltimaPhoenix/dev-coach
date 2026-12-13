// Keep the tracked files of the Claude Code plugin (plugin/) and the Gemini CLI extension
// (gemini-extension/) in sync with the repo's single sources of truth. Neither folder is a
// whole plugin by itself: the build puts the self-contained bundle in (scripts/build-plugin.mjs,
// scripts/build-gemini-extension.mjs). What is synced here is what git holds:
//   • plugin/.claude-plugin/plugin.json  version  ←  package.json version
//   • plugin/skills/devcoach/            ←  the skill as src/skill.ts writes it for the MCP transport:
//                                            assets/SKILL.md with assets/transports/mcp.md in its slot,
//                                            assets/references/, assets/formats/ (+ assets/hooks/, the paint)
//   • plugin/commands/                   ←  assets/commands/*.md, written for the `mcp` flavour
//                                            (scripts/lib/plugin-commands.mjs)
//   • gemini-extension/gemini-extension.json  version  ←  package.json version
//   • gemini-extension/skills/devcoach/  ←  the same skill files (no hooks/)
//   • server.json (MCP Registry) versions ←  package.json version
//   • .claude-plugin/marketplace.json version ←  package.json version (self-marketplace entry)
//   • plugin/LICENSE + gemini-extension/LICENSE  ←  LICENSE (AGPL text ships with every install)
// Idempotent: writing the same content twice is a no-op. Run it in the bump job and before packing.
//   node scripts/sync-plugin.mjs
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
// The one place that says what a copy of the skill holds, and how SKILL.md is written for a
// transport — the same files `devcoach install` writes. Node runs the TypeScript as it is.
import { readSkillFiles } from "../src/skill.ts";
import { FLAVOURS, writeCommands } from "./lib/plugin-flavours.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

/**
 * Write the bundled skill of a host into `skillDir`: every skill file, nothing left over from an
 * earlier sync. Both hosts reach devcoach through its MCP server, so both get the MCP transport.
 */
function writeSkill(skillDir) {
  mkdirSync(skillDir, { recursive: true });
  for (const folder of ["references", "formats"]) {
    rmSync(join(skillDir, folder), { recursive: true, force: true });
  }
  for (const file of readSkillFiles("mcp")) {
    const path = join(skillDir, ...file.path.split("/"));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, file.content);
  }
}

// 1. Sync the plugin manifest version with an in-place regex edit (same approach as the mcpb manifest
//    in the bump job) so the file keeps its Biome formatting — a full reserialize would fight Biome.
const manifestPath = join(root, "plugin", ".claude-plugin", "plugin.json");
const manifest = readFileSync(manifestPath, "utf8");
writeFileSync(manifestPath, manifest.replace(/"version": "[^"]+"/, `"version": "${version}"`));

// 2. Write the coaching skill (single source of truth: assets/SKILL.md + the transport file,
//    assets/references/ for progressive disclosure, assets/formats/).
const skillDir = join(root, "plugin", "skills", "devcoach");
writeSkill(skillDir);
// The code that paints the card (assets/hooks): the plugin's hooks.json names it from here.
rmSync(join(skillDir, "hooks"), { recursive: true, force: true });
cpSync(join(root, "assets", "hooks"), join(skillDir, "hooks"), { recursive: true });

// The slash commands: one source, written here as the `mcp` flavour ships them.
writeCommands(FLAVOURS.mcp, join(root, "plugin", "commands"));

// 3. The same two steps for the Gemini CLI extension (manifest version, skill copy).
const extManifestPath = join(root, "gemini-extension", "gemini-extension.json");
const extManifest = readFileSync(extManifestPath, "utf8");
writeFileSync(
  extManifestPath,
  extManifest.replace(/"version": "[^"]+"/, `"version": "${version}"`),
);
writeSkill(join(root, "gemini-extension", "skills", "devcoach"));
// 4. Pin the MCP Registry manifest (server.json) to this release: the top-level `version` and every
//    `packages[].version` (the registry validates them against the npm tarball). The `mcp-registry`
//    CI job refuses to publish when this drifts from the released version.
const serverJsonPath = join(root, "server.json");
const serverJson = readFileSync(serverJsonPath, "utf8");
writeFileSync(serverJsonPath, serverJson.replace(/"version": "[^"]+"/g, `"version": "${version}"`));

// 5. Pin the self-marketplace entry (a built checkout doubles as a one-plugin marketplace:
//    `npm run plugin:build`, then `/plugin marketplace add <this folder>`); its only "version"
//    is the entry's.
const selfMarketPath = join(root, ".claude-plugin", "marketplace.json");
const selfMarket = readFileSync(selfMarketPath, "utf8");
writeFileSync(selfMarketPath, selfMarket.replace(/"version": "[^"]+"/, `"version": "${version}"`));

// 6. Ship the license text with both extensions — an install from the marketplace, the offline
//    zips and the Gemini extension never see the npm tarball, which is where LICENSE otherwise lives.
for (const dir of ["plugin", "gemini-extension"]) {
  copyFileSync(join(root, "LICENSE"), join(root, dir, "LICENSE"));
}

console.log(
  `synced plugin + gemini-extension + server.json + self-marketplace → version ${version}, SKILL.md + commands + LICENSE written`,
);
