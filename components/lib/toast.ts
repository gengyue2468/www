// Shared helper for dispatching global toast notifications.
import { formatError } from "./error.ts";

interface ToastOptions {
  detail?: string;
  tone?: string;
  duration?: number;
}

function showToast(message: unknown, options: ToastOptions = {}) {
  if (typeof message !== "string" || !message.trim()) return;
  if (
    typeof window === "undefined" ||
    typeof window.dispatchEvent !== "function" ||
    typeof CustomEvent !== "function"
  )
    return;
  const detailText =
    typeof options.detail === "string" ? options.detail.trim() : "";
  const detail = {
    message: message.trim(),
    detail: detailText || undefined,
    tone: options.tone || "info",
    duration: options.duration,
  };
  if (
    typeof customElements === "undefined" ||
    !customElements.get("site-toast")
  ) {
    const target = window as Window & { __siteToastQueue?: (typeof detail)[] };
    (target.__siteToastQueue ||= []).push(detail);
  }
  window.dispatchEvent(new CustomEvent("site-toast", { detail }));
}

export function notifyError(
  message: string,
  errorOrOptions?: unknown,
  options: ToastOptions = {},
) {
  const isOptions =
    Boolean(errorOrOptions) &&
    typeof errorOrOptions === "object" &&
    !(errorOrOptions instanceof Error) &&
    ["detail", "tone", "duration"].some(
      (key) => key in (errorOrOptions as object),
    );
  const resolvedOptions = isOptions
    ? (errorOrOptions as ToastOptions)
    : { ...options, detail: formatError(errorOrOptions) };
  showToast(message, { ...resolvedOptions, tone: "error" });
}
