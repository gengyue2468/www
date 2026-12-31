import { join } from "path";
import config from "../config.js";
import { AppError, ErrorCode } from "./errors.js";
import { minifyCss } from "./minify.js";

// Layered stylesheet assembly: tokens -> base typography -> UI primitives ->
// site chrome & content blocks. Comments and feature-page styles are emitted
// separately so pages only download what they use.
export const BASE_STYLESHEETS = [
  "css/tokens.css",
  "css/tufte.css",
  "css/primitives.css",
  "css/site.css",
] as const;

export const COMMENTS_STYLESHEETS = ["css/comments.css"] as const;
export const PAGES_STYLESHEETS = ["css/pages.css"] as const;

export const SITE_STYLESHEETS = [
  ...BASE_STYLESHEETS,
  ...COMMENTS_STYLESHEETS,
  ...PAGES_STYLESHEETS,
] as const;

export async function loadSiteCss(
  files: readonly string[] = SITE_STYLESHEETS,
  publicDir = config.dirs.public,
): Promise<string> {
  const paths = files.map((file) => join(publicDir, file));
  try {
    const sources = await Promise.all(
      paths.map((path) => Bun.file(path).text()),
    );
    return sources.join("\n");
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, {
      paths,
      phase: "css-asset",
    });
  }
}

export async function getMinifiedCss(
  files: readonly string[] = SITE_STYLESHEETS,
  filename = "site.css",
  publicDir = config.dirs.public,
): Promise<string> {
  return minifyCss(await loadSiteCss(files, publicDir), filename);
}
