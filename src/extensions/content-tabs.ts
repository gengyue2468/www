import type { MarkdownEnv, MarkdownToken, Plugin } from "./plugin.js";
import { escapeHtmlAttr, escapeHtmlText } from "../utils/seo.js";
import {
  TAB_ITEM_INFO,
  TABS_INFO,
  parseTabItemInfo,
  parseTabsOptions,
  renderTabbedViewMarkdown,
  resolveTabSectionId,
  safeExternalTabUrl,
} from "./tab-syntax.js";

interface ContentTab {
  title: string;
  html: string;
}

interface TabItemMeta {
  /** Base id shared by the tab button and its panel. */
  id: string;
  selected: boolean;
  view: boolean;
  lazy: boolean;
  sectionId?: string;
  external?: string;
  title: string;
}

function uniqueSectionId(env: MarkdownEnv, base: string): string {
  const stored = env.__tabViewIds;
  const ids: Set<string> =
    stored instanceof Set ? (stored as Set<string>) : new Set<string>();
  env.__tabViewIds = ids;
  let id = base;
  let suffix = 2;
  while (ids.has(id)) id = `${base}-${suffix++}`;
  ids.add(id);
  return id;
}

function renderTabButton(title: string, id: string, selected: boolean): string {
  const safeId = escapeHtmlAttr(id);
  return (
    `<button class="tab-button" type="button" id="${safeId}" role="tab" aria-selected="${selected}" ` +
    `aria-controls="${safeId}-content" tabindex="${selected ? 0 : -1}">${escapeHtmlText(title)}</button>`
  );
}

function renderPanelOpening(id: string, selected: boolean): string {
  const safeId = escapeHtmlAttr(id);
  return `<div class="tab-content" id="${safeId}-content" role="tabpanel" aria-labelledby="${safeId}"${selected ? "" : " hidden"}>`;
}

function renderTabsOpening(buttons: string[]): string {
  return `<div class="tabs-container"><content-tabs class="tabs"><div class="tab-list" role="tablist" aria-label="标签页">${buttons.join("\n")}</div><div class="tab-panels">`;
}

const TABS_CLOSING = "</div></content-tabs></div>";

/** HTML content is rendered and sanitized by the caller; titles are plain text. */
export function renderContentTabs(
  tabs: ContentTab[],
  idPrefix: string,
): string {
  const buttons = tabs.map((tab, index) =>
    renderTabButton(tab.title, `${idPrefix}-${index}`, index === 0),
  );
  const panels = tabs.map(
    (tab, index) =>
      `${renderPanelOpening(`${idPrefix}-${index}`, index === 0)}${tab.html}</div>`,
  );
  return `${renderTabsOpening(buttons)}${panels.join("\n")}${TABS_CLOSING}`;
}

function renderLazyFallback(tab: TabItemMeta): string {
  const text = tab.external
    ? `Enable JavaScript to view this section, or visit <a href="${escapeHtmlAttr(tab.external)}">${escapeHtmlText(tab.title)}</a>.`
    : "Enable JavaScript to view this section.";
  return `<noscript><p>${text}</p></noscript>`;
}

export const contentTabsPlugin: Plugin = {
  name: "content-tabs",
  containers: [
    {
      type: "tabs",
      validate: (params) => params.trim().match(TABS_INFO),
      render(tokens, idx, _options, env) {
        const opening = tokens[idx];
        if (opening.nesting === -1) {
          const view = Boolean(tokens[idx].meta?.tabsView);
          return `${TABS_CLOSING}${view ? "</tabbed-view>" : ""}\n`;
        }

        const options = parseTabsOptions(opening.info);
        const buttons: string[] = [];
        const tabPrefix =
          typeof env.tabIdPrefix === "string" && env.tabIdPrefix
            ? env.tabIdPrefix
            : "content";
        const idPrefix = `${tabPrefix}-tabs-${idx}`;
        const sectionIds: string[] = [];
        let closingToken: MarkdownToken | null = null;

        for (let cursor = idx + 1; cursor < tokens.length; cursor++) {
          const token = tokens[cursor];
          if (
            token.type === "container_tabs_close" &&
            token.level === opening.level
          ) {
            closingToken = token;
            break;
          }
          if (
            token.type !== "container_tab-item_open" ||
            token.level !== opening.level + 1
          )
            continue;

          const info = parseTabItemInfo(token.info);
          if (!info) continue;
          const tabIndex = buttons.length;
          const selected = tabIndex === 0;
          const sectionId = options.view
            ? uniqueSectionId(env, resolveTabSectionId(info.id, info.title))
            : undefined;
          if (sectionId) sectionIds.push(sectionId);

          const meta: TabItemMeta = {
            id: `${idPrefix}-${tabIndex}`,
            selected,
            view: options.view,
            lazy: options.view && options.lazy,
            sectionId,
            external: safeExternalTabUrl(info.external),
            title: info.title,
          };
          token.meta = { ...token.meta, contentTab: meta };

          for (let close = cursor + 1; close < tokens.length; close++) {
            const candidate = tokens[close];
            if (
              candidate.type === "container_tab-item_close" &&
              candidate.level === token.level &&
              candidate.nesting === -1
            ) {
              candidate.meta = { ...candidate.meta, contentTab: meta };
              break;
            }
          }

          buttons.push(renderTabButton(info.title, meta.id, selected));
        }

        if (closingToken)
          closingToken.meta = { ...closingToken.meta, tabsView: options.view };

        if (!options.view) return `${renderTabsOpening(buttons)}\n`;

        const defaultTab =
          options.defaultTab && sectionIds.includes(options.defaultTab)
            ? options.defaultTab
            : sectionIds[0] || "";
        return `<tabbed-view data-default-tab="${escapeHtmlAttr(defaultTab)}">${renderTabsOpening(buttons)}\n`;
      },
    },
    {
      type: "tab-item",
      validate: (params) => params.trim().match(TAB_ITEM_INFO),
      render(tokens, idx) {
        const token = tokens[idx];
        const meta: TabItemMeta | undefined = token.meta?.contentTab;
        if (token.nesting === -1) {
          if (!meta?.view) return "</div>\n";
          if (meta.lazy) {
            return `</template><div data-tabbed-view-mount></div>${renderLazyFallback(meta)}</section></div>\n`;
          }
          return "</section></div>\n";
        }

        if (!meta) return '<div class="tab-content">\n';
        const panel = renderPanelOpening(meta.id, meta.selected);
        if (!meta.view) return `${panel}\n`;

        const sectionAttrs = meta.lazy
          ? ` data-title="${escapeHtmlAttr(meta.title)}"${meta.external ? ` data-external="${escapeHtmlAttr(meta.external)}"` : ""}`
          : "";
        const section = `<section class="tabbed-view-panel" id="${escapeHtmlAttr(meta.sectionId || "")}"${sectionAttrs}>`;
        return meta.lazy
          ? `${panel}${section}<template>\n`
          : `${panel}${section}\n`;
      },
    },
  ],
  webComponents: [{ tagName: "content-tabs", scriptKey: "content-tabs" }],
  clientScripts: [
    {
      key: "content-tabs",
      fileName: "content-tabs",
      sourcePath: "content/content-tabs.ts",
    },
  ],
  hooks: {
    beforeEmitPageMarkdown(_route, markdown) {
      return renderTabbedViewMarkdown(markdown);
    },
  },
};
