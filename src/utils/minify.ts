import { minify as minifyHtmlSource } from "html-minifier-terser";
import { transform, transformStyleAttribute } from "lightningcss";
import { minify_sync } from "terser";
import { optimize } from "svgo";
import { join } from "path";
import { Worker } from "node:worker_threads";
import { AppError, ErrorCode } from "./errors.js";
import { cpuConcurrency, defaultConcurrency, mapLimit } from "./parallel.js";

const CSS_TARGETS = {
  chrome: 111 << 16,
  firefox: 113 << 16,
  safari: (16 << 16) | (4 << 8),
};

const CSS_CACHE_LIMIT = 512;
const CSS_CACHE_MAX_SOURCE = 200_000;
const JS_CACHE_LIMIT = 512;
const JS_CACHE_MAX_SOURCE = 100_000;
const cssCache = new Map<string, string>();
const jsCache = new Map<string, string>();

function cacheGet(cache: Map<string, string>, key: string): string | undefined {
  return cache.get(key);
}

function cacheSet(
  cache: Map<string, string>,
  key: string,
  value: string,
  limit: number,
): void {
  cache.set(key, value);
  if (cache.size > limit) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

/** Parse CSS instead of removing whitespace inside strings, URLs or calc(). */
export function minifyCss(
  source: string,
  filename = "site.css",
  inline = false,
): string {
  const cacheable = source.length <= CSS_CACHE_MAX_SOURCE;
  const key = `${inline ? "i" : "s"}\0${source}`;
  if (cacheable) {
    const cached = cacheGet(cssCache, key);
    if (cached !== undefined) return cached;
  }
  try {
    const options = {
      filename,
      code: Buffer.from(source),
      minify: true,
      targets: CSS_TARGETS,
      errorRecovery: false,
    };
    const result = inline
      ? transformStyleAttribute(options)
      : transform(options);
    const output = Buffer.from(result.code).toString();
    if (cacheable) cacheSet(cssCache, key, output, CSS_CACHE_LIMIT);
    return output;
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.BUILD_ERROR, {
      phase: "css-minify",
      filename,
    });
  }
}

/** Property mangling is opt-in and limited to audited internal names. */
export function minifyJavaScript(
  source: string,
  options: {
    module?: boolean;
    inline?: boolean;
    internalProperties?: readonly string[];
  } = {},
): string {
  try {
    const isModule = options.module ?? true;
    const propertyPattern = options.internalProperties?.length
      ? new RegExp(
          `^(?:${options.internalProperties.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})$`,
        )
      : null;
    const result = minify_sync(source, {
      ecma: 2022,
      module: isModule,
      toplevel: isModule,
      compress: {
        passes: 10,
        toplevel: isModule,
        hoist_funs: true,
        drop_debugger: true,
        unsafe: false,
      },
      mangle: {
        toplevel: isModule,
        properties: propertyPattern
          ? { regex: propertyPattern, builtins: false, keep_quoted: true }
          : false,
      },
      parse: { bare_returns: options.inline === true },
      format: { comments: "some", inline_script: true },
    });
    if (result.code === undefined)
      throw new Error("JavaScript minifier returned no code");
    return result.code;
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.BUILD_ERROR, {
      phase: "js-minify",
    });
  }
}

function minifyJavaScriptCached(
  source: string,
  options: {
    module?: boolean;
    inline?: boolean;
    internalProperties?: readonly string[];
  } = {},
): string {
  const isModule = options.module ?? true;
  const inline = options.inline === true;
  const cacheable = source.length <= JS_CACHE_MAX_SOURCE;
  const key = `${isModule ? "m" : "c"}:${inline ? "i" : "e"}:${options.internalProperties?.join("\0") ?? ""}\0${source}`;
  if (cacheable) {
    const cached = cacheGet(jsCache, key);
    if (cached !== undefined) return cached;
  }
  const output = minifyJavaScript(source, options);
  if (cacheable) cacheSet(jsCache, key, output, JS_CACHE_LIMIT);
  return output;
}

