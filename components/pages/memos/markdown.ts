import MarkdownIt from "markdown-it";
import { el as element } from "../../lib/dom.ts";
import { formatTime } from "../../lib/time.ts";
import { apiUrl } from "../../lib/api.ts";
import type { Memo, MemoAttachment } from "../../types/api.ts";

const markdown = new MarkdownIt({ html: false, breaks: true, linkify: true });
const linkOpen = markdown.renderer.rules.link_open;
markdown.renderer.rules.link_open = (tokens, index, options, env, renderer) => {
  const href = tokens[index]!.attrGet("href");
  try {
    const url = new URL(href ?? "", document.baseURI);
    const canonical = document.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]',
    );
    const siteOrigin = canonical
      ? new URL(canonical.href, document.baseURI).origin
      : location.origin;
    if (
      ["http:", "https:"].includes(url.protocol) &&
      url.origin !== location.origin &&
      url.origin !== siteOrigin
    ) {
      tokens[index]!.attrSet("target", "_blank");
      tokens[index]!.attrSet("rel", "noopener noreferrer");
    }
  } catch {
    /* Keep malformed links unchanged. */
  }
  return linkOpen
    ? linkOpen(tokens, index, options, env, renderer)
    : renderer.renderToken(tokens, index, options);
};

// Memo headings belong under the page's single h1.
for (const type of ["heading_open", "heading_close"]) {
  markdown.renderer.rules[type] = (tokens, index, options, _env, renderer) => {
    const token = tokens[index]!;
    token.tag = `h${Math.min(6, Number(token.tag.slice(1)) + 1)}`;
    return renderer.renderToken(tokens, index, options);
  };
}

function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, document.baseURI);
    if (!["http:", "https:"].includes(url.protocol)) return null;
    // Accept both legacy and current API attachment URLs, including cached data.
    const legacy =
      url.origin === "https://www.gengyue.dev" &&
      url.pathname.startsWith("/api/memos/attachments/");
    const current =
      url.origin === "https://api.gy.run" &&
      url.pathname.startsWith("/memos/attachments/");
    return legacy || current
      ? apiUrl(
          (legacy ? url.pathname.slice(4) : url.pathname) +
            url.search +
            url.hash,
        )
      : url.href;
  } catch {
    return null;
  }
}

function renderMarkdown(content: string): string {
  return markdown.render(content);
}

function createImageViewer(url: string, alt = ""): HTMLElement {
  const viewer = element("image-viewer");
  const link = element<HTMLAnchorElement>("a", "image-viewer-link");
  link.href = url;
  link.setAttribute("aria-label", alt ? `查看大图：${alt}` : "查看附件大图");
  const image = element<HTMLImageElement>("img");
  image.src = url;
  image.alt = alt;
  image.loading = "lazy";
  image.decoding = "async";
  link.append(image);
  viewer.append(link);
  return viewer;
}

export function renderMemo(memo: Memo): HTMLElement {
  const entry = element("article", "memo-entry");
  entry.id = `memo-${memo.name.slice(6)}`;
  const meta = element("header", "memo-meta");
  const date = new Date(memo.createTime ?? "");
  if (Number.isFinite(date.getTime())) {
    const permalink = element<HTMLAnchorElement>("a");
    permalink.href = `#${entry.id}`;
    const time = element<HTMLTimeElement>("time", "", formatTime(date));
    time.dateTime = date.toISOString();
    permalink.append(time);
    meta.append(permalink);
  }
  if (memo.pinned === true) meta.append(element("span", "memo-pinned", "置顶"));
  if (
    memo.updateTime &&
    memo.updateTime !== memo.createTime &&
    Number.isFinite(Date.parse(memo.updateTime))
  ) {
    const edited = element<HTMLTimeElement>("time", "memo-edited", "Edited");
    edited.dateTime = new Date(memo.updateTime).toISOString();
    meta.append(edited);
  }
  entry.append(meta);

  const tags = [
    ...new Set(
      (Array.isArray(memo.tags) ? memo.tags : []).filter(
        (tag): tag is string => typeof tag === "string" && Boolean(tag.trim()),
      ),
    ),
  ];
  let content = typeof memo.content === "string" ? memo.content.trimEnd() : "";
  // A trailing tag-only paragraph is represented once in the quiet footer.
  const tail = content.match(/(?:^|\n\s*\n)([^\n]+)$/);
  if (
    tail &&
    tags.length &&
    tail[1]!
      .trim()
      .split(/\s+/)
      .every((word) => word.startsWith("#") && tags.includes(word.slice(1)))
  ) {
    content = content.slice(0, tail.index).trimEnd();
  }

  const body = element("div", "memo-content");
  body.innerHTML = renderMarkdown(content);
  for (const image of body.querySelectorAll<HTMLImageElement>("img")) {
    image.loading = "lazy";
    image.decoding = "async";
    if (image.closest("a")) continue;
    const url = safeUrl(image.getAttribute("src"));
    if (url) image.replaceWith(createImageViewer(url, image.alt));
  }
  for (const pre of body.querySelectorAll("pre")) {
    const block = element("code-block");
    pre.replaceWith(block);
    block.append(pre);
  }
  entry.append(body);

  const images = element("div", "memo-images");
  const files = element("div", "memo-files");
  const attachments: MemoAttachment[] = Array.isArray(memo.attachments)
    ? memo.attachments
    : [];
  for (const attachment of attachments) {
    const url = safeUrl(attachment.url);
    if (!url) continue;
    const type = typeof attachment.type === "string" ? attachment.type : "";
    if (type.startsWith("image/")) images.append(createImageViewer(url));
    else if (type.startsWith("audio/") || type.startsWith("video/")) {
      const media = element<HTMLMediaElement>(
        type.startsWith("audio/") ? "audio" : "video",
      );
      media.controls = true;
      media.preload = "metadata";
      if (type.startsWith("video/"))
        (media as HTMLVideoElement).playsInline = true;
      media.src = url;
      files.append(media);
    } else {
      const link = element<HTMLAnchorElement>(
        "a",
        "memo-file",
        typeof attachment.filename === "string"
          ? attachment.filename
          : "下载附件",
      );
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      files.append(link);
    }
  }
  if (images.childElementCount) entry.append(images);
  if (files.childElementCount) entry.append(files);
  if (tags.length)
    entry.append(
      element("footer", "memo-tags", tags.map((tag) => `#${tag}`).join(" ")),
    );
  return entry;
}
