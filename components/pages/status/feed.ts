import { Marquee } from "../../hooks/marquee.ts";
import { useRequest, type Task } from "../../hooks/use-request.ts";
import { el as element } from "../../lib/dom.ts";
import { HttpError, apiJson } from "../../lib/request.ts";
import type { IncidentItem, IncidentResponse } from "../../types/api.ts";

const REQUEST_TIMEOUT = 12000;

interface FeedState {
  historyMessage?: string;
  historyPaginationVisible?: boolean;
  historyPrevDisabled?: boolean;
  historyNextDisabled?: boolean;
  historyPageLabel?: string;
  historyRetryVisible?: boolean;
  historyRetryDisabled?: boolean;
}

interface FeedHost {
  getController(): AbortController | null;
  query(selector: string): Element | null;
  applyState(state: FeedState): void;
  notifyError(message: string, error: unknown): void;
  loadRenderer(): Promise<{
    renderIncident: (item: IncidentItem) => HTMLElement;
  }>;
}

interface FeedPage {
  history: IncidentItem[];
  hasMore: boolean;
  nextCursor?: string;
}

/** Paginated announcements sidebar/current notices with lazy markdown renderer. */
export class Feed {
  private readonly host: FeedHost;
  private marquees: Marquee[] = [];
  private current: IncidentItem[] = [];
  private pages: FeedPage[] = [];
  private pageIndex = 0;
  private loaded = false;
  private readonly task: Task;
  private rendererRetry = false;
  private retryCursor: string | null = null;
  private retryPage: number | null = null;
  private version = 0;

  constructor(host: FeedHost) {
    this.host = host;
    this.task = useRequest({
      get controller() {
        return host.getController();
      },
    });
  }

  get loading(): boolean {
    return this.task.active;
  }

  disconnect(): void {
    for (const marquee of this.marquees) marquee.disconnect();
    this.marquees = [];
    this.task.cancel();
    this.version += 1;
  }

  move(direction: number): void {
    if (this.loading) return;
    const index = (this.pageIndex || 0) + direction;
    if (index < 0) return;
    if (this.pages?.[index]) {
      this.pageIndex = index;
      this.host.applyState({ historyRetryVisible: false });
      void this.render();
    } else {
      const page = this.pages?.[this.pageIndex || 0];
      if (direction === 1 && page?.hasMore)
        void this.load(page.nextCursor ?? null, index);
    }
  }

  retry(): void {
    if (this.rendererRetry) void this.render();
    else void this.load(this.retryCursor, this.retryPage);
  }

  async load(
    cursor: string | null = null,
    pageIndex: number | null = null,
  ): Promise<void> {
    const controller = this.host.getController();
    if (
      !controller ||
      !this.host.query("[data-status-history]") ||
      this.loading
    )
      return;
    let restart = false;
    await this.task.run({
      request: (signal) => {
        const query =
          cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;
        return apiJson<IncidentResponse>(`/gatus/incident${query}`, {
          signal,
          timeout: REQUEST_TIMEOUT,
          label: "Announcements",
        });
      },
      onStart: () => {
        this.host.applyState({
          historyPrevDisabled: true,
          historyNextDisabled: true,
          historyRetryDisabled: true,
          ...(!this.loaded || pageIndex !== null
            ? { historyMessage: "Loading announcements…" }
            : {}),
        });
      },
      onSuccess: (data) => {
        if (
          !data ||
          !Array.isArray(data.current) ||
          !Array.isArray(data.history) ||
          typeof data.hasMore !== "boolean" ||
          (data.hasMore &&
            (typeof data.nextCursor !== "string" ||
              !data.nextCursor ||
              data.nextCursor === cursor))
        ) {
          throw new Error("Invalid announcement response");
        }
        this.current = data.current;
        this.pages ||= [];
        if (pageIndex !== null) {
          this.pages[pageIndex] = {
            history: data.history,
            hasMore: data.hasMore,
            nextCursor: data.nextCursor,
          };
          this.pageIndex = pageIndex;
        } else if (!this.loaded || !this.pageIndex) {
          this.pages = [
            {
              history: data.history,
              hasMore: data.hasMore,
              nextCursor: data.nextCursor,
            },
          ];
          this.pageIndex = 0;
        }
        this.loaded = true;
        this.host.applyState({ historyRetryVisible: false });
        void this.render(controller);
      },
      onError: (error) => {
        if (
          cursor !== null &&
          error instanceof HttpError &&
          (error.status === 400 || error.status === 409)
        ) {
          restart = true;
          return;
        }
        this.rendererRetry = false;
        this.retryCursor = cursor;
        this.retryPage = pageIndex;
        this.host.applyState({
          historyMessage: this.loaded
            ? "Could not update announcements. Showing available results."
            : "Announcements unavailable.",
          historyRetryVisible: true,
        });
        this.host.notifyError(
          this.loaded
            ? "Failed to refresh announcements."
            : "Failed to load announcements.",
          error,
        );
      },
      onFinally: () => {
        const page = this.pages?.[this.pageIndex || 0];
        this.host.applyState({
          historyRetryDisabled: false,
          historyPrevDisabled: !this.pageIndex,
          historyNextDisabled: !page?.hasMore,
        });
        if (restart) {
          this.loaded = false;
          this.pageIndex = 0;
          this.pages = [];
          void this.load();
        }
      },
    });
  }

  async render(
    controller: AbortController | null = this.host.getController(),
  ): Promise<void> {
    if (!controller || this.host.getController() !== controller) return;
    const version = ++this.version;
    let renderIncident: (item: IncidentItem) => HTMLElement;
    try {
      ({ renderIncident } = await this.host.loadRenderer());
    } catch (error) {
      if (this.host.getController() !== controller || this.version !== version)
        return;
      this.rendererRetry = true;
      this.host.applyState({
        historyMessage: "Announcements unavailable.",
        historyRetryVisible: true,
      });
      this.host.notifyError("Failed to load announcements.", error);
      return;
    }
    if (this.host.getController() !== controller || this.version !== version)
      return;
    this.rendererRetry = false;
    this.host.applyState({ historyRetryVisible: false });
    const currentEl = this.host.query(
      "[data-status-current]",
    ) as HTMLElement | null;
    const history = this.host.query("[data-status-history]");
    if (!currentEl || !history) return;
    for (const marquee of this.marquees) marquee.disconnect();
    this.marquees = [];
    const mount = (container: Element, item: IncidentItem) => {
      const node = renderIncident(item);
      container.append(node);
      const marquee = new Marquee(node, node);
      marquee.connect();
      this.marquees.push(marquee);
    };
    const active = this.current.filter(
      (item) => item && typeof item.message === "string",
    );
    currentEl.hidden = !active.length;
    currentEl.replaceChildren();
    if (active.length) {
      currentEl.append(
        element(
          "h2",
          "ui-rule-heading status-incident-heading",
          "Announcements",
        ),
      );
      for (const item of active) mount(currentEl, item);
    }
    const index = this.pageIndex || 0;
    const page = this.pages[index];
    if (!page) return;
    const items = page.history.filter(
      (item) => item && typeof item.message === "string",
    );
    history.replaceChildren();
    for (const item of items) mount(history, item);
    this.host.applyState({
      historyMessage: items.length ? "" : "No archived announcements.",
      historyPaginationVisible: !(index === 0 && !page.hasMore),
      historyPageLabel: `Page ${index + 1}`,
      historyPrevDisabled: index === 0,
      historyNextDisabled: !page.hasMore,
    });
  }
}
