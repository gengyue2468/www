import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";
import { emitLazyClientModule } from "../utils/client-scripts.js";

export const statusPlugin: Plugin = {
  name: "status-page",
  webComponents: [{ tagName: "status-page", scriptKey: "status-page" }],
  clientScripts: [
    {
      key: "status-page",
      fileName: "status-page",
      sourcePath: "pages/status/index.ts",
      transform: async (source, assets) => {
        const withRenderer = await emitLazyClientModule(
          "status-incident",
          "pages/status/incident.ts",
          "__STATUS_INCIDENT_RENDERER_URL__",
          source,
          assets.litRuntimeHref,
        );
        return bundleClientScript(withRenderer, "pages/status/index.ts");
      },
      preloadResources: (assets) => [
        { href: assets.litRuntimeHref, rel: "modulepreload" },
      ],
    },
  ],
};
