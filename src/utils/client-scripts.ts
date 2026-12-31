import { join } from "path";
import type { ClientScriptDefinition } from "../extensions/plugin.js";
import type { AssetManifest } from "../types.js";
import config from "../config.js";
import { readFileContent } from "./fs.js";
import { emitHashedTextAsset } from "./assets.js";
import { bundleClientScript, rewriteLitImports } from "./bundle-client.js";
import { minifyHtmlTemplateConstant, minifyJavaScriptAsync } from "./minify.js";
import { AppError, ErrorCode } from "./errors.js";

const RELATIVE_MODULE_IMPORT =
  /(?:from\s*|import\s*\(?\s*)["']\.\.?\/[^"']+["']/;

// Only owned implementation details. Never include lifecycle hooks, DOM or
// dataset keys, server response fields, or interfaces used by vendor scripts.
// Lit bundles skip property mangling to preserve its runtime short names; only
// native bundles use this audited list.
const INTERNAL_PROPERTIES = [
  "feedbackTimer",
  "resetButton",
  "tabController",
  "threadObserver",
  "loadIsso",
  "observeThread",
  "bindPostboxes",
  "mountCap",
  "handleSubmitClick",
  "enhanceVotes",
  "sortComments",
  "updateCount",
  "capLoading",
  "capLoaded",
  "schedulePosition",
  "positionMenu",
  "releaseOpen",
  "openController",
  "positionFrame",
  "usePopover",
  "mediaChange",
  "showMessage",
  "showTracks",
  "revealHash",
  "pauseDismiss",
  "scheduleDismiss",
] as const;

export async function loadClientScriptSource(
  definition: ClientScriptDefinition,
  assets: AssetManifest,
  componentsDir: string,
  minify = false,
): Promise<string> {
  let source = definition.sourcePath
    ? await readFileContent(join(componentsDir, definition.sourcePath))
    : await definition.source!(assets);
  try {
    for (const name of definition.htmlTemplateConstants || []) {
      source = await minifyHtmlTemplateConstant(source, name);
    }
    source = definition.transform
      ? await definition.transform(source, assets)
      : source;
    if (
      definition.sourcePath &&
      (RELATIVE_MODULE_IMPORT.test(source) ||
        (definition.sourcePath.endsWith(".ts") && !definition.transform))
    ) {
      source = await bundleClientScript(
        source,
        definition.sourcePath,
        componentsDir,
      );
    }
    if (assets.litRuntimeHref)
      source = rewriteLitImports(source, assets.litRuntimeHref);
    if (!minify) return source;
    return await minifyJavaScriptAsync(
      source,
      assets.litRuntimeHref && source.includes(assets.litRuntimeHref)
        ? {}
        : { internalProperties: INTERNAL_PROPERTIES },
    );
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.BUILD_ERROR, {
      key: definition.key,
      sourcePath: definition.sourcePath,
    });
  }
}

export async function prepareLitRuntime(jsAssetsDir: string): Promise<string> {
  const sourcePath = "lib/lit-runtime.ts";
  const source = await readFileContent(
    join(config.dirs.components, sourcePath),
  );
  const bundled = await bundleClientScript(
    source,
    sourcePath,
    config.dirs.components,
    { externalLit: false },
  );
  const minified = await minifyJavaScriptAsync(bundled);
  const fileName = await emitHashedTextAsset(
    jsAssetsDir,
    "lit-runtime",
    ".js",
    minified,
  );
  return `/assets/js/${fileName}`;
}

export async function emitLazyClientModule(
  baseName: string,
  sourcePath: string,
  placeholder: string,
  source: string,
  litRuntimeHref?: string,
): Promise<string> {
  if (!source.includes(placeholder)) {
    throw new AppError(
      `Lazy module placeholder '${placeholder}' is missing`,
      ErrorCode.BUILD_ERROR,
      { key: baseName, sourcePath },
    );
  }
  const moduleSource = await readFileContent(
    join(config.dirs.components, sourcePath),
  );
  let bundled = await bundleClientScript(
    moduleSource,
    sourcePath,
    config.dirs.components,
  );
  if (litRuntimeHref) bundled = rewriteLitImports(bundled, litRuntimeHref);
  const minified = await minifyJavaScriptAsync(
    bundled,
    litRuntimeHref && bundled.includes(litRuntimeHref)
      ? {}
      : { internalProperties: INTERNAL_PROPERTIES },
  );
  const fileName = await emitHashedTextAsset(
    join(config.dirs.dist, "assets", "js"),
    baseName,
    ".js",
    minified,
  );
  return source.replaceAll(placeholder, `/assets/js/${fileName}`);
}
