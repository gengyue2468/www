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
import {
  buildMetaDescription,
  escapeHtmlText,
  generateKeywords,
  htmlToPlainText,
  normalizeText,
} from "../utils/seo.js";
import { assertSafePathSegment, joinUrlPath } from "../utils/url.js";
import { renderPageActions } from "../extensions/post-actions.js";
import {
  buildTagIndex,
  getTagDefinition,
  sortPostsByDate,
  validatePostTags,
  type TagGroup,
} from "../utils/tags.js";
import type { TagName } from "../taxonomy.js";
import {
  AppError,
  ErrorCode,
  isENOENT,
  errorReporter,
} from "../utils/errors.js";
import config from "../config.js";
import type {
  AssetManifest,
  CollectionConfig,
  CollectionMarkdownPage,
  CollectionOutput,
  Post,
} from "../types.js";
import { generateTableOfContents } from "../utils/markdown.js";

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

function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}[\]()<>!#]/g, "\\$&");
}

function markdownDescription(value: string, limit = 160): string {
  const chars = Array.from(normalizeText(value));
  return escapeMarkdown(
    chars.length > limit
      ? `${chars
          .slice(0, limit - 1)
          .join("")
          .trimEnd()}…`
      : chars.join(""),
  );
}

function markdownFrontMatter(title: string, description: string): string {
  return `---\ntitle: ${JSON.stringify(title)}\ndescription: ${JSON.stringify(description)}\n---\n\n`;
}

function generatePostsMarkdown(
  posts: PostWithContent[],
  urlPrefix: string,
): string {
  const postsByYear = new Map<string, PostWithContent[]>();
  for (const post of sortPostsByDate(posts)) {
    const year = post.date ? post.date.slice(0, 4) : "";
    const group = postsByYear.get(year);
    if (group) group.push(post);
    else postsByYear.set(year, [post]);
  }
  const years = [...postsByYear.keys()].sort((a, b) => {
    if (a === "") return 1;
    if (b === "") return -1;
    return parseInt(b) - parseInt(a);
  });
  const parts: string[] = [];
  for (const year of years) {
    if (year) parts.push(`## ${year}`, "");
    for (const post of postsByYear.get(year)!) {
      const metadata = [
        post.date ? `日期：${post.date}` : "",
        post.updated ? `更新：${post.updated}` : "",
        post.tags.length ? `主题：${post.tags.join(" / ")}` : "",
      ]
        .filter(Boolean)
        .join("；");
      const source = post.summary || post.excerpt || htmlToPlainText(post.html);
      const description = source ? markdownDescription(source) : "";
      const detail = [metadata, description].filter(Boolean).join("。");
      const href = `${joinUrlPath(urlPrefix, post.slug)}.md`;
      parts.push(
        `- [${escapeMarkdown(post.title)}](${href})${detail ? `：${detail}` : ""}`,
      );
    }
    parts.push("");
  }
  return parts.join("\n").trimEnd() + "\n";
}

function buildCollectionIndexMarkdown(
  coll: CollectionConfig,
  urlPrefix: string,
  description: string,
  posts: PostWithContent[],
): string {
  const title = capitalize(coll.name);
  const intro = coll.description || config.site.description;
  return `${markdownFrontMatter(title, description)}# ${title}\n\n${intro}\n\n${generatePostsMarkdown(posts, urlPrefix)}`;
}

function buildTagsIndexMarkdown(
  coll: CollectionConfig,
  urlPrefix: string,
  description: string,
  posts: PostWithContent[],
  tagIndex: TagGroup<PostWithContent>[],
): string {
  const title = "Tags";
  const lines = tagIndex.map(
    ({ name, slug, count, description: tagDescription }) => {
      const href = `${joinUrlPath(urlPrefix, "tag", slug)}.md`;
      const suffix = tagDescription
        ? `。${markdownDescription(tagDescription)}`
        : "";
      return `- [${escapeMarkdown(name)}](${href})：${count} 篇文章${suffix}`;
    },
  );
  return `${markdownFrontMatter(title, description)}# ${title}\n\n共 ${tagIndex.length} 个标签，${posts.length} 篇文章。\n\n${lines.join("\n")}\n`;
}

