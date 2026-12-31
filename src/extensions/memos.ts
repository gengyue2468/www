import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";
import { emitLazyClientModule } from "../utils/client-scripts.js";

export const memosPlugin: Plugin = {
  name: "memos-feed",
  webComponents: [{ tagName: "memos-feed", scriptKey: "memos-feed" }],
  clientScripts: [
    {
      key: "memos-feed",
      fileName: "memos-feed",
      sourcePath: "pages/memos/index.ts",
      transform: async (source, assets) => {
        const withRenderer = await emitLazyClientModule(
          "memos-markdown",
          "pages/memos/markdown.ts",
          "__MEMOS_MARKDOWN_URL__",
          source,
          assets.litRuntimeHref,
        );
        return bundleClientScript(withRenderer, "pages/memos/index.ts");
      },
      preloadResources: (assets) => [
        { href: assets.litRuntimeHref, rel: "modulepreload" },
      ],
    },
  ],
};
