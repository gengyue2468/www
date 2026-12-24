import { join } from "path";
import config from "../config.js";
import { readFileContent } from "../utils/fs.js";
import { renderMarkdown } from "../utils/markdown.js";
import { composeTabbedMarkdown, replaceTabbedPlaceholder, renderTabbedView } from "./tabbed-view.js";
import type { Plugin } from "./plugin.js";

const views: readonly { id: string; title: string; file: string; external?: string }[] = [
  { id: "memos", title: "Memos", file: "memos.md" },
  { id: "dev", title: "Dev", file: "dev.md", external: "https://dev.gy.run" },
  { id: "track", title: "Track", file: "track.md" },
];

export const nowPlugin: Plugin = {
  name: "now-page",
  hooks: {
    async beforeRenderPage(route, content) {
      if (route !== "/now") return content;
      const rendered = await Promise.all(views.map(view => renderMarkdown(join(config.dirs.pages, view.file))));
      const markup = renderTabbedView(
        views.map((view, index) => ({
          id: view.id,
          title: view.title,
          html: rendered[index].html,
          lazy: true,
          external: view.external,
        })),
        "now-tab",
        { defaultTab: "memos" },
      );
      return { ...content, html: replaceTabbedPlaceholder(content.html, markup) };
    },
    async beforeEmitPageMarkdown(route, markdown) {
      if (route !== "/now") return markdown;
      const sources = await Promise.all(views.map(view => readFileContent(join(config.dirs.pages, view.file))));
      return composeTabbedMarkdown(markdown, views.map((view, index) => ({
        title: view.title,
        markdown: sources[index],
      })));
    },
  },
};
