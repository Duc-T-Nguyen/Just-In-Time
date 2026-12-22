import { describe, expect, it } from "vitest";
import type { Event } from "@/db/schema";
import { detectConflicts } from "./detector";

const now = new Date("2027-01-18T12:00:00Z");

function makeEvent(
  overrides: Partial<Event> & { id: string; title: string; startAt: Date; endAt: Date },
): Event {
  return {
    userId: "u1",
    sourceId: null,
    externalUid: null,
    description: null,
    isAllDay: false,
    sourceUrl: null,
    eventType: "personal",
    priorityScore: 0,
    priorityOverride: null,
    status: "scheduled",
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe("detectConflicts", () => {
  it("detects hard_overlap, excludes all-day banners, and generates 1–3 reversible resolutions", () => {
    const lecture = makeEvent({
      id: "ev-class",
      title: "MATH 2418",
      eventType: "class",
      startAt: new Date("2027-01-18T17:30:00Z"),
      endAt: new Date("2027-01-18T18:45:00Z"),
    });
    const shift = makeEvent({
      id: "ev-shift",
      title: "Comet Cafe Shift",
      eventType: "personal",
      startAt: new Date("2027-01-18T17:00:00Z"),
      endAt: new Date("2027-01-18T19:00:00Z"),
    });
    const holiday = makeEvent({
      id: "ev-holiday",
      title: "MLK Day Banner",
      isAllDay: true,
      startAt: new Date("2027-01-18T00:00:00Z"),
      endAt: new Date("2027-01-19T00:00:00Z"),
    });

    const found = detectConflicts([lecture, shift, holiday], { now });
    expect(found).toHaveLength(1);
    expect(found[0]?.type).toBe("hard_overlap");
    expect(found[0]?.severity).toBe("high");
    expect(found[0]?.proposedResolutions.length).toBeGreaterThanOrEqual(2);
    expect(found[0]?.proposedResolutions.length).toBeLessThanOrEqual(3);

    const shiftLater = found[0]?.proposedResolutions.find((r) => r.id === "shift-later");
    expect(shiftLater?.kind).toBe("shift_event");
    expect(shiftLater?.patch?.eventId).toBe("ev-shift");
    // Must start at or after lecture.endAt + 15m buffer (19:00 UTC)
    expect(new Date(shiftLater!.patch!.startAt).getTime()).toBeGreaterThanOrEqual(
      new Date("2027-01-18T19:00:00Z").getTime(),
    );
  });

  it("detects tight_buffer for gaps < 15m (including exact boundary) and ignores >= 15m", () => {
    const classA = makeEvent({
      id: "ev-a",
      title: "CS 3345",
      eventType: "class",
      startAt: new Date("2027-01-18T16:00:00Z"),
      endAt: new Date("2027-01-18T17:15:00Z"),
    });
    // Gap = 10 min (< 15 min) → tight_buffer
    const studyB = makeEvent({
      id: "ev-b",
      title: "Study Block",
      eventType: "study_session",
      startAt: new Date("2027-01-18T17:25:00Z"),
      endAt: new Date("2027-01-18T18:25:00Z"),
    });
    // Gap = 15 min (exact threshold) → no conflict
    const classC = makeEvent({
      id: "ev-c",
      title: "CS 4347",
      eventType: "class",
      startAt: new Date("2027-01-18T18:40:00Z"),
      endAt: new Date("2027-01-18T19:55:00Z"),
    });

    const found = detectConflicts([classA, studyB, classC], { now, bufferMinutes: 15 });
    expect(found).toHaveLength(1);
    expect(found[0]?.type).toBe("tight_buffer");
    expect(found[0]?.eventAId).toBe("ev-a");
    expect(found[0]?.eventBId).toBe("ev-b");
    expect(found[0]?.proposedResolutions.some((r) => r.kind === "shift_event")).toBe(true);
    expect(found[0]?.proposedResolutions.some((r) => r.kind === "shorten_buffer")).toBe(true);
  });

  it("detects workload_cluster when > 2 high-priority deadlines fall within 48 hours", () => {
    const hw1 = makeEvent({
      id: "d1",
      title: "HW 4",
      eventType: "assignment",
      startAt: new Date("2027-01-19T23:59:00Z"),
      endAt: new Date("2027-01-19T23:59:00Z"),
    });
    const hw2 = makeEvent({
      id: "d2",
      title: "Lab 3",
      eventType: "assignment",
      startAt: new Date("2027-01-20T23:59:00Z"),
      endAt: new Date("2027-01-20T23:59:00Z"),
    });
    const exam = makeEvent({
      id: "d3",
      title: "Midterm Exam",
      eventType: "exam",
      startAt: new Date("2027-01-21T15:00:00Z"),
      endAt: new Date("2027-01-21T16:15:00Z"),
    });

    const found = detectConflicts([hw1, hw2, exam], {
      now,
      clusterWindowHours: 48,
      clusterThreshold: 2,
    });
    expect(found).toHaveLength(1);
    expect(found[0]?.type).toBe("workload_cluster");
    expect(found[0]?.severity).toBe("high");
    expect(found[0]?.proposedResolutions[0]?.kind).toBe("acknowledge");
  });

  it("handles exact-boundary adjacent events (gap = 0), multi-day spans, and custom bufferMinutes", () => {
    const classA = makeEvent({
      id: "adj-a",
      title: "Class A",
      eventType: "class",
      startAt: new Date("2027-01-19T16:00:00Z"),
      endAt: new Date("2027-01-19T17:00:00Z"),
    });
    // Exact boundary: starts exactly when Class A ends (gap = 0m) → tight_buffer, NOT hard_overlap
    const classB = makeEvent({
      id: "adj-b",
      title: "Class B",
      eventType: "class",
      startAt: new Date("2027-01-19T17:00:00Z"),
      endAt: new Date("2027-01-19T18:00:00Z"),
    });
    // 20-minute gap after Class B → clean at 15m buffer, tight_buffer at 30m buffer
    const studyC = makeEvent({
      id: "adj-c",
      title: "Study C",
      eventType: "study_session",
      startAt: new Date("2027-01-19T18:20:00Z"),
      endAt: new Date("2027-01-19T19:20:00Z"),
    });

    const at15 = detectConflicts([classA, classB, studyC], { now, bufferMinutes: 15 });
    expect(at15).toHaveLength(1);
    expect(at15[0]?.type).toBe("tight_buffer");
    expect(at15[0]?.severity).toBe("medium");

    const at30 = detectConflicts([classA, classB, studyC], { now, bufferMinutes: 30 });
    expect(at30).toHaveLength(2);
    expect(at30.every((c) => c.type === "tight_buffer")).toBe(true);

    // Multi-day timed span (e.g. 36h hackathon) overlapping a class on day 2 → hard_overlap
    const hackathon = makeEvent({
      id: "multi-1",
      title: "HackUTD Sprint",
      eventType: "personal",
      startAt: new Date("2027-01-20T15:00:00Z"),
      endAt: new Date("2027-01-22T03:00:00Z"),
    });
    const day2Class = makeEvent({
      id: "multi-2",
      title: "CS 4347",
      eventType: "class",
      startAt: new Date("2027-01-21T16:00:00Z"),
      endAt: new Date("2027-01-21T17:15:00Z"),
    });
    const multiConflicts = detectConflicts([hackathon, day2Class], { now });
    expect(multiConflicts).toHaveLength(1);
    expect(multiConflicts[0]?.type).toBe("hard_overlap");
  });
});
