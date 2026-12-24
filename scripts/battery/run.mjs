#!/usr/bin/env node
// devcoach's test battery, behind one command. Run by hand, or by an agent (README.md says how);
// it is not part of the CI. Every result goes to history.jsonl in the lab folder.
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, globSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { AGENTS, AREAS } from "./catalogue.mjs";
import { localTime, record, thisBuild, writeCoverage } from "./history.mjs";
import { LAB, REPO, tilde } from "./shared.mjs";

const HELP = `usage: npm run battery -- <command>

  build [--bump]       build everything from the code and refresh the lab (--bump: next test number)
  all                  every check that spends no tokens
  sessions <group…>    real Claude Code sessions (SPENDS TOKENS)
                         groups: base, paths, uses, courses, config, maps, permissions, app,
                         installed, all
                         --model haiku|sonnet|opus (haiku unless you say) · --repeat N
  cost [<folder>…]     what the lessons of those sessions cost: calls, tokens, sizes (no tokens spent)
                         nothing named: the last round · --context 25000,400000 · --later-calls N · --json
  coverage             write COVERAGE.md again from the history
  record <area>        record a check made by hand, or judged by an agent
                         --agent … --outcome ok|failed [--note "…"] [--model …]
                         [--system darwin|win32|linux] [--install …] [--build …]
                         [--how "by hand"|llm] [--level real|protocol]
  list                 the checks and the scenarios

One check alone: code, package, limits, hooks, lab, app, desktop, extension
The code under test: ${tilde(REPO)} (DEVCOACH_REPO names another)
The lab folder:      ${tilde(LAB)} (DEVCOACH_LAB names another)`;

const here = dirname(fileURLToPath(import.meta.url));
const script = (name) => ({ command: process.execPath, args: [join(here, `${name}.mjs`)] });
/** The checks with no tokens, in the order that pays: first the ones that fail fast. */
const CHECKS = {
  code: { area: "code", agent: "code-only", ...script("code") },
  package: { area: "package", agent: "code-only", ...script("package") },
  limits: { area: "limits", agent: "code-only", ...script("limits") },
  hooks: { area: "hooks", agent: "claude-code", ...script("hooks") },
  lab: { area: "install", agent: "code-only", ...script("fake-lab") },
  app: { area: "app", agent: "claude-desktop", ...script("app") },
  desktop: { area: "server", agent: "claude-desktop", ...script("desktop") },
  extension: { area: "dashboard", agent: "claude-desktop", ...script("extension") },
};

const playwright = () =>
  globSync(join(homedir(), ".npm/_npx/*/node_modules/playwright/index.mjs"))[0];
const stamp = localTime().replace(/[ :]/g, "-");
const results = join(LAB, "results", stamp);

