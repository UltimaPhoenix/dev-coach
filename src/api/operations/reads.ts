// State reads: the briefing, the onboarding status, the profile. Operations and not only MCP
// resources, because an operation's name resolves in every client (see ../state.ts).
import { z } from "zod";
import * as coach from "../../core/coach";
import * as db from "../../core/db";
import { defineOperation, fail, type OperationResult, ok, READ_ONLY } from "../operation";
import { briefingPayload, onboardingPayload, type Payload, profilePayload } from "../state";
import { wording } from "../transport";
import { profileOutput } from "./shapes";

/** The result of a state read: a payload's { error } is a failure, anything else the answer. */
const stateResult = (name: string, payload: Payload): OperationResult =>
  typeof payload.error === "string" ? fail(`${name} failed: ${payload.error}`) : ok(payload);

export const getBriefing = defineOperation({
  name: "get_briefing",
  title: "Lesson Briefing",
  get description() {
    return (
      "Everything needed before delivering a lesson, in ONE call: onboarding status, rate limit, " +
      "taught topics, knowledge profile, the coaching notebook text and its notebook_path, and " +
      `the user's local time.${wording().description.sameData.briefing}`
    );
  },
  input: z.object({
    notebook_update: z
      .boolean()
      .optional()
      .describe(
        "true when the user asks to update their coaching notebook now: the answer's " +
          "`notebook_update` is filled in even when no update is due",
      ),
  }),
  annotations: READ_ONLY,
  run: ({ notebook_update }, context) =>
    stateResult(
      "get_briefing",
      briefingPayload({
        isCardShownByClient: context?.cardShownByClient === true,
        isNotebookUpdateAsked: notebook_update === true,
      }),
    ),
});

export const getOnboarding = defineOperation({
  name: "get_onboarding",
  title: "Onboarding Status & Detected Stack",
  get description() {
    return (
      "Onboarding status (knowledge_ready, notebook_ready, needs_onboarding), the stack detected " +
      "across the full Claude Code history with per-project provenance, the default topics, " +
      `the notebook_path and the user's local time.${wording().description.sameData.onboarding}`
    );
  },
  input: z.object({}),
  annotations: READ_ONLY,
  run: () => stateResult("get_onboarding", onboardingPayload()),
});

export const getProfile = defineOperation({
  name: "get_profile",
  title: "Knowledge Profile",
  get description() {
    return (
      "Current knowledge map: topics with confidence 0–10 and their groups." +
      wording().description.sameData.profile
    );
  },
  input: z.object({}),
  output: profileOutput,
  annotations: READ_ONLY,
  run: () => stateResult("get_profile", profilePayload()),
});

const topicConfidence = z.object({ topic: z.string(), confidence: z.number() });

export const getStats = defineOperation({
  name: "get_stats",
  title: "Coaching Statistics",
  description:
    "Coaching statistics: how many lessons in all, today and in the last 7 days (the user's " +
    "calendar days), in the last 24 hours (what the daily limit counts), how many were shared " +
    "with the user, the five weakest and the five strongest topics, and whether a lesson is " +
    "allowed right now.",
  input: z.object({}),
  output: z.object({
    total_lessons: z.number().int(),
    lessons_today: z.number().int(),
    lessons_this_week: z.number().int(),
    lessons_last_24h: z.number().int(),
    imported_lessons: z.number().int(),
    weakest_topics: z.array(topicConfidence),
    strongest_topics: z.array(topicConfidence),
    rate_limit: z.object({ allowed: z.boolean(), reason: z.string().nullable() }),
  }),
  annotations: READ_ONLY,
  run() {
    try {
      return db.withConnection((conn) => {
        const stats = coach.getStats(conn);
        if (typeof stats.error === "string") return fail(`get_stats failed: ${stats.error}`);
        const rate = coach.checkRateLimit(conn);
        return ok({
          ...stats,
          rate_limit: { allowed: rate.allowed, reason: rate.reason ?? null },
        });
      });
    } catch (err) {
      return fail(`get_stats failed: ${err instanceof Error ? err.message : err}`, err);
    }
  },
});
