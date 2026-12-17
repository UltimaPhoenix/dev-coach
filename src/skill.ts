// Reads bundled markdown from assets/ (the single source of truth), and writes the skill out
// for one transport. No import but node built-ins, and nothing Node cannot strip:
// scripts/sync-plugin.mjs imports this file as it is.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The skill names devcoach's operations and never says how one is called: that is the one thing
 * that differs between transports (an MCP tool here, a shell command there), and it lives in ONE
 * file per transport, `assets/transports/<name>.md`. The skill a model reads is the body with
 * that file's text in the place of this line of `assets/SKILL.md` — written in, not linked: the
 * model needs it before its first call, and a file to read first is a call it can skip.
 */
export const TRANSPORT_SLOT = "<!-- devcoach:transport -->";

/** How the operations are reached where nothing says otherwise: the MCP server's tools. */
export const DEFAULT_TRANSPORT = "mcp";

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/;

/** The command a transport file names, as its text is written: what a shell runs by default. */
export const DEFAULT_COMMAND = "devcoach";

/**
 * A transport file's text for a setup whose command goes by another name (a plugin that brings
 * `devcoach-cli`, so that no other devcoach on the PATH answers in its place): every
 * `devcoach api` in it — the calls and the `allowed-tools` rule alike — names that command.
 */
export function namingCommand(transportFile: string, command: string): string {
  return command === DEFAULT_COMMAND
    ? transportFile
    : transportFile.replaceAll(`${DEFAULT_COMMAND} api`, () => `${command} api`);
}

/**
 * The skill for one transport: `source` (assets/SKILL.md) with the transport file's text in the
 * slot. A transport file may open with front matter of its own (`allowed-tools: …`): those lines
 * join the skill's front matter, since what a skill may call depends on how it calls.
 */
export function composeSkill(source: string, transportFile: string): string {
  const own = FRONT_MATTER.exec(transportFile);
  const text = (own ? transportFile.slice(own[0].length) : transportFile).trim();
  const body = source.replace(TRANSPORT_SLOT, () => text);
  if (!own) return body;
  const eol = body.startsWith("---\r\n") ? "\r\n" : "\n";
  return body.replace(
    FRONT_MATTER,
    (_, lines: string) => `---${eol}${lines}${eol}${own[1]}${eol}---${eol}`,
  );
}

/** One transport file of the skill (assets/transports/<name>.md); empty when there is none. */
export function readTransport(name: string): string {
  const base = findAssets();
  if (base === null || !/^[a-z-]+$/.test(name)) return "";
  try {
    return readFileSync(join(base, "transports", `${name}.md`), "utf8");
  } catch {
    return "";
  }
}

// Candidate bases: prod (dist/bin.js → ../assets) and dev (src/skill.ts → ../assets).
function findAssets(): string | null {
  for (const base of ["../assets", "../../assets"]) {
    if (existsSync(join(here, base, "SKILL.md"))) return join(here, base);
  }
  return null;
}

/**
 * The skill as a model reads it: SKILL.md, saying how operations are called on `transport` —
 * and, where the transport is a command, under which name (`command`).
 */
export const readSkill = (
  transport: string = DEFAULT_TRANSPORT,
  command: string = DEFAULT_COMMAND,
): string => {
  const base = findAssets();
  if (base === null)
    return "devcoach: coaching instructions unavailable (SKILL.md not found in package).";
  return composeSkill(
    readFileSync(join(base, "SKILL.md"), "utf8"),
    namingCommand(readTransport(transport), command),
  );
};

/**
 * One lesson-format file of the skill (assets/formats/<name>.md): the instructions a model
 * follows to write the card. The files are the source; the briefing hands the active one over.
 */
export function readLessonFormat(name: string): string {
  const base = findAssets();
  if (base === null || !/^[a-z-]+$/.test(name)) return "";
  try {
    return readFileSync(join(base, "formats", `${name}.md`), "utf8");
  } catch {
    return "";
  }
}

/** Every lesson-format file, for the copies of the skill folder (`devcoach install`). */
export function readSkillFormats(): SkillReference[] {
  return readMarkdownFolder("formats");
}

/**
 * The page a chat client loads to draw the lesson card (an MCP App): one self-contained HTML
 * file, built by `npm run app:build`. Empty when the package carries none.
 */
export function readLessonCardApp(): string {
  const base = findAssets();
  if (base === null) return "";
  try {
    return readFileSync(join(base, "static", "lesson-card-app.html"), "utf8");
  } catch {
    return "";
  }
}

/** One on-demand reference of the skill by file name (assets/references/<name>), or "". */
export function readSkillReference(name: string): string {
  return readSkillReferences().find((ref) => ref.name === name)?.content ?? "";
}

export interface SkillReference {
  name: string;
  content: string;
}

/**
 * The skill's on-demand reference files (assets/references/*.md) — installed next to
 * SKILL.md for progressive disclosure, and appended to the MCP prompt for clients
 * without a skill directory (Claude Desktop).
 */
export function readSkillReferences(): SkillReference[] {
  return readMarkdownFolder("references");
}

/** One file of the skill folder, by its path inside the folder (`/`-separated). */
export interface SkillFile {
  path: string;
  content: string;
}

/**
 * The app template of the skill (assets/app/*.html): the page a user's own devcoach app starts
 * from (references/app.md). Shipped whole and never retyped: a model copies it and sets its
 * configuration.
 */
export function readSkillApp(): SkillFile[] {
  const base = findAssets();
  if (base === null) return [];
  try {
    return readdirSync(join(base, "app"))
      .filter((f) => f.endsWith(".html"))
      .sort((a, b) => a.localeCompare(b))
      .map((f) => ({ path: `app/${f}`, content: readFileSync(join(base, "app", f), "utf8") }));
  } catch {
    return [];
  }
}

/**
 * Every file a copy of the skill folder holds (`devcoach install`, the plugin's and the Gemini
 * extension's bundled skill): SKILL.md written for `transport`, references/, formats/ and the
 * app template. This list is the whole folder: a file a copy holds beyond it is no longer shipped.
 */
export function readSkillFiles(
  transport: string = DEFAULT_TRANSPORT,
  command: string = DEFAULT_COMMAND,
): SkillFile[] {
  return [
    { path: "SKILL.md", content: readSkill(transport, command) },
    ...readSkillReferences().map((r) => ({ path: `references/${r.name}`, content: r.content })),
    ...readSkillFormats().map((f) => ({ path: `formats/${f.name}`, content: f.content })),
    ...readSkillApp(),
  ];
}

/** Where the skill's files are on this machine, for a caller that can copy one; null if absent. */
export function skillFilePath(path: string): string | null {
  const base = findAssets();
  if (base === null) return null;
  const full = join(base, ...path.split("/"));
  return existsSync(full) ? full : null;
}

/** The markdown files of one folder of the skill, by name; none when the folder is missing. */
function readMarkdownFolder(folder: string): SkillReference[] {
  const base = findAssets();
  if (base === null) return [];
  try {
    return readdirSync(join(base, folder))
      .filter((f) => f.endsWith(".md"))
      .sort((a, b) => a.localeCompare(b))
      .map((f) => ({ name: f, content: readFileSync(join(base, folder, f), "utf8") }));
  } catch {
    return [];
  }
}
