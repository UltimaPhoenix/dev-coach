// Pin the devcoach entry of the BETA marketplace (UltimaPhoenix/claude-plugins-marketplace-beta) to
// a canary build: the plugin zip of the rolling `next` prerelease, as an `archive` source with its
// sha256 — the zip holds the canary's own bundle. Same surgical merge, and the same kind of
// source, as update-marketplace.mjs.
// Usage: node scripts/update-beta-marketplace.mjs <version> <zip-url> <sha256> <marketplace.json> [name]
//   [name] is the plugin, `devcoach` when left out, as in update-marketplace.mjs.
import {
  BETA_MARKETPLACE_DESCRIPTION,
  BETA_MARKETPLACE_NAME,
  devcoachBetaEntry,
  isArchivePin,
  mergeMarketplaceEntry,
} from "./marketplace-entry.mjs";

const [version, url, sha256, file, name] = process.argv.slice(2);
if (!version || !url || !sha256 || !file) {
  console.error(
    "usage: node scripts/update-beta-marketplace.mjs <version> <zip-url> <sha256> <marketplace.json>",
  );
  process.exit(1);
}
if (!isArchivePin(url, sha256)) {
  console.error("update-beta-marketplace: the zip URL must be https and the sha256 64 hex chars");
  process.exit(1);
}

mergeMarketplaceEntry(file, devcoachBetaEntry(version, url, sha256.toLowerCase(), name), {
  name: BETA_MARKETPLACE_NAME,
  description: BETA_MARKETPLACE_DESCRIPTION,
});
console.log(`updated ${file} → ${name ?? "devcoach"} ${version} (beta, ${url})`);
