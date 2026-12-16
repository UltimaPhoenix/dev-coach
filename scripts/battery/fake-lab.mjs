// The lab (lab.mjs) tried without risk: a home folder made for this, with a fake Homebrew and
// devcoach already in use, then the whole round (3, 4, 5, 7, 8, restore) and what goes wrong halfway.
// It uses the network: npm, and the beta marketplace on GitHub.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checks, LAB, NODE_BIN, workdir } from "./shared.mjs";

const { check, section, note, finish } = checks("the lab, in a fake home");
if (process.platform !== "darwin") {
  note("The lab works on macOS only: nothing to check on this system.");
  finish();
}
/** What the round cannot start without: it is said, and it counts as a failure. */
const need = (what, ok) => {
  if (ok) return;
  check(what, false);
  finish();
};

const builds = existsSync(join(LAB, "build")) ? readdirSync(join(LAB, "build")) : [];
const testVersion = builds
  .map((file) => file.match(/^devcoach-(.*)\.tgz$/)?.[1])
  .filter(Boolean)
  .sort()
  .at(-1);
need("the lab has a build (npm run battery -- build)", testVersion);
const claude = spawnSync("/bin/sh", ["-c", "command -v claude"], {
  encoding: "utf8",
}).stdout.trim();
need("Claude Code is here (claude on the PATH)", claude);

// ── The home ──────────────────────────────────────────────────────────────────
const HOME = workdir("home");
const BIN = join(HOME, "bin");
const DATA = join(HOME, ".devcoach");
const FAKE_LAB = join(HOME, "devcoach-lab");
const PROJECT = join(HOME, "project");
const DESKTOP_DIR = join(HOME, "Library", "Application Support", "Claude");
const DESKTOP = join(DESKTOP_DIR, "claude_desktop_config.json");
const SETTINGS = join(HOME, ".claude", "settings.json");
const BETA = "devcoach@ultimaphoenix-beta";
/** The version in use at the start: an older one than the published, as on a real computer. */
const STARTING_VERSION = "2.12.0";

const FAKE_BREW = `#!/bin/sh
# A fake Homebrew: one formula only, taken from npm. BREW_FAIL=uninstall|install makes it fail.
CELLAR="$HOME/opt/Cellar/devcoach"
case "$1" in
  list)
    [ -d "$CELLAR" ] && echo "devcoach $(ls "$CELLAR" | tail -1)" || exit 1 ;;
  uninstall)
    [ "$BREW_FAIL" = uninstall ] && { echo "Error: fake failure of brew uninstall" >&2; exit 1; }
    rm -rf "$CELLAR" "$HOME/bin/devcoach"
    echo "Uninstalling devcoach" ;;
  install)
    [ "$BREW_FAIL" = install ] && { echo "Error: fake failure of brew install" >&2; exit 1; }
    VERSION="\${BREW_VERSION:-$(npm view devcoach version)}"
    PREFIX="$CELLAR/$VERSION/libexec"
    mkdir -p "$PREFIX"
    npm install -g --silent --prefix "$PREFIX" "devcoach@$VERSION" >/dev/null 2>&1 || exit 1
    ENTRY="$PREFIX/lib/node_modules/devcoach/dist/bin.js"
    chmod +x "$ENTRY"
    ln -sf "$ENTRY" "$HOME/bin/devcoach"
    echo "devcoach $VERSION" ;;
  *) exit 1 ;;
esac
`;

for (const dir of [BIN, join(HOME, "npm"), join(HOME, ".claude"), DESKTOP_DIR, FAKE_LAB])
  mkdirSync(dir, { recursive: true });
mkdirSync(join(PROJECT, ".claude"), { recursive: true });
for (const name of ["node", "npm", "npx"]) symlinkSync(join(NODE_BIN, name), join(BIN, name));
symlinkSync(claude, join(BIN, "claude"));
writeFileSync(join(BIN, "brew"), FAKE_BREW);
chmodSync(join(BIN, "brew"), 0o755);
for (const name of ["build", "marketplace"])
  cpSync(join(LAB, name), join(FAKE_LAB, name), { recursive: true });

