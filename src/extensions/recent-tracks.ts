import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";

export const recentTracksPlugin: Plugin = {
  name: "recent-tracks",
  clientScripts: [
    {
      key: "recent-tracks",
      fileName: "recent-tracks",
      sourcePath: "widgets/recent-tracks.ts",
      transform: (source) =>
        bundleClientScript(source, "widgets/recent-tracks.ts"),
    },
  ],
  webComponents: [
    {
      tagName: "recent-tracks-loader",
      scriptKey: "recent-tracks",
    },
  ],
};
