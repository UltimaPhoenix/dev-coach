// The pacing figure draws devcoach's real defaults: the twin of NUMBER_SETTINGS in
// src/core/models.ts.
// Run with `npm test` (node --test; Node 24+ strips the types natively).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PACING_DEFAULTS } from "./defaults.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const models = readFileSync(join(repo, "src", "core", "models.ts"), "utf8");

/** The default of one key inside `export const NUMBER_SETTINGS = { … } as const;`. */
function productDefault(key: string): number {
  const block = models.match(/export const NUMBER_SETTINGS = \{([\s\S]*?)\n\} as const;/);
  assert.ok(block, "NUMBER_SETTINGS in src/core/models.ts");
  const value = block[1].match(new RegExp(`\\b${key}: \\{[^}]*\\bdefault: (\\d+)`));
  assert.ok(value, `${key} in NUMBER_SETTINGS`);
  return Number(value[1]);
}

test("the figure's numbers are the product defaults", () => {
  assert.deepEqual(
    {
      maxPerDay: productDefault("max_per_day"),
      minGapMinutes: productDefault("min_gap_minutes"),
      nudgeEvery: productDefault("nudge_every"),
    },
    { ...PACING_DEFAULTS },
  );
});
