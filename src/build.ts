import { join, dirname } from "path";
import { mkdir, rm, readdir, rename, stat } from "fs/promises";
import type { Dirent } from "fs";
import {
  ensureDir,
  loadLayout,
  copyPublicFiles,
  copyDirectory,
  readFileContent,
  writeFileContent,
  collectFiles,
} from "./utils/fs.js";
import { buildPage } from "./builders/page.js";
import { buildCollection, getRequiredLayouts } from "./builders/collection.js";
import { generateRSS } from "./generators/rss.js";
import { generateSitemap } from "./generators/sitemap.js";
import { generateRobotsTxt } from "./generators/robots.js";
import { generateTagCatalog } from "./generators/tags.js";
import { emitMarkdownFiles, generateLlmsTxt } from "./generators/llms.js";
import {
  getClientScriptDefinitions,
  getComposedHooks,
} from "./extensions/plugin.js";
import { registerBuiltInPlugins } from "./extensions/builtins.js";
import {
  AppError,
  ErrorCode,
  errorReporter,
  isENOENT,
} from "./utils/errors.js";
import { cleanBaseUrl } from "./utils/url.js";
import { auditDist, type HtmlAuditIssueKind } from "./utils/html-audit.js";
import {
  HASH_LENGTH,
  contentHash,
  emitHashedTextAsset,
} from "./utils/assets.js";
import {
  loadClientScriptSource,
  prepareLitRuntime,
} from "./utils/client-scripts.js";
import { prepareMermaidRuntime } from "./utils/mermaid-assets.js";
import {
  BASE_STYLESHEETS,
  COMMENTS_STYLESHEETS,
  PAGES_STYLESHEETS,
  SITE_STYLESHEETS,
  getMinifiedCss,
} from "./utils/stylesheets.js";
import {
  disposeMinifyPool,
  minifyCss,
  minifyHtmlFiles,
  minifySvgFiles,
} from "./utils/minify.js";
import { mapLimit } from "./utils/parallel.js";
import type { AssetManifest, CollectionOutput } from "./types.js";
import config from "./config.js";
import {
  cleanAbandonedStaging,
  isProcessAlive,
} from "./utils/build-staging.js";
import { prepareFontAssets } from "./utils/fonts.js";
import { resetResponsiveImageCache } from "./utils/responsive-images.js";
import { emitRedirects } from "./utils/redirects.js";

export interface BuildOptions {
  development?: boolean;
}

registerBuiltInPlugins();

class PerformanceTimer {
  private times = new Map<string, number>();
  private results: Array<{ name: string; duration: number }> = [];

  start(name: string): void {
    this.times.set(name, performance.now());
  }

  end(name: string): number {
    const start = this.times.get(name);
    if (start === undefined) return 0;
    const duration = performance.now() - start;
    this.results.push({ name, duration });
    return duration;
  }

  report(): void {
    console.log("\n📊 Build Performance Report:");
    console.log("─".repeat(50));
    let total = 0;
    let measuredTotal: number | undefined;
    for (const { name, duration } of this.results) {
      if (name === "total") measuredTotal = duration;
      else total += duration;
      console.log(`  ${name.padEnd(30)} ${duration.toFixed(2).padStart(8)}ms`);
    }
    console.log("─".repeat(50));
    console.log(
      `  ${"TOTAL".padEnd(30)} ${(measuredTotal ?? total).toFixed(2).padStart(8)}ms`,
    );
  }

  reset(): void {
    this.times.clear();
    this.results = [];
  }
}

async function timed<T>(
  timer: PerformanceTimer,
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  timer.start(name);
  try {
    return await run();
  } finally {
    timer.end(name);
  }
}

/** Wait for every parallel task before surfacing the first failure so staging is quiescent. */
async function waitForAll<T extends readonly Promise<unknown>[]>(
  promises: readonly [...T],
): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  const results = await Promise.allSettled(promises);
  const failure = results.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (failure) throw failure.reason;
  return results.map(
    (result) => (result as PromiseFulfilledResult<unknown>).value,
  ) as {
    [K in keyof T]: Awaited<T[K]>;
  };
}

