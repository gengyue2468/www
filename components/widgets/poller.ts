import { notifyError } from "../lib/toast.ts";
import { usePoll } from "../hooks/use-poll.ts";
import { HttpError, parseRetryAfter, requestJson } from "../lib/request.ts";
import type { NowPlayingTrack } from "../types/api.ts";

interface CardLike {
  renderTrack(track: NowPlayingTrack): void;
  renderUnavailable(): void;
  syncMarqueeVisibility(): void;
  syncProgressClock(): void;
  scheduleMarquees?: () => void;
}

interface Boundary {
  key: string;
  triggered: boolean;
  attempts: number;
  position: number;
  duration: number;
  observedAt: number;
}

const placeholders = [
  "2a96cbd8b46e442fc41c2b86b821562f",
  "4128a6eb29f94943c9d206c08e625904",
  "c6f59c1e5e7240a4c0d427abd71f3dbb",
];

export const coverUrl = (url: string | null | undefined): string | null =>
  url && !placeholders.some((hash) => url.includes(hash)) ? url : null;

export const artistText = (
  track: Pick<NowPlayingTrack, "artists" | "artist"> | null | undefined,
): string => {
  const artists = Array.isArray(track?.artists)
    ? track.artists
        .filter(
          (artist: unknown) => typeof artist === "string" && artist.trim(),
        )
        .join(", ")
    : "";
  return artists || (typeof track?.artist === "string" ? track.artist : "");
};

