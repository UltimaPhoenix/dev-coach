// Run with `npm test` (node --test; Node 24+ strips the types natively).
// The share page's decoder against codes made the way devcoach makes them (raw deflate, base64url).
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import {
  COURSE_CODE_PREFIX,
  decodeAnyShareCode,
  decodeCourseCode,
  decodeShareCode,
  extractShareCodeCandidates,
  SHARE_CODE_PREFIX,
  ShareCodeError,
} from "./shareCode.ts";

const encode = (prefix: string, payload: unknown): string =>
  prefix + deflateRawSync(Buffer.from(JSON.stringify(payload))).toString("base64url");

const lesson = {
  format: "devcoach.lesson",
  version: 1,
  lesson: {
    title: "Cache stampede",
    summary: "Many readers miss at once.",
    body: "Jitter the TTL.",
    topic_id: "redis",
    categories: ["redis"],
    level: "mid",
  },
  origin: { id: "cache-stampede", timestamp: "2026-12-01T10:00:00Z" },
  shared_by: "Ada",
  shared_at: "2026-12-02T10:00:00Z",
  app_version: "3.1.0",
};
const course = {
  format: "devcoach.course",
  version: 1,
  course: { title: "From a cache miss to a stampede", topic_id: "redis", goal: "Flatten the spike." },
  lesson,
  shared_by: "Ada",
  shared_at: "2026-12-02T10:00:00Z",
  app_version: "3.1.0",
};

test("a course invitation decodes, and is told apart from a lesson by its prefix", async () => {
  const code = encode(COURSE_CODE_PREFIX, course);
  assert.deepEqual(await decodeCourseCode(code), course);
  assert.deepEqual(await decodeAnyShareCode(code), { kind: "course", payload: course });
  const lessonCode = encode(SHARE_CODE_PREFIX, lesson);
  assert.deepEqual(await decodeAnyShareCode(lessonCode), { kind: "lesson", payload: lesson });
  assert.deepEqual(await decodeShareCode(lessonCode), lesson);
});

test("an invitation with the goal alone, and no lesson, decodes too", async () => {
  const alone = { ...course, course: { ...course.course, goal: null }, lesson: null };
  assert.deepEqual(await decodeCourseCode(encode(COURSE_CODE_PREFIX, alone)), alone);
});

test("a course code is found inside a pasted text, and re-joined when an email client wrapped it", () => {
  const code = encode(COURSE_CODE_PREFIX, course);
  const text = `Ada invites you to this course.\n${code.slice(0, 40)}\n${code.slice(40)}\n`;
  assert.deepEqual(extractShareCodeCandidates(text), [code.slice(0, 40), code]);
});

test("what is not an invitation is refused with a reason", async () => {
  const rejects = (code: string, message: RegExp) =>
    assert.rejects(decodeCourseCode(code), (err: unknown) => err instanceof ShareCodeError && message.test(err.message));
  await rejects("devcoach:lesson:1:AAAA", /not a devcoach course invitation/);
  await rejects(encode("devcoach:course:2:", course), /newer devcoach/);
  await rejects("devcoach:course:1:%%%", /not a devcoach course invitation/);
  await rejects("devcoach:course:1:AAAA", /damaged or incomplete/);
  await rejects(encode(COURSE_CODE_PREFIX, lesson), /not a devcoach course invitation/);
  await rejects(encode(COURSE_CODE_PREFIX, { ...course, lesson: { format: "x" } }), /not a devcoach course invitation/);
  await rejects(`${COURSE_CODE_PREFIX}${"A".repeat(64_001)}`, /too large/);
  // a "zip bomb": small to carry, far past the byte budget once inflated
  const bomb = COURSE_CODE_PREFIX + deflateRawSync(Buffer.alloc(300 * 1024, 32)).toString("base64url");
  await rejects(bomb, /too large/);
});