async function buildStaticPages(
  routes: Record<string, string>,
  baseLayout: string,
  pageLayout: string,
  currentYear: number,
  defaultOgImageUrl: string | undefined,
  assets: AssetManifest,
  hooks: ReturnType<typeof getComposedHooks>,
): Promise<void> {
  const results = await Promise.allSettled(
    Object.entries(routes).map(async ([route, file]) => {
      const isCollectionRoute = config.collections.some(
        (c) => route === `/${c.urlPrefix || c.name}`,
      );
      if (isCollectionRoute) return;

      const filePath = join(config.dirs.pages, file);
      try {
        await stat(filePath);
        await buildPage(
          route,
          filePath,
          baseLayout,
          pageLayout,
          assets,
          currentYear,
          defaultOgImageUrl,
          hooks,
        );
        console.log(`✓ Built ${route}`);
      } catch (err) {
        if (isENOENT(err)) {
          throw new AppError(
            `Route source not found: ${filePath}`,
            ErrorCode.FILE_NOT_FOUND,
            { route, filePath },
          );
        } else {
          throw err;
        }
      }
    }),
  );

  for (const result of results) {
    if (result.status === "rejected") {
      errorReporter.report(
        AppError.fromError(result.reason, ErrorCode.BUILD_ERROR, {
          phase: "static-pages",
        }),
      );
    }
  }
}

async function buildCollections(
  collections: typeof config.collections,
  baseLayout: string,
  layoutsMap: Record<string, string>,
  currentYear: number,
  assets: AssetManifest,
  hooks: ReturnType<typeof getComposedHooks>,
  timer: PerformanceTimer,
): Promise<CollectionOutput[]> {
  const results = await Promise.allSettled(
    collections.map(async (coll) => {
      timer.start(`collection:${coll.name}`);
      try {
        return await buildCollection(
          coll,
          baseLayout,
          layoutsMap,
          assets,
          currentYear,
          hooks,
        );
      } finally {
        timer.end(`collection:${coll.name}`);
      }
    }),
  );

  const outputs: CollectionOutput[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") {
      outputs.push(result.value);
    } else {
      errorReporter.report(
        AppError.fromError(result.reason, ErrorCode.BUILD_ERROR, {
          phase: "collections",
        }),
      );
    }
  }

  return outputs;
}

async function generateFeeds(
  primaryCollection: CollectionOutput | undefined,
  allCollectionOutputs: CollectionOutput[],
): Promise<void> {
  const feedPromises: Promise<void>[] = [];

  if (config.rss.enabled && primaryCollection) {
    feedPromises.push(generateRSS(primaryCollection));
  }
  if (config.sitemap.enabled) {
    feedPromises.push(generateSitemap(allCollectionOutputs));
  }
  if (config.robots.enabled) {
    feedPromises.push(generateRobotsTxt());
  }

  const results = await Promise.allSettled(feedPromises);
  for (const result of results) {
    if (result.status === "rejected") {
      errorReporter.report(
        AppError.fromError(result.reason, ErrorCode.BUILD_ERROR, {
          phase: "feeds",
        }),
      );
    }
  }
}

async function generateLlmOutputs(
  allCollectionOutputs: CollectionOutput[],
  hooks: ReturnType<typeof getComposedHooks>,
): Promise<void> {
  if (!config.llms.enabled) return;

  try {
    const results = await Promise.allSettled([
      emitMarkdownFiles(allCollectionOutputs, hooks),
      generateLlmsTxt(allCollectionOutputs),
    ]);
    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failure) throw failure.reason;
  } catch (err) {
    errorReporter.report(
      AppError.fromError(err, ErrorCode.BUILD_ERROR, { phase: "llms" }),
    );
  }
}

