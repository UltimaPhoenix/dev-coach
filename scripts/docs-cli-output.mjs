// Capture the CLI output the docs show (website/src/data/cli-output.json, rendered by the site's
// <Terminal> component): real output, in colour (FORCE_COLOR=1), never typed by hand.
//
// Every command runs the way a user's install runs it, in a throwaway home: devcoach is packed
// from this checkout (`npm pack`, the tarball npm publishes) and installed with `npm install -g`
// into an nvm-style Node (`~/.nvm/versions/node/v<x>/`: this Node, hard-linked there), whose
// `bin/` is first on PATH, so `doctor` reports an npm-global install on Node via nvm instead of
// a source checkout. When `claude` is on your PATH it is linked into `~/.local/bin/` (where
// Claude Code's installer puts it) and `devcoach install` registers through `claude mcp add`, as
// on a real machine; it then writes only the throwaway home's `~/.claude.json`. The data is the
// screenshots' fixture with its dates shifted to offsets from today. In the output the throwaway
// home (and the home the demo lessons were recorded in) becomes `~`; nothing else is changed.
//
// After that kit come the install pages' own captures: one more throwaway home per install method
// (SCENES below), each laid out the way that method lays devcoach out, so `doctor` reports
// Homebrew, npx, the Claude Code plugin or the Gemini extension as it does on a user's machine.
//
// `npm run docs:cli-output` builds first, then runs this; macOS or Linux, Node 24+, and the npm
// registry reachable (the tarball's dependencies are installed from it).
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fixture = join(root, "scripts", "screenshots", "fixture.zip");
const outFile = join(root, "website", "src", "data", "cli-output.json");

const LESSON_ID = "lesson-redis-cache-stampede-001"; // the seed of the active demo course
const COURSE_ID = "from-a-cache-miss-to-a-stampede";
// The demo lessons were recorded in this home (their `folder`): shown as `~` too.
const FIXTURE_HOME = "/home/user";

// ── The demo data, dated from today ─────────────────────────────────────────────────────────
// Copied from scripts/screenshots.mjs (`freshenFixture`), which runs its capture on import and
// so cannot be imported from: keep the two in step.
const DAY = 86_400_000;
const LESSON_AGES_DAYS = [3, 5, 9, 16, 34, 61]; // newest → oldest, in the fixture's own order
const COURSE_AGES_DAYS = {
  "from-a-cache-miss-to-a-stampede": [3, 1],
  "retry-with-exponential-backoff-and-jitter": [20, 12],
};
const stamp = (now, ageDays) =>
  new Date(now - ageDays * DAY).toISOString().replace(/\.\d{3}Z$/, "Z");

function freshenFixture(zipPath, out) {
  const files = unzipSync(readFileSync(zipPath));
  const now = Date.now();
  const lessons = JSON.parse(strFromU8(files["lessons.json"]));
  lessons
    .sort((a, b) => (a.timestamp < b.timestamp ? 1 : -1))
    .forEach((lesson, i) => {
      lesson.timestamp = stamp(now, LESSON_AGES_DAYS[Math.min(i, LESSON_AGES_DAYS.length - 1)]);
    });
  files["lessons.json"] = strToU8(JSON.stringify(lessons, null, 2));
  if (files["courses.json"]) {
    const data = JSON.parse(strFromU8(files["courses.json"]));
    for (const course of data.courses) {
      const [created, updated] = COURSE_AGES_DAYS[course.id] ?? [3, 1];
      course.created_at = stamp(now, created);
      course.updated_at = stamp(now, updated);
      if (course.completed_at) course.completed_at = course.updated_at;
      const done = data.steps.filter((s) => s.course_id === course.id && s.done_at);
      done.forEach((s, i) => {
        s.done_at = stamp(now, created - ((created - updated) * (i + 1)) / (done.length + 1));
      });
    }
    files["courses.json"] = strToU8(JSON.stringify(data, null, 2));
  }
  if (files["learning-state.md"]) {
    files["learning-state.md"] = strToU8(
      strFromU8(files["learning-state.md"]).replace(
        /^_Last updated: .*_$/m,
        `_Last updated: ${stamp(now, LESSON_AGES_DAYS[0])}_`,
      ),
    );
  }
  writeFileSync(out, zipSync(files));
}

