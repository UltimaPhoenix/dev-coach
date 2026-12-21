// Stored times are UTC instants; devcoach shows them, and cuts days, on the local clock. Every
// test here picks its zone (process.env.TZ, honoured by Node at runtime) and its "now" (only
// Date is faked), and afterEach puts both back; the file runs in its own process.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/cli/commands";
import * as coach from "../src/core/coach";
import * as courses from "../src/core/courses";
import * as db from "../src/core/db";
import { parseLesson } from "../src/core/models";
import { buildSharePayload, encodeShareCode } from "../src/core/share";
import {
  isDateBound,
  localClock,
  localDate,
  localDateTime,
  localIso,
  localZone,
  rangeEnd,
  rangeStart,
  startOfLocalDay,
  utcOffset,
} from "../src/core/time";
import { createServer } from "../src/mcp/server";
import { createApp } from "../src/web/app";

const ROME = "Europe/Rome"; // UTC+1, +2 in summer
const NEW_YORK = "America/New_York"; // UTC-5, -4 in summer
const KIRITIMATI = "Pacific/Kiritimati"; // UTC+14

// 00:30 on December 6th in Rome: 18:30 on the 5th in New York, 13:30 on the 6th in Kiritimati.
const ROME_0030 = "2026-12-05T23:30:00Z";

const ORIGINAL_TZ = process.env.TZ;

/** Run what follows in `tz`, at `now` when given. */
function inZone(tz: string, now?: string): void {
  process.env.TZ = tz;
  vi.useRealTimers();
  if (now) vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
}

