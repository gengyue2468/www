import { formatShortTime } from "../../lib/time.ts";

const percentFormatter = new Intl.NumberFormat("en", {
  style: "percent",
  maximumFractionDigits: 2,
});

const latencyFormatter = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
});

export type StateClass = "up" | "down" | "unknown";
export interface StateInfo {
  className: StateClass;
  label: string;
}

export function stateInfo(status: number | undefined): StateInfo {
  switch (status) {
    case 1:
      return { className: "up", label: "Operational" };
    case 0:
      return { className: "down", label: "Down" };
    default:
      return { className: "unknown", label: "Unknown" };
  }
}

export function parseDate(value: unknown): Date {
  if (typeof value !== "string" || !value.trim()) return new Date(NaN);
  const iso = value.trim().replace(" ", "T");
  return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}Z`);
}

export function formatChecked(value: unknown): string {
  if (typeof value !== "string") return "";
  const date = parseDate(value);
  return Number.isFinite(date.getTime()) ? formatShortTime(date) : value;
}

export function formatUptime(value: unknown): string {
  const uptime = typeof value === "number" ? value : NaN;
  return Number.isFinite(uptime)
    ? percentFormatter.format(Math.max(0, Math.min(1, uptime)))
    : "—";
}

export function formatLatency(value: unknown): string {
  const latency = Number(value);
  return value != null && Number.isFinite(latency)
    ? `${latencyFormatter.format(latency)} ms`
    : "Unavailable";
}
