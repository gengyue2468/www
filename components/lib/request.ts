// Shared lightweight fetch wrapper with timeout, cancellation, JSON parsing,
// and HTTP status errors for client components.
import { apiUrl } from "./api.ts";
import { errorDetail } from "./error.ts";

export interface RequestOptions extends RequestInit {
  api?: boolean;
  timeout?: number;
  label?: string;
}

export class HttpError extends Error {
  status: number;
  statusText: string;
  url: string;
  headers: Headers | null;
  data: unknown;
  retryAfterMs: number | null;

  constructor(
    response: Response | null | undefined,
    data: unknown,
    label = "",
  ) {
    const status = response?.status ?? 0;
    const statusText = response?.statusText?.trim() || "";
    const detail = errorDetail(data);
    const statusLine = `HTTP ${status}${statusText ? ` ${statusText}` : ""}`;
    super(
      `${label ? `${label} ` : ""}${statusLine}${detail ? `: ${detail}` : ""}`,
    );
    this.name = "HttpError";
    this.status = status;
    this.statusText = statusText;
    this.url = response?.url || "";
    this.headers = response?.headers || null;
    this.data = data;
    this.retryAfterMs = parseRetryAfter(
      response?.headers?.get("Retry-After") ?? null,
    );
  }
}

class TimeoutError extends Error {
  constructor(message = "Request timed out") {
    super(message);
    this.name = "TimeoutError";
  }
}

export function parseRetryAfter(
  value: string | number | null | undefined,
  now = Date.now(),
): number | null {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const seconds = Number(text);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : null;
}

async function errorFromResponse(
  response: Response,
  label = "",
): Promise<HttpError> {
  let data: unknown = null;
  try {
    const text = await response.text();
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
  } catch {
    /* Ignore unreadable error bodies. */
  }
  return new HttpError(response, data, label);
}

async function execute<T>(
  url: string,
  options: RequestOptions,
  consume: (response: Response) => Promise<T>,
): Promise<T> {
  const {
    api = false,
    timeout = 0,
    label = "",
    signal,
    cache = "no-store",
    ...init
  } = options;
  const target = api ? apiUrl(url) : url;
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timeoutPromise: Promise<never> | null = null;
  const timeoutMessage = `${label ? `${label} ` : ""}request timed out after ${timeout} ms`;
  const abort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", abort, { once: true });
  }
  if (timeout > 0) {
    timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new TimeoutError(timeoutMessage));
      }, timeout);
    });
  }
  try {
    // Race the whole operation so a timeout also covers body parsing even if a
    // fetch implementation does not fail promptly on abort.
    const work = (async () => {
      const response = await fetch(target, {
        cache,
        ...init,
        signal: controller.signal,
      });
      return await consume(response);
    })();
    return timeoutPromise
      ? await Promise.race([work, timeoutPromise])
      : await work;
  } catch (error) {
    if (timedOut && !(error instanceof TimeoutError)) {
      const timeoutError = new TimeoutError(timeoutMessage);
      timeoutError.cause = error;
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timer !== null) clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function requestJson<T = unknown>(
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  return execute<T>(url, options, async (response) => {
    if (!response.ok) throw await errorFromResponse(response, options.label);
    if (response.status === 204) return null as T;
    return response.json() as Promise<T>;
  });
}

export function requestText(
  url: string,
  options: RequestOptions = {},
): Promise<string> {
  return execute<string>(url, options, async (response) => {
    if (!response.ok) throw await errorFromResponse(response, options.label);
    return response.text();
  });
}

export function apiJson<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  return requestJson<T>(path, { ...options, api: true });
}
