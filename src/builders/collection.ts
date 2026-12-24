import { join, dirname, extname, basename, resolve } from "path";
import { readdir } from "fs/promises";
import type { Dirent } from "fs";
import { ensureDir, writeFileContent } from "../utils/fs.js";
import { renderMarkdown } from "../utils/markdown.js";
import { renderTemplate } from "../utils/template.js";
import { formatDate } from "../utils/date.js";
import { addSidenoteConnector } from "../extensions/sidenotes.js";
import { generateIssoCommentsHTML } from "../extensions/comments.js";
import { hasMathHtml, mathStylesheet } from "../extensions/math.js";
import { renderPage, applyHooks, applyAfterHooks, markdownAlternateLink } from "../utils/page-render.js";
import { injectWebComponentScripts, type BuildHooks } from "../extensions/plugin.js";
import { buildMetaDescription, escapeHtmlAttr, escapeHtmlText, generateKeywords } from "../utils/seo.js";
import { assertSafePathSegment, joinUrlPath } from "../utils/url.js";
import { renderDropdown } from "../extensions/dropdown.js";
import { buildTagIndex, getTagDefinition, sortPostsByDate, validatePostTags, type TagGroup } from "../utils/tags.js";
import type { TagName } from "../taxonomy.js";
import { AppError, ErrorCode, isENOENT, errorReporter } from "../utils/errors.js";
import config from "../config.js";
import type { AssetManifest, CollectionConfig, CollectionOutput, Post } from "../types.js";
import { generateTableOfContents } from "../utils/markdown.js";
import { applyPageFontSubset } from "../utils/fonts.js";

interface PostWithContent extends Post {
  html: string;
  filePath: string;
  frontmatter: Record<string, unknown>;
}