function prepareHtml(
  html: string,
  filename: string,
): { html: string; spaceGuard: string } {
  let spaceGuard = "OPENCODE_WHITESPACE_GUARD";
  while (html.includes(spaceGuard)) spaceGuard += "_";
  let content = "";
  const prepared = new HTMLRewriter()
    .on(
      'script[type="application/ld+json"], script[type="application/json"], script[type="speculationrules"]',
      {
        element(element) {
          content = "";
          element.onEndTag((end) => {
            if (!content.trim()) return;
            // JSON strings retain their spaces. Escape '<' to prevent a value
            // containing '</script>' from ending the HTML raw-text element.
            const compact = JSON.stringify(JSON.parse(content)).replaceAll(
              "<",
              "\\u003c",
            );
            end.before(compact, { html: true });
          });
        },
        text(chunk) {
          content += chunk.text;
          chunk.remove();
        },
      },
    )
    .on("code [style], math [style]", {
      element(element) {
        // These fragments retain exact text/markup during HTML minification,
        // but their generated ANSI/KaTeX CSS can still be safely optimized.
        const style = element.getAttribute("style");
        if (style)
          element.setAttribute("style", minifyCss(style, filename, true));
      },
    })
    .on("*", {
      element(element) {
        if (!element.tagName.includes("-")) return;
        // HTMLMinifier treats unknown tags as blocks, but custom elements can
        // be inline. Temporary text guards protect their existing boundary
        // spaces, letting us aggressively remove ordinary layout whitespace.
        element.before(spaceGuard);
        element.prepend(spaceGuard);
        element.append(spaceGuard);
        element.after(spaceGuard);
      },
    })
    .transform(html);
  return { html: prepared, spaceGuard };
}

export async function minifyHtml(
  source: string,
  filename = "page.html",
): Promise<string> {
  try {
    const prepared = prepareHtml(source, filename);
    const result = await minifyHtmlSource(prepared.html, {
      caseSensitive: true,
      collapseWhitespace: true,
      conservativeCollapse: false,
      collapseInlineTagWhitespace: false,
      collapseBooleanAttributes: true,
      decodeEntities: true,
      removeComments: true,
      removeAttributeQuotes: true,
      removeScriptTypeAttributes: true,
      removeStyleLinkTypeAttributes: true,
      sortAttributes: true,
      sortClassName: true,
      useShortDoctype: true,
      // Empty attributes and elements are component hooks. Explicit structural
      // tags preserve tbody, custom elements and the no-script fallback tree.
      removeEmptyAttributes: false,
      removeEmptyElements: false,
      removeOptionalTags: false,
      removeRedundantAttributes: true,
      includeAutoGeneratedTags: false,
      // pre/textarea are protected by the parser; preserve inline code and
      // MathML as well, including textContent used by copying/accessibility.
      ignoreCustomFragments: [
        /<code(?=[\s>])[\s\S]*?<\/code>/,
        /<math(?=[\s>])[\s\S]*?<\/math>/,
      ],
      minifyCSS: async (text: string, type?: string) =>
        type === "media"
          ? text.trim()
          : minifyCss(text, filename, type === "inline"),
      // Classic scripts must not lose globals that subsequent scripts use.
      minifyJS: async (text: string, inline?: boolean) =>
        minifyJavaScriptCached(text, { module: false, inline }),
    });
    return result.replaceAll(prepared.spaceGuard, "");
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.BUILD_ERROR, {
      phase: "html-minify",
      filename,
    });
  }
}

