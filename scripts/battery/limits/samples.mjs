// What the edge cases start from: a profile that is ready, and a lesson to save.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** Gives a devcoach a small profile and a notebook, so that its onboarding counts as done. */
export function withProfile(devcoach) {
  devcoach.cli(["knowledge-add", "javascript", "--confidence", "5"]);
  devcoach.cli(["knowledge-add", "sql", "--confidence", "4"]);
  writeFileSync(join(devcoach.data, "learning-state.md"), "# Notebook\nA line.\n");
  return devcoach;
}

export const lesson = (id, fields = {}) => ({
  id,
  topic_id: "sql",
  categories: ["sql"],
  title: `Lesson ${id}`,
  level: "mid",
  summary: "A summary.",
  body: "A body.\n\n💡 **Senior tip:** a tip.",
  ...fields,
});
