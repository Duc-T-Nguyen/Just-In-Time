"use client";

import { useMemo, useState } from "react";
import { EVENT_TYPE_STYLES, formatTimeOnly, type ClientEvent } from "./types";

type CalendarMode = "day" | "week" | "month";

function dateKeyInZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value ?? "2026";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}

function addLocalDays(base: Date, days: number): Date {
  return new Date(base.getTime() + days * 24 * 3600_000);
}

function startOfWeek(base: Date): Date {
  const d = new Date(base);
  const day = d.getDay(); // 0=Sun
  return addLocalDays(d, -day);
}

function buildMonthCells(anchor: Date): Date[] {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1, 12, 0, 0);
  const gridStart = startOfWeek(first);
  return Array.from({ length: 35 }, (_, i) => addLocalDays(gridStart, i));
}

function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function CalendarView({
  events,
  timezone,
  onRefreshAll,
}: {
  events: ClientEvent[];
  timezone: string;
  onRefreshAll: () => Promise<void>;
}) {
  const [mode, setMode] = useState<CalendarMode>("week");
  const [anchor, setAnchor] = useState<Date>(() => new Date());
  const [selectedEvent, setSelectedEvent] = useState<ClientEvent | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  // Quick-add form
  const [title, setTitle] = useState("");
  const [eventType, setEventType] = useState<ClientEvent["eventType"]>("personal");
  const [startLocal, setStartLocal] = useState(() =>
    toDatetimeLocal(new Date(Date.now() + 3600_000)),
  );
  const [endLocal, setEndLocal] = useState(() => toDatetimeLocal(new Date(Date.now() + 7200_000)));
  const [formError, setFormError] = useState<string | null>(null);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, ClientEvent[]>();
    for (const ev of events) {
      if (ev.status === "cancelled") continue;
      const key = dateKeyInZone(new Date(ev.startAt), timezone);
      const list = map.get(key) ?? [];
      list.push(ev);
      map.set(key, list);
    }
    return map;
  }, [events, timezone]);

  const visibleDays = useMemo(() => {
    if (mode === "day") return [anchor];
    if (mode === "week") {
      const start = startOfWeek(anchor);
      return Array.from({ length: 7 }, (_, i) => addLocalDays(start, i));
    }
    return buildMonthCells(anchor);
  }, [anchor, mode]);

  const stepAnchor = (dir: -1 | 1) => {
    if (mode === "day") setAnchor((d) => addLocalDays(d, dir));
    else if (mode === "week") setAnchor((d) => addLocalDays(d, dir * 7));
    else setAnchor((d) => new Date(d.getFullYear(), d.getMonth() + dir, 1, 12, 0, 0));
  };

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const res = await fetch("/api/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: title.trim(),
        eventType,
        startAt: new Date(startLocal).toISOString(),
        endAt: new Date(endLocal).toISOString(),
      }),
    });
    if (!res.ok) {
      const d = (await res.json()) as { message?: string; error?: string };
      setFormError(d.message ?? d.error ?? "Failed to create event");
      return;
    }
    setTitle("");
    setShowAdd(false);
    await onRefreshAll();
  }

  async function handleToggleComplete(ev: ClientEvent) {
    await fetch(`/api/events/${ev.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status: ev.status === "completed" ? "scheduled" : "completed" }),
    });
    setSelectedEvent(null);
    await onRefreshAll();
  }

  async function handleDelete(id: string) {
    await fetch(`/api/events/${id}`, { method: "DELETE" });
    setSelectedEvent(null);
    await onRefreshAll();
  }

  const todayKey = dateKeyInZone(new Date(), timezone);
  const headerLabel = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    month: "long",
    year: "numeric",
    ...(mode === "day" ? { day: "numeric", weekday: "short" } : {}),
  }).format(anchor);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => stepAnchor(-1)}
            className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium dark:border-zinc-700"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setAnchor(new Date())}
            className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium dark:border-zinc-700"
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => stepAnchor(1)}
            className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium dark:border-zinc-700"
          >
            Next
          </button>
          <h2 className="ml-2 text-base font-semibold">{headerLabel}</h2>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-zinc-300 p-0.5 text-xs dark:border-zinc-700">
            {(["day", "week", "month"] as CalendarMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`rounded px-2.5 py-1 capitalize ${
                  mode === m
                    ? "bg-zinc-900 font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                    : "text-zinc-600 dark:text-zinc-400"
                }`}
              >
                {m}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => setShowAdd((v) => !v)}
            className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            + Add Event
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-2 text-xs">
        {(Object.keys(EVENT_TYPE_STYLES) as ClientEvent["eventType"][]).map((t) => (
          <span
            key={t}
            className={`rounded-full px-2.5 py-0.5 font-medium ${EVENT_TYPE_STYLES[t].pill}`}
          >
            {EVENT_TYPE_STYLES[t].label}
          </span>
        ))}
      </div>

      {/* Inline Quick Add */}
      {showAdd && (
        <form
          onSubmit={handleCreate}
          className="grid gap-3 rounded-xl border border-zinc-200 bg-white p-4 sm:grid-cols-2 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <input
            required
            placeholder="Event title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <select
            value={eventType}
            onChange={(e) => setEventType(e.target.value as ClientEvent["eventType"])}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          >
            <option value="personal">Personal</option>
            <option value="study_session">Study Session</option>
            <option value="assignment">Assignment</option>
            <option value="exam">Exam</option>
            <option value="class">Class</option>
          </select>
          <input
            type="datetime-local"
            required
            value={startLocal}
            onChange={(e) => setStartLocal(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <input
            type="datetime-local"
            required
            value={endLocal}
            onChange={(e) => setEndLocal(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          {formError && <p className="text-xs text-red-600 sm:col-span-2">{formError}</p>}
          <div className="flex gap-2 sm:col-span-2">
            <button
              type="submit"
              className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
            >
              Save Event
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-md border px-3 py-1.5 text-xs"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Grid */}
      <div
        className={`grid gap-2 ${
          mode === "day"
            ? "grid-cols-1"
            : mode === "week"
              ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-7"
              : "grid-cols-2 sm:grid-cols-4 lg:grid-cols-7"
        }`}
      >
        {visibleDays.map((day) => {
          const key = dateKeyInZone(day, timezone);
          const dayEvents = eventsByDay.get(key) ?? [];
          const isToday = key === todayKey;
          const dayLabel = new Intl.DateTimeFormat("en-US", {
            timeZone: timezone,
            weekday: "short",
            month: "short",
            day: "numeric",
          }).format(day);

          return (
            <div
              key={key}
              className={`min-h-[120px] rounded-xl border p-2.5 ${
                isToday
                  ? "border-zinc-900 bg-white dark:border-zinc-200 dark:bg-zinc-900"
                  : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
              }`}
            >
              <div className="mb-2 flex items-center justify-between">
                <span
                  className={`text-xs font-semibold ${isToday ? "text-blue-600 dark:text-blue-400" : "text-zinc-500"}`}
                >
                  {dayLabel}
                </span>
                {dayEvents.length > 0 && (
                  <span className="text-[10px] text-zinc-400">{dayEvents.length}</span>
                )}
              </div>
              <ul className="space-y-1.5">
                {dayEvents.map((ev) => (
                  <li key={ev.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedEvent(ev)}
                      className={`w-full rounded border-l-4 px-2 py-1 text-left text-xs transition hover:opacity-85 ${EVENT_TYPE_STYLES[ev.eventType].card} ${
                        ev.status === "completed" ? "line-through opacity-60" : ""
                      }`}
                    >
                      <p className="truncate font-medium">{ev.title}</p>
                      <p className="text-[10px] text-zinc-500">
                        {ev.isAllDay ? "All day" : formatTimeOnly(ev.startAt, timezone)} ·{" "}
                        {ev.sourceName ?? "Manual"}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      {/* Event detail modal */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold">{selectedEvent.title}</h3>
                <p className="text-xs text-zinc-500">
                  {EVENT_TYPE_STYLES[selectedEvent.eventType].label} ·{" "}
                  {selectedEvent.sourceName ?? "Manual"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="rounded border px-2 py-0.5 text-xs"
              >
                Close
              </button>
            </div>
            {selectedEvent.description && (
              <p className="whitespace-pre-wrap text-sm text-zinc-600 dark:text-zinc-300">
                {selectedEvent.description}
              </p>
            )}
            {selectedEvent.sourceUrl && (
              <a
                href={selectedEvent.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-block text-xs font-medium text-blue-600 underline dark:text-blue-400"
              >
                Open origin link ↗
              </a>
            )}
            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => handleToggleComplete(selectedEvent)}
                className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium dark:border-zinc-700"
              >
                {selectedEvent.status === "completed" ? "Reopen" : "Mark Complete"}
              </button>
              <button
                type="button"
                onClick={() => handleDelete(selectedEvent.id)}
                className="rounded-md border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 dark:border-red-900 dark:text-red-400"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