// ── The install ─────────────────────────────────────────────────────────────────────────────

/** `name` on a PATH string, or null. */
function onPath(name, path = process.env.PATH ?? "") {
  for (const dir of path.split(delimiter)) {
    const candidate = dir && join(dir, name);
    if (candidate && existsSync(candidate)) return candidate;
  }
  return null;
}

/** npm's own entry script: the npm running this script, the one beside this Node, or PATH's. */
function npmCli() {
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  const fromPath = onPath("npm");
  if (fromPath) candidates.push(realpathSync(fromPath));
  const found = candidates.find((p) => p?.endsWith("npm-cli.js") && existsSync(p));
  if (!found) throw new Error("npm not found (looked for npm-cli.js beside node and on PATH)");
  return found;
}

/** This Node at `target`: a hard link (same file, no copy), else a copy. */
function placeNode(target) {
  mkdirSync(dirname(target), { recursive: true });
  try {
    linkSync(process.execPath, target);
  } catch {
    copyFileSync(process.execPath, target);
    chmodSync(target, 0o755);
  }
  placeNodeLibrary(target);
}

/** A Node built against a shared libnode (Homebrew's) loads it from `../lib`: link it there too. */
function placeNodeLibrary(target) {
  const from = join(dirname(process.execPath), "..", "lib");
  if (!existsSync(from)) return;
  const to = join(dirname(target), "..", "lib");
  for (const name of readdirSync(from).filter((n) => n.startsWith("libnode."))) {
    mkdirSync(to, { recursive: true });
    symlinkSync(join(from, name), join(to, name));
  }
}

// The variables npm may need to reach the registry (proxy, CA); nothing else of this shell.
const NETWORK_ENV = Object.fromEntries(
  Object.entries(process.env).filter(([key]) =>
    /^(https?_proxy|no_proxy|node_extra_ca_certs|ssl_cert_file|npm_config_(https?_)?proxy|npm_config_noproxy|npm_config_cafile|npm_config_registry)$/i.test(
      key,
    ),
  ),
);

/** Pack this checkout once: the tarball npm would publish. */
function pack(dir) {
  const run = (args) =>
    execFileSync(process.execPath, [npmCli(), ...args], {
      cwd: dir,
      env: {
        ...NETWORK_ENV,
        HOME: dir,
        PATH: `${dirname(process.execPath)}${delimiter}/usr/bin:/bin`,
      },
      encoding: "utf8",
    }).trim();
  const name = run(["pack", root, "--ignore-scripts", "--pack-destination", dir, "--silent"])
    .split("\n")
    .at(-1);
  return join(dir, name);
}

/** `npm install -g` of the tarball under `prefix`, run by the Node in `nodeBin`. */
function npmGlobal(shared, home, nodeBin, prefix) {
  const env = {
    ...NETWORK_ENV,
    HOME: home,
    PATH: `${nodeBin}${delimiter}/usr/bin:/bin`,
    npm_config_cache: shared.cache, // one download of the dependencies for every home
  };
  const args = ["install", "-g", "--prefix", prefix, "--no-fund", "--no-audit", shared.tarball];
  execFileSync(join(nodeBin, "node"), [npmCli(), ...args], { cwd: home, env, encoding: "utf8" });
}

// ── A throwaway home ────────────────────────────────────────────────────────────────────────

/** A new home, and `tilde`: its path (and the demo lessons' recorded home) shown as `~`. */
function newHome() {
  const home = mkdtempSync(join(tmpdir(), "dc-cli-"));
  const homes = [...new Set([realpathSync(home), home])].sort((a, b) => b.length - a.length);
  const tilde = (text) =>
    homes
      .reduce((t, h) => t.split(h).join("~"), text)
      .split(`${FIXTURE_HOME}/`)
      .join("~/");
  return { home, tilde };
}

/** This Node the way nvm installs one; with `npm`, the `npm` and `npx` commands beside it. */
function nvmNode(home, { npm = false } = {}) {
  const bin = join(home, ".nvm", "versions", "node", `v${process.versions.node}`, "bin");
  placeNode(join(bin, "node"));
  if (npm) {
    const cli = npmCli();
    symlinkSync(cli, join(bin, "npm"));
    symlinkSync(join(dirname(cli), "npx-cli.js"), join(bin, "npx"));
  }
  return bin;
}