/** Optimize SVG structure, retaining dimensions, IDs and accessible labels. */
export function minifySvg(source: string, filename = "image.svg"): string {
  try {
    const result = optimize(source, {
      path: filename,
      multipass: true,
      floatPrecision: 6,
      js2svg: { pretty: false },
      plugins: [
        {
          name: "preset-default",
          params: {
            overrides: {
              cleanupIds: false,
              removeDesc: false,
              removeHiddenElems: false,
              removeUnknownsAndDefaults: {
                keepDataAttrs: true,
                keepAriaAttrs: true,
              },
            },
          },
        },
      ],
    });
    return Buffer.byteLength(result.data) < Buffer.byteLength(source)
      ? result.data
      : source;
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.BUILD_ERROR, {
      phase: "svg-minify",
      filename,
    });
  }
}

/** Typed work item accepted by the CPU minifier worker pool. */
export type MinifyWorkerTask =
  | { kind: "html"; source: string; filename: string }
  | {
      kind: "js";
      source: string;
      options: {
        module?: boolean;
        inline?: boolean;
        internalProperties?: readonly string[];
      };
    }
  | { kind: "css"; source: string; filename: string; inline: boolean }
  | { kind: "svg"; source: string; filename: string };

interface SerializedError {
  name?: string;
  message: string;
  code?: string;
  context?: unknown;
  cause?: string;
  stack?: string;
}

export function serializeMinifyError(err: unknown): SerializedError {
  if (err instanceof AppError) {
    return {
      name: err.name,
      message: err.message,
      code: err.code,
      context: err.context,
      cause:
        err.cause instanceof Error
          ? err.cause.message
          : err.cause === undefined
            ? undefined
            : String(err.cause),
      stack: err.stack,
    };
  }
  if (err instanceof Error) {
    return { name: err.name, message: err.message, stack: err.stack };
  }
  return { message: String(err) };
}

function deserializeMinifyError(error: SerializedError): Error {
  const code =
    error.code && (Object.values(ErrorCode) as string[]).includes(error.code)
      ? (error.code as ErrorCode)
      : undefined;
  if (code) {
    return new AppError(
      error.message,
      code,
      typeof error.context === "object" && error.context !== null
        ? (error.context as Record<string, unknown>)
        : undefined,
      error.cause ? new Error(error.cause) : undefined,
    );
  }
  const reconstructed = new Error(error.message);
  if (error.name) reconstructed.name = error.name;
  if (error.stack) reconstructed.stack = error.stack;
  return reconstructed;
}

function executeMinifyTask(task: MinifyWorkerTask): string {
  switch (task.kind) {
    case "html":
      return ""; // async, handled separately
    case "js":
      return minifyJavaScript(task.source, task.options);
    case "css":
      return minifyCss(task.source, task.filename, task.inline);
    case "svg":
      return minifySvg(task.source, task.filename);
  }
}

interface PoolJob {
  id: number;
  task: MinifyWorkerTask;
  resolve: (value: string) => void;
  reject: (error: unknown) => void;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  job?: PoolJob;
  terminated: boolean;
}

class WorkerUnavailableError extends Error {}

const workerSlots: WorkerSlot[] = [];
const jobQueue: PoolJob[] = [];
let nextJobId = 1;
let workersUnavailable = false;
let idleTermination: ReturnType<typeof setTimeout> | null = null;

function clearIdleTermination(): void {
  if (idleTermination) {
    clearTimeout(idleTermination);
    idleTermination = null;
  }
}

function scheduleIdleTermination(): void {
  if (
    idleTermination ||
    jobQueue.length > 0 ||
    workerSlots.some((slot) => slot.busy)
  )
    return;
  idleTermination = setTimeout(() => {
    idleTermination = null;
    if (jobQueue.length > 0 || workerSlots.some((slot) => slot.busy)) return;
    void disposeMinifyPool();
  }, 30_000);
  idleTermination.unref?.();
}

