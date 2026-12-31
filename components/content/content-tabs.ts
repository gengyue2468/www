// <content-tabs> is the reusable tab UI: it manages ARIA selection, panel
// visibility, and keyboard navigation, then emits content-tabs:change.
// Page-level URL sync and lazy mounting belong to <tabbed-view>.
(() => {
  const tagName = "content-tabs";
  if (customElements.get(tagName)) return;

  class ContentTabs extends HTMLElement {
    tabController: AbortController | null = null;

    connectedCallback() {
      if (this.tabController) return;

      const list = this.querySelector<HTMLElement>(":scope > .tab-list");
      if (!list) return;

      const tabs: HTMLButtonElement[] = Array.from(list.children).filter(
        (item): item is HTMLButtonElement =>
          item instanceof HTMLButtonElement &&
          item.getAttribute("role") === "tab",
      );
      const panels = new Map<string, HTMLElement>(
        Array.from(
          this.querySelectorAll<HTMLElement>(
            ":scope > .tab-panels > [role='tabpanel']",
          ),
        ).map((panel) => [panel.id, panel]),
      );
      if (tabs.length === 0) return;

      const revealTab = (tab: HTMLButtonElement | null | undefined) => {
        if (!tab || list.scrollWidth <= list.clientWidth) return;
        const listRect = list.getBoundingClientRect();
        const style = getComputedStyle(list);
        const leftEdge = listRect.left + parseFloat(style.paddingLeft);
        const rightEdge = listRect.right - parseFloat(style.paddingRight);
        const tabRect = tab.getBoundingClientRect();
        const margin = 20;
        let delta = 0;
        if (tabRect.left < leftEdge + margin)
          delta = tabRect.left - leftEdge - margin;
        else if (tabRect.right > rightEdge - margin)
          delta = tabRect.right - rightEdge + margin;
        if (!delta) return;
        const reduceMotion = window.matchMedia?.(
          "(prefers-reduced-motion: reduce)",
        ).matches;
        list.scrollBy({
          left: delta,
          behavior: reduceMotion ? "auto" : "smooth",
        });
      };

      const activate = (tab: HTMLButtonElement, moveFocus = false) => {
        for (const item of tabs) {
          const selected = item === tab;
          item.setAttribute("aria-selected", String(selected));
          item.tabIndex = selected ? 0 : -1;
          const panel = panels.get(item.getAttribute("aria-controls") || "");
          if (panel) panel.hidden = !selected;
        }
        revealTab(tab);
        this.dispatchEvent(
          new CustomEvent("content-tabs:change", { bubbles: true }),
        );
        if (moveFocus) tab.focus();
      };

      const updateOverflow = () => {
        const max = list.scrollWidth - list.clientWidth;
        const overflowing = max > 1;
        const atStart = list.scrollLeft <= 1;
        const atEnd = list.scrollLeft >= max - 1;
        this.toggleAttribute("data-overflow", overflowing);
        this.toggleAttribute("data-overflow-start", overflowing && !atStart);
        this.toggleAttribute("data-overflow-end", overflowing && !atEnd);
      };

      const selected =
        tabs.find((tab) => tab.getAttribute("aria-selected") === "true") ||
        tabs[0];
      if (!selected) return;
      activate(selected);

      const controller = new AbortController();
      this.tabController = controller;
      const options = { signal: controller.signal };
      controller.signal.addEventListener(
        "abort",
        () => {
          this.removeAttribute("data-overflow");
          this.removeAttribute("data-overflow-start");
          this.removeAttribute("data-overflow-end");
        },
        { once: true },
      );

      list.addEventListener("scroll", updateOverflow, {
        ...options,
        passive: true,
      });
      list.addEventListener(
        "focusin",
        (event) => {
          if (
            event.target instanceof HTMLButtonElement &&
            tabs.includes(event.target)
          )
            revealTab(event.target);
        },
        options,
      );
      if (typeof ResizeObserver === "function") {
        const resizeObserver = new ResizeObserver(updateOverflow);
        resizeObserver.observe(list);
        controller.signal.addEventListener(
          "abort",
          () => resizeObserver.disconnect(),
          { once: true },
        );
      }
      if (typeof MutationObserver === "function") {
        const mutationObserver = new MutationObserver(updateOverflow);
        mutationObserver.observe(list, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["hidden"],
        });
        controller.signal.addEventListener(
          "abort",
          () => mutationObserver.disconnect(),
          { once: true },
        );
      }
      document.fonts?.ready.then(updateOverflow);
      updateOverflow();

      list.addEventListener(
        "click",
        (event) => {
          const target = event.target;
          if (!(target instanceof Element)) return;
          const tab = target.closest("[role='tab']");
          if (tab instanceof HTMLButtonElement && tabs.includes(tab))
            activate(tab);
        },
        options,
      );

      list.addEventListener(
        "keydown",
        (event) => {
          const target = event.target;
          if (!(target instanceof HTMLButtonElement) || !tabs.includes(target))
            return;

          const visible = tabs.filter((tab) => !tab.hidden);
          const index = visible.indexOf(target);
          if (index === -1) return;
          let next: HTMLButtonElement | undefined;
          if (event.key === "ArrowRight" || event.key === "ArrowDown")
            next = visible[(index + 1) % visible.length];
          else if (event.key === "ArrowLeft" || event.key === "ArrowUp")
            next = visible[(index - 1 + visible.length) % visible.length];
          else if (event.key === "Home") next = visible[0];
          else if (event.key === "End") next = visible[visible.length - 1];

          if (next) {
            event.preventDefault();
            activate(next, true);
          }
        },
        options,
      );
    }

    disconnectedCallback() {
      this.tabController?.abort();
      this.tabController = null;
    }
  }

  customElements.define(tagName, ContentTabs);
})();
