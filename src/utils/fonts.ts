import { join, dirname, relative } from "path";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import subsetFont from "subset-font";
import fontverter from "fontverter";
import config from "../config.js";

const FONT_FAMILY = "Source Han Serif CN VF";
const MASTER_PATH = join(config.rootDir, "src", "assets", "source-han-serif-master.woff2");
const CACHE_ROOT = join(config.rootDir, ".build-cache", "fonts");
const PUBLIC_FONT_DIR = "fonts/site";

interface FontState {
  distDir: string;
  ttf: Buffer;
  masterHash: string;
  coreChars: Set<string>;
  coreCss: string;
  coreFile: string;
}

let state: FontState | null = null;
let coreHref = "";
const subsetPromises = new Map<string, Promise<Buffer>>();
const stylesheetPromises = new Map<string, Promise<string>>();

function hashBytes(bytes: Uint8Array, length: number): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(bytes);
  return hasher.digest("hex").slice(0, length);
}

function textHash(value: string, length = 12): string {
  const hasher = new Bun.CryptoHasher("sha256");
  hasher.update(value);
  return hasher.digest("hex").slice(0, length);
}

async function writeAtomic(path: string, data: string | Uint8Array): Promise<void> {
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

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function loadMasterTtf(): Promise<{ ttf: Buffer; hash: string }> {
  const master = await readFile(MASTER_PATH);
  const hash = hashBytes(master, 12);
  const cachedPath = join(CACHE_ROOT, `master-${hash}.ttf`);
  if (await exists(cachedPath)) {
    return { ttf: await readFile(cachedPath), hash };
  }
  const ttf = await fontverter.convert(master, "truetype", "woff2");
  await writeAtomic(cachedPath, ttf);
  return { ttf, hash };
}

async function subsetCached(ttf: Buffer, masterHash: string, chars: string): Promise<Buffer> {
  const key = `${masterHash}:${textHash(chars, 24)}`;
  const cachedPath = join(CACHE_ROOT, "subsets", `${key.replace(":", "-")}.woff2`);
  if (await exists(cachedPath)) return readFile(cachedPath);
  let pending = subsetPromises.get(key);
  if (!pending) {
    pending = (async () => {
      const output = Buffer.from(await subsetFont(ttf, chars, { targetFormat: "woff2" }));
      await writeAtomic(cachedPath, output);
      return output;
    })().finally(() => subsetPromises.delete(key));
    subsetPromises.set(key, pending);
  }
  return pending;
}

async function emitFontFile(distDir: string, bytes: Buffer): Promise<string> {
  const fileName = `${hashBytes(bytes, 32)}.woff2`;
  const outputPath = join(distDir, PUBLIC_FONT_DIR, fileName);
  if (!(await exists(outputPath))) await writeAtomic(outputPath, bytes);
  return fileName;
}

function unicodeRange(chars: Iterable<string>): string {
  const points = [...new Set([...chars].map(char => char.codePointAt(0)!))].sort((a, b) => a - b);
  if (points.length === 0) return "";
  const ranges: string[] = [];
  let start = points[0];
  let end = points[0];
  const format = (point: number) => point.toString(16).toUpperCase().padStart(4, "0");
  for (let index = 1; index <= points.length; index++) {
    const point = points[index];
    if (point === end + 1) {
      end = point;
      continue;
    }
    ranges.push(start === end ? `U+${format(start)}` : `U+${format(start)}-${format(end)}`);
    start = point;
    end = point;
  }
  return ranges.join(",");
}

function fontFace(fileName: string, chars: Iterable<string>): string {
  return `@font-face{font-family:"${FONT_FAMILY}";src:url("/${PUBLIC_FONT_DIR}/${fileName}") format("woff2");font-style:normal;font-weight:250 900;font-display:block;unicode-range:${unicodeRange(chars)}}`;
}

async function collectTextFiles(directory: string, out: string[] = []): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "assets" && relative(config.rootDir, path).replaceAll("\\", "/") === "src/assets") continue;
      await collectTextFiles(path, out);
    } else if (entry.isFile() && /\.(?:js|json|css|html|ts|md)$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

async function collectCoreChars(): Promise<Set<string>> {
  const chars = new Set<string>();
  const roots = ["components", "layouts", "public/css", "src"].map(name => join(config.rootDir, name));
  const files: string[] = [];
  for (const root of roots) await collectTextFiles(root, files);
  for (const file of files) {
    const text = await readFile(file, "utf8");
    for (const char of text) {
      if ((char.codePointAt(0) ?? 0) > 127) chars.add(char);
    }
  }
  return chars;
}

const NAMED_ENTITIES: Record<string, number> = {
  nbsp: 0xa0, iexcl: 0xa1, cent: 0xa2, pound: 0xa3, yen: 0xa5, brvbar: 0xa6,
  sect: 0xa7, uml: 0xa8, copy: 0xa9, ordf: 0xaa, laquo: 0xab, not: 0xac,
  shy: 0xad, reg: 0xae, macr: 0xaf, deg: 0xb0, plusmn: 0xb1, sup2: 0xb2,
  sup3: 0xb3, acute: 0xb4, micro: 0xb5, para: 0xb6, middot: 0xb7, cedil: 0xb8,
  sup1: 0xb9, ordm: 0xba, raquo: 0xbb, frac14: 0xbc, frac12: 0xbd, frac34: 0xbe,
  iquest: 0xbf, times: 0xd7, divide: 0xf7, szlig: 0xdf,
  ensp: 0x2002, emsp: 0x2003, thinsp: 0x2009, zwnj: 0x200c, zwj: 0x200d,
  lrm: 0x200e, rlm: 0x200f, ndash: 0x2013, mdash: 0x2014, lsquo: 0x2018,
  rsquo: 0x2019, sbquo: 0x201a, ldquo: 0x201c, rdquo: 0x201d, bdquo: 0x201e,
  dagger: 0x2020, dagger2: 0x2021, bull: 0x2022, hellip: 0x2026, permil: 0x2030,
  prime: 0x2032, lsaquo: 0x2039, rsaquo: 0x203a, euro: 0x20ac, trade: 0x2122,
  larr: 0x2190, uarr: 0x2191, rarr: 0x2192, darr: 0x2193, harr: 0x2194,
  rArr: 0x21d2, oplus: 0x2295, minus: 0x2212, le: 0x2264, ge: 0x2265,
  ne: 0x2260, equiv: 0x2261, asymp: 0x2248, infin: 0x221e, radic: 0x221a,
  sum: 0x2211, prod: 0x220f, int: 0x222b, partial: 0x2202, nabla: 0x2207,
  isin: 0x2208, notin: 0x2209, cap: 0x2229, cup: 0x222a, sub: 0x2282,
  sup: 0x2283, sube: 0x2286, supe: 0x2287, and: 0x2227, or: 0x2228,
  forall: 0x2200, exist: 0x2203, empty: 0x2205, loz: 0x25ca, spades: 0x2660,
  clubs: 0x2663, hearts: 0x2665, diams: 0x2666, star: 0x2606, check: 0x2713,
};

function decodeHtmlEntities(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z][a-z0-9]*));/gi, (match, decimal, hex, name) => {
    const point = decimal ? Number(decimal) : hex ? parseInt(hex, 16) : NAMED_ENTITIES[name];
    if (!Number.isInteger(point) || point <= 0 || point > 0x10ffff) return match;
    try {
      return String.fromCodePoint(point);
    } catch {
      return match;
    }
  });
}

