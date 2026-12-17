// The shapes more than one operation answers with: plain z.object mirrors of the core models
// (no transforms, no defaults — they describe the JSON a model reads, and become JSON Schema).
import { z } from "zod";
import {
  CourseStatusSchema,
  CourseStepKindSchema,
  CourseStepStatusSchema,
  FeedbackSchema,
  LevelSchema,
  RepositoryPlatformSchema,
} from "../../core/models";

export const lessonOutput = z.object({
  id: z.string(),
  timestamp: z.string(),
  topic_id: z.string(),
  categories: z.array(z.string()),
  title: z.string(),
  level: LevelSchema,
  summary: z.string(),
  body: z.string().nullable(),
  task_context: z.string().nullable(),
  project: z.string().nullable(),
  repository: z.string().nullable(),
  branch: z.string().nullable(),
  commit_hash: z.string().nullable(),
  folder: z.string().nullable(),
  repository_platform: RepositoryPlatformSchema.nullable(),
  starred: z.boolean(),
  feedback: FeedbackSchema.nullable(),
  imported: z.boolean(),
  shared_by: z.string().nullable(),
});

/** Present when this devcoach is older than the database it opened (read-only, see core/db). */
const compatOutput = z
  .object({
    readOnly: z.literal(true),
    dbSchema: z.number().int(),
    appSchema: z.number().int(),
    upgradedBy: z.string().nullable(),
    minApp: z.string().nullable(),
  })
  .nullable()
  .optional();

export const profileOutput = z.object({
  knowledge: z.array(z.object({ topic: z.string(), confidence: z.number().int() })),
  groups: z.array(z.object({ name: z.string(), topics: z.array(z.string()) })),
  compat: compatOutput,
});

export const courseStepOutput = z.object({
  course_id: z.string(),
  position: z.number().int(),
  title: z.string(),
  kind: CourseStepKindSchema,
  anchor: z.string(),
  status: CourseStepStatusSchema,
  done_at: z.string().nullable(),
});

export const courseOutput = z.object({
  id: z.string(),
  lesson_id: z.string().nullable(),
  topic_id: z.string(),
  title: z.string(),
  goal: z.string().nullable(),
  prerequisites: z.array(z.object({ concept: z.string(), known: z.boolean() })),
  status: CourseStatusSchema,
  created_at: z.string(),
  updated_at: z.string(),
  completed_at: z.string().nullable(),
  steps: z.array(courseStepOutput),
});
