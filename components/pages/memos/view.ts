import { html, nothing } from "lit";
import {
  buildCells,
  formatDate,
  formatMonth,
  getWeekdays,
  shiftMonth,
  validMonth,
  type TagItem,
} from "./calendar.ts";

interface ViewHost {
  calendarEnabled: boolean;
  calendarMonth: string;
  calendarDays: Record<string, number>;
  calendarLoading: boolean;
  selectedDate: string | null;
  tagsCount: number;
  tagsTop: TagItem[];
  tagsAll: TagItem[];
  tagsMessage: string;
  tagsRetryVisible: boolean;
  statusMessage: string;
  sentinelVisible: boolean;
  retryVisible: boolean;
  retryDisabled: boolean;
  monthInRange(month: string): boolean;
  onCalendarPrev(): void;
  onCalendarNext(): void;
  onSelectDate(date: string): void;
  onTagsOpen(): void;
  onTagsRetry(): void;
  onClearDateFilter(): void;
  onRetry(): void;
}

const renderTag = (tag: TagItem) =>
  html`<span
    class="memos-tag"
    style=${`--tag-size: ${tag.size}`}
    title=${tag.title}
    >#${tag.name}</span
  >`;

export function renderView(host: ViewHost) {
  const cells = validMonth(host.calendarMonth)
    ? buildCells({
        month: host.calendarMonth,
        days: host.calendarDays,
        selectedDate: host.selectedDate,
      })
    : [];
  const weekdays = getWeekdays();
  const prevDisabled =
    host.calendarLoading ||
    !host.monthInRange(shiftMonth(host.calendarMonth, -1));
  const nextDisabled =
    host.calendarLoading ||
    !host.monthInRange(shiftMonth(host.calendarMonth, 1));

  return html` <aside
      class="ui-editorial-aside ui-editorial-aside--sticky memos-calendar"
      data-memos-calendar
      aria-label="Calendar"
      ?hidden=${!host.calendarEnabled}
    >
      <div class="memos-calendar-header">
        <button
          class="ui-icon-btn memos-calendar-nav"
          data-calendar-prev
          type="button"
          aria-label="Previous month"
          ?disabled=${prevDisabled}
          @click=${host.onCalendarPrev}
        >
          ←
        </button>
        <strong class="memos-calendar-month" data-calendar-month
          >${
            validMonth(host.calendarMonth)
              ? formatMonth(host.calendarMonth)
              : ""
          }</strong
        >
        <button
          class="ui-icon-btn memos-calendar-nav"
          data-calendar-next
          type="button"
          aria-label="Next month"
          ?disabled=${nextDisabled}
          @click=${host.onCalendarNext}
        >
          →
        </button>
      </div>
      <div
        class="memos-calendar-weekdays"
        data-calendar-weekdays
        aria-hidden="true"
      >
        ${weekdays.map(
          (label) => html`<span class="memos-calendar-weekday">${label}</span>`,
        )}
      </div>
      <div
        class="memos-calendar-grid"
        data-calendar-grid
        role="grid"
        aria-label="View by date"
      >
        ${cells.map((cell) => {
          if (cell.outside)
            return html`<span
              class="memos-calendar-day is-outside-month"
              aria-hidden="true"
              >${cell.number}</span
            >`;
          if (!cell.count)
            return html`<span
              class=${`memos-calendar-day${cell.selected ? " is-selected" : ""}`}
              role="gridcell"
              aria-hidden="true"
              ><span class="memos-calendar-day-number">${cell.day}</span></span
            >`;
          return html`<button
            class=${`memos-calendar-day has-memos${cell.selected ? " is-selected" : ""}`}
            type="button"
            role="gridcell"
            aria-pressed=${String(cell.selected)}
            aria-label=${cell.ariaLabel}
            title=${`${cell.count} memo`}
            style=${`--memo-day-shade: ${cell.shade}`}
            @click=${() => host.onSelectDate(cell.date)}
          >
            <span class="memos-calendar-day-number">${cell.day}</span>
          </button>`;
        })}
      </div>
      <div
        class="memos-tag-cloud"
        data-memos-tags
        ?hidden=${!host.calendarEnabled}
      >
        <h2>Tags</h2>
        <button
          class="memos-tag-open"
          data-memos-tags-open
          type="button"
          aria-label="View all tags"
          ?hidden=${host.tagsCount === 0}
          @click=${host.onTagsOpen}
        >
          <span class="memos-tag-list" data-memos-tags-list
            >${host.tagsTop.map(renderTag)}</span
          >
        </button>
        <p
          class="memos-tag-message"
          data-memos-tags-message
          role="status"
          ?hidden=${!host.tagsMessage}
        >
          ${host.tagsMessage}
        </p>
        <button
          class="ui-link-btn"
          data-memos-tags-retry
          type="button"
          ?hidden=${!host.tagsRetryVisible}
          @click=${host.onTagsRetry}
        >
          Retry
        </button>
      </div>
    </aside>
    <site-dialog
      data-memos-tags-dialog
      label="All memo tags"
      close-label="Close tags"
      dialog-class="memos-tag-dialog"
    >
      <h2>Tags</h2>
      <div class="memos-tag-list memos-tag-dialog-list" data-memos-tags-all>
        ${host.tagsAll.map(renderTag)}
      </div>
    </site-dialog>
    <div class="ui-editorial-main">
      <div
        class="memos-date-filter"
        data-memos-date-filter
        ?hidden=${!host.selectedDate}
      >
        <time data-memos-filter-date datetime=${host.selectedDate || nothing}
          >${host.selectedDate ? formatDate(host.selectedDate) : ""}</time
        >
        <button
          class="ui-icon-btn memos-filter-clear"
          data-memos-filter-clear
          type="button"
          aria-label="清除筛选"
          @click=${host.onClearDateFilter}
        >
          ×
        </button>
      </div>
      <div class="memos-list" data-memos-list></div>
      <p
        class="memos-status"
        data-memos-status
        role="status"
        aria-live="polite"
        ?hidden=${!host.statusMessage}
      >
        ${host.statusMessage}
      </p>
      <div
        class="memos-sentinel"
        data-memos-sentinel
        aria-hidden="true"
        ?hidden=${!host.sentinelVisible}
      ></div>
      <div class="memos-controls">
        <button
          class="ui-link-btn"
          data-memos-retry
          type="button"
          ?hidden=${!host.retryVisible}
          ?disabled=${host.retryDisabled}
          @click=${host.onRetry}
        >
          Retry
        </button>
      </div>
    </div>`;
}
