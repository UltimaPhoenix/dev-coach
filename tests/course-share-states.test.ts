// A course need not come from a lesson: it can start from a concept, and a lesson can be deleted.
// An invitation always says what the course is for, so what a course can be shared by is its goal
// or its lesson. Four states, each on every surface a course is shared from (the operation, the
// command line, the dashboard) and taken in on (the docs page's decoder, the operation, the
// command line, the dashboard).
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { runOperation } from "../src/api/operation";
import { findOperation } from "../src/api/operations";
import { runCli } from "../src/cli/commands";
import * as courses from "../src/core/courses";
import * as db from "../src/core/db";
import { parseLesson } from "../src/core/models";
import { decodeCourseShareCode, encodeCourseShareCode, type SharedCourse } from "../src/core/share";
import { createApp } from "../src/web/app";

const app = createApp();
const get = (path: string) => app.fetch(new Request(`http://localhost${path}`));
const post = (path: string, fields: Record<string, string>) =>
  app.fetch(
    new Request(`http://localhost${path}`, { method: "POST", body: new URLSearchParams(fields) }),
  );

async function operation(name: string, input: Record<string, unknown>): Promise<any> {
  const op = findOperation(name);
  if (!op) throw new Error(`no operation ${name}`);
  return runOperation(op, input);
}

async function cli(...args: string[]): Promise<{ out: string; code: number | null }> {
  const lines: string[] = [];
  const print = (...a: unknown[]) => void lines.push(a.join(" "));
  const spies = [
    vi.spyOn(console, "log").mockImplementation(print),
    vi.spyOn(console, "error").mockImplementation(print),
  ];
  let code: number | null = null;
  const exit = vi.spyOn(process, "exit").mockImplementation(((c?: number) => {
    code = c ?? 0;
    throw new Error("__exit__");
  }) as never);
  const argv = process.argv;
  process.argv = ["node", "bin", ...args];
  try {
    await runCli();
  } catch (err) {
    if ((err as Error).message !== "__exit__") throw err;
  } finally {
    process.argv = argv;
    for (const spy of [...spies, exit]) spy.mockRestore();
  }
  return { out: lines.join("\n"), code };
}

/**
 * What the docs site's share page reads in a code, by its own decoder. In a plain Node, which
 * strips the types as the site's own tests do: imported here, it would be compiled with the
 * site's tsconfig, whose base is a package only an installed website has.
 */
function sharePage(code: string): unknown {
  const decoder = pathToFileURL(join(import.meta.dirname, "../website/src/lib/shareCode.ts")).href;
  const script =
    "const [url, code] = process.argv.slice(1);" +
    "const { decodeAnyShareCode } = await import(url);" +
    "console.log(JSON.stringify(await decodeAnyShareCode(code)));";
  const args = ["--input-type=module", "-e", script, decoder, code];
  return JSON.parse(execFileSync(process.execPath, args, { encoding: "utf8", stdio: "pipe" }));
}

const GOAL = "Explain why two writers wait for each other.";
/** A course as createCourse keeps it: unlike the operation, it takes one with no goal. */
function course(title: string, o: { goal?: string; lesson_id?: string } = {}): string {
  return db.withConnection((c) => courses.createCourse(c, { title, topic_id: "sqlite", ...o }).id);
}
function lesson(id: string): string {
  db.withConnection((c) =>
    db.insertLesson(
      c,
      parseLesson({
        id,
        timestamp: "2026-06-16T10:00:00Z",
        topic_id: "sqlite",
        categories: ["sqlite"],
        title: `Lesson ${id}`,
        level: "mid",
        summary: "s",
        body: "b",
      }),
    ),
  );
  return id;
}
const drop = (id: string) => db.withConnection((c) => db.deleteLesson(c, id));
const row = (id: string) => db.withConnection((c) => courses.getCourse(c, id));

/** Every way out of here: the codes the surfaces hand over for a course that can be shared. */
async function sharedBy(id: string): Promise<SharedCourse[]> {
  const op = await operation("share_course", { course_id: id, shared_by: "Ada" });
  expect(op.ok).toBe(true);
  const said = op.result.reply_check as string;
  const terminal = await cli("share", "--course", id, "--by", "Ada");
  expect(terminal.code).toBeNull();
  const page = await (await get(`/courses/${id}`)).text();
  expect(page).toContain("Invite someone to this course");
  expect(page).not.toContain('aria-disabled="true"');
  const text = await (await get(`/courses/${id}/share?format=text&name=Ada`)).text();
  const link = await (await get(`/courses/${id}/share?format=link&name=Ada`)).text();
  const codes = [op.result.code, terminal.out, text, link].map(
    (s) => /devcoach:course:1:[\w-]+/.exec(s)?.[0] ?? "",
  );
  const lessonTravels = op.result.lesson_included as boolean;
  // no surface speaks of a lesson that does not travel
  for (const words of [said, terminal.out.split("\n").at(-1) ?? "", op.result.text]) {
    expect(/lesson/.test(words)).toBe(lessonTravels);
  }
  const invitations = codes.map(decodeCourseShareCode);
  expect(sharePage(codes.at(-1) ?? "")).toEqual({ kind: "course", payload: invitations.at(-1) });
  return invitations;
}

