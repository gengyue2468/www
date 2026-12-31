import type { AssetManifest, RenderedContent } from "../types.js";
import type MarkdownIt from "markdown-it";
import { AppError, ErrorCode } from "../utils/errors.js";
import { escapeHtmlAttr } from "../utils/seo.js";

export type MarkdownToken = ReturnType<MarkdownIt["parse"]>[number];
export type MarkdownEnv = Record<string, unknown>;

export interface MarkdownProcessor {
  name: string;
  process?: (markdown: string) => string | Promise<string>;
  postProcess?: (html: string) => string | Promise<string>;
}

export interface NoteProcessor {
  name: string;
  pattern: RegExp;
  prefix: string;
  render: (content: string, id: string, type: string) => string;
  extractContent: (match: RegExpMatchArray) => string;
  getType: (match: RegExpMatchArray) => string;
}

export interface BuildHooks {
  beforeBuild?: () => Promise<void> | void;
  afterBuild?: () => Promise<void> | void;
  beforeRenderPage?: (
    route: string,
    content: RenderedContent,
  ) => Promise<RenderedContent> | RenderedContent;
  afterRenderPage?: (route: string, html: string) => Promise<string> | string;
  /** Transform the raw Markdown copy emitted for LLMs. */
  beforeEmitPageMarkdown?: (
    route: string,
    markdown: string,
  ) => Promise<string> | string;
  beforeRenderPost?: (
    slug: string,
    content: RenderedContent,
  ) => Promise<RenderedContent> | RenderedContent;
  afterRenderPost?: (slug: string, html: string) => Promise<string> | string;
}

export interface PreloadResource {
  href: string;
  /** Defaults to "modulepreload" for component modules and "preload" when `as` is set. */
  rel?: "preload" | "modulepreload";
  as?: string;
  type?: string;
  crossorigin?: boolean | "anonymous" | "use-credentials";
}

export interface ClientScriptDefinition {
  key: string;
  fileName: string;
  source?: (assets: AssetManifest) => string | Promise<string>;
  /** JavaScript source file, relative to the components directory. */
  sourcePath?: string;
  /** Inject build-time configuration before hashing and emitting the script. */
  transform?: (
    source: string,
    assets: AssetManifest,
  ) => string | Promise<string>;
  /** Static HTML template constants to optimize before JS minification. */
  htmlTemplateConstants?: readonly string[];
  /** Additional runtime dependencies to preload when the script is used on a page. */
  preloadResources?: (assets: AssetManifest) => readonly PreloadResource[];
}

export interface WebComponentDefinition {
  tagName: string;
  scriptKey: string;
}

export interface ContainerConfig {
  type: string;
  validate?: (params: string) => RegExpMatchArray | null;
  render: (
    tokens: MarkdownToken[],
    idx: number,
    options: unknown,
    env: MarkdownEnv,
  ) => string;
}

export interface Plugin {
  name: string;
  markdownProcessors?: MarkdownProcessor[];
  noteProcessors?: NoteProcessor[];
  containers?: ContainerConfig[];
  clientScripts?: ClientScriptDefinition[];
  webComponents?: WebComponentDefinition[];
  hooks?: BuildHooks;
}

const plugins: Plugin[] = [];
let pluginVersion = 0;

const builtInProcessors: MarkdownProcessor[] = [
  {
    name: "fold",
    process: (markdown: string) =>
      markdown.replace(
        /\[fold:([^\]]+)\]([\s\S]*?)\[\/fold\]/g,
        "::: fold $1\n$2\n:::",
      ),
  },
];