afterEach(() => {
  vi.useRealTimers();
  if (ORIGINAL_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = ORIGINAL_TZ;
});

function addLesson(id: string, timestamp: string): void {
  db.withConnection((c) =>
    db.insertLesson(
      c,
      parseLesson({
        id,
        timestamp,
        topic_id: "sqlite",
        categories: ["sqlite"],
        title: `Lesson ${id}`,
        level: "mid",
        summary: "s",
      }),
    ),
  );
}

const ids = (filters: db.LessonFilters): string[] =>
  db.withConnection((c) => db.getLessons(c, filters).map((l) => l.id)).sort();

beforeEach(() => {
  db.withConnection((c) =>
    c.exec("DELETE FROM lessons; DELETE FROM course_steps; DELETE FROM courses"),
  );
});

describe("core/time: shown on the local clock", () => {
  it("dates and times of one instant in three zones, with whose clock it is", () => {
    inZone(ROME);
    expect(localDate(ROME_0030)).toBe("2026-12-06");
    expect(localDateTime(ROME_0030)).toBe("2026-12-06 00:30 +01:00");
    expect(localDateTime(ROME_0030, { seconds: true })).toBe("2026-12-06 00:30:00 +01:00");
    expect(localDateTime("2026-07-01T10:00:00Z")).toBe("2026-07-01 12:00 +02:00"); // summer time
    inZone(NEW_YORK);
    expect(localDate(ROME_0030)).toBe("2026-12-05");
    expect(localDateTime(ROME_0030)).toBe("2026-12-05 18:30 -05:00");
    inZone(KIRITIMATI);
    expect(localDateTime(ROME_0030)).toBe("2026-12-06 13:30 +14:00");
    // a course's toISOString() shape reads the same
    expect(localDate("2026-12-05T23:30:00.000Z")).toBe("2026-12-06");
  });

  it("an offset with minutes, and a value it cannot read comes back as is", () => {
    inZone("Asia/Kolkata");
    expect(utcOffset(new Date(ROME_0030))).toBe("+05:30");
    inZone("America/St_Johns");
    expect(utcOffset(new Date(ROME_0030))).toBe("-03:30");
    expect(localDate("not a date")).toBe("not a date");
    expect(localDateTime("")).toBe("");
    // a stored value that names no zone is UTC, as it is everywhere else in devcoach
    inZone(ROME);
    expect(localDate("2026-12-05T23:30:00")).toBe("2026-12-06");
    expect(localDateTime("2026-12-05 23:30:00")).toBe("2026-12-06 00:30 +01:00");
  });

  it("an instant for the model: the same instant in ISO 8601, on the local clock", () => {
    inZone(ROME);
    expect(localIso(ROME_0030)).toBe("2026-12-06T00:30:00+01:00");
    expect(new Date(localIso(ROME_0030)).toISOString()).toBe("2026-12-05T23:30:00.000Z");
    expect(localIso(new Date("2026-07-01T10:00:00Z"))).toBe("2026-07-01T12:00:00+02:00");
    inZone(NEW_YORK);
    expect(localIso("2026-12-05T23:30:00.123Z")).toBe("2026-12-05T18:30:00-05:00");
    expect(localIso("not a date")).toBe("not a date");
  });

  it("the clock a model gets: local ISO 8601 with the offset, and the zone's name", () => {
    inZone(ROME, ROME_0030);
    expect(localClock()).toEqual({ now: "2026-12-06T00:30:00+01:00", zone: ROME });
    inZone(NEW_YORK, ROME_0030);
    expect(localClock()).toEqual({ now: "2026-12-05T18:30:00-05:00", zone: NEW_YORK });
    inZone(KIRITIMATI);
    expect(localClock(new Date(ROME_0030)).now).toBe("2026-12-06T13:30:00+14:00");
  });

  it("no zone name when the system has none", () => {
    const resolved = Intl.DateTimeFormat.prototype.resolvedOptions;
    const spy = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockImplementation(function (this: Intl.DateTimeFormat) {
        return { ...resolved.call(this), timeZone: "Etc/Unknown" };
      });
    expect(localZone()).toBeNull();
    spy.mockRestore();
  });

  it("a day of 23 or 25 hours is still one day (DST)", () => {
    const hours = (day: string): number => {
      const start = startOfLocalDay(new Date(`${day}T12:00:00`));
      return (startOfLocalDay(start, 1).getTime() - start.getTime()) / 3_600_000;
    };
    inZone(ROME);
    expect(hours("2026-03-29")).toBe(23); // clocks go forward
    expect(hours("2026-10-25")).toBe(25); // and back
    expect(hours("2026-12-06")).toBe(24);
    inZone(NEW_YORK);
    expect(hours("2026-03-08")).toBe(23);
    expect(hours("2026-11-01")).toBe(25);
  });
});

describe("core/time: date filters", () => {
  it("a date alone is a local calendar day, as UTC instants in the stored shape", () => {
    inZone(ROME);
    expect(rangeStart("2026-12-06")).toBe("2026-12-05T23:00:00Z");
    expect(rangeEnd("2026-12-06")).toBe("2026-12-06T23:00:00Z");
    inZone(NEW_YORK);
    expect(rangeStart("2026-12-06")).toBe("2026-12-06T05:00:00Z");
    expect(rangeEnd("2026-12-06")).toBe("2026-12-07T05:00:00Z");
    inZone(KIRITIMATI);
    expect(rangeStart("2026-12-06")).toBe("2026-12-05T10:00:00Z");
    expect(rangeEnd("2026-12-06")).toBe("2026-12-06T10:00:00Z");
  });

  it("a date-time is local unless it names its zone; the end keeps its own second", () => {
    inZone(ROME);
    expect(rangeStart("2026-12-06T14:30")).toBe("2026-12-06T13:30:00Z");
    expect(rangeStart("2026-12-06 14:30:15")).toBe("2026-12-06T13:30:15Z");
    expect(rangeStart("2026-12-06T14:30:00Z")).toBe("2026-12-06T14:30:00Z");
    expect(rangeStart("2026-12-06T14:30:00z")).toBe("2026-12-06T14:30:00Z");
    expect(rangeStart("2026-12-06T14:30:00-05:00")).toBe("2026-12-06T19:30:00Z");
    expect(rangeEnd("2026-12-06T14:30")).toBe("2026-12-06T13:30:01Z");
    expect(rangeEnd("2026-12-06T14:30:15.900Z")).toBe("2026-12-06T14:30:16Z");
  });

  it("refuses what is not a real date", () => {
    for (const bad of [
      "2026-02-30",
      "2026-13-01",
      "2026-12-06T24:00",
      "2026-12-06T10:60",
      "06/12/2026",
      "1",
      "garbage",
      "",
    ]) {
      expect(isDateBound(bad)).toBe(false);
      expect(rangeStart(bad)).toBeNull();
      expect(rangeEnd(bad)).toBeNull();
    }
    expect(isDateBound("2026-12-06")).toBe(true);
    expect(isDateBound(" 2026-12-06T14:30 ")).toBe(true);
  });
});

// Each zone: a lesson at 00:30 local (today) and one at 23:30 the evening before, read at 09:00.
// Lessons are dated in the past: a timestamp after the real clock is saved as "now".
const TODAY_CASES = [
  {
    tz: ROME,
    after: "2026-12-05T23:30:00Z",
    before: "2026-12-05T22:30:00Z",
    now: "2026-12-06T08:00:00Z",
  },
  {
    tz: NEW_YORK,
    after: "2026-12-06T05:30:00Z",
    before: "2026-12-06T04:30:00Z",
    now: "2026-12-06T14:00:00Z",
  },
  {
    tz: KIRITIMATI,
    after: "2026-12-05T10:30:00Z",
    before: "2026-12-05T09:30:00Z",
    now: "2026-12-05T19:00:00Z",
  },
];

describe("days cut at local midnight", () => {
  for (const { tz, after, before, now } of TODAY_CASES) {
    it(`"today" starts at local midnight: ${tz}`, () => {
      addLesson("after-midnight", after);
      addLesson("evening-before", before);
      inZone(tz, now);
      expect(ids({ period: "today" })).toEqual(["after-midnight"]);
      // the same local day as a date range, with an end that is the next local midnight
      const day = localDate(after);
      expect(ids({ date_from: day, date_to: day })).toEqual(["after-midnight"]);
      expect(ids({ date_to: localDate(before) })).toEqual(["evening-before"]);
    });
  }

  it("the lesson at 00:30 in Rome is on December 6th there and on the 5th in New York", () => {
    addLesson("rome-0030", ROME_0030);
    inZone(ROME);
    expect(ids({ date_from: "2026-12-06", date_to: "2026-12-06" })).toEqual(["rome-0030"]);
    expect(ids({ date_from: "2026-12-05", date_to: "2026-12-05" })).toEqual([]);
    inZone(NEW_YORK);
    expect(ids({ date_from: "2026-12-06", date_to: "2026-12-06" })).toEqual([]);
    expect(ids({ date_from: "2026-12-05", date_to: "2026-12-05" })).toEqual(["rome-0030"]);
  });

  it("a range keeps its first second and drops the next day's first", () => {
    inZone(ROME);
    addLesson("first", "2026-11-19T23:00:00Z"); // 00:00:00 on the 20th
    addLesson("last", "2026-11-20T22:59:59Z"); // 23:59:59 on the 20th
    addLesson("next", "2026-11-20T23:00:00Z"); // 00:00:00 on the 21st
    expect(ids({ date_from: "2026-11-20", date_to: "2026-11-20" })).toEqual(["first", "last"]);
    expect(ids({ date_to: "2026-11-20T23:59:59" })).toEqual(["first", "last"]);
    expect(ids({ date_from: "2026-11-21T00:00" })).toEqual(["next"]);
  });

  it("a DST day ends at its own local midnight, 23 or 25 hours on", () => {
    inZone(ROME);
    addLesson("late-on-the-29th", "2026-03-29T21:30:00Z"); // 23:30 summer time
    addLesson("early-on-the-30th", "2026-03-29T22:30:00Z"); // 00:30 the next day
    expect(ids({ date_from: "2026-03-29", date_to: "2026-03-29" })).toEqual(["late-on-the-29th"]);
    inZone(NEW_YORK);
    addLesson("late-on-nov-1st", "2026-11-02T04:30:00Z"); // 23:30, back on standard time
    expect(ids({ date_from: "2026-11-01", date_to: "2026-11-01" })).toEqual(["late-on-nov-1st"]);
    inZone(ROME, "2026-03-29T10:00:00Z");
    expect(db.periodToCutoff("today")).toBe("2026-03-28T23:00:00Z");
  });

  it("an unreadable bound filters nothing (the dashboard's hand-typed URL)", () => {
    addLesson("any", ROME_0030);
    expect(ids({ date_from: "garbage" })).toEqual(["any"]);
  });

  it("week, month and year are whole local days, today included", () => {
    // 08:00 on Sunday December 6th in Rome. The week starts at local midnight on Monday the
    // 30th: a lesson at 00:30 that Monday is in, one at 23:30 on Sunday the 29th is not, even
    // though both are less than 7 × 24 hours old.
    addLesson("monday-0030", "2026-11-29T23:30:00Z");
    addLesson("sunday-2330", "2026-11-29T22:30:00Z");
    addLesson("nov-7th", "2026-11-07T10:00:00Z");
    addLesson("nov-6th", "2026-11-06T10:00:00Z");
    inZone(ROME, "2026-12-06T07:00:00Z");
    expect(db.periodToCutoff("week")).toBe("2026-11-29T23:00:00Z");
    expect(ids({ period: "week" })).toEqual(["monday-0030"]);
    expect(ids({ period: "month" })).toEqual(["monday-0030", "nov-7th", "sunday-2330"]);
    expect(db.periodToCutoff("year")).toBe("2025-12-06T23:00:00Z");
    expect(db.periodToCutoff("all")).toBeNull();
    expect(db.periodToCutoff("constructor")).toBeNull();
    // in New York the same instant is Sunday the 6th at 02:00: the week starts on the 30th there
    inZone(NEW_YORK, "2026-12-06T07:00:00Z");
    expect(db.periodToCutoff("week")).toBe("2026-11-30T05:00:00Z");
  });

  it("the stats: today and this week are local days, the daily limit's count the last 24h", () => {
    addLesson("yesterday-evening", "2026-12-05T22:30:00Z"); // 23:30 in Rome
    addLesson("this-morning", "2026-12-06T06:30:00Z"); // 07:30 in Rome
    addLesson("tuesday", "2026-12-01T07:00:00Z");
    addLesson("last-week", "2026-11-28T07:00:00Z");
    inZone(ROME, "2026-12-06T08:00:00Z");
    const stats = db.withConnection((c) => coach.getStats(c));
    expect(stats).toMatchObject({ lessons_today: 1, lessons_this_week: 3, lessons_last_24h: 2 });
    // in New York the evening lesson (17:30 on the 5th) is not today's either
    inZone(NEW_YORK, "2026-12-06T14:00:00Z");
    expect(db.withConnection((c) => coach.getStats(c))).toMatchObject({ lessons_today: 1 });
  });
});

// ── The CLI ─────────────────────────────────────────────────────────────────

async function cli(args: string[]): Promise<{ out: string; code: number | null }> {
  const lines: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a) => lines.push(a.join(" ")));
  let code: number | null = null;
  const exit = vi.spyOn(process, "exit").mockImplementation(((c?: number) => {
    code = c ?? 0;
    throw new Error("__exit__");
  }) as never);
  const argv = process.argv;
  process.argv = ["node", "bin", ...args];
  try {
    await runCli();
  } catch (e) {
    if ((e as Error).message !== "__exit__") throw e;
  } finally {
    process.argv = argv;
    log.mockRestore();
    exit.mockRestore();
  }
  return { out: lines.join("\n"), code };
}

