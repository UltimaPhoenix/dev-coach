// The knowledge map: topics, their confidence, their groups.
import { z } from "zod";
import * as coach from "../../core/coach";
import * as db from "../../core/db";
import { confidenceInputSchema } from "../../core/models";
import { defineOperation, fail, ok } from "../operation";

export const updateKnowledge = defineOperation({
  name: "update_knowledge",
  title: "Update Knowledge",
  description:
    "Adjust the confidence score for a topic by delta (e.g. +1 or -1). Returns the new " +
    "confidence (0-10). Creates the topic at confidence 5 if it does not exist.",
  input: z.object({
    topic: z.string().describe("Topic id, e.g. 'python'"),
    delta: z.number().int().describe("Signed change to apply, e.g. +1 or -1"),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      return ok(db.withConnection((c) => coach.applyKnowledgeDelta(c, args.topic, args.delta)));
    } catch (err) {
      return fail(`update_knowledge failed for '${args.topic}': ${err}`, err);
    }
  },
});

export const addTopic = defineOperation({
  name: "add_topic",
  title: "Add Topic",
  description:
    "Add a topic to the knowledge map, or update its confidence if it exists. Optionally assign " +
    "to a group (auto-created). Prefer a single-word topic id. Idempotent.",
  input: z.object({
    topic: z.string().describe("Topic id — prefer a single word, max 3 words"),
    confidence: confidenceInputSchema.default(5).describe("Initial confidence 0-10 (default 5)"),
    group: z.string().nullish().describe("Optional group name; 'Other' if omitted"),
  }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      db.withConnection((c) => {
        db.upsertKnowledge(c, args.topic, args.confidence);
        if (args.group && args.group !== "Other") db.assignTopicToGroup(c, args.topic, args.group);
      });
      return ok(true);
    } catch (err) {
      return fail(`add_topic failed for '${args.topic}': ${err}`, err);
    }
  },
});

export const removeTopic = defineOperation({
  name: "remove_topic",
  title: "Remove Topic",
  description: "Remove a topic from the knowledge map entirely. Returns true if it existed.",
  input: z.object({ topic: z.string().describe("Topic id to remove") }),
  annotations: { readOnly: false, destructive: true, idempotent: true, openWorld: false },
  run(args) {
    try {
      return ok(db.withConnection((c) => db.deleteKnowledge(c, args.topic)));
    } catch (err) {
      return fail(`remove_topic failed for '${args.topic}': ${err}`, err);
    }
  },
});

export const addGroup = defineOperation({
  name: "add_group",
  title: "Add Group",
  description:
    "Create a new (initially empty) knowledge group. Idempotent — returns true either way.",
  input: z.object({ name: z.string().describe("Group name, e.g. 'Machine Learning'") }),
  annotations: { readOnly: false, destructive: false, idempotent: true, openWorld: false },
  run(args) {
    try {
      db.withConnection((c) => db.addGroup(c, args.name.trim()));
      return ok(true);
    } catch (err) {
      return fail(`add_group failed for '${args.name}': ${err}`, err);
    }
  },
});

export const removeGroup = defineOperation({
  name: "remove_group",
  title: "Remove Group",
  description: "Delete a knowledge group. Its topics move to Other. Returns true if it existed.",
  input: z.object({ name: z.string().describe("Group name to delete") }),
  annotations: { readOnly: false, destructive: true, idempotent: true, openWorld: false },
  run(args) {
    try {
      return ok(db.withConnection((c) => db.deleteGroup(c, args.name)));
    } catch (err) {
      return fail(`remove_group failed for '${args.name}': ${err}`, err);
    }
  },
});
