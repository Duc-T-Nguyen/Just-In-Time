import { NextResponse } from "next/server";
import { checkDatabase } from "@/db/client";

export const dynamic = "force-dynamic";

export async function GET() {
  const dbStatus = await checkDatabase();
  if (!dbStatus.ok) {
    return NextResponse.json(
      {
        status: "error",
        database: "unreachable",
        ...(process.env.NODE_ENV !== "production" ? { error: dbStatus.error } : {}),
      },
      { status: 503 },
    );
  }
  return NextResponse.json({
    status: "ok",
    database: "connected",
    latencyMs: dbStatus.latencyMs,
    timestamp: new Date().toISOString(),
  });
}
