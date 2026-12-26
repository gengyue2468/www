import uPlot from "uplot";
import { el as element } from "../../ui/dom.js";
import { formatDateTimeSeconds, HKT_TIME_ZONE } from "../../ui/time.js";
import { notifyError } from "../../ui/toast.js";
import { writeName } from "../vps/format.js";
import { requestJson } from "../../ui/request.js";

(() => {
  const tagName = "smokeping-page";
  if (customElements.get(tagName)) return;

  const SMOKEPING_URL = "https://smokeping.uk";
  const RANGE = "10h";
  const REQUEST_TIMEOUT = 15000;
  const msFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
  const pctFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
  const axisTimeFormat = new Intl.DateTimeFormat("en-US", {
    timeZone: HKT_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  const formatAxisLatency = value => {
    if (!Number.isFinite(value)) return "";
    return value >= 1000 ? `${msFormat.format(value / 1000)} s` : `${msFormat.format(value)} ms`;
  };
  const formatPct = value => (Number.isFinite(value) ? `${pctFormat.format(value)}%` : "—");
  const formatCadence = (pings, step) => {
    const stepText = step % 60 === 0 ? `${step / 60} min` : `${step}s`;
    return `${pings} pings / ${stepText}`;
  };
  const targetUrl = (id, source) => {
    const path = id.split(".").filter(Boolean).map(segment => encodeURIComponent(segment)).join("/");
    const params = new URLSearchParams({ source, range: RANGE });
    return `${SMOKEPING_URL}/targets/${path}?${params}`;
  };
  const probeUrl = id => `${SMOKEPING_URL}/?source=${encodeURIComponent(id)}`;
  const cleanLabel = value => String(value || "")
    .replace(/^(?:\[[^\]]+\]\s*)+/, "")
    .replace(/^([\u{1F1E6}-\u{1F1FF}]{2}\s*)(?:\[[^\]]+\]\s*)+/u, "$1")
    .trim();

  const chartHeight = width => Math.round(Math.min(380, Math.max(260, width * 0.44)));

  function getThemeColors() {
    const styles = getComputedStyle(document.documentElement);
    const ink = styles.getPropertyValue("--ink").trim() || "#1f1d18";
    const serif = styles.getPropertyValue("--font-serif").trim() || "et-book, Georgia, serif";
    const dark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches;
    return {
      ink,
      median: dark ? "rgba(232, 230, 227, 0.88)" : "rgba(31, 29, 24, 0.88)",
      axisFont: `15px ${serif}`,
      axis: dark ? "rgba(232, 230, 227, 0.58)" : "rgba(31, 29, 24, 0.58)",
      grid: dark ? "rgba(232, 230, 227, 0.08)" : "rgba(31, 29, 24, 0.08)",
      smokeRgb: dark ? "232, 230, 227" : "31, 29, 24",
      loss: dark ? "#d97373" : "#a33",
    };
  }

  function buildSmokePlugin(pingsByIndex, lossesByIndex) {
    return {
      hooks: {
        drawSeries: [(u, seriesIdx) => {
          if (seriesIdx !== 1) return;
          const { ctx } = u;
          const colors = getThemeColors();
          const [xs] = u.data;
          const iMin = Math.max(0, Math.floor(u.series[0].idxs?.[0] ?? 0));
          const iMax = Math.min(xs.length - 1, Math.ceil(u.series[0].idxs?.[1] ?? xs.length - 1));
          const count = Math.max(1, iMax - iMin);
          const stepPx = u.bbox.width / count;
          const colW = Math.max(2, Math.ceil(stepPx));

          ctx.save();
          ctx.beginPath();
          ctx.rect(u.bbox.left, u.bbox.top, u.bbox.width, u.bbox.height);
          ctx.clip();

          for (let i = iMin; i <= iMax; i++) {
            const sorted = pingsByIndex[i];
            if (!sorted || sorted.length < 2) continue;
            const cx = u.valToPos(xs[i], "x", true);
            const left = Math.floor(cx - colW / 2);
            const n = sorted.length;
            const layers = Math.floor(n / 2);
            for (let k = 0; k < layers; k++) {
              const low = sorted[k];
              const high = sorted[n - 1 - k];
              if (!Number.isFinite(low) || !Number.isFinite(high)) continue;
              const yTop = u.valToPos(high, "y", true);
              const yBot = u.valToPos(low, "y", true);
              const h = Math.max(1, yBot - yTop);
              const alpha = 0.035 + (k / Math.max(1, layers)) * 0.045;
              ctx.fillStyle = `rgba(${colors.smokeRgb}, ${alpha.toFixed(3)})`;
              ctx.fillRect(left, yTop, colW, h);
            }
          }

          ctx.fillStyle = colors.loss;
          for (let i = iMin; i <= iMax; i++) {
            const loss = lossesByIndex[i];
            if (!Number.isFinite(loss) || loss <= 0) continue;
            const cx = u.valToPos(xs[i], "x", true);
            const left = Math.floor(cx - colW / 2);
            const h = Math.max(2, Math.round((Math.min(100, loss) / 100) * 10));
            ctx.globalAlpha = 0.65;
            ctx.fillRect(left, u.bbox.top + u.bbox.height - h, colW, h);
          }
          ctx.restore();
        }],
      },
    };
  }

  const TEMPLATE = `
    <div class="ui-editorial-main">
      <div data-smokeping-content></div>
      <p class="smokeping-message" data-smokeping-message role="status" aria-live="polite">Loading…</p>
      <div class="smokeping-charts" data-smokeping-charts></div>
      <p class="smokeping-updated" data-smokeping-updated hidden></p>
      <button class="ui-link-btn smokeping-retry" data-smokeping-retry type="button" hidden>Retry</button>
    </div>
    <aside class="ui-editorial-aside ui-editorial-aside--sticky smokeping-sidebar" aria-label="SmokePing overview">
      <div class="smokeping-stats" data-smokeping-stats hidden>
        <h2 class="smokeping-aside-heading">Overview</h2>
        <dl>
          <div><dt>Probes</dt><dd data-smokeping-probes-count></dd></div>
          <div><dt>Targets</dt><dd data-smokeping-targets-count></dd></div>
          <div><dt>Lossless</dt><dd data-smokeping-lossless></dd></div>
          <div><dt>Cadence</dt><dd data-smokeping-cadence></dd></div>
        </dl>
      </div>
      <div class="smokeping-probes" data-smokeping-probes hidden>
        <h2 class="smokeping-aside-heading">Probes</h2>
        <ul class="smokeping-probe-list" data-smokeping-probe-list></ul>
      </div>
    </aside>`;

  class SmokepingPage extends HTMLElement {
    connectedCallback() {
      if (this.controller) return;
      if (!this.built) {
        this.built = true;
        const authored = document.createDocumentFragment();
        while (this.firstChild) authored.append(this.firstChild);
        this.classList.add("ui-editorial");
        this.innerHTML = TEMPLATE;
        this.querySelector("[data-smokeping-content]")?.append(authored);
      }
      this.message = this.querySelector("[data-smokeping-message]");
      this.chartsHost = this.querySelector("[data-smokeping-charts]");
      this.updated = this.querySelector("[data-smokeping-updated]");
      this.retry = this.querySelector("[data-smokeping-retry]");
      this.statsRoot = this.querySelector("[data-smokeping-stats]");
      this.probesRoot = this.querySelector("[data-smokeping-probes]");
      this.probeList = this.querySelector("[data-smokeping-probe-list]");
      if (!this.message || !this.chartsHost || !this.retry) return;

      this.controller = new AbortController();
      this.plots = [];
      const { signal } = this.controller;
      this.retry.addEventListener("click", () => { void this.load(); }, { signal });

      this.mediaQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
      this.mediaQuery?.addEventListener("change", () => {
        if (this.cachedData) this.renderCharts(this.cachedData);
      }, { signal });

      if (typeof ResizeObserver === "function") {
        this.resizeObserver = new ResizeObserver(() => {
          const width = Math.floor(this.chartsHost?.clientWidth || 0);
          if (width <= 0) return;
          const height = chartHeight(width);
          for (const plot of this.plots || []) plot.setSize({ width, height });
        });
        this.resizeObserver.observe(this.chartsHost);
      }

      void this.load();
    }

    disconnectedCallback() {
      this.requestController?.abort();
      this.controller?.abort();
      this.resizeObserver?.disconnect();
      this.destroyPlots();
      this.requestController = null;
      this.controller = null;
      this.resizeObserver = null;
      this.loading = false;
    }

    destroyPlots() {
      for (const plot of this.plots || []) plot.destroy();
      this.plots = [];
    }

    setMessage(text) {
      this.message.textContent = text;
      this.message.hidden = !text;
    }

    setText(selector, value) {
      const node = this.querySelector(selector);
      if (node) node.textContent = value;
    }

    async load() {
      if (this.loading || !this.controller) return;
      const controller = this.controller;
      const request = new AbortController();
      const abort = () => request.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      this.requestController = request;
      this.loading = true;
      this.retry.hidden = true;
      if (!this.loaded) this.setMessage("Loading…");

      try {
        const [manifest, summary] = await Promise.all([
          requestJson("/smokeping/targets", { api: true, signal: request.signal, timeout: REQUEST_TIMEOUT, label: "Targets" }),
          requestJson("/smokeping/summary", { api: true, signal: request.signal, timeout: REQUEST_TIMEOUT, label: "Summary" }),
        ]);
        if (request.signal.aborted || this.controller !== controller) return;
        if (!manifest || !Array.isArray(manifest.targets) || !Array.isArray(manifest.sources)
          || !summary || !Array.isArray(summary.samples)) {
          throw new Error("Invalid SmokePing response");
        }

        const sourceMap = new Map(manifest.sources.map(source => [source.id, source]));
        const leaves = manifest.targets.filter(target => Array.isArray(target.sources) && target.sources.length > 0);
        const available = summary.samples.filter(sample => sample.available);
        const lossless = available.filter(sample => sample.lossPercent === 0);

        // Sidebar stats & probes
        if (this.statsRoot) {
          this.setText("[data-smokeping-probes-count]", String(manifest.sources.length));
          this.setText("[data-smokeping-targets-count]", String(leaves.length));
          const losslessRatio = available.length ? (lossless.length / available.length) * 100 : null;
          this.setText("[data-smokeping-lossless]", formatPct(losslessRatio));
          this.setText("[data-smokeping-cadence]", formatCadence(manifest.pings, manifest.step));
          this.statsRoot.hidden = false;
        }

        if (this.probesRoot && this.probeList) {
          const pairCounts = new Map();
          for (const sample of available) {
            pairCounts.set(sample.source, (pairCounts.get(sample.source) || 0) + 1);
          }
          const items = manifest.sources
            .filter(source => pairCounts.has(source.id))
            .map(source => {
              const li = element("li", "smokeping-probe-item");
              const link = element("a", "smokeping-probe-link");
              link.href = probeUrl(source.id);
              link.target = "_blank";
              link.rel = "noopener noreferrer";
              link.append(
                element("span", "smokeping-probe-name", source.name || source.id),
                element("span", "smokeping-probe-count", String(pairCounts.get(source.id) || 0)),
              );
              li.append(link);
              return li;
            });
          this.probeList.replaceChildren(...items);
          this.probesRoot.hidden = items.length === 0;
        }

        // Follow SmokePing's native presentation.charts + summary.charts rankings
        const targetMap = new Map(manifest.targets.map(target => [target.id, target]));
        const chartDefs = Array.isArray(manifest.presentation?.charts) ? manifest.presentation.charts : [];
        const chartRankings = summary.charts && typeof summary.charts === "object" ? summary.charts : {};
        const seenPairs = new Set();
        const chosen = [];
        for (const def of chartDefs) {
          const entries = Array.isArray(chartRankings[def.metric]) ? chartRankings[def.metric] : [];
          const picked = entries.find(item => item?.target && item?.source && !seenPairs.has(`${item.target}\0${item.source}`))
            || entries.find(item => item?.target && item?.source);
          if (!picked) continue;
          seenPairs.add(`${picked.target}\0${picked.source}`);
          chosen.push({
            chartTitle: def.title || def.menu || def.id,
            targetId: picked.target,
            sourceId: picked.source,
          });
        }

        const histories = await Promise.all(chosen.map(async item => {
          const query = new URLSearchParams({ target: item.targetId, sources: item.sourceId, range: RANGE, points: "160" });
          const data = await requestJson(`/smokeping/history?${query}`, {
            api: true,
            signal: request.signal,
            timeout: REQUEST_TIMEOUT,
            label: "History",
          });
          const series = data?.series?.[0];
          if (!series || !Array.isArray(series.rows)) throw new Error("Invalid SmokePing history response");
          const target = targetMap.get(item.targetId);
          return {
            chartTitle: item.chartTitle,
            targetId: item.targetId,
            sourceId: item.sourceId,
            targetLabel: cleanLabel(target?.menu || target?.title || item.targetId),
            probeLabel: sourceMap.get(item.sourceId)?.name || item.sourceId,
            series,
          };
        }));

        if (request.signal.aborted || this.controller !== controller) return;
        this.cachedData = histories;
        this.renderCharts(histories);

        if (this.updated && Number.isFinite(summary.generatedAt)) {
          const date = new Date(summary.generatedAt * 1000);
          const time = element("time", "", formatDateTimeSeconds(date));
          time.dateTime = date.toISOString();
          this.updated.replaceChildren(document.createTextNode("Snapshot "), time);
          this.updated.hidden = false;
        }

        this.loaded = true;
        this.setMessage("");
      } catch (error) {
        if (request.signal.aborted || this.controller !== controller) return;
        this.setMessage(this.loaded ? "Refresh failed. Showing previous charts." : "SmokePing data is unavailable.");
        this.retry.hidden = false;
        notifyError("Failed to load SmokePing data.", error);
      } finally {
        controller.signal.removeEventListener("abort", abort);
        if (this.requestController === request) this.requestController = null;
        if (this.controller === controller) this.loading = false;
      }
    }

    renderCharts(entries) {
      this.destroyPlots();
      this.chartsHost.replaceChildren();

      const colors = getThemeColors();
      const width = Math.max(280, Math.floor(this.chartsHost.clientWidth) || 560);
      const height = chartHeight(width);

      for (const entry of entries) {
        const { chartTitle, targetId, sourceId, targetLabel, probeLabel, series } = entry;
        const section = element("section", "smokeping-section");

        const header = element("div", "smokeping-chart-header");
        const heading = element("h2", "smokeping-chart-target");
        const link = element("a", "smokeping-chart-link");
        writeName(link, targetLabel);
        link.href = targetUrl(targetId, sourceId);
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        section.addEventListener("click", event => {
          if (event.defaultPrevented || event.target.closest("a, button, input, select, textarea") || window.getSelection()?.toString()) return;
          link.click();
        });
        heading.append(link);
        header.append(heading, element("span", "smokeping-chart-meta", `${chartTitle} / ${probeLabel}`));

        const xs = [];
        const medians = [];
        const pingsByIndex = [];
        const lossesByIndex = [];
        let globalMax = 0;

        for (let i = 0; i < series.rows.length; i++) {
          const row = series.rows[i];
          xs.push(series.start + (i + 1) * series.step);
          const median = Number.isFinite(row?.[0]) ? row[0] : null;
          const loss = Number.isFinite(row?.[1]) ? row[1] : null;
          medians.push(median);
          lossesByIndex.push(loss);

          const pings = [];
          for (let p = 3; p < (row?.length || 0); p++) {
            if (Number.isFinite(row[p])) {
              pings.push(row[p]);
              if (row[p] > globalMax) globalMax = row[p];
            }
          }
          pings.sort((a, b) => a - b);
          pingsByIndex.push(pings);
          if (median != null && median > globalMax) globalMax = median;
        }

        const host = element("div", "smokeping-chart");
        section.append(header, host);
        this.chartsHost.append(section);

        const yMax = globalMax > 0 ? globalMax * 1.12 : 10;
        const plot = new uPlot({
          width,
          height,
          padding: [12, 12, 0, 0],
          legend: { show: false },
          cursor: {
            drag: { x: false, y: false },
            points: { size: 4, fill: colors.median, stroke: colors.median },
          },
          scales: {
            x: { time: true },
            y: { range: [0, yMax] },
          },
          axes: [
            {
              stroke: colors.axis,
              grid: { show: false },
              ticks: { stroke: colors.grid, width: 1, size: 5 },
              font: colors.axisFont,
              size: 36,
              gap: 8,
              values: (_u, vals) => vals.map(v => axisTimeFormat.format(new Date(v * 1000))),
            },
            {
              stroke: colors.axis,
              grid: { stroke: colors.grid, width: 1 },
              ticks: { show: false },
              font: colors.axisFont,
              gap: 8,
              size: (u, values) => {
                if (!values?.length) return 48;
                const ctx = u.ctx;
                ctx.save();
                ctx.font = colors.axisFont;
                let max = 0;
                for (const val of values) {
                  const w = ctx.measureText(String(val)).width;
                  if (w > max) max = w;
                }
                ctx.restore();
                return Math.ceil(max) + 10;
              },
              values: (_u, vals) => vals.map(formatAxisLatency),
            },
          ],
          series: [
            {},
            {
              label: "Median",
              stroke: colors.median,
              width: 1.35,
              spanGaps: false,
              points: { show: false },
            },
          ],
          plugins: [buildSmokePlugin(pingsByIndex, lossesByIndex)],
        }, [xs, medians], host);

        this.plots.push(plot);
      }
    }
  }

  customElements.define(tagName, SmokepingPage);
})();
