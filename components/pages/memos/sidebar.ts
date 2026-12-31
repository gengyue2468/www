import { useMedia, type MediaHandle } from "../../hooks/use-media.ts";
import { useRequest, type Task } from "../../hooks/use-request.ts";
import { requestJson } from "../../lib/request.ts";
import { notifyError } from "../../lib/toast.ts";
import type {
  MemosCalendarResponse,
  MemosTagsResponse,
} from "../../types/api.ts";
import type { DialogElement } from "../../types/elements.ts";
import {
  buildTags,
  fitTags,
  monthOf,
  shiftMonth,
  validDate,
  validMonth,
  type CalendarRange,
  type TagItem,
} from "./calendar.ts";

const REQUEST_TIMEOUT = 12000;

interface SidebarHost {
  controller: AbortController | null;
  calendarEnabled: boolean;
  calendarMonth: string;
  calendarDays: Record<string, number>;
  calendarRange: CalendarRange | null;
  calendarLoading: boolean;
  selectedDate: string | null;
  tagsCount: number;
  tagsTop: TagItem[];
  tagsAll: TagItem[];
  tagsMessage: string;
  tagsRetryVisible: boolean;
  querySelector(selectors: string): Element | null;
  resetFeed(): void;
  reloadFeed(): void;
}

interface CalendarCacheEntry {
  days: Record<string, number>;
  range: CalendarRange;
}

/**
 * Calendar + tags sidebar: month pagination with cache, media-query mount at
 * desktop widths, tag cloud sizing and dialog state.
 */
export class Sidebar {
  private readonly host: SidebarHost;
  private readonly timeZone: string;
  private readonly tagTask: Task;
  private readonly calendarTask: Task;
  private cache = new Map<string, CalendarCacheEntry>();
  private tagsLoaded = false;
  private tagsObserver: ResizeObserver | null = null;
  private tagsFrame: number | null = null;
  private media: MediaHandle | null = null;
  private tagsList: HTMLElement | null = null;
  private tagsAllEl: HTMLElement | null = null;
  private tagsDialog: DialogElement | null = null;

  constructor(host: SidebarHost, timeZone: string) {
    this.host = host;
    this.timeZone = timeZone;
    this.tagTask = useRequest(host);
    this.calendarTask = useRequest(host);
  }

  connect(controller: AbortController | null): void {
    this.tagsList = this.querySelector("[data-memos-tags-list]");
    this.tagsAllEl = this.querySelector("[data-memos-tags-all]");
    this.tagsDialog = this.querySelector("[data-memos-tags-dialog]");
    this.observeTags(controller);
    document.fonts?.ready.then(() => this.scheduleTagFit());
    this.setupMedia();
  }

  disconnect(): void {
    this.disableCalendar();
    this.media?.disconnect();
    this.media = null;
    this.tagsObserver?.disconnect();
    this.tagsObserver = null;
    if (this.tagsFrame != null) cancelAnimationFrame(this.tagsFrame);
    this.tagsFrame = null;
  }

  openTags(): void {
    if (
      !this.tagsDialog ||
      typeof this.tagsDialog.showModal !== "function" ||
      this.tagsDialog.open
    )
      return;
    this.tagsDialog.showModal();
    this.scheduleTagFit();
  }

  monthInRange(month: string): boolean {
    const range = this.host.calendarRange;
    if (!range) return false;
    const first = range.firstDate ? monthOf(range.firstDate) : null;
    const last = range.lastDate ? monthOf(range.lastDate) : null;
    if (!first && !last) return false;
    return (!first || month >= first) && (!last || month <= last);
  }

  moveCalendar(amount: number): void {
    const next = shiftMonth(this.host.calendarMonth, amount);
    if (!this.monthInRange(next)) return;
    this.host.calendarMonth = next;
    if (this.host.selectedDate) {
      this.host.selectedDate = null;
      this.host.resetFeed();
      this.host.reloadFeed();
    }
    void this.loadCalendar(next);
  }

  selectDate(date: string): void {
    if (!validDate(date) || this.host.selectedDate === date) return;
    this.host.selectedDate = date;
    this.host.resetFeed();
    this.host.reloadFeed();
  }

  clearDateFilter(): void {
    if (!this.host.selectedDate) return;
    this.host.selectedDate = null;
    this.host.resetFeed();
    this.host.reloadFeed();
  }

  async loadTags(): Promise<void> {
    if (!this.host.calendarEnabled || this.tagTask.active) return;
    await this.tagTask.run({
      request: (signal) =>
        requestJson<MemosTagsResponse>("/memos/tags", {
          api: true,
          signal,
          timeout: REQUEST_TIMEOUT,
          label: "Tags",
        }),
      onStart: () => {
        this.host.tagsMessage = "Loading tags…";
        this.host.tagsRetryVisible = false;
      },
      onSuccess: (data) => {
        if (!data || !Array.isArray(data.tags))
          throw new Error("Invalid tags response");
        const { count, top, all } = buildTags(data.tags);
        this.host.tagsTop = top;
        this.host.tagsAll = all;
        this.host.tagsCount = count;
        this.host.tagsMessage = count ? "" : "No tags.";
        this.tagsLoaded = true;
        this.scheduleTagFit();
      },
      onError: (error) => {
        this.host.tagsMessage = "Tags unavailable.";
        this.host.tagsRetryVisible = true;
        notifyError("Failed to load tags.", error);
      },
    });
  }

