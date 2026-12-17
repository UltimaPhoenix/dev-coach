// The history of the checks (history.jsonl in the lab, one line each) and the table made from it.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { arch, release } from "node:os";
import { join } from "node:path";
import { AGENTS, AREAS, MODELS, SYSTEMS } from "./catalogue.mjs";
import { LAB, REPO } from "./shared.mjs";

const HISTORY = join(LAB, "history.jsonl");
const COVERAGE = join(LAB, "COVERAGE.md");
const ask = (command, args, options = {}) => {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 20_000,
      ...options,
    }).trim();
  } catch {
    return null;
  }
};
const versionIn = (text) => text?.match(/\d+\.\d+\.\d+\S*/)?.[0] ?? null;

/** The version of each agent on this computer: a result holds for that one, not for all. */
const versions = {};
export function agentVersion(agent) {
  versions[agent] ??=
    {
      "claude-code": () => versionIn(ask("claude", ["--version"])),
      "gemini-cli": () => versionIn(ask("gemini", ["--version"])),
      "codex-cli": () => versionIn(ask("codex", ["--version"])),
      "claude-desktop": () =>
        ask("defaults", [
          "read",
          "/Applications/Claude.app/Contents/Info",
          "CFBundleShortVersionString",
        ]),
      "code-only": () => `node ${process.versions.node}`,
    }[agent]?.() ?? "?";
  return versions[agent];
}

export const thisSystem = () => {
  const mac = process.platform === "darwin" ? ask("sw_vers", ["-productVersion"]) : null;
  return { system: process.platform, systemVersion: `${mac ?? release()} ${arch()}` };
};
export const thisBuild = () => ({
  build: JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")).version,
  commit: ask("git", ["rev-parse", "--short", "HEAD"], { cwd: REPO }),
});

/** Local date and time as "YYYY-MM-DD HH:MM:SS". */
export const localTime = () => new Date().toLocaleString("sv");

export function record(entry) {
  const line = {
    when: localTime().slice(0, 16),
    ...thisBuild(),
    ...thisSystem(),
    agentVersion: agentVersion(entry.agent),
    ...entry,
  };
  mkdirSync(LAB, { recursive: true });
  appendFileSync(HISTORY, `${JSON.stringify(line)}\n`);
  return line;
}

const readHistory = () =>
  existsSync(HISTORY)
    ? readFileSync(HISTORY, "utf8")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line))
    : [];

const possible = (agent, area) =>
  AGENTS[agent].only ? AGENTS[agent].only.includes(area) : !AGENTS[agent].without?.includes(area);

/** One cell: the last result of each check of that area, with that agent, on that system. */
function cell(lines, area, agent, system) {
  if (!possible(agent, area)) return "–";
  const last = new Map();
  for (const line of lines)
    if (line.area === area && line.agent === agent && line.system === system)
      last.set(`${line.id} ${line.install ?? ""}`, line);
  if (!last.size) return "never";
  const all = [...last.values()];
  const ok = all.filter((line) => line.outcome === "ok").length;
  const real = agent === "code-only" || all.some((line) => line.level === "real");
  return `${ok < all.length ? "❌" : real ? "✅" : "🟡"} ${ok}/${all.length}`;
}

const agentName = (agent) => AGENTS[agent]?.name ?? agent;

export function writeCoverage() {
  const lines = readHistory();
  const agents = Object.keys(AGENTS);
  const out = [
    "# Coverage of the checks",
    "",
    "Written by `npm run battery -- coverage`: do not edit it. Each cell looks at the last result of " +
      "each check.",
    "",
    "✅ checked (with the real agent, where there is one) · 🟡 checked without the agent (commands or " +
      "protocol only) · ❌ something is wrong · never = no check yet · – = it does not exist there",
    "",
  ];
  for (const [system, name] of Object.entries(SYSTEMS)) {
    out.push(`## ${name}`, "");
    if (!lines.some((line) => line.system === system)) {
      out.push("Nothing recorded.", "");
      continue;
    }
    out.push(`| What | ${agents.map(agentName).join(" | ")} |`);
    out.push(`|---|${agents.map(() => "---").join("|")}|`);
    for (const [area, text] of Object.entries(AREAS))
      out.push(`| ${text} | ${agents.map((a) => cell(lines, area, a, system)).join(" | ")} |`);
    out.push("");
  }
  const last = new Map();
  for (const line of lines)
    last.set([line.id, line.agent, line.system, line.install].join(" "), line);
  const broken = [...last.values()].filter((line) => line.outcome !== "ok");
  out.push("## What is wrong now", "");
  for (const line of broken)
    out.push(
      `- **${line.id}** (${agentName(line.agent)}, ${line.install ?? "–"}, ${line.build}, ` +
        `${line.when}): ${line.detail || line.outcome}`,
    );
  if (!broken.length) out.push("Nothing.");
  out.push("", "## With which models", "");
  out.push("| Model | Sessions | Passed | Cost | Last time |", "|---|---|---|---|---|");
  const models = {};
  for (const line of lines.filter((one) => one.model)) {
    models[line.model] ??= { sessions: 0, passed: 0, cost: 0 };
    const model = models[line.model];
    model.sessions += line.runs ?? 1;
    model.passed += line.passed ?? (line.outcome === "ok" ? 1 : 0);
    model.cost += line.cost ?? 0;
    model.last = line.when;
  }
  for (const [name, m] of Object.entries(models))
    out.push(`| ${name} | ${m.sessions} | ${m.passed} | $${m.cost.toFixed(2)} | ${m.last} |`);
  out.push("", "When to use them:", "");
  for (const [model, use] of Object.entries(MODELS)) out.push(`- **${model}**: ${use}`);
  out.push("", "## Versions checked", "");
  const seen = new Map();
  for (const line of lines) {
    const system = `${SYSTEMS[line.system] ?? line.system} ${line.systemVersion}`;
    seen.set(`${agentName(line.agent)} ${line.agentVersion} · ${system}`, line.build);
  }
  for (const [version, build] of seen) out.push(`- ${version} · last build ${build}`);
  writeFileSync(COVERAGE, `${out.join("\n")}\n`);
  return COVERAGE;
}
