import type { Plugin } from "./plugin.js";

export const tabbedViewPlugin: Plugin = {
  name: "tabbed-view",
  webComponents: [{ tagName: "tabbed-view", scriptKey: "tabbed-view" }],
  clientScripts: [
    {
      key: "tabbed-view",
      fileName: "tabbed-view",
      sourcePath: "content/tabbed-view.ts",
    },
  ],
};