function settleJob(
  slot: WorkerSlot,
  message: { ok: boolean; value?: string; error?: SerializedError },
): void {
  const job = slot.job;
  if (!job) return;
  slot.job = undefined;
  slot.busy = false;
  slot.worker.unref();
  if (message.ok) job.resolve(message.value ?? "");
  else
    job.reject(
      deserializeMinifyError(
        message.error ?? { message: "Minifier worker failed" },
      ),
    );
  dispatchJobs();
  scheduleIdleTermination();
}

function createSlot(): WorkerSlot | null {
  try {
    const worker = new Worker(new URL("./minify-worker.ts", import.meta.url));
    const slot: WorkerSlot = { worker, busy: false, terminated: false };
    worker.on("message", (message) => settleJob(slot, message));
    worker.on("error", (err) => {
      failSlot(slot, err);
    });
    worker.on("exit", (code) => {
      if (slot.terminated) return;
      if (slot.job || code !== 0) {
        failSlot(slot, new Error(`Minifier worker exited with code ${code}`));
      } else {
        removeSlot(slot);
        dispatchJobs();
      }
    });
    worker.unref();
    return slot;
  } catch {
    workersUnavailable = true;
    return null;
  }
}

function removeSlot(slot: WorkerSlot): void {
  slot.terminated = true;
  const index = workerSlots.indexOf(slot);
  if (index !== -1) workerSlots.splice(index, 1);
  try {
    void slot.worker.terminate();
  } catch {
    /* worker already gone */
  }
}

function failSlot(slot: WorkerSlot, err: unknown): void {
  if (slot.terminated) return;
  const job = slot.job;
  slot.job = undefined;
  slot.busy = false;
  removeSlot(slot);
  if (job)
    job.reject(
      new WorkerUnavailableError(
        err instanceof Error ? err.message : String(err),
      ),
    );
  dispatchJobs();
}

function dispatchJobs(): void {
  clearIdleTermination();
  const maxWorkers = cpuConcurrency(8);
  while (jobQueue.length > 0) {
    if (workersUnavailable || maxWorkers <= 1) {
      for (const job of jobQueue.splice(0))
        job.reject(new WorkerUnavailableError("Worker pool unavailable"));
      return;
    }
    let slot = workerSlots.find(
      (candidate) => !candidate.busy && !candidate.terminated,
    );
    if (!slot) {
      if (workerSlots.length >= maxWorkers) return;
      slot = createSlot() ?? undefined;
      if (!slot) {
        for (const job of jobQueue.splice(0))
          job.reject(new WorkerUnavailableError("Worker pool unavailable"));
        return;
      }
      workerSlots.push(slot);
    }
    const job = jobQueue.shift()!;
    slot.busy = true;
    slot.job = job;
    slot.worker.ref();
    try {
      slot.worker.postMessage({ id: job.id, task: job.task });
    } catch (err) {
      slot.busy = false;
      slot.job = undefined;
      removeSlot(slot);
      job.reject(
        new WorkerUnavailableError(
          err instanceof Error ? err.message : String(err),
        ),
      );
      dispatchJobs();
      return;
    }
  }
  scheduleIdleTermination();
}

function enqueueMinifyTask(task: MinifyWorkerTask): Promise<string> {
  return new Promise((resolve, reject) => {
    jobQueue.push({ id: nextJobId++, task, resolve, reject });
    dispatchJobs();
  });
}

async function runMinifyTask(task: MinifyWorkerTask): Promise<string> {
  if (task.kind === "html") {
    if (workersUnavailable || cpuConcurrency(8) <= 1)
      return minifyHtml(task.source, task.filename);
    try {
      return await enqueueMinifyTask(task);
    } catch (err) {
      if (err instanceof WorkerUnavailableError)
        return minifyHtml(task.source, task.filename);
      throw err;
    }
  }
  if (workersUnavailable || cpuConcurrency(8) <= 1)
    return executeMinifyTask(task);
  try {
    return await enqueueMinifyTask(task);
  } catch (err) {
    if (err instanceof WorkerUnavailableError) return executeMinifyTask(task);
    throw err;
  }
}

