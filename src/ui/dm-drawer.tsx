"use client";

import { useEffect, useRef, useState } from "react";
import { formatShortDateTime, type ClientMessage } from "./types";

export type DmTarget =
  | { kind: "peer"; id: string; title: string; subtitle: string }
  | { kind: "group"; id: string; title: string; subtitle: string };

export function DmDrawer({
  target,
  currentUserId,
  timezone,
  liveMessage,
  onClose,
}: {
  target: DmTarget | null;
  currentUserId: string;
  timezone: string;
  /** Most recent real-time SSE message pushed from the shell's EventSource. */
  liveMessage: ClientMessage | null;
  onClose: () => void;
}) {
  const [messages, setMessages] = useState<ClientMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!target) return;
    let cancelled = false;
    const qs = target.kind === "peer" ? `peerId=${target.id}` : `groupId=${target.id}`;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/messages?${qs}`);
        const data = (await res.json()) as {
          messages?: ClientMessage[];
          message?: string;
          error?: string;
        };
        if (cancelled) return;
        if (!res.ok) {
          setError(data.message ?? data.error ?? "Unable to load messages");
          setMessages([]);
        } else {
          setMessages(data.messages ?? []);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [target]);

  // Append incoming real-time SSE message if it belongs to the open thread.
  const [lastLiveId, setLastLiveId] = useState<string | null>(null);
  if (liveMessage && target && liveMessage.id !== lastLiveId) {
    setLastLiveId(liveMessage.id);
    const belongsToThread =
      target.kind === "group"
        ? liveMessage.groupId === target.id
        : liveMessage.groupId === null &&
          ((liveMessage.senderId === currentUserId && liveMessage.recipientId === target.id) ||
            (liveMessage.senderId === target.id && liveMessage.recipientId === currentUserId));

    if (belongsToThread && !messages.some((m) => m.id === liveMessage.id)) {
      setMessages((prev) => [...prev, liveMessage]);
    }
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  if (!target) return null;

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!target || !draft.trim()) return;
    setSending(true);
    setError(null);
    try {
      const res = await fetch("/api/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(
          target.kind === "peer"
            ? { recipientId: target.id, body: draft.trim() }
            : { groupId: target.id, body: draft.trim() },
        ),
      });
      const data = (await res.json()) as { message?: ClientMessage; error?: string };
      if (!res.ok) {
        setError(data.error ?? "Failed to send message");
        return;
      }
      setDraft("");
      if (data.message) {
        const sent = data.message;
        setMessages((prev) => (prev.some((m) => m.id === sent.id) ? prev : [...prev, sent]));
      }
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/40"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-md flex-col border-l border-zinc-200 bg-white shadow-xl dark:border-zinc-800 dark:bg-zinc-900"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between border-b border-zinc-200 px-5 py-4 dark:border-zinc-800">
          <div>
            <h3 className="text-base font-semibold">{target.title}</h3>
            <p className="text-xs text-zinc-500">{target.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs dark:border-zinc-700"
          >
            Close
          </button>
        </header>

        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {loading ? (
            <p className="text-sm text-zinc-500">Loading messages…</p>
          ) : error ? (
            <p className="rounded-md bg-red-50 p-3 text-xs text-red-700 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </p>
          ) : messages.length === 0 ? (
            <p className="text-sm text-zinc-500">No messages yet. Say hello!</p>
          ) : (
            messages.map((m) => {
              const mine = m.senderId === currentUserId;
              return (
                <div key={m.id} className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
                  <span className="mb-0.5 text-[11px] text-zinc-400">
                    {mine ? "You" : m.senderDisplayName} ·{" "}
                    {formatShortDateTime(m.createdAt, timezone)}
                  </span>
                  <div
                    className={`max-w-[85%] rounded-xl px-3.5 py-2 text-sm ${
                      mine
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100"
                    }`}
                  >
                    {m.body}
                  </div>
                </div>
              );
            })
          )}
          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={handleSend}
          className="flex gap-2 border-t border-zinc-200 p-4 dark:border-zinc-800"
        >
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Write a message…"
            className="flex-1 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
          />
          <button
            type="submit"
            disabled={sending || !draft.trim()}
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            Send
          </button>
        </form>
      </div>
    </div>
  );
}
