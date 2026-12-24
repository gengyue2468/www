(() => {
  if (customElements.get("tabbed-view")) return;

  class TabbedView extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;
      this.controller = new AbortController();
      const controller = this.controller;
      const tabs = this.querySelector("content-tabs");
      if (!tabs) return;

      let ready = false;
      let syncing = false;
      const sections = [...tabs.querySelectorAll(".tabbed-view-panel")];
      if (!sections.length) return;
      const fallback = sections.some(section => section.id === this.dataset.defaultTab)
        ? this.dataset.defaultTab
        : sections[0].id;

      const selectedSection = () => {
        const selected = tabs.querySelector('[role="tab"][aria-selected="true"]');
        const panel = selected && document.getElementById(selected.getAttribute("aria-controls"));
        return panel?.querySelector(".tabbed-view-panel");
      };
      const mountSelected = () => {
        const section = selectedSection();
        if (!section || section.dataset.mounted === "true") return;
        const template = section.querySelector(":scope > template");
        const mount = section.querySelector(":scope > [data-tabbed-view-mount]");
        if (!template || !mount) return;
        mount.append(template.content.cloneNode(true));
        section.dataset.mounted = "true";
      };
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
        mountSelected();
      };
      tabs.addEventListener("content-tabs:change", () => {
        if (!ready) return;
        mountSelected();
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
