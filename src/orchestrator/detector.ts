/**
 * Deterministic conflict detection rules and reversible resolution generator.
 *
 * Non-negotiable User Autonomy Gate: this module ONLY proposes resolutions.
 * It never mutates any event.
 */
import type { Event, ProposedResolution } from "@/db/schema";

export type ConflictType = "hard_overlap" | "tight_buffer" | "workload_cluster";
export type ConflictSeverity = "low" | "medium" | "high";

export type DetectedConflict = {
  type: ConflictType;
  severity: ConflictSeverity;
  eventAId: string;
  eventBId: string | null;
  proposedResolutions: ProposedResolution[];
  /** Human-readable summary used for activity_stream & push alerts. */
  summary: string;
  /** Affected event timestamps (ISO) for proactive clarity. */
  startsAt: string;
};

export type DetectorOptions = {
  now?: Date;
  /** Minimum gap (minutes) between sequential timed events before tight_buffer fires. */
  bufferMinutes?: number;
  /** Window size (hours) for workload_cluster detection (24–48h). */
  clusterWindowHours?: number;
  /** Fire workload_cluster when strictly more than N high-priority deadlines fall in the window. */
  clusterThreshold?: number;
};

const MOVABLE_TYPES = new Set<Event["eventType"]>(["personal", "study_session"]);
const HIGH_PRIORITY_TYPES = new Set<Event["eventType"]>(["exam", "assignment"]);

function isMovable(ev: Event): boolean {
  return MOVABLE_TYPES.has(ev.eventType);
}

function durationMs(ev: Event): number {
  return Math.max(0, ev.endAt.getTime() - ev.startAt.getTime());
}

function formatTimeUtcShort(d: Date): string {
  return d.toISOString().slice(11, 16) + " UTC";
}

/** Check if `[start, end]` overlaps any timed event in `allEvents` (excluding `ignoreId`). */
function hasConflictWithOthers(
  start: Date,
  end: Date,
  allEvents: Event[],
  ignoreId: string,
  bufferMs: number,
): boolean {
  for (const other of allEvents) {
    if (other.id === ignoreId || other.isAllDay || other.status !== "scheduled") continue;
    if (durationMs(other) === 0) continue;
    const oStart = other.startAt.getTime() - bufferMs;
    const oEnd = other.endAt.getTime() + bufferMs;
    if (start.getTime() < oEnd && oStart < end.getTime()) return true;
  }
  return false;
}

/**
 * Find the next open slot of length `durMs` starting at or after `searchStart`
 * (searching up to 48 hours ahead in 15-minute increments).
 */
function findNextOpenSlot(
  searchStart: Date,
  durMs: number,
  allEvents: Event[],
  ignoreId: string,
  bufferMs: number,
): { start: Date; end: Date } | null {
  const stepMs = 15 * 60_000;
  // Round up to next 15-minute boundary
  let cursor = Math.ceil(searchStart.getTime() / stepMs) * stepMs;
  const limit = searchStart.getTime() + 48 * 3600_000;

  while (cursor <= limit) {
    const candidateStart = new Date(cursor);
    const candidateEnd = new Date(cursor + durMs);
    if (!hasConflictWithOthers(candidateStart, candidateEnd, allEvents, ignoreId, bufferMs)) {
      return { start: candidateStart, end: candidateEnd };
    }
    cursor += stepMs;
  }
  return null;
}

/**
 * Find the latest open slot of length `durMs` ending at or before `searchEnd`
 * (searching up to 12 hours back in 15-minute increments).
 */
function findEarlierOpenSlot(
  searchEnd: Date,
  durMs: number,
  allEvents: Event[],
  ignoreId: string,
  bufferMs: number,
  notBefore: Date,
): { start: Date; end: Date } | null {
  const stepMs = 15 * 60_000;
  let cursorEnd = Math.floor(searchEnd.getTime() / stepMs) * stepMs;
  const minStart = Math.max(notBefore.getTime(), searchEnd.getTime() - 12 * 3600_000);

  while (cursorEnd - durMs >= minStart) {
    const candidateStart = new Date(cursorEnd - durMs);
    const candidateEnd = new Date(cursorEnd);
    if (!hasConflictWithOthers(candidateStart, candidateEnd, allEvents, ignoreId, bufferMs)) {
      return { start: candidateStart, end: candidateEnd };
    }
    cursorEnd -= stepMs;
  }
  return null;
}