describe("the CLI shows local dates", () => {
  it("the lessons table and the lesson's Date: line, in Rome, New York and Kiritimati", async () => {
    addLesson("rome-0030", ROME_0030);
    const cases = [
      [ROME, "2026-12-06", "2026-12-06 00:30:00 +01:00"],
      [NEW_YORK, "2026-12-05", "2026-12-05 18:30:00 -05:00"],
      [KIRITIMATI, "2026-12-06", "2026-12-06 13:30:00 +14:00"],
    ];
    for (const [tz, date, dateTime] of cases) {
      inZone(tz);
      expect((await cli(["lessons"])).out).toContain(date);
      expect((await cli(["lesson", "rome-0030"])).out).toContain(`Date:        ${dateTime}`);
    }
  });

  it("--date-from / --date-to are local days, and a date that is none is refused", async () => {
    addLesson("rome-0030", ROME_0030);
    inZone(ROME);
    const day = ["lessons", "--date-from", "2026-12-06", "--date-to", "2026-12-06"];
    expect((await cli(day)).out).toContain("Lesson rome-0030");
    inZone(NEW_YORK);
    expect((await cli(day)).out).toContain("No lessons found");
    const bad = await cli(["lessons", "--date-to", "2026-02-30"]);
    expect(bad.code).toBe(1);
    expect(bad.out).toContain("Invalid --date-to '2026-02-30'");
  });

  it("the courses table's Updated date, and the stats' local days", async () => {
    inZone(NEW_YORK, ROME_0030);
    db.withConnection((c) =>
      courses.createCourse(c, { title: "Local", topic_id: "sqlite", prerequisites: [] }),
    );
    vi.useRealTimers();
    expect((await cli(["courses"])).out).toContain("2026-12-05");
    inZone(ROME);
    expect((await cli(["courses"])).out).toContain("2026-12-06");
    addLesson("rome-0030", ROME_0030);
    inZone(ROME, "2026-12-06T08:00:00Z");
    const stats = (await cli(["stats"])).out;
    expect(stats).toMatch(/Lessons today\s+│\s+1 │/);
    expect(stats).toMatch(/Lessons in the last 7 days\s+│\s+1 │/);
    expect(stats).toMatch(/Daily limit \(last 24h\)\s+│\s+1 \/ 2 │/);
    inZone(NEW_YORK, "2026-12-06T14:00:00Z");
    expect((await cli(["stats"])).out).toMatch(/Lessons today\s+│\s+0 │/);
  });
});

