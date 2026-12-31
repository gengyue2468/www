import { html } from "lit";
import { PageElement } from "../../hooks/page-element.ts";
import { useMedia, type MediaHandle } from "../../hooks/use-media.ts";
import { usePoll } from "../../hooks/use-poll.ts";
import { Marquee } from "../../hooks/marquee.ts";
import { bindChoices } from "../../lib/dom.ts";
import "../../ui/dropdown.ts";
import "../../ui/dialog.ts";
import { notifyError } from "../../lib/toast.ts";
import { formatTimeSeconds } from "../../lib/time.ts";
import type { VpsNode, VpsSnapshot } from "../../types/api.ts";
import type { DialogElement } from "../../types/elements.ts";
import {
  filterChoices,
  finite,
  flagCode,
  nameOrder,
  sortName,
  anchorId,
  statusOf,
  sortChoices,
  timestamp,
  type Choice,
} from "./format.ts";
import { updateFleet, setupFleet } from "./fleet.ts";
import {
  createMap,
  resetTransform,
  updateMap,
  type MapUnits,
  type VpsMap,
} from "./map.ts";
import { setupDialog } from "./dialog.ts";
import { createNode, type NodeView } from "./node.ts";
import { updateNode } from "./node-update.ts";
import { syncItems } from "./rows.ts";
import { createLiveData } from "./live.ts";

const MAP_DATA_URL = "__VPS_MAP_DATA_URL__";

