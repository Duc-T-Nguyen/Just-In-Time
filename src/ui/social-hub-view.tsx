"use client";

import { useState } from "react";
import type { DmTarget } from "./dm-drawer";
import {
  formatShortDateTime,
  type ClientConnection,
  type ClientGroup,
  type ClientProposal,
} from "./types";

type PeerSearchHit = {
  id: string;
  displayName: string;
  handle: string;
  university: string | null;
  timezone: string;
  courses: string[];
  connection: {
    id: string;
    status: "pending" | "accepted" | "declined";
    direction: "incoming" | "outgoing";
    shareAvailability: boolean;
  } | null;
};

export function SocialHubView({
  currentUserId,
  timezone,
  connections,
  groups,
  proposalsByGroup,
  onOpenDm,
  onRefreshAll,
}: {
  currentUserId: string;
  timezone: string;
  connections: ClientConnection[];
  groups: ClientGroup[];
  proposalsByGroup: Record<string, ClientProposal[]>;
  onOpenDm: (target: DmTarget) => void;
  onRefreshAll: () => Promise<void>;
}) {
  const [banner, setBanner] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Peer search
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<PeerSearchHit[] | null>(null);

  // New study group
  const [groupName, setGroupName] = useState("");
  const [courseCode, setCourseCode] = useState("");
  const [inviteHandle, setInviteHandle] = useState<Record<string, string>>({});

  async function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/peers/search?q=${encodeURIComponent(query.trim())}`);
      if (res.ok) {
        const data = (await res.json()) as { peers: PeerSearchHit[] };
        setSearchResults(data.peers);
      } else {
        setBanner({ kind: "error", text: "Peer search failed." });
      }
    } finally {
      setSearching(false);
    }
  }

  async function sendConnectionRequest(addresseeId: string) {
    setBusyId(addresseeId);
    setBanner(null);
    try {
      const res = await fetch("/api/connections", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ addresseeId, shareAvailability: false }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setBanner({ kind: "error", text: data.message ?? data.error ?? "Request failed" });
        return;
      }
      setBanner({ kind: "ok", text: "Connection request sent." });
      await onRefreshAll();
      if (query.trim()) {
        const sRes = await fetch(`/api/peers/search?q=${encodeURIComponent(query.trim())}`);
        if (sRes.ok) setSearchResults(((await sRes.json()) as { peers: PeerSearchHit[] }).peers);
      }
    } finally {
      setBusyId(null);
    }
  }

  async function updateConn(
    connectionId: string,
    action: "accept" | "decline" | "block" | "toggle_availability",
    shareAvailability?: boolean,
  ) {
    setBusyId(connectionId);
    setBanner(null);
    try {
      const res = await fetch(`/api/connections/${connectionId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, shareAvailability }),
      });
      if (!res.ok) {
        const d = (await res.json()) as { message?: string; error?: string };
        setBanner({ kind: "error", text: d.message ?? d.error ?? "Action failed" });
        return;
      }
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  async function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    if (!groupName.trim()) return;
    setBanner(null);
    const res = await fetch("/api/groups", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: groupName.trim(),
        courseCode: courseCode.trim() || null,
      }),
    });
    if (!res.ok) {
      setBanner({ kind: "error", text: "Failed to create study group." });
      return;
    }
    setGroupName("");
    setCourseCode("");
    setBanner({ kind: "ok", text: "Study group created." });
    await onRefreshAll();
  }

  async function handleInvite(groupId: string) {
    const handle = (inviteHandle[groupId] ?? "").trim();
    if (!handle) return;
    setBusyId(groupId);
    setBanner(null);
    try {
      const res = await fetch(`/api/groups/${groupId}/members`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ handle }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setBanner({ kind: "error", text: data.message ?? data.error ?? "Invite failed" });
        return;
      }
      setInviteHandle((prev) => ({ ...prev, [groupId]: "" }));
      setBanner({ kind: "ok", text: `Invited @${handle} to the study group.` });
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  async function handleGenerateProposal(groupId: string) {
    setBusyId(groupId);
    setBanner(null);
    try {
      const res = await fetch(`/api/groups/${groupId}/proposals`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ durationMinutes: 90, lookaheadDays: 7 }),
      });
      if (!res.ok) {
        setBanner({ kind: "error", text: "Could not generate study proposal." });
        return;
      }
      setBanner({
        kind: "ok",
        text: "Generated top 3 conflict-free study windows using busy/free intervals only.",
      });
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  async function handleVote(proposalId: string, windowIndex: number, decision: "approve" | "veto") {
    setBusyId(proposalId);
    setBanner(null);
    try {
      const res = await fetch(`/api/proposals/${proposalId}/vote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ windowIndex, decision }),
      });
      if (!res.ok) {
        const d = (await res.json()) as { message?: string; error?: string };
        setBanner({ kind: "error", text: d.message ?? d.error ?? "Vote failed" });
        return;
      }
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirm(proposalId: string, windowIndex: number) {
    setBusyId(proposalId);
    setBanner(null);
    try {
      const res = await fetch(`/api/proposals/${proposalId}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ windowIndex }),
      });
      const data = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) {
        setBanner({ kind: "error", text: data.message ?? data.error ?? "Confirm failed" });
        return;
      }
      setBanner({
        kind: "ok",
        text: "Study session confirmed and added to consenting members' calendars.",
      });
      await onRefreshAll();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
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

      {/* Peer Search & Connections */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="text-base font-semibold">Peer Directory &amp; Search</h2>
          <form onSubmit={handleSearch} className="flex gap-2">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search name, @handle, or course (e.g. CS 3345)"
              className="flex-1 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
            />
            <button
              type="submit"
              disabled={searching}
              className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
            >
              {searching ? "…" : "Search"}
            </button>
          </form>

          {searchResults === null ? (
            <p className="text-xs text-zinc-500">
              Find classmates by name, handle, or shared course code.
            </p>
          ) : searchResults.length === 0 ? (
            <p className="text-sm text-zinc-500">No matching peers found.</p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {searchResults.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{p.displayName}</p>
                    <p className="text-xs text-zinc-500">
                      @{p.handle} · {p.timezone}
                      {p.courses.length > 0 ? ` · ${p.courses.join(", ")}` : ""}
                    </p>
                  </div>
                  {p.connection?.status === "accepted" ? (
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      Connected
                    </span>
                  ) : p.connection?.status === "pending" ? (
                    <span className="rounded bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                      Pending
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === p.id}
                      onClick={() => sendConnectionRequest(p.id)}
                      className="rounded-md border border-zinc-300 px-3 py-1 text-xs font-medium dark:border-zinc-700"
                    >
                      Connect
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
          <h2 className="text-base font-semibold">Connections ({connections.length})</h2>
          {connections.length === 0 ? (
            <p className="text-sm text-zinc-500">No connections yet.</p>
          ) : (
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {connections.map((c) => (
                <li key={c.id} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium">{c.peer.displayName}</p>
                      <p className="text-xs text-zinc-500">
                        @{c.peer.handle} · {c.status}
                        {c.status === "pending" ? ` (${c.direction})` : ""}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {c.status === "pending" && c.direction === "incoming" && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => updateConn(c.id, "accept")}
                            className="rounded-md bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => updateConn(c.id, "decline")}
                            className="rounded-md border px-2.5 py-1 text-xs"
                          >
                            Decline
                          </button>
                        </>
                      )}
                      {c.status === "accepted" && (
                        <>
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() =>
                              updateConn(c.id, "toggle_availability", !c.shareAvailability)
                            }
                            className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                              c.shareAvailability
                                ? "border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                                : "border-zinc-300 text-zinc-600 dark:border-zinc-700 dark:text-zinc-300"
                            }`}
                          >
                            {c.shareAvailability ? "Sharing Busy/Free" : "Share Availability"}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onOpenDm({
                                kind: "peer",
                                id: c.peer.id,
                                title: c.peer.displayName,
                                subtitle: `@${c.peer.handle} · Direct Message`,
                              })
                            }
                            className="rounded-md bg-zinc-900 px-2.5 py-1 text-xs font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
                          >
                            Message
                          </button>
                          <button
                            type="button"
                            disabled={busyId === c.id}
                            onClick={() => updateConn(c.id, "block")}
                            className="rounded-md border border-red-200 px-2 py-1 text-xs text-red-700 dark:border-red-900 dark:text-red-400"
                          >
                            Block
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Study Groups & Proposals */}
      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-5 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Study Groups &amp; Automated Scheduling</h2>
          <span className="text-xs text-zinc-500">
            Busy/free intervals only · Explicit confirmation required
          </span>
        </div>

        <form onSubmit={handleCreateGroup} className="grid gap-2 sm:grid-cols-[2fr_1fr_auto]">
          <input
            required
            placeholder="New study group name"
            value={groupName}
            onChange={(e) => setGroupName(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <input
            placeholder="Course code (e.g. CS 3345)"
            value={courseCode}
            onChange={(e) => setCourseCode(e.target.value)}
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <button
            type="submit"
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
          >
            Create Group
          </button>
        </form>

        {groups.length === 0 ? (
          <p className="text-sm text-zinc-500">You aren&apos;t in any study groups yet.</p>
        ) : (
          <div className="space-y-4">
            {groups.map((g) => {
              const groupProposals = proposalsByGroup[g.id] ?? [];
              return (
                <div
                  key={g.id}
                  className="space-y-3 rounded-xl border border-zinc-200 p-4 dark:border-zinc-800"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">
                        {g.name}
                        {g.courseCode ? (
                          <span className="ml-2 rounded bg-zinc-100 px-1.5 py-0.5 text-xs font-normal text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                            {g.courseCode}
                          </span>
                        ) : null}
                      </h3>
                      <p className="text-xs text-zinc-500">
                        Members: {g.members.map((m) => `@${m.handle}`).join(", ")}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          onOpenDm({
                            kind: "group",
                            id: g.id,
                            title: g.name,
                            subtitle: `${g.members.length} members · Group Chat`,
                          })
                        }
                        className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium dark:border-zinc-700"
                      >
                        Group Chat
                      </button>
                      <button
                        type="button"
                        disabled={busyId === g.id}
                        onClick={() => handleGenerateProposal(g.id)}
                        className="rounded-md bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
                      >
                        Propose Study Times
                      </button>
                    </div>
                  </div>

                  {/* Invite by handle */}
                  <div className="flex gap-2">
                    <input
                      placeholder="Invite peer by @handle (without @)"
                      value={inviteHandle[g.id] ?? ""}
                      onChange={(e) =>
                        setInviteHandle((prev) => ({ ...prev, [g.id]: e.target.value }))
                      }
                      className="flex-1 rounded-md border border-zinc-300 px-2.5 py-1 text-xs dark:border-zinc-700 dark:bg-zinc-950"
                    />
                    <button
                      type="button"
                      disabled={busyId === g.id}
                      onClick={() => handleInvite(g.id)}
                      className="rounded-md border border-zinc-300 px-3 py-1 text-xs font-medium dark:border-zinc-700"
                    >
                      Invite
                    </button>
                  </div>

                  {/* Active Proposals */}
                  {groupProposals.length > 0 && (
                    <div className="space-y-2 border-t border-zinc-200 pt-3 dark:border-zinc-800">
                      <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                        Study Proposals
                      </p>
                      {groupProposals.slice(0, 3).map((p) => (
                        <div
                          key={p.id}
                          className="space-y-2 rounded-lg bg-zinc-50 p-3 dark:bg-zinc-950/60"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-medium capitalize">
                              Status: {p.status}
                            </span>
                            <span className="text-xs text-zinc-500">{p.votes.length} vote(s)</span>
                          </div>
                          {p.status === "confirmed" && p.selectedWindow ? (
                            <p className="text-xs text-emerald-700 dark:text-emerald-400">
                              Confirmed: {formatShortDateTime(p.selectedWindow.start, timezone)} –{" "}
                              {formatShortDateTime(p.selectedWindow.end, timezone)}
                            </p>
                          ) : (
                            <ul className="space-y-1.5">
                              {p.candidateWindows.map((w, idx) => {
                                const approvals = p.votes.filter(
                                  (v) => v.windowIndex === idx && v.decision === "approve",
                                ).length;
                                const vetoes = p.votes.filter(
                                  (v) => v.windowIndex === idx && v.decision === "veto",
                                ).length;
                                const myVote = p.votes.find(
                                  (v) => v.userId === currentUserId && v.windowIndex === idx,
                                );
                                return (
                                  <li
                                    key={w.start}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-zinc-200 bg-white px-3 py-2 text-xs dark:border-zinc-800 dark:bg-zinc-900"
                                  >
                                    <div>
                                      <p className="font-medium">
                                        {formatShortDateTime(w.start, timezone)} –{" "}
                                        {formatShortDateTime(w.end, timezone)}
                                      </p>
                                      <p className="text-[11px] text-zinc-500">
                                        {w.availableCount ?? "?"} free · score{" "}
                                        {Math.round((w.score ?? 0) * 100)}% · {approvals} approve /{" "}
                                        {vetoes} veto
                                      </p>
                                    </div>
                                    {p.status === "open" && (
                                      <div className="flex gap-1.5">
                                        <button
                                          type="button"
                                          disabled={busyId === p.id}
                                          onClick={() => handleVote(p.id, idx, "approve")}
                                          className={`rounded border px-2 py-1 text-[11px] font-medium ${
                                            myVote?.decision === "approve"
                                              ? "border-emerald-500 bg-emerald-600 text-white"
                                              : "border-zinc-300 dark:border-zinc-700"
                                          }`}
                                        >
                                          Approve
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busyId === p.id}
                                          onClick={() => handleVote(p.id, idx, "veto")}
                                          className={`rounded border px-2 py-1 text-[11px] font-medium ${
                                            myVote?.decision === "veto"
                                              ? "border-red-500 bg-red-600 text-white"
                                              : "border-zinc-300 dark:border-zinc-700"
                                          }`}
                                        >
                                          Veto
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busyId === p.id || vetoes > 0}
                                          onClick={() => handleConfirm(p.id, idx)}
                                          className="rounded bg-zinc-900 px-2.5 py-1 text-[11px] font-medium text-white disabled:opacity-40 dark:bg-zinc-100 dark:text-zinc-900"
                                        >
                                          Confirm
                                        </button>
                                      </div>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
