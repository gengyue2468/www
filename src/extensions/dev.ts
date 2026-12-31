import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";

export const devPlugin: Plugin = {
  name: "dev-page",
  webComponents: [{ tagName: "dev-page", scriptKey: "dev-page" }],
  clientScripts: [
    {
      key: "dev-page",
      fileName: "dev-page",
      sourcePath: "pages/dev/index.ts",
      transform: (source) => bundleClientScript(source, "pages/dev/index.ts"),
      preloadResources: (assets) => [
        { href: assets.litRuntimeHref, rel: "modulepreload" },
      ],
    },
  ],
};