async function build404Page(
  baseLayout: string,
  pageLayout: string,
  currentYear: number,
  defaultOgImageUrl: string | undefined,
  assets: AssetManifest,
  hooks: ReturnType<typeof getComposedHooks>,
): Promise<void> {
  const filePath404 = join(config.dirs.pages, "404.md");
  if (!(await Bun.file(filePath404).exists())) {
    throw new AppError(
      `Required 404 page not found: ${filePath404}`,
      ErrorCode.FILE_NOT_FOUND,
      {
        path: filePath404,
      },
    );
  }

  await buildPage(
    "/404",
    filePath404,
    baseLayout,
    pageLayout,
    assets,
    currentYear,
    defaultOgImageUrl,
    hooks,
    '<meta name="robots" content="noindex, nofollow" />',
  );

  const dist404DirPath = join(config.dirs.dist, "404", "index.html");
  const dist404Path = join(config.dirs.dist, "404.html");
  const file404 = Bun.file(dist404DirPath);
  if (!(await file404.exists())) {
    throw new AppError(
      `404 page output not found: ${dist404DirPath}`,
      ErrorCode.FILE_WRITE_ERROR,
      {
        path: dist404DirPath,
      },
    );
  }
  const content = await file404.text();
  await writeFileContent(dist404Path, content);
  await rm(join(config.dirs.dist, "404"), { recursive: true, force: true });
  console.log("✓ Built /404");
}

const MERMAID_CACHE_DIR = join(config.rootDir, ".build-cache");
const BUILD_LOCK_DIR = join(config.rootDir, ".build-lock");

async function requireDirectory(
  directory: string,
  label: string,
): Promise<void> {
  try {
    await readdir(directory);
  } catch (err) {
    throw new AppError(
      `Required ${label} directory not found: ${directory}`,
      ErrorCode.FILE_NOT_FOUND,
      {
        directory,
        cause: String(err),
      },
    );
  }
}

async function validateBuildInputs(): Promise<void> {
  const checks: Array<() => Promise<void>> = [
    () => requireDirectory(config.dirs.pages, "pages"),
    () => requireDirectory(config.dirs.public, "public"),
    () => requireDirectory(config.dirs.components, "components"),
    () => requireDirectory(config.dirs.layouts, "layouts"),
  ];

  for (const [route, file] of Object.entries(config.routes)) {
    checks.push(async () => {
      const filePath = join(config.dirs.pages, file);
      if (!(await Bun.file(filePath).exists())) {
        throw new AppError(
          `Route source not found: ${filePath}`,
          ErrorCode.FILE_NOT_FOUND,
          { route, filePath },
        );
      }
    });
  }

  const requiredLayouts = [
    "base",
    "page",
    ...getRequiredLayouts(config.collections),
  ];
  for (const layout of new Set(requiredLayouts)) {
    checks.push(async () => {
      const layoutPath = join(config.dirs.layouts, `${layout}.html`);
      if (!(await Bun.file(layoutPath).exists())) {
        throw new AppError(
          `Required layout not found: ${layoutPath}`,
          ErrorCode.FILE_NOT_FOUND,
          { layout, layoutPath },
        );
      }
    });
  }

  for (const cssFile of SITE_STYLESHEETS) {
    checks.push(async () => {
      const cssPath = join(config.dirs.public, cssFile);
      if (!(await Bun.file(cssPath).exists())) {
        throw new AppError(
          `Required stylesheet not found: ${cssPath}`,
          ErrorCode.FILE_NOT_FOUND,
          { cssPath },
        );
      }
    });
  }

  checks.push(async () => {
    const notFoundPath = join(config.dirs.pages, "404.md");
    if (!(await Bun.file(notFoundPath).exists())) {
      throw new AppError(
        `Required 404 page not found: ${notFoundPath}`,
        ErrorCode.FILE_NOT_FOUND,
        { notFoundPath },
      );
    }
  });

  for (const collection of config.collections) {
    checks.push(() => {
      const srcDir =
        collection.srcDir || join(config.rootDir, "content", collection.name);
      return requireDirectory(srcDir, `collection '${collection.name}'`);
    });
  }

  checks.push(async () => {
    const katexCss = join(
      config.rootDir,
      "node_modules",
      "katex",
      "dist",
      "katex.min.css",
    );
    if (!(await Bun.file(katexCss).exists())) {
      throw new AppError(
        `KaTeX dependency is not installed: ${katexCss}`,
        ErrorCode.FILE_NOT_FOUND,
        { katexCss },
      );
    }
  });

  const results = await Promise.allSettled(checks.map((check) => check()));
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
  }
}

