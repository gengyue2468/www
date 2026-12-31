import { Marquee, createMarquee } from "../../hooks/marquee.ts";
import { el as element } from "../../lib/dom.ts";
import type { VpsNode } from "../../types/api.ts";
import {
  bytes,
  cpuAggregate,
  flagCode,
  fleetValue,
  highestUsage,
  interfaceTotal,
  statusOf,
  number,
  rate,
  stale,
  states,
  write,
  writeName,
} from "./format.ts";

/** Build the fleet metric marquee structure once and return its controller. */
export function setupFleet(fleet: HTMLElement): Marquee {
  for (const value of fleet.querySelectorAll<HTMLElement>("dd")) {
    const content = createMarquee();
    content.source.textContent = value.textContent;
    if (
      value.hasAttribute("data-vps-fleet-high-cpu") ||
      value.hasAttribute("data-vps-fleet-high-memory") ||
      value.hasAttribute("data-vps-fleet-high-disk")
    ) {
      const button = element<HTMLButtonElement>("button", "vps-fleet-jump");
      button.type = "button";
      button.disabled = true;
      button.append(content.root);
      value.replaceChildren(button);
    } else {
      value.replaceChildren(content.root);
    }
  }
  return new Marquee(fleet, fleet, { preserveUpdates: true });
}

/** Update fleet overview values in place without re-creating marquee DOM. */
export function updateFleet(
  fleet: HTMLElement,
  nodes: VpsNode[],
  up: number,
  marquee?: Marquee | null,
): void {
  const recent = (node: VpsNode) =>
    node.status === "up" && !stale(node.network?.sampledAt);
  const regions = new Set(
    nodes
      .map((node) => flagCode(node.name))
      .filter((code): code is string => Boolean(code)),
  );
  const missingFlags = nodes.filter((node) => !flagCode(node.name)).length;
  const otherStates: [string, number][] = states
    .filter((state) => state !== "up")
    .map((state): [string, number] => [
      state,
      nodes.filter((node) => statusOf(node) === state).length,
    ])
    .filter(([, count]) => count > 0);
  const values: Record<string, string | { id: string; label: string } | null> =
    {
      servers: `${up} / ${nodes.length} online`,
      states: otherStates
        .map(([state, count]) => `${count} ${state}`)
        .join(" / "),
      regions: `${regions.size || "—"}${missingFlags ? ` (${missingFlags} without flags)` : ""}`,
      "high-cpu": highestUsage(nodes, "cpuPercent"),
      "high-memory": highestUsage(nodes, "memoryPercent"),
      "high-disk": highestUsage(nodes, "diskPercent"),
      "cpu-usage": cpuAggregate(nodes, (node) => node.cpuPercent, true),
      load: [0, 1, 2]
        .map((index) =>
          cpuAggregate(nodes, (node) => node.loadAverage?.[index], false),
        )
        .join(" / "),
      cores: fleetValue(nodes, [(node) => node.cores], (value) =>
        number.format(value as number),
      ),
      memory: fleetValue(
        nodes,
        [(node) => node.memoryUsedBytes, (node) => node.memoryTotalBytes],
        bytes,
      ),
      disk: fleetValue(
        nodes,
        [(node) => node.diskUsedBytes, (node) => node.diskTotalBytes],
        bytes,
      ),
      inbound: fleetValue(
        nodes,
        [(node) => node.network?.rxBytesPerSecond],
        rate,
        recent,
      ),
      outbound: fleetValue(
        nodes,
        [(node) => node.network?.txBytesPerSecond],
        rate,
        recent,
      ),
      received: fleetValue(
        nodes,
        [(node) => interfaceTotal(node, "rxBytesTotal")],
        bytes,
      ),
      sent: fleetValue(
        nodes,
        [(node) => interfaceTotal(node, "txBytesTotal")],
        bytes,
      ),
    };
  for (const [key, value] of Object.entries(values)) {
    const target = fleet.querySelector<HTMLElement>(`[data-vps-fleet-${key}]`);
    const source = target?.querySelector<HTMLElement>("[data-marquee-source]");
    if (!target || !source) continue;
    if (key.startsWith("high-")) {
      const hit = value && typeof value === "object" ? value : null;
      writeName(source, hit ? hit.label : "—");
      const button = target.querySelector<HTMLButtonElement>(".vps-fleet-jump");
      if (button) {
        if (hit) {
          button.setAttribute("data-vps-jump", hit.id);
          button.disabled = false;
        } else {
          button.removeAttribute("data-vps-jump");
          button.disabled = true;
        }
      }
    } else {
      write(source, typeof value === "string" ? value : "");
    }
  }
  const statesRow = fleet.querySelector<HTMLElement>(
    "[data-vps-fleet-states-row]",
  );
  if (statesRow) statesRow.hidden = otherStates.length === 0;
  fleet.hidden = false;
  marquee?.schedule();
}