// ── The dashboard server ────────────────────────────────────────────────────

const app = createApp();
const page = async (path: string): Promise<string> =>
  (await app.fetch(new Request(`http://localhost${path}`))).text();

describe("the dashboard renders local dates", () => {
  it("the lessons list and the lesson page: the date without JS and the tooltip", async () => {
    addLesson("rome-0030", ROME_0030);
    for (const [tz, date, tip] of [
      [ROME, "2026-12-06", "2026-12-06 00:30 +01:00"],
      [NEW_YORK, "2026-12-05", "2026-12-05 18:30 -05:00"],
    ]) {
      inZone(tz);
      for (const html of [await page("/lessons"), await page("/lessons/rome-0030")]) {
        expect(html).toContain(`data-ts="${ROME_0030}">${date}</span>`);
        expect(html).toContain(tip);
      }
    }
  });

  it("the date range and Today follow local days", async () => {
    addLesson("rome-0030", ROME_0030);
    inZone(ROME, "2026-12-06T08:00:00Z");
    expect(await page("/lessons?period=today")).toContain("Lesson rome-0030");
    expect(await page("/lessons?date_from=2026-12-06&date_to=2026-12-06")).toContain(
      "Lesson rome-0030",
    );
    inZone(NEW_YORK, "2026-12-06T14:00:00Z");
    expect(await page("/lessons?period=today")).not.toContain("Lesson rome-0030");
    expect(await page("/lessons?date_from=2026-12-06&date_to=2026-12-06")).not.toContain(
      "Lesson rome-0030",
    );
  });

  it("the courses list, the import preview and the stats line", async () => {
    addLesson("rome-0030", ROME_0030);
    inZone(ROME, ROME_0030);
    db.withConnection((c) =>
      courses.createCourse(c, { title: "Local", topic_id: "sqlite", prerequisites: [] }),
    );
    const lesson = db.withConnection((c) => db.getLessonById(c, "rome-0030"));
    const code = encodeShareCode(
      buildSharePayload(lesson as NonNullable<typeof lesson>, {
        includeContext: false,
        sharedBy: "Ada",
        now: new Date(ROME_0030),
      }),
    );
    vi.useRealTimers();
    inZone(NEW_YORK);
    expect(await page("/courses")).toContain(">2026-12-05</span>");
    expect(await page(`/lessons/import?code=${encodeURIComponent(code)}`)).toContain(
      "Ada</span> · 2026-12-05",
    );
    db.withConnection((c) => db.upsertKnowledge(c, "sqlite", 5));
    inZone(NEW_YORK, "2026-12-06T14:00:00Z");
    const knowledge = await page("/knowledge");
    // 18:30 on the 5th in New York: not today, still in the last 7 days and the last 24 hours
    expect(knowledge).toContain("0</span> today");
    expect(knowledge).toContain("1</span> in the last 7 days");
    expect(knowledge).toContain("1</span> / 2 in the last 24h");
  });
});

