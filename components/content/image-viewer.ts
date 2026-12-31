(() => {
  const tagName = "image-viewer";
  if (customElements.get(tagName)) return;

  // A single, lazily created native dialog serves every image on the page.
  let dialog: HTMLDialogElement | null = null;
  let enlargedImage: HTMLImageElement | null = null;
  let trigger: HTMLElement | null = null;

  function getDialog(): HTMLDialogElement {
    if (dialog) return dialog;
    const viewer = document.createElement("dialog");
    viewer.className = "image-viewer-dialog";
    viewer.setAttribute("aria-label", "图片查看器");
    const image = document.createElement("img");
    image.decoding = "async";
    viewer.append(image);
    viewer.addEventListener("click", (event) => {
      if (event.target === viewer) viewer.close();
    });
    viewer.addEventListener("close", () => {
      image.removeAttribute("src");
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      trigger = null;
    });
    document.body.append(viewer);
    dialog = viewer;
    enlargedImage = image;
    return viewer;
  }

  class ImageViewer extends HTMLElement {
    controller: AbortController | null = null;
    link: HTMLAnchorElement | null = null;

    connectedCallback() {
      if (
        this.controller ||
        typeof HTMLDialogElement === "undefined" ||
        typeof HTMLDialogElement.prototype.showModal !== "function"
      )
        return;
      const link = this.querySelector<HTMLAnchorElement>(
        ":scope > a.image-viewer-link",
      );
      const image = link?.querySelector("img");
      if (!link || !image) return;
      this.link = link;
      this.controller = new AbortController();
      link.addEventListener(
        "click",
        (event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          const viewer = getDialog();
          const enlarged = enlargedImage;
          if (!enlarged) return;
          enlarged.src = image.dataset.full || image.currentSrc || image.src;
          enlarged.alt = image.alt;
          try {
            if (!viewer.open) viewer.showModal();
            trigger = link;
            event.preventDefault();
          } catch {
            // Keep the native original-image link if a modal cannot be opened.
            enlarged.removeAttribute("src");
          }
        },
        { signal: this.controller.signal },
      );
    }

    disconnectedCallback() {
      this.controller?.abort();
      this.controller = null;
      if (trigger === this.link) dialog?.close();
    }
  }

  customElements.define(tagName, ImageViewer);
})();
