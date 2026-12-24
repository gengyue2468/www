import { join } from "path";
import config from "../config.js";
import { renderMarkdown } from "../utils/markdown.js";
import { renderTabbedView } from "./tabbed-view.js";
import type { Plugin } from "./plugin.js";

export const aboutPlugin: Plugin = {
  name: "about-page",
  hooks: {
    async beforeRenderPage(route, content) {
      if (route !== "/about") return content;
      const colophon = await renderMarkdown(join(config.dirs.pages, "colophon.md"));
      const markup = renderTabbedView(
        [
          { id: "introduction", title: "Introduction", html: content.html },
          { id: "colophon", title: "Colophon", html: colophon.html },
        ],
        "about-tab",
        { defaultTab: "introduction" },
      );
      return { ...content, html: markup };
    },
  },
};
