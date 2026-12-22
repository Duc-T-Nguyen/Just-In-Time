import { describe, expect, it } from "vitest";
import { addDays, isoWeekday, localDateOf, timeZoneOffsetMs, zonedTimeToUtc } from "./time";

describe("time helpers", () => {
  it("converts Chicago wall time to UTC in CST and CDT", () => {
    // Winter (CST, UTC-6)
    expect(
      zonedTimeToUtc({ year: 2026, month: 12, day: 21 }, 10, 0, "America/Chicago").toISOString(),
    ).toBe("2026-12-21T16:00:00.000Z");
    // Summer (CDT, UTC-5)
    expect(
      zonedTimeToUtc({ year: 2026, month: 7, day: 1 }, 10, 0, "America/Chicago").toISOString(),
    ).toBe("2026-07-01T15:00:00.000Z");
  });

  it("handles the DST spring-forward day", () => {
    // 2026-03-08 02:00 Chicago jumps to 03:00. 09:00 that day is CDT.
    expect(
      zonedTimeToUtc({ year: 2026, month: 3, day: 8 }, 9, 0, "America/Chicago").toISOString(),
    ).toBe("2026-03-08T14:00:00.000Z");
  });

  it("computes offsets and local dates across zones", () => {
    const instant = new Date("2026-12-21T04:30:00Z");
    expect(timeZoneOffsetMs(instant, "America/New_York")).toBe(-5 * 3600_000);
    expect(localDateOf(instant, "America/Chicago")).toEqual({ year: 2026, month: 12, day: 20 });
    expect(localDateOf(instant, "UTC")).toEqual({ year: 2026, month: 12, day: 21 });
  });

  it("adds days across month/year boundaries and computes ISO weekday", () => {
    expect(addDays({ year: 2026, month: 12, day: 30 }, 3)).toEqual({
      year: 2027,
      month: 1,
      day: 2,
    });
    expect(isoWeekday({ year: 2026, month: 12, day: 20 })).toBe(7); // Sunday
    expect(isoWeekday({ year: 2026, month: 12, day: 21 })).toBe(1); // Monday
  });
});
