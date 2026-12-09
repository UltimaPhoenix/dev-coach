// State reads: the briefing, the onboarding status, the profile. Operations and not only MCP
// resources, because an operation's name resolves in every client (see ../state.ts).
import { z } from "zod";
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
  input: z.object({}),
  annotations: READ_ONLY,
  run: () => stateResult("get_briefing", briefingPayload()),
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
