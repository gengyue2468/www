import { formatDateTime } from "../ui/time.js";
import { notifyError } from "../ui/toast.js";
import { requestJson } from "../ui/request.js";

(() => {
  const tagName = "recent-tracks-loader";
  if (customElements.get(tagName)) return;
  const REQUEST_TIMEOUT = 15000;

  class RecentTracksLoader extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;

      const body = this.closest("tbody");
      if (!body) return;

      this.body = body;
      this.controller = new AbortController();
      void this.load(this.controller.signal);
    }

    disconnectedCallback() {
      this.controller?.abort();
      this.controller = null;
      this.body = null;
    }

    async load(signal) {
      try {
        const tracks = await requestJson("/lastfm/recent", {
          api: true,
          signal,
          timeout: REQUEST_TIMEOUT,
          label: "Recent tracks request failed",
        });
        if (!Array.isArray(tracks) || tracks.length === 0) {
          this.showMessage("No recent tracks.");
          return;
        }

        this.showTracks(tracks);
      } catch (error) {
        if (error?.name !== "AbortError") {
          this.showMessage("Recent tracks could not be loaded.");
          notifyError("Failed to load recent tracks.", error);
        }
      }
    }

    showMessage(message) {
      if (!this.body) return;

      const row = document.createElement("tr");
      const cell = document.createElement("td");
      cell.colSpan = 4;
      cell.textContent = message;
      row.append(cell);
      this.body.replaceChildren(row);
    }

    showTracks(tracks) {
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
        } else if (Number.isFinite(track.playedAt)) {
          const date = new Date(track.playedAt * 1000);
          const time = document.createElement("time");
          time.dateTime = date.toISOString();
          time.textContent = formatDateTime(date);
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