function pickMovablePair(a: Event, b: Event): { movable: Event; fixed: Event } | null {
  const aMov = isMovable(a);
  const bMov = isMovable(b);
  if (aMov && !bMov) return { movable: a, fixed: b };
  if (bMov && !aMov) return { movable: b, fixed: a };
  if (aMov && bMov) {
    // Prefer moving personal over study_session; tie-break by later event.
    if (a.eventType === "personal" && b.eventType !== "personal") return { movable: a, fixed: b };
    return { movable: b, fixed: a };
  }
  return null;
}

function buildOverlapResolutions(
  a: Event,
  b: Event,
  allEvents: Event[],
  bufferMs: number,
  now: Date,
): ProposedResolution[] {
  const resolutions: ProposedResolution[] = [];
  const pair = pickMovablePair(a, b);

  if (pair) {
    const { movable, fixed } = pair;
    const dur = Math.max(durationMs(movable), 30 * 60_000);

    const later = findNextOpenSlot(
      new Date(fixed.endAt.getTime() + bufferMs),
      dur,
      allEvents,
      movable.id,
      bufferMs,
    );
    if (later) {
      resolutions.push({
        id: "shift-later",
        kind: "shift_event",
        label: `Move "${movable.title}" to ${formatTimeUtcShort(later.start)}–${formatTimeUtcShort(later.end)} (after "${fixed.title}")`,
        patch: {
          eventId: movable.id,
          startAt: later.start.toISOString(),
          endAt: later.end.toISOString(),
        },
      });
    }

    const earlier = findEarlierOpenSlot(
      new Date(fixed.startAt.getTime() - bufferMs),
      dur,
      allEvents,
      movable.id,
      bufferMs,
      now,
    );
    if (earlier) {
      resolutions.push({
        id: "shift-earlier",
        kind: "shift_event",
        label: `Move "${movable.title}" to ${formatTimeUtcShort(earlier.start)}–${formatTimeUtcShort(earlier.end)} (before "${fixed.title}")`,
        patch: {
          eventId: movable.id,
          startAt: earlier.start.toISOString(),
          endAt: earlier.end.toISOString(),
        },
      });
    }
  }

  resolutions.push({
    id: "acknowledge",
    kind: "acknowledge",
    label: `Keep both "${a.title}" and "${b.title}" as scheduled`,
  });

  return resolutions.slice(0, 3);
}

function buildTightBufferResolutions(
  a: Event,
  b: Event,
  allEvents: Event[],
  bufferMs: number,
): ProposedResolution[] {
  const resolutions: ProposedResolution[] = [];
  const pair = pickMovablePair(a, b);

  if (pair) {
    const { movable, fixed } = pair;
    const dur = Math.max(durationMs(movable), 30 * 60_000);
    // If the later event is movable, push it forward to restore the buffer.
    if (movable.id === b.id) {
      const slot = findNextOpenSlot(
        new Date(fixed.endAt.getTime() + bufferMs),
        dur,
        allEvents,
        movable.id,
        bufferMs,
      );
      if (slot) {
        resolutions.push({
          id: "shift-later",
          kind: "shift_event",
          label: `Shift "${movable.title}" to ${formatTimeUtcShort(slot.start)}–${formatTimeUtcShort(slot.end)} to restore buffer`,
          patch: {
            eventId: movable.id,
            startAt: slot.start.toISOString(),
            endAt: slot.end.toISOString(),
          },
        });
      }
    }
  }

  resolutions.push({
    id: "shorten-buffer",
    kind: "shorten_buffer",
    label: `Allow tight transition between "${a.title}" and "${b.title}"`,
  });

  return resolutions.slice(0, 3);
}

/**
 * Pure conflict detection over a user's scheduled events.
 */
