import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";

export const ttydTerminalPlugin: Plugin = {
  name: "ttyd-terminal",
  webComponents: [{ tagName: "ttyd-terminal", scriptKey: "ttyd-terminal" }],
  clientScripts: [
    {
      key: "ttyd-terminal",
      fileName: "ttyd-terminal",
      sourcePath: "content/ttyd-terminal.ts",
      transform: (source) =>
        bundleClientScript(source, "content/ttyd-terminal.ts"),
    },
  ],
};
