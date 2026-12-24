import type { Plugin } from "./plugin.js";
import { renderContentTabs } from "./content-tabs.js";
import { escapeHtmlAttr, escapeHtmlText } from "../utils/seo.js";

const ID_ATTR = /(\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
const HREF_ATTR = /(\shref\s*=\s*)(["'])#([^"']+)\2/gi;
const ID_REF_ATTR = /(\s(?:for|aria-controls|aria-labelledby|aria-describedby|aria-owns|headers|list|form|data-note-target)\s*=\s*)(["'])([^"']*)\2/gi;

/** Keep ids generated inside a merged section unique across the whole document. */
function prefixFragmentIds(html: string, prefix: string): string {
  const ids = new Set<string>();
  let prefixed = html.replace(ID_ATTR, (match, lead: string, double: string | undefined, single: string | undefined, bare: string | undefined) => {
    const value = double ?? single ?? bare ?? "";
    if (!value || value.startsWith(prefix)) return match;
    ids.add(value);
    return `${lead}id="${escapeHtmlAttr(prefix + value)}"`;
  });
  if (!ids.size) return prefixed;

  const prefixedIds = new Map([...ids].map(id => [id, `${prefix}${id}`]));
  prefixed = prefixed.replace(HREF_ATTR, (match, attr: string, quote: string, fragment: string) => {
    const target = prefixedIds.get(fragment);
    return target ? `${attr}${quote}#${target}${quote}` : match;
  });
  return prefixed.replace(ID_REF_ATTR, (match, attr: string, quote: string, value: string) => {
    const next = value.split(/(\s+)/).map(token => prefixedIds.get(token) ?? token).join("");
    return next === value ? match : `${attr}${quote}${next}${quote}`;
  });
}

export interface TabbedViewSection {
  id: string;
  title: string;
  html: string;
  /** Mount the markup from a <template> only when the tab is first activated. */
  lazy?: boolean;
  /** Optional external fallback link shown in the section's noscript message. */
  external?: string;
}

/** Render a merged page whose content sections are switched with <content-tabs>. */
export function renderTabbedView(
  sections: readonly TabbedViewSection[],
  idPrefix: string,
  options: { defaultTab?: string } = {},
): string {
  const tabs = sections.map(section => {
    const safeId = escapeHtmlAttr(section.id);
    const html = prefixFragmentIds(section.html, `${section.id}-`);
    if (!section.lazy) {
      return {
        title: section.title,
        html: `<section class="tabbed-view-panel" id="${safeId}">${html}</section>`,
      };
    }
    const fallback = section.external
      ? `Enable JavaScript to view this section, or visit <a href="${escapeHtmlAttr(section.external)}">${escapeHtmlText(section.title)}</a>.`
      : "Enable JavaScript to view this section.";
    return {
      title: section.title,
      html: `<section class="tabbed-view-panel" id="${safeId}">` +
        `<template>${html}</template><div data-tabbed-view-mount></div>` +
        `<noscript><p>${fallback}</p></noscript>` +
        `</section>`,
    };
  });
  const defaultTab = options.defaultTab && sections.some(section => section.id === options.defaultTab)
    ? options.defaultTab
    : sections[0]?.id || "";
  return `<tabbed-view data-default-tab="${escapeHtmlAttr(defaultTab)}">` +
    renderContentTabs(tabs, idPrefix) +
    `</tabbed-view>`;
}

const FRONTMATTER = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/;

function stripFrontmatter(markdown: string): string {
  return markdown.replace(FRONTMATTER, "");
}

/** Compose the raw Markdown copy of a merged page for LLMs, with each tab as a section. */
export function composeTabbedMarkdown(
  pageMarkdown: string,
  sections: readonly { title: string; markdown: string }[],
): string {
  const match = pageMarkdown.match(FRONTMATTER);
  const frontmatter = match ? match[0].trimEnd() : "";
  const body = sections
    .map(section => `## ${section.title}\n\n${stripFrontmatter(section.markdown).trim()}`)
    .join("\n\n");
  return `${frontmatter ? `${frontmatter}\n\n` : ""}${body}\n`;
}

/** Replace the Markdown-rendered placeholder without leaving an invalid <p> wrapper. */
export function replaceTabbedPlaceholder(html: string, markup: string): string {
  const pattern = /<p>\s*<tabbed-view>\s*<\/tabbed-view>\s*<\/p>|<tabbed-view>\s*<\/tabbed-view>/i;
  if (!pattern.test(html)) {
    throw new Error("Missing <tabbed-view> placeholder");
  }
  return html.replace(pattern, markup);
}

export const tabbedViewPlugin: Plugin = {
  name: "tabbed-view",
  webComponents: [{ tagName: "tabbed-view", scriptKey: "tabbed-view" }],
  clientScripts: [{ key: "tabbed-view", fileName: "tabbed-view", sourcePath: "content/tabbed-view.js" }],
};