async function copyKatexAssets(destDir: string): Promise<string> {
  const sourceDir = join(config.rootDir, "node_modules", "katex", "dist");
  const sourceFontsDir = join(sourceDir, "fonts");
  const [sourceCss, packageMetadata] = await Promise.all([
    readFileContent(join(sourceDir, "katex.min.css")),
    readFileContent(join(sourceDir, "..", "package.json")),
  ]);
  const fontsDirectoryName = `fonts.${contentHash(`${packageMetadata}\0${sourceCss}`)}`;
  const css = minifyCss(
    sourceCss.replaceAll("url(fonts/", `url(${fontsDirectoryName}/`),
    "katex.css",
  );
  const [cssFileName] = await waitForAll([
    emitHashedTextAsset(destDir, "katex", ".css", css),
    copyDirectory(sourceFontsDir, join(destDir, fontsDirectoryName)),
  ]);
  return `/katex/${cssFileName}`;
}

export function getUnversionedPageAssetPaths(): string[] {
  return [
    ...SITE_STYLESHEETS,
    "css/vps-fonts.css",
    "fonts/source-han-serif-cn-vf/result.css",
  ];
}

const generatedPublicPaths = new Set(getUnversionedPageAssetPaths());

function shouldExcludePublicFile(relativePath: string): boolean {
  return (
    relativePath === "css" ||
    relativePath.startsWith("css/") ||
    generatedPublicPaths.has(relativePath) ||
    relativePath.endsWith(".svg")
  );
}

async function prepareBuildAssets(): Promise<AssetManifest> {
  const assetsDir = join(config.dirs.dist, "assets");
  const cssAssetsDir = join(assetsDir, "css");
  const jsAssetsDir = join(assetsDir, "js");
  const mermaidAssetsDir = join(assetsDir, "mermaid");
  resetResponsiveImageCache();

  const [
    stylesheetFileName,
    commentsStylesheetFileName,
    pagesStylesheetFileName,
    fontStylesheetHref,
    katexStylesheetHref,
    mermaidRuntimeHref,
    litRuntimeHref,
  ] = await waitForAll([
    (async () =>
      emitHashedTextAsset(
        cssAssetsDir,
        "site",
        ".css",
        await getMinifiedCss(BASE_STYLESHEETS, "site.css"),
      ))(),
    (async () =>
      emitHashedTextAsset(
        cssAssetsDir,
        "comments",
        ".css",
        await getMinifiedCss(COMMENTS_STYLESHEETS, "comments.css"),
      ))(),
    (async () =>
      emitHashedTextAsset(
        cssAssetsDir,
        "pages",
        ".css",
        await getMinifiedCss(PAGES_STYLESHEETS, "pages.css"),
      ))(),
    prepareFontAssets(config.dirs.dist),
    copyKatexAssets(join(config.dirs.dist, "katex")),
    prepareMermaidRuntime(
      mermaidAssetsDir,
      MERMAID_CACHE_DIR,
      "/assets/mermaid",
    ),
    prepareLitRuntime(jsAssetsDir),
    minifySvgFiles(config.dirs.public, config.dirs.dist),
  ]);

  const scripts: Record<string, string> = {
    "mermaid-runtime": mermaidRuntimeHref,
  };
  const assetManifest = {
    stylesheetHref: `/assets/css/${stylesheetFileName}`,
    commentsStylesheetHref: `/assets/css/${commentsStylesheetFileName}`,
    pagesStylesheetHref: `/assets/css/${pagesStylesheetFileName}`,
    fontStylesheetHref,
    katexStylesheetHref,
    litRuntimeHref,
    scripts,
  } satisfies AssetManifest;

  const definitions = getClientScriptDefinitions();
  const scriptEntries = await waitForAll(
    definitions.map(async (definition) => {
      const source = await loadClientScriptSource(
        definition,
        assetManifest,
        config.dirs.components,
        true,
      );
      const fileName = await emitHashedTextAsset(
        jsAssetsDir,
        definition.fileName,
        ".js",
        source,
      );
      return [definition.key, `/assets/js/${fileName}`] as const;
    }),
  );
  for (const [key, href] of scriptEntries) scripts[key] = href;

  return assetManifest;
}

const timer = new PerformanceTimer();

