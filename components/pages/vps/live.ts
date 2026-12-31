import { apiUrl } from "../../lib/api.ts";
import { requestJson } from "../../lib/request.ts";
import { useStream } from "../../hooks/use-stream.ts";
import type { VpsSnapshot } from "../../types/api.ts";
import { applyPatch } from "./patch.ts";

interface LiveDataHost {
  getSnapshot(): VpsSnapshot | null;
  setSnapshot(snapshot: VpsSnapshot): void;
  applySnapshot(snapshot: VpsSnapshot, changed?: Set<string> | null): void;
  setConnection(message: string, retry?: boolean): void;
  notifyError(message: string, errorOrDetail?: unknown): void;
  isConnected(): boolean;
}

/**
 * VPS live data protocol adapter. Transport, reconnection and the one-shot
 * snapshot fallback live in the global useStream hook.
 */
export function createLiveData(host: LiveDataHost) {
  const session = useStream({
    stream: {
      url: apiUrl("/beszel/events"),
      events: ["snapshot", "patch", "unavailable"],
      reconnectDelay: 3000,
      onBeforeConnect: () => {
        host.setConnection(
          host.getSnapshot() ? "Reconnecting." : "Connecting.",
        );
      },
      onEvent: (name, data) => handleEvent(name, data),
      onError: ({ readyState }) => {
        host.setConnection(
          host.getSnapshot()
            ? "Reconnecting. Showing last snapshot."
            : "Connection unavailable. Reconnecting.",
          true,
        );
        host.notifyError(
          "Live stream disconnected.",
          `EventSource readyState=${readyState}`,
        );
      },
    },
    fallback: {
      load: (signal) =>
        requestJson<VpsSnapshot>("/beszel", {
          api: true,
          signal,
          timeout: 15000,
          credentials: "omit",
        }),
      onResult: (data) => {
        host.applySnapshot(data);
        host.setSnapshot(data);
        host.setConnection("Snapshot only. Refresh to update.", true);
      },
      onError: (error) => {
        host.setConnection("Snapshot unavailable.", true);
        host.notifyError("Failed to load server status.", error);
      },
      isActive: () => host.isConnected(),
    },
  });

  function handleEvent(name: string, data: string): void {
    if (name === "snapshot") {
      try {
        const parsed: unknown = JSON.parse(data);
        if (
          !parsed ||
          typeof parsed !== "object" ||
          !Number.isSafeInteger((parsed as VpsSnapshot).version) ||
          (parsed as VpsSnapshot).version < 0
        ) {
          throw new Error("Invalid snapshot version");
        }
        const snapshot = parsed as VpsSnapshot;
        host.applySnapshot(snapshot);
        host.setSnapshot(snapshot);
        host.setConnection("Live");
      } catch (error) {
        host.setConnection("Invalid snapshot. Keeping previous data.", true);
        host.notifyError("Invalid server snapshot.", error);
        session.reconnect(3000);
      }
      return;
    }
    if (name === "patch") {
      try {
        const { state, changed } = applyPatch(
          host.getSnapshot(),
          JSON.parse(data),
        );
        host.applySnapshot(state, changed);
        host.setSnapshot(state);
        host.setConnection("Live");
      } catch {
        host.setConnection("Resynchronizing. Showing last snapshot.");
        session.reconnect(3000);
      }
      return;
    }
    if (name === "unavailable") {
      host.setConnection(
        host.getSnapshot()
          ? "Unavailable. Showing last snapshot."
          : "Data unavailable.",
        true,
      );
      host.notifyError("Server data unavailable.", data || undefined);
    }
  }

  return {
    get connected(): boolean {
      return session.connected;
    },
    connect(): void {
      session.connect();
    },
    close(): void {
      session.close();
    },
  };
}
