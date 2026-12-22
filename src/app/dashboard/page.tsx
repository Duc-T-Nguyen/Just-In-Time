import { desc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { getUserById, toPublicUser } from "@/auth/service";
import { db } from "@/db/client";
import { activityStream } from "@/db/schema";
import { listEvents, listSources } from "@/ingestion";
import { getDashboardFocus } from "@/organization";
import { listGroupProposals, listStudyGroups } from "@/scheduler";
import { listConnections } from "@/social";
import { ControlCenter } from "@/ui/control-center";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  const user = await getUserById(session.user.id);
  if (!user) redirect("/login");

  const [sources, events, focus, activityRows, connections, groups] = await Promise.all([
    listSources(user.id),
    listEvents(user.id),
    getDashboardFocus(user.id),
    db
      .select()
      .from(activityStream)
      .where(eq(activityStream.userId, user.id))
      .orderBy(desc(activityStream.createdAt))
      .limit(50),
    listConnections(user.id),
    listStudyGroups(user.id),
  ]);

  const proposalsEntries = await Promise.all(
    groups.map(async (g) => {
      const props = await listGroupProposals(user.id, g.id);
      return [
        g.id,
        props.map((p) => ({
          id: p.id,
          groupId: p.groupId,
          proposerId: p.proposerId,
          candidateWindows: p.candidateWindows,
          selectedWindow: p.selectedWindow,
          status: p.status,
          votes: p.votes.map((v) => ({
            userId: v.userId,
            windowIndex: v.windowIndex,
            decision: v.decision,
            updatedAt: v.updatedAt.toISOString(),
          })),
        })),
      ] as const;
    }),
  );

  const pub = toPublicUser(user);
  const initialUser = {
    id: pub.id,
    email: pub.email,
    displayName: pub.displayName,
    handle: pub.handle,
    university: pub.university,
    timezone: pub.timezone,
    avatarUrl: pub.avatarUrl,
    privacySettings: pub.privacySettings,
  };

  const serializeFocusItem = (item: (typeof focus.dueNext)[number]) => ({
    ...item,
    startAt: item.startAt.toISOString(),
    endAt: item.endAt.toISOString(),
  });

  const initialFocus = {
    timezone: focus.timezone,
    generatedAt: focus.generatedAt,
    dueNext: focus.dueNext.map(serializeFocusItem),
    todaysFocus: focus.todaysFocus.map(serializeFocusItem),
    openConflicts: focus.openConflicts.map((c) => ({
      id: c.id,
      type: c.type,
      severity: c.severity,
      state: c.state,
      proposedResolutions: c.proposedResolutions,
      eventA: c.eventA
        ? {
            id: c.eventA.id,
            title: c.eventA.title,
            startAt: c.eventA.startAt.toISOString(),
            endAt: c.eventA.endAt.toISOString(),
          }
        : null,
      eventB: c.eventB
        ? {
            id: c.eventB.id,
            title: c.eventB.title,
            startAt: c.eventB.startAt.toISOString(),
            endAt: c.eventB.endAt.toISOString(),
          }
        : null,
    })),
  };

  const initialActivity = activityRows.map((a) => ({
    id: a.id,
    category: a.category,
    actorId: a.actorId,
    payload: a.payload,
    isRead: a.isRead,
    createdAt: a.createdAt.toISOString(),
  }));

  const initialEvents = events.map((e) => ({
    id: e.id,
    sourceId: e.sourceId,
    sourceName: e.sourceName,
    title: e.title,
    description: e.description,
    startAt: e.startAt.toISOString(),
    endAt: e.endAt.toISOString(),
    isAllDay: e.isAllDay,
    sourceUrl: e.sourceUrl,
    eventType: e.eventType,
    priorityScore: e.priorityScore,
    priorityOverride: e.priorityOverride,
    status: e.status,
  }));

  const initialSources = sources.map((s) => ({
    id: s.id,
    type: s.type,
    name: s.name,
    feedUrl: s.feedUrl,
    lastSyncedAt: s.lastSyncedAt ? s.lastSyncedAt.toISOString() : null,
    syncStatus: s.syncStatus,
    lastError: s.lastError,
    eventCount: s.eventCount,
  }));

  const initialConnections = connections.map((c) => ({
    id: c.id,
    status: c.status,
    shareAvailability: c.shareAvailability,
    direction: c.direction,
    peer: c.peer,
  }));

  const initialGroups = groups.map((g) => ({
    id: g.id,
    name: g.name,
    courseCode: g.courseCode,
    createdBy: g.createdBy,
    members: g.members,
  }));

  return (
    <ControlCenter
      initialUser={initialUser}
      initialFocus={initialFocus}
      initialActivity={initialActivity}
      initialEvents={initialEvents}
      initialSources={initialSources}
      initialConnections={initialConnections}
      initialGroups={initialGroups}
      initialProposalsByGroup={Object.fromEntries(proposalsEntries)}
    />
  );
}
