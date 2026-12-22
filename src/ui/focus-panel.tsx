"use client";

import { useState } from "react";
import type { EventOrigin } from "@/organization/origin";
import type { ProposedResolution } from "@/db/schema";

export type SerializedFocusItem = {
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

export type SerializedConflict = {
  id: string;
  type: "hard_overlap" | "tight_buffer" | "workload_cluster";
  severity: "low" | "medium" | "high";
  state: "open" | "resolved" | "dismissed";
  proposedResolutions: ProposedResolution[];
  eventA: { id: string; title: string; startAt: string; endAt: string } | null;
  eventB: { id: string; title: string; startAt: string; endAt: string } | null;
};

export type SerializedFocus = {
  timezone: string;
  generatedAt: string;
  dueNext: SerializedFocusItem[];
  openConflicts: SerializedConflict[];
  todaysFocus: SerializedFocusItem[];
};

function fmt(iso: string, tz: string) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function FocusPanel({ initialFocus }: { initialFocus: SerializedFocus }) {
  const [focus, setFocus] = useState<SerializedFocus>(initialFocus);
  const [modalItem, setModalItem] = useState<SerializedFocusItem | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function reloadFocus() {
    const res = await fetch("/api/dashboard/focus");
    if (res.ok) setFocus((await res.json()) as SerializedFocus);
  }

  async function markComplete(id: string) {
    setBusyId(id);
    try {
      const res = await fetch(`/api/events/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      if (res.ok) await reloadFocus();
    } finally {
      setBusyId(null);
    }
  }

  async function applyResolution(conflictId: string, resolutionId: string) {
    setBusyId(conflictId);
    try {
      const res = await fetch(`/api/conflicts/${conflictId}/apply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resolutionId }),
      });
      if (res.ok) await reloadFocus();
    } finally {
      setBusyId(null);
    }
  }

  async function dismissConflict(conflictId: string) {
    setBusyId(conflictId);
    try {
      const res = await fetch(`/api/conflicts/${conflictId}/dismiss`, { method: "POST" });
      if (res.ok) await reloadFocus();
    } finally {
      setBusyId(null);
    }
  }

  const renderOriginAction = (item: SerializedFocusItem) => {
    if (item.origin.kind === "external_link" && item.origin.verifiedUrl) {
      return (
        <a
          href={item.origin.verifiedUrl}
          target="_blank"
          rel="noreferrer"
          className="text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          {item.title} ↗
        </a>
      );
    }
    return (
      <button
        type="button"
        onClick={() => setModalItem(item)}
        className="text-left text-sm font-medium hover:underline"
      >
        {item.title}
      </button>
    );
  };

  return (
    <div className="space-y-6">
      {/* Open Conflicts */}
      {focus.openConflicts.length > 0 && (
        <section className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/60 p-5 dark:border-amber-800 dark:bg-amber-950/30">
          <h2 className="text-base font-semibold">Open Conflicts ({focus.openConflicts.length})</h2>
          <ul className="space-y-3">
            {focus.openConflicts.map((c) => (
              <li
                key={c.id}
                className="space-y-2 rounded-lg border border-amber-200 bg-white p-4 dark:border-amber-900 dark:bg-zinc-900"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm font-medium">
                    <span className="mr-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs uppercase text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                      {c.type.replace("_", " ")} · {c.severity}
                    </span>
                    {c.eventA?.title ?? "Event"}
                    {c.eventB ? ` ↔ ${c.eventB.title}` : ""}
                  </div>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => dismissConflict(c.id)}
                    className="rounded border px-2.5 py-1 text-xs text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                  >
                    Dismiss
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {c.proposedResolutions.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      disabled={busyId === c.id}
                      onClick={() => applyResolution(c.id, r.id)}
                      className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Due Next & Today's Focus */}
      <div className="grid gap-6 md:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Due Next</h2>
            <span className="text-xs text-zinc-500">Ranked by priority</span>
          </div>
          {focus.dueNext.length === 0 ? (
            <p className="text-sm text-zinc-500">Nothing upcoming — all caught up.</p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {focus.dueNext.slice(0, 8).map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-2 py-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                        P{item.priorityScore}
                      </span>
                      {renderOriginAction(item)}
                    </div>
                    <p className="text-xs text-zinc-500">
                      {item.eventType} · {fmt(item.startAt, focus.timezone)} ·{" "}
                      {item.origin.sourceName}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => markComplete(item.id)}
                    className="shrink-0 rounded border border-zinc-300 px-2 py-1 text-xs dark:border-zinc-700"
                  >
                    Done
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Today&apos;s Focus</h2>
            <span className="text-xs text-zinc-500">{focus.timezone}</span>
          </div>
          {focus.todaysFocus.length === 0 ? (
            <p className="text-sm text-zinc-500">No scheduled events remaining today.</p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {focus.todaysFocus.map((item) => (
                <li key={item.id} className="space-y-0.5 py-2.5">
                  <div className="flex items-center gap-2">
                    {renderOriginAction(item)}
                    <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {item.eventType}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-500">
                    {fmt(item.startAt, focus.timezone)} – {fmt(item.endAt, focus.timezone)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Fallback Origin Detail Modal */}
      {modalItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setModalItem(null)}
        >
          <div
            className="w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-6 shadow-lg dark:border-zinc-800 dark:bg-zinc-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <h3 className="text-lg font-semibold">{modalItem.title}</h3>
              <button
                type="button"
                onClick={() => setModalItem(null)}
                className="rounded border px-2 py-0.5 text-xs"
              >
                Close
              </button>
            </div>
            <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-sm">
              <dt className="text-zinc-500">Source</dt>
              <dd>{modalItem.origin.sourceName}</dd>
              <dt className="text-zinc-500">Type</dt>
              <dd>{modalItem.eventType}</dd>
              <dt className="text-zinc-500">Priority</dt>
              <dd>{modalItem.priorityScore}/100</dd>
              <dt className="text-zinc-500">When</dt>
              <dd>
                {fmt(modalItem.startAt, focus.timezone)} – {fmt(modalItem.endAt, focus.timezone)}
              </dd>
              {modalItem.description && (
                <>
                  <dt className="text-zinc-500">Details</dt>
                  <dd className="whitespace-pre-wrap">{modalItem.description}</dd>
                </>
              )}
              {modalItem.origin.externalUid && (
                <>
                  <dt className="text-zinc-500">Origin ID</dt>
                  <dd className="truncate font-mono text-xs">{modalItem.origin.externalUid}</dd>
                </>
              )}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