function buildTagMarkdown(
  coll: CollectionConfig,
  urlPrefix: string,
  name: string,
  description: string,
  posts: PostWithContent[],
): string {
  return `${markdownFrontMatter(`#${name}`, description)}# Tag: #${name}\n\n${capitalize(coll.name)} 里和 ${name} 有关的记录。\n\n${generatePostsMarkdown(posts, urlPrefix)}`;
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

function generateTagsHTML(
  tags: readonly TagGroup<Post>[],
  urlPrefix: string,
): string {
  const parts: string[] = ['<div class="tags-list">'];
  for (const { name, slug, count } of tags) {
    const size = Math.min(3, Math.max(1, Math.ceil(count / 2)));
    parts.push(
      `<a href="${joinUrlPath(urlPrefix, "tag", slug)}" class="tag tag-size-${size}" data-count="${count}">#${escapeHtmlText(name)} <span class="tag-count">(${count})</span></a>`,
    );
  }
  parts.push("</div>");
  return parts.join("");
}

function generatePostTagsHTML(
  tags: readonly TagName[],
  urlPrefix: string,
): string {
  if (!tags || tags.length === 0) return "";
  const parts: string[] = ['<div class="post-tags">'];
  for (const tag of tags) {
    const { slug } = getTagDefinition(tag);
    parts.push(
      `<a href="${joinUrlPath(urlPrefix, "tag", slug)}" class="tag">#${escapeHtmlText(tag)}</a>`,
    );
  }
  parts.push("</div>");
  return parts.join("");
}

function generatePostNavigationHTML(
  prevPost: PostWithContent | null,
  nextPost: PostWithContent | null,
  urlPrefix: string,
): string {
  if (!prevPost && !nextPost) return "";
  const previous = prevPost
    ? `<a class="post-nav-link post-nav-previous" href="${postPath(urlPrefix, prevPost.slug)}"><span>上一篇</span><strong>${escapeHtmlText(prevPost.title)}</strong></a>`
    : `<span class="post-nav-link post-nav-empty" aria-hidden="true"></span>`;
  const next = nextPost
    ? `<a class="post-nav-link post-nav-next" href="${postPath(urlPrefix, nextPost.slug)}"><span>下一篇</span><strong>${escapeHtmlText(nextPost.title)}</strong></a>`
    : `<span class="post-nav-link post-nav-empty" aria-hidden="true"></span>`;
  return `<nav class="post-nav" aria-label="文章导航">${previous}${next}</nav>`;
}

function generatePostsListHTML(
  posts: Post[],
  urlPrefix: string,
  actionsHtml = "",
): string {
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
  let headerActions = actionsHtml;
  for (const year of years) {
    const yearPosts = postsByYear[year];
    if (year) {
      if (headerActions) {
        parts.push(
          `<div class="collection-year-header"><h3>${escapeHtmlText(year)}</h3>${headerActions}</div>`,
        );
        headerActions = "";
      } else {
        parts.push(`<h3>${escapeHtmlText(year)}</h3>`);
      }
    }
    parts.push('<ul class="posts-list">');
    for (const post of yearPosts) {
      parts.push(`<li class="post-item">`);
      parts.push(
        `<a href="${postPath(urlPrefix, post.slug)}">${escapeHtmlText(post.title)}</a>`,
      );
      if (post.date) {
        parts.push(
          ` <span class="post-date-inline">${formatDate(post.date)}</span>`,
        );
      }
      parts.push("</li>");
    }
    parts.push("</ul>");
  }
  if (headerActions) parts.unshift(headerActions);
  return parts.join("");
}

async function loadPostsFromDir(srcDir: string): Promise<PostWithContent[]> {
  const posts: PostWithContent[] = [];

  let files: Dirent[];
  try {
    files = await readdir(srcDir, { withFileTypes: true });
  } catch (err) {
    if (isENOENT(err)) {
      throw new AppError(
        `Content directory not found: ${srcDir}`,
        ErrorCode.FILE_NOT_FOUND,
        { dir: srcDir },
      );
    }
    throw AppError.fromError(err, ErrorCode.FILE_READ_ERROR, { dir: srcDir });
  }

  const mdFiles = files.filter((file) => {
    if (file.isSymbolicLink()) {
      throw new AppError(
        `Symbolic links are not allowed in content directories: ${join(srcDir, file.name)}`,
        ErrorCode.FILE_READ_ERROR,
        { dir: srcDir, file: file.name },
      );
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
      throw new AppError((err as Error).message, ErrorCode.CONFIG_ERROR, {
        filePath,
        slug,
      });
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

function buildCollectionEditorialHTML(
  mainHtml: string,
  tagsHtml: string,
): string {
  return `<div class="ui-editorial"><div class="ui-editorial-main collection-main">${mainHtml}</div><aside class="ui-editorial-aside ui-editorial-aside--sticky collection-tags-aside" aria-label="Tags"><h2 class="collection-tags-heading">Tags</h2>${tagsHtml}</aside></div>`;
}

async function buildCollectionIndex(
  posts: PostWithContent[],
  coll: CollectionConfig,
  urlPrefix: string,
  baseLayout: string,
  indexLayout: string,
  assets: AssetManifest,
  year?: number,
): Promise<{ output: string; markdownPage: CollectionMarkdownPage }> {
  const markdownPath = `/${urlPrefix}.md`;
  const actions = renderPageActions({
    pagePath: `/${urlPrefix}`,
    markdownPath,
  });
  const postsListHtml =
    posts.length > 0
      ? generatePostsListHTML(posts, urlPrefix, actions)
      : `${actions}<p>No posts yet.</p>`;
  const tagsHtml = coll.tags
    ? generateTagsHTML(buildTagIndex(posts), urlPrefix)
    : "";
  const bodyHtml = coll.tags
    ? buildCollectionEditorialHTML(postsListHtml, tagsHtml)
    : postsListHtml;

  const contentData = {
    title: capitalize(coll.name),
    actions: "",
    postsList: bodyHtml,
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
    commentsStylesheetHref: assets.commentsStylesheetHref,
    pagesStylesheetHref: assets.pagesStylesheetHref,
    fontStylesheetHref: assets.fontStylesheetHref,
    ogTags: {
      title: indexTitle,
      description: indexDescription,
      url: `${config.site.url}/${urlPrefix}`,
      type: "website",
      siteName: config.site.title,
    },
    jsonLd: {
      type: "CollectionPage",
      title: indexTitle,
      description: indexDescription,
      url: `${config.site.url}/${urlPrefix}`,
      numberOfItems: posts.length,
    },
    breadcrumbs: [
      { name: config.site.title, url: config.site.url },
      { name: capitalize(coll.name), url: `${config.site.url}/${urlPrefix}` },
    ],
    year,
    headLinks: markdownAlternateLink(markdownPath),
  });
  output = injectWebComponentScripts(output, assets);
  return {
    output,
    markdownPage: {
      path: markdownPath,
      content: buildCollectionIndexMarkdown(
        coll,
        urlPrefix,
        indexDescription,
        posts,
      ),
    },
  };
}

async function buildPostPages(
  posts: PostWithContent[],
  coll: CollectionConfig,
  urlPrefix: string,
  baseLayout: string,
  postLayout: string,
  assets: AssetManifest,
  year?: number,
  hooks?: BuildHooks,
): Promise<void> {
  const buildPromises = posts.map(async (post, i) => {
    let { html, frontmatter } = post;

    const hookResult = await applyHooks(
      hooks,
      "post",
      post.slug,
      frontmatter,
      html,
    );
    frontmatter = hookResult.frontmatter;
    html = hookResult.html;
    const title = (frontmatter.title as string) || post.slug;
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
    if (commentsEnabled || /<(?:now-playing-card|recent-tracks)\b/.test(html))
      headLinkParts.push('<link rel="preconnect" href="https://api.gy.run" />');
    if (prevPost)
      headLinkParts.push(
        `<link rel="prev" href="${postPath(urlPrefix, prevPost.slug)}" />`,
      );
    if (nextPost)
      headLinkParts.push(
        `<link rel="next" href="${postPath(urlPrefix, nextPost.slug)}" />`,
      );

    const markdownPath = `${postPath(urlPrefix, post.slug)}.md`;
    const markdownLink = markdownAlternateLink(markdownPath);
    if (markdownLink) headLinkParts.push(markdownLink);

    const postTagsHtml = coll.tags
      ? generatePostTagsHTML(post.tags, urlPrefix)
      : "";
    const dateClass = formattedDate ? "" : " hidden";
    const plainText = html.replace(/<[^>]+>/g, "").replace(/\s+/g, "");
    const wordCount = `${plainText.length} 字`;
    const actions = renderPageActions({
      pagePath: postPath(urlPrefix, post.slug),
      markdownPath,
      commentHref: commentsEnabled ? "#post-comments-title" : undefined,
    });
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
      actions,
      comments: commentsEnabled
        ? generateIssoCommentsHTML(postPath(urlPrefix, post.slug), title)
        : "",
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

    if (hasMathHtml(html))
      headLinkParts.push(mathStylesheet(assets.katexStylesheetHref));
    const headLinks = headLinkParts.join("\n    ");
    const postTags = post.tags;
    const fullTitle = `${title} / ${config.site.title}`;

    let output = renderPage(baseLayout, {
      route: postPath(urlPrefix, post.slug),
      title: fullTitle,
      description,
      content: renderedContent,
      stylesheetHref: assets.stylesheetHref,
      commentsStylesheetHref: assets.commentsStylesheetHref,
      pagesStylesheetHref: assets.pagesStylesheetHref,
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
        {
          name: title,
          url: `${config.site.url}${postPath(urlPrefix, post.slug)}`,
        },
      ],
      year,
      headLinks,
    });

    output = await applyAfterHooks(hooks, "post", post.slug, output);
    output = injectWebComponentScripts(output, assets);

    const outputPath = join(
      config.dirs.dist,
      urlPrefix,
      post.slug,
      "index.html",
    );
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
        }),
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
  year?: number,
): Promise<CollectionMarkdownPage[]> {
  const tagIndex = buildTagIndex(posts);
  if (tagIndex.length === 0) return [];
  const tagNavHtml = generateTagsHTML(tagIndex, urlPrefix);
  const tagPromises: Promise<void>[] = [];
  const markdownPages: CollectionMarkdownPage[] = [];

  for (const { name: tag, slug, count, posts: taggedPosts } of tagIndex) {
    tagPromises.push(
      (async () => {
        const tagPath = joinUrlPath(urlPrefix, "tag", slug);
        const markdownPath = `${tagPath}.md`;
        const actions = renderPageActions({ pagePath: tagPath, markdownPath });
        const postsListHtml = generatePostsListHTML(
          taggedPosts,
          urlPrefix,
          actions,
        );

        const contentData = {
          title: `Tag: #${escapeHtmlText(tag)}`,
          actions: "",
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

        const output = injectWebComponentScripts(
          renderPage(baseLayout, {
            route: `/${urlPrefix}/tag/${slug}`,
            title: tagPageTitle,
            description: tagDescription,
            content: renderedContent,
            stylesheetHref: assets.stylesheetHref,
            commentsStylesheetHref: assets.commentsStylesheetHref,
            pagesStylesheetHref: assets.pagesStylesheetHref,
            fontStylesheetHref: assets.fontStylesheetHref,
            keywords: generateKeywords([tag]),
            ogTags: {
              title: tagPageTitle,
              description: tagDescription,
              url: `${config.site.url}/${urlPrefix}/tag/${slug}`,
              type: "website",
              siteName: config.site.title,
              tags: [tag],
            },
            jsonLd: {
              type: "CollectionPage",
              title: tagPageTitle,
              description: tagDescription,
              url: `${config.site.url}/${urlPrefix}/tag/${slug}`,
              numberOfItems: count,
            },
            breadcrumbs: [
              { name: config.site.title, url: config.site.url },
              {
                name: capitalize(coll.name),
                url: `${config.site.url}/${urlPrefix}`,
              },
              { name: `#${tag}`, url: `${config.site.url}${tagPath}` },
            ],
            year,
            headLinks: markdownAlternateLink(markdownPath),
          }),
          assets,
        );

        const outputPath = join(
          config.dirs.dist,
          urlPrefix,
          "tag",
          slug,
          "index.html",
        );
        await ensureDir(dirname(outputPath));
        await writeFileContent(outputPath, output);
        markdownPages.push({
          path: markdownPath,
          content: buildTagMarkdown(
            coll,
            urlPrefix,
            tag,
            tagDescription,
            taggedPosts,
          ),
        });
        console.log(`✓ Built /${urlPrefix}/tag/${slug}`);
      })(),
    );
  }

  await Promise.all(tagPromises);

  const tagsCloudHtml = tagNavHtml;
  const uniqueTagCount = tagIndex.length;
  const tagsIndexMarkdownPath = `${joinUrlPath(urlPrefix, "tag")}.md`;

  const contentData = {
    title: "All Tags",
    actions: renderPageActions({
      pagePath: `/${urlPrefix}/tag`,
      markdownPath: tagsIndexMarkdownPath,
    }),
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

  const output = injectWebComponentScripts(
    renderPage(baseLayout, {
      route: `/${urlPrefix}/tag`,
      title: tagsIndexTitle,
      description: tagsIndexDescription,
      content: renderedContent,
      stylesheetHref: assets.stylesheetHref,
      commentsStylesheetHref: assets.commentsStylesheetHref,
      pagesStylesheetHref: assets.pagesStylesheetHref,
      fontStylesheetHref: assets.fontStylesheetHref,
      ogTags: {
        title: tagsIndexTitle,
        description: tagsIndexDescription,
        url: `${config.site.url}/${urlPrefix}/tag`,
        type: "website",
        siteName: config.site.title,
      },
      jsonLd: {
        type: "CollectionPage",
        title: tagsIndexTitle,
        description: tagsIndexDescription,
        url: `${config.site.url}/${urlPrefix}/tag`,
        numberOfItems: uniqueTagCount,
      },
      breadcrumbs: [
        { name: config.site.title, url: config.site.url },
        { name: capitalize(coll.name), url: `${config.site.url}/${urlPrefix}` },
        { name: "Tags", url: `${config.site.url}/${urlPrefix}/tag` },
      ],
      year,
      headLinks: markdownAlternateLink(tagsIndexMarkdownPath),
    }),
    assets,
  );

  const outputPath = join(config.dirs.dist, urlPrefix, "tag", "index.html");
  await ensureDir(dirname(outputPath));
  await writeFileContent(outputPath, output);
  markdownPages.push({
    path: tagsIndexMarkdownPath,
    content: buildTagsIndexMarkdown(
      coll,
      urlPrefix,
      tagsIndexDescription,
      posts,
      tagIndex,
    ),
  });
  console.log(`✓ Built /${urlPrefix}/tag -> ${outputPath}`);
  return markdownPages;
}

export async function buildCollection(
  coll: CollectionConfig,
  baseLayout: string,
  layoutsMap: Record<string, string>,
  assets: AssetManifest,
  year?: number,
  hooks?: BuildHooks,
): Promise<CollectionOutput> {
  const defaults = getCollectionDefaults(coll);
  const { srcDir, urlPrefix } = defaults;
  const indexLayout = layoutsMap[defaults.layouts.index];
  const postLayout = layoutsMap[defaults.layouts.post];
  const tagsLayout = layoutsMap[defaults.layouts.tags];

  const posts = await loadPostsFromDir(srcDir);
  const markdownPages: CollectionMarkdownPage[] = [];

  if (indexLayout) {
    const { output, markdownPage } = await buildCollectionIndex(
      posts,
      coll,
      urlPrefix,
      baseLayout,
      indexLayout,
      assets,
      year,
    );
    const outputPath = join(config.dirs.dist, urlPrefix, "index.html");
    await ensureDir(dirname(outputPath));
    await writeFileContent(outputPath, output);
    markdownPages.push(markdownPage);
    console.log(`✓ Built /${urlPrefix} -> ${outputPath}`);
  }

  if (postLayout) {
    await buildPostPages(
      posts,
      coll,
      urlPrefix,
      baseLayout,
      postLayout,
      assets,
      year,
      hooks,
    );
  }

  if (coll.tags && tagsLayout) {
    markdownPages.push(
      ...(await buildTagPages(
        posts,
        coll,
        urlPrefix,
        baseLayout,
        tagsLayout,
        assets,
        year,
      )),
    );
  }

  return {
    name: coll.name,
    urlPrefix,
    srcDir,
    items: posts.map((p) => ({
      slug: p.slug,
      title: p.title,
      date: p.date,
      updated: p.updated,
      excerpt: p.excerpt,
      summary: p.summary,
      tags: p.tags,
    })),
    renderedItems: posts.map((p) => ({
      slug: p.slug,
      html: p.html,
    })),
    markdownPages,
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