async function buildIntoCurrentDist(options: BuildOptions = {}): Promise<void> {
  const development = options.development === true;
  console.log("📦 Building site...\n");
  errorReporter.reset();
  timer.reset();
  timer.start("total");

  timer.start("setup");
  await validateBuildInputs();
  await ensureDir(config.dirs.dist);
  const hooks = getComposedHooks();

  let copyTask: Promise<void> = Promise.resolve();
  if (!development) {
    timer.start("copy-public");
    copyTask = (async () => {
      try {
        await copyPublicFiles(config.dirs, {
          exclude: shouldExcludePublicFile,
        });
      } finally {
        timer.end("copy-public");
      }
    })();
  }

  timer.start("assets");
  const assetsTask = (async () => {
    try {
      return await prepareBuildAssets();
    } finally {
      timer.end("assets");
    }
  })();

  const collectionLayouts = getRequiredLayouts(config.collections);
  const allLayoutNames = ["base", "page", ...collectionLayouts];
  const layoutsTask = Promise.all(
    allLayoutNames.map(async (name) => {
      const content = await loadLayout(name, config.dirs.layouts);
      return [name, content] as const;
    }),
  ).then((entries) => Object.fromEntries(entries) as Record<string, string>);

  const [assets, layoutsMap] = await waitForAll([
    assetsTask,
    layoutsTask,
    copyTask,
  ]);
  const baseLayout = layoutsMap["base"];
  const pageLayout = layoutsMap["page"];
  const currentYear = new Date().getFullYear();
  timer.end("setup");

  const defaultOgImageUrl = config.site.ogImage
    ? cleanBaseUrl(config.cdn || config.site.url) + config.site.ogImage
    : undefined;

  if (hooks.beforeBuild) {
    await hooks.beforeBuild();
  }

  const staticPagesTask = timed(timer, "static-pages", () =>
    buildStaticPages(
      config.routes,
      baseLayout,
      pageLayout,
      currentYear,
      defaultOgImageUrl,
      assets,
      hooks,
    ),
  );
  const collectionsTask = timed(timer, "collections", () =>
    buildCollections(
      config.collections,
      baseLayout,
      layoutsMap,
      currentYear,
      assets,
      hooks,
      timer,
    ),
  );
  const page404Task = timed(timer, "404-page", () =>
    build404Page(
      baseLayout,
      pageLayout,
      currentYear,
      defaultOgImageUrl,
      assets,
      hooks,
    ),
  );

  const postCollectionTask = collectionsTask.then(
    async (allCollectionOutputs) => {
      const primaryCollection =
        allCollectionOutputs.find((collection) => collection.name === "blog") ||
        allCollectionOutputs[0];
      const results = await Promise.allSettled([
        timed(timer, "tag-catalog", () =>
          generateTagCatalog(allCollectionOutputs),
        ),
        timed(timer, "feeds", () =>
          generateFeeds(primaryCollection, allCollectionOutputs),
        ),
        timed(timer, "llms", () =>
          generateLlmOutputs(allCollectionOutputs, hooks),
        ),
      ]);
      const failure = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected",
      );
      if (failure) throw failure.reason;
      return allCollectionOutputs;
    },
  );

  const buildResults = await Promise.allSettled([
    staticPagesTask,
    postCollectionTask,
    page404Task,
  ]);
  const buildFailure = buildResults.find(
    (result): result is PromiseRejectedResult => result.status === "rejected",
  );
  if (buildFailure) throw buildFailure.reason;

  if (hooks.afterBuild) {
    await hooks.afterBuild();
  }

  await emitRedirects(config.dirs.dist, config.redirects || {}, config.routes);

  timer.start("html-minify");
  const minified = await minifyHtmlFiles(config.dirs.dist);
  const saved = minified.bytesBefore - minified.bytesAfter;
  const percent = minified.bytesBefore
    ? (saved / minified.bytesBefore) * 100
    : 0;
  console.log(
    `\n✓ Minified ${minified.files} HTML files: ${(saved / 1024).toFixed(1)} KiB saved (${percent.toFixed(1)}%)`,
  );
  timer.end("html-minify");

  if (!development) {
    timer.start("html-audit");
    const htmlAuditIssues = await auditDist(config.dirs.dist);
    const blockingAuditKinds = new Set<HtmlAuditIssueKind>([
      "broken-local-link",
      "broken-fragment",
      "missing-title",
    ]);
    for (const auditIssue of htmlAuditIssues) {
      const context = { kind: auditIssue.kind, file: auditIssue.file };
      if (blockingAuditKinds.has(auditIssue.kind)) {
        errorReporter.report(
          new AppError(
            `HTML audit: ${auditIssue.message}`,
            ErrorCode.BUILD_ERROR,
            context,
          ),
        );
      } else {
        errorReporter.reportWarning(
          `HTML audit: ${auditIssue.message}`,
          context,
        );
      }
    }
    timer.end("html-audit");
  }

  timer.end("total");
  timer.report();

  const { errors, warnings } = errorReporter.summary();
  if (errors > 0) {
    console.log(
      `\n✗ Build completed with ${errors} error(s) and ${warnings} warning(s)`,
    );
    throw new AppError(
      `Build failed with ${errors} error(s)`,
      ErrorCode.BUILD_ERROR,
      { errors, warnings },
    );
  } else if (warnings > 0) {
    console.log(`\n✓ Build complete with ${warnings} warning(s)!`);
  } else {
    console.log("\n✓ Build complete!");
  }
}

