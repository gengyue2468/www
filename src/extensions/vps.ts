import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";
import { ensureDir, readFileContent, writeFileContent } from "../utils/fs.js";
import { contentHash } from "../utils/assets.js";
import { minifyCss } from "../utils/minify.js";
import { join } from "path";
import config from "../config.js";

async function emitMapData(): Promise<string> {
  const source = await readFileContent(
    join(import.meta.dir, "../../components/pages/vps/map.json"),
  );
  const compact = JSON.stringify(JSON.parse(source));
  const fileName = `vps-map.${contentHash(compact)}.json`;
  const directory = join(config.dirs.dist, "assets", "data");
  await ensureDir(directory);
  await writeFileContent(join(directory, fileName), compact);
  return `/assets/data/${fileName}`;
}

export const vpsPlugin: Plugin = {
  name: "vps-page",
  webComponents: [{ tagName: "vps-page", scriptKey: "vps-page" }],
  clientScripts: [
    {
      key: "vps-page",
      fileName: "vps-page",
      sourcePath: "pages/vps/index.ts",
      transform: async (source) => {
        const mapUrl = await emitMapData();
        return bundleClientScript(
          source.replaceAll("__VPS_MAP_DATA_URL__", mapUrl),
          "pages/vps/index.ts",
        );
      },
      preloadResources: (assets) => [
        { href: assets.litRuntimeHref, rel: "modulepreload" },
      ],
    },
  ],
  hooks: {
    async afterRenderPage(route, html) {
      if (route !== "/vps" && route !== "/network") return html;
      const css = await readFileContent(
        join(import.meta.dir, "../../public/css/vps-fonts.css"),
      );
      return html.replace(
        "</head>",
        `<style data-vps-fonts>${minifyCss(css, "vps-fonts.css")}</style></head>`,
      );
    },
  },
};
