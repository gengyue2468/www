import { registerPlugin } from "./plugin.js";
import { mermaidPlugin } from "./mermaid.js";
import { nodeseekPlugin } from "./nodeseek.js";
import { nowPlayingPlugin } from "./now-playing.js";
import { recentTracksPlugin } from "./recent-tracks.js";
import { postActionsPlugin } from "./post-actions.js";
import { sidenotePlugin } from "./sidenotes.js";
import { commentsPlugin } from "./comments.js";
import { codeBlockPlugin } from "./code-block.js";
import { imageViewerPlugin } from "./image-viewer.js";
import { responsiveImagesPlugin } from "./responsive-images.js";
import { contentTabsPlugin } from "./content-tabs.js";
import { tabbedViewPlugin } from "./tabbed-view.js";
import { tablesPlugin } from "./tables.js";
import { dropdownPlugin } from "./dropdown.js";
import { siteNavPlugin } from "./site-nav.js";
import { dialogPlugin } from "./dialog.js";
import { toastPlugin } from "./toast.js";
import { listCollapsePlugin } from "./list-collapse.js";
import { memosPlugin } from "./memos.js";
import { statusPlugin } from "./status.js";
import { vpsPlugin } from "./vps.js";
import { trackPlugin } from "./track.js";
import { smokepingPlugin } from "./smokeping.js";
import { networkPlugin } from "./network.js";
import { nowPlugin } from "./now.js";
import { aboutPlugin } from "./about.js";
import { devPlugin } from "./dev.js";

let registered = false;

/** Register the site's built-in plugins once, in their stable hook/script order. */
export function registerBuiltInPlugins(): void {
  if (registered) return;
  registered = true;
  for (const plugin of [
    mermaidPlugin,
    nodeseekPlugin,
    contentTabsPlugin,
    tabbedViewPlugin,
    nowPlayingPlugin,
    recentTracksPlugin,
    postActionsPlugin,
    sidenotePlugin,
    commentsPlugin,
    codeBlockPlugin,
    responsiveImagesPlugin,
    imageViewerPlugin,
    tablesPlugin,
    dropdownPlugin,
    siteNavPlugin,
    dialogPlugin,
    toastPlugin,
    listCollapsePlugin,
    memosPlugin,
    statusPlugin,
    vpsPlugin,
    trackPlugin,
    smokepingPlugin,
    networkPlugin,
    nowPlugin,
    aboutPlugin,
    devPlugin,
  ]) {
    registerPlugin(plugin);
  }
}
