import { EventStream, type StreamOptions } from "../lib/stream.ts";

export interface StreamFallback<T = unknown> {
  load(signal: AbortSignal): Promise<T>;
  onResult(value: T): void;
  onError(error: unknown): void;
  isActive?(): boolean;
}

export interface StreamHookOptions<T = unknown> {
  stream: StreamOptions;
  fallback?: StreamFallback<T>;
}

export interface StreamSession {
  readonly connected: boolean;
  connect(): void;
  close(): void;
  reconnect(delay?: number): void;
}

/**
 * Global stream hook used by page/widget adapters.
 * Owns transport lifecycle (connect/reconnect/close) and an optional one-shot
 * HTTP fallback when EventSource is unsupported, so callers only handle their
 * own event protocol and presentation state.
 */
export function useStream<T = unknown>(
  options: StreamHookOptions<T>,
): StreamSession {
  let stream: EventStream | null = null;
  let fallbackController: AbortController | null = null;

  const loadFallback = () => {
    const fallback = options.fallback;
    if (!fallback) return;
    fallbackController?.abort();
    const request = new AbortController();
    fallbackController = request;
    void fallback
      .load(request.signal)
      .then((value) => {
        if (fallbackController !== request || request.signal.aborted) return;
        if (fallback.isActive && !fallback.isActive()) return;
        fallback.onResult(value);
      })
      .catch((error) => {
        if (fallbackController !== request || request.signal.aborted) return;
        if (fallback.isActive && !fallback.isActive()) return;
        fallback.onError(error);
      })
      .finally(() => {
        if (fallbackController === request) fallbackController = null;
      });
  };

  const session: StreamSession = {
    get connected() {
      return stream !== null || fallbackController !== null;
    },
    connect() {
      session.close();
      const instance = new EventStream({
        ...options.stream,
        onUnsupported: () => {
          options.stream.onUnsupported?.();
          loadFallback();
        },
      });
      stream = instance;
      instance.connect();
    },
    close() {
      stream?.close();
      stream = null;
      fallbackController?.abort();
      fallbackController = null;
    },
    reconnect(delay?: number) {
      stream?.reconnect(delay);
    },
  };
  return session;
}
