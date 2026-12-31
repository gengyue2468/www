import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";

export const nowPlayingPlugin: Plugin = {
  name: "now-playing-card",
  clientScripts: [
    {
      key: "now-playing-card",
      fileName: "now-playing-card",
      sourcePath: "widgets/now-playing.ts",
      transform: (source) =>
        bundleClientScript(source, "widgets/now-playing.ts"),
      preloadResources: (assets) => [
        { href: assets.litRuntimeHref, rel: "modulepreload" },
      ],
    },
  ],
  webComponents: [
    {
      tagName: "now-playing-card",
      scriptKey: "now-playing-card",
    },
  ],
};
