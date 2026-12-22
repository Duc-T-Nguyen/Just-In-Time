"use client";

import { useState } from "react";
import {
  EVENT_TYPE_STYLES,
  formatShortDateTime,
  type ClientActivityItem,
  type ClientFocus,
  type ClientFocusItem,
} from "./types";

function describeActivity(item: ClientActivityItem): string {
  const p = item.payload;
  switch (item.category) {
    case "sync":
      return p.status === "error"
        ? `Feed sync error (${String(p.sourceName ?? "Feed")}): ${String(p.error ?? "failed")}`
        : `Synced ${String(p.eventsUpserted ?? 0)} event(s) from ${String(p.sourceName ?? "feed")}`;
    case "conflict":
      return `Conflict detected: ${String(p.title ?? p.type ?? "schedule overlap")}`;
    case "deadline":
      return `Approaching deadline: ${String(p.title ?? "task")}`;
    case "study_invite":
      return `Study invite for ${String(p.groupName ?? "a study group")}`;
    case "study_proposal":
      if (p.eventKind === "new_study_group") {
        return `${String(p.actorDisplayName ?? "A peer")} created study group "${String(p.groupName ?? "")}"`;
      }
      if (p.eventKind === "active_study_proposal") {
        return `${String(p.actorDisplayName ?? "A peer")} opened a study proposal in "${String(p.groupName ?? "")}"`;
      }
      return `Study session confirmed for ${String(p.groupName ?? "study group")}`;
    case "connection":
      return p.status === "accepted"
        ? "Connection request accepted"
        : `New connection request from ${String(p.fromName ?? p.fromHandle ?? "a peer")}`;
    default:
      return String(p.title ?? item.category);
  }
}

