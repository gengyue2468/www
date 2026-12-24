import { join } from "path";
import config from "../config.js";
import { readFileContent } from "../utils/fs.js";
import { renderMarkdown } from "../utils/markdown.js";
import { composeTabbedMarkdown, renderTabbedView } from "./tabbed-view.js";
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
    async beforeEmitPageMarkdown(route, markdown) {
      if (route !== "/about") return markdown;
      const colophon = await readFileContent(join(config.dirs.pages, "colophon.md"));
      return composeTabbedMarkdown(markdown, [
        { title: "Introduction", markdown },
        { title: "Colophon", markdown: colophon },
      ]);
    },
  },
};