(() => {
  const tagName = "vps-page";
  if (customElements.get(tagName)) return;

  type SortKey =
    | "name-asc"
    | "name-desc"
    | "cpuPercent"
    | "memoryPercent"
    | "diskPercent"
    | "uptimeSeconds";

  class VpsPage extends PageElement {
    static properties = {
      summary: { state: true },
      message: { state: true },
      retryVisible: { state: true },
      updatedText: { state: true },
      emptyVisible: { state: true },
    };

    declare summary: string;
    declare message: string;
    declare retryVisible: boolean;
    declare updatedText: string;
    declare emptyVisible: boolean;

    snapshot: VpsSnapshot | null = null;
    nodeViews = new Map<string, NodeView>();
    list: HTMLElement | null = null;
    fleet: HTMLElement | null = null;
    fleetMarquee: Marquee | null = null;
    mapRoot: HTMLElement | null = null;
    map: VpsMap | null = null;
    mapDialog: DialogElement | null = null;
    mapRestore: { parent: Node | null; next: Node | null } | null = null;
    mapPromise: Promise<void> | null = null;
    mapCountries: Set<string> | null = null;
    mapOpenRequested = false;
    initialHashHandled = false;
    live: ReturnType<typeof createLiveData> | null = null;
    sortKey: SortKey = "name-asc";
    filterKey = "all";
    highlightTimer: ReturnType<typeof setTimeout> | null = null;

    agePoll = usePoll(() => {
      if (!document.hidden && this.snapshot) this.applySnapshot(this.snapshot);
      this.agePoll.schedule(30000);
    });

    constructor() {
      super();
      this.classList.add("ui-editorial");
      this.summary = "My VPS";
      this.message = "Connecting…";
      this.retryVisible = false;
      this.updatedText = "";
      this.emptyVisible = false;
      this.nodeViews = new Map();
      this.sortKey = "name-asc";
      this.filterKey = "all";
    }

    protected onConnect(signal: AbortSignal) {
      this.list = this.querySelector<HTMLElement>("[data-vps-nodes]");
      if (!this.list) return;
      this.live = createLiveData({
        getSnapshot: () => this.snapshot,
        setSnapshot: (snapshot) => {
          this.snapshot = snapshot;
        },
        applySnapshot: (snapshot, changed) =>
          this.applySnapshot(snapshot, changed),
        setConnection: (message, retry) => this.setConnection(message, retry),
        notifyError: (message, errorOrDetail) =>
          notifyError(message, errorOrDetail),
        isConnected: () => this.isConnected,
      });
      this.fleet = this.querySelector<HTMLElement>("[data-vps-fleet]");
      if (this.fleet) {
        if (!this.fleetMarquee) this.fleetMarquee = setupFleet(this.fleet);
        this.fleetMarquee.connect();
      }
      const mapRoot = this.querySelector<HTMLElement>("[data-vps-map]");
      if (mapRoot) {
        this.mapRoot = mapRoot;
        if (this.map) setupDialog(this, mapRoot);
        mapRoot.addEventListener(
          "click",
          () => {
            if (!this.map) {
              this.mapOpenRequested = true;
              void this.loadMap();
            }
          },
          { signal },
        );
        mapRoot.addEventListener(
          "keydown",
          (event) => {
            if (!this.map && (event.key === "Enter" || event.key === " ")) {
              event.preventDefault();
              this.mapOpenRequested = true;
              void this.loadMap();
            }
          },
          { signal },
        );
        let mobile: MediaHandle | null = null;
        const placeMap = (isMobile = Boolean(mobile?.matches)) => {
          if (isMobile) {
            this.querySelector(".vps-overview")?.after(mapRoot);
            if (this.fleet) mapRoot.after(this.fleet);
          } else {
            this.querySelector(".vps-sidebar")?.append(mapRoot);
            if (this.fleet)
              this.querySelector(".vps-sidebar")?.append(this.fleet);
          }
        };
        mobile = useMedia(
          "(max-width: 760px)",
          (matches) => placeMap(matches),
          signal,
        );
        placeMap();
        if (!this.map) this.scheduleMapLoad();
      }
      for (const view of this.nodeViews.values()) view.marquee.connect();
      this.sortKey ||= "name-asc";
      this.filterKey ||= "all";
      this.setupChoices("sort", sortChoices);
      this.setupChoices("filter", filterChoices);
      window.addEventListener("hashchange", () => this.scrollToHash(), {
        signal,
      });
      window.addEventListener("pagehide", () => this.stopLive(), { signal });
      window.addEventListener(
        "pageshow",
        () => {
          if (!document.hidden && !this.live?.connected) this.startLive();
        },
        { signal },
      );
      document.addEventListener(
        "visibilitychange",
        () => {
          if (document.hidden) this.stopLive();
          else if (!this.live?.connected) this.startLive();
        },
        { signal },
      );
      this.agePoll.schedule(30000);
      this.startLive();
    }

    handleRetry = () => {
      this.startLive();
    };

    handleFleetClick = (event: Event) => {
      const button =
        event.target instanceof Element
          ? event.target.closest("[data-vps-jump]")
          : null;
      const id = button?.getAttribute("data-vps-jump");
      if (id) this.jumpToNode(id);
    };

    scheduleMapLoad() {
      if (!this.controller || !this.mapRoot || this.map || this.mapPromise)
        return;
      const load = () => {
        if (this.controller && !this.map) void this.loadMap();
      };
      if ("requestIdleCallback" in window)
        window.requestIdleCallback(load, { timeout: 1500 });
      else globalThis.setTimeout(load, 600);
    }

    loadMap(): Promise<void> | null {
      if (!this.controller || !this.mapRoot || this.map) return this.mapPromise;
      if (this.mapPromise) return this.mapPromise;
      const controller = this.controller;
      const root = this.mapRoot;
      const pending: Promise<void> = (async () => {
        const response = await fetch(MAP_DATA_URL, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const units = (await response.json()) as MapUnits;
        if (this.controller !== controller || !root.isConnected) return;
        this.map = createMap(root, units);
        setupDialog(this, root);
        if (this.mapCountries) updateMap(this.map, this.mapCountries);
        if (this.mapOpenRequested) {
          this.mapOpenRequested = false;
          root.click();
        }
      })()
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          console.error("VPS map could not be loaded:", error);
          notifyError("Failed to load server map.", error);
        })
        .finally(() => {
          if (this.mapPromise === pending) this.mapPromise = null;
        });
      this.mapPromise = pending;
      return pending;
    }

    protected onDisconnect() {
      for (const view of this.nodeViews?.values() || [])
        view.marquee.disconnect();
      this.fleetMarquee?.disconnect();
      this.stopLive();
      if (this.mapDialog?.open) {
        if (typeof this.mapDialog.close === "function") this.mapDialog.close();
        else this.mapDialog.removeAttribute("open");
      }
      if (this.mapRestore?.parent && this.mapRoot) {
        const { parent, next } = this.mapRestore;
        parent.insertBefore(
          this.mapRoot,
          next?.parentNode === parent ? next : null,
        );
        if (this.map) resetTransform(this.map);
      }
      this.mapDialog = null;
      this.mapRestore = null;
      this.mapPromise = null;
      this.mapOpenRequested = false;
      this.agePoll.cancel();
      if (this.highlightTimer !== null) clearTimeout(this.highlightTimer);
    }

    jumpToNode(id: string, updateHash = true) {
      let view = this.nodeViews?.get(id);
      if (!view) return;
      if (view.root.hidden && this.filterKey !== "all") {
        this.filterKey = "all";
        if (this.controller) this.setupChoices("filter", filterChoices);
        if (this.snapshot) this.applySnapshot(this.snapshot);
        view = this.nodeViews?.get(id);
        if (!view || view.root.hidden) return;
      }
      if (updateHash && view.anchorId) {
        const nextHash = `#${encodeURIComponent(view.anchorId)}`;
        if (window.location.hash !== nextHash)
          history.replaceState(null, "", nextHash);
      }
      const reduced = window.matchMedia?.(
        "(prefers-reduced-motion: reduce)",
      )?.matches;
      view.root.scrollIntoView({
        behavior: reduced ? "auto" : "smooth",
        block: "start",
      });
      for (const item of this.nodeViews.values())
        delete item.root.dataset.highlighted;
      void view.root.offsetWidth;
      view.root.dataset.highlighted = "";
      if (this.highlightTimer !== null) clearTimeout(this.highlightTimer);
      this.highlightTimer = setTimeout(() => {
        delete view.root.dataset.highlighted;
      }, 3000);
    }

    scrollToHash() {
      const raw = window.location.hash.slice(1);
      if (!raw || !this.nodeViews?.size) return;
      let target: string;
      try {
        target = decodeURIComponent(raw);
      } catch {
        return;
      }
      for (const [id, view] of this.nodeViews) {
        if (view.anchorId === target || id === target) {
          this.jumpToNode(id, false);
          return;
        }
      }
    }

    stopLive() {
      this.live?.close();
    }

    setConnection(message: string, retry = false) {
      this.message = message;
      this.retryVisible = Boolean(retry);
    }

    setupChoices(kind: "sort" | "filter", choices: readonly Choice[]) {
      const isSort = kind === "sort";
      const dropdown = this.querySelector(`[data-vps-${kind}]`);
      if (!dropdown || !this.controller) return;
      bindChoices(dropdown, {
        choices,
        value: isSort ? this.sortKey : this.filterKey,
        signal: this.controller.signal,
        onChange: (key) => {
          if (isSort) this.sortKey = key as SortKey;
          else this.filterKey = key;
          if (this.snapshot) this.applySnapshot(this.snapshot);
        },
      });
    }

    startLive() {
      if (!this.controller || !this.isConnected || document.hidden) {
        this.stopLive();
        return;
      }
      this.live?.connect();
    }

    applySnapshot(data: VpsSnapshot, changed: Set<string> | null = null) {
      if (
        !data ||
        !Array.isArray(data.nodes) ||
        !Number.isFinite(timestamp(data.generatedAt))
      )
        throw new Error("Invalid snapshot");
      const nodes = data.nodes
        .filter((node): node is VpsNode =>
          Boolean(node && typeof node.id === "string"),
        )
        .sort((a, b) => {
          const byName =
            nameOrder.compare(sortName(a), sortName(b)) ||
            nameOrder.compare(a.id, b.id);
          if (this.sortKey === "name-desc") return -byName;
          if (this.sortKey === "name-asc") return byName;
          const field = this.sortKey as
            "cpuPercent" | "memoryPercent" | "diskPercent" | "uptimeSeconds";
          const left = a[field];
          const right = b[field];
          if (!finite(left)) return finite(right) ? 1 : byName;
          if (!finite(right)) return -1;
          return right - left || byName;
        });
      const up = nodes.filter((node) => node.status === "up").length;
      this.summary = nodes.length
        ? `${up} of ${nodes.length} servers up.`
        : "No servers.";
      if (this.fleet) updateFleet(this.fleet, nodes, up, this.fleetMarquee);
      const usedAnchors = new Set<string>();
      const anchorIds = new Map<string, string>();
      for (const node of nodes) {
        const base = anchorId(node);
        let candidate = base;
        if (usedAnchors.has(candidate))
          candidate = `${base}-${String(node.id).replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
        usedAnchors.add(candidate);
        anchorIds.set(node.id, candidate);
      }
      const list =
        this.list || this.querySelector<HTMLElement>("[data-vps-nodes]");
      if (list) {
        syncItems(
          list,
          this.nodeViews,
          nodes,
          (node) => node.id,
          createNode,
          (view, node) => {
            if (!changed || changed.has(node.id))
              updateNode(view, node, anchorIds.get(node.id) ?? "");
          },
        );
      }
      if (!this.initialHashHandled) {
        this.initialHashHandled = true;
        if (window.location.hash) this.scrollToHash();
      }
      let visible = 0;
      const countries = new Set<string>();
      for (const node of nodes) {
        const shown =
          this.filterKey === "all" || statusOf(node) === this.filterKey;
        const view = this.nodeViews.get(node.id);
        if (view) view.root.hidden = !shown;
        if (shown) {
          visible++;
          const code = flagCode(node.name);
          if (code) countries.add(code);
        }
      }
      this.mapCountries = countries;
      if (this.map) updateMap(this.map, countries);
      else if (this.mapRoot) this.scheduleMapLoad();
      this.emptyVisible = nodes.length > 0 && visible === 0;
      this.updatedText = `Snapshot ${formatTimeSeconds(new Date(data.generatedAt))}`;
    }

    render() {
      return html` <div class="ui-editorial-main">
          <div class="vps-overview">
            <p data-vps-summary>${this.summary}</p>
            <p
              class="vps-connection"
              data-vps-message
              role="status"
              aria-live="polite"
            >
              ${this.message}
            </p>
          </div>
          <div class="vps-nodes" data-vps-nodes></div>
          <p class="vps-updated" data-vps-updated>${this.updatedText}</p>
          <button
            class="ui-link-btn"
            data-vps-retry
            type="button"
            ?hidden=${!this.retryVisible}
            @click=${this.handleRetry}
          >
            Retry
          </button>
          <p class="vps-empty" data-vps-empty ?hidden=${!this.emptyVisible}>
            No matching servers.
          </p>
        </div>
        <aside
          class="ui-editorial-aside ui-editorial-aside--sticky ui-editorial-aside--dock vps-sidebar"
          aria-label="Server controls"
        >
          <div class="ui-control">
            <span class="ui-control-label">Sort</span>
            <site-dropdown
              label="Name A–Z"
              aria-label="Sort servers"
              chevron
              data-vps-sort
            ></site-dropdown>
          </div>
          <div class="ui-control">
            <span class="ui-control-label">Status</span>
            <site-dropdown
              label="All"
              aria-label="Filter servers"
              chevron
              data-vps-filter
            ></site-dropdown>
          </div>
          <figure class="vps-map" data-vps-map hidden>
            <div data-vps-map-graphic></div>
          </figure>
          <div
            class="vps-fleet"
            data-vps-fleet
            hidden
            aria-label="Fleet overview"
            @click=${this.handleFleetClick}
          >
            <div class="vps-fleet-section">
              <h2>Resources</h2>
              <dl>
                <div>
                  <dt>Servers</dt>
                  <dd data-vps-fleet-servers></dd>
                </div>
                <div data-vps-fleet-states-row hidden>
                  <dt>Other states</dt>
                  <dd data-vps-fleet-states></dd>
                </div>
                <div>
                  <dt title="Regions inferred from flag emoji in server names.">
                    Regions
                  </dt>
                  <dd data-vps-fleet-regions></dd>
                </div>
                <div>
                  <dt>CPU cores</dt>
                  <dd data-vps-fleet-cores></dd>
                </div>
                <div>
                  <dt
                    title="CPU usage weighted by logical CPU threads for online servers with recent data."
                  >
                    CPU usage
                  </dt>
                  <dd data-vps-fleet-cpu-usage></dd>
                </div>
                <div>
                  <dt
                    title="1 / 5 / 15 minute load averages per logical CPU, for online servers with recent data."
                  >
                    Load / CPU
                  </dt>
                  <dd data-vps-fleet-load></dd>
                </div>
                <div>
                  <dt>Memory</dt>
                  <dd data-vps-fleet-memory></dd>
                </div>
                <div>
                  <dt>Disk</dt>
                  <dd data-vps-fleet-disk></dd>
                </div>
              </dl>
            </div>
            <div class="vps-fleet-section">
              <h2 title="Online servers with recent node data.">
                Highest usage
              </h2>
              <dl>
                <div>
                  <dt>CPU</dt>
                  <dd data-vps-fleet-high-cpu></dd>
                </div>
                <div>
                  <dt>Memory</dt>
                  <dd data-vps-fleet-high-memory></dd>
                </div>
                <div>
                  <dt>Disk</dt>
                  <dd data-vps-fleet-high-disk></dd>
                </div>
              </dl>
            </div>
            <div class="vps-fleet-section">
              <h2>Traffic</h2>
              <dl>
                <div>
                  <dt>Inbound</dt>
                  <dd data-vps-fleet-inbound></dd>
                </div>
                <div>
                  <dt>Outbound</dt>
                  <dd data-vps-fleet-outbound></dd>
                </div>
                <div>
                  <dt
                    title="Sum of reported interface counters, including virtual interfaces; counters can reset."
                  >
                    Interface RX total
                  </dt>
                  <dd data-vps-fleet-received></dd>
                </div>
                <div>
                  <dt
                    title="Sum of reported interface counters, including virtual interfaces; counters can reset."
                  >
                    Interface TX total
                  </dt>
                  <dd data-vps-fleet-sent></dd>
                </div>
              </dl>
            </div>
          </div>
        </aside>
        <site-dialog
          data-vps-map-dialog
          label="Expanded server map"
          close-label="Close map"
          dialog-class="vps-map-dialog"
        >
          <div class="vps-map-tools" aria-label="Map controls">
            <button data-vps-map-zoom-in type="button" aria-label="Zoom in">
              <svg aria-hidden="true" viewBox="0 0 16 16">
                <path d="M8 3v10M3 8h10"></path>
              </svg>
            </button>
            <button data-vps-map-zoom-out type="button" aria-label="Zoom out">
              <svg aria-hidden="true" viewBox="0 0 16 16">
                <path d="M3 8h10"></path>
              </svg>
            </button>
            <button
              data-vps-map-zoom-reset
              type="button"
              aria-label="Reset map zoom"
            >
              <svg aria-hidden="true" viewBox="0 0 16 16">
                <path d="M3 6V3h3M3.5 3.5A5.5 5.5 0 1 1 2.7 10"></path>
              </svg>
            </button>
          </div>
          <div data-vps-map-dialog-content></div>
        </site-dialog>`;
    }
  }

  customElements.define(tagName, VpsPage);
})();
