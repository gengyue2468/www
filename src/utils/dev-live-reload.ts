export const LIVE_RELOAD_EVENTS_PATH = "/__dev/events";
export const LIVE_RELOAD_SCRIPT_PATH = "/__dev/live-reload.js";

const HEARTBEAT_INTERVAL_MS = 15_000;

interface SseClient {
  controller: ReadableStreamDefaultController<Uint8Array>;
  abortListener: () => void;
  signal: AbortSignal;
  closed: boolean;
}

export interface LiveReloadHub {
  currentBuildId(): number;
  clientCount(): number;
  /** Increment the build id and notify every connected browser. Returns delivered count. */
  notifyReload(): number;
  handleEvents(req: Request): Response;
  close(): void;
}

export function createLiveReloadHub(): LiveReloadHub {
  const encoder = new TextEncoder();
  const clients = new Set<SseClient>();
  let buildId = 0;
  let closed = false;

  function removeClient(client: SseClient): void {
    if (client.closed) return;
    client.closed = true;
    clients.delete(client);
    client.signal.removeEventListener("abort", client.abortListener);
  }

  function closeClient(client: SseClient): void {
    removeClient(client);
    try {
      client.controller.close();
    } catch {
      // Stream was already closed or cancelled.
    }
  }

  function send(client: SseClient, payload: string): boolean {
    if (client.closed) return false;
    try {
      client.controller.enqueue(encoder.encode(payload));
      return true;
    } catch {
      removeClient(client);
      return false;
    }
  }

  const heartbeat = setInterval(() => {
    if (clients.size === 0) return;
    const frame = `: ping ${Date.now()}\n\n`;
    for (const client of [...clients]) send(client, frame);
  }, HEARTBEAT_INTERVAL_MS);
  heartbeat.unref?.();

  return {
    currentBuildId: () => buildId,
    clientCount: () => clients.size,
    notifyReload() {
      if (closed) return 0;
      buildId++;
      const payload = `event: reload\ndata: ${JSON.stringify({ buildId, at: Date.now() })}\n\n`;
      let delivered = 0;
      for (const client of [...clients]) {
        if (send(client, payload)) delivered++;
      }
      return delivered;
    },
    handleEvents(req) {
      if (closed) {
        return new Response("Server shutting down", {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        });
      }
      if (req.signal.aborted) {
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": "no-store" },
        });
      }

      let client!: SseClient;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const signal = req.signal;
          const abortListener = () => closeClient(client);
          client = { controller, abortListener, signal, closed: false };
          if (signal.aborted) {
            closeClient(client);
            return;
          }
          clients.add(client);
          signal.addEventListener("abort", abortListener, { once: true });
          send(client, "retry: 1500\n\n");
          send(
            client,
            `event: hello\ndata: ${JSON.stringify({ buildId })}\n\n`,
          );
        },
        cancel() {
          if (client) removeClient(client);
        },
      });

      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        },
      });
    },
    close() {
      if (closed) return;
      closed = true;
      clearInterval(heartbeat);
      for (const client of [...clients]) closeClient(client);
    },
  };
}

export function injectLiveReload(html: string, buildId: number): string {
  if (html.includes("data-dev-live-reload")) return html;
  const tag = `<script src="${LIVE_RELOAD_SCRIPT_PATH}" data-dev-live-reload data-build-id="${buildId}" defer></script>`;
  let insertAt = -1;
  const bodyPattern = /<\/body\s*>/gi;
  let match: RegExpExecArray | null;
  while ((match = bodyPattern.exec(html)) !== null) {
    insertAt = match.index;
  }
  if (insertAt === -1) return html + tag;
  return html.slice(0, insertAt) + tag + html.slice(insertAt);
}

export const LIVE_RELOAD_CLIENT_SCRIPT = `(() => {
  "use strict";
  if (typeof EventSource === "undefined") return;
  const script = document.querySelector("script[data-dev-live-reload]");
  const pageBuildId = script ? Number(script.getAttribute("data-build-id")) : NaN;
  let source = null;
  let retryTimer = null;
  let reloading = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  };
  const connect = () => {
    if (source) { source.close(); source = null; }
    source = new EventSource("${LIVE_RELOAD_EVENTS_PATH}");
    source.addEventListener("hello", (event) => {
      try {
        const data = JSON.parse(event.data);
        if (Number.isFinite(pageBuildId) && typeof data.buildId === "number" && data.buildId !== pageBuildId) reload();
      } catch {}
    });
    source.addEventListener("reload", reload);
    source.addEventListener("error", () => {
      if (source && source.readyState === EventSource.CLOSED) {
        source.close();
        source = null;
        clearTimeout(retryTimer);
        retryTimer = setTimeout(connect, 1500);
      }
    });
  };
  window.addEventListener("pagehide", () => {
    if (source) source.close();
    clearTimeout(retryTimer);
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && !source) connect();
  });
  connect();
})();
`;