const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value));
const MY_HOOK = { type: "command", command: "echo my-hook" };
writeJson(SETTINGS, { theme: "dark", hooks: { Stop: [{ hooks: [MY_HOOK] }] } });
writeJson(DESKTOP, {
  mcpServers: { other: { command: "/bin/echo", args: ["x"] } },
  preference: 7,
});
writeJson(join(PROJECT, ".claude", "settings.json"), { permissions: { allow: ["Bash(ls:*)"] } });

const env = {
  ...process.env,
  HOME,
  DEVCOACH_LAB: FAKE_LAB,
  PATH: [BIN, join(HOME, "npm", "bin"), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter),
  npm_config_prefix: join(HOME, "npm"),
  npm_config_cache: join(HOME, ".npm"),
  NO_COLOR: "1",
};
for (const name of [
  "CLAUDECODE",
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_PLUGIN_ROOT",
  "DEVCOACH_DIR",
  "DEVCOACH_CLAUDE_DIR",
  "BATTERY_DIR",
])
  delete env[name];

// ── What the checks look at ───────────────────────────────────────────────────
const TIMEOUT = 600_000;
const sh = (command, extra = {}, cwd = HOME) =>
  spawnSync("/bin/sh", ["-c", command], {
    env: { ...env, ...extra },
    cwd,
    encoding: "utf8",
    timeout: TIMEOUT,
  });
/** One or more choices of the lab's menu, with the answers to its questions. */
function menu(answers, extra = {}) {
  const { stdout } = spawnSync(join(BIN, "node"), [join(import.meta.dirname, "lab.mjs")], {
    env: { ...env, ...extra },
    cwd: FAKE_LAB,
    input: `${answers.join("\n")}\nq\n`,
    encoding: "utf8",
    timeout: TIMEOUT,
  });
  const text = stdout ?? "";
  return {
    text,
    done: (text.match(/✓ Done/g) ?? []).length,
    stopped: text.match(/✗ Stopped: (.*)/)?.[1] ?? "",
  };
}
const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const plugins = () =>
  JSON.parse(sh("claude plugin list --json").stdout || "[]")
    .filter((plugin) => plugin.id.includes("devcoach"))
    .map((plugin) => `${plugin.id}:${plugin.scope}`)
    .sort()
    .join(" ");
const desktopServers = () => readJson(DESKTOP).mcpServers;
const onDatabase = (use, options = {}) => {
  const database = new DatabaseSync(join(DATA, "coaching.db"), options);
  try {
    return use(database);
  } finally {
    database.close();
  }
};
const lessons = () =>
  onDatabase((db) => db.prepare("SELECT COUNT(*) AS n FROM lessons").get().n, { readOnly: true });
const othersUntouched = () =>
  desktopServers().other?.command === "/bin/echo" &&
  readJson(DESKTOP).preference === 7 &&
  readFileSync(SETTINGS, "utf8").includes("my-hook");
const commandIsHere = () => existsSync(join(BIN, "devcoach"));

// ── The starting point ────────────────────────────────────────────────────────
section("starting point: Homebrew, the beta plugin (user and project), Claude Desktop");
const someLessons = ["closures", "promises", "event-loop", "modules"].map((id) => ({
  id,
  timestamp: "2026-01-01T10:00:00+00:00",
  topic_id: "javascript",
  categories: ["javascript"],
  title: `A lesson on ${id}`,
  level: "mid",
  summary: `What ${id} do`,
  body: `A lesson on ${id}, written for the checks.`,
}));
writeJson(join(HOME, "lessons.json"), someLessons);
sh("brew install devcoach", { BREW_VERSION: STARTING_VERSION });
sh("devcoach knowledge-add javascript --confidence 5");
sh("devcoach import lessons.json");
sh("devcoach install --force < /dev/null");
sh("claude plugin marketplace add UltimaPhoenix/claude-plugins-marketplace-beta");
sh(`claude plugin install ${BETA} --scope user`);
sh(`claude plugin install ${BETA} --scope project`, {}, PROJECT);
const start = plugins();
check(
  "ready",
  start === `${BETA}:project ${BETA}:user` && Boolean(desktopServers().devcoach),
  start,
);
const asAtTheStart = () => plugins() === start && Boolean(desktopServers().devcoach);