/** Minify JavaScript off the main thread; used for client bundles and Mermaid. */
export async function minifyJavaScriptAsync(
  source: string,
  options: {
    module?: boolean;
    inline?: boolean;
    internalProperties?: readonly string[];
  } = {},
): Promise<string> {
  return runMinifyTask({ kind: "js", source, options });
}

export async function disposeMinifyPool(): Promise<void> {
  clearIdleTermination();
  const queued = jobQueue.splice(0);
  const slots = workerSlots.splice(0);
  for (const slot of slots) {
    slot.terminated = true;
    const job = slot.job;
    slot.job = undefined;
    slot.busy = false;
    if (job)
      job.reject(new WorkerUnavailableError("Minifier worker pool disposed"));
    try {
      await Promise.resolve(slot.worker.terminate());
    } catch {
      /* already exited */
    }
  }
  for (const job of queued)
    job.reject(new WorkerUnavailableError("Minifier worker pool disposed"));
}

/** SVGs use their existing public URLs; never overwrite the source files. */
export async function minifySvgFiles(
  publicDir: string,
  outputDir: string,
): Promise<MinificationStats> {
  const stats = { files: 0, bytesBefore: 0, bytesAfter: 0 };
  const files = [
    ...new Bun.Glob("**/*.svg").scanSync({ cwd: publicDir, onlyFiles: true }),
  ].sort();
  if (files.length === 0) return stats;
  const concurrency = files.length > 1 ? defaultConcurrency(8) : 1;
  await mapLimit(files, concurrency, async (file) => {
    const source = await Bun.file(join(publicDir, file)).text();
    const minified =
      files.length > 1
        ? await runMinifyTask({ kind: "svg", source, filename: file })
        : minifySvg(source, file);
    await Bun.write(join(outputDir, file), minified);
    stats.files++;
    stats.bytesBefore += Buffer.byteLength(source);
    stats.bytesAfter += Buffer.byteLength(minified);
  });
  return stats;
}

/** Only explicitly declared, unescaped, non-interpolated HTML constants. */
export async function minifyHtmlTemplateConstant(
  source: string,
  name: string,
): Promise<string> {
  if (!/^[A-Za-z_$][\w$]*$/.test(name))
    throw new Error(`Invalid HTML template constant '${name}'`);
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `\\bconst\\s+${escapedName}\\s*=\\s*\x60([^\x60]*)\x60\\s*;`,
  );
  const match = pattern.exec(source);
  if (!match || /\\|\$\{/.test(match[1])) {
    throw new Error(
      `HTML template '${name}' must be a static, unescaped template literal`,
    );
  }
  const html = await minifyHtml(match[1], `${name}.html`);
  return (
    source.slice(0, match.index) +
    `const ${name} = ${JSON.stringify(html)};` +
    source.slice(match.index + match[0].length)
  );
}

export interface MinificationStats {
  files: number;
  bytesBefore: number;
  bytesAfter: number;
}

/** Final pass for all build modes, after plugins and before publishing staging. */
export async function minifyHtmlFiles(
  directory: string,
): Promise<MinificationStats> {
  const stats = { files: 0, bytesBefore: 0, bytesAfter: 0 };
  const files = [
    ...new Bun.Glob("**/*.html").scanSync({ cwd: directory, onlyFiles: true }),
  ].sort();
  if (files.length === 0) return stats;
  const concurrency = files.length > 1 ? defaultConcurrency(16) : 1;
  await mapLimit(files, concurrency, async (file) => {
    const path = join(directory, file);
    const source = await Bun.file(path).text();
    const minified =
      files.length > 1
        ? await runMinifyTask({ kind: "html", source, filename: file })
        : await minifyHtml(source, file);
    await Bun.write(path, minified);
    stats.files++;
    stats.bytesBefore += Buffer.byteLength(source);
    stats.bytesAfter += Buffer.byteLength(minified);
  });
  return stats;
}
