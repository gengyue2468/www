(() => {
  if (customElements.get("site-nav")) return;

  class SiteNav extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;
      const nav = this.querySelector(".site-nav");
      const details = nav?.querySelector(".site-nav-overflow");
      const menu = details?.querySelector(".site-nav-overflow-menu");
      const summary = details?.querySelector("summary");
      if (!nav || !details || !menu || !summary) return;

      const items = [...nav.querySelectorAll(".site-nav-row")].flatMap(row =>
        [...row.querySelectorAll(".site-nav-links > a")].map(link => ({
          link,
          overflowOnly: link.hasAttribute("data-nav-overflow"),
          menuOrder: Number(link.getAttribute("data-nav-menu-order")) || 0,
          marker: document.createComment("nav-item"),
        })),
      );
      if (!items.length) return;
      for (const item of items) item.link.before(item.marker);

      this.controller = new AbortController();
      const { signal } = this.controller;
      this.restoreItems = () => {
        for (const item of items) item.marker.after(item.link);
        menu.replaceChildren();
      };
      this.removeMarkers = () => {
        for (const item of items) item.marker.remove();
      };
      const layout = () => {
        if (!this.isConnected) return;
        const focused = document.activeElement;
        const wasInside = focused instanceof HTMLElement && menu.contains(focused);
        this.restoreItems();
        this.setAttribute("data-enhanced", "");
        details.hidden = false;
        const menuLeft = summary.getBoundingClientRect().left;
        const gap = parseFloat(getComputedStyle(nav).columnGap) || 0;
        const lastRight = items.at(-1).link.getBoundingClientRect().right;
        if (!items.some(item => item.overflowOnly) && lastRight <= nav.getBoundingClientRect().right) {
          details.open = false;
          details.hidden = true;
          if (focused === summary) items.at(-1).link.focus({ preventScroll: true });
          if (wasInside && focused.isConnected) focused.focus({ preventScroll: true });
          return;
        }
        const overflow = items.filter(item => item.overflowOnly || item.link.getBoundingClientRect().right > menuLeft - gap);
        overflow.sort((a, b) => a.menuOrder - b.menuOrder);
        if (!overflow.length) {
          details.open = false;
          details.hidden = true;
          if (focused === summary) items.at(-1)?.link.focus({ preventScroll: true });
          return;
        }
        const group = document.createElement("div");
        group.className = "site-nav-overflow-group";
        group.setAttribute("role", "group");
        group.setAttribute("aria-label", "More");
        const label = document.createElement("span");
        label.className = "site-nav-overflow-label";
        label.textContent = "More";
        label.setAttribute("aria-hidden", "true");
        group.append(label);
        for (const item of overflow) group.append(item.link);
        menu.append(group);
        if (wasInside && focused.isConnected) focused.focus({ preventScroll: true });
      };
      let frame;
      const schedule = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(layout);
      };
      this.cancelLayout = () => cancelAnimationFrame(frame);
      window.addEventListener("resize", schedule, { signal });
      document.addEventListener("pointerdown", event => {
        if (details.open && !this.contains(event.target)) details.open = false;
      }, { signal });
      document.addEventListener("keydown", event => {
        if (event.key === "Escape" && details.open) {
          event.preventDefault();
          details.open = false;
          summary.focus();
        }
      }, { signal });
      if (typeof ResizeObserver === "function") {
        this.observer = new ResizeObserver(schedule);
        this.observer.observe(nav);
      }
      document.fonts?.ready.then(() => { if (!signal.aborted) schedule(); });
      try {
        layout();
      } finally {
        document.documentElement.classList.remove("nav-pending");
      }
    }

    disconnectedCallback() {
      this.controller?.abort();
      this.controller = null;
      this.observer?.disconnect();
      this.observer = null;
      this.cancelLayout?.();
      this.restoreItems?.();
      this.removeMarkers?.();
      const details = this.querySelector(".site-nav-overflow");
      if (details) {
        details.open = false;
        details.hidden = true;
      }
      this.removeAttribute("data-enhanced");
    }
  }

  customElements.define("site-nav", SiteNav);
})();
