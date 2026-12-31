import { join } from "path";
import config from "../config.js";
import { emitHashedTextAsset } from "./assets.js";
import { readFileContent } from "./fs.js";
import { minifyCss } from "./minify.js";

const FONT_DIR = "fonts/source-han-serif-cn-vf";
const LOCAL_FONTS = [
  'local("Source Han Serif CN VF")',
  'local("Source Han Serif SC")',
  'local("Source Han Serif CN")',
  'local("Noto Serif CJK SC")',
  'local("Noto Serif SC")',
].join(",");

/** Emit one shared stylesheet with the original, cache-stable font URLs. */
export async function prepareFontAssets(distDir: string): Promise<string> {
  const source = await readFileContent(
    join(config.dirs.public, FONT_DIR, "result.css"),
  );
  const css = minifyCss(
    source.replaceAll('local("Source Han Serif CN VF")', LOCAL_FONTS),
    "fonts.css",
  );
  const file = await emitHashedTextAsset(
    join(distDir, FONT_DIR),
    "result",
    ".css",
    css,
  );
  return `/${FONT_DIR}/${file}`;
}
