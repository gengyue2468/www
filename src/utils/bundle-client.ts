import { basename, dirname, join, resolve } from "path";
import config from "../config.js";
import { minifyCss } from "./minify.js";

/** Bundle browser component modules from components/ without leaving unhashed runtime imports. */
export async function bundleClientScript(
  source: string,
  sourcePath: string,
  componentsDir = config.dirs.components,
  options: { externalLit?: boolean } = {},
): Promise<string> {
  const entryPath = resolve(join(componentsDir, sourcePath));
  const resolveDir = dirname(entryPath);
  const result = await Bun.build({
    entrypoints: [entryPath],
    target: "browser",
    format: "esm",
    minify: { whitespace: false, identifiers: false, syntax: true },
    external: options.externalLit === false ? [] : ["lit"],
    plugins: [
      {
        name: "external-browser-urls",
        setup(build) {
          // Runtime URLs (e.g. the Mermaid ESM entry) are served by the site,
          // not resolved at build time.
          build.onResolve({ filter: /^(?:\/|https?:\/\/)/ }, (args) => {
            // Absolute entrypoints also start with "/" on POSIX systems.
            if (args.kind.startsWith("entry-point")) return;
            return { path: args.path, external: true };
          });
        },
      },
      {
        name: "client-source",
        setup(build) {
          build.onLoad({ filter: /\.(?:js|ts)$/ }, (args) => {
            if (resolve(args.path) === entryPath) {
              return {
                contents: source,
                loader: args.path.endsWith(".ts") ? "ts" : "js",
                resolveDir,
              };
            }
            return undefined;
          });
        },
      },
      {
        name: "client-css-text",
        setup(build) {
          build.onLoad({ filter: /\.css$/ }, async (args) => {
            const css = await Bun.file(args.path).text();
            return {
              contents: `export default ${JSON.stringify(minifyCss(css, basename(args.path)))};`,
              loader: "js",
            };
          });
        },
      },
    ],
  });
  if (!result.success)
    throw new AggregateError(result.logs, `Could not bundle ${sourcePath}`);
  return result.outputs[0].text();
}

/** Point externalized Lit imports (including directives) at the single hashed runtime asset. */
export function rewriteLitImports(
  source: string,
  litRuntimeHref: string,
): string {
  const specifier = JSON.stringify(litRuntimeHref);
  return source
    .replace(
      /\b(from\s*)(["'])(?:lit|lit\/[^"']+)\2/g,
      (_match, prefix) => `${prefix}${specifier}`,
    )
    .replace(
      /\b(import\s*)(["'])(?:lit|lit\/[^"']+)\2/g,
      (_match, prefix) => `${prefix}${specifier}`,
    );
}
