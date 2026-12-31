import type { DialogElement } from "../../types/elements.ts";
import type { VpsMap } from "./map.ts";
import {
  applyTransform,
  mapPoint,
  resetTransform,
  zoom as zoomMap,
} from "./map.ts";

interface DialogHost {
  controller: AbortController | null;
  map: VpsMap | null;
  mapDialog: DialogElement | null;
  mapRestore: { parent: Node | null; next: Node | null } | null;
  querySelector(selectors: string): Element | null;
}

/** Wire the expanded map dialog once the map SVG exists. */
export function setupDialog(host: DialogHost, mapRoot: HTMLElement): void {
  if (host.mapDialog || !host.map || !host.controller) return;
  const dialog = host.querySelector(
    "[data-vps-map-dialog]",
  ) as DialogElement | null;
  const content = dialog?.querySelector<HTMLElement>(
    "[data-vps-map-dialog-content]",
  );
  const close = dialog?.querySelector<HTMLElement>("[data-dialog-close]");
  const zoomIn = dialog?.querySelector<HTMLElement>("[data-vps-map-zoom-in]");
  const zoomOut = dialog?.querySelector<HTMLElement>("[data-vps-map-zoom-out]");
  const zoomReset = dialog?.querySelector<HTMLElement>(
    "[data-vps-map-zoom-reset]",
  );
  if (!dialog || !content || !close || !zoomIn || !zoomOut || !zoomReset)
    return;
  host.mapDialog = dialog;
  const map = host.map;
  const { signal } = host.controller;
  const open = () => {
    if (dialog.open) return;
    host.mapRestore = { parent: mapRoot.parentNode, next: mapRoot.nextSibling };
    content.append(mapRoot);
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
    close.focus({ preventScroll: true });
  };
  const restore = () => {
    const target = host.mapRestore;
    if (target?.parent?.isConnected)
      target.parent.insertBefore(
        mapRoot,
        target.next?.parentNode === target.parent ? target.next : null,
      );
    else host.querySelector(".vps-sidebar")?.append(mapRoot);
    host.mapRestore = null;
    resetTransform(map);
    mapRoot.focus({ preventScroll: true });
  };
  const zoomBy = (factor: number) => zoomMap(map, factor);
  mapRoot.addEventListener("click", open, { signal });
  mapRoot.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      open();
    },
    { signal },
  );
  zoomIn.addEventListener("click", () => zoomBy(1.5), { signal });
  zoomOut.addEventListener("click", () => zoomBy(1 / 1.5), { signal });
  zoomReset.addEventListener("click", () => resetTransform(map), { signal });
  map.svg.addEventListener(
    "wheel",
    (event) => {
      if (!dialog.open) return;
      event.preventDefault();
      zoomMap(
        map,
        Math.exp(-event.deltaY * 0.0015),
        event.clientX,
        event.clientY,
      );
    },
    { signal, passive: false },
  );
  map.svg.addEventListener(
    "pointerdown",
    (event) => {
      if (!dialog.open || event.button !== 0) return;
      const point = mapPoint(map.svg, event.clientX, event.clientY);
      if (!point) return;
      map.drag = {
        pointerId: event.pointerId,
        x: point.x,
        y: point.y,
        offsetX: map.offsetX,
        offsetY: map.offsetY,
      };
      map.svg.setPointerCapture(event.pointerId);
      map.root.dataset.dragging = "";
    },
    { signal },
  );
  map.svg.addEventListener(
    "pointermove",
    (event) => {
      if (map.drag?.pointerId !== event.pointerId) return;
      const point = mapPoint(map.svg, event.clientX, event.clientY);
      if (!point) return;
      map.offsetX = map.drag.offsetX + point.x - map.drag.x;
      map.offsetY = map.drag.offsetY + point.y - map.drag.y;
      applyTransform(map);
    },
    { signal },
  );
  const endDrag = (event: PointerEvent) => {
    if (map.drag?.pointerId !== event.pointerId) return;
    map.drag = null;
    delete map.root.dataset.dragging;
    if (map.svg.hasPointerCapture(event.pointerId))
      map.svg.releasePointerCapture(event.pointerId);
  };
  map.svg.addEventListener("pointerup", endDrag, { signal });
  map.svg.addEventListener("pointercancel", endDrag, { signal });
  dialog.addEventListener(
    "keydown",
    (event) => {
      if (!dialog.open) return;
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoomBy(1.5);
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        zoomBy(1 / 1.5);
      } else if (event.key === "0") {
        event.preventDefault();
        resetTransform(map);
      }
    },
    { signal },
  );
  dialog.addEventListener("site-dialog:close", restore, { signal });
  dialog.addEventListener("close", restore, { signal });
}
