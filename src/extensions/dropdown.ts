import type { Plugin } from "./plugin.js";
import { escapeHtmlAttr, escapeHtmlText } from "../utils/seo.js";

/** Optional labelled groups for any site-dropdown; content is rendered HTML. */
export function renderDropdownGroup(subtitle: string, content: string): string {
  if (!content) return "";
  return `<div class="nav-dropdown-group" role="group" aria-label="${escapeHtmlAttr(subtitle)}"><div class="nav-dropdown-subtitle" aria-hidden="true">${escapeHtmlText(subtitle)}</div>${content}</div>`;
}

/** The caller provides rendered menu HTML; the trigger label is always plain text. */
export function renderDropdown(
  label: string,
  content: string,
  options: { triggerClass?: string; active?: boolean; chevron?: boolean; listIcon?: boolean } = {}
): string {
  const attributes = [`label="${escapeHtmlAttr(label)}"`];
  if (options.triggerClass) attributes.push(`trigger-class="${escapeHtmlAttr(options.triggerClass)}"`);
  if (options.active) attributes.push("active");
  if (options.chevron) attributes.push("chevron");
  if (options.listIcon) attributes.push("list-icon");
  return `<site-dropdown ${attributes.join(" ")}>${content}</site-dropdown>`;
}

export const dropdownPlugin: Plugin = {
  name: "site-dropdown",
  webComponents: [{ tagName: "site-dropdown", scriptKey: "site-dropdown" }],
  clientScripts: [{ key: "site-dropdown", fileName: "site-dropdown", sourcePath: "ui/site-dropdown.js" }],
};
