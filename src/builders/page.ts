import { join, dirname } from "path";
import { ensureDir, writeFileContent } from "../utils/fs.js";
import { renderMarkdown } from "../utils/markdown.js";
import { renderTemplate } from "../utils/template.js";
import { addSidenoteConnector } from "../extensions/sidenotes.js";
import { hasMathHtml, mathStylesheet } from "../extensions/math.js";
import {
  renderPage,
  applyHooks,
  applyAfterHooks,
  markdownAlternateLink,
} from "../utils/page-render.js";
import {
  injectWebComponentScripts,
  type BuildHooks,
} from "../extensions/plugin.js";
import type { AssetManifest, FrontMatter } from "../types.js";
import {
  buildMetaDescription,
  escapeHtmlText,
  generateKeywords,
} from "../utils/seo.js";
import config from "../config.js";
import { generateIssoCommentsHTML } from "../extensions/comments.js";
import { renderPageActions } from "../extensions/post-actions.js";

function buildPageOutput(
  baseLayout: string,
  route: string,
  title: string,
  description: string,
  renderedContent: string,
  options: {
    assets: AssetManifest;
    scripts?: string;
    tags?: string[];
    robotsMeta?: string;
    ogImageUrl?: string;
    year?: number;
    isArticle?: boolean;
    date?: string;
    updated?: string;
    headLinks?: string;
  },
): string {
  const pageTitle =
    route === "/" ? config.site.title : `${title} / ${config.site.title}`;

  return renderPage(baseLayout, {
    route,
    title: pageTitle,
    description,
    content: renderedContent,
    stylesheetHref: options.assets.stylesheetHref,
    commentsStylesheetHref: options.assets.commentsStylesheetHref,
    pagesStylesheetHref: options.assets.pagesStylesheetHref,
    fontStylesheetHref: options.assets.fontStylesheetHref,
    scripts: options.scripts || "",
    keywords: generateKeywords(options.tags),
    robotsMeta: options.robotsMeta,
    ogTags: {
      title: pageTitle,
      description,
      url: `${config.site.url}${route}`,
      type: options.isArticle ? "article" : "website",
      siteName: config.site.title,
      ogImageUrl: options.ogImageUrl,
      ogImageWidth: config.site.ogImageWidth,
      ogImageHeight: config.site.ogImageHeight,
      ogImageAlt: config.site.ogImageAlt,
      tags: options.tags,
      publishedTime: options.date,
      modifiedTime: options.updated,
      authorName: config.site.author,
    },
    jsonLd: {
      type: options.isArticle ? "BlogPosting" : "WebPage",
      title,
      description,
      url: `${config.site.url}${route}`,
      date: options.date,
      dateModified: options.updated,
      tags: options.tags,
    },
    breadcrumbs:
      route === "/"
        ? [{ name: config.site.title, url: config.site.url }]
        : [
            { name: config.site.title, url: config.site.url },
            { name: title, url: `${config.site.url}${route}` },
          ],
    year: options.year,
    headLinks: options.headLinks,
  });
}

export async function buildPage(
  route: string,
  filePath: string,
  baseLayout: string,
  contentLayout: string,
  assets: AssetManifest,
  year?: number,
  ogImageUrl?: string,
  hooks?: BuildHooks,
  robotsMeta?: string,
): Promise<void> {
  let { frontmatter, html } = await renderMarkdown(filePath);

  const hookResult = await applyHooks(
    hooks,
    "page",
    route,
    frontmatter as Record<string, unknown>,
    html,
  );
  frontmatter = hookResult.frontmatter as FrontMatter;
  html = hookResult.html;
  const title = frontmatter.title || "Untitled";

  html = addSidenoteConnector(html);
  const commentsEnabled = config.isso.enabled && frontmatter.comment === true;
  const markdownPath = Object.hasOwn(config.routes, route)
    ? route === "/"
      ? "/index.md"
      : `${route}.md`
    : null;
  // Components inside lazy <template>s connect only after a tab is opened, so
  // they should not trigger API preconnect on initial page load.
  const visibleHtml = html.replace(
    /<template\b[^>]*>[\s\S]*?<\/template>/gi,
    "",
  );
  const usesApi =
    route === "/" ||
    commentsEnabled ||
    /<(?:vps-page|memos-feed|status-page|track-page|dev-page|smokeping-page|now-playing-card|recent-tracks)\b/.test(
      visibleHtml,
    );
  const headLinks = [
    markdownPath ? markdownAlternateLink(markdownPath) : "",
    hasMathHtml(html) ? mathStylesheet(assets.katexStylesheetHref) : "",
    usesApi ? '<link rel="preconnect" href="https://api.gy.run" />' : "",
  ]
    .filter(Boolean)
    .join("\n    ");
  const actions =
    route === "/404"
      ? ""
      : renderPageActions({
          pagePath: route,
          markdownPath: markdownPath || undefined,
          commentHref: commentsEnabled ? "#post-comments-title" : undefined,
        });
  // Tabbed pages align Actions with the tab bar instead of reserving a row above it.
  let actionsOutsideContent = actions;
  let pageHtml = html;
  const tabbedContainer =
    actions && html.trimStart().startsWith("<tabbed-view")
      ? '<div class="tabs-container">'
      : "";
  if (tabbedContainer && pageHtml.includes(tabbedContainer)) {
    pageHtml = pageHtml.replace(
      tabbedContainer,
      `${tabbedContainer}${actions}`,
    );
    actionsOutsideContent = "";
  }
  const contentData = {
    title: escapeHtmlText(title),
    content:
      pageHtml +
      (commentsEnabled ? generateIssoCommentsHTML(route, title) : ""),
    actions: actionsOutsideContent,
  };
  const renderedContent = renderTemplate(contentLayout, contentData);

  const description = buildMetaDescription({
    title,
    primary:
      (frontmatter.summary as string) ||
      (frontmatter.excerpt as string) ||
      (frontmatter.description as string),
    fallbackHtml: html,
    siteDescription: config.site.description,
  });

  let output = buildPageOutput(
    baseLayout,
    route,
    title as string,
    description,
    renderedContent,
    {
      assets,
      tags: frontmatter.tags as string[],
      robotsMeta,
      ogImageUrl,
      year,
      headLinks,
    },
  );

  output = await applyAfterHooks(hooks, "page", route, output);
  output = injectWebComponentScripts(output, assets);

  let outputPath: string;
  if (route === "/") {
    outputPath = join(config.dirs.dist, "index.html");
  } else {
    outputPath = join(config.dirs.dist, route.slice(1), "index.html");
    await ensureDir(dirname(outputPath));
  }

  await writeFileContent(outputPath, output);
}
