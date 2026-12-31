import { dirname, join, relative, resolve, isAbsolute } from "path";
import { watch } from "fs";
import { pathToFileURL } from "url";
import { getUnversionedPageAssetPaths } from "./build.js";
import config from "./config.js";
import type { Config } from "./types.js";
import { SITE_STYLESHEETS } from "./utils/stylesheets.js";
import { createPreviewFileHandler } from "./utils/preview.js";
import { createDevProxy } from "./utils/dev-proxy.js";
import { createDevBuildRunner } from "./utils/dev-build-runner.js";
import {
  createLiveReloadHub,
  injectLiveReload,
  LIVE_RELOAD_CLIENT_SCRIPT,
  LIVE_RELOAD_EVENTS_PATH,
  LIVE_RELOAD_SCRIPT_PATH,
} from "./utils/dev-live-reload.js";

const configuredPort = Number(process.env.PORT || 3000);
if (
  !Number.isInteger(configuredPort) ||
  configuredPort < 1 ||
  configuredPort > 65535
) {
  throw new Error(`Invalid PORT: ${process.env.PORT}`);
}
const PORT = configuredPort;
const DEBOUNCE_MS = 200;
const PROXY_RELOAD_DEBOUNCE_MS = 75;

const rootDir = resolve(config.rootDir);
let currentConfig: Config = config;
const srcRoot = resolve(join(rootDir, "src"));
const configFile = resolve(join(srcRoot, "config.ts"));
const proxyConfigPath = process.env.DEV_PROXY_CONFIG
  ? resolve(rootDir, process.env.DEV_PROXY_CONFIG)
  : resolve(join(srcRoot, "utils", "dev-proxy-config.ts"));

let publicRoot = resolve(currentConfig.dirs.public);
let rebuildFiles = computeRebuildFiles(currentConfig);

const liveReload = createLiveReloadHub();
const devProxy = createDevProxy(proxyConfigPath);
try {
  await devProxy.reload(true);
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
const buildRunner = createDevBuildRunner({ rootDir });

const serveFile = createPreviewFileHandler(
  currentConfig.dirs,
  getUnversionedPageAssetPaths(),
  {
    transformHtml: (html) =>
      injectLiveReload(html, liveReload.currentBuildId()),
  },
);

let activeRebuild: Promise<void> | null = null;
let pending = false;
let freshWorkerRequired = false;
let refreshConfigAfterBuild = false;
let closing = false;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let proxyReloadTimer: ReturnType<typeof setTimeout> | null = null;
let watchers: Array<ReturnType<typeof watch>> = [];

function computeRebuildFiles(targetConfig: Config): Set<string> {
  return new Set([
    ...SITE_STYLESHEETS.map((file) =>
      resolve(join(targetConfig.dirs.public, file)),
    ),
    resolve(
      join(
        targetConfig.dirs.public,
        "fonts",
        "source-han-serif-cn-vf",
        "result.css",
      ),
    ),
  ]);
}

function isPathInside(parent: string, candidate: string): boolean {
  const rel = relative(parent, candidate);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function scheduleProxyReload(): void {
  if (closing) return;
  if (proxyReloadTimer) clearTimeout(proxyReloadTimer);
  proxyReloadTimer = setTimeout(() => {
    proxyReloadTimer = null;
    void devProxy.reload();
  }, PROXY_RELOAD_DEBOUNCE_MS);
}

function scheduleRebuild(changedFile: string): void {
  if (closing) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  const rel = relative(rootDir, changedFile);
  console.log(`\n⚡ Changed: ${rel}`);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void rebuild();
  }, DEBOUNCE_MS);
}

function handleFileChange(fullPath: string): void {
  if (closing) return;
  const pathParts = fullPath.split(/[\\/]/);
  if (
    pathParts.includes("node_modules") ||
    pathParts.includes(".git") ||
    pathParts.includes(".obsidian")
  )
    return;
  // Ignore editor swap/backup/temp files, especially during atomic saves.
  const name = pathParts.at(-1) || "";
  if (
    name.startsWith(".") ||
    name === "4913" ||
    /(?:~|\.sw[opx]|\.tmp|\.bak|\.map)$/.test(name)
  )
    return;

  const absolutePath = resolve(fullPath);
  if (absolutePath === proxyConfigPath) {
    scheduleProxyReload();
    return;
  }

  const publicRelative = relative(publicRoot, absolutePath);
  if (
    !publicRelative.startsWith("..") &&
    !isAbsolute(publicRelative) &&
    !rebuildFiles.has(absolutePath) &&
    !/\.(?:svg|js|css|png|jpe?g|webp|avif|gif)$/i.test(absolutePath)
  ) {
    return;
  }

  if (isPathInside(srcRoot, absolutePath)) {
    freshWorkerRequired = true;
    if (absolutePath === configFile) refreshConfigAfterBuild = true;
  }

  scheduleRebuild(absolutePath);
}

