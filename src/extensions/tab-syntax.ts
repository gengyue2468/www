// Parsing and Markdown-to-LLM helpers for the `tabs` / `tab-item` container syntax.
// HTML rendering lives in content-tabs.ts so this module stays easy to test and reuse.

export interface TabItemInfo {
  title: string;
  id?: string;
  external?: string;
}

export interface TabsOptions {
  view: boolean;
  lazy: boolean;
  defaultTab?: string;
}

export const TABS_INFO =
  /^tabs(?:\s+(?:view|lazy|default=[A-Za-z0-9_-]+))*\s*$/;
export const TAB_ITEM_INFO = /^tab-item\s+(.+?)(?:\s+\{([^}]*)\})?\s*$/;

export function parseTabsOptions(info: string): TabsOptions {
  const tokens = info.trim().split(/\s+/).slice(1);
  const options: TabsOptions = { view: false, lazy: false };
  for (const token of tokens) {
    if (token === "view") options.view = true;
    else if (token === "lazy") options.lazy = true;
    else if (token.startsWith("default="))
      options.defaultTab = token.slice("default=".length);
  }
  return options;
}

function parseTabItemAttrs(raw: string): { id?: string; external?: string } {
  const attrs: { id?: string; external?: string } = {};
  const pattern =
    /#([A-Za-z0-9_-]+)|([A-Za-z][\w-]*)(?:=(?:"([^"]*)"|'([^']*)'|([^\s]+)))?/g;
  for (const match of raw.matchAll(pattern)) {
    if (match[1]) {
      attrs.id = match[1];
      continue;
    }
    const key = match[2];
    const value = match[3] ?? match[4] ?? match[5];
    if (!value) continue;
    if (key === "id") attrs.id = value;
    if (key === "external") attrs.external = value;
  }
  return attrs;
}

export function parseTabItemInfo(info: string): TabItemInfo | null {
  const match = info.trim().match(TAB_ITEM_INFO);
  const title = match?.[1]?.trim();
  if (!match || !title) return null;
  return { title, ...parseTabItemAttrs(match[2] || "") };
}

function slugifyTitle(value: string): string {
  const normalized = value.normalize("NFKC").trim();
  const slug = normalized
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return slug || "section";
}

export function resolveTabSectionId(
  explicitId: string | undefined,
  title: string,
): string {
  const raw = (explicitId || title).trim();
  return /^[A-Za-z0-9_-]+$/.test(raw) ? raw : slugifyTitle(raw);
}

export function safeExternalTabUrl(
  value: string | undefined,
): string | undefined {
  if (!value || !/^https?:\/\//i.test(value)) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? value
      : undefined;
  } catch {
    return undefined;
  }
}

import {
  isFenceClosing,
  parseFenceOpening,
  type MarkdownFence,
} from "../utils/markdown-scan.js";

/**
 * Turn a page's `tabs view` Markdown into plain `##` sections for LLMs.
 * Fenced code blocks are left untouched, and plain content tabs are preserved.
 */
export function renderTabbedViewMarkdown(markdown: string): string {
  const lines = markdown.split(/\r?\n/);
  const output: string[] = [];
  const colonCount = (line: string): number =>
    line.match(/^:+/)?.[0].length || 0;
  const closingFenceLine = (line: string, minimum: number): boolean => {
    const count = colonCount(line);
    return count >= minimum && line.slice(count).trim() === "";
  };
  const openingTabs = (
    line: string,
  ): { markers: number; options: TabsOptions } | null => {
    const match = line.match(/^(:{3,})\s+(.+)$/);
    if (!match || !TABS_INFO.test(match[2])) return null;
    return { markers: match[1].length, options: parseTabsOptions(match[2]) };
  };
  const openingItem = (
    line: string,
  ): { markers: number; info: TabItemInfo } | null => {
    const match = line.match(/^(:{3,})\s+(.+)$/);
    const info = match ? parseTabItemInfo(match[2]) : null;
    if (!match || !info) return null;
    return { markers: match[1].length, info };
  };

  let cursor = 0;
  let outerFence: MarkdownFence | null = null;
  while (cursor < lines.length) {
    const line = lines[cursor];
    if (outerFence) {
      output.push(line);
      if (isFenceClosing(line, outerFence)) outerFence = null;
      cursor++;
      continue;
    }

    const fence = parseFenceOpening(line);
    if (fence) {
      output.push(line);
      outerFence = fence;
      cursor++;
      continue;
    }

    const tabs = openingTabs(line);
    if (!tabs || !tabs.options.view) {
      output.push(line);
      cursor++;
      continue;
    }

    cursor++;
    const sections: Array<{ title: string; body: string }> = [];
    while (
      cursor < lines.length &&
      !closingFenceLine(lines[cursor], tabs.markers)
    ) {
      const itemLine = lines[cursor];
      const itemFence = parseFenceOpening(itemLine);
      if (itemFence) {
        cursor++;
        while (cursor < lines.length) {
          if (isFenceClosing(lines[cursor], itemFence)) {
            cursor++;
            break;
          }
          cursor++;
        }
        continue;
      }

      const item = openingItem(itemLine);
      if (!item || item.markers >= tabs.markers) {
        cursor++;
        continue;
      }

      cursor++;
      const body: string[] = [];
      let bodyFence: MarkdownFence | null = null;
      while (cursor < lines.length) {
        const bodyLine = lines[cursor];
        if (bodyFence) {
          body.push(bodyLine);
          if (isFenceClosing(bodyLine, bodyFence)) bodyFence = null;
          cursor++;
          continue;
        }
        const nextFence = parseFenceOpening(bodyLine);
        if (nextFence) {
          body.push(bodyLine);
          bodyFence = nextFence;
          cursor++;
          continue;
        }
        if (closingFenceLine(bodyLine, item.markers)) break;
        body.push(bodyLine);
        cursor++;
      }
      if (cursor < lines.length) cursor++;
      sections.push({ title: item.info.title, body: body.join("\n").trim() });
    }
    if (cursor < lines.length) cursor++;
    output.push(
      sections
        .map((section) => `## ${section.title}\n\n${section.body}`)
        .join("\n\n"),
    );
  }

  return output.join("\n");
}
