import { renderTemplate, renderNav } from "./template.js";
import {
  escapeHtmlAttr,
  escapeHtmlText,
  generateOgTags,
  generateJsonLd,
} from "./seo.js";
import type { OgTagsOptions, JsonLdOptions } from "./seo.js";
import { cleanBaseUrl } from "./url.js";
import type { BuildHooks } from "../extensions/plugin.js";
import type { RenderedContent } from "../types.js";
import config from "../config.js";
import { externalLinksNewTab } from "./html.js";

export type JsonLdInput = Omit<
  JsonLdOptions,
  "siteName" | "authorName" | "siteUrl"
>;

export function markdownAlternateLink(path: string): string {
  if (!config.llms?.enabled) return "";
  return `<link rel="alternate" type="text/markdown" href="${escapeHtmlAttr(path)}" />`;
}

export interface RenderPageOptions {
  route: string;
  title: string;
  description: string;
  content: string;
  stylesheetHref: string;
  commentsStylesheetHref?: string;
  pagesStylesheetHref?: string;
  fontStylesheetHref: string;
  scripts?: string;
  keywords?: string;
  ogTags: OgTagsOptions;
  jsonLd: JsonLdInput;
  year?: number;
  hooks?: BuildHooks;
  hookType?: "page" | "post";
  hookSlug?: string;
  robotsMeta?: string;
  breadcrumbs?: { name: string; url: string }[];
  headLinks?: string;
}

export function renderPage(
  baseLayout: string,
  options: RenderPageOptions,
): string {
  const {
    route,
    title,
    description,
    content,
    stylesheetHref,
    commentsStylesheetHref,
    pagesStylesheetHref,
    fontStylesheetHref,
    scripts = "",
    keywords = "",
    ogTags,
    jsonLd,
    year,
    robotsMeta = "",
    breadcrumbs,
    headLinks = "",
  } = options;

  const fullTitle = title;
  const pageUrl = `${config.site.url}${route}`;
  const ogImageBase = config.site.ogImage
    ? cleanBaseUrl(config.cdn || config.site.url) + config.site.ogImage
    : undefined;

  let analytics = "";
  if (config.umami.enabled && config.umami.scriptUrl) {
    const scriptUrl = JSON.stringify(config.umami.scriptUrl).replaceAll(
      "<",
      "\\u003c",
    );
    const websiteId = JSON.stringify(config.umami.websiteId).replaceAll(
      "<",
      "\\u003c",
    );
    const allowedOrigin = JSON.stringify(config.umami.allowedOrigin).replaceAll(
      "<",
      "\\u003c",
    );
    const domains = JSON.stringify(
      new URL(config.umami.allowedOrigin).hostname,
    ).replaceAll("<", "\\u003c");
    const recorderUrl = JSON.stringify(
      config.umami.recorderScriptUrl,
    ).replaceAll("<", "\\u003c");
    const release = JSON.stringify(config.umami.release).replaceAll(
      "<",
      "\\u003c",
    );
    analytics = `<script>
  (() => {
    if (window.location.origin !== ${allowedOrigin}) return;
    const loadAnalytics = () => {
      const script = document.createElement("script");
      script.src = ${scriptUrl};
      script.dataset.websiteId = ${websiteId};
      script.dataset.domains = ${domains};
      ${config.umami.errorTracking ? 'script.dataset.errors = "true";' : ""}
      ${config.umami.performance ? 'script.dataset.performance = "true";' : ""}
      ${config.umami.errorTracking && config.umami.release ? `script.dataset.release = ${release};` : ""}
      ${
        config.umami.recorderScriptUrl
          ? `script.addEventListener("load", () => {
        const recorder = document.createElement("script");
        recorder.src = ${recorderUrl};
        recorder.dataset.websiteId = ${websiteId};
        recorder.async = true;
        document.head.appendChild(recorder);
      }, { once: true });`
          : ""
      }
      script.async = true;
      document.head.appendChild(script);
    };

    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(loadAnalytics, { timeout: 2000 });
    } else {
      window.setTimeout(loadAnalytics, 2000);
    }
  })();
</script>`;
  }

  const stylesheetHrefs = [stylesheetHref];
  if (
    commentsStylesheetHref &&
    /<isso-comments\b|class=["'][^"']*\bpost-comments\b/i.test(content)
  ) {
    stylesheetHrefs.push(commentsStylesheetHref);
  }
  if (
    pagesStylesheetHref &&
    /<(?:memos-feed|vps-page|status-page|smokeping-page|track-page|dev-page)\b/i.test(
      content,
    )
  ) {
    stylesheetHrefs.push(pagesStylesheetHref);
  }
  const stylesheetLinks = stylesheetHrefs
    .map((href) => `<link rel="stylesheet" href="${escapeHtmlAttr(href)}" />`)
    .join("\n    ");

  const baseData = {
    title: escapeHtmlText(fullTitle),
    siteTitle: config.site.title,
    description: escapeHtmlAttr(description),
    author: escapeHtmlAttr(config.site.author),
    year: (year || new Date().getFullYear()).toString(),
    content,
    css: stylesheetLinks,
    fontStylesheet: fontStylesheetHref,
    nav: renderNav(config.nav, route),
    scripts,
    analytics,
    footerLlms: config.llms?.enabled
      ? ' | <a href="/llms.txt">llms.txt</a>'
      : "",
    canonicalUrl: escapeHtmlAttr(pageUrl),
    keywords,
    robotsMeta,
    ogTags: generateOgTags({
      ...ogTags,
      ogImageUrl: ogTags.ogImageUrl || ogImageBase,
      ogImageWidth: ogTags.ogImageWidth || config.site.ogImageWidth,
      ogImageHeight: ogTags.ogImageHeight || config.site.ogImageHeight,
      ogImageAlt: ogTags.ogImageAlt || config.site.ogImageAlt,
    }),
    jsonLd: generateJsonLd({
      ...jsonLd,
      image: jsonLd.image || ogTags.ogImageUrl || ogImageBase,
      siteName: config.site.title,
      authorName: config.site.author,
      siteUrl: config.site.url,
      breadcrumbs,
    }),
    headLinks,
  };

  return externalLinksNewTab(
    renderTemplate(baseLayout, baseData),
    config.site.url,
  );
}

type HookType = "page" | "post";

interface HookContent {
  frontmatter: Record<string, unknown>;
  html: string;
}

export async function applyHooks(
  hooks: BuildHooks | undefined,
  type: HookType,
  slug: string,
  frontmatter: Record<string, unknown>,
  html: string,
): Promise<HookContent> {
  if (!hooks) return { frontmatter, html };

  const hookFn =
    type === "page" ? hooks.beforeRenderPage : hooks.beforeRenderPost;
  if (!hookFn) return { frontmatter, html };

  const content: RenderedContent = {
    frontmatter: frontmatter as RenderedContent["frontmatter"],
    html,
  };
  const result = await hookFn(slug, content);
  return {
    frontmatter: result.frontmatter as Record<string, unknown>,
    html: result.html,
  };
}

export async function applyAfterHooks(
  hooks: BuildHooks | undefined,
  type: HookType,
  slug: string,
  html: string,
): Promise<string> {
  if (!hooks) return html;

  const hookFn =
    type === "page" ? hooks.afterRenderPage : hooks.afterRenderPost;
  if (!hookFn) return html;

  return hookFn(slug, html);
}
