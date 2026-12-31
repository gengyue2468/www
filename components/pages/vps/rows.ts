import { createMarquee, type Marquee } from "../../hooks/marquee.ts";
import { el as element } from "../../lib/dom.ts";
import { finite } from "./format.ts";

export interface MetricRow {
  root: HTMLDivElement;
  value: HTMLElement;
  meter?: HTMLElement;
}

export interface DataRow {
  root: HTMLTableRowElement;
  cells: HTMLElement[];
  label?: HTMLElement;
  target?: HTMLElement;
  link?: HTMLAnchorElement;
  info?: HTMLElement;
  sample?: HTMLTimeElement;
}

// Keep nodes, disclosures and rows alive between full snapshots. Only changed
// text is written: one-second updates must not reset focus, selection or scroll.
export function syncItems<
  T,
  V extends { root: Element; marquee?: Marquee | null },
>(
  parent: Element,
  cache: Map<string, V>,
  items: T[],
  keyOf: (item: T) => string,
  create: (item: T) => V,
  update: (view: V, item: T) => void,
): void {
  const keys = new Set<string>();
  let cursor = parent.firstElementChild;
  for (const item of items) {
    const key = keyOf(item);
    if (keys.has(key)) continue;
    keys.add(key);
    let view = cache.get(key);
    if (!view) {
      view = create(item);
      cache.set(key, view);
    }
    update(view, item);
    if (view.root !== cursor) parent.insertBefore(view.root, cursor);
    cursor = view.root.nextElementSibling;
  }
  for (const [key, view] of cache) {
    if (!keys.has(key)) {
      view.marquee?.disconnect();
      view.root.remove();
      cache.delete(key);
    }
  }
}

export function tableRow(count: number): DataRow {
  const root = element<HTMLTableRowElement>("tr");
  const cells = Array.from({ length: count }, (_, index) => {
    const cell = element<HTMLTableCellElement>(index === 0 ? "th" : "td");
    if (index === 0) cell.scope = "row";
    root.append(cell);
    return cell;
  });
  return { root, cells };
}

export function metricRow(label: string): MetricRow {
  const root = element<HTMLDivElement>("div");
  const value = element<HTMLElement>("dd");
  const content = createMarquee();
  value.append(content.root);
  root.append(element("dt", "", label), value);
  return { root, value: content.source };
}

export function usageRatio(
  direct: unknown,
  used?: unknown,
  total?: unknown,
): number {
  if (finite(direct)) return Math.max(0, Math.min(1, direct / 100));
  if (finite(used) && used >= 0 && finite(total) && total > 0)
    return Math.max(0, Math.min(1, used / total));
  return 0;
}
