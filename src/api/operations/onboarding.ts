// Onboarding: saving the first profile, and the cheap look at recent projects before a deep scan.
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { scanRecentProjectWindow } from "../../core/claude-history";
import * as coach from "../../core/coach";
import * as db from "../../core/db";
import { confidenceInputSchema } from "../../core/models";
import { localIso } from "../../core/time";
import { projectsForModel } from "../for-model";
import { defineOperation, fail, ok, READ_ONLY } from "../operation";
import { wording } from "../transport";
import { profileOutput } from "./shapes";

export const completeOnboarding = defineOperation({
  name: "complete_onboarding",
  title: "Complete Onboarding",
  get description() {
    return (
      "Save the user's initial knowledge profile and mark onboarding complete. Wipes any " +
      "default-seeded profile. topics: {topic_id: confidence_0_to_10}. groups: {group_name: [topic_id,...]} " +
      "(topics not in any group go to 'Other'). Ensures learning-state.md exists and is non-empty " +
      "(a placeholder if needed) — there is no notebook argument here. Write the real personalized " +
      `notebook yourself right after, directly to the path in ${wording().description.notebookPathOf} notebook_path ` +
      "field. Returns the updated Profile."
    );
  },
  input: z.object({
    topics: z.record(z.string(), confidenceInputSchema).describe("{topic_id: confidence 0-10}"),
    groups: z
      .record(z.string(), z.array(z.string()))
      .optional()
      .describe("{group_name: [topic_id, ...]}"),
  }),
  output: profileOutput,
  annotations: { readOnly: false, destructive: true, idempotent: false, openWorld: false },
  run(args) {
    try {
      const profile = db.withConnection((c) => {
        c.exec(
          "DELETE FROM knowledge; DELETE FROM knowledge_groups; DELETE FROM knowledge_group_names;",
        );
        for (const [topic, confidence] of Object.entries(args.topics)) {
          db.upsertKnowledge(c, topic, Math.max(0, Math.min(10, confidence)));
        }
        if (args.groups) {
          for (const [groupName, topics] of Object.entries(args.groups)) {
            for (const t of topics) {
              if (t in args.topics) db.assignTopicToGroup(c, t, groupName);
            }
          }
        }
        return coach.getProfile(c);
      });
      // Ensure the notebook file exists and is non-empty the INSTANT the profile is
      // saved — same call, same guarantee as before (never a window where
      // knowledge_ready is true but no notebook file exists at all). The skill
      // overwrites this placeholder with the real personalized notebook right after,
      // writing directly to LEARNING_STATE_PATH with its own file tools.
      mkdirSync(dirname(db.LEARNING_STATE_PATH), { recursive: true });
      if (!existsSync(db.LEARNING_STATE_PATH) || statSync(db.LEARNING_STATE_PATH).size === 0) {
        writeFileSync(db.LEARNING_STATE_PATH, "# devcoach — Coaching Notebook\n");
      }
      return ok(profile);
    } catch (err) {
      return fail(`complete_onboarding failed: ${err}`, err);
    }
  },
});

const deepScanOutput = z.object({
  window_months: z.number().int(),
  cutoff: z.string(),
  candidate_count: z.number().int(),
  over_soft_limit: z.boolean(),
  candidates: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      last_activity: z.string().nullable(),
      prompt_count: z.number().int(),
    }),
  ),
});

export const previewDeepScan = defineOperation({
  name: "preview_deep_scan",
  title: "Preview Deep Scan",
  description:
    "Cheap, metadata-only pre-check for 'Automatic (Deep)' onboarding. Counts and lists Claude " +
    "Code projects whose last recorded activity falls within a rolling window (months back from " +
    "now) — a real date window, not a fixed top-N. Reads no prompt/conversation text, only " +
    "project paths and activity timestamps. Call this BEFORE spawning the deep-read subagent: " +
    "over_soft_limit true means there are enough candidates that the user should be asked " +
    "whether to narrow the window, proceed anyway, or pick specific projects.",
  input: z.object({
    months: z
      .number()
      .int()
      .min(1)
      .max(24)
      .default(3)
      .describe("Rolling window size in months, counting back from now"),
  }),
  output: deepScanOutput,
  annotations: READ_ONLY,
  run(args) {
    try {
      const scan = scanRecentProjectWindow(args.months);
      return ok({
        ...scan,
        cutoff: localIso(scan.cutoff),
        candidates: projectsForModel(scan.candidates),
      });
    } catch (err) {
      return fail(`preview_deep_scan failed: ${err}`, err);
    }
  },
});