export function HomeView({
  focus,
  activity,
  onRefreshAll,
}: {
  focus: ClientFocus;
  activity: ClientActivityItem[];
  onRefreshAll: () => Promise<void>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [modalItem, setModalItem] = useState<ClientFocusItem | null>(null);

  async function applyResolution(conflictId: string, resolutionId: string) {
    setError(null);
    setBusyId(conflictId);
    try {
      const res = await fetch(`/api/conflicts/${conflictId}/apply`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ resolutionId }),
      });
      if (!res.ok) {
        const d = (await res.json()) as { message?: string; error?: string };
        setError(d.message ?? d.error ?? "Failed to apply resolution");
        return;
      }
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  async function dismissConflict(conflictId: string) {
    setError(null);
    setBusyId(conflictId);
    try {
      const res = await fetch(`/api/conflicts/${conflictId}/dismiss`, { method: "POST" });
      if (!res.ok) {
        setError("Failed to dismiss conflict");
        return;
      }
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  async function markComplete(eventId: string) {
    setError(null);
    setBusyId(eventId);
    try {
      const res = await fetch(`/api/events/${eventId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "completed" }),
      });
      if (!res.ok) {
        setError("Failed to mark event complete");
        return;
      }
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  const renderOriginLink = (item: ClientFocusItem) => {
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
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs text-zinc-500">Open Conflicts</p>
          <p className="mt-1 text-2xl font-semibold text-amber-600 dark:text-amber-400">
            {focus.openConflicts.length}
          </p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs text-zinc-500">Due Next</p>
          <p className="mt-1 text-2xl font-semibold">{focus.dueNext.length}</p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs text-zinc-500">Today&apos;s Focus</p>
          <p className="mt-1 text-2xl font-semibold">{focus.todaysFocus.length}</p>
        </div>
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-xs text-zinc-500">Recent Activity</p>
          <p className="mt-1 text-2xl font-semibold">{activity.length}</p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Open Conflicts Panel */}
      <section className="space-y-3 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold">Open Conflicts</h2>
          <span className="text-xs text-zinc-500">Nothing changes until you apply</span>
        </div>
        {focus.openConflicts.length === 0 ? (
          <p className="rounded-lg border border-dashed border-zinc-200 p-4 text-sm text-zinc-500 dark:border-zinc-800">
            No open conflicts detected. Your schedule is clear.
          </p>
        ) : (
          <ul className="space-y-3">
            {focus.openConflicts.map((c) => (
              <li
                key={c.id}
                className="space-y-2.5 rounded-lg border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900/60 dark:bg-amber-950/20"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold uppercase text-amber-900 dark:bg-amber-900/60 dark:text-amber-200">
                        {c.type.replace("_", " ")} · {c.severity}
                      </span>
                      <span className="text-sm font-medium">
                        {c.eventA?.title ?? "Event"}
                        {c.eventB ? ` ↔ ${c.eventB.title}` : ""}
                      </span>
                    </div>
                    {c.eventA && (
                      <p className="text-xs text-zinc-500">
                        {formatShortDateTime(c.eventA.startAt, focus.timezone)} –{" "}
                        {formatShortDateTime(c.eventA.endAt, focus.timezone)}
                        {c.eventB
                          ? ` · vs ${formatShortDateTime(c.eventB.startAt, focus.timezone)}`
                          : ""}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={busyId === c.id}
                    onClick={() => dismissConflict(c.id)}
                    className="rounded-md border border-zinc-300 bg-white px-2.5 py-1 text-xs font-medium text-zinc-700 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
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
                      className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                    >
                      Apply: {r.label}
                    </button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Due Next & Unified Activity Stream */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-3 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">Due Next</h2>
            <span className="text-xs text-zinc-500">Ranked by urgency &amp; type</span>
          </div>
          {focus.dueNext.length === 0 ? (
            <p className="text-sm text-zinc-500">All caught up — no upcoming obligations.</p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {focus.dueNext.slice(0, 10).map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 py-2.5">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-zinc-900 px-1.5 py-0.5 text-[11px] font-semibold text-white dark:bg-zinc-100 dark:text-zinc-900">
                        P{item.priorityScore}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${EVENT_TYPE_STYLES[item.eventType].pill}`}
                      >
                        {EVENT_TYPE_STYLES[item.eventType].label}
                      </span>
                      {renderOriginLink(item)}
                    </div>
                    <p className="text-xs text-zinc-500">
                      {formatShortDateTime(item.startAt, focus.timezone)} · {item.origin.sourceName}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => markComplete(item.id)}
                    className="shrink-0 rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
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
            <h2 className="text-base font-semibold">Activity Stream</h2>
            <span className="text-xs text-zinc-500">Live updates</span>
          </div>
          {activity.length === 0 ? (
            <p className="text-sm text-zinc-500">No activity recorded yet.</p>
          ) : (
            <ul className="max-h-[420px] divide-y divide-zinc-200 overflow-y-auto dark:divide-zinc-800">
              {activity.slice(0, 25).map((item) => (
                <li key={item.id} className="space-y-0.5 py-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[11px] font-medium uppercase text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      {item.category.replace("_", " ")}
                    </span>
                    <span className="text-[11px] text-zinc-400">
                      {formatShortDateTime(item.createdAt, focus.timezone)}
                    </span>
                  </div>
                  <p className="text-sm">{describeActivity(item)}</p>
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
            className="w-full max-w-md space-y-4 rounded-xl border border-zinc-200 bg-white p-6 shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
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
              <dd>{EVENT_TYPE_STYLES[modalItem.eventType].label}</dd>
              <dt className="text-zinc-500">Priority</dt>
              <dd>{modalItem.priorityScore}/100</dd>
              <dt className="text-zinc-500">When</dt>
              <dd>
                {formatShortDateTime(modalItem.startAt, focus.timezone)} –{" "}
                {formatShortDateTime(modalItem.endAt, focus.timezone)}
              </dd>
              {modalItem.description && (
                <>
                  <dt className="text-zinc-500">Details</dt>
                  <dd className="whitespace-pre-wrap">{modalItem.description}</dd>
                </>
              )}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
