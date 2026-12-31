import type { Plugin } from "./plugin.js";
import config from "../config.js";
import { escapeHtmlAttr, escapeHtmlText } from "../utils/seo.js";
import { renderDropdown } from "./dropdown.js";

const COMPONENT_TAG = "post-actions";

export interface PageActionsOptions {
  pagePath: string;
  markdownPath?: string;
  commentHref?: string;
}

/**
 * Render the shared "Actions" menu used by posts and standalone pages.
 * Markdown/AI links require a Markdown companion; comments require an anchor.
 */
export function renderPageActions({
  pagePath,
  markdownPath,
  commentHref,
}: PageActionsOptions): string {
  const pageUrl = `${config.site.url}${pagePath}`;
  const links: string[] = [];
  const link = (label: string, href: string, attributes = "") =>
    `<a href="${escapeHtmlAttr(href)}"${attributes}>${escapeHtmlText(label)}</a>`;

  if (markdownPath && config.llms?.enabled) {
    const markdownUrl = `${config.site.url}${markdownPath}`;
    const prompt = `Please read this article and summarize its key points: ${markdownUrl}`;
    const external = ' target="_blank" rel="noopener noreferrer"';
    links.push(
      link("View Markdown", markdownPath),
      link(
        "Copy Markdown",
        markdownPath,
        ' data-copy-markdown data-dropdown-keep-open rel="nofollow"',
      ),
      link(
        "Copy URL",
        pageUrl,
        ' data-copy-url data-dropdown-keep-open rel="nofollow"',
      ),
      link(
        "Ask ChatGPT",
        `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`,
        external,
      ),
      link(
        "Ask Claude",
        `https://claude.ai/new?q=${encodeURIComponent(prompt)}`,
        external,
      ),
      link(
        "Ask Grok",
        `https://grok.com/?q=${encodeURIComponent(prompt)}`,
        external,
      ),
      link(
        "Ask DeepSeek",
        `https://chat.deepseek.com/?q=${encodeURIComponent(prompt)}`,
        external,
      ),
    );
  } else {
    links.push(
      link(
        "Copy URL",
        pageUrl,
        ' data-copy-url data-dropdown-keep-open rel="nofollow"',
      ),
    );
  }

  if (commentHref) {
    links.push(link("Comment this post", commentHref));
  }

  const menu = `\n      ${links.join("\n      ")}`;
  return `<post-actions class="post-actions">${renderDropdown("Actions", menu, { triggerClass: "post-actions-button", listIcon: true, iconOnly: true })}</post-actions>`;
}

export const postActionsPlugin: Plugin = {
  name: "post-actions",
  clientScripts: [
    {
      key: "post-actions",
      fileName: "post-actions",
      sourcePath: "article/post-actions.ts",
    },
  ],
  webComponents: [
    {
      tagName: COMPONENT_TAG,
      scriptKey: "post-actions",
    },
  ],
};
