/**
 * Origin link verification & fallback detail metadata for synced and manual items.
 */
import type { CalendarSource, Event } from "@/db/schema";

export type EventOrigin = {
  /** "external_link" when a verified http(s) source_url is available; otherwise "detail_modal". */
  kind: "external_link" | "detail_modal";
  verifiedUrl: string | null;
  sourceName: string | null;
  sourceType: CalendarSource["type"] | null;
  externalUid: string | null;
  feedUrl: string | null;
};

/**
 * Verify that a raw URL is a syntactically valid http:// or https:// URL.
 * Rejects javascript:, data:, relative paths, and malformed strings.
 */
export function verifySourceUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildEventOrigin(
  event: Pick<Event, "sourceUrl" | "externalUid">,
  source: Pick<CalendarSource, "name" | "type" | "feedUrl"> | null,
): EventOrigin {
  const verifiedUrl = verifySourceUrl(event.sourceUrl);
  return {
    kind: verifiedUrl ? "external_link" : "detail_modal",
    verifiedUrl,
    sourceName: source?.name ?? (source?.type ? source.type : "Manual"),
    sourceType: source?.type ?? "manual",
    externalUid: event.externalUid ?? null,
    feedUrl: verifySourceUrl(source?.feedUrl),
  };
}
