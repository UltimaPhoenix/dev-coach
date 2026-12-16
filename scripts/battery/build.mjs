// Builds every format from the code and refreshes the lab folder: the npm package, the plugins and
// a local marketplace for them, the Gemini extension, the Claude Desktop one, the standalone zip.
// usage: build.mjs [--bump]
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { LAB, REPO } from "./shared.mjs";

const run = (command, ...args) => {
  console.log(`  $ ${command} ${args.join(" ")}`);
  const done = spawnSync(command, args, {
    cwd: REPO,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    shell: process.platform === "win32",
  });
  if (done.status !== 0) {
    console.log(`${done.stdout}${done.stderr}`.trim().split("\n").slice(-12).join("\n"));
    console.log(`✗ stopped at: ${command} ${args.join(" ")}`);
    process.exit(1);
  }
  return done.stdout.trim();
};
const replaceIn = (file, from, to) =>
  writeFileSync(file, readFileSync(file, "utf8").replaceAll(from, to));

const manifest = join(REPO, "package.json");
let { version } = JSON.parse(readFileSync(manifest, "utf8"));
if (process.argv.includes("--bump")) {
  const numbered = version.match(/^(.*-test\.)(\d+)$/);
  if (!numbered) {
    console.log(`✗ ${version} is not a test version (…-test.N): only those have a number to raise`);
    process.exit(1);
  }
  const next = `${numbered[1]}${Number(numbered[2]) + 1}`;
  for (const file of [manifest, join(REPO, "mcpb", "manifest.json")])
    replaceIn(file, version, next);
  version = next;
  run("npm", "install", "--package-lock-only", "--silent");
}
console.log(`Build ${version}`);
run("npm", "run", "build");
run("npm", "run", "plugin:build");
for (const flavour of ["cli", "codex"])
  run("node", "scripts/build-plugin.mjs", "--flavour", flavour);
const standalone = join(REPO, "dist-standalone");
for (const file of existsSync(standalone) ? readdirSync(standalone) : [])
  if (file.endsWith(".zip")) rmSync(join(standalone, file));
for (const format of ["standalone", "gemini:zip", "mcpb"]) run("npm", "run", format);

const packages = join(LAB, "build");
mkdirSync(join(packages, "old"), { recursive: true });
for (const file of readdirSync(packages))
  if (file.endsWith(".tgz")) renameSync(join(packages, file), join(packages, "old", file));
run("npm", "pack", "--silent", "--pack-destination", packages);

// A marketplace on this computer, so that the plugins install the way a user's do.
const market = join(LAB, "marketplace");
const plugins = ["devcoach", "devcoach-cli"].map((name) => {
  const copy = join(market, name);
  rmSync(copy, { recursive: true, force: true });
  cpSync(join(REPO, "dist-plugin", name), copy, { recursive: true });
  const plugin = JSON.parse(readFileSync(join(copy, ".claude-plugin", "plugin.json"), "utf8"));
  return { ...plugin, category: "learning", source: `./${name}` };
});
mkdirSync(join(market, ".claude-plugin"), { recursive: true });
writeFileSync(
  join(market, ".claude-plugin", "marketplace.json"),
  `${JSON.stringify(
    {
      name: "devcoach-lab",
      description: "devcoach test builds on this computer. Nothing here is published.",
      owner: plugins[0].author,
      plugins,
    },
    null,
    2,
  )}\n`,
);
run("claude", "plugin", "validate", market);
console.log(`✓ The lab has build ${version}`);
