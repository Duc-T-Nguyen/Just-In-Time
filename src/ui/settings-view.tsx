"use client";

import { useState } from "react";
import { IngestionWorkbench } from "./ingestion-workbench";
import type { ClientEvent, ClientSource, ClientUser } from "./types";

const COMMON_TIMEZONES = [
  "America/Chicago",
  "America/New_York",
  "America/Denver",
  "America/Los_Angeles",
  "UTC",
];

export function SettingsView({
  user,
  sources,
  events,
  onUserUpdated,
  onRefreshAll,
}: {
  user: ClientUser;
  sources: ClientSource[];
  events: ClientEvent[];
  onUserUpdated: (u: ClientUser) => void;
  onRefreshAll: () => Promise<void>;
}) {
  const [timezone, setTimezone] = useState(user.timezone);
  const [bufferMinutes, setBufferMinutes] = useState(user.privacySettings.bufferMinutes ?? 15);
  const [notificationsEnabled, setNotificationsEnabled] = useState(
    user.privacySettings.notificationsEnabled ?? true,
  );
  const [shareAvailabilityByDefault, setShareAvailabilityByDefault] = useState(
    user.privacySettings.shareAvailabilityByDefault,
  );
  const [discoverable, setDiscoverable] = useState(user.privacySettings.discoverable);
  const [shareActivity, setShareActivity] = useState(user.privacySettings.shareActivity);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null);

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatus(null);
    try {
      const res = await fetch("/api/me", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          timezone,
          privacySettings: {
            bufferMinutes: Number(bufferMinutes),
            notificationsEnabled,
            shareAvailabilityByDefault,
            discoverable,
            shareActivity,
          },
        }),
      });
      const data = (await res.json()) as { user?: ClientUser; message?: string; error?: string };
      if (!res.ok || !data.user) {
        setStatus({ kind: "error", text: data.message ?? data.error ?? "Failed to save settings" });
        return;
      }
      onUserUpdated(data.user);
      await onRefreshAll();
      setStatus({
        kind: "ok",
        text: "Settings saved — orchestrator & scheduler preferences updated immediately.",
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-8">
      {/* Orchestrator, Notifications & Privacy Settings */}
      <section className="space-y-4 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900">
        <div>
          <h2 className="text-lg font-semibold">Orchestrator, Notifications &amp; Privacy</h2>
          <p className="text-xs text-zinc-500">
            Changes immediately re-evaluate tight-buffer conflicts and control what peers can see.
          </p>
        </div>

        {status && (
          <div
            className={`rounded-lg border px-4 py-2.5 text-sm ${
              status.kind === "ok"
                ? "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
                : "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
            }`}
          >
            {status.text}
          </div>
        )}

        <form onSubmit={handleSaveSettings} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="font-medium">Buffer threshold (minutes)</span>
              <input
                type="number"
                min={0}
                max={120}
                value={bufferMinutes}
                onChange={(e) => setBufferMinutes(Number(e.target.value))}
                className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
              />
              <span className="block text-xs text-zinc-500">
                Flags tight-buffer conflicts when sequential timed events are closer than this.
              </span>
            </label>

            <label className="space-y-1 text-sm">
              <span className="font-medium">Display Timezone</span>
              <select
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-950"
              >
                {!COMMON_TIMEZONES.includes(timezone) && (
                  <option value={timezone}>{timezone}</option>
                )}
                {COMMON_TIMEZONES.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-2.5 border-t border-zinc-200 pt-4 dark:border-zinc-800">
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={notificationsEnabled}
                onChange={(e) => setNotificationsEnabled(e.target.checked)}
                className="mt-1"
              />
              <span>
                <span className="font-medium">Proactive conflict &amp; deadline notifications</span>
                <span className="block text-xs text-zinc-500">
                  Allow Web Push delivery when new conflicts or 48h deadlines are detected.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={shareAvailabilityByDefault}
                onChange={(e) => setShareAvailabilityByDefault(e.target.checked)}
                className="mt-1"
              />
              <span>
                <span className="font-medium">Share busy/free availability by default</span>
                <span className="block text-xs text-zinc-500">
                  Only anonymous busy/free blocks are shared—never titles, descriptions, or LMS
                  URLs.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={discoverable}
                onChange={(e) => setDiscoverable(e.target.checked)}
                className="mt-1"
              />
              <span>
                <span className="font-medium">Discoverable in peer search</span>
                <span className="block text-xs text-zinc-500">
                  Allow classmates to find your profile by name, handle, or shared course code.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                checked={shareActivity}
                onChange={(e) => setShareActivity(e.target.checked)}
                className="mt-1"
              />
              <span>
                <span className="font-medium">Share opted-in study activity with connections</span>
                <span className="block text-xs text-zinc-500">
                  Surface new study groups and active proposals in connected peers&apos; activity
                  stream.
                </span>
              </span>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {saving ? "Saving…" : "Save Preferences"}
          </button>
        </form>
      </section>

      {/* Feed Subscription Manager & Manual Events */}
      <IngestionWorkbench
        timezone={user.timezone}
        initialSources={sources}
        initialEvents={events}
      />
    </div>
  );
}
