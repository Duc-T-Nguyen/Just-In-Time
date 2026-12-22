/**
 * RFC 5545 (.ics / iCal) parser with rolling 90-day RRULE expansion and
 * DST-safe timezone normalization to UTC.
 */
import { rrulestr } from "rrule";
import { zonedTimeToUtc, type LocalDate } from "@/lib/time";

export type ParsedEventType = "exam" | "assignment" | "class" | "study_session" | "personal";
export type ParsedEventStatus = "scheduled" | "completed" | "cancelled";

export type ParsedIcsEvent = {
  externalUid: string;
  title: string;
  description: string | null;
  startAt: Date;
  endAt: Date;
  isAllDay: boolean;
  sourceUrl: string | null;
  eventType: ParsedEventType;
  status: ParsedEventStatus;
};

export type ParsedIcsFeed = {
  calendarName: string | null;
  calendarTimezone: string | null;
  events: ParsedIcsEvent[];
};

export type ParseIcsOptions = {
  /** Fallback IANA timezone for floating times (no Z and no TZID). */
  defaultTimezone?: string;
  /** Start of the recurrence expansion window (defaults to now). */
  windowStart?: Date;
  /** Length of the rolling recurrence expansion window in days (defaults to 90). */
  windowDays?: number;
  /** Hint for classifying events when title keywords are ambiguous. */
  sourceType?: "lms_ics" | "ical" | "manual";
};

/** Common Windows timezone names emitted by Blackboard / Exchange / Outlook feeds. */
const WINDOWS_TZ_MAP: Record<string, string> = {
  "Central Standard Time": "America/Chicago",
  "Central Daylight Time": "America/Chicago",
  "US/Central": "America/Chicago",
  "Eastern Standard Time": "America/New_York",
  "Eastern Daylight Time": "America/New_York",
  "US/Eastern": "America/New_York",
  "Mountain Standard Time": "America/Denver",
  "Mountain Daylight Time": "America/Denver",
  "US/Mountain": "America/Denver",
  "Pacific Standard Time": "America/Los_Angeles",
  "Pacific Daylight Time": "America/Los_Angeles",
  "US/Pacific": "America/Los_Angeles",
  "Greenwich Standard Time": "UTC",
  "GMT Standard Time": "Europe/London",
  UTC: "UTC",
  GMT: "UTC",
};

function resolveTimezone(tzid: string | undefined, fallback: string): string {
  if (!tzid) return fallback;
  const cleaned = tzid.replace(/^["']|["']$/g, "").trim();
  const mapped = WINDOWS_TZ_MAP[cleaned] ?? cleaned;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: mapped });
    return mapped;
  } catch {
    return fallback;
  }
}

/** Unfold RFC 5545 folded lines (CRLF/LF followed by a single space or tab). */
function unfoldLines(raw: string): string[] {
  return raw
    .replace(/\r\n[ \t]/g, "")
    .replace(/\n[ \t]/g, "")
    .split(/\r\n|\n|\r/)
    .filter((line) => line.length > 0);
}

/** Unescape RFC 5545 TEXT values. */
function unescapeText(value: string): string {
  return value
    .replace(/\\n/gi, "\n")
    .replace(/\\,/g, ",")
    .replace(/\\;/g, ";")
    .replace(/\\\\/g, "\\");
}

type RawProp = {
  name: string;
  params: Record<string, string>;
  value: string;
};

function parsePropertyLine(line: string): RawProp | null {
  // Split at the first unquoted colon.
  let inQuotes = false;
  let colonIdx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQuotes = !inQuotes;
    else if (ch === ":" && !inQuotes) {
      colonIdx = i;
      break;
    }
  }
  if (colonIdx === -1) return null;

  const head = line.slice(0, colonIdx);
  const value = line.slice(colonIdx + 1);
  const segments = head.split(";");
  const name = (segments[0] ?? "").trim().toUpperCase();
  if (!name) return null;

  const params: Record<string, string> = {};
  for (let i = 1; i < segments.length; i++) {
    const seg = segments[i] ?? "";
    const eq = seg.indexOf("=");
    if (eq !== -1) {
      const k = seg.slice(0, eq).trim().toUpperCase();
      const v = seg
        .slice(eq + 1)
        .trim()
        .replace(/^"|"$/g, "");
      params[k] = v;
    }
  }
  return { name, params, value };
}