function pageChars(text: string, core: Set<string>): Set<string> {
  const chars = new Set<string>();
  for (const char of decodeHtmlEntities(text)) {
    if ((char.codePointAt(0) ?? 0) > 127 && !core.has(char)) chars.add(char);
  }
  return chars;
}

async function emitStylesheet(distDir: string, css: string): Promise<string> {
  const fileName = `font.${textHash(css)}.css`;
  const outputPath = join(distDir, PUBLIC_FONT_DIR, fileName);
  if (!(await exists(outputPath))) await writeAtomic(outputPath, css);
  return `/${PUBLIC_FONT_DIR}/${fileName}`;
}

export async function prepareFontAssets(distDir: string): Promise<string> {
  const { ttf, hash: masterHash } = await loadMasterTtf();
  const fallbackFile = await emitFontFile(distDir, await readFile(MASTER_PATH));
  const fallbackRanges: string[] = [];
  for (const [rangeStart, rangeEnd] of [[0x3400, 0x4dbf], [0x4e00, 0x9fff]]) {
    for (let start = rangeStart; start <= rangeEnd; start += 1024) {
      const end = Math.min(start + 1023, rangeEnd);
      const chars = Array.from({ length: end - start + 1 }, (_, index) => String.fromCodePoint(start + index)).join("");
      const file = await emitFontFile(distDir, await subsetCached(ttf, masterHash, chars));
      fallbackRanges.push(fontFace(file, chars));
    }
  }
  const coreChars = await collectCoreChars();
  const coreCharsText = [...coreChars].sort().join("");
  const coreBytes = await subsetCached(ttf, masterHash, coreCharsText);
  const coreFile = await emitFontFile(distDir, coreBytes);
  // The full face is selected only for glyphs absent from the later subsets.
  const fallbackCss = `@font-face{font-family:"${FONT_FAMILY}";src:url("/${PUBLIC_FONT_DIR}/${fallbackFile}") format("woff2");font-style:normal;font-weight:250 900;font-display:block}`;
  const coreCss = fallbackCss + fallbackRanges.join("") + fontFace(coreFile, coreChars);
  state = { distDir, ttf, masterHash, coreChars, coreCss, coreFile };
  subsetPromises.clear();
  stylesheetPromises.clear();
  coreHref = await emitStylesheet(distDir, coreCss);
  return coreHref;
}

export async function applyPageFontSubset(html: string): Promise<string> {
  if (!coreHref || !state) return html;
  const href = await getFontStylesheet(html);
  const output = href === coreHref ? html : html.replaceAll(coreHref, href);
  const preload = `<link rel="preload" href="/${PUBLIC_FONT_DIR}/${state.coreFile}" as="font" type="font/woff2" crossorigin>`;
  return output.replace("</head>", `${preload}</head>`);
}

export function getFontStylesheet(text: string): Promise<string> {
  const current = state;
  if (!current) return Promise.reject(new Error("Font assets have not been prepared"));
  const deltaChars = pageChars(text, current.coreChars);
  if (deltaChars.size === 0) {
    return emitStylesheet(current.distDir, current.coreCss);
  }
  const deltaText = [...deltaChars].sort().join("");
  const key = `${current.distDir}\0${current.masterHash}\0${deltaText}`;
  let pending = stylesheetPromises.get(key);
  if (!pending) {
    pending = (async () => {
      const deltaBytes = await subsetCached(current.ttf, current.masterHash, deltaText);
      const deltaFile = await emitFontFile(current.distDir, deltaBytes);
      const css = `${current.coreCss}${fontFace(deltaFile, deltaChars)}`;
      return emitStylesheet(current.distDir, css);
    })().finally(() => stylesheetPromises.delete(key));
    stylesheetPromises.set(key, pending);
  }
  return pending;
}
