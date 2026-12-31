export interface StreamError {
  readyState: number;
}

export interface StreamOptions {
  url: string;
  events: readonly string[];
  onEvent: (event: string, data: string) => void;
  onError?: (state: StreamError) => void;
  onUnsupported?: () => void;
  onBeforeConnect?: () => void;
  reconnectDelay?: number;
}

/**
 * Shared EventSource wrapper:
 * - binds a configurable set of named events with stale-source guards;
 * - closes/replaces the previous source before reconnecting;
 * - automatically reconnects when the browser permanently closes a stream.
 */
export class EventStream {
  private readonly options: StreamOptions;
  private source: EventSource | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = true;

  constructor(options: StreamOptions) {
    this.options = options;
  }

  connect(): boolean {
    this.closed = false;
    this.clearReconnectTimer();
    this.disconnectSource();
    this.options.onBeforeConnect?.();
    if (typeof EventSource !== "function") {
      this.options.onUnsupported?.();
      return false;
    }
    const source = new EventSource(this.options.url);
    this.source = source;
    for (const name of this.options.events) {
      source.addEventListener(name, (event) => {
        if (this.source !== source) return;
        this.options.onEvent(name, String((event as MessageEvent).data ?? ""));
      });
    }
    source.onerror = () => {
      if (this.source !== source) return;
      const readyState = source.readyState;
      const closed = readyState === EventSource.CLOSED;
      this.options.onError?.({ readyState });
      if (closed) {
        source.close();
        this.source = null;
        this.scheduleReconnect();
      }
    };
    return true;
  }

  reconnect(delay = this.options.reconnectDelay ?? 3000): void {
    if (this.closed) return;
    this.disconnectSource();
    this.scheduleReconnect(delay);
  }

  close(): void {
    this.closed = true;
    this.clearReconnectTimer();
    this.disconnectSource();
  }

  private scheduleReconnect(delay = this.options.reconnectDelay ?? 3000): void {
    this.clearReconnectTimer();
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) this.connect();
    }, delay);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
  }

  private disconnectSource(): void {
    this.source?.close();
    this.source = null;
  }
}
