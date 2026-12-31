import { fnv1a } from "../lib/hash.ts";

(() => {
  const tagName = "sidenote-connectors";
  if (customElements.get(tagName)) return;

  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const DESKTOP_QUERY = "(min-width: 761px)";
  const sourceSelector = ".note-connector-source[data-note-target]";

  interface Point {
    x: number;
    y: number;
  }

  interface ConnectorPair {
    source: Element;
    target: Element;
    targetAnchor: Element;
    seed: number;
    path: SVGPathElement;
    d: string | null;
  }

  const clamp = (value: number, min: number, max: number) =>
    Math.min(max, Math.max(min, value));

  function seededRandom(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state += 0x6d2b79f5;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pointFromRect(
    rect: DOMRect,
    rootRect: DOMRect,
    edge: "left" | "right",
  ): Point {
    return {
      x: (edge === "right" ? rect.right : rect.left) - rootRect.left,
      y: rect.top + rect.height / 2 - rootRect.top,
    };
  }

  function formatPoint(point: Point): string {
    return `${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
  }

  function createPath(from: Point, to: Point, seed: number): string {
    const rawDx = to.x - from.x;
    const rawDy = to.y - from.y;
    const rawLength = Math.max(Math.hypot(rawDx, rawDy), 1);
    const trim = Math.min(10, rawLength * 0.22);
    const unit = { x: rawDx / rawLength, y: rawDy / rawLength };
    from = { x: from.x + unit.x * trim, y: from.y + unit.y * trim };
    to = { x: to.x - unit.x * trim, y: to.y - unit.y * trim };

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.max(Math.hypot(dx, dy), 1);
    const direction = dx < 0 ? -1 : 1;
    const normal = { x: -dy / length, y: dx / length };
    const random = seededRandom(seed);
    const handleRatio = 0.34 + random() * 0.1;
    const handle = clamp(Math.abs(dx) * handleRatio, 28, 124);
    const bendLimit = clamp(length * 0.12, 8, 32);
    const bend = (random() * 2 - 1) * bendLimit;
    const bendTo = bend * (0.65 + random() * 0.2);
    const controlRise = dy * (0.08 + random() * 0.08);
    const controlFrom = {
      x: from.x + direction * handle + normal.x * bend,
      y: from.y + controlRise + normal.y * bend,
    };
    const controlTo = {
      x: to.x - direction * handle + normal.x * bendTo,
      y: to.y - controlRise + normal.y * bendTo,
    };

    return `M ${formatPoint(from)} C ${formatPoint(controlFrom)}, ${formatPoint(controlTo)}, ${formatPoint(to)}`;
  }

  function svgElement<T extends SVGElement>(tag: string): T {
    return document.createElementNS(SVG_NAMESPACE, tag) as T;
  }

  function renderConnectors(
    section: Element,
    svg: SVGSVGElement,
    pairs: ConnectorPair[],
  ): void {
    const rootRect = section.getBoundingClientRect();
    // Read every endpoint before writing SVG attributes. The target anchor marks
    // the beginning of the note, not the centre of a potentially tall note.
    const measurements = pairs.map(({ source, target, targetAnchor, seed }) => {
      const sourceRect = source.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      if (
        (!sourceRect.width && !sourceRect.height) ||
        (!targetRect.width && !targetRect.height)
      )
        return "";
      return createPath(
        pointFromRect(sourceRect, rootRect, "right"),
        pointFromRect(targetAnchor.getBoundingClientRect(), rootRect, "left"),
        seed,
      );
    });
    let visible = false;
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i]!;
      const d = measurements[i] ?? "";
      if (d) visible = true;
      if (pair.d === d) continue;
      pair.path.style.display = d ? "" : "none";
      if (d) pair.path.setAttribute("d", d);
      pair.d = d;
    }
    const viewBox = `0 0 ${Math.max(rootRect.width, 1)} ${Math.max(rootRect.height, 1)}`;
    if (svg.getAttribute("viewBox") !== viewBox)
      svg.setAttribute("viewBox", viewBox);
    section.classList.toggle("sidenote-connectors-ready", visible);
  }

  let sequence = 0;
  function createMarker(svg: SVGSVGElement): string {
    const id = `sidenote-arrowhead-${++sequence}`;
    const defs = svgElement<SVGDefsElement>("defs");
    const marker = svgElement<SVGMarkerElement>("marker");
    marker.setAttribute("id", id);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "9");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "10");
    marker.setAttribute("markerHeight", "10");
    marker.setAttribute("markerUnits", "userSpaceOnUse");
    marker.setAttribute("orient", "auto");
    const head = svgElement<SVGPathElement>("path");
    head.setAttribute("d", "M 0 0 L 10 5 L 0 10 Z");
    head.setAttribute("fill", "currentColor");
    marker.append(head);
    defs.append(marker);

    svg.append(defs);
    return id;
  }

  class SidenoteConnectors extends HTMLElement {
    section: HTMLElement | null = null;
    media: MediaQueryList | null = null;
    svg: SVGSVGElement | null = null;
    pairs: ConnectorPair[] = [];
    dirty = true;
    controller: AbortController | null = null;
    collect: () => void = () => {};
    schedule: () => void = () => {};
    frame = 0;
    mediaChange: (() => void) | null = null;
    resizeObserver: ResizeObserver | null = null;
    mutationObserver: MutationObserver | null = null;

    connectedCallback() {
      if (this.section) return;
      const section = this.closest<HTMLElement>("main article section");
      if (!section || !section.querySelector(sourceSelector)) return;

      this.section = section;
      const media = window.matchMedia(DESKTOP_QUERY);
      this.media = media;
      const svg = svgElement<SVGSVGElement>("svg");
      this.svg = svg;
      svg.classList.add("sidenote-connectors");
      svg.setAttribute("aria-hidden", "true");
      svg.setAttribute("focusable", "false");
      const markerId = createMarker(svg);
      section.append(svg);
      this.pairs = [];
      this.dirty = true;
      const controller = new AbortController();
      this.controller = controller;
      const { signal } = controller;

      const collect = () => {
        const previous = new Map(this.pairs.map((pair) => [pair.source, pair]));
        const pairs: ConnectorPair[] = [];
        for (const source of section.querySelectorAll<HTMLElement>(
          sourceSelector,
        )) {
          const targetId = source.dataset.noteTarget;
          const target = targetId
            ? section.querySelector(`#${CSS.escape(targetId)}`)
            : null;
          const targetAnchor = target?.querySelector(".note-connector-target");
          if (!target || !targetAnchor) continue;
          let pair = previous.get(source);
          if (
            !pair ||
            pair.target !== target ||
            pair.targetAnchor !== targetAnchor
          ) {
            const path = svgElement<SVGPathElement>("path");
            pair = {
              source,
              target,
              targetAnchor,
              seed: fnv1a(targetId ?? ""),
              path,
              d: null,
            };
            path.setAttribute("marker-end", `url(#${markerId})`);
          }
          pairs.push(pair);
        }
        const retained = new Set(pairs);
        for (const pair of this.pairs)
          if (!retained.has(pair)) pair.path.remove();
        for (const pair of pairs)
          if (!pair.path.isConnected) svg.append(pair.path);
        this.pairs = pairs;
        this.resizeObserver?.disconnect();
        this.resizeObserver?.observe(section);
        for (const child of section.children) {
          if (child !== svg && child !== this)
            this.resizeObserver?.observe(child);
        }
        for (const pair of pairs) this.resizeObserver?.observe(pair.target);
        this.dirty = false;
      };
      this.collect = collect;

      const schedule = () => {
        if (signal.aborted || this.frame) return;
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          svg.style.display = media.matches ? "" : "none";
          if (media.matches) {
            if (this.dirty) collect();
            renderConnectors(section, svg, this.pairs);
          } else {
            section.classList.remove("sidenote-connectors-ready");
          }
        });
      };
      this.schedule = schedule;

      section.addEventListener("content-tabs:change", schedule, { signal });
      // toggle/load do not bubble. Capture them so position-only changes are
      // handled even when the overall section dimensions remain unchanged.
      for (const name of [
        "toggle",
        "load",
        "error",
        "change",
        "transitionend",
        "animationend",
      ]) {
        section.addEventListener(name, schedule, { capture: true, signal });
      }
      window.addEventListener("resize", schedule, { passive: true, signal });
      this.mediaChange = schedule;
      media.addEventListener("change", schedule);
      if (typeof ResizeObserver === "function") {
        this.resizeObserver = new ResizeObserver(schedule);
      }
      this.mutationObserver = new MutationObserver((records) => {
        const relevant = records.filter(
          (record) =>
            !svg.contains(record.target) &&
            !(
              record.target === section &&
              record.type === "attributes" &&
              record.attributeName === "class"
            ),
        );
        if (!relevant.length) return;
        if (
          relevant.some(
            (record) =>
              record.type === "childList" ||
              (record.type === "attributes" &&
                record.attributeName !== null &&
                ["id", "data-note-target", "class"].includes(
                  record.attributeName,
                )),
          )
        )
          this.dirty = true;
        schedule();
      });
      this.mutationObserver.observe(section, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "open",
          "hidden",
          "class",
          "style",
          "id",
          "data-note-target",
        ],
      });
      document.fonts?.addEventListener("loadingdone", schedule, { signal });
      document.fonts?.ready?.then(schedule);
      schedule();
    }

    disconnectedCallback() {
      const section = this.section;
      if (!section) return;
      if (this.media && this.mediaChange)
        this.media.removeEventListener("change", this.mediaChange);
      this.controller?.abort();
      this.mutationObserver?.disconnect();
      this.resizeObserver?.disconnect();
      cancelAnimationFrame(this.frame);
      this.svg?.remove();
      section.classList.remove("sidenote-connectors-ready");
      this.section = null;
      this.media = null;
      this.pairs = [];
    }
  }

  customElements.define(tagName, SidenoteConnectors);
})();
