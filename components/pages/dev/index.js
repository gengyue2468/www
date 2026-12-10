import { el as element } from "../../ui/dom.js";
import { notifyError } from "../../ui/toast.js";
import { apiUrl } from "../../ui/api.js";

(() => {
  const tagName = "dev-page";
  if (customElements.get(tagName)) return;

  const PROJECTS_URL = apiUrl("/dev/projects.json");
  const DEV_ORIGIN = "https://dev.gy.run";

  function safeHref(value) {
    if (typeof value !== "string" || !value.trim()) return "";
    try {
      const url = new URL(value, DEV_ORIGIN);
      return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function normalizeGroups(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Invalid projects response");
    }
    const groups = [];
    for (const [category, rawItems] of Object.entries(data)) {
      if (!Array.isArray(rawItems)) continue;
      const items = [];
      for (const raw of rawItems) {
        if (!raw || typeof raw !== "object") continue;
        const name = typeof raw.name === "string" ? raw.name.trim() : "";
        if (!name) continue;
        const note = typeof raw.note === "string" ? raw.note.trim() : "";
        const href = safeHref(raw.href);
        items.push({ name, note, href });
      }
      if (items.length > 0) groups.push([category, items]);
    }
    return groups;
  }

  class DevPage extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;
      this.message = this.querySelector("[data-dev-message]");
      this.groupsHost = this.querySelector("[data-dev-groups]");
      this.retry = this.querySelector("[data-dev-retry]");
      this.statsRoot = this.querySelector("[data-dev-stats]");
      this.categoriesCount = this.querySelector("[data-dev-categories-count]");
      this.projectsCount = this.querySelector("[data-dev-projects-count]");
      if (!this.message || !this.groupsHost || !this.retry) return;

      this.controller = new AbortController();
      this.retry.addEventListener("click", () => { void this.load(); }, { signal: this.controller.signal });
      void this.load();
    }

    disconnectedCallback() {
      this.requestController?.abort();
      this.controller?.abort();
      this.controller = null;
      this.requestController = null;
      this.loading = false;
    }

    setMessage(text) {
      this.message.textContent = text;
      this.message.hidden = !text;
    }

    render(groups) {
      const fragment = document.createDocumentFragment();
      let totalProjects = 0;

      for (const [category, items] of groups) {
        totalProjects += items.length;
        const section = element("div", "dev-group");
        section.append(element("h2", "ui-rule-heading", category));

        const list = element("ul", "dev-list");
        for (const item of items) {
          const row = element("li");
          if (item.href) {
            const link = element("a", "", item.name);
            link.href = item.href;
            link.target = "_blank";
            link.rel = "noopener noreferrer";
            row.append(link);
          } else {
            row.append(document.createTextNode(item.name));
          }
          if (item.note) {
            row.append(element("span", "dev-note", ` / ${item.note}`));
          }
          list.append(row);
        }
        section.append(list);
        fragment.append(section);
      }

      this.groupsHost.replaceChildren(fragment);

      if (this.statsRoot) {
        if (this.categoriesCount) this.categoriesCount.textContent = String(groups.length);
        if (this.projectsCount) this.projectsCount.textContent = String(totalProjects);
        this.statsRoot.hidden = groups.length === 0;
      }
    }

    async load() {
      if (this.loading || !this.controller) return;
      const controller = this.controller;
      const request = new AbortController();
      const abort = () => request.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      this.requestController = request;
      this.loading = true;
      this.retry.hidden = true;
      this.setMessage("Loading…");

      try {
        const response = await fetch(PROJECTS_URL, { signal: request.signal, cache: "no-store" });
        if (!response.ok) throw new Error(`Projects HTTP ${response.status}`);
        const data = await response.json();
        if (request.signal.aborted || this.controller !== controller) return;

        const groups = normalizeGroups(data);
        this.render(groups);
        this.setMessage(groups.length === 0 ? "No projects listed yet." : "");
      } catch (error) {
        if (request.signal.aborted || this.controller !== controller) return;
        this.setMessage("Projects are unavailable. Please try again.");
        this.retry.hidden = false;
        notifyError("Failed to load projects.", error);
      } finally {
        controller.signal.removeEventListener("abort", abort);
        if (this.requestController === request) this.requestController = null;
        this.loading = false;
      }
    }
  }

  customElements.define(tagName, DevPage);
})();
