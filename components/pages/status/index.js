import { bindDropdownChoices, el as element } from "../../ui/dom.js";
import "../../ui/site-dropdown.js";
import { MarqueeController } from "../../ui/marquee.js";
import { notifyError } from "../../ui/toast.js";
import { HttpError, apiJson } from "../../ui/request.js";
import { formatShortDateTime, renderMonitor, stateInfo } from "./render.js";

const INCIDENT_RENDERER_URL = "__STATUS_INCIDENT_RENDERER_URL__";
let incidentRendererModule;
const loadIncidentRenderer = () => {
  if (!incidentRendererModule) {
    incidentRendererModule = import(INCIDENT_RENDERER_URL).catch(error => {
      incidentRendererModule = null;
      throw error;
    });
  }
  return incidentRendererModule;
};

(() => {
  const tagName = "status-page";
  if (customElements.get(tagName)) return;

  const DEFAULT_REFRESH_INTERVAL = 60000;
  const MIN_REFRESH_INTERVAL = 1000;
  const MAX_REFRESH_INTERVAL = 2_147_483_647;
  const REQUEST_TIMEOUT = 12000;

  function parseInterval(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    if (typeof value !== "string") return NaN;
    const text = value.trim().toLowerCase();
    if (!text) return NaN;
    if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
    const units = { ms: 1, s: 1000, m: 60000, h: 3600000 };
    let total = 0;
    let consumed = 0;
    for (const match of text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h)/g)) {
      if (match.index !== consumed) return NaN;
      total += Number(match[1]) * units[match[2]];
      consumed += match[0].length;
    }
    return consumed > 0 && consumed === text.length ? total : NaN;
  }

  function normalizeRefreshInterval(value) {
    let interval = parseInterval(value);
    if (!Number.isFinite(interval) || interval <= 0) return DEFAULT_REFRESH_INTERVAL;
    // Accept seconds (e.g. 30) or milliseconds (e.g. 30000).
    const explicitUnit = typeof value === "string" && /[a-z]/i.test(value);
    if (!explicitUnit && interval < 1000) interval *= 1000;
    return Math.min(MAX_REFRESH_INTERVAL, Math.max(MIN_REFRESH_INTERVAL, Math.round(interval)));
  }

  const nameOrder = new Intl.Collator("en", { sensitivity: "base", numeric: true });
  const sortChoices = [["default", "Default"], ["name-asc", "Name A–Z"], ["name-desc", "Name Z–A"],
    ["uptime", "24h uptime ↓"], ["latency", "Latency ↑"]];
  const filterChoices = [["all", "All"], ["up", "Operational"], ["down", "Down"],
    ["unknown", "Unknown"]];

  const TEMPLATE = `
    <div class="ui-editorial-main">
      <p class="status-message" data-status-message role="status" aria-live="polite">Loading status…</p>
      <div class="status-overview" data-status-overview></div>
      <section class="status-current-incidents" data-status-current hidden aria-label="Current announcements"></section>
      <div class="status-notices" data-status-notices></div>
      <div class="status-groups" data-status-groups></div>
      <p class="status-updated" data-status-updated hidden></p>
      <button class="ui-link-btn status-retry" data-status-retry type="button" hidden>Retry</button>
      <p class="status-empty" data-status-empty hidden>No matching services.</p>
    </div>
    <aside class="ui-editorial-aside status-history" aria-label="Archived announcements">
      <h2 class="ui-rule-heading">Archived announcements</h2>
      <div data-status-history></div>
      <p class="status-history-message" data-status-history-message role="status" aria-live="polite">Loading announcements…</p>
      <div class="status-history-pagination" data-status-history-pagination hidden>
        <button class="ui-link-btn" data-status-history-prev type="button">Previous</button>
        <span data-status-history-page></span>
        <button class="ui-link-btn" data-status-history-next type="button">Next</button>
      </div>
      <button class="ui-link-btn" data-status-history-retry type="button" hidden>Retry</button>
    </aside>
    <aside class="ui-editorial-aside ui-editorial-aside--dock status-sidebar" aria-label="Service controls">
      <div class="ui-control">
        <span class="ui-control-label">Sort</span>
        <site-dropdown label="Default" aria-label="Sort services" chevron data-status-sort></site-dropdown>
      </div>
      <div class="ui-control">
        <span class="ui-control-label">Status</span>
        <site-dropdown label="All" aria-label="Filter services" chevron data-status-filter></site-dropdown>
      </div>
    </aside>`;

  class StatusPage extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;
      if (!this.built) {
        this.built = true;
        this.classList.add("ui-editorial");
        this.innerHTML = TEMPLATE;
        customElements.upgrade?.(this);
      }
      this.heading = this.closest("section")?.querySelector(":scope > h1");
      this.overview = this.querySelector("[data-status-overview]");
      this.notices = this.querySelector("[data-status-notices]");
      this.groups = this.querySelector("[data-status-groups]");
      this.updated = this.querySelector("[data-status-updated]");
      this.message = this.querySelector("[data-status-message]");
      this.retry = this.querySelector("[data-status-retry]");
      this.empty = this.querySelector("[data-status-empty]");
      this.currentIncidents = this.querySelector("[data-status-current]");
      this.history = this.querySelector("[data-status-history]");
      this.historyMessage = this.querySelector("[data-status-history-message]");
      this.historyPagination = this.querySelector("[data-status-history-pagination]");
      this.historyPrev = this.querySelector("[data-status-history-prev]");
      this.historyNext = this.querySelector("[data-status-history-next]");
      this.historyPage = this.querySelector("[data-status-history-page]");
      this.historyRetry = this.querySelector("[data-status-history-retry]");
      if (!this.overview || !this.notices || !this.groups || !this.message || !this.retry) return;
      this.controller = new AbortController();
      this.sortKey ||= "default";
      this.filterKey ||= "all";
      this.setupChoices("sort", sortChoices);
      this.setupChoices("filter", filterChoices);
      this.retry.addEventListener("click", () => { void this.load(); }, { signal: this.controller.signal });
      this.historyPrev?.addEventListener("click", () => this.moveIncidentPage(-1), { signal: this.controller.signal });
      this.historyNext?.addEventListener("click", () => this.moveIncidentPage(1), { signal: this.controller.signal });
      this.historyRetry?.addEventListener("click", () => {
        if (this.incidentRendererRetry) void this.renderIncidents();
        else void this.loadIncidents(this.incidentRetryCursor, this.incidentRetryPage);
      }, { signal: this.controller.signal });
      void this.load();
    }

    disconnectedCallback() {
      for (const marquee of this.marquees || []) marquee.disconnect();
      this.marquees = [];
      this.requestController?.abort();
      this.incidentRequest?.abort();
      this.controller?.abort();
      this.controller = null;
      this.loading = false;
      this.incidentLoading = false;
      this.incidentRenderVersion = (this.incidentRenderVersion || 0) + 1;
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }

    setMessage(message) {
      this.message.textContent = message;
      this.message.hidden = !message;
    }

    setupChoices(kind, choices) {
      const isSort = kind === "sort";
      bindDropdownChoices(this.querySelector(`[data-status-${kind}]`), {
        choices,
        value: isSort ? this.sortKey : this.filterKey,
        signal: this.controller.signal,
        onChange: key => {
          if (isSort) this.sortKey = key;
          else this.filterKey = key;
          if (this.data) this.render(this.data);
        },
      });
    }

    scheduleRefresh() {
      clearTimeout(this.refreshTimer);
      const delay = this.refreshInterval || DEFAULT_REFRESH_INTERVAL;
      this.refreshTimer = setTimeout(() => { void this.load({ incidents: false }); }, delay);
    }

    async load({ incidents = true } = {}) {
      if (this.loading || !this.controller) return;
      if (incidents) void this.loadIncidents();
      const controller = this.controller;
      const request = new AbortController();
      const abort = () => request.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      this.requestController = request;
      this.loading = true;
      this.retry.hidden = true;
      if (!this.loaded) this.setMessage("Loading status…");

      try {
        const data = await apiJson("/gatus/status", {
          signal: request.signal,
          timeout: REQUEST_TIMEOUT,
          label: "Status",
        });
        if (request.signal.aborted || this.controller !== controller) return;
        if (!data || !Array.isArray(data.publicGroupList) || !data.summary || !data.overall) throw new Error("Invalid status response");
        this.data = data;
        this.refreshInterval = normalizeRefreshInterval(data.autoRefreshInterval);
        this.render(data);
        if (this.updated) {
          const time = element("time", "", formatShortDateTime(new Date()));
          time.dateTime = new Date().toISOString();
          this.updated.replaceChildren(document.createTextNode("Last updated at "), time);
          this.updated.hidden = false;
        }
        this.loaded = true;
        this.setMessage("");
        this.scheduleRefresh();
      } catch (error) {
        if (request.signal.aborted || this.controller !== controller) return;
        this.setMessage(this.loaded ? "Update failed. Showing the last available results." : "Status is unavailable. Please try again.");
        this.retry.hidden = false;
        notifyError(this.loaded ? "Failed to refresh status." : "Failed to load status.", error);
        this.scheduleRefresh();
      } finally {
        controller.signal.removeEventListener("abort", abort);
        if (this.requestController === request) this.requestController = null;
        if (this.controller === controller) this.loading = false;
      }
    }

    render(data) {
      this.renderOverview(data);
      this.renderNotices(data);
      this.groups.replaceChildren();
      const heartbeatList = data.heartbeatList && typeof data.heartbeatList === "object" ? data.heartbeatList : {};
      let visible = 0;
      for (const groupData of data.publicGroupList) {
        const allMonitors = Array.isArray(groupData?.monitorList) ? groupData.monitorList : [];
        const monitors = allMonitors.filter(monitor => this.filterKey === "all" || stateInfo(monitor?.status).className === this.filterKey);
        if (!monitors.length && this.filterKey !== "all") continue;
        if (this.sortKey !== "default") monitors.sort((a, b) => {
          const byName = nameOrder.compare(String(a?.name || ""), String(b?.name || ""));
          if (this.sortKey === "name-asc") return byName;
          if (this.sortKey === "name-desc") return -byName;
          const field = this.sortKey === "uptime" ? "uptime24h" : "ping";
          const left = a?.[field];
          const right = b?.[field];
          const leftValid = typeof left === "number" && Number.isFinite(left) && left >= 0;
          const rightValid = typeof right === "number" && Number.isFinite(right) && right >= 0;
          if (!leftValid) return rightValid ? 1 : byName;
          if (!rightValid) return -1;
          return (this.sortKey === "uptime" ? right - left : left - right) || byName;
        });
        const group = element("section", "status-group");
        const groupHeading = element("h2", "ui-rule-heading status-group-title");
        if (typeof groupData?.name === "string" && groupData.name) {
          const link = element("a", "", groupData.name);
          link.href = `https://status.gy.run/endpoints#endpoint-group-${encodeURIComponent(groupData.name)}`;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          groupHeading.append(link);
        } else {
          groupHeading.textContent = "Services";
        }
        group.append(groupHeading);
        const list = element("div", "status-service-list");
        for (const monitor of monitors) list.append(renderMonitor(monitor, heartbeatList[String(monitor?.id)]));
        visible += monitors.length;
        if (list.childElementCount) group.append(list);
        else group.append(element("p", "status-empty", "No services to display."));
        this.groups.append(group);
      }
      if (this.empty) this.empty.hidden = this.filterKey === "all" || visible > 0;
    }

    renderOverview(data) {
      const label = typeof data.overall?.label === "string" ? data.overall.label.trim() : "";
      const summary = data.summary || {};
      if (this.heading) this.heading.textContent = label || "Status unknown";
      const description = `${summary.up || 0} of ${summary.total || 0} services operational.`;
      this.overview.replaceChildren(element("p", "status-summary", !this.heading && label ? `${label} — ${description}` : description));
    }

    renderNotices(data) {
      this.notices.replaceChildren();
      const maintenance = Array.isArray(data.maintenanceList) ? data.maintenanceList : [];
      const notices = maintenance.map(item => ({ item, className: "maintenance", label: "Maintenance" }));
      this.notices.hidden = notices.length === 0;
      for (const notice of notices) {
        const item = notice.item || {};
        const article = element("article", `status-notice is-${notice.className}`);
        article.append(element("strong", "status-notice-kind", notice.label));
        article.append(element("span", "status-notice-title", String(item.title || item.name || item.message || "Status update")));
        const description = item.description || item.message;
        if (description && description !== item.title && description !== item.name) article.append(element("p", "status-notice-description", String(description)));
        this.notices.append(article);
      }
    }

    moveIncidentPage(direction) {
      if (this.incidentLoading) return;
      const index = (this.incidentPageIndex || 0) + direction;
      if (index < 0) return;
      if (this.incidentPages?.[index]) {
        this.incidentPageIndex = index;
        this.historyRetry.hidden = true;
        void this.renderIncidents();
      } else {
        const page = this.incidentPages?.[this.incidentPageIndex || 0];
        if (direction === 1 && page?.hasMore) void this.loadIncidents(page.nextCursor, index);
      }
    }

    async loadIncidents(cursor = null, pageIndex = null) {
      if (!this.controller || !this.currentIncidents || !this.history || !this.historyMessage || !this.historyPagination || !this.historyPrev || !this.historyNext || !this.historyPage || !this.historyRetry || this.incidentLoading) return;
      const controller = this.controller;
      const request = new AbortController();
      let restart = false;
      const abort = () => request.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      this.incidentRequest = request;
      this.incidentLoading = true;
      this.historyPrev.disabled = true;
      this.historyNext.disabled = true;
      this.historyRetry.disabled = true;
      if (!this.incidentLoaded || pageIndex !== null) this.historyMessage.textContent = "Loading announcements…";
      try {
        const query = cursor === null ? "" : `?${new URLSearchParams({ cursor })}`;
        const data = await apiJson(`/gatus/incident${query}`, {
          signal: request.signal,
          timeout: REQUEST_TIMEOUT,
          label: "Announcements",
        });
        if (request.signal.aborted || this.controller !== controller) return;
        if (!data || !Array.isArray(data.current) || !Array.isArray(data.history) || typeof data.hasMore !== "boolean" ||
            (data.hasMore && (typeof data.nextCursor !== "string" || !data.nextCursor || data.nextCursor === cursor))) throw new Error("Invalid announcement response");
        this.incidentCurrent = data.current;
        this.incidentPages ||= [];
        if (pageIndex !== null) {
          this.incidentPages[pageIndex] = { history: data.history, hasMore: data.hasMore, nextCursor: data.nextCursor };
          this.incidentPageIndex = pageIndex;
        } else if (!this.incidentLoaded || !this.incidentPageIndex) {
          this.incidentPages = [{ history: data.history, hasMore: data.hasMore, nextCursor: data.nextCursor }];
          this.incidentPageIndex = 0;
        }
        this.incidentLoaded = true;
        this.historyRetry.hidden = true;
        void this.renderIncidents(controller);
      } catch (error) {
        if (request.signal.aborted || this.controller !== controller) return;
        if (cursor !== null && error instanceof HttpError && (error.status === 400 || error.status === 409)) {
          restart = true;
          return;
        }
        this.incidentRendererRetry = false;
        this.incidentRetryCursor = cursor;
        this.incidentRetryPage = pageIndex;
        this.historyMessage.textContent = this.incidentLoaded ? "Could not update announcements. Showing available results." : "Announcements unavailable.";
        this.historyRetry.hidden = false;
        notifyError(this.incidentLoaded ? "Failed to refresh announcements." : "Failed to load announcements.", error);
      } finally {
        controller.signal.removeEventListener("abort", abort);
        if (this.incidentRequest === request) this.incidentRequest = null;
        if (this.controller === controller) {
          this.incidentLoading = false;
          this.historyRetry.disabled = false;
          const page = this.incidentPages?.[this.incidentPageIndex || 0];
          this.historyPrev.disabled = !this.incidentPageIndex;
          this.historyNext.disabled = !page?.hasMore;
          if (restart) {
            this.incidentLoaded = false;
            this.incidentPageIndex = 0;
            this.incidentPages = [];
            void this.loadIncidents();
          }
        }
      }
    }

    async renderIncidents(controller = this.controller) {
      if (!controller || this.controller !== controller) return;
      const version = (this.incidentRenderVersion || 0) + 1;
      this.incidentRenderVersion = version;
      let renderIncident;
      try {
        ({ renderIncident } = await loadIncidentRenderer());
      } catch (error) {
        if (this.controller !== controller || this.incidentRenderVersion !== version) return;
        this.incidentRendererRetry = true;
        this.historyMessage.textContent = "Announcements unavailable.";
        this.historyRetry.hidden = false;
        notifyError("Failed to load announcements.", error);
        return;
      }
      if (this.controller !== controller || this.incidentRenderVersion !== version) return;
      this.incidentRendererRetry = false;
      this.historyRetry.hidden = true;
      for (const marquee of this.marquees || []) marquee.disconnect();
      this.marquees = [];
      const mountIncident = (container, item) => {
        const node = renderIncident(item);
        container.append(node);
        const marquee = new MarqueeController(node, node);
        marquee.connect();
        this.marquees.push(marquee);
      };
      const current = this.incidentCurrent.filter(item => item && typeof item.message === "string");
      this.currentIncidents.hidden = !current.length;
      this.currentIncidents.replaceChildren();
      if (current.length) {
        this.currentIncidents.append(element("h2", "ui-rule-heading status-incident-heading", "Announcements"));
        for (const item of current) mountIncident(this.currentIncidents, item);
      }
      const index = this.incidentPageIndex || 0;
      const page = this.incidentPages[index];
      const history = page.history.filter(item => item && typeof item.message === "string");
      this.history.replaceChildren();
      for (const item of history) mountIncident(this.history, item);
      this.historyMessage.textContent = history.length ? "" : "No archived announcements.";
      this.historyPagination.hidden = index === 0 && !page.hasMore;
      this.historyPage.textContent = `Page ${index + 1}`;
      this.historyPrev.disabled = index === 0;
      this.historyNext.disabled = !page.hasMore;
    }
  }

  customElements.define(tagName, StatusPage);
})();
