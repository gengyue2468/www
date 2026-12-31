import { resolve } from "path";
import { pathToFileURL } from "url";

export interface DevProxyErrorResponse {
  status: number;
  body: unknown;
}

export type DevProxyRedirect = "follow" | "manual" | "error";

export interface DevProxyRule {
  /** Optional label used for diagnostics. */
  name?: string;
  /** Allowed HTTP methods (case-insensitive). Defaults to ["GET"]. */
  methods?: string[];
  /** Exact path (default) or prefix path. Prefix paths must end with "/". */
  match?: "exact" | "prefix";
  /** Decoded public request path, starting with "/". */
  path: string;
  /** Per-rule upstream base URL override. */
  upstream?: string;
  /** Public path prefix stripped before forwarding. Defaults to config.stripPrefix or "/api". */
  stripPrefix?: string;
  /** Request headers copied to the upstream request. */
  forwardRequestHeaders?: string[];
  /** Upstream response headers copied to the browser response. */
  forwardResponseHeaders?: string[];
  /** Fallback Content-Type when the upstream response has none. */
  defaultContentType?: string;
  /** Response headers always set on proxied responses. */
  responseHeaders?: Record<string, string>;
  /** Forward each upstream Set-Cookie header individually. */
  forwardSetCookie?: boolean;
  /** Forward the request body to the upstream. */
  forwardBody?: boolean;
  /** Fetch redirect mode. Defaults to "follow". */
  redirect?: DevProxyRedirect;
  /** Disable Bun's server timeout for streaming (SSE) upstream responses. */
  disableTimeout?: boolean;
  /** Response returned when the upstream request fails. */
  errorResponse?: DevProxyErrorResponse;
}

export interface DevProxyConfig {
  /** Upstream base URL, e.g. "https://api.gy.run". */
  upstream: string;
  /** Public path prefix stripped before forwarding. Defaults to "/api". */
  stripPrefix?: string;
  /** Explicit allowlist rules, evaluated in order; first match wins. */
  rules: DevProxyRule[];
}

export interface DevProxyServerContext {
  timeout(req: Request, seconds: number): void;
}

export interface DevProxy {
  handle(
    req: Request,
    url: URL,
    decodedPathname: string,
    server: DevProxyServerContext,
  ): Promise<Response | null>;
  reload(initial?: boolean): Promise<boolean>;
}

export interface NormalizedProxyPath {
  /** Canonical decoded pathname used for allowlist matching. */
  pathname: string;
  /** Decoded non-empty path segments. */
  segments: string[];
  /** Whether the request path ended with a slash (root excluded). */
  trailingSlash: boolean;
}

const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const METHOD_RE = /^[A-Z][A-Z0-9-]*$/;

interface CompiledRule {
  name?: string;
  methods: Set<string>;
  match: "exact" | "prefix";
  path: string;
  upstream: string;
  stripPrefix: string;
  forwardRequestHeaders: string[];
  forwardResponseHeaders: string[];
  defaultContentType?: string;
  responseHeaders: Array<[string, string]>;
  forwardSetCookie: boolean;
  forwardBody: boolean;
  redirect: DevProxyRedirect;
  disableTimeout: boolean;
  errorResponse: DevProxyErrorResponse;
}

interface CompiledConfig {
  upstream: string;
  rules: CompiledRule[];
}

function fail(message: string): never {
  throw new Error(`Invalid dev proxy config: ${message}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlCharacters(value: string): boolean {
  return /[\x00-\x1f\x7f]/.test(value);
}

function validateUpstream(value: unknown, label: string): string {
  if (typeof value !== "string" || value.trim() === "")
    fail(`${label} must be a non-empty URL`);
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    fail(`${label} is not a valid URL: ${value}`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    fail(`${label} must use http:// or https://: ${value}`);
  }
  if (parsed.username || parsed.password)
    fail(`${label} must not contain credentials`);
  if (parsed.search || parsed.hash)
    fail(`${label} must not contain a query string or fragment`);
  return parsed.href.replace(/\/+$/, "");
}

function validatePrefix(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.startsWith("/")) {
    fail(`${label} must be an absolute path starting with "/"`);
  }
  if (
    value.includes("\\") ||
    /[?#]/.test(value) ||
    hasControlCharacters(value)
  ) {
    fail(`${label} contains forbidden characters`);
  }
  const segments = value.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === "..")) {
    fail(`${label} must not contain "." or ".." segments`);
  }
  const trimmed = value.replace(/\/+$/, "");
  return trimmed === "" ? "/" : trimmed;
}

function validateRoutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.startsWith("/")) {
    fail(`${label} must be an absolute path starting with "/"`);
  }
  if (
    value.includes("\\") ||
    /[?#]/.test(value) ||
    hasControlCharacters(value)
  ) {
    fail(`${label} contains forbidden characters`);
  }
  const trailingSlash = value.length > 1 && value.endsWith("/");
  const segments = value.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === "..")) {
    fail(`${label} must not contain "." or ".." segments`);
  }
  if (segments.length === 0) return "/";
  return "/" + segments.join("/") + (trailingSlash ? "/" : "");
}

function compileMethods(value: unknown, label: string): Set<string> {
  if (value === undefined) return new Set(["GET"]);
  if (!Array.isArray(value) || value.length === 0) {
    fail(`${label} must be a non-empty array of HTTP methods`);
  }
  const methods = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") fail(`${label} must contain strings`);
    const method = entry.trim().toUpperCase();
    if (!METHOD_RE.test(method))
      fail(`${label} contains invalid HTTP method ${JSON.stringify(entry)}`);
    methods.add(method);
  }
  return methods;
}

function compileHeaderList(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${label} must be an array of header names`);
  const headers: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string" || !HEADER_NAME_RE.test(entry)) {
      fail(`${label} contains invalid header name ${JSON.stringify(entry)}`);
    }
    const name = entry.toLowerCase();
    if (!seen.has(name)) {
      seen.add(name);
      headers.push(name);
    }
  }
  return headers;
}

function compileHeaderRecord(
  value: unknown,
  label: string,
): Array<[string, string]> {
  if (value === undefined) return [];
  if (!isRecord(value))
    fail(`${label} must be an object of header names to values`);
  const headers: Array<[string, string]> = [];
  for (const [name, rawValue] of Object.entries(value)) {
    if (!HEADER_NAME_RE.test(name))
      fail(`${label} contains invalid header name ${JSON.stringify(name)}`);
    if (typeof rawValue !== "string" || /[\r\n\0]/.test(rawValue)) {
      fail(`${label}.${name} must be a string without line breaks or NUL`);
    }
    headers.push([name, rawValue]);
  }
  return headers;
}

function compileErrorResponse(
  value: unknown,
  label: string,
): DevProxyErrorResponse {
  if (value === undefined)
    return { status: 502, body: { error: "Upstream API unavailable" } };
  if (!isRecord(value)) fail(`${label} must be an object with status and body`);
  const status = value.status;
  if (
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < 400 ||
    status > 599
  ) {
    fail(`${label}.status must be an integer HTTP error status`);
  }
  return { status, body: value.body };
}

function optionalBoolean(value: unknown, label: string): boolean {
  if (value === undefined) return false;
  if (typeof value !== "boolean") fail(`${label} must be a boolean`);
  return value;
}

function compileRedirect(value: unknown, label: string): DevProxyRedirect {
  if (value === undefined) return "follow";
  if (value === "follow" || value === "manual" || value === "error")
    return value;
  fail(`${label} must be "follow", "manual", or "error"`);
}

function compileRule(
  value: unknown,
  index: number,
  defaultUpstream: string,
  defaultStripPrefix: string,
): CompiledRule {
  const label = `rules[${index}]`;
  if (!isRecord(value)) fail(`${label} must be an object`);

  const path = validateRoutePath(value.path, `${label}.path`);
  const match = value.match ?? "exact";
  if (match !== "exact" && match !== "prefix") {
    fail(`${label}.match must be "exact" or "prefix"`);
  }
  if (match === "prefix" && !path.endsWith("/")) {
    fail(`${label}.path must end with "/" when match is "prefix"`);
  }

  let name: string | undefined;
  if (value.name !== undefined) {
    if (typeof value.name !== "string") fail(`${label}.name must be a string`);
    name = value.name;
  }

  let defaultContentType: string | undefined;
  if (value.defaultContentType !== undefined) {
    if (
      typeof value.defaultContentType !== "string" ||
      /[\r\n\0]/.test(value.defaultContentType)
    ) {
      fail(`${label}.defaultContentType must be a valid header value`);
    }
    defaultContentType = value.defaultContentType;
  }

  const upstream =
    value.upstream === undefined
      ? defaultUpstream
      : validateUpstream(value.upstream, `${label}.upstream`);
  const stripPrefix =
    value.stripPrefix === undefined
      ? defaultStripPrefix
      : validatePrefix(value.stripPrefix, `${label}.stripPrefix`);

  return {
    ...(name !== undefined ? { name } : {}),
    methods: compileMethods(value.methods, `${label}.methods`),
    match,
    path,
    upstream,
    stripPrefix,
    forwardRequestHeaders: compileHeaderList(
      value.forwardRequestHeaders,
      `${label}.forwardRequestHeaders`,
    ),
    forwardResponseHeaders: compileHeaderList(
      value.forwardResponseHeaders,
      `${label}.forwardResponseHeaders`,
    ),
    ...(defaultContentType !== undefined ? { defaultContentType } : {}),
    responseHeaders: compileHeaderRecord(
      value.responseHeaders,
      `${label}.responseHeaders`,
    ),
    forwardSetCookie: optionalBoolean(
      value.forwardSetCookie,
      `${label}.forwardSetCookie`,
    ),
    forwardBody: optionalBoolean(value.forwardBody, `${label}.forwardBody`),
    redirect: compileRedirect(value.redirect, `${label}.redirect`),
    disableTimeout: optionalBoolean(
      value.disableTimeout,
      `${label}.disableTimeout`,
    ),
    errorResponse: compileErrorResponse(
      value.errorResponse,
      `${label}.errorResponse`,
    ),
  };
}

function compileConfig(value: unknown): CompiledConfig {
  if (!isRecord(value)) fail("expected a config object");
  const upstream = validateUpstream(value.upstream, "upstream");
  const stripPrefix =
    value.stripPrefix === undefined
      ? "/api"
      : validatePrefix(value.stripPrefix, "stripPrefix");
  if (!Array.isArray(value.rules)) fail("rules must be an array");
  const rules = value.rules.map((rule, index) =>
    compileRule(rule, index, upstream, stripPrefix),
  );
  return { upstream, rules };
}

/**
 * Decode and normalize a request pathname without ever allowing a path segment
 * to become "." / ".." after decoding (including double-encoded traversal).
 */
export function normalizeProxyRequestPath(
  rawPathname: string,
): NormalizedProxyPath | null {
  if (!rawPathname.startsWith("/")) return null;
  const segments: string[] = [];
  for (const rawSegment of rawPathname.split("/")) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(rawSegment);
    } catch {
      return null;
    }
    if (decoded === "") continue;
    if (decoded === "." || decoded === "..") return null;
    if (
      decoded.includes("\0") ||
      decoded.includes("/") ||
      decoded.includes("\\")
    )
      return null;
    if (hasControlCharacters(decoded)) return null;
    // Reject leftover percent-encoded bytes (e.g. %252e%252e) so a second
    // decoding pass upstream cannot turn them into traversal or separators.
    if (/%[0-9a-fA-F]{2}/.test(decoded)) return null;
    segments.push(decoded);
  }
  if (segments.length === 0)
    return { pathname: "/", segments, trailingSlash: false };
  const trailingSlash = rawPathname.endsWith("/");
  return {
    pathname: "/" + segments.join("/") + (trailingSlash ? "/" : ""),
    segments,
    trailingSlash,
  };
}

function encodePathSegments(
  segments: readonly string[],
  trailingSlash: boolean,
): string {
  if (segments.length === 0) return "/";
  return (
    "/" +
    segments.map((segment) => encodeURIComponent(segment)).join("/") +
    (trailingSlash ? "/" : "")
  );
}

function buildUpstreamPath(
  normalized: NormalizedProxyPath,
  stripPrefix: string,
): string {
  const prefixSegments =
    stripPrefix === "/" ? [] : stripPrefix.split("/").filter(Boolean);
  const hasPrefix =
    prefixSegments.length === 0 ||
    prefixSegments.every(
      (segment, index) => normalized.segments[index] === segment,
    );
  const stripped = hasPrefix
    ? normalized.segments.slice(prefixSegments.length)
    : normalized.segments;
  const trailingSlash = stripped.length > 0 && normalized.trailingSlash;
  return encodePathSegments(stripped, trailingSlash);
}

function matchesRule(
  rule: CompiledRule,
  method: string,
  pathname: string,
): boolean {
  if (!rule.methods.has(method.toUpperCase())) return false;
  return rule.match === "exact"
    ? pathname === rule.path
    : pathname.startsWith(rule.path);
}

function errorResponse(rule: CompiledRule): Response {
  const headers = { "Cache-Control": "no-store" };
  const body = rule.errorResponse.body;
  if (typeof body === "string") {
    return new Response(body, { status: rule.errorResponse.status, headers });
  }
  return Response.json(body, { status: rule.errorResponse.status, headers });
}

async function loadRawConfig(
  configPath: string,
  sequence: number,
): Promise<unknown> {
  if (configPath.toLowerCase().endsWith(".json")) {
    return JSON.parse(await Bun.file(configPath).text()) as unknown;
  }
  const moduleUrl = `${pathToFileURL(configPath).href}?dev-proxy-reload=${Date.now()}-${sequence}`;
  const module = (await import(moduleUrl)) as {
    default?: unknown;
    devProxyConfig?: unknown;
  };
  return module.default ?? module.devProxyConfig;
}

/**
 * Config-driven development API proxy. The config module is re-imported with a
 * cache-busting query on reload() so rules can change without restarting.
 */
export function createDevProxy(configPath: string): DevProxy {
  const absoluteConfigPath = resolve(configPath);
  let compiled: CompiledConfig | null = null;
  let sequence = 0;
  let loading: Promise<boolean> | null = null;
  let reloadQueued = false;

  async function loadOnce(initial: boolean): Promise<boolean> {
    sequence++;
    try {
      const raw = await loadRawConfig(absoluteConfigPath, sequence);
      compiled = compileConfig(raw);
      if (!initial) {
        console.log(
          `✓ Reloaded dev proxy config (${compiled.rules.length} rule${compiled.rules.length === 1 ? "" : "s"}, upstream ${compiled.upstream})`,
        );
      }
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (initial) {
        throw new Error(
          `Failed to load dev proxy config ${absoluteConfigPath}: ${message}`,
          { cause: err },
        );
      }
      console.error(
        `✗ Failed to reload dev proxy config (${absoluteConfigPath}); keeping previous rules: ${message}`,
      );
      return false;
    }
  }

  async function reload(initial = false): Promise<boolean> {
    if (loading) {
      reloadQueued = true;
      return loading;
    }
    loading = (async () => {
      let ok: boolean;
      let first = initial;
      do {
        reloadQueued = false;
        ok = await loadOnce(first);
        first = false;
      } while (reloadQueued);
      return ok;
    })().finally(() => {
      loading = null;
    });
    return loading;
  }

  async function handle(
    req: Request,
    url: URL,
    decodedPathname: string,
    server: DevProxyServerContext,
  ): Promise<Response | null> {
    const normalized = normalizeProxyRequestPath(url.pathname);
    if (!normalized) {
      if (decodedPathname === "/api" || decodedPathname.startsWith("/api/")) {
        return new Response("Bad Request", {
          status: 400,
          headers: { "Cache-Control": "no-store" },
        });
      }
      return null;
    }

    const config = compiled;
    if (!config) {
      return Response.json(
        { error: "Dev proxy unavailable" },
        {
          status: 502,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    const rule = config.rules.find((candidate) =>
      matchesRule(candidate, req.method, normalized.pathname),
    );
    if (!rule) return null;

    if (rule.disableTimeout) server.timeout(req, 0);

    const upstreamPath = buildUpstreamPath(normalized, rule.stripPrefix);
    const upstreamUrl = `${rule.upstream}${upstreamPath}${url.search}`;
    const headers = new Headers();
    for (const name of rule.forwardRequestHeaders) {
      const value = req.headers.get(name);
      if (value !== null) headers.set(name, value);
    }

    try {
      const init: RequestInit = {
        method: req.method,
        headers,
        signal: req.signal,
        redirect: rule.redirect,
      };
      if (rule.forwardBody) init.body = await req.arrayBuffer();
      const upstream = await fetch(upstreamUrl, init);

      const responseHeaders = new Headers();
      for (const name of rule.forwardResponseHeaders) {
        const value = upstream.headers.get(name);
        if (value !== null) responseHeaders.set(name, value);
      }
      if (!responseHeaders.has("content-type") && rule.defaultContentType) {
        responseHeaders.set("Content-Type", rule.defaultContentType);
      }
      if (rule.forwardSetCookie) {
        for (const cookie of upstream.headers.getSetCookie()) {
          responseHeaders.append("set-cookie", cookie);
        }
      }
      for (const [name, value] of rule.responseHeaders) {
        responseHeaders.set(name, value);
      }
      responseHeaders.set("Cache-Control", "no-store");

      return new Response(upstream.body, {
        status: upstream.status,
        headers: responseHeaders,
      });
    } catch {
      return errorResponse(rule);
    }
  }

  return { handle, reload };
}
