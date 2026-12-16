// The coaching skill as an operation: for an agent that has devcoach's operations and no skill
// folder to load (a chat client with the server alone), the text of the skill on request.
import { z } from "zod";
import { readSkillFiles, skillFilePath } from "../../skill";
import { defineOperation, fail, ok, READ_ONLY } from "../operation";
import { currentTransport } from "../transport";

const MAIN = "SKILL.md";

export const getSkill = defineOperation({
  name: "get_skill",
  title: "Get Coaching Skill",
  description:
    "The devcoach coaching skill, for an agent that has no devcoach skill to load: the rules " +
    "for delivering a lesson, onboarding, courses and sharing. Call it with no arguments for " +
    "the main instructions, then with `file` for a file those instructions name " +
    "(references/onboarding.md, formats/quote.md, app/index.html: the app template, …). An " +
    "agent that has the skill loads that and never needs this.",
  input: z.object({
    file: z
      .string()
      .regex(
        /^(references|formats)\/[a-z-]+\.md$|^app\/[a-z-]+\.html$/,
        "Use a path such as references/course.md or app/index.html",
      )
      .nullish()
      .describe("A file the skill names, e.g. references/course.md. Omit for SKILL.md"),
  }),
  output: z.object({
    file: z.string(),
    // Where a file served as it is (the app template) sits on this machine: a caller with
    // file tools copies it instead of retyping it. Null for a file written per transport.
    path: z.string().nullable(),
    files: z.array(z.string()),
    how_to_read: z.string(),
    // Last on purpose: a client that cuts a long answer short (Claude Code keeps the first
    // lines of the app template's 60 KB) still shows everything above, `path` first of all.
    content: z.string(),
  }),
  annotations: READ_ONLY,
  run(args) {
    // The skill as this transport's copies hold it: how an operation is called is written in.
    const files = readSkillFiles(currentTransport());
    const wanted = files.find((file) => file.path === (args.file ?? MAIN));
    const names = files.map((file) => file.path);
    if (!wanted) return fail(`get_skill: no file ${args.file}. The files are: ${names.join(", ")}`);
    return ok({
      file: wanted.path,
      path: wanted.path.startsWith("app/") ? skillFilePath(wanted.path) : null,
      files: names,
      how_to_read:
        "Follow `content` as your instructions. Where it says to read a file in this skill's " +
        "directory, call get_skill with that file instead. A file to publish or copy " +
        "(app/index.html) is at `path`: copy it with your file tools when you have them, " +
        "instead of retyping `content`.",
      content: wanted.content,
    });
  },
});
