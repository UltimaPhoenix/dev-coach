// The coaching skill over MCP: the Skills extension (SEP-2640, io.modelcontextprotocol/skills).
// A client that supports it lists devcoach's skill and loads it like one of its own, with no
// folder to install; one that does not never sees it, and has get_skill.
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { memorySkillFiles, SkillsExtension } from "@modelcontextprotocol/server/ext/skills";
import { readSkillFiles } from "../skill";

const SKILL_FOLDER = "devcoach";

/**
 * Served only where no folder brings the skill already, or a client would list it twice: the
 * plugin holds one of its own, and `devcoach install` copies one into ~/.claude/skills.
 */
export const servesSkill = (env: NodeJS.ProcessEnv = process.env, home = homedir()): boolean =>
  env.DEVCOACH_HOOK_TOOLS !== "1" &&
  !existsSync(join(home, ".claude", "skills", SKILL_FOLDER, "SKILL.md"));

/** devcoach's skill, written for the MCP transport, as the extension to attach before connecting. */
export function skillExtension() {
  const files = readSkillFiles("mcp").map(({ path, content }) => [
    `${SKILL_FOLDER}/${path}`,
    content,
  ]);
  return SkillsExtension.load(memorySkillFiles(Object.fromEntries(files)), { strict: true });
}