// ── The briefing's clock, and get_lessons' dates ────────────────────────────

async function mcp() {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const server = createServer();
  await server.connect(st);
  const client = new Client({ name: "t", version: "1.0.0" });
  await client.connect(ct);
  const close = async (): Promise<void> => {
    await client.close();
    await server.close();
  };
  return { client, close };
}

describe("MCP: the model gets the local clock", () => {
  it("get_briefing and get_onboarding carry time: { now, zone }", async () => {
    const { client, close } = await mcp();
    inZone(ROME, ROME_0030);
    const briefing: any = await client.callTool({ name: "get_briefing", arguments: {} });
    expect(briefing.structuredContent.time).toEqual({
      now: "2026-12-06T00:30:00+01:00",
      zone: ROME,
    });
    inZone(NEW_YORK, ROME_0030);
    const onboarding: any = await client.callTool({ name: "get_onboarding", arguments: {} });
    expect(onboarding.structuredContent.time).toEqual({
      now: "2026-12-05T18:30:00-05:00",
      zone: NEW_YORK,
    });
    await close();
  });

  it("get_lessons reads dates as local days and refuses one that is none", async () => {
    addLesson("rome-0030", ROME_0030);
    const { client, close } = await mcp();
    inZone(ROME);
    const day: any = await client.callTool({
      name: "get_lessons",
      arguments: { date_from: "2026-12-06", date_to: "2026-12-06" },
    });
    expect(JSON.parse(day.content[0].text).map((l: any) => l.id)).toEqual(["rome-0030"]);
    const bad: any = await client.callTool({
      name: "get_lessons",
      arguments: { date_from: "2026-02-30" },
    });
    expect(bad.isError).toBe(true);
    expect(bad.content[0].text).toContain("YYYY-MM-DD");
    await close();
  });

  it("every time the model reads is on the user's clock; storage stays UTC", async () => {
    const { client, close } = await mcp();
    inZone(ROME, ROME_0030);
    const logged: any = await client.callTool({
      name: "log_lesson",
      arguments: {
        id: "rome-0030",
        title: "Local",
        topic_id: "sqlite",
        categories: ["sqlite"],
        level: "mid",
        summary: "s",
        body: "b",
      },
    });
    expect(logged.structuredContent.timestamp).toBe("2026-12-06T00:30:00+01:00");
    expect(db.withConnection((c) => db.getLessonById(c, "rome-0030"))?.timestamp).toBe(ROME_0030);
    const course: any = await client.callTool({
      name: "create_course",
      arguments: { title: "Local", topic_id: "sqlite", goal: "Read a plan", prerequisites: [] },
    });
    expect(course.structuredContent.created_at).toBe("2026-12-06T00:30:00+01:00");
    vi.useRealTimers();

    inZone(NEW_YORK, "2026-12-06T14:00:00Z");
    const listed: any = await client.callTool({ name: "get_lessons", arguments: {} });
    const [lesson] = JSON.parse(listed.content[0].text);
    expect(lesson.timestamp).toBe("2026-12-05T18:30:00-05:00");
    // the time it read, given back as a range, finds the same lesson
    const again: any = await client.callTool({
      name: "get_lessons",
      arguments: { date_from: lesson.timestamp, date_to: lesson.timestamp },
    });
    expect(JSON.parse(again.content[0].text).map((l: any) => l.id)).toEqual(["rome-0030"]);
    for (const uri of ["devcoach://lessons/rome-0030", "devcoach://lessons/recent"]) {
      const read: any = await client.readResource({ uri });
      expect(read.contents[0].text).toContain('"timestamp":"2026-12-05T18:30:00-05:00"');
    }
    const listedCourses: any = await client.callTool({ name: "get_courses", arguments: {} });
    const [mine] = listedCourses.structuredContent.courses;
    expect(mine.created_at).toBe("2026-12-05T18:30:00-05:00");
    expect(mine.completed_at).toBeNull();
    const scan: any = await client.callTool({
      name: "preview_deep_scan",
      arguments: { months: 1 },
    });
    expect(scan.structuredContent.cutoff).toMatch(/^2026-11-06T09:00:00-05:00$/);

    const code = encodeShareCode(
      buildSharePayload(db.withConnection((c) => db.getLessonById(c, "rome-0030")) as never, {
        includeContext: false,
        sharedBy: "Ada",
      }),
    );
    const imported: any = await client.callTool({
      name: "import_lesson",
      arguments: { payload: code },
    });
    // an imported lesson is dated when it arrives
    expect(imported.structuredContent.lesson.timestamp).toBe("2026-12-06T09:00:00-05:00");
    await close();
  });
});

