import { join } from "path";
import type { ClientScriptDefinition } from "../extensions/plugin.js";
import type { AssetManifest } from "../types.js";
import config from "../config.js";
import { readFileContent } from "./fs.js";
import { emitHashedTextAsset } from "./assets.js";
import { bundleClientScript } from "./bundle-client.js";
import { minifyHtmlTemplateConstant, minifyJavaScriptAsync } from "./minify.js";
import { AppError, ErrorCode } from "./errors.js";

const RELATIVE_MODULE_IMPORT = /(?:from\s*|import\s*\(?\s*)["']\.\.?\/[^"']+["']/;

// Only owned implementation details. Never include lifecycle hooks, DOM or
// dataset keys, server response fields, or interfaces used by vendor scripts.
// Apply after bundling so each component and its imports use the same mapping.
const INTERNAL_PROPERTIES = [
  "scheduleMarquees", "updateMarquees", "resetMarqueeCycle", "startMarquee", "advanceMarquee",
  "syncMarqueeVisibility", "marqueeQueue", "activeMarquee", "marqueeFrame", "marqueeDistance",
  "marqueeResizeObserver", "marquees", "motionQuery", "handleMotionChange",
  "preserveUpdates", "syncVisibility", "offscreen",
  "setPlayedAt", "syncProgressClock", "updateProgress", "setProgress", "setPlaybackExtras",
  "renderTrack", "renderUnavailable", "renderedTrackKey", "progressTimer", "progressSample",
  "requestController", "feedbackTimer", "resetButton", "tabController",
  "viewportObserver", "threadObserver", "loadIsso", "observeThread", "bindPostboxes",
  "mountCap", "handleSubmitClick", "enhanceVotes", "sortComments", "updateCount",
  "capLoading", "capLoaded", "schedulePosition", "positionMenu", "releaseOpen",
  "openController", "positionFrame", "usePopover", "mediaChange",
  "scheduleRefresh", "refreshTimer", "renderOverview", "renderNotices", "renderMonitor",
  "incidentCurrent", "incidentPages", "incidentPageIndex", "incidentLoading", "incidentLoaded",
  "incidentRequest", "incidentRetryCursor", "incidentRetryPage", "incidentRendererRetry", "loadIncidents", "renderIncidents", "moveIncidentPage", "incidentRenderVersion",
  "setupChoices", "sortKey", "filterKey",
  "mapDialog", "mapRestore", "mapRoot", "mapPromise", "mapCountries", "mapOpenRequested", "loadMap", "scheduleMapLoad", "fleetMarquee", "nodeViews", "streamSource", "fallbackController",
  "reconnectTimer", "ageTimer", "applySnapshot", "connectStream", "loadSnapshot", "closeStream", "setupMapDialog", "setConnection",
  "showMessage", "showTracks", "revealHash", "noteIndex",
  "setupCalendarMedia", "enableCalendar", "disableCalendar", "renderCalendarWeekdays",
  "calendarMonthInRange", "moveCalendar", "loadCalendar", "renderCalendar", "selectDate",
  "clearDateFilter", "resetFeed", "observeNextPage",
  "calendarMonthLabel", "calendarPrevious", "calendarNext", "calendarWeekdays", "calendarGrid",
  "calendarEnabled", "calendarRequestId", "calendarLoading", "calendarDays", "calendarRange", "calendarError", "calendarRequestController",
  "tagsRoot", "tagsList", "tagsOpen", "tagsDialog", "tagsAll", "tagsMessage", "tagsRetry",
  "tagsLoaded", "tagsLoading", "tagsRequestController", "tagsResizeObserver", "tagsFitFrame", "loadTags", "scheduleTagFit",
  "dateFilter", "filterDate", "filterClear", "selectedDate", "calendarMonth", "calendarCache", "feedGeneration",
  "calendarMedia", "handleCalendarMedia", "calendarController", "calendarGeneration",
  "paginationFrame", "checkScroll",
  "pauseDismiss", "scheduleDismiss",
] as const;

export async function loadClientScriptSource(
  definition: ClientScriptDefinition,
  assets: AssetManifest,
  componentsDir: string,
  minify = false,
): Promise<string> {
  let source = definition.sourcePath
    ? await readFileContent(join(componentsDir, definition.sourcePath))
    : await definition.source!(assets);
  try {
    for (const name of definition.htmlTemplateConstants || []) {
      source = await minifyHtmlTemplateConstant(source, name);
    }
    source = definition.transform ? await definition.transform(source, assets) : source;
    if (definition.sourcePath && RELATIVE_MODULE_IMPORT.test(source)) {
      source = await bundleClientScript(source, definition.sourcePath, componentsDir);
    }
    if (!minify) return source;
    return await minifyJavaScriptAsync(source, { internalProperties: INTERNAL_PROPERTIES });
  } catch (err) {
    throw AppError.fromError(err, ErrorCode.BUILD_ERROR, { key: definition.key, sourcePath: definition.sourcePath });
  }
}

export async function emitLazyClientModule(
  baseName: string,
  sourcePath: string,
  placeholder: string,
  source: string,
): Promise<string> {
  if (!source.includes(placeholder)) {
    throw new AppError(`Lazy module placeholder '${placeholder}' is missing`, ErrorCode.BUILD_ERROR, { key: baseName, sourcePath });
  }
  const moduleSource = await readFileContent(join(config.dirs.components, sourcePath));
  const bundled = await bundleClientScript(moduleSource, sourcePath, config.dirs.components);
  const minified = await minifyJavaScriptAsync(bundled, { internalProperties: INTERNAL_PROPERTIES });
  const fileName = await emitHashedTextAsset(join(config.dirs.dist, "assets", "js"), baseName, ".js", minified);
  return source.replaceAll(placeholder, `/assets/js/${fileName}`);
}
