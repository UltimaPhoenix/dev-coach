// Times the model reads. Stored times are UTC instants; the model gets them on the user's clock,
// as the same instant with its offset (`2026-12-05T23:30:00Z` → `2026-12-06T00:30:00+01:00`):
// the date it repeats, compares with `time.now` or turns into a `date_from` is then the user's,
// with no conversion to get wrong. Every operation and every MCP resource that returns a lesson,
// a course or a scanned project passes it through here.
import type { CourseWithSteps } from "../core/models";
import { localIso } from "../core/time";

const localOrNull = (instant: string | null): string | null =>
  instant == null ? null : localIso(instant);

export function lessonForModel<T extends { timestamp: string }>(lesson: T): T {
  return { ...lesson, timestamp: localIso(lesson.timestamp) };
}

export function stepForModel<T extends { done_at: string | null }>(step: T): T {
  return { ...step, done_at: localOrNull(step.done_at) };
}

export function courseForModel<T extends CourseWithSteps>(course: T): T {
  return {
    ...course,
    created_at: localIso(course.created_at),
    updated_at: localIso(course.updated_at),
    completed_at: localOrNull(course.completed_at),
    steps: course.steps.map(stepForModel),
  };
}

export function projectsForModel<T extends { last_activity: string | null }>(projects: T[]): T[] {
  return projects.map((p) => ({ ...p, last_activity: localOrNull(p.last_activity) }));
}
