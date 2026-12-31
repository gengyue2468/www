import type { DevProxyConfig, DevProxyRule } from "./dev-proxy.js";

// Development-only API proxy configuration. Edit this file while `bun run dev`
// is running: the preview server reloads it without restarting.
//
// Rules are an explicit allowlist (first match wins). Incoming paths are
// normalized and traversal attempts are rejected before any rule is checked.
// Points are forwarded with config.stripPrefix (default "/api") removed.

const API_GET_RANGE_HEADERS = ["range"];
const API_GET_RESPONSE_HEADERS = [
  "content-type",
  "retry-after",
  "content-range",
  "accept-ranges",
];
const API_GET_ERROR = {
  status: 502,
  body: { error: "Upstream API unavailable" },
};

function apiGetRule(
  path: string,
  match: "exact" | "prefix" = "exact",
): DevProxyRule {
  return {
    methods: ["GET"],
    match,
    path,
    forwardRequestHeaders: API_GET_RANGE_HEADERS,
    forwardResponseHeaders: API_GET_RESPONSE_HEADERS,
    defaultContentType: "application/json",
    errorResponse: API_GET_ERROR,
  };
}

const devProxyConfig: DevProxyConfig = {
  upstream: "https://api.gy.run",
  stripPrefix: "/api",
  rules: [
    ...[
      "/api/spotify/now",
      "/api/spotify/recent",
      "/api/lastfm/now",
      "/api/lastfm/recent",
      "/api/memos",
      "/api/memos/calendar",
      "/api/memos/tags",
      "/api/gatus/status",
      "/api/gatus/incident",
      "/api/beszel",
      "/api/smokeping/targets",
      "/api/smokeping/summary",
      "/api/smokeping/history",
      "/api/dev/projects.json",
    ].map((path) => apiGetRule(path)),
    apiGetRule("/api/memos/attachments/", "prefix"),
    {
      ...apiGetRule("/api/beszel/events"),
      disableTimeout: true,
      responseHeaders: { "X-Accel-Buffering": "no" },
    },
    {
      methods: ["POST"],
      path: "/api/isso/new",
      forwardRequestHeaders: ["content-type", "x-cap-token", "cookie"],
      forwardResponseHeaders: ["content-type", "x-set-cookie"],
      forwardSetCookie: true,
      forwardBody: true,
      redirect: "manual",
      errorResponse: { status: 502, body: { error: "isso_unavailable" } },
    },
  ],
};

export { devProxyConfig };
export default devProxyConfig;