function postPath(urlPrefix: string, slug: string): string {
  return joinUrlPath(urlPrefix, slug);
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function getCollectionDefaults(coll: CollectionConfig) {
  const urlPrefix = coll.urlPrefix || coll.name;
  assertSafePathSegment(urlPrefix, `Collection URL prefix '${coll.name}'`);
  return {
    srcDir: resolve(config.rootDir, coll.srcDir || `./content/${coll.name}`),
    urlPrefix,
    layouts: {
      index: coll.layouts?.index || `${coll.name}-index`,
      post: coll.layouts?.post || `${coll.name}-post`,
      tags: coll.layouts?.tags || "tags",
    },
  };
}

function generateTagsHTML(tags: readonly TagGroup<Post>[], urlPrefix: string): string {
  const parts: string[] = ['<div class="tags-list">'];
  for (const { name, slug, count } of tags) {
    const size = Math.min(3, Math.max(1, Math.ceil(count / 2)));
    parts.push(`<a href="${joinUrlPath(urlPrefix, "tag", slug)}" class="tag tag-size-${size}" data-count="${count}">#${escapeHtmlText(name)} <span class="tag-count">(${count})</span></a>`);
  }
  parts.push("</div>");
  return parts.join("");
}

function generatePostTagsHTML(tags: readonly TagName[], urlPrefix: string): string {
  if (!tags || tags.length === 0) return "";
  const parts: string[] = ['<div class="post-tags">'];
  for (const tag of tags) {
    const { slug } = getTagDefinition(tag);
    parts.push(`<a href="${joinUrlPath(urlPrefix, "tag", slug)}" class="tag">#${escapeHtmlText(tag)}</a>`);
  }
  parts.push("</div>");
  return parts.join("");
}

function generatePostNavigationHTML(prevPost: PostWithContent | null, nextPost: PostWithContent | null, urlPrefix: string): string {
  if (!prevPost && !nextPost) return "";
  const previous = prevPost
    ? `<a class="post-nav-link post-nav-previous" href="${postPath(urlPrefix, prevPost.slug)}"><span>上一篇</span><strong>${escapeHtmlText(prevPost.title)}</strong></a>`
    : `<span class="post-nav-link post-nav-empty" aria-hidden="true"></span>`;
  const next = nextPost
    ? `<a class="post-nav-link post-nav-next" href="${postPath(urlPrefix, nextPost.slug)}"><span>下一篇</span><strong>${escapeHtmlText(nextPost.title)}</strong></a>`
    : `<span class="post-nav-link post-nav-empty" aria-hidden="true"></span>`;
  return `<nav class="post-nav" aria-label="文章导航">${previous}${next}</nav>`;
}

function generatePostActionsHTML(markdownPath: string, pagePath: string, commentHref?: string): string {
  const markdownUrl = `${config.site.url}${markdownPath}`;
  const pageUrl = `${config.site.url}${pagePath}`;
  const prompt = `Please read this article and summarize its key points: ${markdownUrl}`;
  const link = (label: string, href: string, attributes = "") =>
    `<a href="${escapeHtmlAttr(href)}"${attributes}>${escapeHtmlText(label)}</a>`;
  const external = ' target="_blank" rel="noopener noreferrer"';

  const menu = `
      ${link("View Markdown", markdownPath)}
      ${link("Copy Markdown", markdownPath, ' data-copy-markdown data-dropdown-keep-open rel="nofollow"')}
      ${link("Copy URL", pageUrl, ' data-copy-url data-dropdown-keep-open rel="nofollow"')}
      ${link("Ask ChatGPT", `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`, external)}
      ${link("Ask Claude", `https://claude.ai/new?q=${encodeURIComponent(prompt)}`, external)}
      ${link("Ask Gemini", `https://gemini.google.com/app?prompt=${encodeURIComponent(prompt)}`, external)}
      ${link("Ask Grok", `https://grok.com/?q=${encodeURIComponent(prompt)}`, external)}
      ${link("Ask DeepSeek", `https://chat.deepseek.com/?q=${encodeURIComponent(prompt)}`, external)}
      ${commentHref ? link("Comment this post", commentHref) : ""}`;
  return `<post-actions class="post-actions">${renderDropdown("Actions", menu, { triggerClass: "post-actions-button" })}</post-actions>`;
}

function generatePostsListHTML(posts: Post[], urlPrefix: string): string {
  if (posts.length === 0) return "<p>No posts found.</p>";

  const postsByYear: Record<string, Post[]> = {};
  for (const post of posts) {
    const year = post.date ? post.date.slice(0, 4) : "";
    (postsByYear[year] ??= []).push(post);
  }

  const years = Object.keys(postsByYear).sort((a, b) => {
    if (a === "") return 1;
    if (b === "") return -1;
    return parseInt(b) - parseInt(a);
  });

  const parts: string[] = [];
  for (const year of years) {
    const yearPosts = postsByYear[year];
    if (year) parts.push(`<h3>${year}</h3>`);
    parts.push('<ul class="posts-list">');
    for (const post of yearPosts) {
      parts.push(`<li class="post-item">`);
      parts.push(`<a href="${postPath(urlPrefix, post.slug)}">${escapeHtmlText(post.title)}</a>`);
      if (post.date) {
        parts.push(` <span class="post-date-inline">${formatDate(post.date)}</span>`);
      }
      parts.push("</li>");
    }
    parts.push("</ul>");
  }
  return parts.join("");
}

async function loadPostsFromDir(
  srcDir: string
): Promise<PostWithContent[]> {
  const posts: PostWithContent[] = [];

  let files: Dirent[];
  try {
    files = await readdir(srcDir, { withFileTypes: true });
  } catch (err) {
    if (isENOENT(err)) {
      throw new AppError(`Content directory not found: ${srcDir}`, ErrorCode.FILE_NOT_FOUND, { dir: srcDir });
    }
    throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, { dir: srcDir });
  }

  const mdFiles = files.filter(file => {
    if (file.isSymbolicLink()) {
      throw new AppError(`Symbolic links are not allowed in content directories: ${join(srcDir, file.name)}`, ErrorCode.FILE_READ_ERROR, { dir: srcDir, file: file.name });
    }
    return file.isFile() && extname(file.name) === ".md";
  });

  const postPromises = mdFiles.map(async (fileEntry) => {
    const file = fileEntry.name;
    const filePath = join(srcDir, file);
    const slug = basename(file, ".md");
    try {
      assertSafePathSegment(slug, `Post slug '${slug}'`);
    } catch (err) {
      throw new AppError((err as Error).message, ErrorCode.CONFIG_ERROR, { filePath, slug });
    }
    const { frontmatter, html } = await renderMarkdown(filePath);

    return {
      slug,
      title: (frontmatter.title as string) || slug,
      date: (frontmatter.date as string) || "",
      updated: (frontmatter.updated as string) || "",
      excerpt: (frontmatter.excerpt as string) || "",
      summary: (frontmatter.summary as string) || "",
      tags: validatePostTags(frontmatter.tags, filePath),
      html,
      filePath,
      frontmatter,
    };
  });

  const results = await Promise.all(postPromises);
  posts.push(...results);

  return sortPostsByDate(posts);
}

function buildCollectionEditorialHTML(mainHtml: string, tagsHtml: string): string {
  return `<div class="ui-editorial"><div class="ui-editorial-main collection-main">${mainHtml}</div><aside class="ui-editorial-aside ui-editorial-aside--sticky collection-tags-aside" aria-label="Tags"><h2 class="collection-tags-heading">Tags</h2>${tagsHtml}</aside></div>`;
}

async function buildCollectionIndex(
  posts: Post[],
  coll: CollectionConfig,
  urlPrefix: string,
  baseLayout: string,
  indexLayout: string,
  assets: AssetManifest,
  year?: number
): Promise<string> {
  const postsListHtml = posts.length > 0 ? generatePostsListHTML(posts, urlPrefix) : "<p>No posts yet.</p>";
  const tagsHtml = coll.tags ? generateTagsHTML(buildTagIndex(posts), urlPrefix) : "";
  const bodyHtml = coll.tags ? buildCollectionEditorialHTML(postsListHtml, tagsHtml) : postsListHtml;

  const contentData = { 
    title: capitalize(coll.name), 
    postsList: bodyHtml 
  };
  const renderedContent = renderTemplate(indexLayout, contentData);

  const indexTitle = `${capitalize(coll.name)} / ${config.site.title}`;
  const indexDescription = buildMetaDescription({
    title: coll.name,
    primary: coll.description || config.site.description,
    fallbackText: `Latest posts from ${config.site.title}`,
    siteDescription: config.site.description,
  });

  let output = renderPage(baseLayout, {
    route: `/${urlPrefix}`,
    title: indexTitle,
    description: indexDescription,
    content: renderedContent,
    stylesheetHref: assets.stylesheetHref,
    fontStylesheetHref: assets.fontStylesheetHref,
    ogTags: { 
      title: indexTitle, 
      description: indexDescription, 
      url: `${config.site.url}/${urlPrefix}`, 
      type: "website", 
      siteName: config.site.title 
    },
    jsonLd: { 
      type: "CollectionPage", 
      title: indexTitle, 
      description: indexDescription, 
      url: `${config.site.url}/${urlPrefix}`, 
      numberOfItems: posts.length 
    },
    breadcrumbs: [
      { name: config.site.title, url: config.site.url },
      { name: capitalize(coll.name), url: `${config.site.url}/${urlPrefix}` },
    ],
    year,
  });
  output = injectWebComponentScripts(output, assets);
  return applyPageFontSubset(output);
}

async function buildPostPages(
  posts: PostWithContent[],
  coll: CollectionConfig,
  urlPrefix: string,
  baseLayout: string,
  postLayout: string,
  assets: AssetManifest,
  year?: number,
  hooks?: BuildHooks
): Promise<void> {
  const buildPromises = posts.map(async (post, i) => {
    let { html, frontmatter } = post;
    let title = (frontmatter.title as string) || post.slug;

    const hookResult = await applyHooks(hooks, "post", post.slug, frontmatter, html);
    frontmatter = hookResult.frontmatter;
    html = hookResult.html;
    title = (frontmatter.title as string) || post.slug;
    html = addSidenoteConnector(html);
    const safeTitle = escapeHtmlText(title);

    post.frontmatter = frontmatter;
    post.html = html;
    post.title = title;
    post.date = (frontmatter.date as string) || "";
    post.updated = (frontmatter.updated as string) || undefined;
    post.excerpt = (frontmatter.excerpt as string) || "";
    post.summary = (frontmatter.summary as string) || "";
    post.tags = validatePostTags(frontmatter.tags, post.filePath);

    const formattedDate = formatDate(frontmatter.date as string);
    const prevPost = i > 0 ? posts[i - 1] : null;
    const nextPost = i < posts.length - 1 ? posts[i + 1] : null;

    const navHtml = generatePostNavigationHTML(prevPost, nextPost, urlPrefix);
    const tocHtml = generateTableOfContents(html);

    const commentsEnabled = config.isso.enabled && frontmatter.comment === true;
    const headLinkParts: string[] = [];
    if (commentsEnabled || /<(?:now-playing-card|recent-tracks)\b/.test(html)) headLinkParts.push('<link rel="preconnect" href="https://api.gy.run" />');
    if (prevPost) headLinkParts.push(`<link rel="prev" href="${postPath(urlPrefix, prevPost.slug)}" />`);
    if (nextPost) headLinkParts.push(`<link rel="next" href="${postPath(urlPrefix, nextPost.slug)}" />`);

    const markdownPath = `${postPath(urlPrefix, post.slug)}.md`;
    const markdownLink = markdownAlternateLink(markdownPath);
    if (markdownLink) headLinkParts.push(markdownLink);

    const postTagsHtml = coll.tags ? generatePostTagsHTML(post.tags, urlPrefix) : "";
    const dateClass = formattedDate ? "" : " hidden";
    const plainText = html.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
    const wordCount = `${plainText.length} 字`;
    const sourceMdLink = config.llms?.enabled
      ? generatePostActionsHTML(
          markdownPath,
          postPath(urlPrefix, post.slug),
          commentsEnabled ? "#post-comments-title" : undefined,
        )
      : "";
    const dateSeparator = formattedDate ? " / " : "";
    const contentData = {
      title: safeTitle,
      date: formattedDate,
      dateClass,
      dateSeparator,
      wordCount,
      content: html,
      toc: tocHtml,
      tags: postTagsHtml,
      navigation: navHtml,
      sourceMdLink,
      comments: commentsEnabled ? generateIssoCommentsHTML(postPath(urlPrefix, post.slug), title) : "",
    };
    const renderedContent = renderTemplate(postLayout, contentData);

    const description = buildMetaDescription({
      title,
      primary:
        (frontmatter.summary as string) ||
        (frontmatter.excerpt as string) ||
        (frontmatter.description as string),
      fallbackHtml: html,
      siteDescription: config.site.description,
    });

    if (hasMathHtml(html)) headLinkParts.push(mathStylesheet(assets.katexStylesheetHref));
    const headLinks = headLinkParts.join("\n    ");
    const postTags = post.tags;
    const fullTitle = `${title} / ${config.site.title}`;

    let output = renderPage(baseLayout, {
      route: postPath(urlPrefix, post.slug),
      title: fullTitle,
      description,
      content: renderedContent,
      stylesheetHref: assets.stylesheetHref,
      fontStylesheetHref: assets.fontStylesheetHref,
      keywords: generateKeywords(postTags),
      ogTags: {
        title: fullTitle,
        description,
        url: `${config.site.url}${postPath(urlPrefix, post.slug)}`,
        type: "article",
        siteName: config.site.title,
        tags: postTags,
        publishedTime: frontmatter.date as string,
        modifiedTime: (frontmatter.updated as string) || undefined,
        authorName: config.site.author,
      },
      jsonLd: {
        type: "BlogPosting",
        title,
        description,
        url: `${config.site.url}${postPath(urlPrefix, post.slug)}`,
        date: frontmatter.date as string,
        dateModified: (frontmatter.updated as string) || undefined,
        tags: postTags,
      },
      breadcrumbs: [
        { name: config.site.title, url: config.site.url },
        { name: capitalize(coll.name), url: `${config.site.url}/${urlPrefix}` },
        { name: title, url: `${config.site.url}${postPath(urlPrefix, post.slug)}` },
      ],
      year,
      headLinks,
    });

    output = await applyAfterHooks(hooks, "post", post.slug, output);
    output = injectWebComponentScripts(output, assets);
    output = await applyPageFontSubset(output);

    const outputPath = join(config.dirs.dist, urlPrefix, post.slug, "index.html");
    await ensureDir(dirname(outputPath));
    await writeFileContent(outputPath, output);

    console.log(`✓ Built /${urlPrefix}/${post.slug}`);
  });

  const results = await Promise.allSettled(buildPromises);
  for (const result of results) {
    if (result.status === "rejected") {
      errorReporter.report(
        AppError.fromError(result.reason, ErrorCode.BUILD_ERROR, {
          phase: "post-pages",
          collection: coll.name,
        })
      );
    }
  }
}

async function buildTagPages(
  posts: PostWithContent[],
  coll: CollectionConfig,
  urlPrefix: string,
  baseLayout: string,
  tagsLayout: string,
  assets: AssetManifest,
  year?: number
): Promise<void> {
  const tagIndex = buildTagIndex(posts);
  if (tagIndex.length === 0) return;
  const tagNavHtml = generateTagsHTML(tagIndex, urlPrefix);
  const tagPromises: Promise<void>[] = [];

  for (const { name: tag, slug, count, posts: taggedPosts } of tagIndex) {
    tagPromises.push((async () => {
      const postsListHtml = generatePostsListHTML(taggedPosts, urlPrefix);

      const contentData = {
        title: `Tag: #${escapeHtmlText(tag)}`,
        tagsList: "",
        postsList: buildCollectionEditorialHTML(postsListHtml, tagNavHtml),
      };
      const renderedContent = renderTemplate(tagsLayout, contentData);

      const tagPageTitle = `#${tag} / ${config.site.title}`;
      const tagDescription = buildMetaDescription({
        title: `#${tag}`,
        primary: `${capitalize(coll.name)} 里和 ${tag} 有关的记录。`,
        fallbackText: config.site.description,
        siteDescription: config.site.description,
      });

      let output = injectWebComponentScripts(renderPage(baseLayout, {
        route: `/${urlPrefix}/tag/${slug}`,
        title: tagPageTitle,
        description: tagDescription,
        content: renderedContent,
        stylesheetHref: assets.stylesheetHref,
        fontStylesheetHref: assets.fontStylesheetHref,
        keywords: generateKeywords([tag]),
        ogTags: {
          title: tagPageTitle,
          description: tagDescription,
          url: `${config.site.url}/${urlPrefix}/tag/${slug}`,
          type: "website",
          siteName: config.site.title,
          tags: [tag]
        },
        jsonLd: {
          type: "CollectionPage",
          title: tagPageTitle,
          description: tagDescription,
          url: `${config.site.url}/${urlPrefix}/tag/${slug}`,
          numberOfItems: count
        },
        breadcrumbs: [
          { name: config.site.title, url: config.site.url },
          { name: capitalize(coll.name), url: `${config.site.url}/${urlPrefix}` },
          { name: `#${tag}`, url: `${config.site.url}/${urlPrefix}/tag/${slug}` },
        ],
        year,
      }), assets);
      output = await applyPageFontSubset(output);

      const outputPath = join(config.dirs.dist, urlPrefix, "tag", slug, "index.html");
      await ensureDir(dirname(outputPath));
      await writeFileContent(outputPath, output);
      console.log(`✓ Built /${urlPrefix}/tag/${slug}`);
    })());
  }

  await Promise.all(tagPromises);

  const tagsCloudHtml = tagNavHtml;
  const uniqueTagCount = tagIndex.length;

  const contentData = {
    title: "All Tags",
    tagsList: "",
    postsList: `<div class="ui-editorial"><aside class="ui-editorial-aside collection-summary-aside" aria-label="Tag summary"><p>共 ${uniqueTagCount} 个标签，${posts.length} 篇文章</p></aside><div class="ui-editorial-main collection-main"><div class="tags-cloud">${tagsCloudHtml}</div></div></div>`,
  };
  const renderedContent = renderTemplate(tagsLayout, contentData);

  const tagsIndexTitle = `Tags / ${config.site.title}`;
  const tagsIndexDescription = buildMetaDescription({
    title: "Tags",
    primary: `${capitalize(coll.name)} 的标签，按话题翻翻。`,
    fallbackText: config.site.description,
    siteDescription: config.site.description,
  });

  let output = injectWebComponentScripts(renderPage(baseLayout, {
    route: `/${urlPrefix}/tag`,
    title: tagsIndexTitle,
    description: tagsIndexDescription,
    content: renderedContent,
    stylesheetHref: assets.stylesheetHref,
    fontStylesheetHref: assets.fontStylesheetHref,
    ogTags: {
      title: tagsIndexTitle,
      description: tagsIndexDescription,
      url: `${config.site.url}/${urlPrefix}/tag`,
      type: "website",
      siteName: config.site.title
    },
    jsonLd: {
      type: "CollectionPage",
      title: tagsIndexTitle,
      description: tagsIndexDescription,
      url: `${config.site.url}/${urlPrefix}/tag`,
      numberOfItems: uniqueTagCount
    },
    breadcrumbs: [
      { name: config.site.title, url: config.site.url },
      { name: capitalize(coll.name), url: `${config.site.url}/${urlPrefix}` },
      { name: "Tags", url: `${config.site.url}/${urlPrefix}/tag` },
    ],
    year,
  }), assets);
  output = await applyPageFontSubset(output);

  const outputPath = join(config.dirs.dist, urlPrefix, "tag", "index.html");
  await ensureDir(dirname(outputPath));
  await writeFileContent(outputPath, output);
  console.log(`✓ Built /${urlPrefix}/tag -> ${outputPath}`);
}