section("the whole round");
let run = menu(["3", "y", "y"]);
check(
  "3: the test plugin, MCP variant, and nothing else",
  run.done === 1 &&
    plugins() === "devcoach@devcoach-lab:user" &&
    !desktopServers().devcoach &&
    !commandIsHere(),
  run.stopped || plugins(),
);
run = menu(["4", "y"]);
check(
  "4: the CLI variant in its place",
  run.done === 1 && plugins() === "devcoach-cli@devcoach-lab:user",
  run.stopped || plugins(),
);
run = menu(["5", "y"]);
check(
  "5: the test command, Claude Desktop connected",
  run.done === 1 &&
    plugins() === "" &&
    Boolean(desktopServers().devcoach) &&
    sh("devcoach --version").stdout.includes(testVersion),
  run.stopped,
);
const before7 = readJson(DESKTOP);
run = menu(["7", "y", "8", "y"]);
check(
  "7 and 8: Claude Desktop only, there and back",
  run.done === 2 && JSON.stringify(readJson(DESKTOP)) === JSON.stringify(before7),
  run.stopped,
);
check("the hooks, servers and preferences of others are untouched", othersUntouched());
run = menu(["6", "y", "n"]);
check(
  "6: everything as it was, in the project folder too",
  run.done === 1 && asAtTheStart() && othersUntouched(),
  run.stopped || plugins(),
);

section("what goes wrong");
run = menu(["3", "y", "n"], { BREW_FAIL: "uninstall" });
check(
  "brew uninstall fails: it stops and says so",
  run.done === 0 && run.stopped.includes("brew uninstall"),
  run.stopped,
);
run = menu(["6", "y", "n"]);
check("…and the restore works from there", run.done === 1 && asAtTheStart(), run.stopped);
run = menu(["6", "y", "n"], { BREW_FAIL: "install" });
check(
  "brew install fails during the restore: it stops and says so",
  run.stopped.includes("brew install"),
  run.stopped,
);
run = menu(["6", "y", "n"]);
check(
  "…and a second restore gets to the end",
  run.done === 1 && Boolean(desktopServers().devcoach),
  run.stopped,
);

/** Runs something while a file is missing. */
const without = (path, use) => {
  renameSync(path, `${path}.away`);
  try {
    return use();
  } finally {
    renameSync(`${path}.away`, path);
  }
};
const nothingChanged = /nothing has changed/;
run = without(join(FAKE_LAB, "build"), () => menu(["5"]));
check(
  "the package is missing: it touches nothing",
  nothingChanged.test(run.stopped) && plugins() === start,
  run.stopped,
);
run = without(join(BIN, "claude"), () => menu(["4"]));
check(
  "claude is not on the PATH: it touches nothing",
  nothingChanged.test(run.stopped) && commandIsHere(),
  run.stopped,
);

const saved = lessons();
onDatabase((db) =>
  db.exec("DELETE FROM lessons WHERE rowid IN (SELECT rowid FROM lessons LIMIT 3)"),
);
menu(["6", "y", "y"]);
check(
  "restore with the data: the lessons come back, the ones of now are set aside",
  saved >= 3 &&
    lessons() === saved &&
    readdirSync(HOME).some((name) => name.startsWith(".devcoach.before-restore")),
  `${lessons()} of ${saved}`,
);

writeFileSync(DESKTOP, "{broken");
run = menu(["7", "y"]);
check(
  "a broken Claude Desktop configuration: it does not overwrite it",
  readFileSync(DESKTOP, "utf8") === "{broken",
  run.stopped,
);
run = menu(["2", "n", "x"]);
check(
  "a refusal and a wrong choice",
  run.stopped.includes("cancelled") && run.text.includes("Not a choice"),
);
finish();
