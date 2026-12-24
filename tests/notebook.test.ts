// When the coaching notebook is due for its update, and how the update reaches the model. The rule
// used to be a sentence in the Stop hook's cue, counted on the lesson's number: a lesson that came
// any other way (the prompt hook, a request) missed it, and a missed one was never asked for again.
import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decidePrompt, decideStop } from "../src/api/hooks";
import { OPERATIONS } from "../src/api/operations";
import { briefingPayload } from "../src/api/state";
import * as db from "../src/core/db";
import { parseLesson } from "../src/core/models";
import { isNotebookUpdateDue, notebookUpdatedAt } from "../src/core/notebook";

const DAY_MS = 86_400_000;
const NOW = new Date();
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY_MS);

/** The notebook, last written that many days ago. */
function writeNotebook(
  days: number,
  text = "# devcoach — Coaching Notebook\n\n## Observations\n",
): void {
  mkdirSync(db.DEVCOACH_DIR, { recursive: true });
  writeFileSync(db.LEARNING_STATE_PATH, text);
  utimesSync(db.LEARNING_STATE_PATH, daysAgo(days), daysAgo(days));
}

let nextId = 0;
/** One lesson per age given, in days. */
function addLessons(ages: number[], fields: Record<string, unknown> = {}): void {
  db.withConnection((c) => {
    for (const age of ages) {
      nextId += 1;
      db.insertLesson(
        c,
        parseLesson({
          id: `lesson-${nextId}`,
          timestamp: daysAgo(age),
          topic_id: "docker",
          categories: [],
          title: `Lesson ${nextId}`,
          level: "mid",
          summary: "s",
          body: "The whole text of the lesson.",
          ...fields,
        }),
      );
    }
  });
}
const lessonsOver = (count: number, days: number): number[] =>
  Array.from({ length: count }, (_, n) => days - 0.1 - (n * (days - 1.2)) / count);

const isDue = (now = NOW): boolean => db.withConnection((c) => isNotebookUpdateDue(c, now));

beforeEach(() => {
  rmSync(db.DEVCOACH_DIR, { recursive: true, force: true });
  db.withConnection((c) => {
    db.upsertKnowledge(c, "typescript", 5);
    db.setSetting(c, "nudge_every", "1");
    db.setSetting(c, "min_gap_minutes", "0");
    db.setSetting(c, "max_per_day", "99");
  });
});
afterEach(() => rmSync(db.DEVCOACH_DIR, { recursive: true, force: true }));

describe("when the notebook is due for an update", () => {
  it("never without a notebook: onboarding writes the first one", () => {
    addLessons(lessonsOver(12, 30));
    expect(notebookUpdatedAt()).toBeNull();
    expect(isDue()).toBe(false);
    writeNotebook(30, "");
    expect(isDue()).toBe(false);
  });

  it.each([
    { lessons: 10, days: 8, due: true, why: "ten lessons" },
    { lessons: 9, days: 8, due: false, why: "nine lessons, not two weeks yet" },
    { lessons: 25, days: 6.9, due: false, why: "never twice in a week" },
    { lessons: 10, days: 7.1, due: true, why: "the week is over" },
    { lessons: 1, days: 14.1, due: true, why: "two weeks, whatever the count" },
    { lessons: 3, days: 13.9, due: false, why: "not two weeks yet" },
    { lessons: 0, days: 60, due: false, why: "nothing to note" },
  ])("$lessons lessons in $days days → $due ($why)", ({ lessons, days, due }) => {
    writeNotebook(days);
    addLessons(lessonsOver(lessons, days));
    expect(isDue()).toBe(due);
  });

  it("counts the user's own lessons, and only those that came after the last update", () => {
    writeNotebook(8);
    addLessons(lessonsOver(10, 8), { imported: true, shared_by: "Ada" });
    addLessons([9, 10, 11, 12, 13]);
    addLessons([2, 3, 4, 5, 6]);
    expect(isDue()).toBe(false);
    addLessons([2.1, 3.1, 4.1, 5.1, 6.1]);
    expect(isDue()).toBe(true);
  });

  it("is over once the file is written, and asked for once a day until it is", () => {
    writeNotebook(9);
    addLessons(lessonsOver(12, 9));
    expect(isDue()).toBe(true);
    // The lesson came and the file was not written: not again with the next lesson of the day…
    addLessons([0]);
    expect(isDue()).toBe(false);
    // …but with the first one of the day after.
    expect(isDue(new Date(NOW.getTime() + DAY_MS))).toBe(true);
    writeNotebook(0);
    expect(isDue(new Date(NOW.getTime() + DAY_MS))).toBe(false);
  });
});

