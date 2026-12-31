import { join, dirname } from "path";
import { rename, rm } from "fs/promises";
import { contentHash, emitHashedTextAsset } from "./assets.js";
import { ensureDir, readFileContent } from "./fs.js";
import { AppError, ErrorCode } from "./errors.js";
import { minifyJavaScriptAsync } from "./minify.js";
import { mapLimit } from "./parallel.js";
import terserPackage from "terser/package.json";

const MERMAID_VERSION = "10.9.3";
const CORE_DEPENDENCY = "mermaid-5a5980d4.js";
const MINIFIER_PROFILE = contentHash(
  `${terserPackage.version}\0ecma=2022;passes=10;toplevel=module;comments=some;unsafe=false`,
);

const pendingCacheEntries = new Map<string, Promise<string>>();

async function readNonEmptyCache(cachePath: string): Promise<string | null> {
  const file = Bun.file(cachePath);
  if (!(await file.exists()) || file.size <= 0) return null;
  return file.text();
}

async function writeCacheAtomically(
  cachePath: string,
  content: string,
): Promise<void> {
  await ensureDir(dirname(cachePath));
  const temporaryPath = `${cachePath}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    await Bun.write(temporaryPath, content);
    try {
      await rename(temporaryPath, cachePath);
    } catch (err) {
      // Another worker may have populated the same content-addressed entry.
      if ((await readNonEmptyCache(cachePath)) !== null) return;
      throw err;
    }
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function minifyCachedModule(
  source: string,
  cacheDir: string,
): Promise<string> {
  // Separate optimized output from downloaded sources; invalidate on either
  // source, compressor configuration, or Terser version changes.
  const cachePath = join(
    cacheDir,
    "minified",
    MINIFIER_PROFILE,
    `${contentHash(source)}.js`,
  );
  const cached = await readNonEmptyCache(cachePath);
  if (cached !== null) return cached;
  const pending = pendingCacheEntries.get(cachePath);
  if (pending) return pending;

  const task = (async () => {
    const optimized = await minifyJavaScriptAsync(source);
    const result =
      Buffer.byteLength(optimized) < Buffer.byteLength(source)
        ? optimized
        : source;
    await writeCacheAtomically(cachePath, result);
    return result;
  })().finally(() => pendingCacheEntries.delete(cachePath));
  pendingCacheEntries.set(cachePath, task);
  return task;
}

// The pinned Mermaid distribution uses literal, same-directory ESM imports.
// Include dynamic imports, named imports, and bare side-effect imports.
export function getRelativeModuleImports(source: string): string[] {
  const pattern = /(?:import\s*(?:\(\s*)?|from\s*)["'](\.\/[^"']+)["']/g;
  return [...new Set([...source.matchAll(pattern)].map((match) => match[1]))];
}

export async function validateModuleAssets(
  assetsDir: string,
  fileNames: Iterable<string>,
): Promise<void> {
  const names = [...fileNames];
  await mapLimit(names, 16, async (fileName) => {
    const modulePath = join(assetsDir, fileName);
    const source = await readFileContent(modulePath);
    for (const importedName of getRelativeModuleImports(source)) {
      const importedPath = join(dirname(modulePath), importedName);
      if (!(await Bun.file(importedPath).exists())) {
        throw new AppError(
          `Missing Mermaid module dependency '${importedName}' in '${fileName}'`,
          ErrorCode.BUILD_ERROR,
          {
            modulePath,
            importedPath,
          },
        );
      }
    }
  });
}

async function fetchCachedBuildAsset(
  url: string,
  cachePath: string,
): Promise<string> {
  const cached = await readNonEmptyCache(cachePath);
  if (cached !== null) return cached;
  const pending = pendingCacheEntries.get(cachePath);
  if (pending) return pending;

  const task = (async () => {
    console.log(`  Downloading ${url}...`);
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const content = await response.text();
      if (!content) throw new Error("Empty response");
      await writeCacheAtomically(cachePath, content);
      return content;
    } catch (err) {
      throw AppError.fromError(err, ErrorCode.FILE_WRITE_ERROR, {
        url,
        cachePath,
      });
    }
  })().finally(() => pendingCacheEntries.delete(cachePath));
  pendingCacheEntries.set(cachePath, task);
  return task;
}

export async function prepareMermaidRuntime(
  assetsDir: string,
  cacheDir: string,
  publicPrefix = "/assets",
): Promise<string> {
  const entryUrl = `https://cdn.jsdelivr.net/npm/mermaid@${MERMAID_VERSION}/dist/mermaid.esm.min.mjs`;
  const dependencyUrl = `https://cdn.jsdelivr.net/npm/mermaid@${MERMAID_VERSION}/dist/${CORE_DEPENDENCY}`;
  const [entry, dependency] = await Promise.all([
    fetchCachedBuildAsset(
      entryUrl,
      join(cacheDir, `mermaid-${MERMAID_VERSION}.esm.min.mjs`),
    ),
    fetchCachedBuildAsset(
      dependencyUrl,
      join(cacheDir, `mermaid-${MERMAID_VERSION}.${CORE_DEPENDENCY}`),
    ),
  ]);

  const coreModuleName = `./${CORE_DEPENDENCY}`;
  const modules = new Map([[coreModuleName, dependency]]);
  let frontier = [coreModuleName];

  while (frontier.length > 0) {
    const imports = new Set<string>();
    for (const moduleName of frontier) {
      const moduleSource = modules.get(moduleName)!;
      for (const importedName of getRelativeModuleImports(moduleSource)) {
        if (!modules.has(importedName)) imports.add(importedName);
      }
    }
    if (imports.size === 0) break;
    const fetched = await mapLimit([...imports], 12, async (importedName) => {
      const importedUrl = new URL(importedName, dependencyUrl).toString();
      const cacheName = importedName.replace(/^\.\//, "");
      const importedSource = await fetchCachedBuildAsset(
        importedUrl,
        join(cacheDir, `mermaid-${MERMAID_VERSION}.${cacheName}`),
      );
      return [importedName, importedSource] as const;
    });
    for (const [name, source] of fetched) modules.set(name, source);
    frontier = fetched.map(([name]) => name);
  }

  const minifiedModules = await mapLimit(
    [...modules.entries()],
    12,
    async ([name, source]) => {
      return [name, await minifyCachedModule(source, cacheDir)] as const;
    },
  );
  for (const [name, source] of minifiedModules) modules.set(name, source);
  const optimizedEntry = await minifyCachedModule(entry, cacheDir);
  // Diagram chunks import core helpers, while the core dynamically imports the
  // diagrams. A whole-graph fingerprint breaks the naming cycle while ensuring
  // changed child modules cannot be served behind an unchanged core URL.
  const graphHash = contentHash(
    JSON.stringify([
      optimizedEntry,
      [...modules].sort(([a], [b]) => a.localeCompare(b)),
    ]),
  );
  const assignedCoreName = `mermaid-core-${graphHash}.js`;
  const moduleFileNames = new Map([[coreModuleName, assignedCoreName]]);
  const pendingModules = new Map<string, Promise<string>>();

  // Emit modules concurrently only after ruling out cycles. The core imports
  // diagram chunks while diagram chunks import core helpers, so edges back to
  // core are intentional; any other cycle is a dependency error.
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const validateAcyclic = (moduleName: string): void => {
    if (visited.has(moduleName)) return;
    if (visiting.has(moduleName)) {
      throw new Error(`Circular Mermaid module dependency: ${moduleName}`);
    }
    const source = modules.get(moduleName);
    if (source === undefined)
      throw new Error(`Missing Mermaid module: ${moduleName}`);
    visiting.add(moduleName);
    for (const importedName of getRelativeModuleImports(source)) {
      if (importedName === coreModuleName) continue;
      validateAcyclic(importedName);
    }
    visiting.delete(moduleName);
    visited.add(moduleName);
  };
  visiting.add(coreModuleName);
  for (const importedName of getRelativeModuleImports(
    modules.get(coreModuleName)!,
  )) {
    if (importedName !== coreModuleName) validateAcyclic(importedName);
  }
  visiting.delete(coreModuleName);
  visited.add(coreModuleName);
  for (const moduleName of modules.keys()) validateAcyclic(moduleName);

  const emitModule = (moduleName: string): Promise<string> => {
    if (moduleName === coreModuleName) return Promise.resolve(assignedCoreName);
    const emitted = moduleFileNames.get(moduleName);
    if (emitted) return Promise.resolve(emitted);
    const inFlight = pendingModules.get(moduleName);
    if (inFlight) return inFlight;

    const promise = (async () => {
      const source = modules.get(moduleName);
      if (source === undefined)
        throw new Error(`Missing Mermaid module: ${moduleName}`);
      const imports = getRelativeModuleImports(source);
      const importedFileNames = await Promise.all(
        imports.map((importedName) => emitModule(importedName)),
      );
      let rewritten = source;
      imports.forEach((importedName, index) => {
        rewritten = rewritten.replaceAll(
          importedName,
          `./${importedFileNames[index]}`,
        );
      });

      const baseName = moduleName
        .split("/")
        .pop()!
        .replace(/\.[^.]+$/, "");
      const extension = moduleName.endsWith(".mjs") ? ".mjs" : ".js";
      const fileName = await emitHashedTextAsset(
        assetsDir,
        `mermaid-${baseName}`,
        extension,
        rewritten,
      );
      moduleFileNames.set(moduleName, fileName);
      return fileName;
    })().finally(() => pendingModules.delete(moduleName));
    pendingModules.set(moduleName, promise);
    return promise;
  };

  const coreSource = modules.get(coreModuleName);
  if (coreSource === undefined)
    throw new Error(`Missing Mermaid module: ${coreModuleName}`);
  const coreImports = getRelativeModuleImports(coreSource);
  const coreImportedFileNames = await Promise.all(
    coreImports.map((importedName) => emitModule(importedName)),
  );
  let rewrittenCore = coreSource;
  coreImports.forEach((importedName, index) => {
    rewrittenCore = rewrittenCore.replaceAll(
      importedName,
      `./${coreImportedFileNames[index]}`,
    );
  });
  await Bun.write(join(assetsDir, assignedCoreName), rewrittenCore);
  const dependencyFileName = assignedCoreName;
  const rewrittenEntry = optimizedEntry.replaceAll(
    coreModuleName,
    `./${dependencyFileName}`,
  );
  const entryFileName = await emitHashedTextAsset(
    assetsDir,
    "mermaid-esm",
    ".mjs",
    rewrittenEntry,
  );
  await validateModuleAssets(assetsDir, [
    ...moduleFileNames.values(),
    entryFileName,
  ]);
  return `${publicPrefix}/${entryFileName}`;
}
