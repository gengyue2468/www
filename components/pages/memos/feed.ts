import { useRequest, type Task } from "../../hooks/use-request.ts";
import { usePager, type Pager } from "../../hooks/use-pager.ts";
import { requestJson } from "../../lib/request.ts";
import { notifyError } from "../../lib/toast.ts";
import type { Memo, MemosResponse } from "../../types/api.ts";

const REQUEST_TIMEOUT = 12000;

interface FeedHost {
  controller: AbortController | null;
  selectedDate: string | null;
  timeZone: string;
  statusMessage: string;
  retryVisible: boolean;
  retryDisabled: boolean;
  sentinelVisible: boolean;
  readonly updateComplete: Promise<unknown>;
  querySelector(selectors: string): Element | null;
  loadRenderer(): Promise<{ renderMemo: (memo: Memo) => HTMLElement }>;
}

/**
 * Memos list pagination: deduplicated append-only loading, sentinel/scroll
 * observation and abortable request lifecycle.
 */
export class Feed {
  private readonly host: FeedHost;
  private readonly task: Task;
  private readonly pager: Pager;
  private seen = new Set<string>();
  private nextToken = "";
  private loaded = false;
  private failed = false;

  constructor(host: FeedHost) {
    this.host = host;
    this.task = useRequest(host);
    this.pager = usePager({
      selector: "[data-memos-sentinel]",
      getController: () => this.host.controller,
      query: (selector) => this.host.querySelector(selector),
      canLoad: () =>
        Boolean(
          this.host.controller &&
          this.loaded &&
          this.nextToken &&
          !this.failed &&
          !this.task.active,
        ),
      load: () => {
        void this.load();
      },
    });
  }

  connect(controller: AbortController | null): void {
    this.pager.setup(controller);
    if (!this.loaded) void this.load();
    else this.observe();
  }

  disconnect(): void {
    this.task.cancel();
    this.pager.disconnect();
    this.host.retryDisabled = false;
    this.querySelector("[data-memos-list]")?.setAttribute("aria-busy", "false");
  }

  reset(): void {
    this.task.cancel();
    this.loaded = false;
    this.failed = false;
    this.seen = new Set();
    this.nextToken = "";
    this.pager.unobserve();
    this.querySelector("[data-memos-list]")?.replaceChildren();
    this.host.retryVisible = false;
    this.host.retryDisabled = false;
    this.host.sentinelVisible = false;
  }

  observe(): void {
    this.pager.unobserve();
    const show = Boolean(
      this.host.controller &&
      this.loaded &&
      this.nextToken &&
      !this.failed &&
      !this.task.active,
    );
    this.host.sentinelVisible = show;
    if (!show) return;
    void this.host.updateComplete.then(() => {
      if (
        !this.host.controller ||
        this.task.active ||
        this.failed ||
        !this.loaded ||
        !this.nextToken
      )
        return;
      this.pager.observe();
    });
  }

  async load(): Promise<void> {
    if (this.task.active || !this.host.controller) return;
    const token = this.nextToken || "";
    const retryButton = this.querySelector("[data-memos-retry]");
    const retryFocused = document.activeElement === retryButton;
    await this.task.run({
      request: (signal) => {
        const query = new URLSearchParams();
        if (this.host.selectedDate) {
          query.set("date", this.host.selectedDate);
          query.set("timeZone", this.host.timeZone);
        }
        if (token) query.set("token", token);
        return requestJson<MemosResponse>(
          `/memos${query.toString() ? `?${query}` : ""}`,
          {
            api: true,
            signal,
            timeout: REQUEST_TIMEOUT,
            label: "Memos",
          },
        );
      },
      onStart: () => {
        this.failed = false;
        this.pager.unobserve();
        this.host.retryDisabled = true;
        this.host.retryVisible = false;
        const list = this.querySelector("[data-memos-list]");
        list?.setAttribute("aria-busy", "true");
        this.host.statusMessage = this.loaded
          ? "Loading more..."
          : "Loading Memos...";
      },
      onSuccess: async (data, { isCurrent }) => {
        if (!Array.isArray(data?.memos))
          throw new Error("Invalid memos response");
        const { renderMemo } = await this.host.loadRenderer();
        if (!isCurrent()) return;
        const entries: { name: string; node: HTMLElement }[] = [];
        for (const memo of data.memos) {
          if (
            !memo ||
            typeof memo.name !== "string" ||
            !/^memos\/[A-Za-z0-9_-]+$/.test(memo.name) ||
            this.seen.has(memo.name)
          )
            continue;
          entries.push({ name: memo.name, node: renderMemo(memo) });
        }
        const next =
          typeof data.nextPageToken === "string" ? data.nextPageToken : "";
        if (token && next && (next === token || entries.length === 0))
          throw new Error("Pagination did not advance");
        const currentList = this.querySelector("[data-memos-list]");
        for (const entry of entries) {
          if (this.seen.has(entry.name)) continue;
          currentList?.append(entry.node);
          this.seen.add(entry.name);
        }
        this.nextToken = next;
        this.loaded = true;
        this.host.statusMessage = this.seen.size ? "" : "Nothing here";
        if (retryFocused)
          (
            entries[0]?.node.querySelector(".memo-meta a") as HTMLElement | null
          )?.focus({ preventScroll: true });
      },
      onError: (error) => {
        this.failed = true;
        this.host.statusMessage = this.loaded ? "Not loaded" : "Load failed";
        this.host.retryVisible = true;
        notifyError(
          this.loaded ? "Failed to load more memos." : "Failed to load memos.",
          error,
        );
      },
      onFinally: () => {
        this.querySelector("[data-memos-list]")?.setAttribute(
          "aria-busy",
          "false",
        );
        this.host.retryDisabled = false;
        this.observe();
      },
    });
  }

  private querySelector(selector: string): Element | null {
    return this.host.querySelector(selector);
  }
}