export function registerPlugin(plugin: Plugin): void {
  for (const processor of plugin.noteProcessors || []) {
    processor.pattern.lastIndex = 0;
    if (processor.pattern.test("")) {
      processor.pattern.lastIndex = 0;
      throw new AppError(
        `Note processor '${processor.name}' must not match an empty string`,
        ErrorCode.PLUGIN_ERROR,
        {
          processor: processor.name,
        },
      );
    }
    processor.pattern.lastIndex = 0;
  }
  const scriptKeys = new Set<string>();
  for (const script of plugin.clientScripts || []) {
    if (
      !/^[a-z][a-z0-9-]*$/.test(script.key) ||
      scriptKeys.has(script.key) ||
      plugins.some((existing) =>
        existing.clientScripts?.some(({ key }) => key === script.key),
      )
    ) {
      throw new AppError(
        `Invalid or duplicate client script key '${script.key}'`,
        ErrorCode.PLUGIN_ERROR,
        {
          plugin: plugin.name,
          key: script.key,
        },
      );
    }
    if (!!script.source === !!script.sourcePath) {
      throw new AppError(
        `Client script '${script.key}' needs exactly one source or sourcePath`,
        ErrorCode.PLUGIN_ERROR,
        {
          plugin: plugin.name,
          key: script.key,
        },
      );
    }
    scriptKeys.add(script.key);
  }

  const componentTags = new Set<string>();
  for (const component of plugin.webComponents || []) {
    if (!/^[a-z][.\d_a-z-]*-[.\d_a-z-]*$/.test(component.tagName)) {
      throw new AppError(
        `Invalid custom element name '${component.tagName}'`,
        ErrorCode.PLUGIN_ERROR,
        {
          plugin: plugin.name,
          tagName: component.tagName,
        },
      );
    }
    if (
      plugins.some((existing) =>
        existing.webComponents?.some(
          ({ tagName }) => tagName === component.tagName,
        ),
      )
    ) {
      throw new AppError(
        `Custom element '${component.tagName}' is already registered`,
        ErrorCode.PLUGIN_ERROR,
        {
          plugin: plugin.name,
          tagName: component.tagName,
        },
      );
    }
    if (componentTags.has(component.tagName)) {
      throw new AppError(
        `Custom element '${component.tagName}' is duplicated`,
        ErrorCode.PLUGIN_ERROR,
        {
          plugin: plugin.name,
          tagName: component.tagName,
        },
      );
    }
    if (
      !scriptKeys.has(component.scriptKey) &&
      !plugins.some((existing) =>
        existing.clientScripts?.some(({ key }) => key === component.scriptKey),
      )
    ) {
      throw new AppError(
        `Custom element '${component.tagName}' references missing script '${component.scriptKey}'`,
        ErrorCode.PLUGIN_ERROR,
        {
          plugin: plugin.name,
          tagName: component.tagName,
          scriptKey: component.scriptKey,
        },
      );
    }
    componentTags.add(component.tagName);
  }
  plugins.push(plugin);
  pluginVersion++;
  console.log(`✓ Registered plugin: ${plugin.name}`);
}

export function getPluginVersion(): number {
  return pluginVersion;
}

export function getMarkdownProcessors(): MarkdownProcessor[] {
  return [
    ...builtInProcessors,
    ...plugins.flatMap((p) => p.markdownProcessors || []),
  ];
}

export function getNoteProcessors(): NoteProcessor[] {
  return plugins.flatMap((p) => p.noteProcessors || []);
}

export function getContainers(): ContainerConfig[] {
  return plugins.flatMap((p) => p.containers || []);
}

export function getClientScriptDefinitions(): ClientScriptDefinition[] {
  return plugins.flatMap((plugin) => plugin.clientScripts || []);
}

function renderPreloadLink(resource: PreloadResource): string {
  const rel = resource.rel ?? (resource.as ? "preload" : "modulepreload");
  const attributes = [
    `rel="${rel}"`,
    `href="${escapeHtmlAttr(resource.href)}"`,
  ];
  if (resource.as) attributes.push(`as="${escapeHtmlAttr(resource.as)}"`);
  if (resource.type) attributes.push(`type="${escapeHtmlAttr(resource.type)}"`);
  if (resource.crossorigin === true) {
    attributes.push('crossorigin="anonymous"');
  } else if (typeof resource.crossorigin === "string") {
    attributes.push(`crossorigin="${escapeHtmlAttr(resource.crossorigin)}"`);
  }
  return `<link ${attributes.join(" ")} />`;
}

