import { LitElement } from "lit";

/**
 * Base for page/layout components that stay in Light DOM so they keep using
 * the site's global editorial CSS. Shadow DOM is reserved for isolated
 * widgets such as <now-playing-card>.
 */
class SiteElement extends LitElement {
  createRenderRoot() {
    return this;
  }
}

/**
 * Shared lifecycle for Light DOM page widgets:
 * - clears authored fallback/no-JS content before the first Lit render;
 * - owns an AbortController for listeners attached during connection;
 * - runs `onConnect(signal)` after the first render and `onDisconnect()` on removal;
 * - reconnects cleanly after the element is moved/reconnected.
 */
export class PageElement extends SiteElement {
  controller: AbortController | null = null;
  private initialized = false;

  /** Set to false when authored children need custom capture. */
  protected get replaceContent(): boolean {
    return true;
  }

  protected prepareContent(): void {
    if (this.replaceContent) this.replaceChildren();
  }

  connectedCallback(): void {
    if (!this.initialized) {
      this.initialized = true;
      this.prepareContent();
    }
    super.connectedCallback();
    if (this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    const start = () => {
      if (this.controller !== controller) return;
      this.onConnect(controller.signal);
    };
    if (this.hasUpdated) start();
    else void this.updateComplete.then(start);
  }

  disconnectedCallback(): void {
    this.onDisconnect();
    this.controller?.abort();
    this.controller = null;
    super.disconnectedCallback();
  }

  protected onConnect(_signal: AbortSignal): void {}

  protected onDisconnect(): void {}
}