/** Every way out of here closed, each with the way to get a goal. */
async function refused(id: string, title: string, leftOut = false): Promise<void> {
  const before = row(id);
  const line = `This course has no goal to share yet. Tell your coach in chat: “write a goal for my course "${title}" and share it”.`;
  const op = await operation("share_course", { course_id: id, include_lesson: !leftOut });
  expect(op.ok).toBe(false);
  expect(op.error).toContain(`update_course_progress({course_id: "${id}", goal})`);
  expect(/include_lesson: true/.test(op.error)).toBe(leftOut);
  const terminal = await cli("share", "--course", id, ...(leftOut ? ["--without-lesson"] : []));
  expect(terminal.code).toBe(1);
  expect(terminal.out).toBe(line);
  const without = leftOut ? "&include_lesson=0" : "";
  for (const format of ["text", "link"]) {
    const answer = await get(`/courses/${id}/share?format=${format}${without}`);
    expect(answer.status).toBe(422);
    expect(await answer.text()).toBe(line);
  }
  expect(row(id)).toEqual(before); // nothing was written on the way
}

beforeAll(() => {
  db.withConnection((c) => db.setSetting(c, "share_name", "Ada"));
});

describe("a course is shared by its goal or its lesson", () => {
  it("a goal and no lesson: shared everywhere, and nothing speaks of a lesson", async () => {
    const id = course("Two writers", { goal: GOAL });
    for (const invitation of await sharedBy(id)) {
      expect(invitation).toMatchObject({ course: { goal: GOAL }, lesson: null, shared_by: "Ada" });
    }
    const page = await (await get(`/courses/${id}`)).text();
    expect(page).toContain("travels: the title, the topic and the goal.");
    expect(page).not.toContain("Include the lesson it started from");
  });

  it("no goal and no lesson: turned off everywhere, until the goal is written in chat", async () => {
    const id = course("Locks explained");
    await refused(id, "Locks explained");
    const page = await (await get(`/courses/${id}`)).text();
    expect(page).toContain('aria-disabled="true"');
    expect(page).toContain("write a goal for my course &quot;Locks explained&quot; and share it");
    expect(page).not.toContain("Copy link");
    expect((await get(`/courses/${id}/share`)).status).toBe(422);
    expect((await post(`/courses/${id}/share`, { name: "Ada" })).status).toBe(422);

    // the coach writes it, the user confirms, it is saved on the course …
    const saved = await operation("update_course_progress", {
      course_id: id,
      goal: "Explain why\n two writers wait for each other. ",
    });
    expect(saved.result).toMatchObject({ goal: GOAL, status: "active" });
    // … and from then on every surface shares it
    for (const invitation of await sharedBy(id)) expect(invitation.course.goal).toBe(GOAL);
  });

  it("the lesson left out and no goal: off, and on again with the lesson", async () => {
    const id = course("Busy timeout", { lesson_id: lesson("busy") });
    await refused(id, "Busy timeout", true);
    // the popover's own answer: the buttons go off with the same line, the checkbox stays
    const off = await post(`/courses/${id}/share`, { name: "Ada" });
    expect(off.status).toBe(200);
    const fragment = await off.text();
    expect(fragment.match(/<button[^>]* disabled>/g)).toHaveLength(2);
    expect(fragment).toContain("write a goal for my course &quot;Busy timeout&quot; and share it");
    expect(fragment).not.toContain("devcoach:course:");
    const on = await (await post(`/courses/${id}/share`, { include_lesson: "1" })).text();
    expect(on).not.toContain(" disabled>");
    expect(on).toContain("travels: the title and the topic, and the lesson it started from.");
    for (const invitation of await sharedBy(id)) {
      expect(invitation.course.goal).toBeNull();
      expect(invitation.lesson?.lesson.title).toBe("Lesson busy");
    }
  });

  it("the lesson deleted: shared by the goal when there is one, else turned off", async () => {
    const withGoal = course("WAL explained", { goal: GOAL, lesson_id: lesson("gone-1") });
    const without = course("Checkpoints", { lesson_id: lesson("gone-2") });
    drop("gone-1");
    drop("gone-2");
    for (const invitation of await sharedBy(withGoal)) {
      expect(invitation).toMatchObject({ course: { goal: GOAL }, lesson: null });
    }
    await refused(without, "Checkpoints");
  });
});

