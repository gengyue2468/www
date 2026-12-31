function readDetail(value: unknown, depth = 0): string {
  if (value == null || depth > 5) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (Array.isArray(value)) {
    return value
      .map((item) => readDetail(item, depth + 1))
      .filter(Boolean)
      .join("; ");
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length === 0) return "";
    if (keys.length === 1) return readDetail(record[keys[0]], depth + 1);
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return "";
}

/** Extract readable details from upstream payloads or arbitrary error-like values. */
export function errorDetail(value: unknown): string {
  return readDetail(value);
}

type ErrorWithDetails = Error & { data?: unknown; cause?: unknown };

/** Format an error with its upstream response details and nested cause. */
export function formatError(error: unknown): string {
  if (error == null) return "";
  if (typeof error === "string") return error.trim();
  if (!(error instanceof Error)) return errorDetail(error);
  const parts: string[] = [];
  const message = (error.message || error.name || "").trim();
  if (message) parts.push(message);
  const details = error as ErrorWithDetails;
  const data = details.data;
  if (data != null) {
    const detail = errorDetail(data);
    if (detail && !message.includes(detail)) parts.push(detail);
  }
  const cause = details.cause;
  if (cause && cause !== error) {
    const detail =
      cause instanceof Error
        ? (cause.message || cause.name || "").trim()
        : errorDetail(cause);
    if (detail && !parts.some((part) => part.includes(detail)))
      parts.push(detail);
  }
  return parts.join(": ") || error.name || "";
}