  scheduleTagFit(): void {
    if (
      !this.host.controller ||
      !this.host.calendarEnabled ||
      !this.tagsList ||
      this.tagsFrame != null
    )
      return;
    this.tagsFrame = requestAnimationFrame(() => {
      this.tagsFrame = null;
      if (!this.host.controller || !this.host.calendarEnabled) return;
      const tagsList =
        this.tagsList || this.querySelector("[data-memos-tags-list]");
      if (tagsList) fitTags(tagsList, false);
      const tagsAll =
        this.tagsAllEl || this.querySelector("[data-memos-tags-all]");
      if (this.tagsDialog?.open && tagsAll) fitTags(tagsAll, true);
    });
  }

  private async loadCalendar(month: string): Promise<void> {
    if (!this.host.calendarEnabled || !validMonth(month)) return;
    this.calendarTask.cancel();
    this.host.calendarMonth = month;
    const cached = this.cache.get(month);
    if (cached) {
      this.host.calendarLoading = false;
      this.host.calendarDays = cached.days;
      this.host.calendarRange = cached.range;
      return;
    }
    await this.calendarTask.run({
      request: (signal) => {
        const query = new URLSearchParams({ month, timeZone: this.timeZone });
        return requestJson<MemosCalendarResponse>(`/memos/calendar?${query}`, {
          api: true,
          signal,
          timeout: REQUEST_TIMEOUT,
          label: "Calendar",
        });
      },
      onStart: () => {
        this.host.calendarLoading = true;
        this.host.calendarDays = {};
      },
      onSuccess: (data) => {
        if (
          !data ||
          data.month !== month ||
          !data.days ||
          typeof data.days !== "object"
        )
          throw new Error("Invalid calendar response");
        const days: Record<string, number> = {};
        for (const [date, count] of Object.entries(data.days)) {
          if (
            date.startsWith(`${month}-`) &&
            validDate(date) &&
            Number.isFinite(Number(count)) &&
            Number(count) > 0
          ) {
            days[date] = Number(count);
          }
        }
        const firstDate =
          typeof data.firstDate === "string" && validDate(data.firstDate)
            ? data.firstDate
            : null;
        const lastDate =
          typeof data.lastDate === "string" && validDate(data.lastDate)
            ? data.lastDate
            : null;
        const range: CalendarRange = { firstDate, lastDate };
        this.host.calendarDays = days;
        this.host.calendarRange = range;
        this.cache.set(month, { days, range });
      },
      onError: (error) => {
        this.host.calendarDays = {};
        notifyError("Failed to load calendar.", error);
      },
      onFinally: () => {
        this.host.calendarLoading = false;
      },
    });
  }

  private observeTags(controller: AbortController | null): void {
    if (!controller) return;
    if (this.tagsList && typeof ResizeObserver === "function") {
      const widths = new WeakMap<Element, number>();
      this.tagsObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const width = entry.contentRect.width;
          if (width && width !== widths.get(entry.target)) {
            widths.set(entry.target, width);
            this.scheduleTagFit();
          }
        }
      });
      this.tagsObserver.observe(this.tagsList);
      if (this.tagsAllEl) this.tagsObserver.observe(this.tagsAllEl);
    } else if (this.tagsList) {
      window.addEventListener("resize", () => this.scheduleTagFit(), {
        signal: controller.signal,
      });
    }
  }

  private setupMedia(): void {
    const calendar = this.querySelector("[data-memos-calendar]");
    if (!calendar) return;
    const media = useMedia(
      "(min-width: 761px)",
      (matches) => (matches ? this.enableCalendar() : this.disableCalendar()),
      this.host.controller?.signal,
    );
    if (!media) {
      this.enableCalendar();
      return;
    }
    this.media = media;
    if (media.matches) this.enableCalendar();
    else this.disableCalendar();
  }

  private enableCalendar(): void {
    if (!this.querySelector("[data-memos-calendar]")) return;
    this.host.calendarEnabled = true;
    if (!this.tagsLoaded && !this.tagTask.active) void this.loadTags();
    else if (this.tagsLoaded) this.scheduleTagFit();
    const cached = this.cache.get(this.host.calendarMonth);
    if (cached) {
      this.host.calendarDays = cached.days;
      this.host.calendarRange = cached.range;
    } else if (!this.calendarTask.active) {
      void this.loadCalendar(this.host.calendarMonth);
    }
  }

  private disableCalendar(): void {
    this.host.calendarEnabled = false;
    this.host.calendarLoading = false;
    this.calendarTask.cancel();
    this.tagTask.cancel();
    if (this.tagsDialog?.open) this.tagsDialog.close();
  }

  private querySelector<T extends Element = HTMLElement>(
    selector: string,
  ): T | null {
    return this.host.querySelector(selector) as T | null;
  }
}