/** `claude` where Claude Code's installer puts it, when this machine has it; else null. */
function linkClaude(home) {
  const claude = onPath("claude");
  if (!claude) return null;
  const localBin = join(home, ".local", "bin");
  mkdirSync(localBin, { recursive: true });
  symlinkSync(realpathSync(claude), join(localBin, "claude"));
  return localBin;
}

/** A runner for one home: `run(command, args)` gives what the user sees, home shown as `~`. */
function runner({ home, tilde }, pathDirs, extraEnv = {}) {
  const env = {
    HOME: home,
    PATH: [...pathDirs.filter(Boolean), "/usr/bin", "/bin"].join(delimiter),
    FORCE_COLOR: "1",
    TERM: "xterm-256color",
    LANG: "en_US.UTF-8",
    // Claude Code, when linked: no update check, no telemetry from the throwaway home.
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    // Dates and times are shown in the local timezone: one zone, whatever machine captures.
    TZ: "UTC",
    ...NETWORK_ENV,
    ...extraEnv,
  };
  return (command, args, label = `${command} ${args.join(" ")}`) => {
    const r = spawnSync(command, args, { cwd: home, env, encoding: "utf8" });
    if (r.error) throw r.error;
    const output = tilde(`${r.stdout}${r.stderr}`).replace(/\s+$/, "");
    console.log(`  ${label}${r.status === 0 ? "" : ` (exit ${r.status})`}`);
    // e.g. `claude mcp add failed:` from a Claude Code that will not run in a bare home
    if (/\bfailed\b/.test(output)) console.warn(`    ↳ the output says "failed": read it`);
    return output;
  };
}

// ── The kit: one home, the commands in the order a reader meets them ────────────────────────
// [key, args]: a page shows `cli.<key>` under the command `devcoach <args>`. A fresh install,
// then the demo data, then the wiring, so each capture shows the state a reader is in at that
// point. `cwd` is the throwaway home.
const BACKUP_IN = ["Downloads", "devcoach-backup.zip"];
const KIT = [
  ["help", ["--help"]],
  ["doctorNotInstalled", ["doctor"]],
  ["restore", ["restore", `~/${BACKUP_IN.join("/")}`]],
  ["install", ["install"]],
  ["doctor", ["doctor"]],
  ["stats", ["stats"]],
  ["profile", ["profile"]],
  ["lessons", ["lessons"]],
  ["lessonsImported", ["lessons", "--imported"]],
  ["lesson", ["lesson", LESSON_ID]],
  ["courses", ["courses"]],
  ["course", ["course", COURSE_ID]],
  ["settings", ["settings"]],
  ["shareLast", ["share", "--last"]],
  ["backup", ["backup", "devcoach-backup.zip"]],
  ["installGemini", ["install", "--gemini"]],
  ["installCodex", ["install", "--codex"]],
  ["uninstall", ["uninstall"]],
];