export const formatDuration = (milliseconds: number): string => {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

export const playedAtDate = (
  track: NowPlayingTrack | null | undefined,
): Date | null => {
  const timestamp = track?.playedAt;
  const date =
    typeof timestamp === "number" && Number.isFinite(timestamp)
      ? new Date(timestamp * 1000)
      : null;
  return date && Number.isFinite(date.getTime()) ? date : null;
};

/**
 * Shared Spotify now-playing poller. All mounted cards receive the same latest
 * snapshot, while a single timer/request is used for the whole page.
 */
export function createPoller() {
  const cards = new Set<CardLike>();
  const playingInterval = 3_000;
  const staleInterval = 3_000;
  const staleMaxFastRetries = 3;
  const pausedInterval = 10_000;
  const offlineInterval = 15_000;
  const errorBaseInterval = 30_000;
  const maxErrorInterval = 60_000;
  let track: NowPlayingTrack | null = null;
  let observedAt = 0;
  let boundary: Boundary | null = null;
  let hasLoaded = false;
  let unavailable = false;
  const timer = usePoll(() => load());
  let pending: Promise<void> | null = null;
  let retryAt = 0;
  let failures = 0;
  let staleKey: string | null = null;
  let staleAttempts = 0;

  const trackKey = (value: NowPlayingTrack) =>
    JSON.stringify([
      value.id || value.url || value.name,
      artistText(value),
      value.durationMs,
    ]);
  const updateBoundary = (value: NowPlayingTrack) => {
    const valid =
      value.nowplaying &&
      !value.playbackStale &&
      typeof value.progressMs === "number" &&
      Number.isFinite(value.progressMs) &&
      value.progressMs >= 0 &&
      typeof value.durationMs === "number" &&
      Number.isFinite(value.durationMs) &&
      value.durationMs > 0;
    if (!valid) {
      boundary = null;
      return;
    }
    const key = trackKey(value);
    // A new track or a real backwards seek/repeat starts a new end boundary.
    // Repeated cached samples close to the end must not re-arm an instant fetch.
    if (
      !boundary ||
      boundary.key !== key ||
      value.progressMs! < boundary.position - 2000
    ) {
      boundary = {
        key,
        triggered: false,
        attempts: 0,
        position: 0,
        duration: 0,
        observedAt,
      };
    }
    boundary.position = Math.min(value.progressMs!, value.durationMs!);
    boundary.duration = value.durationMs!;
    boundary.observedAt = observedAt;
  };
  const remainingPlayback = () =>
    boundary
      ? Math.max(
          0,
          boundary.duration -
            boundary.position -
            Math.max(0, performance.now() - boundary.observedAt),
        )
      : Infinity;

  const render = () => {
    for (const card of cards) {
      if (track) card.renderTrack(track);
      else if (unavailable) card.renderUnavailable();
    }
  };

  const scheduleNext = (delay: number) => {
    timer.cancel();
    if (cards.size > 0 && document.visibilityState === "visible") {
      const cooldown = Math.max(0, retryAt - Date.now());
      if (cooldown > 0) delay = Math.max(delay, cooldown);
      else if (boundary && failures === 0) {
        // The regular poll and track-end refresh share a single timer/request.
        // Once the boundary was checked, stale responses back off 1/2/4/8/10s.
        const endDelay = boundary.triggered
          ? Math.min(
              playingInterval,
              1000 * 2 ** Math.min(4, Math.max(0, boundary.attempts - 1)),
            )
          : Math.ceil(remainingPlayback()) + 1;
        delay = Math.min(delay, endDelay);
      }
      timer.schedule(delay);
    }
  };

  const load = () => {
    if (cards.size === 0 || document.visibilityState !== "visible" || pending)
      return;
    if (Date.now() < retryAt) {
      scheduleNext(retryAt - Date.now());
      return;
    }
    if (boundary && (boundary.triggered || remainingPlayback() <= 0)) {
      boundary.triggered = true;
      boundary.attempts++;
    }

    let rateLimited = false;
    let nextInterval = offlineInterval;

    pending = requestJson<NowPlayingTrack | null>("/spotify/now", {
      api: true,
      timeout: 8000,
      label: "Spotify",
    })
      .then((value) => {
        if (
          value == null ||
          (typeof value === "object" && !("name" in value))
        ) {
          track = null;
          boundary = null;
          staleKey = null;
          staleAttempts = 0;
          hasLoaded = true;
          unavailable = true;
          failures = 0;
          retryAt = 0;
          nextInterval = offlineInterval;
          render();
          return;
        }
        if (
          typeof value.name !== "string" ||
          !value.name.trim() ||
          !artistText(value)
        ) {
          throw new Error("Invalid Spotify response");
        }

        track = value;
        observedAt = performance.now();
        updateBoundary(value);
        hasLoaded = true;
        unavailable = false;
        failures = 0;
        retryAt = 0;
        if (value.nowplaying && value.playbackStale) {
          const key = trackKey(value);
          if (staleKey === key) staleAttempts++;
          else {
            staleKey = key;
            staleAttempts = 1;
          }
          nextInterval =
            staleAttempts <= staleMaxFastRetries
              ? staleInterval
              : offlineInterval;
        } else {
          staleKey = null;
          staleAttempts = 0;
          nextInterval = value.nowplaying
            ? playingInterval
            : value.playbackSource === "player"
              ? pausedInterval
              : offlineInterval;
        }
        render();
      })
      .catch((error: unknown) => {
        if (error instanceof HttpError && error.status === 429) {
          rateLimited = true;
          const now = Date.now();
          const data =
            error.data && typeof error.data === "object"
              ? (error.data as Record<string, unknown>)
              : null;
          const raw = data && "retryAfter" in data ? data.retryAfter : null;
          const fallback =
            typeof raw === "string" || typeof raw === "number" ? raw : null;
          const delay = error.retryAfterMs ?? parseRetryAfter(fallback, now);
          nextInterval =
            delay == null ? errorBaseInterval : Math.max(1000, delay);
          retryAt = now + nextInterval;
        }
        if (!rateLimited) {
          failures = Math.min(failures + 1, 3);
          nextInterval = Math.min(
            maxErrorInterval,
            errorBaseInterval * 1.5 ** (failures - 1),
          );
        }
        if (!hasLoaded) {
          if (failures === 1 || rateLimited)
            notifyError("Failed to load now playing.", error);
          unavailable = true;
          render();
        }
      })
      .finally(() => {
        pending = null;
        scheduleNext(nextInterval);
      });
  };

  document.addEventListener("visibilitychange", () => {
    timer.cancel();
    for (const card of cards) {
      card.syncMarqueeVisibility();
      card.syncProgressClock();
    }
    if (document.visibilityState === "visible" && cards.size > 0) {
      for (const card of cards) card.scheduleMarquees?.();
      load();
    }
  });

  return {
    get observedAt() {
      return observedAt;
    },
    attach(card: CardLike) {
      const wasEmpty = cards.size === 0;
      cards.add(card);
      if (track) card.renderTrack(track);
      else if (unavailable) card.renderUnavailable();
      card.syncProgressClock();
      if (wasEmpty) load();
    },
    detach(card: CardLike) {
      cards.delete(card);
      if (cards.size === 0) timer.cancel();
    },
  };
}