describe("the update, as the briefing hands it over", () => {
  const update = (options?: Parameters<typeof briefingPayload>[0]): any =>
    briefingPayload(options).notebook_update;

  it("is null while none is due", () => {
    writeNotebook(3);
    addLessons(lessonsOver(12, 3));
    expect(briefingPayload()).toHaveProperty("notebook_update", null);
  });

  it("has the lessons since the last one, without their text, and how to do it", () => {
    writeNotebook(9);
    addLessons([12]); // counted by the last update already
    addLessons(lessonsOver(10, 9), { feedback: "understood" });
    addLessons([1.05], { topic_id: "sql_joins", title: "The newest one" });
    addLessons([2], { imported: true, shared_by: "Ada" });
    const due = update();
    expect(due.lessons_since).toBe(11);
    expect(due.lessons).toHaveLength(11);
    expect(due.lessons[0]).toEqual({
      date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/),
      topic_id: "sql_joins",
      title: "The newest one",
      level: "mid",
      feedback: null,
    });
    expect(due.lessons[1].feedback).toBe("understood");
    expect(Date.parse(due.last_update)).toBe(Math.floor(daysAgo(9).getTime() / 1000) * 1000);
    const text = readFileSync(
      join(import.meta.dirname, "..", "assets", "references", "calibration.md"),
      "utf8",
    );
    expect(due.instructions).toBe(text);
  });

  it("closes the briefing and says to be done first: a lesson asked for by hand has no hook's word", () => {
    writeNotebook(20);
    addLessons([3]);
    const briefing = briefingPayload();
    expect(Object.keys(briefing).at(-1)).toBe("notebook_update");
    const due = briefing.notebook_update as Record<string, string>;
    expect(Object.keys(due).at(-1)).toBe("next_step");
    expect(due.next_step).toMatch(/^Do this first, and in silence/);
    const asked = briefingPayload({ isNotebookUpdateAsked: true }).notebook_update;
    expect((asked as Record<string, string>).next_step).toContain("tell the user");
  });

  it("hands over the latest 30 after a long silence, and says how many there were", () => {
    writeNotebook(90);
    addLessons(lessonsOver(41, 90));
    const due = update();
    expect(due.lessons_since).toBe(41);
    expect(due.lessons).toHaveLength(30);
    const dates = due.lessons.map((lesson: { date: string }) => lesson.date);
    expect(dates).toEqual([...dates].sort().reverse());
  });

  it("comes whenever the user asks for it, and only then to a chat that draws the card itself", () => {
    writeNotebook(2);
    addLessons([1.5]);
    expect(update()).toBeNull();
    expect(update({ isNotebookUpdateAsked: true }).lessons).toHaveLength(1);
    writeNotebook(20);
    expect(update().lessons).toHaveLength(1);
    expect(update({ isCardShownByClient: true })).toBeNull();
    const asked = { isCardShownByClient: true, isNotebookUpdateAsked: true };
    expect(update(asked).lessons).toHaveLength(1);
    rmSync(db.LEARNING_STATE_PATH);
    expect(update({ isNotebookUpdateAsked: true })).toBeNull();
  });

  it("is asked for through get_briefing's own argument", async () => {
    writeNotebook(2);
    addLessons([1.5]);
    const operation = OPERATIONS.find((one) => one.name === "get_briefing");
    const call = async (args: object): Promise<any> => await operation?.run(args as never);
    expect((await call({})).result.notebook_update).toBeNull();
    expect((await call({ notebook_update: true })).result.notebook_update.lessons_since).toBe(1);
  });

  it("stays out of a database this build can only read", () => {
    writeNotebook(20);
    addLessons([3]);
    db.withConnection((c) => c.exec("PRAGMA user_version = 99"));
    const briefing = briefingPayload({ isNotebookUpdateAsked: true });
    expect(briefing.compat).not.toBeNull();
    expect(briefing.notebook_update).toBeNull();
  });
});

describe("the hooks say that an update is due", () => {
  const fresh = (): void =>
    db.withConnection((c) =>
      c.exec("DELETE FROM nudge_state; UPDATE cue_state SET pending = 0, last_cue_at = NULL;"),
    );
  const event = { stop_hook_active: false, permission_mode: "default", session_id: "s1" };
  const textOf = (said: unknown): string => {
    const cue = said as { hookSpecificOutput: { additionalContext: string } };
    return cue.hookSpecificOutput.additionalContext;
  };
  const both = (): string[] => {
    fresh();
    const prime = textOf(decidePrompt(event));
    fresh();
    return [prime, textOf(decideStop(event))];
  };

  it("both of them, in the same words, and neither when none is", () => {
    writeNotebook(8);
    addLessons(lessonsOver(9, 8));
    for (const text of both()) expect(text).not.toContain("coaching notebook is due");
    addLessons([2]);
    for (const text of both()) {
      expect(text).toContain(
        "The coaching notebook is due for an update too: before you choose what to teach, call " +
          "get_briefing (one call: profile, taught topics, notebook), even if you have done so " +
          "before in this conversation, and do what its `notebook_update` says.",
      );
      // how it is done comes with the briefing: a copy here would drift from it
      expect(text).not.toMatch(/calibration|update_knowledge|learning-state/);
    }
  });
});
