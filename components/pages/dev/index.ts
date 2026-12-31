import { html, nothing } from "lit";
import { PageElement } from "../../hooks/page-element.ts";
import { useRequest } from "../../hooks/use-request.ts";
import { notifyError } from "../../lib/toast.ts";
import { requestJson } from "../../lib/request.ts";
import type { DevGroup } from "../../types/api.ts";

(() => {
  const tagName = "dev-page";
  if (customElements.get(tagName)) return;

  const DEV_ORIGIN = "https://dev.gy.run";

  function safeHref(value: unknown): string {
    if (typeof value !== "string" || !value.trim()) return "";
    try {
      const url = new URL(value, DEV_ORIGIN);
      return url.protocol === "http:" || url.protocol === "https:"
        ? url.href
        : "";
    } catch {
      return "";
    }
  }

  function normalizeGroups(data: unknown): DevGroup[] {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("Invalid projects response");
    }
    const groups: DevGroup[] = [];
    for (const [category, rawItems] of Object.entries(data)) {
      if (!Array.isArray(rawItems)) continue;
      const items: DevGroup[1] = [];
      for (const raw of rawItems) {
        if (!raw || typeof raw !== "object") continue;
        const record = raw as Record<string, unknown>;
        const name = typeof record.name === "string" ? record.name.trim() : "";
        if (!name) continue;
        const note = typeof record.note === "string" ? record.note.trim() : "";
        const href = safeHref(record.href);
        items.push({ name, note, href });
      }
      if (items.length > 0) groups.push([category, items]);
    }
    return groups;
  }

  class DevPage extends PageElement {
    static properties = {
      groups: { state: true },
      message: { state: true },
      retryVisible: { state: true },
    };

    declare groups: DevGroup[];
    declare message: string;
    declare retryVisible: boolean;
    task = useRequest(this);

    constructor() {
      super();
      this.groups = [];
      this.message = "Loading…";
      this.retryVisible = false;
      this.classList.add("ui-editorial");
    }

    protected onConnect() {
      void this.load();
    }

    protected onDisconnect() {
      this.task.cancel();
    }

    load = async () => {
      await this.task.run({
        request: (signal) =>
          requestJson<unknown>("/dev/projects.json", {
            api: true,
            signal,
            timeout: 12000,
            label: "Projects",
          }),
        onStart: () => {
          this.retryVisible = false;
          this.message = "Loading…";
        },
        onSuccess: (data) => {
          const groups = normalizeGroups(data);
          this.groups = groups;
          this.message = groups.length === 0 ? "No projects listed yet." : "";
        },
        onError: (error) => {
          this.message = "Projects are unavailable. Please try again.";
          this.retryVisible = true;
          notifyError("Failed to load projects.", error);
        },
      });
    };

    render() {
      const projectCount = this.groups.reduce(
        (total, [, items]) => total + items.length,
        0,
      );
      return html` <div class="ui-editorial-main">
          <p
            class="dev-message"
            data-dev-message
            role="status"
            aria-live="polite"
            ?hidden=${!this.message}
          >
            ${this.message}
          </p>
          <div class="dev-groups" data-dev-groups>
            ${this.groups.map(
              ([category, items]) => html`
                <div class="dev-group">
                  <h2 class="ui-rule-heading">${category}</h2>
                  <ul class="dev-list">
                    ${items.map(
                      (item) => html`
                        <li>
                          ${
                            item.href
                              ? html`<a
                                  href=${item.href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  >${item.name}</a
                                >`
                              : item.name
                          }${
                            item.note
                              ? html`<span class="dev-note">
                                  / ${item.note}</span
                                >`
                              : nothing
                          }
                        </li>
                      `,
                    )}
                  </ul>
                </div>
              `,
            )}
          </div>
          <button
            class="ui-link-btn dev-retry"
            data-dev-retry
            type="button"
            ?hidden=${!this.retryVisible}
            @click=${this.load}
          >
            Retry
          </button>
        </div>
        <aside
          class="ui-editorial-aside ui-editorial-aside--sticky dev-sidebar"
          aria-label="Dev overview"
        >
          <div
            class="dev-stats"
            data-dev-stats
            ?hidden=${this.groups.length === 0}
          >
            <h2 class="dev-aside-heading">Overview</h2>
            <dl>
              <div>
                <dt>Categories</dt>
                <dd data-dev-categories-count>${this.groups.length}</dd>
              </div>
              <div>
                <dt>Projects</dt>
                <dd data-dev-projects-count>${projectCount}</dd>
              </div>
            </dl>
          </div>
        </aside>`;
    }
  }

  customElements.define(tagName, DevPage);
})();
