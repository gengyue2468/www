// <content-tabs> owns tab ARIA state, click/arrow/Home/End switching, and emits
// content-tabs:change. <tabbed-view> is the page-level wrapper: it selects the
// URL/hash/default tab, syncs ?tab=, and mounts lazy panel templates (loading
// only the component scripts referenced by that panel's content).
(() => {
  if (customElements.get("tabbed-view")) return;

  const scriptLoads = new Map();
  let lazyScriptMap;

  const readLazyScripts = () => {
    if (lazyScriptMap) return lazyScriptMap;
    lazyScriptMap = new Map();
    const node = document.getElementById("lazy-component-scripts");
    if (!node) return lazyScriptMap;
    try {
      const parsed = JSON.parse(node.textContent || "{}");
      if (parsed && typeof parsed === "object") {
        for (const [tag, src] of Object.entries(parsed)) {
          if (typeof src === "string" && src) lazyScriptMap.set(tag, src);
        }
      }
    } catch {
      // Ignore malformed metadata; panel content still mounts without upgrades.
    }
    return lazyScriptMap;
  };

  const loadScript = (tag, src) => {
    if (customElements.get(tag)) return Promise.resolve();
    let load = scriptLoads.get(tag);
    if (!load) {
      load = import(src).then(() => undefined).catch(error => {
        scriptLoads.delete(tag);
        throw error;
      });
      scriptLoads.set(tag, load);
    }
    return load;
  };

  const loadPanelScripts = fragment => {
    const map = readLazyScripts();
    if (map.size === 0) return Promise.resolve();
    const tags = new Set();
    for (const element of fragment.querySelectorAll("*")) {
      const tag = element.localName;
      if (map.has(tag)) tags.add(tag);
    }
    return Promise.all([...tags].map(tag => loadScript(tag, map.get(tag))));
  };

  const panelForTab = (tabs, tab) => {
    if (!tab) return null;
    const panel = document.getElementById(tab.getAttribute("aria-controls") || "");
    return panel?.querySelector(".tabbed-view-panel") || null;
  };

  class TabbedView extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;
      this.controller = new AbortController();
      const controller = this.controller;
      const tabs = this.querySelector("content-tabs");
      if (!tabs) return;

      const tabsContainer = this.querySelector(".tabs-container");
      const actions = tabsContainer?.querySelector(":scope > .post-actions");
      if (tabsContainer && actions) {
        const updateActionsWidth = () => {
          const width = actions.getBoundingClientRect().width;
          if (width > 0) tabsContainer.style.setProperty("--tab-actions-width", `${width}px`);
        };
        updateActionsWidth();
        if (typeof ResizeObserver === "function") {
          const resizeObserver = new ResizeObserver(updateActionsWidth);
          resizeObserver.observe(actions);
          controller.signal.addEventListener("abort", () => resizeObserver.disconnect(), { once: true });
        }
        document.fonts?.ready.then(() => {
          if (this.controller === controller) updateActionsWidth();
        });
      }

      let ready = false;
      let syncing = false;
      const sections = [...tabs.querySelectorAll(".tabbed-view-panel")];
      if (!sections.length) return;
      const fallback = sections.some(section => section.id === this.dataset.defaultTab)
        ? this.dataset.defaultTab
        : sections[0].id;
      const scriptPromises = new Map();

      const selectedSection = () => {
        const selected = tabs.querySelector('[role="tab"][aria-selected="true"]');
        return panelForTab(tabs, selected);
      };

      const loadScriptsForSection = section => {
        const template = section.querySelector(":scope > template");
        if (!template) return Promise.resolve();
        let promise = scriptPromises.get(section);
        if (!promise) {
          promise = loadPanelScripts(template.content).catch(error => {
            scriptPromises.delete(section);
            throw error;
          });
          scriptPromises.set(section, promise);
        }
        return promise;
      };

      const setBusy = (section, busy) => {
        const panel = section.closest('[role="tabpanel"]');
        if (!panel) return;
        if (busy) panel.setAttribute("aria-busy", "true");
        else panel.removeAttribute("aria-busy");
      };

      const clearStatus = section => {
        section.querySelector(":scope > .tabbed-view-status")?.remove();
      };

      const appendStatus = (section, status) => {
        clearStatus(section);
        section.append(status);
      };

      const showLoading = section => {
        const status = document.createElement("p");
        status.className = "tabbed-view-status tabbed-view-loading";
        status.setAttribute("role", "status");
        status.textContent = "Loading section…";
        appendStatus(section, status);
      };

      let mountSelected = async () => {};

      const showFailure = (section, error) => {
        const status = document.createElement("p");
        status.className = "tabbed-view-status tabbed-view-error";
        const message = document.createElement("span");
        message.textContent = "Failed to load this section.";
        status.append(message);

        const external = section.dataset.external;
        if (external) {
          const link = document.createElement("a");
          link.href = external;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = section.dataset.title ? `Open ${section.dataset.title}` : "Open externally";
          status.append(" ", link);
        }

        const retry = document.createElement("button");
        retry.type = "button";
        retry.className = "ui-link-btn";
        retry.textContent = "Retry";
        retry.addEventListener("click", () => {
          clearStatus(section);
          void mountSelected();
        }, { signal: controller.signal });
        status.append(" ", retry);
        appendStatus(section, status);
        console.error("Failed to load tabbed view component scripts.", error);
      };

      const mountSection = async section => {
        if (!section || section.dataset.mounted === "true" || section.dataset.mounting === "true") return;
        const template = section.querySelector(":scope > template");
        const mount = section.querySelector(":scope > [data-tabbed-view-mount]");
        if (!template || !mount) return;

        section.dataset.mounting = "true";
        setBusy(section, true);
        showLoading(section);

        try {
          await loadScriptsForSection(section);
        } catch (error) {
          if (this.controller !== controller || !section.isConnected) return;
          delete section.dataset.mounting;
          setBusy(section, false);
          showFailure(section, error);
          return;
        }

        if (!this.isConnected || !section.isConnected || controller.signal.aborted) {
          delete section.dataset.mounting;
          setBusy(section, false);
          clearStatus(section);
          return;
        }

        mount.append(template.content.cloneNode(true));
        section.dataset.mounted = "true";
        delete section.dataset.mounting;
        setBusy(section, false);
        clearStatus(section);
      };

      mountSelected = () => mountSection(selectedSection());

      const prefetchSection = section => {
        if (!section || section.dataset.mounted === "true" || section.dataset.mounting === "true") return;
        void loadScriptsForSection(section).catch(() => {});
      };

      const prefetchFromEvent = event => {
        if (!(event.target instanceof Element)) return;
        const tab = event.target.closest('[role="tab"]');
        if (tab) prefetchSection(panelForTab(tabs, tab));
      };
      tabs.addEventListener("pointerover", event => {
        if (event.pointerType !== "touch") prefetchFromEvent(event);
      }, { signal: controller.signal });
      tabs.addEventListener("focusin", prefetchFromEvent, { signal: controller.signal });

      const selectLocation = () => {
        const url = new URL(location.href);
        const requested = url.searchParams.get("tab");
        const hash = url.hash.slice(1);
        const id = sections.some(item => item.id === requested)
          ? requested
          : sections.some(item => item.id === hash) ? hash : fallback;
        const section = sections.find(item => item.id === id);
        const panel = section?.closest('[role="tabpanel"]');
        const tab = panel && [...tabs.querySelectorAll('[role="tab"]')]
          .find(item => item.getAttribute("aria-controls") === panel.id);
        if (tab && tab.getAttribute("aria-selected") !== "true") {
          syncing = true;
          try { tab.click(); } finally { syncing = false; }
        }
        void mountSelected();
      };
      tabs.addEventListener("content-tabs:change", () => {
        if (!ready) return;
        void mountSelected();
        if (syncing) return;
        const section = selectedSection();
        if (!section) return;
        const url = new URL(location.href);
        if (url.searchParams.get("tab") === section.id && !sections.some(item => `#${item.id}` === url.hash)) return;
        url.searchParams.set("tab", section.id);
        if (sections.some(item => `#${item.id}` === url.hash)) url.hash = "";
        history.pushState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
      }, { signal: controller.signal });
      window.addEventListener("popstate", selectLocation, { signal: controller.signal });
      window.addEventListener("hashchange", selectLocation, { signal: controller.signal });
      customElements.whenDefined("content-tabs").then(() => {
        if (this.controller !== controller) return;
        ready = true;
        selectLocation();
      });
    }

    disconnectedCallback() {
      this.controller?.abort();
      this.controller = null;
    }
  }

  customElements.define("tabbed-view", TabbedView);
})();
