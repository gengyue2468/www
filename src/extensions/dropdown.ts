import type { Plugin } from "./plugin.js";
import { escapeHtmlAttr, escapeHtmlText } from "../utils/seo.js";
import icons from "./dropdown-icons.json";

/** Optional labelled groups for any site-dropdown; content is rendered HTML. */
export function renderDropdownGroup(subtitle: string, content: string): string {
  if (!content) return "";
  return `<div class="nav-dropdown-group" role="group" aria-label="${escapeHtmlAttr(subtitle)}"><div class="nav-dropdown-subtitle" aria-hidden="true">${escapeHtmlText(subtitle)}</div>${content}</div>`;
}

/** The caller provides rendered menu HTML; the trigger label is always plain text. */
export function renderDropdown(
  label: string,
  content: string,
  options: {
    triggerClass?: string;
    active?: boolean;
    chevron?: boolean;
    listIcon?: boolean;
    iconOnly?: boolean;
  } = {},
): string {
  const attributes = [`label="${escapeHtmlAttr(label)}"`];
  if (options.triggerClass)
    attributes.push(`trigger-class="${escapeHtmlAttr(options.triggerClass)}"`);
  if (options.active) attributes.push("active");
  if (options.chevron) attributes.push("chevron");
  if (options.listIcon) attributes.push("list-icon");
  if (options.iconOnly) attributes.push("icon-only");
  const classes = [
    "nav-menu-label",
    options.triggerClass,
    options.active ? "active" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const accessible = options.iconOnly
    ? ` aria-label="${escapeHtmlAttr(label)}" title="${escapeHtmlAttr(label)}"`
    : "";
  const icon = options.listIcon
    ? icons.list
    : options.chevron
      ? icons.chevron
      : "";
  const trigger = `<summary class="${escapeHtmlAttr(classes)}"${accessible}><span data-dropdown-label${options.iconOnly ? " hidden" : ""}>${escapeHtmlText(label)}</span>${icon}</summary>`;
  return `<site-dropdown data-prerendered ${attributes.join(" ")}><details class="nav-dropdown">${trigger}<div class="nav-dropdown-menu">${content}</div></details></site-dropdown>`;
}

export const dropdownPlugin: Plugin = {
  name: "site-dropdown",
  webComponents: [{ tagName: "site-dropdown", scriptKey: "site-dropdown" }],
  clientScripts: [
    {
      key: "site-dropdown",
      fileName: "site-dropdown",
      sourcePath: "ui/dropdown.ts",
    },
  ],
};
