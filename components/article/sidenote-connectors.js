import { fnv1a } from "../ui/hash.js";

(() => {
  const tagName = "sidenote-connectors";
  if (customElements.get(tagName)) return;

  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const DESKTOP_QUERY = "(min-width: 761px)";
  const sourceSelector = ".note-connector-source[data-note-target]";

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  function seededRandom(seed) {
    let state = seed >>> 0;
    return () => {
      state += 0x6d2b79f5;
      let value = state;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
  }

  function pointFromRect(rect, rootRect, edge) {
    return {
      x: (edge === "right" ? rect.right : rect.left) - rootRect.left,
      y: rect.top + rect.height / 2 - rootRect.top,
    };
  }

  function formatPoint(point) {
    return `${point.x.toFixed(2)} ${point.y.toFixed(2)}`;
  }

  function createPath(from, to, seed) {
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

  function svgElement(tag) {
    return document.createElementNS(SVG_NAMESPACE, tag);
  }

  function renderConnectors(section, svg, pairs) {
    const rootRect = section.getBoundingClientRect();
    // Read every endpoint before writing SVG attributes. The target anchor marks
    // the beginning of the note, not the centre of a potentially tall note.
    const measurements = pairs.map(({ source, target, targetAnchor, seed }) => {
      const sourceRect = source.getBoundingClientRect();
      const targetRect = target.getBoundingClientRect();
      if ((!sourceRect.width && !sourceRect.height) || (!targetRect.width && !targetRect.height)) return "";
      return createPath(
        pointFromRect(sourceRect, rootRect, "right"),
        pointFromRect(targetAnchor.getBoundingClientRect(), rootRect, "left"),
        seed,
      );
    });
    let visible = false;
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i];
      const d = measurements[i];
      if (d) visible = true;
      if (pair.d === d) continue;
      pair.path.style.display = d ? "" : "none";
      if (d) pair.path.setAttribute("d", d);
      pair.d = d;
    }
    const viewBox = `0 0 ${Math.max(rootRect.width, 1)} ${Math.max(rootRect.height, 1)}`;
    if (svg.getAttribute("viewBox") !== viewBox) svg.setAttribute("viewBox", viewBox);
    section.classList.toggle("sidenote-connectors-ready", visible);
  }

  let sequence = 0;
  function createMarker(svg) {
    const id = `sidenote-arrowhead-${++sequence}`;
    const defs = svgElement("defs");
    const marker = svgElement("marker");
    marker.setAttribute("id", id);
    marker.setAttribute("viewBox", "0 0 10 10");
    marker.setAttribute("refX", "9");
    marker.setAttribute("refY", "5");
    marker.setAttribute("markerWidth", "10");
    marker.setAttribute("markerHeight", "10");
    marker.setAttribute("markerUnits", "userSpaceOnUse");
    marker.setAttribute("orient", "auto");
    const head = svgElement("path");
    head.setAttribute("d", "M 0 0 L 10 5 L 0 10 Z");
    head.setAttribute("fill", "currentColor");
    marker.append(head);
    defs.append(marker);

    svg.append(defs);
    return id;
  }

  class SidenoteConnectors extends HTMLElement {
    connectedCallback() {
      if (this.section) return;
      const section = this.closest("main article section");
      if (!section || !section.querySelector(sourceSelector)) return;

      this.section = section;
      this.media = window.matchMedia(DESKTOP_QUERY);
      this.svg = svgElement("svg");
      this.svg.classList.add("sidenote-connectors");
      this.svg.setAttribute("aria-hidden", "true");
      this.svg.setAttribute("focusable", "false");
      const markerId = createMarker(this.svg);
      section.append(this.svg);
      this.pairs = [];
      this.dirty = true;
      this.controller = new AbortController();
      const { signal } = this.controller;

      this.collect = () => {
        const previous = new Map(this.pairs.map(pair => [pair.source, pair]));
        const pairs = [];
        for (const source of section.querySelectorAll(sourceSelector)) {
          const targetId = source.dataset.noteTarget;
          const target = targetId ? section.querySelector(`#${CSS.escape(targetId)}`) : null;
          const targetAnchor = target?.querySelector(".note-connector-target");
          if (!targetAnchor) continue;
          let pair = previous.get(source);
          if (!pair || pair.target !== target || pair.targetAnchor !== targetAnchor) {
            pair = { source, target, targetAnchor, seed: fnv1a(targetId), path: svgElement("path"), d: null };
            pair.path.setAttribute("marker-end", `url(#${markerId})`);
          }
          pairs.push(pair);
        }
        const retained = new Set(pairs);
        for (const pair of this.pairs) if (!retained.has(pair)) pair.path.remove();
        for (const pair of pairs) if (!pair.path.isConnected) this.svg.append(pair.path);
        this.pairs = pairs;
        this.resizeObserver?.disconnect();
        this.resizeObserver?.observe(section);
        for (const child of section.children) {
          if (child !== this.svg && child !== this) this.resizeObserver?.observe(child);
        }
        for (const pair of pairs) this.resizeObserver?.observe(pair.target);
        this.dirty = false;
      };

      this.schedule = () => {
        if (signal.aborted || this.frame) return;
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          this.svg.style.display = this.media.matches ? "" : "none";
          if (this.media.matches) {
            if (this.dirty) this.collect();
            renderConnectors(section, this.svg, this.pairs);
          } else {
            section.classList.remove("sidenote-connectors-ready");
          }
        });
      };

      section.addEventListener("content-tabs:change", this.schedule, { signal });
      // toggle/load do not bubble. Capture them so position-only changes are
      // handled even when the overall section dimensions remain unchanged.
      for (const name of ["toggle", "load", "error", "change", "transitionend", "animationend"]) {
        section.addEventListener(name, this.schedule, { capture: true, signal });
      }
      window.addEventListener("resize", this.schedule, { passive: true, signal });
      this.mediaChange = this.schedule;
      this.media.addEventListener("change", this.mediaChange);
      if (typeof ResizeObserver === "function") {
        this.resizeObserver = new ResizeObserver(this.schedule);
      }
      this.mutationObserver = new MutationObserver(records => {
        const relevant = records.filter(record => !this.svg.contains(record.target)
          && !(record.target === section && record.type === "attributes" && record.attributeName === "class"));
        if (!relevant.length) return;
        if (relevant.some(record => record.type === "childList"
          || (record.type === "attributes" && ["id", "data-note-target", "class"].includes(record.attributeName)))) this.dirty = true;
        this.schedule();
      });
      this.mutationObserver.observe(section, {
        subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ["open", "hidden", "class", "style", "id", "data-note-target"],
      });
      document.fonts?.addEventListener("loadingdone", this.schedule, { signal });
      document.fonts?.ready?.then(this.schedule);
      this.schedule();
    }

    disconnectedCallback() {
      if (!this.section) return;
      this.media.removeEventListener("change", this.mediaChange);
      this.controller.abort();
      this.mutationObserver?.disconnect();
      this.resizeObserver?.disconnect();
      cancelAnimationFrame(this.frame);
      this.svg?.remove();
      this.section.classList.remove("sidenote-connectors-ready");
      this.section = null;
      this.pairs = [];
    }
  }

  customElements.define(tagName, SidenoteConnectors);
})();
