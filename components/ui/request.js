// Shared lightweight fetch wrapper with timeout, cancellation, JSON parsing,
// and HTTP status errors for client components.
import { apiUrl } from "./api.js";

export class HttpError extends Error {
  constructor(response, data, label = "") {
    const status = response?.status ?? 0;
    super(label ? `${label} HTTP ${status}` : `HTTP ${status}`);
    this.name = "HttpError";
    this.status = status;
    this.statusText = response?.statusText || "";
    this.url = response?.url || "";
    this.headers = response?.headers || null;
    this.data = data;
    this.retryAfterMs = getRetryAfter(response);
  }
}

export class TimeoutError extends Error {
  constructor(message = "Request timed out") {
    super(message);
    this.name = "TimeoutError";
  }
}

export function parseRetryAfter(value, now = Date.now()) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const seconds = Number(text);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : null;
}

export function getRetryAfter(source, now = Date.now()) {
  const headers = source?.headers ?? source;
  return parseRetryAfter(headers?.get?.("Retry-After"), now);
}

async function errorFromResponse(response, label) {
  let data = null;
  try {
    const text = await response.text();
    if (text) {
      try { data = JSON.parse(text); } catch { data = text; }
    }
  } catch { /* Ignore unreadable error bodies. */ }
  return new HttpError(response, data, label);
}

async function execute(url, options, consume) {
  const { api = false, timeout = 0, label = "", signal, cache = "no-store", ...init } = options;
  const target = api ? apiUrl(url) : url;
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;
  let timeoutPromise = null;
  const abort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) controller.abort(signal.reason);
    else signal.addEventListener("abort", abort, { once: true });
  }
  if (timeout > 0) {
    timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new TimeoutError());
      }, timeout);
    });
  }
  try {
    // Race the whole operation so a timeout also covers body parsing even if a
    // fetch implementation does not fail promptly on abort.
    const work = (async () => {
      const response = await fetch(target, { cache, ...init, signal: controller.signal });
      return await consume(response);
    })();
    return timeoutPromise ? await Promise.race([work, timeoutPromise]) : await work;
  } catch (error) {
    if (timedOut && !(error instanceof TimeoutError)) {
      const timeoutError = new TimeoutError();
      timeoutError.cause = error;
      throw timeoutError;
    }
    throw error;
  } finally {
    if (timer !== null) clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function requestJson(url, options = {}) {
  return execute(url, options, async response => {
    if (!response.ok) throw await errorFromResponse(response, options.label);
    if (response.status === 204) return null;
    return response.json();
  });
}

export function requestText(url, options = {}) {
  return execute(url, options, async response => {
    if (!response.ok) throw await errorFromResponse(response, options.label);
    return response.text();
  });
}

export function apiJson(path, options = {}) {
  return requestJson(path, { ...options, api: true });
}

export function apiText(path, options = {}) {
  return requestText(path, { ...options, api: true });
}
