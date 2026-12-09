// Surgically update the devcoach entry in the aggregator marketplace ("tap") repo's marketplace.json.
// The file is SHARED across every UltimaPhoenix plugin, so we merge — never regenerate — to avoid
// clobbering other plugins' entries. Idempotent: re-running with the same args is a no-op.
// The entry is an `archive` source: the release's plugin zip, pinned by URL and sha256. The plugin
// holds a built bundle (dist/bin.js), which no git ref of this repository contains, so a
// `git-subdir` source at the release tag would install a plugin that cannot start.
// Usage: node scripts/update-marketplace.mjs <version> <zip-url> <sha256> <path-to-marketplace.json> [name]
//   [name] pins another flavour of the plugin as an entry of its own (`devcoach-cli`, with that
//   flavour's zip); without it the entry is `devcoach`.
//   e.g. node scripts/update-marketplace.mjs 3.0.0 \
//     https://github.com/UltimaPhoenix/dev-coach/releases/download/v3.0.0/devcoach-plugin-archive-3.0.0.zip \
//     <sha256 of that zip> mkt/.claude-plugin/marketplace.json
import {
  devcoachEntry,
  isArchivePin,
  MARKETPLACE_DESCRIPTION,
  mergeMarketplaceEntry,
} from "./marketplace-entry.mjs";

const [version, url, sha256, file, name] = process.argv.slice(2);
if (!version || !url || !sha256 || !file) {
  console.error(
    "usage: node scripts/update-marketplace.mjs <version> <zip-url> <sha256> <marketplace.json>",
  );
  process.exit(1);
}
if (!isArchivePin(url, sha256)) {
  console.error("update-marketplace: the zip URL must be https and the sha256 64 hex chars");
  process.exit(1);
}

// Entry metadata comes from plugin/.claude-plugin/plugin.json (see marketplace-entry.mjs); only
// the source is specific to a release.
const entry = {
  ...devcoachEntry(version, { source: "archive", url, sha256: sha256.toLowerCase() }),
  ...(name ? { name } : {}),
};
mergeMarketplaceEntry(file, entry, { name: "ultimaphoenix", description: MARKETPLACE_DESCRIPTION });
console.log(`updated ${file} → ${entry.name} ${version} (${url})`);
