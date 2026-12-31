import { PageElement } from "../../hooks/page-element.ts";
import { createLazy } from "../../hooks/use-lazy.ts";
import "../../content/image-viewer.ts";
import "../../content/code-block.ts";
import "../../ui/dialog.ts";
import { TIME_ZONE } from "../../lib/time.ts";
import type { Memo } from "../../types/api.ts";
import {
  getCurrentMonth,
  type CalendarRange,
  type TagItem,
} from "./calendar.ts";
import { Feed } from "./feed.ts";
import { Sidebar } from "./sidebar.ts";
import { renderView } from "./view.ts";

const RENDERER_URL = "__MEMOS_MARKDOWN_URL__";
const lazyRenderer = createLazy<{ renderMemo: (memo: Memo) => HTMLElement }>(
  () => import(RENDERER_URL),
);

(() => {
  const tagName = "memos-feed";
  if (customElements.get(tagName)) return;

  class MemosFeed extends PageElement {
    static properties = {
      statusMessage: { state: true },
      retryVisible: { state: true },
      retryDisabled: { state: true },
      sentinelVisible: { state: true },
      calendarEnabled: { state: true },
      calendarMonth: { state: true },
      calendarDays: { state: true },
      calendarRange: { state: true },
      calendarLoading: { state: true },
      selectedDate: { state: true },
      tagsCount: { state: true },
      tagsTop: { state: true },
      tagsAll: { state: true },
      tagsMessage: { state: true },
      tagsRetryVisible: { state: true },
    };

    declare statusMessage: string;
    declare retryVisible: boolean;
    declare retryDisabled: boolean;
    declare sentinelVisible: boolean;
    declare calendarEnabled: boolean;
    declare calendarMonth: string;
    declare calendarDays: Record<string, number>;
    declare calendarRange: CalendarRange | null;
    declare calendarLoading: boolean;
    declare selectedDate: string | null;
    declare tagsCount: number;
    declare tagsTop: TagItem[];
    declare tagsAll: TagItem[];
    declare tagsMessage: string;
    declare tagsRetryVisible: boolean;
    declare timeZone: string;

    feed: Feed | null = null;
    sidebar: Sidebar | null = null;

    constructor() {
      super();
      this.classList.add("ui-editorial");
      this.statusMessage = "Loading Memos...";
      this.retryVisible = false;
      this.retryDisabled = false;
      this.sentinelVisible = false;
      this.calendarEnabled = false;
      this.timeZone = TIME_ZONE;
      this.calendarMonth = getCurrentMonth(this.timeZone);
      this.calendarDays = {};
      this.calendarRange = null;
      this.calendarLoading = false;
      this.selectedDate = null;
      this.tagsCount = 0;
      this.tagsTop = [];
      this.tagsAll = [];
      this.tagsMessage = "";
      this.tagsRetryVisible = false;
    }

    loadRenderer() {
      return lazyRenderer();
    }

    protected onConnect() {
      const controller = this.controller;
      this.feed ||= new Feed(this);
      this.sidebar ||= new Sidebar(this, this.timeZone);
      this.sidebar.connect(controller);
      this.feed.connect(controller);
    }

    protected onDisconnect() {
      this.sidebar?.disconnect();
      this.feed?.disconnect();
    }

    updated(changed: Map<PropertyKey, unknown>) {
      if (
        changed.has("tagsTop") ||
        changed.has("tagsAll") ||
        changed.has("calendarEnabled")
      ) {
        this.sidebar?.scheduleTagFit();
      }
    }

    monthInRange(month: string) {
      return this.sidebar ? this.sidebar.monthInRange(month) : false;
    }

    resetFeed() {
      this.feed?.reset();
    }

    reloadFeed() {
      void this.feed?.load();
    }

    handleRetry = () => {
      void this.feed?.load();
    };

    handleCalendarPrev = () => {
      this.sidebar?.moveCalendar(-1);
    };

    handleCalendarNext = () => {
      this.sidebar?.moveCalendar(1);
    };

    handleTagsRetry = () => {
      void this.sidebar?.loadTags();
    };

    handleTagsOpen = () => {
      this.sidebar?.openTags();
    };

    handleClearDateFilter = () => {
      this.sidebar?.clearDateFilter();
    };

    handleSelectDate = (date: string) => {
      this.sidebar?.selectDate(date);
    };

    render() {
      return renderView({
        calendarEnabled: this.calendarEnabled,
        calendarMonth: this.calendarMonth,
        calendarDays: this.calendarDays,
        calendarLoading: this.calendarLoading,
        selectedDate: this.selectedDate,
        tagsCount: this.tagsCount,
        tagsTop: this.tagsTop,
        tagsAll: this.tagsAll,
        tagsMessage: this.tagsMessage,
        tagsRetryVisible: this.tagsRetryVisible,
        statusMessage: this.statusMessage,
        sentinelVisible: this.sentinelVisible,
        retryVisible: this.retryVisible,
        retryDisabled: this.retryDisabled,
        monthInRange: (month) => this.monthInRange(month),
        onCalendarPrev: this.handleCalendarPrev,
        onCalendarNext: this.handleCalendarNext,
        onSelectDate: this.handleSelectDate,
        onTagsOpen: this.handleTagsOpen,
        onTagsRetry: this.handleTagsRetry,
        onClearDateFilter: this.handleClearDateFilter,
        onRetry: this.handleRetry,
      });
    }
  }

  customElements.define(tagName, MemosFeed);
})();
