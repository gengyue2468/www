import { LitElement, html, nothing, unsafeCSS } from "lit";
import styles from "./now-playing.css" with { type: "text" };
import { Marquee } from "../hooks/marquee.ts";
import { formatTime } from "../lib/time.ts";
import type { NowPlayingTrack } from "../types/api.ts";
import {
  artistText,
  coverUrl,
  createPoller,
  formatDuration,
  playedAtDate,
} from "./poller.ts";

interface PlaybackSample {
  position: number;
  duration: number;
  observedAt: number;
}

const COMPONENT_TAG = "now-playing-card";

const COMPONENT_STYLES = unsafeCSS(styles);

(() => {
  const tagName = COMPONENT_TAG;
  if (customElements.get(tagName)) return;

  const poller = createPoller();

  class NowPlayingCard extends LitElement {
    static styles = COMPONENT_STYLES;
    static properties = {
      track: { state: true },
      unavailable: { state: true },
    };

    declare track: NowPlayingTrack | null | undefined;
    declare unavailable: boolean;
    playback: PlaybackSample | null = null;
    progressClock: ReturnType<typeof setInterval> | null = null;
    renderedTrackKey = "";
    pendingSwitch = false;
    marqueeController: Marquee | null = null;
    scheduleMarquees?: () => void;

    constructor() {
      super();
      this.track = undefined;
      this.unavailable = false;
      this.playback = null;
      this.progressClock = null;
      this.renderedTrackKey = "";
      this.pendingSwitch = false;
    }

    connectedCallback() {
      super.connectedCallback();
      this.marqueeController?.connect();
      poller.attach(this);
    }

    disconnectedCallback() {
      this.stopProgressClock();
      this.marqueeController?.disconnect();
      poller.detach(this);
      super.disconnectedCallback();
    }

    firstUpdated() {
      this.marqueeController = new Marquee(this.renderRoot as ShadowRoot, this);
      this.scheduleMarquees = this.marqueeController.schedule;
      if (this.isConnected) this.marqueeController.connect();
      this.syncProgressClock();
    }

    updated(changed: Map<PropertyKey, unknown>) {
      super.updated(changed);
      if (!changed.has("track") && !changed.has("unavailable")) return;
      const track = this.track;
      const cover = coverUrl(track?.image);
      const image =
        this.renderRoot.querySelector<HTMLImageElement>("[data-image]");
      if (image) {
        if (cover) {
          image.hidden = false;
          if (image.getAttribute("src") !== cover) {
            if (this.pendingSwitch) image.setAttribute("data-loading", "");
            image.src = cover;
            if (image.complete && image.naturalWidth > 0)
              image.removeAttribute("data-loading");
          }
        } else {
          image.hidden = true;
          image.removeAttribute("data-loading");
          image.removeAttribute("src");
        }
      }
      const card = this.renderRoot.querySelector<HTMLElement>("[data-card]");
      if (card && this.pendingSwitch) {
        card.removeAttribute("data-switching");
        void card.offsetWidth;
        card.setAttribute("data-switching", "");
      }
      this.pendingSwitch = false;
      this.syncProgressClock();
      this.scheduleMarquees?.();
    }

    handleAnimationEnd = (event: AnimationEvent) => {
      if (
        event.animationName === "now-playing-enter" &&
        event.currentTarget instanceof HTMLElement
      ) {
        event.currentTarget.removeAttribute("data-switching");
      }
    };

    handleImageLoad = () => {
      this.renderRoot
        .querySelector("[data-image]")
        ?.removeAttribute("data-loading");
    };

    handleImageError = () => {
      const image =
        this.renderRoot.querySelector<HTMLImageElement>("[data-image]");
      if (!image) return;
      image.removeAttribute("data-loading");
      image.hidden = true;
      image.removeAttribute("src");
    };

    syncMarqueeVisibility() {
      this.marqueeController?.syncVisibility();
    }

    stopProgressClock() {
      if (this.progressClock === null) return;
      clearInterval(this.progressClock);
      this.progressClock = null;
    }

    syncProgressClock() {
      this.stopProgressClock();
      if (!this.playback) {
        const card = this.renderRoot.querySelector<HTMLElement>("[data-card]");
        card?.style.removeProperty("--playback-progress");
        card?.removeAttribute("data-progress-jump");
        const progress =
          this.renderRoot.querySelector<HTMLProgressElement>("[data-progress]");
        if (progress) {
          progress.value = 0;
          progress.removeAttribute("aria-valuetext");
        }
        return;
      }
      if (document.visibilityState !== "visible") return;
      this.updateProgress();
      if (
        this.isConnected &&
        document.visibilityState === "visible" &&
        this.playback.position < this.playback.duration
      ) {
        this.progressClock = setInterval(() => this.updateProgress(), 1000);
      }
    }

    updateProgress() {
      const sample = this.playback;
      const progress =
        this.renderRoot.querySelector<HTMLProgressElement>("[data-progress]");
      if (!sample || !progress) return;
      const position = Math.min(
        sample.duration,
        sample.position + Math.max(0, performance.now() - sample.observedAt),
      );
      progress.max = sample.duration;
      progress.value = position;
      const card = this.renderRoot.querySelector<HTMLElement>("[data-card]");
      if (card) {
        const ratio = position / sample.duration;
        const rawPrevious = card.style.getPropertyValue("--playback-progress");
        const previous = rawPrevious === "" ? 0 : Number(rawPrevious);
        const jump =
          rawPrevious === "" || ratio < previous || ratio - previous > 0.03;
        card.toggleAttribute("data-progress-jump", jump);
        if (rawPrevious === "") void card.offsetWidth;
        card.style.setProperty("--playback-progress", `${ratio}`);
      }
      progress.setAttribute(
        "aria-valuetext",
        `${formatDuration(position)} / ${formatDuration(sample.duration)}`,
      );
      if (position >= sample.duration) {
        this.stopProgressClock();
      }
    }

    renderTrack(track: NowPlayingTrack) {
      const playing = !!track.nowplaying && !track.playbackStale;
      const nextKey = `${track.name}\0${artistText(track)}\0${track.album || ""}\0${coverUrl(track.image) || ""}`;
      const switched = Boolean(
        this.renderedTrackKey && this.renderedTrackKey !== nextKey,
      );
      this.renderedTrackKey = nextKey;
      this.pendingSwitch = switched;
      const validProgress =
        playing &&
        typeof track.progressMs === "number" &&
        Number.isFinite(track.progressMs) &&
        track.progressMs >= 0 &&
        typeof track.durationMs === "number" &&
        Number.isFinite(track.durationMs) &&
        track.durationMs > 0;
      this.playback = validProgress
        ? {
            position: Math.min(track.progressMs!, track.durationMs!),
            duration: track.durationMs!,
            observedAt: poller.observedAt,
          }
        : null;
      this.track = track;
      this.unavailable = false;
    }

    renderUnavailable() {
      this.pendingSwitch = false;
      this.playback = null;
      this.track = null;
      this.unavailable = true;
    }

    render() {
      const track = this.track;
      const unavailable = this.unavailable;
      const playing = !!track?.nowplaying && !track?.playbackStale;
      const playedAt =
        !playing && !unavailable && track ? playedAtDate(track) : null;
      const status = unavailable
        ? "Offline."
        : !track
          ? "Now playing:"
          : playing
            ? "Now playing:"
            : playedAt
              ? "Offline. Last played"
              : "Offline. Last played:";
      const trackName = unavailable
        ? "Unavailable"
        : track
          ? track.name
          : "Loading...";
      const meta = unavailable
        ? "Listening activity could not be loaded."
        : track
          ? "By " + artistText(track) + (track.album ? " / " + track.album : "")
          : "Fetching...";
      const contextUrl =
        playing &&
        typeof track?.contextUrl === "string" &&
        /^https:\/\/open\.spotify\.com\//.test(track.contextUrl)
          ? track.contextUrl
          : null;
      const contextSource =
        typeof track?.contextType === "string" &&
        ["playlist", "album", "artist"].includes(track.contextType)
          ? track.contextType
          : "source";
      const contextLabel = contextUrl
        ? `Now playing: open current ${contextSource} on Spotify`
        : nothing;
      const linkUrl =
        typeof track?.url === "string" && track.url ? track.url : nothing;
      const validProgress =
        playing &&
        typeof track?.progressMs === "number" &&
        Number.isFinite(track.progressMs) &&
        track.progressMs >= 0 &&
        typeof track?.durationMs === "number" &&
        Number.isFinite(track.durationMs) &&
        track.durationMs > 0;
      const cardState =
        track || unavailable ? (playing ? "playing" : "recent") : nothing;
      const playedAtIso = playedAt ? playedAt.toISOString() : nothing;
      const playedAtText = playedAt ? formatTime(playedAt) : "";
      const busy = !track && !unavailable ? "true" : "false";

      return html` <p class="status">
          <a
            class="context-link"
            data-context-link
            target="_blank"
            rel="noopener noreferrer"
            href=${contextUrl || nothing}
            aria-label=${contextLabel}
            ><span data-status>${status}</span></a
          ><span data-played-at-caption ?hidden=${!playedAt}>
            (At
            <time data-played-at datetime=${playedAtIso}>${playedAtText}</time
            >):</span
          >
        </p>
        <a
          class="card link"
          data-card
          data-link
          target="_blank"
          rel="noopener noreferrer"
          aria-live="polite"
          aria-busy=${busy}
          href=${linkUrl}
          data-state=${cardState}
          ?data-progress-active=${validProgress}
          @animationend=${this.handleAnimationEnd}
        >
          <svg class="spotify-mark" aria-hidden="true" viewBox="0 0 16 16">
            <path
              fill="currentColor"
              d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0m3.669 11.538a.5.5 0 0 1-.686.165c-1.879-1.147-4.243-1.407-7.028-.77a.499.499 0 0 1-.222-.973c3.048-.696 5.662-.397 7.77.892a.5.5 0 0 1 .166.686m.979-2.178a.624.624 0 0 1-.858.205c-2.15-1.321-5.428-1.704-7.972-.932a.625.625 0 0 1-.362-1.194c2.905-.881 6.517-.454 8.986 1.063a.624.624 0 0 1 .206.858m.084-2.268C10.154 5.56 5.9 5.419 3.438 6.166a.748.748 0 1 1-.434-1.432c2.825-.857 7.523-.692 10.492 1.07a.747.747 0 1 1-.764 1.288"
            />
          </svg>
          <span class="cover" aria-hidden="true"
            ><img
              data-image
              alt=""
              width="80"
              height="80"
              loading="eager"
              hidden
              @load=${this.handleImageLoad}
              @error=${this.handleImageError}
          /></span>
          <span class="copy">
            <strong class="track marquee" data-marquee>
              <span class="marquee-lane" data-marquee-lane>
                <span class="marquee-text" data-marquee-source data-track
                  >${trackName}</span
                >
                <span
                  class="marquee-text marquee-clone"
                  data-marquee-clone
                  aria-hidden="true"
                  hidden
                ></span>
              </span>
            </strong>
            <span class="meta marquee" data-marquee>
              <span class="marquee-lane" data-marquee-lane>
                <span class="marquee-text" data-marquee-source data-meta
                  >${meta}</span
                >
                <span
                  class="marquee-text marquee-clone"
                  data-marquee-clone
                  aria-hidden="true"
                  hidden
                ></span>
              </span>
            </span>
          </span>
          <progress
            class="progress"
            data-playback
            data-progress
            max="1"
            value="0"
            aria-label="Playback progress"
            aria-live="off"
            ?hidden=${!validProgress}
          ></progress>
          <span class="activity">
            <svg
              class="mode-icon"
              data-shuffle
              role="img"
              aria-label="Shuffle on"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              ?hidden=${!(playing && track?.shuffle === true)}
            >
              <path
                d="m18 3 3 3-3 3M18 15l3 3-3 3M3 6h3c5 0 7 12 12 12h3M3 18h3c1.8 0 3.2-1.5 4.5-3.5M13.5 9.5C14.8 7.5 16.2 6 18 6h3"
              />
            </svg>
            <svg
              class="mode-icon"
              data-repeat
              role="img"
              aria-label="Repeat all"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              ?hidden=${!(playing && track?.repeat === "context")}
            >
              <path
                d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"
              />
            </svg>
            <svg
              class="mode-icon"
              data-repeat-one
              role="img"
              aria-label="Repeat one"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              ?hidden=${!(playing && track?.repeat === "track")}
            >
              <path
                d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3m7-8 2-1v6"
              />
            </svg>
            <svg
              class="wave"
              aria-hidden="true"
              fill="currentColor"
              viewBox="0 0 24 24"
              width="32"
              height="32"
            >
              <rect x="2.5" y="6" width="2" height="12" rx="0.5" />
              <rect x="8.5" y="6" width="2" height="12" rx="0.5" />
              <rect x="14.5" y="6" width="2" height="12" rx="0.5" />
              <rect x="20.5" y="6" width="2" height="12" rx="0.5" />
            </svg>
          </span>
        </a>`;
    }
  }

  customElements.define(tagName, NowPlayingCard);
})();
