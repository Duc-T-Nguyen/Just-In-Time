/**
 * Privacy-by-Default Availability Intersection & Window Scoring Engine.
 *
 * Operates strictly on anonymous busy intervals (`startAt`, `endAt`, and an
 * internal `isAcademic` flag for class/exam buffer scoring). Never accepts or
 * emits event titles, descriptions, or LMS URLs.
 */
import type { TimeWindow } from "@/db/schema";

export type BusyInterval = {
  startAt: Date;
  endAt: Date;
  /** True for class/exam blocks; used internally to prefer buffer distance from adjacent academics. */
  isAcademic?: boolean;
};

export type MemberAvailabilityInput = {
  userId: string;
  timezone: string;
  busy: BusyInterval[];
};

export type AvailabilityOptions = {
  rangeStart: Date;
  rangeEnd: Date;
  /** Desired study session length in minutes (default 90). */
  durationMinutes?: number;
  /** Grid step size in minutes (default 30). */
  stepMinutes?: number;
  /** Preferred local study start hour (0–23, default 9). */
  preferredStartHour?: number;
  /** Preferred local study end hour (1–24, default 21). */
  preferredEndHour?: number;
  /** Number of top non-overlapping candidate windows to return (default 3). */
  topN?: number;
};

/** Extract fractional local hour (e.g., 14.5 for 14:30) in an IANA timezone. */
function localFractionalHour(date: Date, timeZone: string): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  });
  let hour = 0;
  let minute = 0;
  for (const p of fmt.formatToParts(date)) {
    if (p.type === "hour") hour = Number(p.value);
    if (p.type === "minute") minute = Number(p.value);
  }
  return hour + minute / 60;
}

/**
 * Score how well [slotStart, slotEnd] fits a member's local preferred study hours.
 * Returns null if the slot falls in late-night hours (< 7:00 or > 23:00 local).
 */
function preferredHoursScore(
  slotStart: Date,
  slotEnd: Date,
  timeZone: string,
  prefStart: number,
  prefEnd: number,
): number | null {
  const startH = localFractionalHour(slotStart, timeZone);
  let endH = localFractionalHour(slotEnd, timeZone);
  // Handle midnight rollover (e.g., 23:00–00:30)
  if (endH < startH) endH += 24;

  // Exclude sleeping hours (< 07:00 or ending after 23:00 local)
  if (startH < 7 || endH > 23) return null;

  if (startH >= prefStart && endH <= prefEnd) {
    // Peak afternoon/evening study hours (14:00–20:00) get full 1.0; morning/late evening 0.85
    return startH >= 14 && endH <= 20 ? 1.0 : 0.85;
  }
  // Early morning (7–9) or late evening (21–23): usable fallback
  return 0.4;
}

/**
 * Compute buffer distance score in [0, 1] relative to the member's nearest
 * adjacent class/exam (`isAcademic`) block.
 */
function academicBufferScore(slotStart: Date, slotEnd: Date, busy: BusyInterval[]): number {
  let minGapMin = Infinity;
  const sMs = slotStart.getTime();
  const eMs = slotEnd.getTime();

  for (const b of busy) {
    if (!b.isAcademic) continue;
    const bStart = b.startAt.getTime();
    const bEnd = b.endAt.getTime();
    if (bEnd <= sMs) {
      minGapMin = Math.min(minGapMin, (sMs - bEnd) / 60_000);
    } else if (bStart >= eMs) {
      minGapMin = Math.min(minGapMin, (bStart - eMs) / 60_000);
    }
  }

  if (!Number.isFinite(minGapMin)) return 1.0; // No adjacent classes/exams
  if (minGapMin < 15) return 0.1;
  return Math.min(1.0, minGapMin / 60);
}

function isFreeDuring(slotStart: Date, slotEnd: Date, busy: BusyInterval[]): boolean {
  const s = slotStart.getTime();
  const e = slotEnd.getTime();
  for (const b of busy) {
    if (s < b.endAt.getTime() && b.startAt.getTime() < e) return false;
  }
  return true;
}

/**
 * Find and rank the top N non-overlapping conflict-free candidate windows.
 */
export function findCandidateWindows(
  members: MemberAvailabilityInput[],
  options: AvailabilityOptions,
): TimeWindow[] {
  if (members.length === 0) return [];

  const durationMs = (options.durationMinutes ?? 90) * 60_000;
  const stepMs = (options.stepMinutes ?? 30) * 60_000;
  const prefStart = options.preferredStartHour ?? 9;
  const prefEnd = options.preferredEndHour ?? 21;
  const topN = options.topN ?? 3;

  // Align cursor to next step boundary
  const startMs = Math.ceil(options.rangeStart.getTime() / stepMs) * stepMs;
  const endMs = options.rangeEnd.getTime();
  const minRequiredMembers = members.length === 1 ? 1 : Math.min(2, members.length);

  type ScoredSlot = { start: Date; end: Date; score: number; availableCount: number };
  const candidates: ScoredSlot[] = [];

  for (let cursor = startMs; cursor + durationMs <= endMs; cursor += stepMs) {
    const slotStart = new Date(cursor);
    const slotEnd = new Date(cursor + durationMs);

    let availableCount = 0;
    let prefSum = 0;
    let bufferSum = 0;

    for (const member of members) {
      if (!isFreeDuring(slotStart, slotEnd, member.busy)) continue;
      const pref = preferredHoursScore(slotStart, slotEnd, member.timezone, prefStart, prefEnd);
      if (pref === null) continue; // Outside reasonable awake hours for this member

      availableCount++;
      prefSum += pref;
      bufferSum += academicBufferScore(slotStart, slotEnd, member.busy);
    }

    if (availableCount < minRequiredMembers) continue;

    const availabilityRatio = availableCount / members.length;
    const avgPref = prefSum / availableCount;
    const avgBuffer = bufferSum / availableCount;
    const rawScore = 0.55 * availabilityRatio + 0.25 * avgPref + 0.2 * avgBuffer;
    const score = Math.round(rawScore * 1000) / 1000;

    candidates.push({ start: slotStart, end: slotEnd, score, availableCount });
  }

  // Sort by highest score, then most available members, then earliest start
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.availableCount - a.availableCount ||
      a.start.getTime() - b.start.getTime(),
  );

  // Greedily pick top N non-overlapping windows so users get distinct options
  const picked: ScoredSlot[] = [];
  for (const cand of candidates) {
    if (picked.length >= topN) break;
    const overlapsPicked = picked.some((p) => cand.start < p.end && p.start < cand.end);
    if (!overlapsPicked) picked.push(cand);
  }

  return picked.map((p) => ({
    start: p.start.toISOString(),
    end: p.end.toISOString(),
    score: p.score,
    availableCount: p.availableCount,
  }));
}
