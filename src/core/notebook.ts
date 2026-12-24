// The coaching notebook (learning-state.md): the coach's notes on how the user learns, and when
// they are due for an update. The model writes the file with its own tools, so no operation and no
// row says when it last did: the file's modification time does. An update that never reached the
// file is therefore still due, and one that was done is not asked for twice.
import { statSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { countLessonsSince, LEARNING_STATE_PATH } from "./db";
import { formatIsoZ } from "./models";
import { startOfLocalDay } from "./time";

const DAY_MS = 86_400_000;

/** The notebook is due for an update after this many lessons… */
export const UPDATE_AFTER_LESSONS = 10;
/** …or, when there were fewer, after this many days: about twice a month. */
export const UPDATE_AFTER_DAYS = 14;
/** Never sooner than this after the last one, however many the lessons. */
export const UPDATE_GAP_DAYS = 7;

/** When the notebook was last written; null when there is none (onboarding writes the first). */
export function notebookUpdatedAt(): Date | null {
  try {
    const file = statSync(LEARNING_STATE_PATH);
    return file.size > 0 ? file.mtime : null;
  } catch {
    return null;
  }
}

/**
 * Whether the notebook is due for an update: the one place that decides it. Only the user's own
 * lessons count, since one shared with them says nothing of how they learn.
 */
export function isNotebookUpdateDue(db: DatabaseSync, now = new Date()): boolean {
  const updatedAt = notebookUpdatedAt();
  if (updatedAt === null) return false;
  const days = (now.getTime() - updatedAt.getTime()) / DAY_MS;
  if (days < UPDATE_GAP_DAYS) return false;
  // One try a day. Where the file cannot be written (a sandbox, a permission the user refused) the
  // update stays due, and would otherwise come back with every lesson.
  if (countLessonsSince(db, formatIsoZ(startOfLocalDay(now))) > 0) return false;
  const lessons = countLessonsSince(db, formatIsoZ(updatedAt));
  return lessons >= UPDATE_AFTER_LESSONS || (lessons > 0 && days >= UPDATE_AFTER_DAYS);
}