export function injectWebComponentScripts(
  html: string,
  assets: AssetManifest,
): string {
  const components = plugins.flatMap((plugin) => plugin.webComponents || []);
  if (components.length === 0) return html;

  const byTag = new Map(
    components.map((component) => [component.tagName.toLowerCase(), component]),
  );
  const visibleTags = new Set<string>();
  const templateTags = new Set<string>();
  let templateDepth = 0;
  const scanner = new HTMLRewriter();
  scanner.on("template", {
    element(element) {
      templateDepth++;
      element.onEndTag(() => {
        templateDepth = Math.max(0, templateDepth - 1);
      });
    },
  });
  scanner.on("*", {
    element(element) {
      const tag = element.tagName.toLowerCase();
      if (!byTag.has(tag)) return;
      if (templateDepth > 0) templateTags.add(tag);
      else visibleTags.add(tag);
    },
  });
  scanner.transform(html);

  const scriptKeys = new Set<string>();
  for (const tag of visibleTags) scriptKeys.add(byTag.get(tag)!.scriptKey);

  const lazyScripts = new Map<string, string>();
  for (const tag of templateTags) {
    if (visibleTags.has(tag)) continue;
    const scriptKey = byTag.get(tag)!.scriptKey;
    if (scriptKeys.has(scriptKey)) continue;
    const src = assets.scripts[scriptKey];
    if (!src) {
      throw new AppError(
        `Missing emitted client script '${scriptKey}'`,
        ErrorCode.BUILD_ERROR,
        { key: scriptKey },
      );
    }
    lazyScripts.set(tag, src);
  }

  if (scriptKeys.size === 0 && lazyScripts.size === 0) return html;

  const definitions = new Map(
    getClientScriptDefinitions().map((definition) => [
      definition.key,
      definition,
    ]),
  );
  const scripts: string[] = [];
  const preloads = new Map<string, PreloadResource>();

  for (const key of scriptKeys) {
    const src = assets.scripts[key];
    if (!src) {
      throw new AppError(
        `Missing emitted client script '${key}'`,
        ErrorCode.BUILD_ERROR,
        { key },
      );
    }
    scripts.push(
      `<script type="module" src="${escapeHtmlAttr(src)}"></script>`,
    );

    const preloadCandidates: PreloadResource[] = [
      { href: src, rel: "modulepreload" },
      ...(definitions.get(key)?.preloadResources?.(assets) || []),
    ];
    for (const resource of preloadCandidates) {
      if (!resource.href) continue;
      const preloadKey = `${resource.rel || (resource.as ? "preload" : "modulepreload")}\0${resource.href}`;
      preloads.set(preloadKey, resource);
    }
  }

  const preloadMarkup = [...preloads.values()]
    .map(renderPreloadLink)
    .join("\n    ");
  const headClose = html.search(/<\/head>/i);
  const withPreloads = !preloadMarkup
    ? html
    : headClose === -1
      ? `${preloadMarkup}\n${html}`
      : `${html.slice(0, headClose)}    ${preloadMarkup}\n${html.slice(headClose)}`;

  if (lazyScripts.size > 0) {
    // <tabbed-view> reads this map after cloning a <template> to load only the
    // component scripts needed by that panel.
    const mapJson = JSON.stringify(Object.fromEntries(lazyScripts)).replace(
      /</g,
      "\\u003c",
    );
    scripts.unshift(
      `<script type="application/json" id="lazy-component-scripts">${mapJson}</script>`,
    );
  }

  const injected = scripts.join("\n");
  const bodyEnd = withPreloads.lastIndexOf("</body>");
  if (bodyEnd === -1) return `${withPreloads}\n${injected}`;
  return `${withPreloads.slice(0, bodyEnd)}${injected}\n${withPreloads.slice(bodyEnd)}`;
}

type HookFn<A, R> = (arg: A) => R | Promise<R>;

async function invokeSequential<T>(
  fns: Array<HookFn<T, T>>,
  initial: T,
): Promise<T> {
  let result = initial;
  for (const fn of fns) {
    result = await fn(result);
  }
  return result;
}

export function getComposedHooks(): BuildHooks {
  const allHooks = plugins.filter((p) => p.hooks).map((p) => p.hooks!);

  if (allHooks.length === 0) return {};

  const runAll = async (
    hookName: "beforeBuild" | "afterBuild",
  ): Promise<void> => {
    for (const hooks of allHooks) {
      const hook = hooks[hookName];
      if (hook) {
        await hook();
      }
    }
  };

  return {
    beforeBuild: () => runAll("beforeBuild"),
    afterBuild: () => runAll("afterBuild"),

    beforeRenderPage: async (route, content) => {
      const fns = allHooks
        .filter((h) => h.beforeRenderPage)
        .map((h) => (c: RenderedContent) => h.beforeRenderPage!(route, c));
      return invokeSequential(fns, content);
    },

    afterRenderPage: async (route, html) => {
      const fns = allHooks
        .filter((h) => h.afterRenderPage)
        .map((h) => (s: string) => h.afterRenderPage!(route, s));
      return invokeSequential(fns, html);
    },

    beforeEmitPageMarkdown: async (route, markdown) => {
      const fns = allHooks
        .filter((h) => h.beforeEmitPageMarkdown)
        .map((h) => (s: string) => h.beforeEmitPageMarkdown!(route, s));
      return invokeSequential(fns, markdown);
    },

    beforeRenderPost: async (slug, content) => {
      const fns = allHooks
        .filter((h) => h.beforeRenderPost)
        .map((h) => (c: RenderedContent) => h.beforeRenderPost!(slug, c));
      return invokeSequential(fns, content);
    },

    afterRenderPost: async (slug, html) => {
      const fns = allHooks
        .filter((h) => h.afterRenderPost)
        .map((h) => (s: string) => h.afterRenderPost!(slug, s));
      return invokeSequential(fns, html);
    },
  };
}
