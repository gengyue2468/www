// Reusable paper-style modal dialog built on top of native <dialog>.
// The component owns the modal frame and close button; children remain content.
import type { DialogElement } from "../types/elements.ts";

(() => {
  const tagName = "site-dialog";
  if (customElements.get(tagName)) return;

  const CLOSE_ICON =
    '<svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16"><path d="m3 3 10 10M13 3 3 13"></path></svg>';

  function buildDialog(host: HTMLElement): HTMLDialogElement {
    const dialog = document.createElement("dialog");
    const extraClass = host.getAttribute("dialog-class")?.trim();
    dialog.className = `ui-dialog${extraClass ? ` ${extraClass}` : ""}`;
    const label = host.getAttribute("label")?.trim();
    if (label) dialog.setAttribute("aria-label", label);

    const closeButton = document.createElement("button");
    closeButton.className = "ui-dialog-close";
    closeButton.type = "button";
    closeButton.setAttribute("data-dialog-close", "");
    closeButton.setAttribute(
      "aria-label",
      host.getAttribute("close-label")?.trim() || "Close",
    );
    closeButton.innerHTML = CLOSE_ICON;

    const children = [...host.childNodes];
    dialog.append(closeButton, ...children);
    host.append(dialog);
    return dialog;
  }

  class SiteDialog extends HTMLElement implements DialogElement {
    controller: AbortController | null = null;
    dialog: HTMLDialogElement | null = null;

    connectedCallback() {
      if (this.controller) return;
      this.dialog = this.querySelector<HTMLDialogElement>(":scope > dialog");
      if (!this.dialog) this.dialog = buildDialog(this);
      if (!this.dialog) return;

      this.controller = new AbortController();
      const { signal } = this.controller;
      for (const closeButton of this.dialog.querySelectorAll(
        "[data-dialog-close]",
      )) {
        closeButton.addEventListener("click", () => this.close(), { signal });
      }
      this.dialog.addEventListener(
        "click",
        (event) => {
          if (event.target === this.dialog) this.close();
        },
        { signal },
      );
      this.dialog.addEventListener(
        "close",
        () => {
          this.dispatchEvent(
            new CustomEvent("site-dialog:close", { bubbles: true }),
          );
        },
        { signal },
      );
    }

    disconnectedCallback() {
      if (this.dialog?.open) this.dialog.close();
      this.controller?.abort();
      this.controller = null;
    }

    get open() {
      return Boolean(this.dialog?.open);
    }

    showModal() {
      if (
        !this.dialog ||
        typeof this.dialog.showModal !== "function" ||
        this.dialog.open
      )
        return false;
      this.dialog.showModal();
      this.dispatchEvent(
        new CustomEvent("site-dialog:open", { bubbles: true }),
      );
      return true;
    }

    close() {
      if (this.dialog?.open) this.dialog.close();
    }
  }

  customElements.define(tagName, SiteDialog);
})();
