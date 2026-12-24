import { dirname, join, resolve } from "path";
import config from "../config.js";

/** Bundle browser component modules from components/ without leaving unhashed runtime imports. */
export async function bundleClientScript(source: string, sourcePath: string, componentsDir = config.dirs.components): Promise<string> {
  const entryPath = resolve(join(componentsDir, sourcePath));
  const resolveDir = dirname(entryPath);
  const result = await Bun.build({
    entrypoints: [entryPath],
    target: "browser",
    format: "esm",
    minify: { whitespace: false, identifiers: false, syntax: true },
    plugins: [
      {
        name: "external-browser-urls",
        setup(build) {
          // Runtime URLs (e.g. the Mermaid ESM entry) are served by the site,
          // not resolved at build time.
          build.onResolve({ filter: /^(?:\/|https?:\/\/)/ }, args => {
            // Absolute entrypoints also start with "/" on POSIX systems.
            if (args.kind.startsWith("entry-point")) return;
            return { path: args.path, external: true };
          });
        },
      },
      {
        name: "client-source",
        setup(build) {
          build.onLoad({ filter: /\.js$/ }, args => {
            if (resolve(args.path) === entryPath) return { contents: source, loader: "js", resolveDir };
            return undefined;
          });
        },
      },
    ],
  });
  if (!result.success) throw new AggregateError(result.logs, `Could not bundle ${sourcePath}`);
  return result.outputs[0].text();
}