type ParsedDateValue = {
  /** UTC instant. */
  utc: Date;
  /** Wall-clock components in `tzid` (or UTC when `isUtc` is true). */
  wall: { year: number; month: number; day: number; hour: number; minute: number; second: number };
  isAllDay: boolean;
  isUtc: boolean;
  tzid: string;
};

function parseIcsDate(
  rawValue: string,
  params: Record<string, string>,
  fallbackTz: string,
): ParsedDateValue | null {
  const value = rawValue.trim();

  // DATE only: YYYYMMDD
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (dateOnly || params.VALUE?.toUpperCase() === "DATE") {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(value);
    if (!m) return null;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const tzid = resolveTimezone(params.TZID, fallbackTz);
    const utc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
    return {
      utc,
      wall: { year, month, day, hour: 0, minute: 0, second: 0 },
      isAllDay: true,
      isUtc: true,
      tzid,
    };
  }

  // DATE-TIME: YYYYMMDDTHHMMSS[Z]
  const dtMatch = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/i.exec(value);
  if (!dtMatch) return null;

  const year = Number(dtMatch[1]);
  const month = Number(dtMatch[2]);
  const day = Number(dtMatch[3]);
  const hour = Number(dtMatch[4]);
  const minute = Number(dtMatch[5]);
  const second = Number(dtMatch[6]);
  const isUtc = dtMatch[7]?.toUpperCase() === "Z";

  if (isUtc) {
    return {
      utc: new Date(Date.UTC(year, month - 1, day, hour, minute, second)),
      wall: { year, month, day, hour, minute, second },
      isAllDay: false,
      isUtc: true,
      tzid: "UTC",
    };
  }

  const tzid = resolveTimezone(params.TZID, fallbackTz);
  const utcBase = zonedTimeToUtc({ year, month, day }, hour, minute, tzid);
  const utc = new Date(utcBase.getTime() + second * 1000);
  return {
    utc,
    wall: { year, month, day, hour, minute, second },
    isAllDay: false,
    isUtc: false,
    tzid,
  };
}

/** Parse RFC 5545 DURATION (e.g. PT1H30M, P1D, P1W) into milliseconds. */
function parseDurationMs(raw: string): number | null {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(
    raw.trim(),
  );
  if (!m) return null;
  const sign = m[1] === "-" ? -1 : 1;
  const weeks = Number(m[2] ?? 0);
  const days = Number(m[3] ?? 0);
  const hours = Number(m[4] ?? 0);
  const minutes = Number(m[5] ?? 0);
  const seconds = Number(m[6] ?? 0);
  const totalSec = (((weeks * 7 + days) * 24 + hours) * 60 + minutes) * 60 + seconds;
  return sign * totalSec * 1000;
}