function setupWatchers(): void {
  for (const watcher of watchers) {
    try {
      watcher.close();
    } catch {
      // Already closed.
    }
  }
  watchers = [];

  const watchDirectories = [
    ...new Set([
      resolve(currentConfig.dirs.public),
      resolve(currentConfig.dirs.components),
      resolve(currentConfig.dirs.layouts),
      resolve(join(rootDir, "content")),
      srcRoot,
    ]),
  ];

  for (const dir of watchDirectories) {
    try {
      const watcher = watch(dir, { recursive: true }, (_event, filename) => {
        if (!filename) return;
        handleFileChange(join(dir, filename));
      });
      watchers.push(watcher);
    } catch {
      console.warn(`⚠ Cannot watch ${dir}`);
    }
  }

  if (!watchDirectories.some((dir) => isPathInside(dir, proxyConfigPath))) {
    const proxyDir = dirname(proxyConfigPath);
    try {
      const watcher = watch(proxyDir, (_event, filename) => {
        if (!filename) return;
        const fullPath = resolve(join(proxyDir, filename));
        if (fullPath === proxyConfigPath) handleFileChange(fullPath);
      });
      watchers.push(watcher);
    } catch {
      console.warn(`⚠ Cannot watch ${proxyDir}`);
    }
  }
}

async function reloadParentConfig(): Promise<boolean> {
  try {
    const configUrl = `${pathToFileURL(configFile).href}?dev-config-reload=${Date.now()}`;
    const module = (await import(configUrl)) as { default?: Config };
    const next = module.default;
    if (
      !next ||
      typeof next !== "object" ||
      !next.dirs ||
      typeof next.dirs.public !== "string" ||
      typeof next.dirs.dist !== "string"
    ) {
      throw new Error("config.ts does not export a valid default config");
    }
    currentConfig = next;
    publicRoot = resolve(next.dirs.public);
    rebuildFiles = computeRebuildFiles(next);
    serveFile.refresh(next.dirs, getUnversionedPageAssetPaths());
    setupWatchers();
    console.log("✓ Reloaded config.ts for preview roots and watch directories");
    return true;
  } catch (err) {
    console.error(
      "✗ Failed to reload config.ts; keeping previous preview configuration:",
      err,
    );
    return false;
  }
}

function rebuild(): Promise<void> {
  if (closing) return Promise.resolve();
  pending = true;
  if (activeRebuild) return activeRebuild;
  activeRebuild = (async () => {
    while (pending && !closing) {
      pending = false;
      const fresh = freshWorkerRequired;
      freshWorkerRequired = false;
      const startedAt = performance.now();
      try {
        const result = await buildRunner.run({ fresh });
        if (result.ok) {
          if (refreshConfigAfterBuild) {
            const refreshed = await reloadParentConfig();
            refreshConfigAfterBuild = !refreshed;
          }
          const seconds = ((performance.now() - startedAt) / 1000).toFixed(2);
          const clients = liveReload.notifyReload();
          console.log(
            `✓ Rebuild complete in ${seconds}s${clients > 0 ? ` (live reload sent to ${clients} client${clients === 1 ? "" : "s"})` : ""}`,
          );
        } else {
          console.error(
            `✗ Rebuild failed; keeping the previous output${result.error ? `: ${result.error}` : ""}`,
          );
        }
      } catch (err) {
        console.error("✗ Rebuild failed; keeping the previous output:", err);
      }
    }
  })().finally(() => {
    activeRebuild = null;
  });
  return activeRebuild;
}

setupWatchers();

const server = Bun.serve({
  port: PORT,
  async fetch(req, server) {
    const url = new URL(req.url);
    let pathname: string;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return new Response("Bad Request", { status: 400 });
    }
    if (pathname.includes("\0"))
      return new Response("Bad Request", { status: 400 });

    if (pathname === LIVE_RELOAD_EVENTS_PATH) {
      if (req.method !== "GET") {
        return new Response("Method Not Allowed", {
          status: 405,
          headers: { "Cache-Control": "no-store" },
        });
      }
      server.timeout(req, 0);
      return liveReload.handleEvents(req);
    }
    if (pathname === LIVE_RELOAD_SCRIPT_PATH) {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return new Response("Method Not Allowed", {
          status: 405,
          headers: { "Cache-Control": "no-store" },
        });
      }
      return new Response(
        req.method === "HEAD" ? null : LIVE_RELOAD_CLIENT_SCRIPT,
        {
          headers: {
            "Content-Type": "application/javascript; charset=utf-8",
            "Cache-Control": "no-store",
          },
        },
      );
    }

    const proxyResponse = await devProxy.handle(req, url, pathname, server);
    if (proxyResponse) return proxyResponse;

    return serveFile(pathname);
  },
});

console.log(`🌐 Serving at http://localhost:${PORT}`);

async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  pending = false;
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (proxyReloadTimer) {
    clearTimeout(proxyReloadTimer);
    proxyReloadTimer = null;
  }
  for (const watcher of watchers) {
    try {
      watcher.close();
    } catch {
      // Already closed.
    }
  }
  watchers = [];
  liveReload.close();
  console.log("\nStopping preview; finishing the active build...");
  try {
    await Promise.all([server.stop(true), activeRebuild ?? Promise.resolve()]);
  } finally {
    await buildRunner.close();
    process.exit(0);
  }
}

process.once("SIGINT", () => {
  void shutdown();
});
process.once("SIGTERM", () => {
  void shutdown();
});

await rebuild();