// ── The browser's relative labels (assets/static/relative-time.js) ──────────

const RELATIVE_TIME = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "assets", "static", "relative-time.js"),
  "utf8",
);

/** The label relative-time.js gives `iso` when the browser's clock reads `now` (zone: TZ). */
function label(iso: string, now: string, { narrow = false } = {}): string {
  const el = {
    dataset: { ts: iso },
    textContent: "",
    closest: () => (narrow ? { getBoundingClientRect: () => ({ width: 80 }) } : null),
  };
  const nowMs = new Date(now).getTime();
  class BrowserDate extends Date {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(nowMs);
      else super(...(args as [string]));
    }
  }
  const document = {
    querySelectorAll: () => [el],
    body: { addEventListener() {} },
    addEventListener() {},
  };
  runInNewContext(RELATIVE_TIME, { document, addEventListener() {}, Date: BrowserDate });
  return el.textContent;
}

describe("relative-time.js: calendar days in the browser's timezone", () => {
  it("a lesson at 23:00 read at 08:00 the next morning is yesterday, not today", () => {
    inZone(ROME);
    // 23:00 on the 5th, read at 08:00 on the 6th: nine hours, one calendar day.
    expect(label("2026-12-05T22:00:00Z", "2026-12-06T07:00:00Z")).toBe("yesterday");
    expect(label("2026-12-06T06:00:00Z", "2026-12-06T07:00:00Z")).toBe("today");
    // minutes stay elapsed time across midnight
    expect(label("2026-12-05T22:50:00Z", "2026-12-05T23:30:00Z")).toBe("40 minutes ago");
    // the compact form: a weekday from yesterday on
    expect(label("2026-12-05T22:00:00Z", "2026-12-06T07:00:00Z", { narrow: true })).toBe("Sat 5");
    expect(label("2026-12-06T06:00:00Z", "2026-12-06T07:00:00Z", { narrow: true })).toBe("today");
  });

  it("in New York the days are New York's", () => {
    // 09:00 and 20:00 on the 5th in New York (15:00, then 02:00 on the 6th in Rome).
    inZone(NEW_YORK);
    expect(label("2026-12-05T14:00:00Z", "2026-12-06T01:00:00Z")).toBe("today");
    inZone(ROME);
    expect(label("2026-12-05T14:00:00Z", "2026-12-06T01:00:00Z")).toBe("yesterday");
  });

  it("day counts follow the calendar, also across a DST change", () => {
    inZone(ROME);
    // noon on March 28th to 11:30 on the 30th: under 48 hours (the 29th has 23), two days.
    expect(label("2026-03-28T11:00:00Z", "2026-03-30T09:30:00Z")).toBe("2 days ago");
    // 23:30 on Monday to 00:30 on Thursday: three days.
    expect(label("2026-11-30T22:30:00Z", "2026-12-02T23:30:00Z")).toBe("3 days ago");
    expect(label("2026-12-06T12:00:00Z", "2026-12-20T12:00:00Z")).toBe("2 weeks ago");
    // 23:30 on October 24th to 00:30 on the 26th: 26 hours over the 25-hour day, two days.
    expect(label("2026-10-24T21:30:00Z", "2026-10-25T23:30:00Z")).toBe("2 days ago");
    // 00:30 read at 23:00 the same day: 22.5 hours, still today.
    expect(label("2026-12-05T23:30:00Z", "2026-12-06T22:00:00Z")).toBe("today");
  });

  it("weeks until four, whatever the month's name; then a month; then the date", () => {
    inZone(ROME);
    // November 20th read on December 3rd: 13 days, not "1 month ago"
    expect(label("2026-11-20T12:00:00Z", "2026-12-03T12:00:00Z")).toBe("1 week ago");
    expect(label("2026-11-30T12:00:00Z", "2026-12-08T12:00:00Z")).toBe("1 week ago");
    // January 1st read on the 31st: still the same month, four weeks
    expect(label("2026-01-01T12:00:00Z", "2026-01-31T12:00:00Z")).toBe("4 weeks ago");
    expect(label("2026-11-01T12:00:00Z", "2026-12-08T12:00:00Z")).toBe("1 month ago");
    expect(label("2026-10-31T12:00:00Z", "2026-12-01T12:00:00Z")).toBe("October 31");
  });
});
