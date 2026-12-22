"use client";

import { useCallback, useEffect, useState } from "react";
import { logoutAction } from "@/app/(auth)/actions";
import { CalendarView } from "./calendar-view";
import { DmDrawer, type DmTarget } from "./dm-drawer";
import { HomeView } from "./home-view";
import { SettingsView } from "./settings-view";
import { SocialHubView } from "./social-hub-view";
import type {
  ClientActivityItem,
  ClientConnection,
  ClientEvent,
  ClientFocus,
  ClientGroup,
  ClientMessage,
  ClientProposal,
  ClientSource,
  ClientUser,
} from "./types";

type NavTab = "home" | "calendar" | "social" | "settings";

const NAV_ITEMS: Array<{ id: NavTab; label: string }> = [
  { id: "home", label: "Orchestrator Home" },
  { id: "calendar", label: "Calendar" },
  { id: "social", label: "Study Groups & Social" },
  { id: "settings", label: "Settings & Sources" },
];

export function ControlCenter({
  initialUser,
  initialFocus,
  initialActivity,
  initialEvents,
  initialSources,
  initialConnections,
  initialGroups,
  initialProposalsByGroup,
}: {
  initialUser: ClientUser;
  initialFocus: ClientFocus;
  initialActivity: ClientActivityItem[];
  initialEvents: ClientEvent[];
  initialSources: ClientSource[];
  initialConnections: ClientConnection[];
  initialGroups: ClientGroup[];
  initialProposalsByGroup: Record<string, ClientProposal[]>;
}) {
  const [tab, setTab] = useState<NavTab>("home");
  const [user, setUser] = useState<ClientUser>(initialUser);
  const [focus, setFocus] = useState<ClientFocus>(initialFocus);
  const [activity, setActivity] = useState<ClientActivityItem[]>(initialActivity);
  const [events, setEvents] = useState<ClientEvent[]>(initialEvents);
  const [sources, setSources] = useState<ClientSource[]>(initialSources);
  const [connections, setConnections] = useState<ClientConnection[]>(initialConnections);
  const [groups, setGroups] = useState<ClientGroup[]>(initialGroups);
  const [proposalsByGroup, setProposalsByGroup] =
    useState<Record<string, ClientProposal[]>>(initialProposalsByGroup);

  const [dmTarget, setDmTarget] = useState<DmTarget | null>(null);
  const [liveMessage, setLiveMessage] = useState<ClientMessage | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try {
      const [fRes, aRes, eRes, sRes, cRes, gRes] = await Promise.all([
        fetch("/api/dashboard/focus"),
        fetch("/api/activity"),
        fetch("/api/events"),
        fetch("/api/sources"),
        fetch("/api/connections"),
        fetch("/api/groups"),
      ]);
      if (fRes.ok) setFocus((await fRes.json()) as ClientFocus);
      if (aRes.ok) setActivity(((await aRes.json()) as { items: ClientActivityItem[] }).items);
      if (eRes.ok) setEvents(((await eRes.json()) as { events: ClientEvent[] }).events);
      if (sRes.ok) setSources(((await sRes.json()) as { sources: ClientSource[] }).sources);
      if (cRes.ok)
        setConnections(((await cRes.json()) as { connections: ClientConnection[] }).connections);
      if (gRes.ok) {
        const nextGroups = ((await gRes.json()) as { groups: ClientGroup[] }).groups;
        setGroups(nextGroups);
        const propEntries = await Promise.all(
          nextGroups.map(async (g) => {
            const pRes = await fetch(`/api/groups/${g.id}/proposals`);
            if (!pRes.ok) return [g.id, []] as const;
            const d = (await pRes.json()) as { proposals: ClientProposal[] };
            return [g.id, d.proposals] as const;
          }),
        );
        setProposalsByGroup(Object.fromEntries(propEntries));
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Single SSE connection for real-time messages and activity stream updates.
  useEffect(() => {
    const es = new EventSource("/api/messages/stream");
    es.addEventListener("message", (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as ClientMessage;
        setLiveMessage(data);
      } catch {
        // Ignore malformed payloads
      }
    });
    es.addEventListener("activity", () => {
      void fetch("/api/activity")
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { items: ClientActivityItem[] } | null) => {
          if (d?.items) setActivity(d.items);
        });
    });
    return () => es.close();
  }, []);

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/90">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <span className="text-base font-bold tracking-tight">Just In Time</span>
            <span className="hidden text-xs text-zinc-500 sm:inline">
              {user.displayName} (@{user.handle}) · {user.timezone}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void refreshAll()}
              className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium disabled:opacity-50 dark:border-zinc-700"
            >
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
            <form action={logoutAction}>
              <button className="rounded-md border border-zinc-300 px-2.5 py-1 text-xs font-medium dark:border-zinc-700">
                Sign out
              </button>
            </form>
          </div>
        </div>

        {/* Mobile Tab Bar */}
        <nav className="flex gap-1 overflow-x-auto border-t border-zinc-200 px-3 py-2 md:hidden dark:border-zinc-800">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium ${
                tab === item.id
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "text-zinc-600 dark:text-zinc-400"
              }`}
            >
              {item.label}
              {item.id === "home" && focus.openConflicts.length > 0
                ? ` (${focus.openConflicts.length})`
                : ""}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Layout */}
      <div className="mx-auto grid max-w-7xl gap-6 px-4 py-6 sm:px-6 md:grid-cols-[220px_1fr]">
        {/* Desktop Sidebar */}
        <aside className="hidden space-y-1 md:block">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm font-medium transition ${
                tab === item.id
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                  : "text-zinc-700 hover:bg-zinc-200/60 dark:text-zinc-300 dark:hover:bg-zinc-800/60"
              }`}
            >
              <span>{item.label}</span>
              {item.id === "home" && focus.openConflicts.length > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-bold text-white">
                  {focus.openConflicts.length}
                </span>
              )}
            </button>
          ))}
        </aside>

        {/* Active View */}
        <main className="min-w-0">
          {tab === "home" && (
            <HomeView focus={focus} activity={activity} onRefreshAll={refreshAll} />
          )}
          {tab === "calendar" && (
            <CalendarView events={events} timezone={user.timezone} onRefreshAll={refreshAll} />
          )}
          {tab === "social" && (
            <SocialHubView
              currentUserId={user.id}
              timezone={user.timezone}
              connections={connections}
              groups={groups}
              proposalsByGroup={proposalsByGroup}
              onOpenDm={setDmTarget}
              onRefreshAll={refreshAll}
            />
          )}
          {tab === "settings" && (
            <SettingsView
              user={user}
              sources={sources}
              events={events}
              onUserUpdated={setUser}
              onRefreshAll={refreshAll}
            />
          )}
        </main>
      </div>

      {/* Real-time DM / Group Chat Drawer */}
      <DmDrawer
        target={dmTarget}
        currentUserId={user.id}
        timezone={user.timezone}
        liveMessage={liveMessage}
        onClose={() => setDmTarget(null)}
      />
    </div>
  );
}
