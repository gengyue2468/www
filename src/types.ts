import type { TagName } from "./taxonomy.js";

export interface SiteConfig {
  title: string;
  author: string;
  description: string;
  url: string;
  ogImage?: string;
  ogImageWidth?: number;
  ogImageHeight?: number;
  ogImageAlt?: string;
}

export interface DirsConfig {
  pages: string;
  public: string;
  components: string;
  dist: string;
  layouts: string;
}

export interface AssetManifest {
  stylesheetHref: string;
  commentsStylesheetHref: string;
  pagesStylesheetHref: string;
  fontStylesheetHref: string;
  katexStylesheetHref: string;
  litRuntimeHref: string;
  scripts: Record<string, string>;
}

export interface DateConfig {
  locale: string;
  options: Intl.DateTimeFormatOptions;
}

export interface PlaceholdersConfig {
  sidenote: string;
  marginnote: string;
}

export interface NavItem {
  name: string;
  path: string;
  show: boolean;
  external?: boolean;
  /** Keep this item in the overflow menu when the navigation is enhanced. */
  overflowOnly?: boolean;
  /** Optional ordering within the overflow menu; unspecified items come first. */
  menuOrder?: number;
  /** Optional dropdown group subtitle. Consecutive visible items are grouped. */
  group?: string;
  children?: Omit<NavItem, "children">[];
}

export interface UmamiConfig {
  enabled: boolean;
  scriptUrl: string;
  websiteId: string;
  errorTracking: boolean;
  performance: boolean;
  allowedOrigin: string;
  recorderScriptUrl: string;
  release: string;
}

export interface IssoConfig {
  enabled: boolean;
  endpoint: string;
  scriptUrl: string;
  pageAuthorHashes: string;
  cap: {
    enabled: boolean;
    widgetScriptUrl: string;
    apiEndpoint: string;
  };
}

export interface Config {
  rootDir: string;
  site: SiteConfig;
  dirs: DirsConfig;
  routes: Record<string, string>;
  redirects?: Record<string, string>;
  date: DateConfig;
  placeholders: PlaceholdersConfig;
  umami: UmamiConfig;
  isso: IssoConfig;
  rss: RSSConfig;
  sitemap: SitemapConfig;
  robots: RobotsConfig;
  llms: LlmsConfig;
  cdn?: string;
  nav: NavItem[];
  collections: CollectionConfig[];
}

export interface RSSConfig {
  enabled: boolean;
  title: string;
  description: string;
  language: string;
  additionalLanguages?: string[];
  copyright: string;
  items: { limit: number };
}

export interface SitemapConfig {
  enabled: boolean;
  changefreq: string;
  changefreqHome?: string;
  changefreqPages?: string;
  changefreqBlog?: string;
  changefreqPosts?: string;
  changefreqTags?: string;
  priority: Record<string, number>;
}

export interface RobotsConfig {
  enabled: boolean;
  userAgent: string;
  allow: string[];
  disallow: string[];
  crawlDelay?: number;
}

export interface LlmsConfig {
  enabled: boolean;
  summary?: string;
}

export interface CollectionConfig {
  name: string;
  description?: string;
  srcDir?: string;
  urlPrefix?: string;
  tags?: boolean;
  layouts?: Partial<{
    index: string;
    post: string;
    tags: string;
  }>;
}

export interface CollectionMarkdownPage {
  path: string;
  content: string;
}

export interface CollectionOutput {
  name: string;
  urlPrefix: string;
  srcDir: string;
  items: Post[];
  renderedItems: { slug: string; html: string }[];
  markdownPages?: CollectionMarkdownPage[];
}

export interface FrontMatter {
  title?: string;
  date?: string;
  updated?: string;
  excerpt?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  comment?: boolean;
  [key: string]: unknown;
}

export interface Note {
  type: string;
  content: string;
  placeholder: string;
}

export interface Post {
  slug: string;
  title: string;
  date: string;
  updated?: string;
  excerpt: string;
  summary: string;
  tags: TagName[];
}

export interface TagCatalogPost {
  id: string;
  href: string;
  slug: string;
  collection: string;
  title: string;
  date: string;
  updated?: string;
  summary: string;
  tags: TagName[];
  primaryTag: TagName;
}

export interface TagCatalogEntry {
  name: TagName;
  slug: string;
  description: string;
  count: number;
  primaryCount: number;
  postIds: string[];
}

export interface TagCatalog {
  version: 1;
  totalPosts: number;
  tags: TagCatalogEntry[];
  posts: TagCatalogPost[];
}

export interface RenderedContent {
  frontmatter: FrontMatter;
  html: string;
}
