import { html, nothing } from "lit";
import { PageElement } from "../../hooks/page-element.ts";
import { createLazy } from "../../hooks/use-lazy.ts";
import { usePoll } from "../../hooks/use-poll.ts";
import { useRequest } from "../../hooks/use-request.ts";
import { bindChoices } from "../../lib/dom.ts";
import "../../ui/dropdown.ts";
import { notifyError } from "../../lib/toast.ts";
import { apiJson } from "../../lib/request.ts";
import { formatShortTime } from "../../lib/time.ts";
import type {
  IncidentItem,
  StatusCheck,
  StatusData,
  StatusGroup,
  StatusNotice,
  StatusMonitor,
} from "../../types/api.ts";
import { Feed } from "./feed.ts";
import { renderMonitor } from "./monitor.ts";
import { stateInfo } from "./render.ts";

const RENDERER_URL = "__STATUS_INCIDENT_RENDERER_URL__";
const loadRenderer = createLazy<{
  renderIncident: (item: IncidentItem) => HTMLElement;
}>(() => import(RENDERER_URL));

(() => {
  const tagName = "status-page";
  if (customElements.get(tagName)) return;

  const DEFAULT_REFRESH_INTERVAL = 60000;
  const MIN_REFRESH_INTERVAL = 1000;
  const MAX_REFRESH_INTERVAL = 2_147_483_647;
  const REQUEST_TIMEOUT = 12000;

  function parseInterval(value: unknown): number {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (typeof value !== "string") return NaN;
    const text = value.trim().toLowerCase();
    if (!text) return NaN;
    if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
    const units: Record<string, number> = {
      ms: 1,
      s: 1000,
      m: 60000,
      h: 3600000,
    };
    let total = 0;
    let consumed = 0;
    for (const match of text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) {
      if (match.index !== consumed) return NaN;
      total += Number(match[1]) * (units[match[2]!] ?? 0);
      consumed += match[0].length;
    }
    return consumed > 0 && consumed === text.length ? total : NaN;
  }

  function normalizeRefreshInterval(value: unknown): number {
    let interval = parseInterval(value);
    if (!Number.isFinite(interval) || interval <= 0)
      return DEFAULT_REFRESH_INTERVAL;
    // Accept seconds (e.g. 30) or milliseconds (e.g. 30000).
    const explicitUnit = typeof value === "string" && /[a-z]/i.test(value);
    if (!explicitUnit && interval < 1000) interval *= 1000;
    return Math.min(
      MAX_REFRESH_INTERVAL,
      Math.max(MIN_REFRESH_INTERVAL, Math.round(interval)),
    );
  }

  type Choice = readonly [key: string, label: string];
  const nameOrder = new Intl.Collator("en", {
    sensitivity: "base",
    numeric: true,
  });
  const sortChoices: Choice[] = [
    ["default", "Default"],
    ["name-asc", "Name A–Z"],
    ["name-desc", "Name Z–A"],
    ["uptime", "24h uptime ↓"],
    ["latency", "Latency ↑"],
  ];
  const filterChoices: Choice[] = [
    ["all", "All"],
    ["up", "Operational"],
    ["down", "Down"],
    ["unknown", "Unknown"],
  ];

  interface RenderedGroup {
    groupData: StatusGroup;
    monitors: StatusMonitor[];
  }

  class StatusPage extends PageElement {
    static properties = {
      data: { state: true },
      message: { state: true },
      retryVisible: { state: true },
      updatedAt: { state: true },
      sortMode: { state: true },
      filterMode: { state: true },
      historyMessage: { state: true },
      historyPaginationVisible: { state: true },
      historyPrevDisabled: { state: true },
      historyNextDisabled: { state: true },
      historyPageLabel: { state: true },
      historyRetryVisible: { state: true },
      historyRetryDisabled: { state: true },
    };

    task = useRequest(this);
    refreshPoll = usePoll(() => {
      void this.load({ incidents: false });
    });

    declare data: StatusData | undefined;
    declare message: string;
    declare retryVisible: boolean;
    declare updatedAt: Date | null;
    declare sortMode: string;
    declare filterMode: string;
    declare historyMessage: string;
    declare historyPaginationVisible: boolean;
    declare historyPrevDisabled: boolean;
    declare historyNextDisabled: boolean;
    declare historyPageLabel: string;
    declare historyRetryVisible: boolean;
    declare historyRetryDisabled: boolean;

    loaded = false;
    refreshInterval = DEFAULT_REFRESH_INTERVAL;
    heading: HTMLElement | null = null;
    feed: Feed | null = null;

    constructor() {
      super();
      this.classList.add("ui-editorial");
      this.data = undefined;
      this.message = "Loading status…";
      this.retryVisible = false;
      this.updatedAt = null;
      this.sortMode = "default";
      this.filterMode = "all";
      this.historyMessage = "Loading announcements…";
      this.historyPaginationVisible = false;
      this.historyPrevDisabled = false;
      this.historyNextDisabled = false;
      this.historyPageLabel = "";
      this.historyRetryVisible = false;
      this.historyRetryDisabled = false;
      this.loaded = false;
    }

    protected onConnect() {
      this.heading =
        this.closest("section")?.querySelector<HTMLElement>(":scope > h1") ??
        null;
      this.feed ||= new Feed({
        getController: () => this.controller,
        query: (selector) => this.querySelector(selector),
        applyState: (state) => Object.assign(this, state),
        notifyError: (message, error) => notifyError(message, error),
        loadRenderer,
      });
      this.syncHeading();
      this.setupChoices("sort", sortChoices);
      this.setupChoices("filter", filterChoices);
      void this.load();
    }

    protected onDisconnect() {
      this.feed?.disconnect();
      this.task.cancel();
      this.refreshPoll.cancel();
    }

    handleRetry = () => {
      void this.load();
    };

    handleHistoryPrev = () => {
      this.feed?.move(-1);
    };

    handleHistoryNext = () => {
      this.feed?.move(1);
    };

    handleHistoryRetry = () => {
      this.feed?.retry();
    };

    syncHeading() {
      if (!this.data || !this.heading) return;
      const label =
        typeof this.data.overall?.label === "string"
          ? this.data.overall.label.trim()
          : "";
      this.heading.textContent = label || "Status unknown";
    }

    setupChoices(kind: "sort" | "filter", choices: readonly Choice[]) {
      const isSort = kind === "sort";
      const dropdown = this.querySelector(`[data-status-${kind}]`);
      if (!dropdown || !this.controller) return;
      bindChoices(dropdown, {
        choices,
        value: isSort ? this.sortMode : this.filterMode,
        signal: this.controller.signal,
        onChange: (key) => {
          if (isSort) this.sortMode = key;
          else this.filterMode = key;
        },
      });
    }

    scheduleRefresh() {
      this.refreshPoll.schedule(
        this.refreshInterval || DEFAULT_REFRESH_INTERVAL,
      );
    }

    async load({ incidents = true }: { incidents?: boolean } = {}) {
      await this.task.run({
        request: (signal) =>
          apiJson<StatusData>("/gatus/status", {
            signal,
            timeout: REQUEST_TIMEOUT,
            label: "Status",
          }),
        onStart: () => {
          if (incidents) void this.feed?.load();
          this.retryVisible = false;
          if (!this.loaded) this.message = "Loading status…";
        },
        onSuccess: (data) => {
          if (
            !data ||
            !Array.isArray(data.publicGroupList) ||
            !data.summary ||
            !data.overall
          )
            throw new Error("Invalid status response");
          this.data = data;
          this.refreshInterval = normalizeRefreshInterval(
            data.autoRefreshInterval,
          );
          this.updatedAt = new Date();
          this.syncHeading();
          this.loaded = true;
          this.message = "";
          this.scheduleRefresh();
        },
        onError: (error) => {
          this.message = this.loaded
            ? "Update failed. Showing the last available results."
            : "Status is unavailable. Please try again.";
          this.retryVisible = true;
          notifyError(
            this.loaded
              ? "Failed to refresh status."
              : "Failed to load status.",
            error,
          );
          this.scheduleRefresh();
        },
      });
    }

    renderOverview(data: StatusData) {
      const label =
        typeof data.overall?.label === "string"
          ? data.overall.label.trim()
          : "";
      const summary = data.summary || {};
      const description = `${summary.up || 0} of ${summary.total || 0} services operational.`;
      return html`<p class="status-summary">
        ${!this.heading && label ? `${label} — ${description}` : description}
      </p>`;
    }

    renderNotices(data: StatusData) {
      const maintenance: StatusNotice[] = Array.isArray(data.maintenanceList)
        ? data.maintenanceList
        : [];
      return maintenance.map((item) => {
        const notice: StatusNotice = item || {};
        const description = notice.description || notice.message;
        return html`<article class="status-notice is-maintenance">
          <strong class="status-notice-kind">Maintenance</strong
          ><span class="status-notice-title"
            >${String(
              notice.title || notice.name || notice.message || "Status update",
            )}</span
          >${
            description &&
            description !== notice.title &&
            description !== notice.name
              ? html`<p class="status-notice-description">
                  ${String(description)}
                </p>`
              : nothing
          }
        </article>`;
      });
    }

    render() {
      const data = this.data;
      const heartbeatList: Record<string, StatusCheck[]> =
        data?.heartbeatList && typeof data.heartbeatList === "object"
          ? data.heartbeatList
          : {};
      const notices = data ? this.renderNotices(data) : [];
      let visible = 0;
      const groups: RenderedGroup[] = [];
      if (data && Array.isArray(data.publicGroupList)) {
        for (const groupData of data.publicGroupList) {
          const allMonitors: StatusMonitor[] = Array.isArray(
            groupData?.monitorList,
          )
            ? groupData.monitorList
            : [];
          const monitors = allMonitors.filter(
            (monitor) =>
              this.filterMode === "all" ||
              stateInfo(monitor?.status).className === this.filterMode,
          );
          if (!monitors.length && this.filterMode !== "all") continue;
          if (this.sortMode !== "default")
            monitors.sort((a, b) => {
              const byName = nameOrder.compare(
                String(a?.name || ""),
                String(b?.name || ""),
              );
              if (this.sortMode === "name-asc") return byName;
              if (this.sortMode === "name-desc") return -byName;
              const field = this.sortMode === "uptime" ? "uptime24h" : "ping";
              const left = a?.[field];
              const right = b?.[field];
              if (
                typeof left !== "number" ||
                !Number.isFinite(left) ||
                left < 0
              ) {
                return typeof right === "number" &&
                  Number.isFinite(right) &&
                  right >= 0
                  ? 1
                  : byName;
              }
              if (
                typeof right !== "number" ||
                !Number.isFinite(right) ||
                right < 0
              )
                return -1;
              return (
                (this.sortMode === "uptime" ? right - left : left - right) ||
                byName
              );
            });
          visible += monitors.length;
          groups.push({ groupData, monitors });
        }
      }
      const updatedAt = this.updatedAt;

      return html` <div class="ui-editorial-main">
          <p
            class="status-message"
            data-status-message
            role="status"
            aria-live="polite"
            ?hidden=${!this.message}
          >
            ${this.message}
          </p>
          <div class="status-overview" data-status-overview>
            ${data ? this.renderOverview(data) : nothing}
          </div>
          <section
            class="status-current-incidents"
            data-status-current
            hidden
            aria-label="Current announcements"
          ></section>
          <div
            class="status-notices"
            data-status-notices
            ?hidden=${notices.length === 0}
          >
            ${notices}
          </div>
          <div class="status-groups" data-status-groups>
            ${groups.map(
              ({ groupData, monitors }) => html`
                <section class="status-group">
                  <h2 class="ui-rule-heading status-group-title">
                    ${
                      typeof groupData?.name === "string" && groupData.name
                        ? html`<a
                            href=${`https://status.gy.run/endpoints#endpoint-group-${encodeURIComponent(groupData.name)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            >${groupData.name}</a
                          >`
                        : "Services"
                    }
                  </h2>
                  ${
                    monitors.length
                      ? html`<div class="status-service-list">
                          ${monitors.map((monitor) =>
                            renderMonitor(
                              monitor,
                              heartbeatList[String(monitor?.id)],
                            ),
                          )}
                        </div>`
                      : html`<p class="status-empty">
                          No services to display.
                        </p>`
                  }
                </section>
              `,
            )}
          </div>
          <p class="status-updated" data-status-updated ?hidden=${!updatedAt}>
            ${
              updatedAt
                ? html`Last updated at
                    <time datetime=${updatedAt.toISOString()}
                      >${formatShortTime(updatedAt)}</time
                    >`
                : nothing
            }
          </p>
          <button
            class="ui-link-btn status-retry"
            data-status-retry
            type="button"
            ?hidden=${!this.retryVisible}
            @click=${this.handleRetry}
          >
            Retry
          </button>
          <p
            class="status-empty"
            data-status-empty
            ?hidden=${this.filterMode === "all" || visible > 0}
          >
            No matching services.
          </p>
        </div>
        <aside
          class="ui-editorial-aside status-history"
          aria-label="Archived announcements"
        >
          <h2 class="ui-rule-heading">Archived announcements</h2>
          <div data-status-history></div>
          <p
            class="status-history-message"
            data-status-history-message
            role="status"
            aria-live="polite"
            ?hidden=${!this.historyMessage}
          >
            ${this.historyMessage}
          </p>
          <div
            class="status-history-pagination"
            data-status-history-pagination
            ?hidden=${!this.historyPaginationVisible}
          >
            <button
              class="ui-link-btn"
              data-status-history-prev
              type="button"
              ?disabled=${this.historyPrevDisabled}
              @click=${this.handleHistoryPrev}
            >
              Previous
            </button>
            <span data-status-history-page>${this.historyPageLabel}</span>
            <button
              class="ui-link-btn"
              data-status-history-next
              type="button"
              ?disabled=${this.historyNextDisabled}
              @click=${this.handleHistoryNext}
            >
              Next
            </button>
          </div>
          <button
            class="ui-link-btn"
            data-status-history-retry
            type="button"
            ?hidden=${!this.historyRetryVisible}
            ?disabled=${this.historyRetryDisabled}
            @click=${this.handleHistoryRetry}
          >
            Retry
          </button>
        </aside>
        <aside
          class="ui-editorial-aside ui-editorial-aside--dock status-sidebar"
          aria-label="Service controls"
        >
          <div class="ui-control">
            <span class="ui-control-label">Sort</span>
            <site-dropdown
              label="Default"
              aria-label="Sort services"
              chevron
              data-status-sort
            ></site-dropdown>
          </div>
          <div class="ui-control">
            <span class="ui-control-label">Status</span>
            <site-dropdown
              label="All"
              aria-label="Filter services"
              chevron
              data-status-filter
            ></site-dropdown>
          </div>
        </aside>`;
    }
  }

  customElements.define(tagName, StatusPage);
})();
