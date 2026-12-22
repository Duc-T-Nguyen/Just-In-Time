"use client";

import { useCallback, useState } from "react";

export type SourceItem = {
  id: string;
  type: "lms_ics" | "ical" | "manual";
  name: string | null;
  feedUrl: string | null;
  lastSyncedAt: string | null;
  syncStatus: "pending" | "syncing" | "ok" | "error";
  lastError: string | null;
  eventCount: number;
};

export type EventItem = {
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
  status: "scheduled" | "completed" | "cancelled";
};

function formatInZone(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

function toDatetimeLocalValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

const STATUS_BADGE: Record<SourceItem["syncStatus"], string> = {
  ok: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  error: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300",
  syncing: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  pending: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300",
};

export function IngestionWorkbench({
  timezone,
  initialSources,
  initialEvents,
}: {
  timezone: string;
  initialSources: SourceItem[];
  initialEvents: EventItem[];
}) {
  const [sources, setSources] = useState<SourceItem[]>(initialSources);
  const [events, setEvents] = useState<EventItem[]>(initialEvents);
  const [banner, setBanner] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  // Add-source form
  const [sourceName, setSourceName] = useState("");
  const [feedUrl, setFeedUrl] = useState("");
  const [sourceType, setSourceType] = useState<"lms_ics" | "ical">("lms_ics");

  // Add-event form
  const [title, setTitle] = useState("");
  const [eventType, setEventType] = useState<EventItem["eventType"]>("personal");
  const [startLocal, setStartLocal] = useState(() => {
    const d = new Date(Date.now() + 3600_000);
    d.setMinutes(0, 0, 0);
    return toDatetimeLocalValue(d);
  });
  const [endLocal, setEndLocal] = useState(() => {
    const d = new Date(Date.now() + 7200_000);
    d.setMinutes(0, 0, 0);
    return toDatetimeLocalValue(d);
  });
  const [description, setDescription] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");

  // Inline edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editStart, setEditStart] = useState("");
  const [editEnd, setEditEnd] = useState("");

  const refresh = useCallback(async () => {
    const [sRes, eRes] = await Promise.all([fetch("/api/sources"), fetch("/api/events")]);
    if (sRes.ok) {
      const sData = (await sRes.json()) as { sources: SourceItem[] };
      setSources(sData.sources);
    }
    if (eRes.ok) {
      const eData = (await eRes.json()) as { events: EventItem[] };
      setEvents(eData.events);
    }
  }, []);

  async function handleAddSource(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const res = await fetch("/api/sources", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: sourceType,
        name: sourceName.trim() || undefined,
        feedUrl: feedUrl.trim(),
        syncNow: true,
      }),
    });
    const data = (await res.json()) as {
      error?: string;
      message?: string;
      sync?: { ok: boolean; upsertedCount?: number; error?: string };
    };
    if (!res.ok) {
      setBanner({ kind: "error", text: data.message ?? data.error ?? "Failed to add source" });
      return;
    }
    setSourceName("");
    setFeedUrl("");
    if (data.sync && !data.sync.ok) {
      setBanner({
        kind: "error",
        text: `Source added, but initial sync failed: ${data.sync.error}`,
      });
    } else {
      setBanner({
        kind: "ok",
        text: `Source added (${data.sync?.upsertedCount ?? 0} events synced).`,
      });
    }
    await refresh();
  }

  async function handleSync(id: string) {
    setBanner(null);
    setSyncingId(id);
    try {
      const res = await fetch(`/api/sources/${id}/sync`, { method: "POST" });
      const data = (await res.json()) as {
        ok?: boolean;
        unchanged?: boolean;
        upsertedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        setBanner({
          kind: "error",
          text: `Sync failed (existing events preserved): ${data.error ?? "Unknown error"}`,
        });
      } else if (data.unchanged) {
        setBanner({ kind: "ok", text: "Feed unchanged (304 Not Modified)." });
      } else {
        setBanner({ kind: "ok", text: `Synced ${data.upsertedCount ?? 0} event(s).` });
      }
      await refresh();
    } finally {
      setSyncingId(null);
    }
  }

  async function handleDeleteSource(id: string) {
    setBanner(null);
    const res = await fetch(`/api/sources/${id}`, { method: "DELETE" });
    if (res.ok) {
      setBanner({ kind: "ok", text: "Feed subscription removed." });
      await refresh();
    }
  }

  async function handleAddEvent(e: React.FormEvent) {
    e.preventDefault();
    setBanner(null);
    const res = await fetch("/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        eventType,
        startAt: new Date(startLocal).toISOString(),
        endAt: new Date(endLocal).toISOString(),
        description: description.trim() || null,
        sourceUrl: sourceUrl.trim() || null,
      }),
    });
    const data = (await res.json()) as { error?: string; message?: string };
    if (!res.ok) {
      setBanner({ kind: "error", text: data.message ?? data.error ?? "Failed to create event" });
      return;
    }
    setTitle("");
    setDescription("");
    setSourceUrl("");
    setBanner({ kind: "ok", text: "Manual event created." });
    await refresh();
  }

  async function handleToggleComplete(ev: EventItem) {
    const nextStatus = ev.status === "completed" ? "scheduled" : "completed";
    const res = await fetch(`/api/events/${ev.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    });
    if (res.ok) await refresh();
  }

  function startEditing(ev: EventItem) {
    setEditingId(ev.id);
    setEditTitle(ev.title);
    setEditStart(toDatetimeLocalValue(new Date(ev.startAt)));
    setEditEnd(toDatetimeLocalValue(new Date(ev.endAt)));
  }

  async function handleSaveEdit(id: string) {
    setBanner(null);
    const res = await fetch(`/api/events/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: editTitle.trim(),
        startAt: new Date(editStart).toISOString(),
        endAt: new Date(editEnd).toISOString(),
      }),
    });
    if (!res.ok) {
      const data = (await res.json()) as { message?: string; error?: string };
      setBanner({ kind: "error", text: data.message ?? data.error ?? "Update failed" });
      return;
    }
    setEditingId(null);
    setBanner({ kind: "ok", text: "Event updated." });
    await refresh();
  }

  async function handleDeleteEvent(id: string) {
    const res = await fetch(`/api/events/${id}`, { method: "DELETE" });
    if (res.ok) {
      setBanner({ kind: "ok", text: "Event deleted." });
      await refresh();
    }
  }

  return (
    <div className="space-y-8">
      {banner && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            banner.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
              : "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
          }`}
        >
          {banner.text}
        </div>
      )}

      {/* Calendar Sources */}
      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-lg font-semibold">Calendar Feeds (.ics / UTD eLearning)</h2>

        <form onSubmit={handleAddSource} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto_auto]">
          <input
            placeholder="Label (e.g. UTD eLearning)"
            value={sourceName}
            onChange={(e) => setSourceName(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <input
            type="url"
            required
            placeholder="https://elearning.utdallas.edu/.../learn.ics"
            value={feedUrl}
            onChange={(e) => setFeedUrl(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <select
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value as "lms_ics" | "ical")}
            className="rounded-md border border-zinc-300 px-2.5 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          >
            <option value="lms_ics">LMS (.ics)</option>
            <option value="ical">iCal</option>
          </select>
          <button
            type="submit"
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            Add &amp; Sync
          </button>
        </form>

        {sources.length === 0 ? (
          <p className="text-sm text-zinc-500">No external feeds subscribed yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {sources.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{s.name ?? s.type}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[s.syncStatus]}`}
                    >
                      {s.syncStatus}
                    </span>
                    <span className="text-xs text-zinc-500">{s.eventCount} events</span>
                  </div>
                  {s.feedUrl && <p className="truncate text-xs text-zinc-500">{s.feedUrl}</p>}
                  {s.lastSyncedAt && (
                    <p className="text-xs text-zinc-400">
                      Last synced: {formatInZone(s.lastSyncedAt, timezone)}
                    </p>
                  )}
                  {s.lastError && <p className="text-xs text-red-600">{s.lastError}</p>}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={syncingId === s.id}
                    onClick={() => handleSync(s.id)}
                    className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium disabled:opacity-50 dark:border-zinc-700"
                  >
                    {syncingId === s.id ? "Syncing…" : "Sync now"}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteSource(s.id)}
                    className="rounded-md border border-red-200 px-3 py-1.5 text-xs text-red-700 dark:border-red-900 dark:text-red-400"
                  >
                    Remove
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Manual Event Entry */}
      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <h2 className="text-lg font-semibold">Add Manual Event / Task</h2>
        <form onSubmit={handleAddEvent} className="grid gap-3 sm:grid-cols-2">
          <input
            required
            placeholder="Title (e.g. Study for CS 3345)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <select
            value={eventType}
            onChange={(e) => setEventType(e.target.value as EventItem["eventType"])}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          >
            <option value="personal">Personal</option>
            <option value="assignment">Assignment</option>
            <option value="exam">Exam</option>
            <option value="class">Class</option>
            <option value="study_session">Study Session</option>
          </select>
          <label className="space-y-1 text-xs text-zinc-500">
            Start
            <input
              type="datetime-local"
              required
              value={startLocal}
              onChange={(e) => setStartLocal(e.target.value)}
              className="mt-1 w-full rounded-md border border-zinc-300 px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </label>
          <label className="space-y-1 text-xs text-zinc-500">
            End
            <input
              type="datetime-local"
              required
              value={endLocal}
              onChange={(e) => setEndLocal(e.target.value)}
              className="mt-1 w-full rounded-md border border-zinc-300 px-3 py-2 text-sm text-zinc-900 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </label>
          <input
            placeholder="Description (optional)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <input
            type="url"
            placeholder="Origin URL (optional)"
            value={sourceUrl}
            onChange={(e) => setSourceUrl(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <div className="sm:col-span-2">
            <button
              type="submit"
              className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
            >
              Create Event
            </button>
          </div>
        </form>
      </section>

      {/* Events List */}
      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Events ({events.length})</h2>
          <span className="text-xs text-zinc-500">Shown in {timezone}</span>
        </div>
        {events.length === 0 ? (
          <p className="text-sm text-zinc-500">No events yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
            {events.map((ev) => (
              <li key={ev.id} className="py-3">
                {editingId === ev.id ? (
                  <div className="space-y-2">
                    <input
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="w-full rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <div className="grid gap-2 sm:grid-cols-2">
                      <input
                        type="datetime-local"
                        value={editStart}
                        onChange={(e) => setEditStart(e.target.value)}
                        className="rounded-md border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                      />
                      <input
                        type="datetime-local"
                        value={editEnd}
                        onChange={(e) => setEditEnd(e.target.value)}
                        className="rounded-md border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleSaveEdit(ev.id)}
                        className="rounded-md bg-zinc-900 px-3 py-1 text-xs text-white dark:bg-zinc-100 dark:text-zinc-900"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-md border px-3 py-1 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-sm font-medium ${
                            ev.status === "completed" ? "line-through text-zinc-400" : ""
                          }`}
                        >
                          {ev.title}
                        </span>
                        <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                          {ev.eventType}
                        </span>
                        <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[11px] text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                          {ev.sourceName ?? "Manual"}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-500">
                        {formatInZone(ev.startAt, timezone)} – {formatInZone(ev.endAt, timezone)}
                      </p>
                      {ev.sourceUrl && (
                        <a
                          href={ev.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-xs text-blue-600 underline dark:text-blue-400"
                        >
                          Open origin link
                        </a>
                      )}
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleToggleComplete(ev)}
                        className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs dark:border-zinc-700"
                      >
                        {ev.status === "completed" ? "Reopen" : "Complete"}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditing(ev)}
                        className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs dark:border-zinc-700"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteEvent(ev.id)}
                        className="rounded-md border border-red-200 px-2.5 py-1 text-xs text-red-700 dark:border-red-900 dark:text-red-400"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
