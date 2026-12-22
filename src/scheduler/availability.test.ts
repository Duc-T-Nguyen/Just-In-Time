import { describe, expect, it } from "vitest";
import { findCandidateWindows, type MemberAvailabilityInput } from "./availability";

describe("findCandidateWindows", () => {
  it("finds valid, overlap-free windows across mixed timezones for 3 staggered schedules", () => {
    // Day: Monday 2027-01-18
    // Chicago (CST = UTC-6), New York (EST = UTC-5)
    const rangeStart = new Date("2027-01-18T14:00:00Z"); // 08:00 CST / 09:00 EST
    const rangeEnd = new Date("2027-01-19T05:00:00Z"); // 23:00 CST / 00:00 EST

    const members: MemberAvailabilityInput[] = [
      {
        userId: "alex",
        timezone: "America/Chicago",
        busy: [
          // 10:00–12:00 CST = 16:00–18:00 UTC
          {
            startAt: new Date("2027-01-18T16:00:00Z"),
            endAt: new Date("2027-01-18T18:00:00Z"),
            isAcademic: true,
          },
        ],
      },
      {
        userId: "priya",
        timezone: "America/Chicago",
        busy: [
          // 12:00–14:00 CST = 18:00–20:00 UTC
          {
            startAt: new Date("2027-01-18T18:00:00Z"),
            endAt: new Date("2027-01-18T20:00:00Z"),
            isAcademic: true,
          },
        ],
      },
      {
        userId: "marcus",
        timezone: "America/New_York",
        busy: [
          // 09:00–11:00 EST = 14:00–16:00 UTC
          {
            startAt: new Date("2027-01-18T14:00:00Z"),
            endAt: new Date("2027-01-18T16:00:00Z"),
            isAcademic: false,
          },
          // 18:00–20:00 EST = 23:00–01:00 UTC
          {
            startAt: new Date("2027-01-18T23:00:00Z"),
            endAt: new Date("2027-01-19T01:00:00Z"),
            isAcademic: true,
          },
        ],
      },
    ];

    const windows = findCandidateWindows(members, {
      rangeStart,
      rangeEnd,
      durationMinutes: 90,
      topN: 3,
    });

    expect(windows.length).toBeGreaterThanOrEqual(1);
    expect(windows.length).toBeLessThanOrEqual(3);

    // Top window must have all 3 members free (e.g., 20:00–23:00 UTC = 14:00–17:00 CST = 15:00–18:00 EST)
    const best = windows[0]!;
    expect(best.availableCount).toBe(3);

    const bestStart = new Date(best.start);
    const bestEnd = new Date(best.end);
    for (const m of members) {
      for (const b of m.busy) {
        expect(bestStart < b.endAt && b.startAt < bestEnd).toBe(false);
      }
    }

    // Returned windows are pairwise non-overlapping
    for (let i = 0; i < windows.length; i++) {
      for (let j = i + 1; j < windows.length; j++) {
        const a = windows[i]!;
        const b = windows[j]!;
        expect(new Date(a.start) < new Date(b.end) && new Date(b.start) < new Date(a.end)).toBe(
          false,
        );
      }
    }
  });

  it("ranks windows with larger buffer from adjacent classes higher than back-to-back slots", () => {
    const rangeStart = new Date("2027-01-18T18:00:00Z"); // 12:00 CST
    const rangeEnd = new Date("2027-01-19T02:00:00Z"); // 20:00 CST

    const members: MemberAvailabilityInput[] = [
      {
        userId: "u1",
        timezone: "America/Chicago",
        busy: [
          // Class ends at 20:00 UTC (14:00 CST)
          {
            startAt: new Date("2027-01-18T18:30:00Z"),
            endAt: new Date("2027-01-18T20:00:00Z"),
            isAcademic: true,
          },
        ],
      },
      {
        userId: "u2",
        timezone: "America/Chicago",
        busy: [],
      },
    ];

    const windows = findCandidateWindows(members, {
      rangeStart,
      rangeEnd,
      durationMinutes: 60,
      topN: 3,
    });

    // Top window should have >= 60m buffer after 20:00 UTC (i.e. >= 21:00 UTC = 15:00 CST)
    expect(new Date(windows[0]!.start).getTime()).toBeGreaterThanOrEqual(
      new Date("2027-01-18T21:00:00Z").getTime(),
    );
  });

  it("enforces humane awake hours across 3 mixed timezones (PT, CT, ET)", () => {
    // Full 24h UTC span on 2027-01-18
    const rangeStart = new Date("2027-01-18T00:00:00Z");
    const rangeEnd = new Date("2027-01-19T06:00:00Z");

    const members: MemberAvailabilityInput[] = [
      { userId: "west", timezone: "America/Los_Angeles", busy: [] }, // UTC-8
      { userId: "central", timezone: "America/Chicago", busy: [] }, // UTC-6
      { userId: "east", timezone: "America/New_York", busy: [] }, // UTC-5
    ];

    const windows = findCandidateWindows(members, {
      rangeStart,
      rangeEnd,
      durationMinutes: 60,
      topN: 3,
    });

    expect(windows).toHaveLength(3);
    for (const w of windows) {
      expect(w.availableCount).toBe(3);
      const start = new Date(w.start);
      // Verify local hour is >= 07:00 in LA and <= 22:00 in NY for every proposed slot
      const laHour = Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Los_Angeles",
          hourCycle: "h23",
          hour: "2-digit",
        }).format(start),
      );
      const nyHour = Number(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/New_York",
          hourCycle: "h23",
          hour: "2-digit",
        }).format(start),
      );
      expect(laHour).toBeGreaterThanOrEqual(7);
      expect(nyHour).toBeLessThanOrEqual(22);
    }
  });
});