function extractUrl(urlProp: string | undefined, description: string | null): string | null {
  if (urlProp) {
    const trimmed = urlProp.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
  }
  if (description) {
    const match = /https?:\/\/[^\s<>()"']+/i.exec(description);
    if (match) return match[0].replace(/[.,;:!?]+$/, "");
  }
  return null;
}

function inferEventType(
  title: string,
  description: string | null,
  categories: string[],
  isRecurring: boolean,
  sourceType: ParseIcsOptions["sourceType"],
): ParsedEventType {
  const text = `${title} ${categories.join(" ")} ${description ?? ""}`.toLowerCase();
  if (/\b(exam|midterm|final|quiz|test)\b/.test(text)) return "exam";
  if (
    /\b(homework|hw\s*\d*|assignment|project|milestone|problem set|ps\s*\d*|lab\s*\d*|essay|paper|memo|report|due|submission)\b/.test(
      text,
    )
  ) {
    return "assignment";
  }
  if (/\b(study\s*(session|group|block))\b/.test(text)) return "study_session";
  if (
    isRecurring ||
    /\b(lecture|class|seminar|recitation|lab section)\b/.test(text) ||
    /\b[a-z]{2,4}\s*\d{4}(\.\w+)?\b/.test(title.toLowerCase())
  ) {
    return "class";
  }
  return sourceType === "lms_ics" ? "assignment" : "personal";
}

function parseStatus(raw: string | undefined): ParsedEventStatus {
  const upper = raw?.trim().toUpperCase();
  if (upper === "CANCELLED") return "cancelled";
  if (upper === "COMPLETED") return "completed";
  return "scheduled";
}

type RawVEvent = {
  uid: string;
  summary: string;
  description: string | null;
  location: string | null;
  url?: string;
  categories: string[];
  dtStart: ParsedDateValue;
  dtEnd: ParsedDateValue | null;
  durationMs: number | null;
  rrule?: string;
  exdates: Date[];
  recurrenceId: ParsedDateValue | null;
  status: ParsedEventStatus;
};

function buildDescription(description: string | null, location: string | null): string | null {
  if (description && location && !description.includes(location)) {
    return `${description}\nLocation: ${location}`;
  }
  return description ?? (location ? `Location: ${location}` : null);
}

/**
 * Expand a recurring VEVENT over [windowStart, windowEnd] using wall-clock
 * arithmetic in `rrule`, then converting each occurrence to UTC via
 * `zonedTimeToUtc` so local times remain stable across DST transitions.
 */
function expandRecurrence(
  ev: RawVEvent,
  windowStart: Date,
  windowEnd: Date,
): Array<{ startAt: Date; endAt: Date; recurrenceKey: string }> {
  if (!ev.rrule) return [];

  // Compute event duration in ms from the master occurrence.
  let durationMs = 0;
  if (ev.dtEnd) {
    durationMs = Math.max(0, ev.dtEnd.utc.getTime() - ev.dtStart.utc.getTime());
  } else if (ev.durationMs !== null) {
    durationMs = Math.max(0, ev.durationMs);
  } else if (ev.dtStart.isAllDay) {
    durationMs = 24 * 3600_000;
  }

  // Feed wall-clock components as a synthetic UTC date into rrule.
  const { year, month, day, hour, minute, second } = ev.dtStart.wall;
  const fakeDtStart = new Date(Date.UTC(year, month - 1, day, hour, minute, second));

  // Normalize UNTIL in RRULE if it's floating vs UTC; rrulestr accepts standard RRULE strings.
  const rule = rrulestr(ev.rrule, { dtstart: fakeDtStart });

  // Pad query range by +/- 1 day to account for timezone offsets up to +/- 14h,
  // then filter strictly against the real UTC window.
  const padMs = 24 * 3600_000;
  const rawDates = rule.between(
    new Date(windowStart.getTime() - padMs),
    new Date(windowEnd.getTime() + padMs),
    true,
  );

  const exdateTimes = new Set(ev.exdates.map((d) => d.getTime()));
  const results: Array<{ startAt: Date; endAt: Date; recurrenceKey: string }> = [];

  for (const d of rawDates) {
    const local: LocalDate = {
      year: d.getUTCFullYear(),
      month: d.getUTCMonth() + 1,
      day: d.getUTCDate(),
    };
    const h = d.getUTCHours();
    const min = d.getUTCMinutes();
    const sec = d.getUTCSeconds();

    let startAt: Date;
    if (ev.dtStart.isAllDay || ev.dtStart.isUtc) {
      startAt = new Date(Date.UTC(local.year, local.month - 1, local.day, h, min, sec));
    } else {
      const base = zonedTimeToUtc(local, h, min, ev.dtStart.tzid);
      startAt = new Date(base.getTime() + sec * 1000);
    }

    if (exdateTimes.has(startAt.getTime())) continue;
    const endAt = new Date(startAt.getTime() + durationMs);
    // Keep occurrences that overlap [windowStart, windowEnd]
    if (endAt < windowStart || startAt > windowEnd) continue;

    results.push({
      startAt,
      endAt,
      recurrenceKey: startAt.toISOString(),
    });
  }

  return results;
}

export function parseIcs(icsText: string, options: ParseIcsOptions = {}): ParsedIcsFeed {
  if (!icsText.includes("BEGIN:VCALENDAR")) {
    throw new Error("Invalid ICS feed: missing BEGIN:VCALENDAR");
  }

  const lines = unfoldLines(icsText);
  let calendarName: string | null = null;
  let calendarTimezone: string | null = null;

  // First pass: capture calendar-level headers before parsing VEVENT dates.
  let depth = 0;
  let inVEvent = false;
  const rawBlocks: RawProp[][] = [];
  let currentBlock: RawProp[] | null = null;

  for (const line of lines) {
    const prop = parsePropertyLine(line);
    if (!prop) continue;

    if (prop.name === "BEGIN") {
      const comp = prop.value.trim().toUpperCase();
      if (comp === "VEVENT") {
        inVEvent = true;
        currentBlock = [];
      } else if (comp !== "VCALENDAR") {
        depth++;
      }
      continue;
    }

    if (prop.name === "END") {
      const comp = prop.value.trim().toUpperCase();
      if (comp === "VEVENT" && currentBlock) {
        rawBlocks.push(currentBlock);
        currentBlock = null;
        inVEvent = false;
      } else if (comp !== "VCALENDAR" && depth > 0) {
        depth--;
      }
      continue;
    }

    if (inVEvent && currentBlock && depth === 0) {
      currentBlock.push(prop);
    } else if (!inVEvent && depth === 0) {
      if (prop.name === "X-WR-CALNAME") calendarName = unescapeText(prop.value);
      if (prop.name === "X-WR-TIMEZONE") calendarTimezone = prop.value.trim();
    }
  }

  const fallbackTz = resolveTimezone(
    calendarTimezone ?? undefined,
    options.defaultTimezone ?? "America/Chicago",
  );
  const windowStart = options.windowStart ?? new Date();
  const windowDays = options.windowDays ?? 90;
  const windowEnd = new Date(windowStart.getTime() + windowDays * 24 * 3600_000);

  // Parse each VEVENT block into a structured RawVEvent.
  const parsedVEvents: RawVEvent[] = [];
  for (let idx = 0; idx < rawBlocks.length; idx++) {
    const props = rawBlocks[idx]!;
    let uid = "";
    let summary = "Untitled Event";
    let description: string | null = null;
    let location: string | null = null;
    let url: string | undefined;
    const categories: string[] = [];
    let dtStart: ParsedDateValue | null = null;
    let dtEnd: ParsedDateValue | null = null;
    let durationMs: number | null = null;
    let rrule: string | undefined;
    const exdates: Date[] = [];
    let recurrenceId: ParsedDateValue | null = null;
    let status: ParsedEventStatus = "scheduled";

    for (const p of props) {
      switch (p.name) {
        case "UID":
          uid = p.value.trim();
          break;
        case "SUMMARY":
          summary = unescapeText(p.value).trim() || "Untitled Event";
          break;
        case "DESCRIPTION":
          description = unescapeText(p.value).trim() || null;
          break;
        case "LOCATION":
          location = unescapeText(p.value).trim() || null;
          break;
        case "URL":
          url = p.value.trim();
          break;
        case "CATEGORIES":
          categories.push(...p.value.split(",").map((c) => unescapeText(c).trim()));
          break;
        case "DTSTART":
          dtStart = parseIcsDate(p.value, p.params, fallbackTz);
          break;
        case "DTEND":
          dtEnd = parseIcsDate(p.value, p.params, fallbackTz);
          break;
        case "DURATION":
          durationMs = parseDurationMs(p.value);
          break;
        case "RRULE":
          rrule = p.value.trim();
          break;
        case "EXDATE":
          for (const part of p.value.split(",")) {
            const d = parseIcsDate(part, p.params, fallbackTz);
            if (d) exdates.push(d.utc);
          }
          break;
        case "RECURRENCE-ID":
          recurrenceId = parseIcsDate(p.value, p.params, fallbackTz);
          break;
        case "STATUS":
          status = parseStatus(p.value);
          break;
      }
    }

    if (!dtStart) continue;
    if (!uid) uid = `generated-${idx}-${dtStart.utc.toISOString()}`;

    parsedVEvents.push({
      uid,
      summary,
      description,
      location,
      url,
      categories,
      dtStart,
      dtEnd,
      durationMs,
      rrule,
      exdates,
      recurrenceId,
      status,
    });
  }

  // Index RECURRENCE-ID overrides by `${uid}::${recurrenceIdUtcIso}`.
  const overrides = new Map<string, RawVEvent>();
  for (const ev of parsedVEvents) {
    if (ev.recurrenceId) {
      overrides.set(`${ev.uid}::${ev.recurrenceId.utc.toISOString()}`, ev);
    }
  }

  const out = new Map<string, ParsedIcsEvent>();

  const toEvent = (
    ev: RawVEvent,
    externalUid: string,
    startAt: Date,
    endAt: Date,
    isRecurring: boolean,
  ): ParsedIcsEvent => {
    const desc = buildDescription(ev.description, ev.location);
    return {
      externalUid,
      title: ev.summary,
      description: desc,
      startAt,
      endAt: endAt < startAt ? startAt : endAt,
      isAllDay: ev.dtStart.isAllDay,
      sourceUrl: extractUrl(ev.url, ev.description),
      eventType: inferEventType(ev.summary, desc, ev.categories, isRecurring, options.sourceType),
      status: ev.status,
    };
  };

  for (const ev of parsedVEvents) {
    // Skip standalone overrides here — they're applied during recurrence expansion
    // (or emitted below if their master wasn't in the feed).
    if (ev.recurrenceId) continue;

    if (ev.rrule) {
      const occurrences = expandRecurrence(ev, windowStart, windowEnd);
      for (const occ of occurrences) {
        const externalUid = `${ev.uid}::${occ.recurrenceKey}`;
        const override = overrides.get(externalUid);
        if (override) {
          const ovEnd =
            override.dtEnd?.utc ??
            (override.durationMs !== null
              ? new Date(override.dtStart.utc.getTime() + override.durationMs)
              : new Date(
                  override.dtStart.utc.getTime() + (occ.endAt.getTime() - occ.startAt.getTime()),
                ));
          out.set(externalUid, toEvent(override, externalUid, override.dtStart.utc, ovEnd, true));
          overrides.delete(externalUid);
        } else {
          out.set(externalUid, toEvent(ev, externalUid, occ.startAt, occ.endAt, true));
        }
      }
    } else {
      let endAt: Date;
      if (ev.dtEnd) {
        endAt = ev.dtEnd.utc;
      } else if (ev.durationMs !== null) {
        endAt = new Date(ev.dtStart.utc.getTime() + ev.durationMs);
      } else if (ev.dtStart.isAllDay) {
        endAt = new Date(ev.dtStart.utc.getTime() + 24 * 3600_000);
      } else {
        endAt = ev.dtStart.utc;
      }
      out.set(ev.uid, toEvent(ev, ev.uid, ev.dtStart.utc, endAt, false));
    }
  }

  // Emit any remaining RECURRENCE-ID overrides whose master wasn't expanded in window.
  for (const [externalUid, override] of overrides) {
    const endAt =
      override.dtEnd?.utc ??
      (override.durationMs !== null
        ? new Date(override.dtStart.utc.getTime() + override.durationMs)
        : override.dtStart.utc);
    if (endAt >= windowStart && override.dtStart.utc <= windowEnd) {
      out.set(externalUid, toEvent(override, externalUid, override.dtStart.utc, endAt, true));
    }
  }

  return {
    calendarName,
    calendarTimezone: calendarTimezone ? resolveTimezone(calendarTimezone, fallbackTz) : null,
    events: [...out.values()].sort((a, b) => a.startAt.getTime() - b.startAt.getTime()),
  };
}
