// Stage the self-contained bundle (scripts/lib/self-contained.mjs) + manifest + icon into
// mcpb/build/, prove it resolves outside the repo, validate, then pack the .mcpb with the official
// @anthropic-ai/mcpb CLI (npx fetches it), and open the result as Claude Desktop does.
//   node scripts/build-mcpb.mjs            →  dist-mcpb/devcoach-<version>.mcpb
//
// The file is not signed, on purpose. `mcpb sign` (2.1.2, the latest release) appends its block
// after the zip without counting it in the zip's comment length, and Claude Desktop's strict
// reader refuses such a file: the self-signed 3.0.0 release did not install ("Invalid comment
// length"; modelcontextprotocol/mcpb#278, fixed on their main, never released). And the signature
// bought nothing: Claude Desktop's check never reports one as valid (mcpb#260), so a signed file
// and an unsigned one look the same to the user. A signature can come back when both are fixed;
// readStrictly below then says whether the signed file still opens.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertSelfContained, root, stageSelfContained, version } from "./lib/self-contained.mjs";
import { readStrictly } from "./lib/strict-zip.mjs";

const stage = join(root, "mcpb", "build");
const out = join(root, "dist-mcpb");

rmSync(stage, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
// One self-contained file: the npm dist/ imports its dependencies, which the extension cannot install.
stageSelfContained(stage);

const manifest = JSON.parse(readFileSync(join(root, "mcpb", "manifest.json"), "utf8"));
manifest.version = version; // keep in sync with package.json
writeFileSync(join(stage, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
if (existsSync(join(root, "mcpb", "icon.png"))) {
  cpSync(join(root, "mcpb", "icon.png"), join(stage, "icon.png"));
}

assertSelfContained(stage, "mcpb bundle");

// Validate the staged manifest against the official schema before packing (fail fast).
execFileSync("npx", ["-y", "@anthropic-ai/mcpb", "validate", join(stage, "manifest.json")], {
  stdio: "inherit",
});

mkdirSync(out, { recursive: true });
const file = join(out, `devcoach-${version}.mcpb`);
execFileSync("npx", ["-y", "@anthropic-ai/mcpb", "pack", stage, file], { stdio: "inherit" });
// What Claude Desktop does first with the file: read it with a strict zip reader. A refusal
// here is a file nobody could install.
try {
  console.log(
    `packed ${file} (${await readStrictly(file)} entries, read as Claude Desktop reads it)`,
  );
} catch (err) {
  console.error(`✗ ${file} does not open with a strict zip reader: ${err.message}`);
  process.exit(1);
}
