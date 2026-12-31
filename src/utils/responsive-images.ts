import { join, dirname } from "path";
import { mkdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import sharp from "sharp";
import config from "../config.js";
import { escapeHtmlAttr } from "./seo.js";
import { getMarkdownIt } from "./markdown.js";
import { mapLimit } from "./parallel.js";

const CACHE_DIR = join(config.rootDir, ".build-cache", "responsive-images");
const TARGET_WIDTHS = [480, 960, 1600];
const MAX_WIDTH = 1920;

interface Variant {
  url: string;
  width: number;
}

interface ImageInfo {
  width: number;
  height: number;
  avif: Variant[];
  webp: Variant[];
  fallback: string;
}

const imageInfoCache = new Map<string, Promise<ImageInfo | null>>();

export function resetResponsiveImageCache(): void {
  imageInfoCache.clear();
}

function hashBytes(bytes: Uint8Array, length = 12): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(bytes);
  return hasher.digest("hex").slice(0, length);
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function writeAtomic(
  path: string,
  data: string | Uint8Array,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporaryPath = `${path}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    await writeFile(temporaryPath, data);
    try {
      await rename(temporaryPath, path);
    } catch {
      await rm(path, { force: true });
      await rename(temporaryPath, path);
    }
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

function decodeAttribute(value: string): string {
  return getMarkdownIt().utils.unescapeAll(value.replace(/\\/g, "\\\\"));
}

function localPublicPath(src: string): { filePath: string } | null {
  let sitePath = src;
  if (config.cdn && sitePath.startsWith(config.cdn))
    sitePath = sitePath.slice(config.cdn.length);
  if (/^https?:\/\//i.test(sitePath)) {
    try {
      const url = new URL(sitePath);
      const siteOrigin = new URL(config.site.url).origin;
      if (url.origin !== siteOrigin) return null;
      sitePath = url.pathname;
    } catch {
      return null;
    }
  }
  sitePath = sitePath.split(/[?#]/, 1)[0];
  if (!/^\/(?:static|images|img)\//.test(sitePath)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(sitePath);
  } catch {
    return null;
  }
  const filePath = join(config.dirs.public, decoded.slice(1));
  if (!filePath.startsWith(config.dirs.public)) return null;
  return { filePath };
}

async function cachedVariant(
  sourcePath: string,
  sourceHash: string,
  width: number,
  format: "avif" | "webp",
): Promise<Buffer> {
  const key = `v2:${sourceHash}:${width}:${format}:avif-q52-e4:webp-q78-e4:sharp-${sharp.versions.sharp}`;
  const cachePath = join(
    CACHE_DIR,
    `${hashBytes(Buffer.from(key), 24)}.${format}`,
  );
  if (await exists(cachePath)) return readFile(cachePath);
  const pipeline = sharp(sourcePath).resize({
    width,
    withoutEnlargement: true,
  });
  const output =
    format === "avif"
      ? await pipeline.avif({ quality: 52, effort: 4 }).toBuffer()
      : await pipeline.webp({ quality: 78, effort: 4 }).toBuffer();
  await writeAtomic(cachePath, output);
  return output;
}

async function emitVariant(
  distDir: string,
  bytes: Buffer,
  format: "avif" | "webp",
): Promise<string> {
  const fileName = `${hashBytes(bytes, 12)}.${format}`;
  const directory = join(distDir, "assets", "images");
  const outputPath = join(directory, fileName);
  if (!(await exists(outputPath))) await writeAtomic(outputPath, bytes);
  return `/assets/images/${fileName}`;
}

async function prepareImageInfo(src: string): Promise<ImageInfo | null> {
  const local = localPublicPath(src);
  if (!local) return null;
  let fileStat;
  try {
    fileStat = await stat(local.filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  if (!fileStat.isFile()) return null;
  let metadata;
  try {
    metadata = await sharp(local.filePath).metadata();
  } catch (error) {
    throw new Error(`Cannot read image metadata: ${local.filePath}`, {
      cause: error,
    });
  }
  const width = metadata.width || 0;
  const height = metadata.height || 0;
  const transformable =
    width >= 640 &&
    height > 0 &&
    (metadata.pages ?? 1) <= 1 &&
    metadata.format !== "gif" &&
    metadata.format !== "svg";
  if (!transformable) {
    return width > 0 && height > 0 && metadata.format !== "svg"
      ? { width, height, avif: [], webp: [], fallback: src }
      : null;
  }

  const cap = Math.min(width, MAX_WIDTH);
  const sourceHash = hashBytes(await readFile(local.filePath), 64);
  const widths = [
    ...new Set([...TARGET_WIDTHS.filter((target) => target < cap), cap]),
  ].filter((value) => value >= 320);
  const distDir = config.dirs.dist;
  const avif: Variant[] = [];
  const webp: Variant[] = [];
  for (const variantWidth of widths) {
    const [avifBytes, webpBytes] = await Promise.all([
      cachedVariant(local.filePath, sourceHash, variantWidth, "avif"),
      cachedVariant(local.filePath, sourceHash, variantWidth, "webp"),
    ]);
    avif.push({
      width: variantWidth,
      url: await emitVariant(distDir, avifBytes, "avif"),
    });
    webp.push({
      width: variantWidth,
      url: await emitVariant(distDir, webpBytes, "webp"),
    });
  }
  const fallback = (
    webp.find((item) => item.width >= 960) || webp[webp.length - 1]
  ).url;
  return { width, height, avif, webp, fallback };
}

function getImageInfo(src: string): Promise<ImageInfo | null> {
  let pending = imageInfoCache.get(src);
  if (!pending) {
    pending = prepareImageInfo(src).catch((error) => {
      throw new Error(`Failed to prepare responsive image: ${src}`, {
        cause: error,
      });
    });
    imageInfoCache.set(src, pending);
  }
  return pending;
}

async function prepareAllImages(html: string): Promise<Map<string, ImageInfo>> {
  const sources = new Set<string>();
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const src = match[0].match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (!src) continue;
    const value = decodeAttribute(src[1] ?? src[2] ?? "");
    if (value) sources.add(value);
  }
  const infos = new Map<string, ImageInfo>();
  await mapLimit([...sources], 4, async (src) => {
    const info = await getImageInfo(src);
    if (info) infos.set(src, info);
  });
  return infos;
}

function attributeValue(
  element: HTMLRewriterTypes.Element,
  name: string,
): string {
  return decodeAttribute(element.getAttribute(name) ?? "");
}

function srcset(variants: Variant[]): string {
  return variants
    .map((variant) => `${variant.url} ${variant.width}w`)
    .join(", ");
}

function renderedAttributes(element: HTMLRewriterTypes.Element): string {
  const skip = new Set([
    "src",
    "srcset",
    "sizes",
    "width",
    "height",
    "loading",
    "decoding",
    "fetchpriority",
    "data-full",
  ]);
  const parts: string[] = [];
  for (const [name, rawValue] of element.attributes) {
    if (skip.has(name.toLowerCase())) continue;
    parts.push(`${name}="${escapeHtmlAttr(decodeAttribute(rawValue))}"`);
  }
  return parts.join(" ");
}

export async function processResponsiveImages(html: string): Promise<string> {
  if (!/<img\b/i.test(html)) return html;
  const infos = await prepareAllImages(html);
  let excluded = 0;
  let sidenote = 0;
  let fullwidth = 0;
  let firstContentImage = true;

  return new HTMLRewriter()
    .on("a, button, picture, image-viewer, pre, code, svg, [data-no-viewer]", {
      element(element) {
        if (
          [
            "area",
            "base",
            "br",
            "col",
            "embed",
            "hr",
            "img",
            "input",
            "link",
            "meta",
            "param",
            "source",
            "track",
            "wbr",
          ].includes(element.tagName)
        )
          return;
        excluded++;
        element.onEndTag(() => {
          excluded--;
        });
      },
    })
    .on(".sidenote, .marginnote", {
      element(element) {
        sidenote++;
        element.onEndTag(() => {
          sidenote--;
        });
      },
    })
    .on(".fullwidth-content", {
      element(element) {
        fullwidth++;
        element.onEndTag(() => {
          fullwidth--;
        });
      },
    })
    .on("img", {
      element(element) {
        const src = attributeValue(element, "src");
        if (!src) return;
        const info = infos.get(src);
        const ariaHidden = element.getAttribute("aria-hidden") === "true";
        const role = element.getAttribute("role") === "presentation";
        const mascot = element
          .getAttribute("class")
          ?.split(/\s+/)
          .includes("ttyd-mascot");
        const decorative = ariaHidden || role || mascot;
        const skipTransform =
          excluded > 0 || element.hasAttribute("data-no-viewer");
        const isFirst =
          !skipTransform && !decorative && sidenote === 0 && firstContentImage;
        if (isFirst) firstContentImage = false;
        const loading = isFirst
          ? "eager"
          : element.getAttribute("loading") || "lazy";
        const decoding = element.getAttribute("decoding") || "async";
        const fetchPriority =
          element.getAttribute("fetchpriority") || (isFirst ? "high" : "");

        if (skipTransform || !info || info.webp.length === 0) {
          if (info) {
            element.setAttribute("width", String(info.width));
            element.setAttribute("height", String(info.height));
          }
          if (element.getAttribute("loading") !== loading)
            element.setAttribute("loading", loading);
          if (element.getAttribute("decoding") !== decoding)
            element.setAttribute("decoding", decoding);
          if (
            fetchPriority &&
            element.getAttribute("fetchpriority") !== fetchPriority
          )
            element.setAttribute("fetchpriority", fetchPriority);
          return;
        }

        const sizes =
          sidenote > 0
            ? "(max-width: 760px) 90vw, 240px"
            : fullwidth > 0
              ? "(max-width: 760px) 100vw, 1280px"
              : "(max-width: 760px) 100vw, 760px";
        const baseAttributes = renderedAttributes(element);
        const common = `${baseAttributes ? `${baseAttributes} ` : ""}width="${info.width}" height="${info.height}" loading="${loading}" decoding="${decoding}"${fetchPriority ? ` fetchpriority="${escapeHtmlAttr(fetchPriority)}"` : ""} data-full="${escapeHtmlAttr(src)}"`;
        const webpSrcset = srcset(info.webp);
        const avifSrcset = srcset(info.avif);
        const picture = `<picture data-responsive><source type="image/avif" srcset="${escapeHtmlAttr(avifSrcset)}" sizes="${sizes}" /><source type="image/webp" srcset="${escapeHtmlAttr(webpSrcset)}" sizes="${sizes}" /><img ${common} src="${escapeHtmlAttr(info.fallback)}" srcset="${escapeHtmlAttr(webpSrcset)}" sizes="${sizes}" /></picture>`;

        if (decorative) {
          element.replace(picture, { html: true });
          return;
        }
        const validUrl = (() => {
          try {
            return ["http:", "https:"].includes(
              new URL(src, config.site.url).protocol,
            );
          } catch {
            return false;
          }
        })();
        if (!validUrl) {
          element.replace(picture, { html: true });
          return;
        }
        const label = attributeValue(element, "alt").trim() || "图片";
        element.replace(
          `<image-viewer><a class="image-viewer-link" href="${escapeHtmlAttr(src)}" aria-label="${escapeHtmlAttr(`查看大图：${label}`)}">${picture}</a></image-viewer>`,
          { html: true },
        );
      },
    })
    .transform(html);
}
