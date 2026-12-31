import type { Plugin } from "./plugin.js";

export const navPlugin: Plugin = {
  name: "site-nav",
  webComponents: [{ tagName: "site-nav", scriptKey: "site-nav" }],
  clientScripts: [
    { key: "site-nav", fileName: "site-nav", sourcePath: "ui/nav.ts" },
  ],
};
