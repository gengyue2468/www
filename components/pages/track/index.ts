import { html, nothing } from "lit";
import { PageElement } from "../../hooks/page-element.ts";
import { Marquee } from "../../hooks/marquee.ts";
import { useRequest } from "../../hooks/use-request.ts";
import { usePager } from "../../hooks/use-pager.ts";
import { notifyError } from "../../lib/toast.ts";
import { formatShortTime } from "../../lib/time.ts";
import { fnv1a } from "../../lib/hash.ts";
import { requestJson } from "../../lib/request.ts";
import type { RecentTrack, RecentTracksResponse } from "../../types/api.ts";

(() => {
  const tagName = "track-page";
  if (customElements.get(tagName)) return;

  const pageSize = 20;
  const REQUEST_TIMEOUT = 12000;

  type PlayedTrack = RecentTrack & { name: string };

  interface TrackEntry {
    key: string;
    name: string;
    featured: boolean;
    imageUrl: string | null;
    imageAlt: string;
    url: string | null;
    playedAtIso: string | null;
    playedAtText: string;
    title: string;
    meta: string;
  }

  const safeImage = (value: unknown): string | null => {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  };
  const trackKey = (track: PlayedTrack, index: number) =>
    `${track.trackId || track.name || "track"}:${track.playedAt || "unknown"}:${index}`;
  const hashKey = (value: string) => fnv1a(value);

  class TrackPage extends PageElement {
    static properties = {
      entries: { state: true },
      message: { state: true },
      retryVisible: { state: true },
      sentinelVisible: { state: true },
    };

    declare entries: TrackEntry[];
    declare message: string;
    declare retryVisible: boolean;
    declare sentinelVisible: boolean;

    beforeCursor: number | null = null;
    failed = false;
    loaded = false;
    hasMore = true;
    tileIndex = 0;
    sinceFeatured = 0;
    seen = new Set<string>();
    marquees = new Map<Element, Marquee>();

    task = useRequest(this);
    pager = usePager({
      selector: "[data-track-sentinel]",
      getController: () => this.controller,
      query: (selector) => this.querySelector(selector),
      canLoad: () => !this.task.active && !this.failed && this.hasMore,
      load: () => {
        void this.load();
      },
    });

    constructor() {
      super();
      this.entries = [];
      this.message = "Loading tracks…";
      this.retryVisible = false;
      this.sentinelVisible = false;
      this.seen = new Set();
      this.beforeCursor = null;
      this.hasMore = true;
      this.tileIndex = 0;
      this.sinceFeatured = 0;
      this.marquees = new Map();
    }

    protected onConnect() {
      const controller = this.controller;
      this.pager.setup(controller);
      this.syncMarquees();
      this.syncSentinel();
      void this.load();
    }

    protected onDisconnect() {
      this.task.cancel();
      this.pager.disconnect();
      for (const marquee of this.marquees?.values() || []) marquee.disconnect();
      this.marquees = new Map();
    }

    updated(changed: Map<PropertyKey, unknown>) {
      if (changed.has("entries")) {
        this.syncMarquees();
        this.syncSentinel();
      }
      if (changed.has("sentinelVisible")) this.syncSentinel();
    }

    handleRetry = () => {
      void this.load();
    };

    syncMarquees() {
      if (!this.isConnected) return;
      const entries = this.querySelectorAll<HTMLElement>(
        "[data-track-list] > .track-entry",
      );
      const retained = new Set<Element>();
      for (const entry of entries) {
        retained.add(entry);
        if (this.marquees.has(entry)) continue;
        const marquee = new Marquee(entry, entry);
        marquee.connect();
        this.marquees.set(entry, marquee);
      }
      for (const [entry, marquee] of this.marquees) {
        if (retained.has(entry)) continue;
        marquee.disconnect();
        this.marquees.delete(entry);
      }
    }

    syncSentinel() {
      if (!this.controller || !this.sentinelVisible) {
        this.pager.unobserve();
        return;
      }
      this.pager.observe();
    }

    shouldFeature(key: string, hasImage: boolean) {
      const index = this.tileIndex++;
      if (!hasImage) {
        this.sinceFeatured++;
        return false;
      }
      if (index === 0) {
        this.sinceFeatured = 0;
        return true;
      }
      const gap = 4 + (hashKey(key) % 4);
      if (this.sinceFeatured >= gap) {
        this.sinceFeatured = 0;
        return true;
      }
      this.sinceFeatured++;
      return false;
    }

    buildEntry(track: PlayedTrack, key: string): TrackEntry {
      const imageUrl = safeImage(track.image);
      const featured = this.shouldFeature(key, Boolean(imageUrl));
      const url =
        typeof track.url === "string" &&
        /^https:\/\/open\.spotify\.com\/track\/[A-Za-z0-9]+/.test(track.url)
          ? track.url
          : track.trackId
            ? `https://open.spotify.com/track/${encodeURIComponent(track.trackId)}`
            : null;
      const date =
        Number(track.playedAt) > 0
          ? new Date(Number(track.playedAt) * 1000)
          : null;
      const validDate = date && Number.isFinite(date.getTime()) ? date : null;
      const artists = Array.isArray(track.artists)
        ? track.artists.join(", ")
        : "Unknown artist";
      return {
        key,
        name: track.name,
        featured,
        imageUrl,
        imageAlt: `${track.album || track.name} album artwork`,
        url,
        playedAtIso: validDate ? validDate.toISOString() : null,
        playedAtText: validDate ? formatShortTime(validDate) : "",
        title: track.name,
        meta: `${artists}${track.album ? ` / ${track.album}` : ""}`,
      };
    }

    async load() {
      await this.task.run({
        canStart: () => this.hasMore,
        request: (signal) => {
          const query = new URLSearchParams({ limit: String(pageSize) });
          if (this.beforeCursor != null)
            query.set("before", String(this.beforeCursor));
          return requestJson<RecentTracksResponse>(`/spotify/recent?${query}`, {
            api: true,
            signal,
            timeout: REQUEST_TIMEOUT,
            label: "Recent tracks",
          });
        },
        onStart: () => {
          this.failed = false;
          this.retryVisible = false;
          this.pager.unobserve();
          this.sentinelVisible = false;
          this.message = this.loaded
            ? "Loading more tracks…"
            : "Loading tracks…";
        },
        onSuccess: (data) => {
          if (!data || !Array.isArray(data.tracks))
            throw new Error("Invalid recent tracks response");
          const tracks = data.tracks.filter((track): track is PlayedTrack =>
            Boolean(track && typeof track.name === "string"),
          );
          const additions: TrackEntry[] = [];
          for (const [index, track] of tracks.entries()) {
            const key = trackKey(track, index);
            if (this.seen.has(key)) continue;
            additions.push(this.buildEntry(track, key));
            this.seen.add(key);
          }
          if (additions.length) this.entries = [...this.entries, ...additions];

          const nextBefore = Number.isFinite(Number(data.before))
            ? Number(data.before)
            : null;
          if (
            this.beforeCursor != null &&
            nextBefore != null &&
            nextBefore >= this.beforeCursor
          )
            throw new Error("Pagination did not move backward");
          this.beforeCursor = nextBefore;
          this.hasMore = data.hasMore === true && nextBefore != null;
          this.loaded = true;
          this.message = this.seen.size ? "" : "No recently played tracks.";
        },
        onError: (error) => {
          this.failed = true;
          this.message = this.loaded
            ? "Could not load more tracks. The loaded tracks are still here."
            : "Recent tracks are unavailable. Please try again.";
          this.retryVisible = true;
          notifyError(
            this.loaded
              ? "Failed to load more tracks."
              : "Failed to load tracks.",
            error,
          );
        },
        onFinally: () => {
          const showSentinel = this.hasMore && !this.failed;
          if (this.sentinelVisible !== showSentinel)
            this.sentinelVisible = showSentinel;
          else this.syncSentinel();
        },
      });
    }

    renderEntry(entry: TrackEntry) {
      const linkContent = html` ${
          entry.imageUrl
            ? html`<img
                class="track-art"
                src=${entry.imageUrl}
                alt=${entry.imageAlt}
                loading="lazy"
                decoding="async"
              />`
            : html`<span class="track-art track-art-empty">♪</span>`
        }
        ${
          entry.playedAtIso
            ? html`<time class="track-played" datetime=${entry.playedAtIso}
                >${entry.playedAtText}</time
              >`
            : nothing
        }
        <span class="track-overlay">
          <strong class="ui-marquee track-title" data-marquee
            ><span data-marquee-lane
              ><span data-marquee-source>${entry.title}</span
              ><span data-marquee-clone aria-hidden="true" hidden></span></span
          ></strong>
          <span class="ui-marquee track-meta" data-marquee
            ><span data-marquee-lane
              ><span data-marquee-source>${entry.meta}</span
              ><span data-marquee-clone aria-hidden="true" hidden></span
            ></span> </span
        ></span>`;
      return html` <article
        class=${entry.featured ? "track-entry is-featured" : "track-entry"}
      >
        ${
          entry.url
            ? html`<a
                class="track-link"
                href=${entry.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label=${`在 Spotify 打开：${entry.name}`}
                >${linkContent}</a
              >`
            : html`<div class="track-link">${linkContent}</div>`
        }
      </article>`;
    }

    render() {
      return html` <div class="track-list" data-track-list>
          ${this.entries.map((entry) => this.renderEntry(entry))}
        </div>
        <p
          class="track-message"
          data-track-message
          role="status"
          aria-live="polite"
          ?hidden=${!this.message}
        >
          ${this.message}
        </p>
        <div
          class="track-sentinel"
          data-track-sentinel
          aria-hidden="true"
          ?hidden=${!this.sentinelVisible}
        ></div>
        <div class="track-controls">
          <button
            class="ui-link-btn"
            data-track-retry
            type="button"
            ?hidden=${!this.retryVisible}
            @click=${this.handleRetry}
          >
            Retry
          </button>
        </div>`;
    }
  }

  customElements.define(tagName, TrackPage);
})();
