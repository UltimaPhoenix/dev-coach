// Keep the Claude Code plugin (plugin/) and the Gemini CLI extension (gemini-extension/)
// in sync with the repo's single sources of truth:
//   • plugin/.claude-plugin/plugin.json  version  ←  package.json version
//   • plugin/skills/devcoach/            ←  assets/SKILL.md + assets/references/ + formats/ + app/
//   • gemini-extension/gemini-extension.json  version  ←  package.json version
//   • gemini-extension/skills/devcoach/  ←  assets/SKILL.md + assets/references/
//   • both package.json pins             ←  package.json version
//   • server.json (MCP Registry) versions ←  package.json version
//   • .claude-plugin/marketplace.json version ←  package.json version (self-marketplace entry)
//   • plugin/LICENSE + gemini-extension/LICENSE  ←  LICENSE (AGPL text ships with every install)
//   • plugin/scripts/launch.mjs + gemini-extension/scripts/launch.mjs  ←  assets/launcher/launch.mjs
// Idempotent: writing the same content twice is a no-op. Run it in the bump job and before packing.
//   node scripts/sync-plugin.mjs
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;

// 1. Sync the plugin manifest version with an in-place regex edit (same approach as the mcpb manifest
//    in the bump job) so the file keeps its Biome formatting — a full reserialize would fight Biome.
const manifestPath = join(root, "plugin", ".claude-plugin", "plugin.json");
const manifest = readFileSync(manifestPath, "utf8");
writeFileSync(manifestPath, manifest.replace(/"version": "[^"]+"/, `"version": "${version}"`));

// 2. Copy the coaching skill verbatim (single source of truth: assets/SKILL.md +
//    assets/references/ for progressive disclosure).
const skillDir = join(root, "plugin", "skills", "devcoach");
mkdirSync(skillDir, { recursive: true });
cpSync(join(root, "assets", "SKILL.md"), join(skillDir, "SKILL.md"));
rmSync(join(skillDir, "references"), { recursive: true, force: true });
cpSync(join(root, "assets", "references"), join(skillDir, "references"), { recursive: true });
rmSync(join(skillDir, "formats"), { recursive: true, force: true });
cpSync(join(root, "assets", "formats"), join(skillDir, "formats"), { recursive: true });
// The app template (assets/app): references/app.md has a model copy it, never retype it.
rmSync(join(skillDir, "app"), { recursive: true, force: true });
cpSync(join(root, "assets", "app"), join(skillDir, "app"), { recursive: true });
// The code that paints the card (assets/hooks): the plugin's hooks.json names it from here.
rmSync(join(skillDir, "hooks"), { recursive: true, force: true });
cpSync(join(root, "assets", "hooks"), join(skillDir, "hooks"), { recursive: true });

// 3. Pin the published devcoach version the plugin installs at runtime (scripts/launch.mjs) to this
//    release — same in-place regex approach, so a version bump re-triggers the launcher's npm install.
const pluginPkgPath = join(root, "plugin", "package.json");
const pluginPkg = readFileSync(pluginPkgPath, "utf8");
writeFileSync(pluginPkgPath, pluginPkg.replace(/"devcoach": "[^"]+"/, `"devcoach": "${version}"`));

// 4. Same three steps for the Gemini CLI extension (manifest version, skill copy, runtime pin).
const extManifestPath = join(root, "gemini-extension", "gemini-extension.json");
const extManifest = readFileSync(extManifestPath, "utf8");
writeFileSync(
  extManifestPath,
  extManifest.replace(/"version": "[^"]+"/, `"version": "${version}"`),
);
const extSkillDir = join(root, "gemini-extension", "skills", "devcoach");
mkdirSync(extSkillDir, { recursive: true });
cpSync(join(root, "assets", "SKILL.md"), join(extSkillDir, "SKILL.md"));
rmSync(join(extSkillDir, "references"), { recursive: true, force: true });
cpSync(join(root, "assets", "references"), join(extSkillDir, "references"), { recursive: true });
rmSync(join(extSkillDir, "formats"), { recursive: true, force: true });
cpSync(join(root, "assets", "formats"), join(extSkillDir, "formats"), { recursive: true });
rmSync(join(extSkillDir, "app"), { recursive: true, force: true });
cpSync(join(root, "assets", "app"), join(extSkillDir, "app"), { recursive: true });
const extPkgPath = join(root, "gemini-extension", "package.json");
const extPkg = readFileSync(extPkgPath, "utf8");
writeFileSync(extPkgPath, extPkg.replace(/"devcoach": "[^"]+"/, `"devcoach": "${version}"`));

// 5. Pin the MCP Registry manifest (server.json) to this release: the top-level `version` and every
//    `packages[].version` (the registry validates them against the npm tarball). The `mcp-registry`
//    CI job refuses to publish when this drifts from the released version.
const serverJsonPath = join(root, "server.json");
const serverJson = readFileSync(serverJsonPath, "utf8");
writeFileSync(serverJsonPath, serverJson.replace(/"version": "[^"]+"/g, `"version": "${version}"`));

// 6. Pin the self-marketplace entry (the repo doubles as a one-plugin marketplace for
//    `claude plugin marketplace add UltimaPhoenix/dev-coach`); its only "version" is the entry's.
const selfMarketPath = join(root, ".claude-plugin", "marketplace.json");
const selfMarket = readFileSync(selfMarketPath, "utf8");
writeFileSync(selfMarketPath, selfMarket.replace(/"version": "[^"]+"/, `"version": "${version}"`));

// 7. Ship the license text with both extensions — an install from the marketplace, the offline
//    zips and the Gemini extension never see the npm tarball, which is where LICENSE otherwise lives.
for (const dir of ["plugin", "gemini-extension"]) {
  copyFileSync(join(root, "LICENSE"), join(root, dir, "LICENSE"));
}

// 8. One launcher for both hosts (assets/launcher/launch.mjs); what differs between them — the
//    label, the data dir — lives in each scripts/launch.config.json, which is NOT synced.
for (const dir of ["plugin", "gemini-extension"]) {
  copyFileSync(
    join(root, "assets", "launcher", "launch.mjs"),
    join(root, dir, "scripts", "launch.mjs"),
  );
}

console.log(
  `synced plugin + gemini-extension + server.json + self-marketplace → version ${version}, SKILL.md + LICENSE + launcher copied, devcoach pinned`,
);
