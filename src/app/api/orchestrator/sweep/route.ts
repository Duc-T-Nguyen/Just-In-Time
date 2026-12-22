import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runOrchestratorSweep } from "@/orchestrator/engine";

export const dynamic = "force-dynamic";

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function isAuthorizedCron(req: Request): boolean {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return false;

  const secrets = [process.env.CRON_SECRET, process.env.WORKER_SECRET].filter((s): s is string =>
    Boolean(s && s.length > 0),
  );
  return secrets.some((s) => safeCompare(token, s));
}

/**
 * POST /api/orchestrator/sweep — periodic 15-minute cron entrypoint.
 * Secured via `Authorization: Bearer <CRON_SECRET | WORKER_SECRET>`.
 */
export async function POST(req: Request) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const result = await runOrchestratorSweep();
  return NextResponse.json(result);
}
