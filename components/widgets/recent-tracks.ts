import { useRequest } from "../hooks/use-request.ts";
import { formatTime } from "../lib/time.ts";
import { notifyError } from "../lib/toast.ts";
import { requestJson } from "../lib/request.ts";

interface LastTrack {
  name?: string;
  artist?: string;
  album?: string;
  url?: string;
  nowplaying?: boolean;
  playedAt?: number;
}

(() => {
  const tagName = "recent-tracks-loader";
  if (customElements.get(tagName)) return;
  const REQUEST_TIMEOUT = 15000;

  class RecentTracksLoader extends HTMLElement {
    controller: AbortController | null = null;
    body: HTMLTableSectionElement | null = null;
    task = useRequest(this);

    connectedCallback() {
      if (this.controller) return;

      const body = this.closest("tbody");
      if (!body) return;

      this.body = body;
      this.controller = new AbortController();
      void this.load();
    }

    disconnectedCallback() {
      this.task.cancel();
      this.controller?.abort();
      this.controller = null;
      this.body = null;
    }

    async load() {
      await this.task.run({
        request: (signal) =>
          requestJson<unknown>("/lastfm/recent", {
            api: true,
            signal,
            timeout: REQUEST_TIMEOUT,
            label: "Recent tracks request failed",
          }),
        onSuccess: (tracks) => {
          if (!Array.isArray(tracks) || tracks.length === 0) {
            this.showMessage("No recent tracks.");
            return;
          }

          this.showTracks(tracks as LastTrack[]);
        },
        onError: (error) => {
          if ((error as { name?: string } | undefined)?.name !== "AbortError") {
            this.showMessage("Recent tracks could not be loaded.");
            notifyError("Failed to load recent tracks.", error);
          }
        },
      });
    }

    showMessage(message: string) {
      if (!this.body) return;

      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 4;
      cell.textContent = message;
      row.append(cell);
      this.body.replaceChildren(row);
    }

    showTracks(tracks: LastTrack[]) {
      if (!this.body) return;

      const rows = document.createDocumentFragment();
      for (const track of tracks) {
        if (!track?.name || !track?.artist) continue;

        const row = document.createElement("tr");
        const trackCell = row.insertCell();
        if (track.url) {
          const link = document.createElement("a");
          link.href = track.url;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.textContent = track.name;
          trackCell.append(link);
        } else {
          trackCell.textContent = track.name;
        }

        row.insertCell().textContent = track.artist;
        row.insertCell().textContent = track.album || "—";

        const playedCell = row.insertCell();
        if (track.nowplaying) {
          playedCell.textContent = "Now playing";
        } else if (
          typeof track.playedAt === "number" &&
          Number.isFinite(track.playedAt)
        ) {
          const date = new Date(track.playedAt * 1000);
          const time = document.createElement("time");
          time.dateTime = date.toISOString();
          time.textContent = formatTime(date);
          playedCell.append(time);
        } else {
          playedCell.textContent = "—";
        }

        rows.append(row);
      }

      if (rows.childNodes.length === 0) this.showMessage("No recent tracks.");
      else this.body.replaceChildren(rows);
    }
  }

  customElements.define(tagName, RecentTracksLoader);
})();
