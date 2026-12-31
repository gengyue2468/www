import { fnv1a } from "../../lib/hash.ts";
import type { MemoTag } from "../../types/api.ts";

const monthFormatter = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  timeZone: "UTC",
});
const dateFormatter = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});
const weekdayFormatter = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  timeZone: "UTC",
});

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface CalendarRange {
  firstDate: string | null;
  lastDate: string | null;
}

export interface TagItem {
  name: string;
  size: string;
  title: string;
}

export type CalendarCell =
  | { outside: true; number: number }
  | {
      outside: false;
      date: string;
      day: number;
      count: number;
      selected: boolean;
      shade: string | null;
      ariaLabel: string;
    };

export function getCurrentMonth(timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
    }).formatToParts(new Date());
    const year = parts.find((part) => part.type === "year")?.value;
    const month = parts.find((part) => part.type === "month")?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    /* Fall through to local calendar. */
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

const monthDate = (month: string): Date => {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year!, (number ?? 1) - 1, 1));
};

export const shiftMonth = (month: string, amount: number): string => {
  const date = monthDate(month);
  date.setUTCMonth(date.getUTCMonth() + amount);
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
};

export const monthOf = (date: unknown): string | null =>
  typeof date === "string" && datePattern.test(date) ? date.slice(0, 7) : null;
export const validDate = (date: unknown): date is string =>
  typeof date === "string" && datePattern.test(date);
export const validMonth = (month: unknown): month is string =>
  typeof month === "string" && monthPattern.test(month);

export function formatDate(date: string): string {
  return dateFormatter.format(new Date(`${date}T00:00:00Z`));
}

export function formatMonth(month: string): string {
  return monthFormatter.format(monthDate(month));
}

export function getWeekdays(): string[] {
  return Array.from({ length: 7 }, (_, day) =>
    weekdayFormatter.format(new Date(Date.UTC(2021, 7, day + 1))),
  );
}

export function buildCells({
  month,
  days,
  selectedDate,
}: {
  month: string;
  days?: Record<string, number>;
  selectedDate?: string | null;
}): CalendarCell[] {
  const [year, monthNumber] = month.split("-").map(Number);
  const leading = new Date(Date.UTC(year!, monthNumber! - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year!, monthNumber!, 0)).getUTCDate();
  const maxCount = Math.max(1, ...Object.values(days || {}));
  const cells: CalendarCell[] = [];

  // Always fill six weeks, including the adjoining months' muted dates.
  for (let index = 0; index < 42; index += 1) {
    const day = index - leading + 1;
    if (day < 1 || day > daysInMonth) {
      const adjacent = new Date(Date.UTC(year!, monthNumber! - 1, day));
      cells.push({ outside: true, number: adjacent.getUTCDate() });
      continue;
    }
    const date = `${month}-${String(day).padStart(2, "0")}`;
    const count = days?.[date] || 0;
    cells.push({
      outside: false,
      date,
      day,
      count,
      selected: selectedDate === date,
      shade: count ? `${8 + (24 * count) / maxCount}%` : null,
      ariaLabel: count
        ? `${dateFormatter.format(new Date(Date.UTC(year!, monthNumber! - 1, day)))}, ${count} memo${count === 1 ? "" : "s"}`
        : "",
    });
  }
  return cells;
}

export function buildTags(rawTags: unknown): {
  count: number;
  top: TagItem[];
  all: TagItem[];
} {
  const tags: MemoTag[] = [];
  if (Array.isArray(rawTags)) {
    for (const raw of rawTags) {
      if (!raw || typeof raw !== "object") continue;
      const record = raw as { name?: unknown; count?: unknown };
      if (typeof record.name !== "string" || !record.name.trim()) continue;
      if (
        typeof record.count !== "number" ||
        !Number.isInteger(record.count) ||
        record.count <= 0
      )
        continue;
      tags.push({ name: record.name, count: record.count });
    }
  }
  const compare = (a: MemoTag, b: MemoTag) =>
    fnv1a(a.name) - fnv1a(b.name) || a.name.localeCompare(b.name);
  const top = [...tags]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 32)
    .sort(compare);
  tags.sort(compare);
  const max = Math.max(1, ...tags.map((tag) => tag.count));
  const min = Math.min(max, ...tags.map((tag) => tag.count));
  const build = (tag: MemoTag): TagItem => {
    const weight =
      max === min
        ? 0.5
        : (Math.log(tag.count) - Math.log(min)) /
          (Math.log(max) - Math.log(min));
    return {
      name: tag.name,
      size: `${(0.55 + weight * 1.45).toFixed(3)}em`,
      title: `${tag.count} ${tag.count === 1 ? "memo" : "memos"}`,
    };
  };
  return { count: tags.length, top: top.map(build), all: tags.map(build) };
}

export function fitTags(
  list: HTMLElement,
  focusableWhenOverflowing = false,
): void {
  if (!list.clientWidth) return;
  let low = 0.001;
  let high = 1;
  for (let i = 0; i < 14; i++) {
    const scale = (low + high) / 2;
    list.style.fontSize = `${scale}em`;
    if (list.scrollHeight > list.clientHeight) high = scale;
    else low = scale;
  }
  list.style.fontSize = `${low}em`;
  list.classList.toggle(
    "is-overflowing",
    list.scrollHeight > list.clientHeight,
  );
  if (list.classList.contains("is-overflowing") && focusableWhenOverflowing)
    list.tabIndex = 0;
  else list.removeAttribute("tabindex");
}
