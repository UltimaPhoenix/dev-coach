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
