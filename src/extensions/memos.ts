import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";
import { emitLazyClientModule } from "../utils/client-scripts.js";

export const memosPlugin: Plugin = {
  name: "memos-feed",
  webComponents: [{ tagName: "memos-feed", scriptKey: "memos-feed" }],
  clientScripts: [{
    key: "memos-feed",
    fileName: "memos-feed",
    sourcePath: "pages/memos/index.js",
    transform: async source => {
      const withRenderer = await emitLazyClientModule(
        "memos-markdown",
        "pages/memos/markdown.js",
        "__MEMOS_MARKDOWN_URL__",
        source,
      );
      return bundleClientScript(withRenderer, "pages/memos/index.js");
    },
  }],
};