const VERSIONED_ASSET_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function isVersionedAsset(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  const hash = `[a-f0-9]{${HASH_LENGTH}}`;
  return (
    new RegExp(
      `^assets/(?:.+\\.${hash}\\.(?:css|js|mjs)|mermaid-core-${hash}\\.(?:js|mjs))$`,
    ).test(normalized) ||
    new RegExp(`^katex/katex\\.${hash}\\.css$`).test(normalized) ||
    new RegExp(`^katex/fonts\\.${hash}/.+$`).test(normalized) ||
    new RegExp(`^assets/images/[a-f0-9]{${HASH_LENGTH}}\\.(?:avif|webp)$`).test(
      normalized,
    ) ||
    new RegExp(`^assets/data/vps-map\\.${hash}\\.json$`).test(normalized) ||
    new RegExp(`^fonts/site/[a-f0-9]{32}\\.woff2$`).test(normalized) ||
    new RegExp(`^fonts/site/font\\.${hash}\\.css$`).test(normalized) ||
    new RegExp(`^fonts/source-han-serif-cn-vf/result\\.${hash}\\.css$`).test(
      normalized,
    ) ||
    /^fonts\/source-han-serif-cn-vf\/[a-f0-9]{32}\.woff2$/.test(normalized)
  );
}

function isLegacyPageAsset(filePath: string): boolean {
  const normalized = filePath.replaceAll("\\", "/");
  return (
    normalized === "js/post-actions.js" ||
    normalized === "js/sidenote-connectors.js" ||
    normalized === "js/mermaid.min.js" ||
    normalized === "katex/katex.min.css" ||
    normalized.startsWith("katex/fonts/")
  );
}

