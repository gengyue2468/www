import { formatTimeSeconds } from "../../lib/time.ts";
import { el as element } from "../../lib/dom.ts";
import type { VpsInterface, VpsNode } from "../../types/api.ts";
import flags from "./flags.json";

const STALE_MS = 180000;
export const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
export const loadNumber = new Intl.NumberFormat("en", {
  maximumFractionDigits: 2,
});
const preciseNumber = new Intl.NumberFormat("en", { maximumFractionDigits: 3 });
export const nameOrder = new Intl.Collator("en", {
  sensitivity: "base",
  numeric: true,
});
export const states = ["up", "down", "paused", "pending", "unknown"];
export type Choice = [key: string, label: string];
export const sortChoices: Choice[] = [
  ["name-asc", "Name A–Z"],
  ["name-desc", "Name Z–A"],
  ["cpuPercent", "CPU ↓"],
  ["memoryPercent", "Memory ↓"],
  ["diskPercent", "Disk ↓"],
  ["uptimeSeconds", "Uptime ↓"],
];
export const filterChoices: Choice[] = [
  ["all", "All"],
  ...states.map(
    (state) => [state, state[0]!.toUpperCase() + state.slice(1)] as Choice,
  ),
];

type MetricFormatter = (value: unknown) => string;
type MetricField = [key: string, label: string, format: MetricFormatter];

export const cpuFields: [key: string, label: string][] = [
  ["userPercent", "User"],
  ["systemPercent", "System"],
  ["iowaitPercent", "I/O wait"],
  ["stealPercent", "Steal"],
  ["idlePercent", "Idle"],
  ["irqPercent", "IRQ"],
  ["softirqPercent", "Soft IRQ"],
  ["nicePercent", "Nice"],
];

export const finite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);
export const text = (value: unknown): string =>
  typeof value === "string" && value ? value : "—";
export const statusOf = (node: VpsNode): string =>
  typeof node.status === "string" && states.includes(node.status)
    ? node.status
    : "unknown";
export const percent = (value: unknown): string =>
  finite(value) ? `${number.format(value)}%` : "—";
export const latency = (value: unknown): string =>
  finite(value) ? `${number.format(value)} ms` : "—";
export const sortName = (node: VpsNode): string =>
  text(node.name)
    .normalize("NFKC")
    .replace(/^[^\p{L}]+/u, "")
    .trim();

export function anchorId(node: VpsNode): string {
  const base = sortName(node)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return (
    base || `vps-${String(node.id || "").replace(/[^a-zA-Z0-9_-]+/g, "-")}`
  );
}

export function flagCode(value: unknown): string | null {
  const match =
    typeof value === "string" && value.match(/^([\u{1F1E6}-\u{1F1FF}]{2})/u);
  return match
    ? [...match[1]!]
        .map((char) =>
          String.fromCharCode((char.codePointAt(0) ?? 0) - 0x1f1e6 + 97),
        )
        .join("")
    : null;
}

export function bytes(value: unknown): string {
  if (!finite(value) || value < 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  const index =
    value > 0
      ? Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)))
      : 0;
  return `${number.format(value / 1024 ** index)} ${units[index]}`;
}

export const rate = (value: unknown): string =>
  finite(value) && value >= 0 ? `${bytes(value)}/s` : "—";

export function capacity(
  used: unknown,
  total: unknown,
  value: unknown,
): string {
  if (!(finite(used) && used >= 0) && !(finite(total) && total >= 0))
    return percent(value);
  return `${bytes(used)} / ${bytes(total)}${finite(value) ? ` (${percent(value)})` : ""}`;
}

export const ioFields: MetricField[] = [
  ["readBytesPerSecond", "Read", rate],
  ["writeBytesPerSecond", "Write", rate],
  ["readBytesTotal", "Read total", bytes],
  ["writeBytesTotal", "Written total", bytes],
  ["readTimePercent", "Read time", percent],
  ["writeTimePercent", "Write time", percent],
  ["readAwaitMs", "Read await", latency],
  ["writeAwaitMs", "Write await", latency],
  ["utilizationPercent", "Utilization", percent],
  [
    "queueDepth",
    "Queue depth",
    (value) => (finite(value) ? preciseNumber.format(value) : "—"),
  ],
];

