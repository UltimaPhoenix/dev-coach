// The edge cases of a build: wrong settings, odd input, ports taken, damaged files, changes of
// setup. Every case has a devcoach of its own in a throwaway folder.
// usage: limits.mjs [bin.js]
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { coaching } from "./limits/coaching.mjs";
import { computer } from "./limits/computer.mjs";
import { data } from "./limits/data.mjs";
import { sandbox } from "./sandbox.mjs";
import { checks, REPO, workdir } from "./shared.mjs";

const built = join(REPO, "dist-plugin", "devcoach", "dist", "bin.js");
const bin = resolve(process.argv[2] ?? built);
if (!existsSync(bin)) throw new Error(`${bin} is not there: run \`npm run battery -- build\``);
const folder = workdir("limits");
const results = checks("edge cases");
const context = { ...results, bin, fresh: (name) => sandbox(join(folder, name), bin) };

await coaching(context);
await data(context);
await computer(context);
results.finish();