describe("the goal is kept on the course", () => {
  it("create_course asks for one when there is no lesson, before anything is created", async () => {
    const count = () => db.withConnection((c) => courses.listCourses(c).length);
    const before = count();
    for (const goal of [undefined, null, "  "]) {
      const none = await operation("create_course", { title: "Aimless", topic_id: "x", goal });
      expect(none.ok).toBe(false);
      expect(none.error).toContain("pass it as goal");
    }
    expect(count()).toBe(before);
    const seeded = { title: "Seeded", topic_id: "x", lesson_id: lesson("seeds-one") };
    expect((await operation("create_course", seeded)).ok).toBe(true);
  });

  it("update_course_progress saves it beside a status, or not at all when the status is refused", async () => {
    const id = course("Isolation levels");
    const both = await operation("update_course_progress", {
      course_id: id,
      status: "completed",
      goal: GOAL,
    });
    expect(both.result).toMatchObject({ status: "completed", goal: GOAL });
    const refusedStatus = { course_id: id, status: "paused", goal: "another" };
    expect((await operation("update_course_progress", refusedStatus)).ok).toBe(false);
    const noStep = { course_id: id, position: 7, status: "done", goal: "another" };
    expect((await operation("update_course_progress", noStep)).ok).toBe(false);
    expect(row(id)?.goal).toBe(GOAL);
    // a blank goal is none: the status alone moves, and the goal is kept
    await operation("update_course_progress", { course_id: id, status: "active", goal: " " });
    expect(row(id)).toMatchObject({ status: "active", goal: GOAL });
    expect(db.withConnection((c) => courses.setCourseGoal(c, "../etc", "x"))).toBeNull();
  });
});

describe("taking in an invitation that has no lesson", () => {
  const LESSON_WORDS = /the lesson it starts from|Starts from the lesson|Add the lesson/;
  const invitation = (goal: string | null): SharedCourse => ({
    format: "devcoach.course",
    version: 1,
    course: { title: "Two writers", topic_id: "sqlite", goal },
    lesson: null,
    shared_by: "Ada",
    shared_at: "2026-12-06T10:30:00Z",
    app_version: "3.0.0",
  });

  it.each([
    ["with a goal", GOAL],
    ["with neither (made by hand)", null],
    ["with a blank goal", "  "],
  ])("%s: taken in on every surface, nothing saved and nothing said to be", async (_, goal) => {
    const code = encodeCourseShareCode(invitation(goal));
    const lessons = () => db.withConnection((c) => db.getLessons(c, {}).length);
    const before = lessons();
    const aimless = !goal?.trim();

    expect(sharePage(code)).toMatchObject({ kind: "course", payload: { lesson: null } });

    const op = await operation("import_course", { payload: code });
    expect(op.result).toMatchObject({ lesson: null, lesson_outcome: "none" });
    expect(op.result.course.goal).toBe(aimless ? null : GOAL);
    expect(op.result.reply_check).toContain("nothing was saved");
    expect(op.result.reply_check).toContain("with no lesson_id");
    expect(/first ask, alone in its message/.test(op.result.reply_check)).toBe(aimless);

    const terminal = await cli("import", code);
    expect(terminal.out).not.toMatch(LESSON_WORDS);
    expect(terminal.out).not.toContain("✓");
    expect(terminal.out).toContain("nothing was saved: keep the invitation");
    expect(terminal.out.includes("your coach asks what you want to learn")).toBe(aimless);

    const preview = await (await get(`/lessons/import?code=${encodeURIComponent(code)}`)).text();
    const taken = await (await post("/lessons/import", { from: "lessons", text: code })).text();
    for (const page of [preview, taken]) {
      expect(page).not.toMatch(LESSON_WORDS);
      expect(page).toContain("📋 Copy invitation");
      expect(page.includes("your coach first asks what you want to be able to do")).toBe(aimless);
    }
    expect(preview).not.toMatch(/nothing was saved|Nothing is saved until/);
    expect(taken).toContain("so nothing was saved. Keep the invitation");
    expect(lessons()).toBe(before);
  });
});