export function detectConflicts(
  userEvents: Event[],
  options: DetectorOptions = {},
): DetectedConflict[] {
  const now = options.now ?? new Date();
  const bufferMinutes = options.bufferMinutes ?? 15;
  const bufferMs = bufferMinutes * 60_000;
  const clusterWindowMs = (options.clusterWindowHours ?? 48) * 3600_000;
  const clusterThreshold = options.clusterThreshold ?? 2; // strictly > 2 (3+ deadlines)

  const active = userEvents
    .filter((e) => e.status === "scheduled")
    .sort(
      (a, b) =>
        a.startAt.getTime() - b.startAt.getTime() ||
        a.endAt.getTime() - b.endAt.getTime() ||
        a.id.localeCompare(b.id),
    );

  // Exclude all-day informational banners for overlap & buffer rules.
  const timed = active.filter((e) => !e.isAllDay);
  const detected: DetectedConflict[] = [];

  // 1. hard_overlap and 2. tight_buffer
  for (let i = 0; i < timed.length; i++) {
    const a = timed[i]!;
    for (let j = i + 1; j < timed.length; j++) {
      const b = timed[j]!;
      // Since events are sorted by startAt, once b.startAt >= a.endAt + bufferMs,
      // no subsequent event can overlap or violate tight_buffer with `a`.
      if (b.startAt.getTime() >= a.endAt.getTime() + bufferMs) break;

      // hard_overlap: A.start < B.end && B.start < A.end
      if (a.startAt < b.endAt && b.startAt < a.endAt) {
        const severity: ConflictSeverity =
          a.eventType === "exam" ||
          b.eventType === "exam" ||
          a.eventType === "class" ||
          b.eventType === "class"
            ? "high"
            : "medium";
        detected.push({
          type: "hard_overlap",
          severity,
          eventAId: a.id,
          eventBId: b.id,
          proposedResolutions: buildOverlapResolutions(a, b, active, bufferMs, now),
          summary: `"${a.title}" overlaps "${b.title}"`,
          startsAt: a.startAt.toISOString(),
        });
        continue;
      }

      // tight_buffer: sequential live/timed events (both non-zero duration) with gap < bufferMs
      if (durationMs(a) > 0 && durationMs(b) > 0) {
        const gapMs = b.startAt.getTime() - a.endAt.getTime();
        if (gapMs >= 0 && gapMs < bufferMs) {
          const gapMins = Math.round(gapMs / 60_000);
          const severity: ConflictSeverity =
            gapMins < 5 || a.eventType === "exam" || b.eventType === "exam" ? "medium" : "low";
          detected.push({
            type: "tight_buffer",
            severity,
            eventAId: a.id,
            eventBId: b.id,
            proposedResolutions: buildTightBufferResolutions(a, b, active, bufferMs),
            summary: `Only ${gapMins}m buffer between "${a.title}" and "${b.title}"`,
            startsAt: a.endAt.toISOString(),
          });
        }
      }
    }
  }

  // 3. workload_cluster: > N high-priority deadlines within clusterWindowHours
  const deadlines = active.filter(
    (e) => e.startAt >= now && (HIGH_PRIORITY_TYPES.has(e.eventType) || e.priorityScore >= 70),
  );

  let i = 0;
  while (i < deadlines.length) {
    const first = deadlines[i]!;
    let j = i;
    while (
      j + 1 < deadlines.length &&
      deadlines[j + 1]!.startAt.getTime() - first.startAt.getTime() <= clusterWindowMs
    ) {
      j++;
    }
    const count = j - i + 1;
    if (count > clusterThreshold) {
      const cluster = deadlines.slice(i, j + 1);
      const last = cluster[cluster.length - 1]!;
      const hasExam = cluster.some((e) => e.eventType === "exam");
      const severity: ConflictSeverity = hasExam || count >= 4 ? "high" : "medium";
      const titles = cluster.map((e) => e.title).join(", ");

      detected.push({
        type: "workload_cluster",
        severity,
        eventAId: first.id,
        eventBId: last.id !== first.id ? last.id : null,
        proposedResolutions: [
          {
            id: "acknowledge",
            kind: "acknowledge",
            label: `Acknowledge workload cluster: ${count} high-priority deadlines within ${options.clusterWindowHours ?? 48}h`,
          },
        ],
        summary: `${count} high-priority deadlines within ${options.clusterWindowHours ?? 48}h: ${titles}`,
        startsAt: first.startAt.toISOString(),
      });
      // Advance past this cluster so we don't emit redundant overlapping sub-clusters.
      i = j + 1;
    } else {
      i++;
    }
  }

  return detected;
}