function kit(shared) {
  const at = newHome();
  const { home } = at;
  try {
    const nodeBin = nvmNode(home);
    npmGlobal(shared, home, nodeBin, dirname(nodeBin));
    const localBin = linkClaude(home);
    console.log(
      localBin
        ? "  claude found: install registers through `claude mcp add`"
        : "  no claude on PATH: install writes ~/.claude.json itself",
    );
    mkdirSync(join(home, ...BACKUP_IN.slice(0, -1)), { recursive: true });
    freshenFixture(fixture, join(home, ...BACKUP_IN));
    const run = runner(at, [nodeBin, localBin]);
    const output = {};
    for (const [key, args] of KIT) {
      // A share name for the share capture, as the screenshots use (the fixture keeps it empty).
      if (key === "shareLast") run("devcoach", ["set", "share_name", "Alex"]);
      const real = args.map((a) => (a.startsWith("~/") ? join(home, a.slice(2)) : a));
      output[key] = run("devcoach", real, `devcoach ${args.join(" ")}`);
    }
    return output;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

// ── The install pages: one home per install method ──────────────────────────────────────────
// Each scene lays its home out the way that method does and returns `{ key: output }`. A scene
// that needs a tool this machine lacks returns null, and the captures it would take are kept
// as they were. Not here, on purpose: what depends on the machine that captures (the Claude
// Desktop page's `doctor` against a real Desktop log looks for devcoach on that log's PATH, in
// real folders) and what needs another Node or no network (the launchers' failure messages).
// Those stay in their pages, with the version they were captured with.

/** `npm install -g devcoach` on Node from nvm, then `devcoach install`. */
function npmGlobalScene(shared) {
  const at = newHome();
  const { home } = at;
  try {
    const nodeBin = nvmNode(home);
    npmGlobal(shared, home, nodeBin, dirname(nodeBin));
    const run = runner(at, [nodeBin, linkClaude(home)]);
    run("devcoach", ["install"]);
    return { doctorGlobal: run("devcoach", ["doctor"]) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** `npx -y devcoach`: nothing installed, npx keeps the package in its own cache. */
function npxScene(shared) {
  const at = newHome();
  const { home } = at;
  try {
    const nodeBin = nvmNode(home, { npm: true });
    const run = runner(at, [nodeBin, linkClaude(home)]);
    // The tarball stands for the package on npm: npx unpacks it under ~/.npm/_npx all the same.
    const npx = (command) =>
      run(
        "npx",
        ["-y", "--package", shared.tarball, "devcoach", command],
        `npx -y devcoach ${command}`,
      );
    npx("install");
    return { doctorNpx: npx("doctor") };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/**
 * Homebrew, laid out as the formula installs it: Node and devcoach each in their Cellar folder
 * (devcoach with `npm install -g --prefix <Cellar>/libexec`), both linked into the prefix's
 * `bin/`. The prefix is `~/.linuxbrew`, Homebrew's own on Linux, so it fits in the home.
 */
function homebrewScene(shared) {
  const at = newHome();
  const { home } = at;
  try {
    const prefix = join(home, ".linuxbrew");
    const bin = join(prefix, "bin");
    const nodeCellar = join(prefix, "Cellar", "node", process.versions.node, "bin");
    const libexec = join(prefix, "Cellar", "devcoach", shared.version, "libexec");
    placeNode(join(nodeCellar, "node"));
    npmGlobal(shared, home, nodeCellar, libexec);
    mkdirSync(bin, { recursive: true });
    symlinkSync(join(nodeCellar, "node"), join(bin, "node"));
    symlinkSync(join(libexec, "bin", "devcoach"), join(bin, "devcoach"));
    const run = runner(at, [bin, linkClaude(home)]);
    return { brewInstall: run("devcoach", ["install"]), brewDoctor: run("devcoach", ["doctor"]) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** A computer with one beta agent and no Claude Code: `install --<agent>`, doctor, uninstall. */
function betaAgentScene(shared, agent, prepare = () => {}) {
  const at = newHome();
  const { home } = at;
  try {
    const nodeBin = nvmNode(home);
    npmGlobal(shared, home, nodeBin, dirname(nodeBin));
    const run = runner(at, [nodeBin]);
    run("devcoach", ["install", `--${agent}`]);
    prepare(home, join(nodeBin, "devcoach"));
    const name = agent[0].toUpperCase() + agent.slice(1);
    return {
      [`doctor${name}`]: run("devcoach", ["doctor"]),
      [`uninstall${name}`]: run("devcoach", ["uninstall", `--${agent}`]),
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** The table the Codex page has the reader add by hand: devcoach never writes TOML. */
function addCodexServer(home, command) {
  const config = join(home, ".codex", "config.toml");
  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(config, `[mcp_servers.devcoach]\ncommand = "${command}"\nargs = ["mcp"]\n`);
}

/**
 * A launcher's own `doctor`, the first thing it does being to install the devcoach it pins from
 * npm, as on a user's machine. So these two captures show the released devcoach of that version:
 * this checkout's build right after a release, the previous release's while one is prepared.
 */
function launcherDoctor(at, nodeBin, launcher, extraEnv = {}) {
  const run = runner(at, [nodeBin, join(at.home, ".local", "bin")], extraEnv);
  return run("node", [launcher, "doctor"], "node …/scripts/launch.mjs doctor");
}

/**
 * The Claude Code plugin, installed by Claude Code itself from a marketplace named like the
 * public one (`ultimaphoenix`) whose plugin is this checkout's `plugin/`. Needs `claude`.
 */
function pluginScene() {
  const at = newHome();
  const { home } = at;
  try {
    const nodeBin = nvmNode(home, { npm: true });
    if (!linkClaude(home)) return null;
    const marketplace = join(home, "marketplace");
    mkdirSync(join(marketplace, ".claude-plugin"), { recursive: true });
    cpSync(join(root, "plugin"), join(marketplace, "plugin"), { recursive: true });
    const self = JSON.parse(readFileSync(join(root, ".claude-plugin", "marketplace.json"), "utf8"));
    writeFileSync(
      join(marketplace, ".claude-plugin", "marketplace.json"),
      JSON.stringify({ ...self, name: "ultimaphoenix" }),
    );
    const run = runner(at, [nodeBin, join(home, ".local", "bin")]);
    run("claude", ["plugin", "marketplace", "add", marketplace], "claude plugin marketplace add …");
    run("claude", ["plugin", "install", "devcoach@ultimaphoenix"]);
    const installed = JSON.parse(
      readFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), "utf8"),
    ).plugins["devcoach@ultimaphoenix"][0];
    return {
      doctorPlugin: launcherDoctor(
        at,
        nodeBin,
        join(installed.installPath, "scripts", "launch.mjs"),
        {
          // What Claude Code gives the plugin's processes: where the plugin keeps its own data.
          CLAUDE_PLUGIN_DATA: join(home, ".claude", "plugins", "data", "devcoach-ultimaphoenix"),
        },
      ),
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** The Gemini extension where `gemini extensions install` puts it: a copy of the folder. */
function geminiExtensionScene() {
  const at = newHome();
  const { home } = at;
  try {
    const nodeBin = nvmNode(home, { npm: true });
    const extension = join(home, ".gemini", "extensions", "devcoach");
    mkdirSync(dirname(extension), { recursive: true });
    cpSync(join(root, "gemini-extension"), extension, { recursive: true });
    return {
      doctorExtension: launcherDoctor(at, nodeBin, join(extension, "scripts", "launch.mjs")),
    };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const SCENES = [
  ["npm install -g", npmGlobalScene],
  ["npx", npxScene],
  ["Homebrew", homebrewScene],
  ["Gemini CLI", (shared) => betaAgentScene(shared, "gemini")],
  ["Codex CLI", (shared) => betaAgentScene(shared, "codex", addCodexServer)],
  ["the Claude Code plugin", pluginScene],
  ["the Gemini extension", geminiExtensionScene],
];

function main() {
  const major = Number.parseInt(process.versions.node, 10);
  if (major < 24) throw new Error(`Node ${process.versions.node}: devcoach needs Node 24 or newer`);
  if (!existsSync(join(root, "dist", "bin.js"))) throw new Error("no dist/bin.js: npm run build");

  const work = mkdtempSync(join(tmpdir(), "dc-cli-shared-"));
  try {
    const shared = {
      tarball: pack(work),
      cache: join(work, "npm-cache"),
      version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
    };
    const previous = existsSync(outFile) ? JSON.parse(readFileSync(outFile, "utf8")) : {};
    console.log(`The kit, devcoach ${shared.version} installed with npm in a throwaway home…`);
    const output = kit(shared);
    for (const [name, scene] of SCENES) {
      console.log(`${name}…`);
      const captured = scene(shared);
      if (captured) Object.assign(output, captured);
      else
        console.warn(`  skipped (a tool it needs is not on this machine): its captures are kept`);
    }
    // A capture no scene took this time (a skipped scene) stays as it was.
    const merged = { ...previous, ...output };
    mkdirSync(dirname(outFile), { recursive: true });
    writeFileSync(outFile, `${JSON.stringify(merged, null, 2)}\n`);
    console.log(`Wrote ${outFile} (${Object.keys(merged).length} captures).`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

try {
  main();
} catch (err) {
  console.error(err);
  process.exit(1);
}
