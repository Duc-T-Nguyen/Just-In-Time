import type { PrivacySettings, ProposedResolution, TimeWindow } from "@/db/schema";
import type { EventOrigin } from "@/organization/origin";

export type ClientUser = {
  id: string;
  email: string;
  displayName: string;
  handle: string;
  university: string | null;
  timezone: string;
  avatarUrl: string | null;
  privacySettings: PrivacySettings;
};

export type ClientFocusItem = {
  id: string;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  eventType: "exam" | "assignment" | "class" | "study_session" | "personal";
  status: "scheduled" | "completed" | "cancelled";
  priorityScore: number;
  priorityOverride: number | null;
  sourceUrl: string | null;
  origin: EventOrigin;
};

export type ClientConflict = {
  id: string;
  type: "hard_overlap" | "tight_buffer" | "workload_cluster";
  severity: "low" | "medium" | "high";
  state: "open" | "resolved" | "dismissed";
  proposedResolutions: ProposedResolution[];
  eventA: { id: string; title: string; startAt: string; endAt: string } | null;
  eventB: { id: string; title: string; startAt: string; endAt: string } | null;
};

export type ClientFocus = {
  timezone: string;
  generatedAt: string;
  dueNext: ClientFocusItem[];
  openConflicts: ClientConflict[];
  todaysFocus: ClientFocusItem[];
};

export type ClientActivityItem = {
  id: string;
  category:
    | "sync"
    | "conflict"
    | "deadline"
    | "study_invite"
    | "study_proposal"
    | "connection"
    | "message"
    | "system";
  actorId: string | null;
  payload: Record<string, unknown>;
  isRead: boolean;
  createdAt: string;
};

export type ClientEvent = {
  id: string;
  sourceId: string | null;
  sourceName: string | null;
  title: string;
  description: string | null;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  sourceUrl: string | null;
  eventType: "exam" | "assignment" | "class" | "study_session" | "personal";
  priorityScore: number;
  priorityOverride: number | null;
  status: "scheduled" | "completed" | "cancelled";
};

export type ClientSource = {
  id: string;
  type: "lms_ics" | "ical" | "manual";
  name: string | null;
  feedUrl: string | null;
  lastSyncedAt: string | null;
  syncStatus: "pending" | "syncing" | "ok" | "error";
  lastError: string | null;
  eventCount: number;
};

export type ClientConnection = {
  id: string;
  status: "pending" | "accepted" | "declined" | "blocked";
  shareAvailability: boolean;
  direction: "incoming" | "outgoing";
  peer: {
    id: string;
    displayName: string;
    handle: string;
    university: string | null;
    timezone: string;
    avatarUrl: string | null;
  };
};

export type ClientGroup = {
  id: string;
  name: string;
  courseCode: string | null;
  createdBy: string;
  members: Array<{
    userId: string;
    displayName: string;
    handle: string;
    timezone: string;
    role: "owner" | "member";
  }>;
};

export type ClientProposal = {
  id: string;
  groupId: string;
  proposerId: string;
  candidateWindows: TimeWindow[];
  selectedWindow: TimeWindow | null;
  status: "open" | "confirmed" | "cancelled";
  votes: Array<{
    userId: string;
    windowIndex: number;
    decision: "approve" | "veto";
    updatedAt: string;
  }>;
};

export type ClientMessage = {
  id: string;
  senderId: string;
  senderDisplayName: string;
  senderHandle: string;
  recipientId: string | null;
  groupId: string | null;
  body: string;
  createdAt: string;
};

export const EVENT_TYPE_STYLES: Record<
  ClientEvent["eventType"],
  { pill: string; card: string; label: string }
> = {
  exam: {
    pill: "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300",
    card: "border-l-rose-500 bg-rose-50/70 dark:bg-rose-950/30",
    label: "Exam",
  },
  assignment: {
    pill: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
    card: "border-l-amber-500 bg-amber-50/70 dark:bg-amber-950/30",
    label: "Assignment",
  },
  class: {
    pill: "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300",
    card: "border-l-blue-500 bg-blue-50/70 dark:bg-blue-950/30",
    label: "Class",
  },
  study_session: {
    pill: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
    card: "border-l-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30",
    label: "Study Session",
  },
  personal: {
    pill: "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300",
    card: "border-l-violet-500 bg-violet-50/70 dark:bg-violet-950/30",
    label: "Personal",
  },
};

export function formatShortDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatTimeOnly(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}