export async function buildCollection(
  coll: CollectionConfig,
  baseLayout: string,
  layoutsMap: Record<string, string>,
  assets: AssetManifest,
  year?: number,
  hooks?: BuildHooks
): Promise<CollectionOutput> {
  const defaults = getCollectionDefaults(coll);
  const { srcDir, urlPrefix } = defaults;
  const indexLayout = layoutsMap[defaults.layouts.index];
  const postLayout = layoutsMap[defaults.layouts.post];
  const tagsLayout = layoutsMap[defaults.layouts.tags];

  const posts = await loadPostsFromDir(srcDir);

  if (indexLayout) {
    const output = await buildCollectionIndex(posts, coll, urlPrefix, baseLayout, indexLayout, assets, year);
    const outputPath = join(config.dirs.dist, urlPrefix, "index.html");
    await ensureDir(dirname(outputPath));
    await writeFileContent(outputPath, output);
    console.log(`✓ Built /${urlPrefix} -> ${outputPath}`);
  }

  if (postLayout) {
    await buildPostPages(posts, coll, urlPrefix, baseLayout, postLayout, assets, year, hooks);
  }

  if (coll.tags && tagsLayout) {
    await buildTagPages(posts, coll, urlPrefix, baseLayout, tagsLayout, assets, year);
  }

  return {
    name: coll.name,
    urlPrefix,
    srcDir,
    items: posts.map(p => ({
      slug: p.slug,
      title: p.title,
      date: p.date,
      updated: p.updated,
      excerpt: p.excerpt,
      summary: p.summary,
      tags: p.tags,
    })),
    renderedItems: posts.map(p => ({
      slug: p.slug,
      html: p.html,
    })),
  };
}

export function getRequiredLayouts(collections: CollectionConfig[]): string[] {
  const layouts = new Set<string>();
  for (const coll of collections) {
    const defaults = getCollectionDefaults(coll);
    layouts.add(defaults.layouts.index);
    layouts.add(defaults.layouts.post);
    if (coll.tags) layouts.add(defaults.layouts.tags);
  }
  return [...layouts];
}
