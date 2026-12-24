import type { Plugin } from "./plugin.js";
import { bundleClientScript } from "../utils/bundle-client.js";
import { emitLazyClientModule } from "../utils/client-scripts.js";

export const statusPlugin: Plugin = {
  name: "status-page",
  webComponents: [{ tagName: "status-page", scriptKey: "status-page" }],
  clientScripts: [{
    key: "status-page",
    fileName: "status-page",
    sourcePath: "pages/status/index.js",
    transform: async source => {
      const withRenderer = await emitLazyClientModule(
        "status-incident",
        "pages/status/incident.js",
        "__STATUS_INCIDENT_RENDERER_URL__",
        source,
      );
      return bundleClientScript(withRenderer, "pages/status/index.js");
    },
  }],
};
