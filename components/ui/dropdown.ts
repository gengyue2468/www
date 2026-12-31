import icons from "../../src/extensions/dropdown-icons.json";

(() => {
  const tagName = "site-dropdown";
  if (customElements.get(tagName)) return;

  const CHEVRON = icons.chevron;
  // Hamburger-style menu icon with list bullets, echoing the Nav "Menu" button.
  const LIST_ICON = icons.list;
  let activeDropdown: SiteDropdown | null = null;
  function setActiveDropdown(dropdown: SiteDropdown | null): void {
    activeDropdown = dropdown;
  }
  const positionProperties = [
    "--dropdown-left",
    "--dropdown-top",
    "--dropdown-max-width",
    "--dropdown-max-height",
  ];
  const clamp = (value: number, min: number, max: number) =>
    Math.max(min, Math.min(value, max));

  type PopoverElement = HTMLElement & {
    showPopover?: () => void;
    hidePopover?: () => void;
  };

  /** Build the details/summary/menu DOM from the host's attributes and children. */
  function buildDropdown(host: HTMLElement): HTMLDetailsElement {
    const details = document.createElement("details");
    details.className = "nav-dropdown";

    const summary = document.createElement("summary");
    const classes = ["nav-menu-label"];
    const triggerClass = host.getAttribute("trigger-class")?.trim();
    if (triggerClass) classes.push(...triggerClass.split(/\s+/));
    if (host.hasAttribute("active")) classes.push("active");
    summary.className = classes.join(" ");
    const ariaLabel = host.getAttribute("aria-label")?.trim();
    if (ariaLabel) summary.setAttribute("aria-label", ariaLabel);
    const label = document.createElement("span");
    label.setAttribute("data-dropdown-label", "");
    label.textContent = host.getAttribute("label")?.trim() || "";
    if (host.hasAttribute("icon-only")) {
      label.hidden = true;
      summary.setAttribute("aria-label", ariaLabel || label.textContent);
      summary.title = label.textContent || "";
    }
    summary.append(label);
    if (host.hasAttribute("list-icon"))
      summary.insertAdjacentHTML("beforeend", ` ${LIST_ICON}`);
    else if (host.hasAttribute("chevron"))
      summary.insertAdjacentHTML("beforeend", ` ${CHEVRON}`);

    const menu = document.createElement("div");
    menu.className = "nav-dropdown-menu";
    menu.append(...host.childNodes);
    details.append(summary, menu);
    host.append(details);
    return details;
  }

  class SiteDropdown extends HTMLElement {
    controller: AbortController | null = null;
    openController: AbortController | null = null;
    positionFrame: number | null = null;
    details!: HTMLDetailsElement;
    summary!: HTMLElement;
    menu!: HTMLElement;
    usePopover = false;
    resizeObserver: ResizeObserver | null = null;

    connectedCallback() {
      if (this.controller) return;
      this.details =
        this.querySelector<HTMLDetailsElement>(":scope > details") ||
        buildDropdown(this);
      const summary =
        this.details.querySelector<HTMLElement>(":scope > summary");
      const menu = this.details.querySelector<HTMLElement>(
        ":scope > .nav-dropdown-menu",
      );
      if (!summary || !menu) return;
      this.summary = summary;
      this.menu = menu;

      this.controller = new AbortController();
      const options = { signal: this.controller.signal };
      this.setAttribute("data-enhanced", "");
      // The top layer avoids clipping by surrounding scroll containers. Older
      // browsers use the same viewport positioning without the Popover API.
      // Do not use `this.popover` for state: HTMLElement reflects that property
      // to the host's native popover attribute (and its default border/styles).
      this.usePopover =
        typeof (this.menu as PopoverElement).showPopover === "function";
      if (this.usePopover) this.menu.setAttribute("popover", "manual");
      this.details.addEventListener("toggle", () => this.syncOpen(), options);
      this.menu.addEventListener(
        "click",
        (event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.altKey ||
            event.shiftKey
          )
            return;
          const target = event.target;
          if (!(target instanceof Element)) return;
          const item = target.closest("a[href], button");
          if (
            !item ||
            !this.menu.contains(item) ||
            item.closest("[data-dropdown-keep-open]")
          )
            return;
          this.close(true);
        },
        options,
      );
      this.syncOpen();
      document.fonts?.ready.then(() => this.schedulePosition());
    }

    syncOpen() {
      if (!this.details.open) {
        this.releaseOpen();
        return;
      }
      if (this.openController) {
        this.schedulePosition();
        return;
      }
      activeDropdown?.close();
      setActiveDropdown(this);
      this.openController = new AbortController();
      const options = { signal: this.openController.signal };

      if (this.usePopover) {
        try {
          (this.menu as PopoverElement).showPopover?.();
        } catch {
          this.usePopover = false;
          this.menu.removeAttribute("popover");
        }
      }
      document.addEventListener(
        "pointerdown",
        (event) => {
          if (!event.composedPath().includes(this)) this.close();
        },
        { ...options, capture: true },
      );
      document.addEventListener(
        "focusin",
        (event) => {
          if (!event.composedPath().includes(this)) this.close();
        },
        options,
      );
      document.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Escape" || event.defaultPrevented) return;
          event.preventDefault();
          this.close(true);
        },
        options,
      );
      window.addEventListener("resize", this.schedulePosition, options);
      window.addEventListener("scroll", this.schedulePosition, {
        ...options,
        capture: true,
        passive: true,
      });
      window.visualViewport?.addEventListener(
        "resize",
        this.schedulePosition,
        options,
      );
      window.visualViewport?.addEventListener(
        "scroll",
        this.schedulePosition,
        options,
      );
      if (typeof ResizeObserver === "function") {
        this.resizeObserver = new ResizeObserver(() => this.schedulePosition());
        this.resizeObserver.observe(this.summary);
        this.resizeObserver.observe(this.menu);
      }
      this.positionMenu();
    }

    schedulePosition = (event?: Event) => {
      if (
        event?.target === this.menu ||
        !this.isConnected ||
        !this.details?.open ||
        this.positionFrame !== null
      )
        return;
      this.positionFrame = requestAnimationFrame(() => {
        this.positionFrame = null;
        if (this.isConnected && this.details.open) this.positionMenu();
      });
    };

    positionMenu() {
      const viewport = window.visualViewport;
      const viewportLeft = viewport?.offsetLeft || 0;
      const viewportTop = viewport?.offsetTop || 0;
      const viewportWidth =
        viewport?.width || document.documentElement.clientWidth;
      const viewportHeight =
        viewport?.height || document.documentElement.clientHeight;
      const rect = this.summary.getBoundingClientRect();
      if (
        rect.bottom <= viewportTop ||
        rect.top >= viewportTop + viewportHeight ||
        rect.right <= viewportLeft ||
        rect.left >= viewportLeft + viewportWidth
      ) {
        this.close();
        return;
      }

      const inset = Math.min(8, viewportWidth / 4, viewportHeight / 4);
      const leftEdge = viewportLeft + inset;
      const rightEdge = viewportLeft + viewportWidth - inset;
      const topEdge = viewportTop + inset;
      const bottomEdge = viewportTop + viewportHeight - inset;
      const gap =
        (parseFloat(getComputedStyle(document.documentElement).fontSize) ||
          14) * 0.3;
      this.menu.style.setProperty(
        "--dropdown-max-width",
        `${rightEdge - leftEdge}px`,
      );

      // scrollHeight retains the full content height while the panel is limited.
      // Never reset max-height while measuring: that would reset scrollTop too.
      const width = this.menu.offsetWidth;
      const naturalHeight =
        this.menu.scrollHeight +
        this.menu.offsetHeight -
        this.menu.clientHeight;
      const above = Math.max(0, Math.min(rect.top - gap, bottomEdge) - topEdge);
      const below = Math.max(
        0,
        bottomEdge - Math.max(rect.bottom + gap, topEdge),
      );
      const opensAbove =
        naturalHeight > below && (naturalHeight <= above || above > below);
      let maxHeight = opensAbove ? above : below;
      // If the trigger occupies the whole visible height, use the viewport
      // rather than making the menu impossible to access.
      if (maxHeight < 1) maxHeight = bottomEdge - topEdge;
      const height = Math.min(naturalHeight, maxHeight);
      const top = clamp(
        opensAbove ? rect.top - gap - height : rect.bottom + gap,
        topEdge,
        bottomEdge - height,
      );

      const prefersEnd = this.getAttribute("align") === "end";
      const start = rect.left;
      const end = rect.right - width;
      const fits = (value: number) =>
        value >= leftEdge && value + width <= rightEdge;
      let alignment = prefersEnd ? "end" : "start";
      let left = prefersEnd ? end : start;
      const alternative = prefersEnd ? start : end;
      if (!fits(left) && fits(alternative)) {
        left = alternative;
        alignment = prefersEnd ? "start" : "end";
      }
      left = clamp(left, leftEdge, rightEdge - width);

      this.menu.style.setProperty("--dropdown-left", `${left}px`);
      this.menu.style.setProperty("--dropdown-top", `${top}px`);
      this.menu.style.setProperty("--dropdown-max-height", `${maxHeight}px`);
      this.setAttribute("data-placement", opensAbove ? "top" : "bottom");
      this.setAttribute("data-align", alignment);
      this.setAttribute("data-positioned", "");
    }

    close(restoreFocus = false) {
      this.details.open = false;
      this.releaseOpen();
      if (restoreFocus && this.isConnected)
        this.summary.focus({ preventScroll: true });
    }

    releaseOpen() {
      this.openController?.abort();
      this.openController = null;
      this.resizeObserver?.disconnect();
      this.resizeObserver = null;
      if (this.positionFrame !== null) cancelAnimationFrame(this.positionFrame);
      this.positionFrame = null;
      if (this.usePopover && this.menu.isConnected)
        (this.menu as PopoverElement).hidePopover?.();
      this.removeAttribute("data-positioned");
      this.removeAttribute("data-placement");
      this.removeAttribute("data-align");
      for (const property of positionProperties)
        this.menu.style.removeProperty(property);
      if (activeDropdown === this) setActiveDropdown(null);
    }

    disconnectedCallback() {
      if (!this.controller) return;
      this.controller.abort();
      this.controller = null;
      this.close();
      this.menu.removeAttribute("popover");
      this.removeAttribute("data-enhanced");
    }
  }

  customElements.define(tagName, SiteDropdown);
})();
