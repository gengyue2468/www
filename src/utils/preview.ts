import { isAbsolute, join, relative, resolve } from "path";
import config from "../config.js";

export interface PreviewDirectories {
  dist: string;
  public: string;
}

export interface PreviewHandlerOptions {
  /** Transform HTML responses in memory. Used by dev for live-reload injection only. */
  transformHtml?: (html: string, pathname: string) => string;
}

export interface PreviewFileHandler {
  (pathname: string): Promise<Response>;
  /** Update roots/exclusions when dev configuration changes. */
  refresh(
    directories: PreviewDirectories,
    excludedPublicPaths?: Iterable<string>,
  ): void;
}

function normalizeExcludedPaths(paths: Iterable<string>): Set<string> {
  return new Set([...paths].map((path) => path.replaceAll("\\", "/")));
}

function isHtmlPath(path: string): boolean {
  return /\.html?$/i.test(path);
}

/** Serve final build bytes, never the unminified inputs of generated assets. */
export function createPreviewFileHandler(
  directories: PreviewDirectories,
  excludedPublicPaths: Iterable<string> = [],
  options: PreviewHandlerOptions = {},
): PreviewFileHandler {
  // Capture live roots: the builder temporarily changes config.dirs.dist to staging.
  let distRoot = resolve(directories.dist);
  let publicRoot = resolve(directories.public);
  let excluded = normalizeExcludedPaths(excludedPublicPaths);
  const headers = { "Cache-Control": "no-store" };

  function refresh(
    nextDirectories: PreviewDirectories,
    nextExcludedPublicPaths?: Iterable<string>,
  ): void {
    distRoot = resolve(nextDirectories.dist);
    publicRoot = resolve(nextDirectories.public);
    if (nextExcludedPublicPaths !== undefined) {
      excluded = normalizeExcludedPaths(nextExcludedPublicPaths);
    }
  }

  function containedPath(root: string, pathname: string): string | null {
    const path = resolve(root, `.${pathname}`);
    const local = relative(root, path);
    return local.startsWith("..") || isAbsolute(local) ? null : path;
  }

  async function fileResponse(
    filePath: string,
    pathname: string,
    status: number,
  ): Promise<Response | null> {
    const file = Bun.file(filePath);
    if (!(await file.exists())) return null;
    if (options.transformHtml && isHtmlPath(filePath)) {
      const html = await file.text();
      return new Response(options.transformHtml(html, pathname), {
        status,
        headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return new Response(file, { status, headers });
  }

  const handler = async (pathname: string): Promise<Response> => {
    if (!pathname.startsWith("/") || pathname.includes("\0"))
      return new Response("Bad Request", { status: 400, headers });
    const redirect = config.redirects?.[pathname.replace(/\/$/, "") || "/"];
    if (redirect)
      return new Response(null, {
        status: 302,
        headers: { ...headers, Location: redirect },
      });
    const outputPath = containedPath(distRoot, pathname);
    const publicPath = containedPath(publicRoot, pathname);
    if (outputPath === null || publicPath === null)
      return new Response("Forbidden", { status: 403, headers });

    for (const path of [outputPath, join(outputPath, "index.html")]) {
      const response = await fileResponse(path, pathname, 200);
      if (response) return response;
    }

    // Binary files need not be copied on each development rebuild. Text assets
    // already emitted by the build (including SVGs) always win above.
    const publicRelative = relative(publicRoot, publicPath).replaceAll(
      "\\",
      "/",
    );
    if (!excluded.has(publicRelative)) {
      const response = await fileResponse(publicPath, pathname, 200);
      if (response) return response;
    }

    const notFoundFile = await fileResponse(
      join(distRoot, "404.html"),
      pathname,
      404,
    );
    return notFoundFile ?? new Response("Not Found", { status: 404, headers });
  };

  handler.refresh = refresh;
  return handler;
}