async function replaceFileAtomically(
  sourcePath: string,
  destinationPath: string,
): Promise<void> {
  const parentDirectory = dirname(destinationPath);
  try {
    await ensureDir(parentDirectory);
  } catch (err) {
    const code =
      err instanceof Error && "code" in err
        ? (err as NodeJS.ErrnoException).code
        : undefined;
    if (code !== "EEXIST" && code !== "ENOTDIR") throw err;
    await rm(parentDirectory, { recursive: true, force: true });
    await ensureDir(parentDirectory);
  }
  const temporaryPath = `${destinationPath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    await Bun.write(temporaryPath, Bun.file(sourcePath));
    try {
      await rename(temporaryPath, destinationPath);
    } catch (err) {
      const code =
        err instanceof Error && "code" in err
          ? (err as NodeJS.ErrnoException).code
          : undefined;
      if (
        code !== "EEXIST" &&
        code !== "EPERM" &&
        code !== "EISDIR" &&
        code !== "ENOTDIR"
      )
        throw err;
      await rm(destinationPath, { recursive: true, force: true });
      await rename(temporaryPath, destinationPath);
    }
  } catch (err) {
    await rm(temporaryPath, { force: true });
    throw AppError.fromError(err, ErrorCode.FILE_WRITE_ERROR, {
      sourcePath,
      destinationPath,
    });
  }
}

async function filesHaveSameContents(
  sourcePath: string,
  destinationPath: string,
): Promise<boolean> {
  try {
    const [sourceInfo, destinationInfo] = await Promise.all([
      stat(sourcePath),
      stat(destinationPath),
    ]);
    if (sourceInfo.size !== destinationInfo.size) return false;
    const [sourceBytes, destinationBytes] = await Promise.all([
      Bun.file(sourcePath).arrayBuffer(),
      Bun.file(destinationPath).arrayBuffer(),
    ]);
    return (
      Buffer.compare(
        new Uint8Array(sourceBytes),
        new Uint8Array(destinationBytes),
      ) === 0
    );
  } catch (err) {
    if (isENOENT(err)) return false;
    throw err;
  }
}

async function promoteDist(
  stagingDist: string,
  liveDist: string,
): Promise<void> {
  // Keep the live directory in place and replace each file atomically. This
  // avoids the directory-level gap between renaming live and staging away.
  await ensureDir(liveDist);
  const stagedFiles = await collectFiles(stagingDist);
  const nonHtmlFiles = stagedFiles.filter((file) => !file.endsWith(".html"));
  const htmlFiles = stagedFiles.filter((file) => file.endsWith(".html"));
  const stagedSet = new Set(stagedFiles);

  const promoteFile = async (relativePath: string): Promise<void> => {
    const destinationPath = join(liveDist, relativePath);
    if (
      isVersionedAsset(relativePath) &&
      (await Bun.file(destinationPath).exists())
    )
      return;
    const sourcePath = join(stagingDist, relativePath);
    if (await filesHaveSameContents(sourcePath, destinationPath)) return;
    await replaceFileAtomically(sourcePath, destinationPath);
  };

  // Publish assets before HTML so a browser never sees a new page referencing
  // an asset that has not been copied yet.
  await mapLimit(nonHtmlFiles, 8, promoteFile);
  await mapLimit(htmlFiles, 8, promoteFile);

  const liveFiles = await collectFiles(liveDist);
  // Open pages may still request their old lazy modules and images after a
  // deployment. Retain recent content-addressed assets instead of breaking them,
  // but drop very old hashes so repeated builds do not grow the live output forever.
  const staleFiles = liveFiles.filter(
    (relativePath) =>
      !stagedSet.has(relativePath) &&
      !isVersionedAsset(relativePath) &&
      !isLegacyPageAsset(relativePath),
  );
  await mapLimit(staleFiles, 16, (relativePath) =>
    rm(join(liveDist, relativePath), { force: true }),
  );

  const assetNow = Date.now();
  const expiredAssets = (
    await mapLimit(
      liveFiles.filter(
        (relativePath) =>
          !stagedSet.has(relativePath) && isVersionedAsset(relativePath),
      ),
      16,
      async (relativePath) => {
        try {
          const info = await stat(join(liveDist, relativePath));
          return assetNow - info.mtimeMs > VERSIONED_ASSET_MAX_AGE_MS
            ? relativePath
            : null;
        } catch (err) {
          if (isENOENT(err)) return null;
          throw err;
        }
      },
    )
  ).filter((relativePath): relativePath is string => relativePath !== null);
  await mapLimit(expiredAssets, 16, (relativePath) =>
    rm(join(liveDist, relativePath), { force: true }),
  );

  await pruneEmptyDirectories(liveDist);
}

async function pruneEmptyDirectories(root: string): Promise<void> {
  let entries: Dirent[];
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch {
    return;
  }
  await mapLimit(
    entries.filter((entry) => entry.isDirectory()),
    8,
    async (entry) => {
      const childPath = join(root, entry.name);
      await pruneEmptyDirectories(childPath);
      const remaining = await readdir(childPath).catch(() => null);
      if (remaining && remaining.length === 0) {
        await rm(childPath, { recursive: true, force: true });
      }
    },
  );
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function acquireBuildLock(): Promise<() => Promise<void>> {
  const ownerPath = join(BUILD_LOCK_DIR, "owner.json");
  const deadline = Date.now() + 120_000;
  const token = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  while (true) {
    try {
      await mkdir(BUILD_LOCK_DIR);
      await Bun.write(
        ownerPath,
        JSON.stringify({
          pid: process.pid,
          token,
          startedAt: new Date().toISOString(),
        }),
      );
      return async () => {
        try {
          const owner = JSON.parse(await Bun.file(ownerPath).text()) as {
            token?: string;
          };
          if (owner.token === token) {
            await rm(BUILD_LOCK_DIR, { recursive: true, force: true });
          }
        } catch (err) {
          if (!isENOENT(err)) throw err;
        }
      };
    } catch (err) {
      const code =
        err instanceof Error && "code" in err
          ? (err as NodeJS.ErrnoException).code
          : undefined;
      if (code !== "EEXIST") throw err;

      let ownerPid: number | undefined;
      let ownerToken: string | undefined;
      try {
        const owner = JSON.parse(await Bun.file(ownerPath).text()) as {
          pid?: number;
        };
        if (typeof owner.pid === "number") ownerPid = owner.pid;
        if (typeof (owner as { token?: string }).token === "string") {
          ownerToken = (owner as { token: string }).token;
        }
      } catch {
        // A process may be between mkdir and writing owner.json.
      }

      let lockAge = 0;
      let lockMtime = 0;
      try {
        const lockInfo = await stat(BUILD_LOCK_DIR);
        lockMtime = lockInfo.mtimeMs;
        lockAge = Date.now() - lockMtime;
      } catch (statErr) {
        if (!isENOENT(statErr)) throw statErr;
      }

      if (
        (ownerPid !== undefined && !isProcessAlive(ownerPid)) ||
        (ownerPid === undefined && lockAge >= 120_000)
      ) {
        try {
          const currentLockInfo = await stat(BUILD_LOCK_DIR);
          if (currentLockInfo.mtimeMs !== lockMtime) continue;

          const currentOwner = JSON.parse(await Bun.file(ownerPath).text()) as {
            token?: string;
            pid?: number;
          };
          if (ownerToken !== undefined && currentOwner.token !== ownerToken)
            continue;
          if (ownerToken === undefined && currentOwner.token !== undefined)
            continue;
          if (ownerPid !== undefined && currentOwner.pid !== ownerPid) continue;
        } catch (recheckErr) {
          if (isENOENT(recheckErr)) continue;
          throw recheckErr;
        }

        const staleLockPath = `${BUILD_LOCK_DIR}.stale-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        try {
          // Rename is one filesystem operation, so two waiters cannot both
          // delete a lock that a new build has already acquired.
          await rename(BUILD_LOCK_DIR, staleLockPath);
          await rm(staleLockPath, { recursive: true, force: true });
        } catch (staleErr) {
          const staleCode =
            staleErr instanceof Error && "code" in staleErr
              ? (staleErr as NodeJS.ErrnoException).code
              : undefined;
          if (staleCode !== "ENOENT") throw staleErr;
        }
        continue;
      }
      if (Date.now() >= deadline) {
        throw new AppError(
          "Timed out waiting for another build to finish",
          ErrorCode.BUILD_ERROR,
          {
            lock: BUILD_LOCK_DIR,
            ownerPid,
          },
        );
      }
      await wait(250);
    }
  }
}

