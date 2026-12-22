import { describe, expect, it } from "vitest";
import { computePriorityScore, EVENT_TYPE_WEIGHTS } from "./priority";
import { buildEventOrigin, verifySourceUrl } from "./origin";

const now = new Date("2027-01-18T12:00:00Z");
const inHours = (h: number) => new Date(now.getTime() + h * 3600_000);

describe("computePriorityScore", () => {
  it("respects event_type weight ordering (exam > assignment > class > study_session > personal)", () => {
    expect(EVENT_TYPE_WEIGHTS.exam).toBeGreaterThan(EVENT_TYPE_WEIGHTS.assignment);
    expect(EVENT_TYPE_WEIGHTS.assignment).toBeGreaterThan(EVENT_TYPE_WEIGHTS.class);
    expect(EVENT_TYPE_WEIGHTS.class).toBeGreaterThan(EVENT_TYPE_WEIGHTS.study_session);
    expect(EVENT_TYPE_WEIGHTS.study_session).toBeGreaterThan(EVENT_TYPE_WEIGHTS.personal);
  });

  it("ranks upcoming exams and urgent assignments above distant or low-weight tasks", () => {
    const examTomorrow = computePriorityScore(
      { eventType: "exam", startAt: inHours(20), status: "scheduled" },
      now,
    );
    const urgentAssignment = computePriorityScore(
      { eventType: "assignment", startAt: inHours(18), status: "scheduled" },
      now,
    );
    const examNextWeek = computePriorityScore(
      { eventType: "exam", startAt: inHours(120), status: "scheduled" },
      now,
    );
    const personalTomorrow = computePriorityScore(
      { eventType: "personal", startAt: inHours(20), status: "scheduled" },
      now,
    );
    const distantAssignment = computePriorityScore(
      { eventType: "assignment", startAt: inHours(400), status: "scheduled" },
      now,
    );

    expect(examTomorrow).toBeGreaterThan(urgentAssignment);
    expect(urgentAssignment).toBeGreaterThan(examNextWeek);
    expect(examNextWeek).toBeGreaterThan(personalTomorrow);
    expect(urgentAssignment).toBeGreaterThan(distantAssignment);
  });

  it("applies user priorityOverride and zeroes out completed/cancelled items", () => {
    expect(
      computePriorityScore(
        { eventType: "personal", startAt: inHours(500), status: "scheduled", priorityOverride: 99 },
        now,
      ),
    ).toBe(99);
    expect(
      computePriorityScore(
        { eventType: "exam", startAt: inHours(2), status: "completed", priorityOverride: 99 },
        now,
      ),
    ).toBe(0);
    expect(
      computePriorityScore(
        { eventType: "assignment", startAt: inHours(2), status: "cancelled" },
        now,
      ),
    ).toBe(0);
  });
});

describe("verifySourceUrl & buildEventOrigin", () => {
  it("accepts http/https URLs and rejects unsafe or malformed schemes", () => {
    expect(verifySourceUrl("https://elearning.utdallas.edu/course/1")).toBe(
      "https://elearning.utdallas.edu/course/1",
    );
    expect(verifySourceUrl("javascript:alert(1)")).toBeNull();
    expect(verifySourceUrl("not a url")).toBeNull();
    expect(verifySourceUrl(null)).toBeNull();
  });

  it("returns external_link for verified URLs and detail_modal fallback otherwise", () => {
    const withUrl = buildEventOrigin(
      { sourceUrl: "https://elearning.utdallas.edu/hw4", externalUid: "uid-1" },
      {
        name: "UTD eLearning",
        type: "lms_ics",
        feedUrl: "https://elearning.utdallas.edu/feed.ics",
      },
    );
    expect(withUrl.kind).toBe("external_link");
    expect(withUrl.verifiedUrl).toBe("https://elearning.utdallas.edu/hw4");

    const fallback = buildEventOrigin(
      { sourceUrl: "javascript:void(0)", externalUid: "uid-2" },
      {
        name: "UTD eLearning",
        type: "lms_ics",
        feedUrl: "https://elearning.utdallas.edu/feed.ics",
      },
    );
    expect(fallback.kind).toBe("detail_modal");
    expect(fallback.verifiedUrl).toBeNull();
    expect(fallback.sourceName).toBe("UTD eLearning");
  });
});
