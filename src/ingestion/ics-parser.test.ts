import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseIcs } from "./ics-parser";

const sampleIcs = readFileSync(
  path.resolve(import.meta.dirname, "../../tests/fixtures/utd-elearning-sample.ics"),
  "utf8",
);

describe("parseIcs", () => {
  it("parses UTD eLearning feed with RRULE, EXDATE, RECURRENCE-ID, DURATION, and URL preservation", () => {
    const feed = parseIcs(sampleIcs, {
      windowStart: new Date("2027-01-15T00:00:00Z"),
      windowDays: 90,
      sourceType: "lms_ics",
    });

    expect(feed.calendarName).toBe("UTD eLearning Spring 2027");
    expect(feed.calendarTimezone).toBe("America/Chicago");

    // 4 weekly occurrences minus 1 EXDATE = 3 lectures (one overridden by RECURRENCE-ID)
    // + 1 HW4 + 1 Midterm Exam + 1 All-day holiday = 6 total events
    expect(feed.events).toHaveLength(6);

    const lectures = feed.events.filter((e) => e.externalUid.startsWith("utd-cs3345-001-lec"));
    expect(lectures).toHaveLength(3);
    // 2027-01-18 10:00 CST = 16:00 UTC, 11:15 CST = 17:15 UTC
    expect(lectures[0]?.startAt.toISOString()).toBe("2027-01-18T16:00:00.000Z");
    expect(lectures[0]?.endAt.toISOString()).toBe("2027-01-18T17:15:00.000Z");
    expect(lectures[0]?.eventType).toBe("class");
    expect(lectures[0]?.sourceUrl).toBe(
      "https://elearning.utdallas.edu/webapps/blackboard/execute/launcher?type=Course&id=_140211_1",
    );

    // 2027-01-25 was excluded by EXDATE
    expect(lectures.some((e) => e.startAt.toISOString() === "2027-01-25T16:00:00.000Z")).toBe(
      false,
    );

    // 2027-01-27 was overridden by RECURRENCE-ID
    const override = lectures.find((e) => e.startAt.toISOString() === "2027-01-27T16:00:00.000Z");
    expect(override?.title).toBe("CS 3345.001 Data Structures (Room Change)");
    expect(override?.description).toContain("ECSW 1.315");

    // Homework 4 (UTC Z timestamp + unescaped comma + explicit URL)
    const hw = feed.events.find((e) => e.externalUid === "utd-cs3345-hw4@elearning.utdallas.edu");
    expect(hw?.title).toBe("CS 3345: Homework 4 , AVL Trees");
    expect(hw?.startAt.toISOString()).toBe("2027-01-23T05:59:00.000Z");
    expect(hw?.eventType).toBe("assignment");
    expect(hw?.sourceUrl).toBe(
      "https://elearning.utdallas.edu/webapps/assignment/uploadAssignment?course_id=_140211_1&content_id=_hw4",
    );

    // Midterm Exam (Windows TZID "Central Standard Time" + DURATION:PT1H45M + URL in description)
    const exam = feed.events.find(
      (e) => e.externalUid === "utd-math2418-exam1@elearning.utdallas.edu",
    );
    expect(exam?.startAt.toISOString()).toBe("2027-02-05T01:00:00.000Z"); // 19:00 CST = 01:00 UTC next day
    expect(exam?.endAt.toISOString()).toBe("2027-02-05T02:45:00.000Z");
    expect(exam?.eventType).toBe("exam");
    expect(exam?.sourceUrl).toBe(
      "https://elearning.utdallas.edu/webapps/assessment/take/launch.jsp?course_id=_139877_1",
    );

    // All-day event
    const holiday = feed.events.find((e) => e.externalUid === "utd-mlk-day@elearning.utdallas.edu");
    expect(holiday?.isAllDay).toBe(true);
    expect(holiday?.startAt.toISOString()).toBe("2027-01-18T00:00:00.000Z");
    expect(holiday?.endAt.toISOString()).toBe("2027-01-19T00:00:00.000Z");
  });

  it("keeps local wall-clock time stable across DST spring-forward and enforces 90-day window", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:dst-class@utdallas.edu",
      "SUMMARY:CS 4347 Lecture",
      // 2027-03-08 is CST (UTC-6); DST starts 2027-03-14 (CDT, UTC-5)
      "DTSTART;TZID=America/Chicago:20270308T100000",
      "DTEND;TZID=America/Chicago:20270308T111500",
      "RRULE:FREQ=WEEKLY;BYDAY=MO",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const feed = parseIcs(ics, {
      windowStart: new Date("2027-03-01T00:00:00Z"),
      windowDays: 90, // ends 2027-05-30
    });

    // ~12 Mondays between Mar 8 and May 30 (well bounded by 90-day rolling window)
    expect(feed.events.length).toBeGreaterThanOrEqual(11);
    expect(feed.events.length).toBeLessThanOrEqual(13);

    // Before DST: 10:00 CST = 16:00 UTC
    expect(feed.events[0]?.startAt.toISOString()).toBe("2027-03-08T16:00:00.000Z");
    // After DST: 10:00 CDT = 15:00 UTC (no 1-hour drift!)
    expect(feed.events[1]?.startAt.toISOString()).toBe("2027-03-15T15:00:00.000Z");
  });

  it("unfolds folded lines and throws on non-ICS content", () => {
    const folded = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:fold-1",
      "SUMMARY:Long Course ",
      " Title Across Lines",
      "DTSTART:20270120T180000Z",
      "DTEND:20270120T190000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const feed = parseIcs(folded);
    expect(feed.events[0]?.title).toBe("Long Course Title Across Lines");
    expect(() => parseIcs("<html>not a calendar</html>")).toThrow(/BEGIN:VCALENDAR/);
  });

  it("handles DST fall-back, floating local times, and multi-day all-day events", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:dst-fallback@utdallas.edu",
      "SUMMARY:CS 3345 Weekly",
      // 2027-11-01 is CDT (UTC-5); DST ends 2027-11-07 (CST, UTC-6)
      "DTSTART;TZID=America/Chicago:20271101T100000",
      "DTEND;TZID=America/Chicago:20271101T111500",
      "RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:floating-local@utdallas.edu",
      "SUMMARY:Floating Office Hours",
      "DTSTART:20271102T140000",
      "DTEND:20271102T150000",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:spring-break@utdallas.edu",
      "SUMMARY:Spring Break",
      "DTSTART;VALUE=DATE:20271122",
      "DTEND;VALUE=DATE:20271127",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const feed = parseIcs(ics, {
      defaultTimezone: "America/New_York",
      windowStart: new Date("2027-10-30T00:00:00Z"),
      windowDays: 40,
    });

    const weekly = feed.events.filter((e) => e.externalUid.startsWith("dst-fallback"));
    expect(weekly).toHaveLength(2);
    // Nov 1: 10:00 CDT = 15:00 UTC
    expect(weekly[0]?.startAt.toISOString()).toBe("2027-11-01T15:00:00.000Z");
    // Nov 8: 10:00 CST = 16:00 UTC (no 1-hour drift across fall-back!)
    expect(weekly[1]?.startAt.toISOString()).toBe("2027-11-08T16:00:00.000Z");

    // Floating time interpreted in defaultTimezone (America/New_York EDT = UTC-4 on Nov 2)
    const floating = feed.events.find((e) => e.externalUid === "floating-local@utdallas.edu");
    expect(floating?.startAt.toISOString()).toBe("2027-11-02T18:00:00.000Z");

    // Multi-day all-day event preserved
    const multiDay = feed.events.find((e) => e.externalUid === "spring-break@utdallas.edu");
    expect(multiDay?.isAllDay).toBe(true);
    expect(multiDay?.startAt.toISOString()).toBe("2027-11-22T00:00:00.000Z");
    expect(multiDay?.endAt.toISOString()).toBe("2027-11-27T00:00:00.000Z");
  });
});
