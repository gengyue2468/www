import { MarqueeController, createMarquee } from "../../ui/marquee.js";
import { bindDropdownChoices, el as element } from "../../ui/dom.js";
import "../../ui/site-dropdown.js";
import "../../ui/site-dialog.js";
import { notifyError } from "../../ui/toast.js";
import {
  bytes,
  cpuAggregate,
  formatSnapshotDate,
  filterChoices,
  finite,
  flagCode,
  fleetValue,
  highestUsage,
  interfaceTotal,
  nameOrder,
  nameSortKey,
  nodeAnchorId,
  nodeStatus,
  number,
  rate,
  sortChoices,
  stale,
  states,
  timestamp,
  write,
  writeName,
} from "./format.js";
import { applyMapTransform, createMap, mapPoint, resetMapTransform, updateMap, zoomMap } from "./map.js";
import { createNode, syncItems, updateNode } from "./node-view.js";
import { applyPatch } from "./stream-state.js";
import { apiUrl } from "../../ui/api.js";
import { requestJson } from "../../ui/request.js";

const MAP_DATA_URL = "__VPS_MAP_DATA_URL__";

(() => {
  const tagName = "vps-page";
  if (customElements.get(tagName)) return;

  const TEMPLATE = `
    <div class="ui-editorial-main">
      <div class="vps-overview">
        <p data-vps-summary>My VPS</p>
        <p class="vps-connection" data-vps-message role="status" aria-live="polite">Connecting…</p>
      </div>
      <div class="vps-nodes" data-vps-nodes></div>
      <p class="vps-updated" data-vps-updated></p>
      <button class="ui-link-btn" data-vps-retry type="button" hidden>Retry</button>
      <p class="vps-empty" data-vps-empty hidden>No matching servers.</p>
    </div>
    <aside class="ui-editorial-aside ui-editorial-aside--sticky ui-editorial-aside--dock vps-sidebar" aria-label="Server controls">
      <div class="ui-control">
        <span class="ui-control-label">Sort</span>
        <site-dropdown label="Name A–Z" aria-label="Sort servers" chevron data-vps-sort></site-dropdown>
      </div>
      <div class="ui-control">
        <span class="ui-control-label">Status</span>
        <site-dropdown label="All" aria-label="Filter servers" chevron data-vps-filter></site-dropdown>
      </div>
      <figure class="vps-map" data-vps-map hidden>
        <div data-vps-map-graphic></div>
      </figure>
      <div class="vps-fleet" data-vps-fleet hidden aria-label="Fleet overview">
        <div class="vps-fleet-section">
          <h2>Resources</h2>
          <dl>
            <div><dt>Servers</dt><dd data-vps-fleet-servers></dd></div>
            <div data-vps-fleet-states-row hidden><dt>Other states</dt><dd data-vps-fleet-states></dd></div>
            <div><dt title="Regions inferred from flag emoji in server names.">Regions</dt><dd data-vps-fleet-regions></dd></div>
            <div><dt>CPU cores</dt><dd data-vps-fleet-cores></dd></div>
            <div><dt title="CPU usage weighted by logical CPU threads for online servers with recent data.">CPU usage</dt><dd data-vps-fleet-cpu-usage></dd></div>
            <div><dt title="1 / 5 / 15 minute load averages per logical CPU, for online servers with recent data.">Load / CPU</dt><dd data-vps-fleet-load></dd></div>
            <div><dt>Memory</dt><dd data-vps-fleet-memory></dd></div>
            <div><dt>Disk</dt><dd data-vps-fleet-disk></dd></div>
          </dl>
        </div>
        <div class="vps-fleet-section">
          <h2 title="Online servers with recent node data.">Highest usage</h2>
          <dl>
            <div><dt>CPU</dt><dd data-vps-fleet-high-cpu></dd></div>
            <div><dt>Memory</dt><dd data-vps-fleet-high-memory></dd></div>
            <div><dt>Disk</dt><dd data-vps-fleet-high-disk></dd></div>
          </dl>
        </div>
        <div class="vps-fleet-section">
          <h2>Traffic</h2>
          <dl>
            <div><dt>Inbound</dt><dd data-vps-fleet-inbound></dd></div>
            <div><dt>Outbound</dt><dd data-vps-fleet-outbound></dd></div>
            <div><dt title="Sum of reported interface counters, including virtual interfaces; counters can reset.">Interface RX total</dt><dd data-vps-fleet-received></dd></div>
            <div><dt title="Sum of reported interface counters, including virtual interfaces; counters can reset.">Interface TX total</dt><dd data-vps-fleet-sent></dd></div>
          </dl>
        </div>
      </div>
    </aside>
    <site-dialog data-vps-map-dialog label="Expanded server map" close-label="Close map" dialog-class="vps-map-dialog">
      <div class="vps-map-tools" aria-label="Map controls">
        <button data-vps-map-zoom-in type="button" aria-label="Zoom in"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10"></path></svg></button>
        <button data-vps-map-zoom-out type="button" aria-label="Zoom out"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M3 8h10"></path></svg></button>
        <button data-vps-map-zoom-reset type="button" aria-label="Reset map zoom"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M3 6V3h3M3.5 3.5A5.5 5.5 0 1 1 2.7 10"></path></svg></button>
      </div>
      <div data-vps-map-dialog-content></div>
    </site-dialog>`;

  class VpsPage extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;
      if (!this.built) {
        this.built = true;
        this.classList.add("ui-editorial");
        this.innerHTML = TEMPLATE;
        customElements.upgrade?.(this);
      }
      this.list = this.querySelector("[data-vps-nodes]");
      this.message = this.querySelector("[data-vps-message]");
      this.retry = this.querySelector("[data-vps-retry]");
      this.updated = this.querySelector("[data-vps-updated]");
      this.summary = this.querySelector("[data-vps-summary]");
      if (!this.list || !this.message || !this.retry || !this.summary || !this.updated) return;
      this.controller = new AbortController();
      const mapRoot = this.querySelector("[data-vps-map]");
      this.fleet = this.querySelector("[data-vps-fleet]");
      if (this.fleet) {
        if (!this.fleetMarquee) {
          for (const value of this.fleet.querySelectorAll("dd")) {
            const content = createMarquee();
            content.source.textContent = value.textContent;
            if (value.hasAttribute("data-vps-fleet-high-cpu") || value.hasAttribute("data-vps-fleet-high-memory") || value.hasAttribute("data-vps-fleet-high-disk")) {
              const button = element("button", "vps-fleet-jump");
              button.type = "button";
              button.disabled = true;
              button.append(content.root);
              value.replaceChildren(button);
            } else {
              value.replaceChildren(content.root);
            }
          }
          this.fleetMarquee = new MarqueeController(this.fleet, this.fleet, { preserveUpdates: true });
        }
        this.fleetMarquee.connect();
        this.fleet.addEventListener("click", event => {
          const button = event.target instanceof Element ? event.target.closest("[data-vps-jump]") : null;
          const id = button?.getAttribute("data-vps-jump");
          if (id) this.jumpToNode(id);
        }, { signal: this.controller.signal });
      }
      if (mapRoot) {
        this.mapRoot = mapRoot;
        if (this.map) this.setupMapDialog(mapRoot);
        mapRoot.addEventListener("click", () => {
          if (!this.map) {
            this.mapOpenRequested = true;
            void this.loadMap();
          }
        }, { signal: this.controller.signal });
        mapRoot.addEventListener("keydown", event => {
          if (!this.map && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            this.mapOpenRequested = true;
            void this.loadMap();
          }
        }, { signal: this.controller.signal });
        const mobile = window.matchMedia("(max-width: 760px)");
        const placeMap = () => {
          if (mobile.matches) {
            this.querySelector(".vps-overview")?.after(mapRoot);
            if (this.fleet) mapRoot.after(this.fleet);
          } else {
            this.querySelector(".vps-sidebar")?.append(mapRoot);
            if (this.fleet) this.querySelector(".vps-sidebar")?.append(this.fleet);
          }
        };
        mobile.addEventListener("change", placeMap, { signal: this.controller.signal });
        placeMap();
        if (!this.map) this.scheduleMapLoad();
      }
      this.nodeViews ||= new Map();
      for (const view of this.nodeViews.values()) view.marquee.connect();
      this.sortKey ||= "name-asc";
      this.filterKey ||= "all";
      this.setupChoices("sort", sortChoices);
      this.setupChoices("filter", filterChoices);
      this.retry.addEventListener("click", () => this.connectStream(), { signal: this.controller.signal });
      window.addEventListener("hashchange", () => this.scrollToHash(), { signal: this.controller.signal });
      window.addEventListener("pagehide", () => this.closeStream(), { signal: this.controller.signal });
      window.addEventListener("pageshow", () => { if (!document.hidden && !this.streamSource && !this.fallbackController) this.connectStream(); }, { signal: this.controller.signal });
      document.addEventListener("visibilitychange", () => {
        if (document.hidden) this.closeStream();
        else if (!this.streamSource && !this.fallbackController) this.connectStream();
      }, { signal: this.controller.signal });
      this.ageTimer = setInterval(() => { if (!document.hidden && this.snapshot) this.applySnapshot(this.snapshot); }, 30000);
      this.connectStream();
    }

    scheduleMapLoad() {
      if (!this.controller || !this.mapRoot || this.map || this.mapPromise) return;
      const load = () => {
        if (this.controller && !this.map) void this.loadMap();
      };
      if ("requestIdleCallback" in window) window.requestIdleCallback(load, { timeout: 1500 });
      else window.setTimeout(load, 600);
    }

    async loadMap() {
      if (!this.controller || !this.mapRoot || this.map) return this.mapPromise;
      if (this.mapPromise) return this.mapPromise;
      const controller = this.controller;
      const root = this.mapRoot;
      const pending = (async () => {
        const response = await fetch(MAP_DATA_URL, { signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const units = await response.json();
        if (this.controller !== controller || !root.isConnected) return;
        this.map = createMap(root, units);
        this.setupMapDialog(root);
        if (this.mapCountries) updateMap(this.map, this.mapCountries);
        if (this.mapOpenRequested) {
          this.mapOpenRequested = false;
          root.click();
        }
      })().catch(error => {
        if (controller.signal.aborted) return;
        console.error("VPS map could not be loaded:", error);
        notifyError("Failed to load server map.", error);
      }).finally(() => {
        if (this.mapPromise === pending) this.mapPromise = null;
      });
      this.mapPromise = pending;
      return pending;
    }

    setupMapDialog(mapRoot) {
      if (this.mapDialog || !this.map || !this.controller) return;
      const dialog = this.querySelector("[data-vps-map-dialog]");
      if (dialog) customElements.upgrade?.(dialog);
      const content = dialog?.querySelector("[data-vps-map-dialog-content]");
      const close = dialog?.querySelector("[data-dialog-close]");
      const zoomIn = dialog?.querySelector("[data-vps-map-zoom-in]");
      const zoomOut = dialog?.querySelector("[data-vps-map-zoom-out]");
      const zoomReset = dialog?.querySelector("[data-vps-map-zoom-reset]");
      if (!dialog || !content || !close || !zoomIn || !zoomOut || !zoomReset) return;
      this.mapDialog = dialog;
      const map = this.map;
      const { signal } = this.controller;
      const open = () => {
        if (dialog.open) return;
        this.mapRestore = { parent: mapRoot.parentNode, next: mapRoot.nextSibling };
        content.append(mapRoot);
        if (typeof dialog.showModal === "function") dialog.showModal();
        else dialog.setAttribute("open", "");
        close.focus({ preventScroll: true });
      };
      const restore = () => {
        const target = this.mapRestore;
        if (target?.parent?.isConnected) target.parent.insertBefore(mapRoot, target.next?.parentNode === target.parent ? target.next : null);
        else this.querySelector(".vps-sidebar")?.append(mapRoot);
        this.mapRestore = null;
        resetMapTransform(map);
        mapRoot.focus({ preventScroll: true });
      };
      const zoom = factor => zoomMap(map, factor);
      mapRoot.addEventListener("click", open, { signal });
      mapRoot.addEventListener("keydown", event => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        open();
      }, { signal });
      zoomIn.addEventListener("click", () => zoom(1.5), { signal });
      zoomOut.addEventListener("click", () => zoom(1 / 1.5), { signal });
      zoomReset.addEventListener("click", () => resetMapTransform(map), { signal });
      map.svg.addEventListener("wheel", event => {
        if (!dialog.open) return;
        event.preventDefault();
        zoomMap(map, Math.exp(-event.deltaY * 0.0015), event.clientX, event.clientY);
      }, { signal, passive: false });
      map.svg.addEventListener("pointerdown", event => {
        if (!dialog.open || event.button !== 0) return;
        const point = mapPoint(map.svg, event.clientX, event.clientY);
        if (!point) return;
        map.drag = { pointerId: event.pointerId, x: point.x, y: point.y, offsetX: map.offsetX, offsetY: map.offsetY };
        map.svg.setPointerCapture(event.pointerId);
        map.root.dataset.dragging = "";
      }, { signal });
      map.svg.addEventListener("pointermove", event => {
        if (map.drag?.pointerId !== event.pointerId) return;
        const point = mapPoint(map.svg, event.clientX, event.clientY);
        if (!point) return;
        map.offsetX = map.drag.offsetX + point.x - map.drag.x;
        map.offsetY = map.drag.offsetY + point.y - map.drag.y;
        applyMapTransform(map);
      }, { signal });
      const endDrag = event => {
        if (map.drag?.pointerId !== event.pointerId) return;
        map.drag = null;
        delete map.root.dataset.dragging;
        if (map.svg.hasPointerCapture(event.pointerId)) map.svg.releasePointerCapture(event.pointerId);
      };
      map.svg.addEventListener("pointerup", endDrag, { signal });
      map.svg.addEventListener("pointercancel", endDrag, { signal });
      dialog.addEventListener("keydown", event => {
        if (!dialog.open) return;
        if (event.key === "+" || event.key === "=") { event.preventDefault(); zoom(1.5); }
        else if (event.key === "-" || event.key === "_") { event.preventDefault(); zoom(1 / 1.5); }
        else if (event.key === "0") { event.preventDefault(); resetMapTransform(map); }
      }, { signal });
      dialog.addEventListener("site-dialog:close", restore, { signal });
      dialog.addEventListener("close", restore, { signal });
    }

    disconnectedCallback() {
      for (const view of this.nodeViews?.values() || []) view.marquee.disconnect();
      this.fleetMarquee?.disconnect();
      this.closeStream();
      if (this.mapDialog?.open) {
        if (typeof this.mapDialog.close === "function") this.mapDialog.close();
        else this.mapDialog.removeAttribute("open");
      }
      if (this.mapRestore?.parent && this.mapRoot) {
        const { parent, next } = this.mapRestore;
        parent.insertBefore(this.mapRoot, next?.parentNode === parent ? next : null);
        if (this.map) resetMapTransform(this.map);
      }
      this.controller?.abort();
      this.controller = null;
      this.mapDialog = null;
      this.mapRestore = null;
      this.mapPromise = null;
      this.mapOpenRequested = false;
      clearInterval(this.ageTimer);
      clearTimeout(this.highlightTimer);
    }

    jumpToNode(id, updateHash = true) {
      let view = this.nodeViews?.get(id);
      if (!view) return;
      if (view.root.hidden && this.filterKey !== "all") {
        this.filterKey = "all";
        const label = this.querySelector("[data-vps-filter-label]");
        if (label) label.textContent = "All";
        for (const btn of this.querySelectorAll("[data-vps-filter-options] button")) {
          btn.setAttribute("aria-pressed", btn.dataset.value === "all" ? "true" : "false");
        }
        if (this.snapshot) this.applySnapshot(this.snapshot);
        view = this.nodeViews?.get(id);
        if (!view || view.root.hidden) return;
      }
      if (updateHash && view.anchorId) {
        const nextHash = `#${encodeURIComponent(view.anchorId)}`;
        if (window.location.hash !== nextHash) history.replaceState(null, "", nextHash);
      }
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      view.root.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      for (const item of this.nodeViews.values()) delete item.root.dataset.highlighted;
      void view.root.offsetWidth;
      view.root.dataset.highlighted = "";
      clearTimeout(this.highlightTimer);
      this.highlightTimer = setTimeout(() => { delete view.root.dataset.highlighted; }, 3000);
    }

    scrollToHash() {
      const raw = window.location.hash.slice(1);
      if (!raw || !this.nodeViews?.size) return;
      let target;
      try { target = decodeURIComponent(raw); } catch { return; }
      for (const [id, view] of this.nodeViews) {
        if (view.anchorId === target || id === target) {
          this.jumpToNode(id, false);
          return;
        }
      }
    }

    closeStream() {
      this.streamSource?.close();
      this.streamSource = null;
      this.fallbackController?.abort();
      this.fallbackController = null;
      clearTimeout(this.reconnectTimer);
    }

    setConnection(message, retry = false) {
      write(this.message, message);
      this.retry.hidden = !retry;
    }

    setupChoices(kind, choices) {
      const isSort = kind === "sort";
      bindDropdownChoices(this.querySelector(`[data-vps-${kind}]`), {
        choices,
        value: isSort ? this.sortKey : this.filterKey,
        signal: this.controller.signal,
        onChange: key => {
          if (isSort) this.sortKey = key;
          else this.filterKey = key;
          if (this.snapshot) this.applySnapshot(this.snapshot);
        },
      });
    }

    connectStream() {
      this.closeStream();
      if (!this.controller || !this.isConnected || document.hidden) return;
      this.setConnection(this.snapshot ? "Reconnecting…" : "Connecting…");
      if (typeof EventSource !== "function") { void this.loadSnapshot(); return; }
      const source = new EventSource(apiUrl("/beszel/events"));
      this.streamSource = source;
      source.addEventListener("snapshot", event => {
        if (this.streamSource !== source) return;
        try {
          const data = JSON.parse(event.data);
          if (!Number.isSafeInteger(data.version) || data.version < 0) throw new Error("Invalid snapshot version");
          this.applySnapshot(data);
          this.snapshot = data;
          this.setConnection("Live");
        } catch (error) {
          this.setConnection("Invalid snapshot. Keeping previous data.", true);
          notifyError("Invalid server snapshot.", error);
          this.closeStream();
          this.reconnectTimer = setTimeout(() => this.connectStream(), 3000);
        }
      });
      source.addEventListener("patch", event => {
        if (this.streamSource !== source) return;
        try {
          const { state, changed } = applyPatch(this.snapshot, JSON.parse(event.data));
          this.applySnapshot(state, changed);
          this.snapshot = state;
          this.setConnection("Live");
        } catch {
          this.setConnection("Resynchronizing. Showing last snapshot.");
          this.closeStream();
          this.reconnectTimer = setTimeout(() => this.connectStream(), 3000);
        }
      });
      source.addEventListener("unavailable", event => {
        if (this.streamSource === source) {
          this.setConnection(this.snapshot ? "Unavailable. Showing last snapshot." : "Data unavailable.", true);
          notifyError("Server data unavailable.", typeof event?.data === "string" ? event.data : undefined);
        }
      });
      source.onerror = () => {
        if (this.streamSource !== source) return;
        this.setConnection(this.snapshot ? "Reconnecting. Showing last snapshot." : "Connection unavailable. Reconnecting…", true);
        notifyError("Live stream disconnected.", `EventSource readyState=${source.readyState}`);
        if (source.readyState === EventSource.CLOSED) {
          source.close();
          this.streamSource = null;
          this.reconnectTimer = setTimeout(() => this.connectStream(), 3000);
        }
      };
    }

    async loadSnapshot() {
      const request = new AbortController();
      this.fallbackController = request;
      try {
        const data = await requestJson("/beszel", {
          api: true,
          signal: request.signal,
          timeout: 15000,
          credentials: "omit",
        });
        if (this.fallbackController !== request || !this.isConnected) return;
        this.applySnapshot(data);
        this.snapshot = data;
        this.setConnection("Snapshot only. Refresh to update.", true);
      } catch (error) {
        if (this.fallbackController === request && this.isConnected) {
          this.setConnection("Snapshot unavailable.", true);
          notifyError("Failed to load server status.", error);
        }
      } finally {
        if (this.fallbackController === request) this.fallbackController = null;
      }
    }

    applySnapshot(data, changed = null) {
      if (!data || !Array.isArray(data.nodes) || !Number.isFinite(timestamp(data.generatedAt))) throw new Error("Invalid snapshot");
      const nodes = data.nodes.filter(node => node && typeof node.id === "string")
        .sort((a, b) => {
          const byName = nameOrder.compare(nameSortKey(a), nameSortKey(b)) || nameOrder.compare(a.id, b.id);
          if (this.sortKey === "name-desc") return -byName;
          if (this.sortKey === "name-asc") return byName;
          const left = a[this.sortKey];
          const right = b[this.sortKey];
          if (!finite(left)) return finite(right) ? 1 : byName;
          if (!finite(right)) return -1;
          return right - left || byName;
        });
      const up = nodes.filter(node => node.status === "up").length;
      write(this.summary, nodes.length ? `${up} of ${nodes.length} servers up.` : "No servers.");
      if (this.fleet) {
        const recent = node => node.status === "up" && !stale(node.network?.sampledAt);
        const regions = new Set(nodes.map(node => flagCode(node.name)).filter(Boolean));
        const missingFlags = nodes.filter(node => !flagCode(node.name)).length;
        const otherStates = states.filter(state => state !== "up").map(state => [state, nodes.filter(node => nodeStatus(node) === state).length]).filter(([, count]) => count);
        const values = {
          servers: `${up} / ${nodes.length} online`,
          states: otherStates.map(([state, count]) => `${count} ${state}`).join(" / "),
          regions: `${regions.size || "—"}${missingFlags ? ` (${missingFlags} without flags)` : ""}`,
          "high-cpu": highestUsage(nodes, "cpuPercent"),
          "high-memory": highestUsage(nodes, "memoryPercent"),
          "high-disk": highestUsage(nodes, "diskPercent"),
          "cpu-usage": cpuAggregate(nodes, node => node.cpuPercent, true),
          load: [0, 1, 2].map(index => cpuAggregate(nodes, node => node.loadAverage?.[index], false)).join(" / "),
          cores: fleetValue(nodes, [node => node.cores], value => number.format(value)),
          memory: fleetValue(nodes, [node => node.memoryUsedBytes, node => node.memoryTotalBytes], bytes),
          disk: fleetValue(nodes, [node => node.diskUsedBytes, node => node.diskTotalBytes], bytes),
          inbound: fleetValue(nodes, [node => node.network?.rxBytesPerSecond], rate, recent),
          outbound: fleetValue(nodes, [node => node.network?.txBytesPerSecond], rate, recent),
          received: fleetValue(nodes, [node => interfaceTotal(node, "rxBytesTotal")], bytes),
          sent: fleetValue(nodes, [node => interfaceTotal(node, "txBytesTotal")], bytes),
        };
        for (const [key, value] of Object.entries(values)) {
          const target = this.fleet.querySelector(`[data-vps-fleet-${key}]`);
          const source = target?.querySelector("[data-marquee-source]");
          if (source) {
            if (key.startsWith("high-")) {
              const hit = value && typeof value === "object" ? value : null;
              writeName(source, hit ? hit.label : "—");
              const button = target.querySelector(".vps-fleet-jump");
              if (button) {
                if (hit) {
                  button.setAttribute("data-vps-jump", hit.id);
                  button.disabled = false;
                } else {
                  button.removeAttribute("data-vps-jump");
                  button.disabled = true;
                }
              }
            } else {
              write(source, value);
            }
          }
        }
        const statesRow = this.fleet.querySelector("[data-vps-fleet-states-row]");
        if (statesRow) statesRow.hidden = otherStates.length === 0;
        this.fleet.hidden = false;
        this.fleetMarquee?.schedule();
      }
      const usedAnchors = new Set();
      const anchorIds = new Map();
      for (const node of nodes) {
        const base = nodeAnchorId(node);
        let candidate = base;
        if (usedAnchors.has(candidate)) candidate = `${base}-${String(node.id).replace(/[^a-zA-Z0-9_-]+/g, "-")}`;
        usedAnchors.add(candidate);
        anchorIds.set(node.id, candidate);
      }
      syncItems(this.list, this.nodeViews, nodes, node => node.id, createNode, (view, node) => {
        if (!changed || changed.has(node.id)) updateNode(view, node, anchorIds.get(node.id));
      });
      if (!this.initialHashHandled) {
        this.initialHashHandled = true;
        if (window.location.hash) this.scrollToHash();
      }
      let visible = 0;
      const countries = new Set();
      for (const node of nodes) {
        const shown = this.filterKey === "all" || nodeStatus(node) === this.filterKey;
        this.nodeViews.get(node.id).root.hidden = !shown;
        if (shown) {
          visible++;
          const code = flagCode(node.name);
          if (code) countries.add(code);
        }
      }
      this.mapCountries = countries;
      if (this.map) updateMap(this.map, countries);
      else if (this.mapRoot) this.scheduleMapLoad();
      const empty = this.querySelector("[data-vps-empty]");
      if (empty) empty.hidden = !nodes.length || visible !== 0;
      write(this.updated, `Snapshot ${formatSnapshotDate(new Date(data.generatedAt))}`);
    }
  }
  customElements.define(tagName, VpsPage);
})();
