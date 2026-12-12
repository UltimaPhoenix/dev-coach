// Reads bundled markdown from assets/ (the single source of truth).
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

// Candidate bases: prod (dist/bin.js → ../assets) and dev (src/skill.ts → ../assets).
function findAssets(): string | null {
  for (const base of ["../assets", "../../assets"]) {
    if (existsSync(join(here, base, "SKILL.md"))) return join(here, base);
  }
  return null;
}

export const readSkill = (): string => {
  const base = findAssets();
  if (base === null)
    return "devcoach: coaching instructions unavailable (SKILL.md not found in package).";
  return readFileSync(join(base, "SKILL.md"), "utf8");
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
 * Every file a copy of the skill folder holds (`devcoach install`): SKILL.md, references/,
 * formats/ and app/. This list is the whole folder: a file a copy holds beyond it is no longer
 * shipped.
 */
export function readSkillFiles(): SkillFile[] {
  return [
    { path: "SKILL.md", content: readSkill() },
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
