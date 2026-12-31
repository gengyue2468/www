import { notifyError } from "../lib/toast.ts";

(() => {
  const tagName = "mermaid-diagram";
  if (customElements.get(tagName)) return;

  type MermaidRuntime = import("__MERMAID_RUNTIME__").MermaidRuntime;
  const darkMedia = window.matchMedia?.("(prefers-color-scheme: dark)");
  const diagrams = new Set<HTMLElement>();
  const loading = new WeakMap<HTMLElement, Promise<void>>();
  let mermaidPromise: Promise<MermaidRuntime> | undefined;
  let renderId = 0;

  const getThemeConfig = (dark: boolean) => ({
    startOnLoad: false,
    theme: "base",
    themeVariables: {
      primaryColor: dark ? "#151515" : "#fffff8",
      primaryTextColor: dark ? "#ddd" : "#111",
      primaryBorderColor: dark ? "oklch(26.9% 0 0)" : "rgba(0, 0, 0, 0.15)",
      lineColor: dark ? "#999" : "#333",
      secondaryColor: dark ? "#1a1a1a" : "#f5f5f5",
      tertiaryColor: dark ? "#1f1f1f" : "#e8e8e8",
      background: "transparent",
      fontFamily: 'Consolas, "Liberation Mono", Menlo, Courier, monospace',
      fontSize: "16px",
    },
    flowchart: {
      useMaxWidth: false,
      htmlLabels: true,
      curve: "basis",
      padding: 20,
      nodeSpacing: 70,
      rankSpacing: 70,
      wrap: true,
    },
  });

  const loadMermaid = () => {
    if (!mermaidPromise) {
      mermaidPromise = import("__MERMAID_RUNTIME__").then(
        (module) => module.default,
      );
    }
    return mermaidPromise;
  };

  const render = async (element: HTMLElement): Promise<void> => {
    const source = element.querySelector<HTMLElement>(".mermaid-source");
    if (!source || loading.has(element)) return;

    const code = (source.textContent || "").trim();
    if (!code) return;

    const promise: Promise<void> = loadMermaid()
      .then(async (mermaid) => {
        mermaid.initialize(getThemeConfig(!!darkMedia?.matches));
        await mermaid.parse(code);
        const { svg } = await mermaid.render("mermaid-" + ++renderId, code);
        if (!element.isConnected) return;

        const output =
          element.querySelector<HTMLElement>(".mermaid-output") ||
          document.createElement("div");
        output.className = "mermaid-output";
        output.setAttribute("role", "img");
        output.setAttribute("aria-label", "Mermaid diagram");
        output.innerHTML = svg;
        element.append(output);
        source.hidden = true;
        element.dataset.state = "rendered";
      })
      .catch((error: unknown) => {
        if (!element.isConnected) return;
        element.dataset.state = "error";
        const message = error instanceof Error ? error.message : String(error);
        const errorBox = document.createElement("p");
        errorBox.className = "mermaid-error";
        errorBox.textContent = "Diagram could not be rendered: " + message;
        element.append(errorBox);
        console.error("Mermaid rendering error:", error);
        notifyError("Failed to render diagram.", message);
      });

    loading.set(element, promise);
    await promise;
  };

  class MermaidDiagram extends HTMLElement {
    observer: IntersectionObserver | null = null;

    connectedCallback() {
      if (this.observer) return;
      diagrams.add(this);

      if ("IntersectionObserver" in window) {
        this.observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) {
              this.observer?.disconnect();
              this.observer = null;
              void render(this);
            }
          },
          { rootMargin: "600px 0px" },
        );
        this.observer.observe(this);
      } else {
        void render(this);
      }
    }

    disconnectedCallback() {
      this.observer?.disconnect();
      this.observer = null;
      diagrams.delete(this);
    }
  }

  customElements.define(tagName, MermaidDiagram);

  darkMedia?.addEventListener("change", () => {
    for (const diagram of diagrams) {
      if (diagram.dataset.state === "rendered") {
        loading.delete(diagram);
        void render(diagram);
      }
    }
  });
})();
