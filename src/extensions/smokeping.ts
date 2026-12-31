import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";

export const smokepingPlugin: Plugin = {
  name: "smokeping-page",
  webComponents: [{ tagName: "smokeping-page", scriptKey: "smokeping-page" }],
  clientScripts: [
    {
      key: "smokeping-page",
      fileName: "smokeping-page",
      sourcePath: "pages/smokeping/index.ts",
      transform: (source) =>
        bundleClientScript(source, "pages/smokeping/index.ts"),
      preloadResources: (assets) => [
        { href: assets.litRuntimeHref, rel: "modulepreload" },
      ],
    },
  ],
};