export function uptime(value: unknown): string {
  if (!finite(value) || value < 0) return "—";
  const minutes = Math.floor(value / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  return days
    ? `${days}d ${hours % 24}h`
    : hours
      ? `${hours}h ${minutes % 60}m`
      : `${minutes}m`;
}

export const timestamp = (value: unknown): number =>
  typeof value === "string" ? Date.parse(value) : NaN;

function age(value: unknown): string {
  const time = timestamp(value);
  if (!Number.isFinite(time)) return "—";
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  return seconds < 60
    ? "Just now"
    : seconds < 3600
      ? `${Math.floor(seconds / 60)}m ago`
      : seconds < 86400
        ? `${Math.floor(seconds / 3600)}h ago`
        : `${Math.floor(seconds / 86400)}d ago`;
}

export const stale = (value: unknown): boolean => {
  const time = timestamp(value);
  return !Number.isFinite(time) || Date.now() - time > STALE_MS;
};

export const write = (
  node: Element | null | undefined,
  value: string,
): void => {
  if (node && node.textContent !== value) node.textContent = value;
};

export function writeName(node: HTMLElement, value: string): void {
  if (node.textContent === value) return;
  const match = value.match(/^([\u{1F1E6}-\u{1F1FF}]{2})/u);
  const code = flagCode(value);
  const flag = code ? (flags as Record<string, number[]>)[code] : undefined;
  if (!match || !flag) {
    node.textContent = value;
    return;
  }
  const icon = element("span", "vps-flag", match[1]);
  icon.style.setProperty("--flag-x", `${flag[0]}px`);
  icon.style.setProperty("--flag-y", `${flag[1]}px`);
  icon.style.setProperty("--flag-width", `${flag[2]}px`);
  icon.style.setProperty("--flag-height", `${flag[3]}px`);
  node.replaceChildren(
    icon,
    document.createTextNode(value.slice(match[1]!.length)),
  );
}

export function timeLabel(
  node: HTMLElement,
  value: unknown,
  prefix = "",
): void {
  write(node, `${prefix}${age(value)}`);
  const time = node.closest("time") || node;
  if (typeof value === "string" && Number.isFinite(timestamp(value))) {
    (time as HTMLElement & { dateTime: string }).dateTime = value;
    time.title = formatTimeSeconds(new Date(value));
  } else {
    time.removeAttribute("datetime");
    time.removeAttribute("title");
  }
}

export function fleetValue(
  nodes: VpsNode[],
  fields: Array<(node: VpsNode) => unknown>,
  format: MetricFormatter,
  eligible: (node: VpsNode) => boolean = () => true,
): string {
  const totals = fields.map(() => 0);
  let count = 0;
  for (const node of nodes) {
    const values = fields.map((field) => field(node));
    if (
      !eligible(node) ||
      !values.every((value): value is number => finite(value) && value >= 0)
    )
      continue;
    values.forEach((value, index) => {
      totals[index]! += value;
    });
    count++;
  }
  return count ? totals.map(format).join(" / ") : "-";
}

export function interfaceTotal(
  node: VpsNode,
  field: "rxBytesTotal" | "txBytesTotal",
): number | null {
  const interfaces = node.network?.interfaces;
  if (
    !interfaces ||
    typeof interfaces !== "object" ||
    Array.isArray(interfaces)
  )
    return null;
  const values = Object.values(interfaces).map(
    (item: VpsInterface | undefined) => item?.[field],
  );
  if (
    !values.length ||
    !values.every((value): value is number => finite(value) && value >= 0)
  )
    return null;
  return values.reduce((sum, value) => sum + value, 0);
}

export function cpuAggregate(
  nodes: VpsNode[],
  getValue: (node: VpsNode) => unknown,
  weighted: boolean,
): string {
  let sum = 0;
  let threads = 0;
  let count = 0;
  for (const node of nodes) {
    const value = getValue(node);
    const threadCount = node.threads;
    if (
      statusOf(node) !== "up" ||
      stale(node.updatedAt) ||
      !finite(threadCount) ||
      threadCount <= 0 ||
      !finite(value) ||
      value < 0
    )
      continue;
    sum += weighted ? value * threadCount : value;
    threads += threadCount;
    count++;
  }
  return count
    ? weighted
      ? percent(sum / threads)
      : loadNumber.format(sum / threads)
    : "—";
}

export function highestUsage(
  nodes: VpsNode[],
  field: "cpuPercent" | "memoryPercent" | "diskPercent",
): { id: string; label: string } | null {
  const candidates = nodes.filter(
    (node) =>
      statusOf(node) === "up" &&
      !stale(node.updatedAt) &&
      finite(node[field]) &&
      (node[field] ?? -1) >= 0,
  );
  candidates.sort(
    (a, b) =>
      (b[field] ?? 0) - (a[field] ?? 0) ||
      nameOrder.compare(sortName(a), sortName(b)) ||
      nameOrder.compare(a.id, b.id),
  );
  const node = candidates[0];
  return node
    ? { id: node.id, label: `${text(node.name)} / ${percent(node[field])}` }
    : null;
}