/** Runs a script, shows it, keeps its output, and records the results it declares. */
function launch(name, { command, args, area, agent }) {
  mkdirSync(results, { recursive: true });
  const logFile = createWriteStream(join(results, `${name}.log`));
  console.log(`\n═══ ${name}`);
  return new Promise((done) => {
    const start = Date.now();
    const child = spawn(command, args, {
      cwd: REPO,
      env: {
        ...process.env,
        PLAYWRIGHT_MODULE: process.env.PLAYWRIGHT_MODULE ?? playwright() ?? "",
        PLAYWRIGHT_CHANNEL: process.env.PLAYWRIGHT_CHANNEL ?? "chrome",
        SESSIONS_DIR: join(results, "conversations"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const entries = [];
    let result = null;
    const onLine = (line) => {
      logFile.write(`${line}\n`);
      if (line.startsWith("@check ")) entries.push(JSON.parse(line.slice(7)));
      else if (line.startsWith("@result ")) result = JSON.parse(line.slice(8));
      else if (!/ExperimentalWarning|--trace-/.test(line)) console.log(line);
    };
    createInterface({ input: child.stdout }).on("line", onLine);
    createInterface({ input: child.stderr }).on("line", onLine);
    child.on("close", (code) => {
      logFile.end();
      const stopped = result === null; // a script that broke says nothing about devcoach
      result ??= { passed: 0, failed: [`the script stopped (exit ${code}): see ${name}.log`] };
      const seconds = Math.round((Date.now() - start) / 1000);
      if (!entries.length && !stopped && !skipped(result))
        entries.push({
          id: name,
          outcome: result.failed.length ? "failed" : "ok",
          level: "protocol",
          seconds,
          detail: result.failed.join("; ").slice(0, 400) || `${result.passed} checks`,
        });
      for (const entry of entries) record({ area, agent, how: "script", ...entry });
      done({ ...result, name, seconds });
    });
  });
}

const skipped = ({ passed, failed }) => !passed && !failed.length; // nothing was checked here
const mark = (one, [ok, failed, skip]) => (one.failed.length ? failed : skipped(one) ? skip : ok);

function report(all) {
  const { build, commit } = thisBuild();
  const out = [`# Checks of ${stamp}`, "", `Build ${build} (${commit})`, ""];
  out.push("| Check | Passed | Failed | Time |", "|---|---|---|---|");
  for (const one of all)
    out.push(
      `| ${mark(one, ["✅", "❌", "–"])} ${one.name} | ${one.passed} | ${one.failed.length} | ${one.seconds}s |`,
    );
  for (const one of all.filter((each) => each.failed.length))
    out.push("", `## ${one.name}`, "", ...one.failed.map((what) => `- ${what}`));
  writeFileSync(join(results, "report.md"), `${out.join("\n")}\n`);
  const coverage = writeCoverage();
  console.log(`\n${"═".repeat(60)}`);
  for (const one of all)
    console.log(
      `${mark(one, "✓✗–")} ${one.name.padEnd(12)} ${one.passed} passed, ${one.failed.length} failed · ${one.seconds}s`,
    );
  console.log(`\nReport:   ${tilde(join(results, "report.md"))}\nCoverage: ${tilde(coverage)}`);
  process.exit(all.some((one) => one.failed.length) ? 1 : 0);
}

const [command, ...rest] = process.argv.slice(2);
const option = (name) => {
  const i = rest.indexOf(`--${name}`);
  return i < 0 ? undefined : rest[i + 1];
};
const runHere = (name, args) =>
  spawnSync(process.execPath, [join(here, `${name}.mjs`), ...args], { stdio: "inherit" });

function recordByHand() {
  const [area] = rest;
  const agent = option("agent");
  const outcome = option("outcome");
  if (!AREAS[area] || !AGENTS[agent] || !["ok", "failed"].includes(outcome)) {
    console.log(
      `An area is needed (${Object.keys(AREAS).join(", ")}), --agent (${Object.keys(AGENTS).join(", ")}) and --outcome ok|failed`,
    );
    process.exit(2);
  }
  const extra = {};
  for (const name of ["model", "system", "install", "build"])
    if (option(name)) extra[name] = option(name);
  if (extra.system && extra.system !== process.platform)
    Object.assign(extra, { systemVersion: "?", agentVersion: "?" });
  if (extra.build) extra.commit = null;
  const line = record({
    id: `by-hand/${area}`,
    area,
    agent,
    outcome,
    level: option("level") ?? "real",
    how: option("how") ?? "by hand",
    detail: option("note") ?? "",
    ...extra,
  });
  writeCoverage();
  console.log("recorded:", JSON.stringify(line));
}

if (!command || command === "help" || command === "--help") console.log(HELP);
else if (command === "build") process.exit(runHere("build", rest).status ?? 1);
else if (command === "all") {
  const all = [];
  for (const [name, check] of Object.entries(CHECKS)) all.push(await launch(name, check));
  report(all);
} else if (CHECKS[command]) report([await launch(command, CHECKS[command])]);
else if (command === "sessions") {
  const sessions = script("sessions");
  sessions.args.push(...rest);
  report([await launch("sessions", { ...sessions, agent: "claude-code" })]);
} else if (command === "cost") process.exit(runHere("cost", rest).status ?? 1);
else if (command === "coverage") console.log(tilde(writeCoverage()));
else if (command === "list") {
  console.log("No tokens:", Object.keys(CHECKS).join(", "), "\nSessions:");
  runHere("sessions", ["--list"]);
  console.log("\nAreas to record by hand:", Object.keys(AREAS).join(", "));
  console.log("Agents:", Object.keys(AGENTS).join(", "));
} else if (command === "record") recordByHand();
else {
  console.log(HELP);
  process.exit(2);
}
