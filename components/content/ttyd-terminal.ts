(() => {
  const tagName = "ttyd-terminal";
  if (customElements.get(tagName)) return;

  const DEFAULT_HEIGHT = 400;

  class TtydTerminal extends HTMLElement {
    controller: AbortController | null = null;
    iframe: HTMLIFrameElement | null = null;
    activated = false;

    connectedCallback() {
      if (this.controller) return;
      if (!this.iframe) this.build();
      const iframe = this.iframe;
      if (!iframe || this.activated) return;

      this.controller = new AbortController();
      const { signal } = this.controller;
      const activate = () => {
        if (this.activated) return;
        this.activated = true;
        iframe.removeAttribute("inert");
        iframe.removeAttribute("tabindex");
        this.removeAttribute("role");
        this.removeAttribute("tabindex");
        this.removeAttribute("aria-label");
        this.controller?.abort();
        this.controller = null;
        iframe.focus();
      };
      this.addEventListener("click", activate, { signal });
      this.addEventListener(
        "keydown",
        (event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          activate();
        },
        { signal },
      );
    }

    disconnectedCallback() {
      this.controller?.abort();
      this.controller = null;
    }

    build() {
      const source = this.getAttribute("src")?.trim() || "";
      const title = this.getAttribute("title")?.trim() || "Terminal";
      let src = "";
      try {
        const url = new URL(source, window.location.origin);
        if (url.protocol === "http:" || url.protocol === "https:")
          src = url.href;
      } catch {
        src = "";
      }
      if (!src) {
        const fallback = document.createElement("p");
        fallback.textContent = "Terminal unavailable.";
        this.replaceChildren(fallback);
        return;
      }

      const requestedHeight = Number(this.getAttribute("height"));
      const height =
        Number.isFinite(requestedHeight) && requestedHeight > 0
          ? Math.min(1200, Math.max(120, requestedHeight))
          : DEFAULT_HEIGHT;

      const iframe = document.createElement("iframe");
      iframe.src = src;
      iframe.title = title;
      iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
      iframe.tabIndex = -1;
      iframe.setAttribute("inert", "");
      iframe.style.height = `${height}px`;
      this.replaceChildren(iframe);
      this.classList.add("ttyd-terminal");
      this.iframe = iframe;
      this.activated = false;
      this.setAttribute("role", "button");
      this.tabIndex = 0;
      if (!this.hasAttribute("aria-label"))
        this.setAttribute("aria-label", `启用终端：${title}`);
    }
  }

  customElements.define(tagName, TtydTerminal);
})();
