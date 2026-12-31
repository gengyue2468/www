// Shared date and time formatters.
export const TIME_ZONE = "Asia/Hong_Kong";

const timeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const timeSecondsFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

const shortTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function formatTime(date: Date): string {
  return `${timeFormatter.format(date)} HKT`;
}

export function formatTimeSeconds(date: Date): string {
  return `${timeSecondsFormatter.format(date)} HKT`;
}

export function formatShortTime(date: Date): string {
  return `${shortTimeFormatter.format(date)} HKT`;
}
