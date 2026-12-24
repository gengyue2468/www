import { join } from "path";
import config from "../config.js";
import { readFileContent } from "../utils/fs.js";
import { renderMarkdown } from "../utils/markdown.js";
import { composeTabbedMarkdown, replaceTabbedPlaceholder, renderTabbedView } from "./tabbed-view.js";
import type { Plugin } from "./plugin.js";

const views: readonly { id: string; title: string; file: string; external?: string }[] = [
  { id: "status", title: "Status", file: "status.md", external: "https://status.gy.run" },
  { id: "vps", title: "VPS", file: "vps.md", external: "https://v-ps.net" },
  { id: "smokeping", title: "SmokePing", file: "smokeping.md", external: "https://smokeping.uk" },
];

export const networkPlugin: Plugin = {
  name: "network-page",
  hooks: {
    async beforeRenderPage(route, content) {
      if (route !== "/network") return content;
      const rendered = await Promise.all(views.map(view => renderMarkdown(join(config.dirs.pages, view.file))));
      const markup = renderTabbedView(
        views.map((view, index) => ({
          id: view.id,
          title: view.title,
          html: rendered[index].html,
          lazy: true,
          external: view.external,
        })),
        "network-tab",
        { defaultTab: "status" },
      );
      return { ...content, html: replaceTabbedPlaceholder(content.html, markup) };
    },
    async beforeEmitPageMarkdown(route, markdown) {
      if (route !== "/network") return markdown;
      const sources = await Promise.all(views.map(view => readFileContent(join(config.dirs.pages, view.file))));
      return composeTabbedMarkdown(markdown, views.map((view, index) => ({
        title: view.title,
        markdown: sources[index],
      })));
    },
  },
};
