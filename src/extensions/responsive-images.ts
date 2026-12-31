import type { Plugin } from "./plugin.js";
import type { RenderedContent } from "../types.js";
import { processResponsiveImages } from "../utils/responsive-images.js";

async function enhanceContent(
  _route: string,
  content: RenderedContent,
): Promise<RenderedContent> {
  return { ...content, html: await processResponsiveImages(content.html) };
}

export const responsiveImagesPlugin: Plugin = {
  name: "responsive-images",
  hooks: { beforeRenderPage: enhanceContent, beforeRenderPost: enhanceContent },
};