async function buildOnce(options: BuildOptions): Promise<void> {
  const releaseBuildLock = await acquireBuildLock();
  const liveDist = config.dirs.dist;

  // The global build lock makes a single reusable staging directory safe.
  // A killed process can leave at most one directory, reclaimed on the next build.
  const stagingDist = `${liveDist}.staging`;
  try {
    const abandoned = await cleanAbandonedStaging(liveDist);
    if (abandoned)
      console.log(
        `✓ Removed ${abandoned} abandoned staging director${abandoned === 1 ? "y" : "ies"}`,
      );
    await rm(stagingDist, { recursive: true, force: true });

    config.dirs.dist = stagingDist;
    try {
      await buildIntoCurrentDist(options);
      await promoteDist(stagingDist, liveDist);
    } finally {
      config.dirs.dist = liveDist;
      await rm(stagingDist, { recursive: true, force: true });
    }
  } finally {
    await releaseBuildLock();
    await disposeMinifyPool().catch(() => {});
  }
}

let activeBuild: Promise<void> | undefined;

export function build(options: BuildOptions = {}): Promise<void> {
  if (activeBuild) return activeBuild;

  const currentBuild = buildOnce(options);
  const guardedBuild = currentBuild.finally(() => {
    if (activeBuild === guardedBuild) activeBuild = undefined;
  });
  activeBuild = guardedBuild;
  return guardedBuild;
}
