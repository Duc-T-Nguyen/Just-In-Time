import { withAuth } from "@/auth/guard";
import { subscribeUserEvents } from "@/social/realtime";

export const dynamic = "force-dynamic";

/**
 * GET /api/messages/stream — Server-Sent Events (SSE) stream for real-time
 * direct/group messages and live activity_stream notifications.
 */
export const GET = withAuth(async (req, { userId }) => {
  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (eventName: string, data: unknown) => {
        controller.enqueue(
          encoder.encode(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`),
        );
      };

      send("connected", { userId, timestamp: new Date().toISOString() });

      const unsubscribe = subscribeUserEvents(userId, (evt) => {
        send(evt.type, evt.data);
      });

      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": keep-alive\n\n"));
        } catch {
          // Stream closed
        }
      }, 25_000);

      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };

      req.signal.addEventListener("abort", () => {
        cleanup?.();
        cleanup = null;
        try {
          controller.close();
        } catch {
          // Already closed
        }
      });
    },
    cancel() {
      cleanup?.();
      cleanup = null;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
});
