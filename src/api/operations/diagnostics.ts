// Why devcoach is, or is not, coaching: the doctor's report as an operation.
import { z } from "zod";
import { collectDiagnostics } from "../diagnostics";
import { defineOperation, fail, ok, READ_ONLY } from "../operation";

const line = z.object({ level: z.enum(["ok", "warn", "bad", "info"]), text: z.string() });

export const getDiagnostics = defineOperation({
  name: "get_diagnostics",
  title: "Diagnose devcoach",
  description:
    "Why devcoach is, or is not, coaching: the runtime it runs on, how each client is wired " +
    "(hooks, the skill, a second registration), the database and its schema, the pacing " +
    "counters, and whether the next stop would cue a lesson and why. Reads only. Use it when " +
    "the user asks why no lesson arrives, or whether devcoach is set up correctly; show `text` " +
    "as it is and name the lines whose level is `bad`.",
  input: z.object({}),
  output: z.object({
    text: z.string(),
    sections: z.array(z.object({ title: z.string(), lines: z.array(line) })),
    problems: z.number().int(),
    warnings: z.number().int(),
  }),
  annotations: READ_ONLY,
  async run() {
    try {
      const report = await collectDiagnostics();
      if (!report) return fail("get_diagnostics: this build cannot diagnose itself here.");
      return ok({ ...report });
    } catch (err) {
      return fail(`get_diagnostics failed: ${err instanceof Error ? err.message : err}`, err);
    }
  },
});
