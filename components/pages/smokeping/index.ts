import { html, nothing } from "lit";
import { PageElement } from "../../hooks/page-element.ts";
import { useMedia } from "../../hooks/use-media.ts";
import { useRequest } from "../../hooks/use-request.ts";
import { formatTimeSeconds } from "../../lib/time.ts";
import { notifyError } from "../../lib/toast.ts";
import { requestJson } from "../../lib/request.ts";
import type {
  SmokeChartDefinition,
  SmokeHistoryResponse,
  SmokeManifest,
  SmokeSample,
  SmokeSource,
  SmokeSummary,
  SmokeTarget,
} from "../../types/api.ts";
import {
  RANGE,
  chartHeight,
  cleanLabel,
  formatCadence,
  formatPercent,
  probeUrl,
  renderCharts,
  type ChartEntry,
  type Plot,
} from "./chart.ts";

(() => {
  const tagName = "smokeping-page";
  if (customElements.get(tagName)) return;

  const REQUEST_TIMEOUT = 15000;

  interface Stats {
    probes: string;
    targets: string;
    lossless: string;
    cadence: string;
  }

  interface Probe {
    id: string;
    name: string;
    count: string;
  }

  interface ChartChoice {
    chartTitle: string;
    targetId: string;
    sourceId: string;
  }

  class SmokepingPage extends PageElement {
    static properties = {
      message: { state: true },
      retryVisible: { state: true },
      updatedAt: { state: true },
      stats: { state: true },
      probes: { state: true },
    };

    declare message: string;
    declare retryVisible: boolean;
    declare updatedAt: Date | null;
    declare stats: Stats | null;
    declare probes: Probe[];

    task = useRequest(this);
    loaded = false;
    data: ChartEntry[] = [];
    plots: Plot[] = [];
    authored: DocumentFragment | null = null;
    chartsEl: HTMLElement | null = null;
    resizeObserver: ResizeObserver | null = null;

    constructor() {
      super();
      this.classList.add("ui-editorial");
      this.message = "Loading…";
      this.retryVisible = false;
      this.updatedAt = null;
      this.stats = null;
      this.probes = [];
      this.data = [];
      this.plots = [];
    }

    protected get replaceContent() {
      return false;
    }

    protected prepareContent() {
      const authored = document.createDocumentFragment();
      while (this.firstChild) authored.append(this.firstChild);
      this.authored = authored;
    }

    protected onConnect(signal: AbortSignal) {
      const content = this.querySelector<HTMLElement>(
        "[data-smokeping-content]",
      );
      if (content && this.authored) {
        content.append(this.authored);
        this.authored = null;
      }
      const chartsEl = this.querySelector<HTMLElement>(
        "[data-smokeping-charts]",
      );
      if (!chartsEl) return;
      this.chartsEl = chartsEl;
      this.plots = [];
      useMedia(
        "(prefers-color-scheme: dark)",
        () => {
          if (this.data) this.drawCharts(this.data);
        },
        signal,
      );
      if (typeof ResizeObserver === "function") {
        this.resizeObserver = new ResizeObserver(() => {
          const width = Math.floor(chartsEl.clientWidth || 0);
          if (width <= 0) return;
          const height = chartHeight(width);
          for (const plot of this.plots || []) plot.setSize({ width, height });
        });
        this.resizeObserver.observe(chartsEl);
      }
      void this.load();
    }

    protected onDisconnect() {
      this.task.cancel();
      this.resizeObserver?.disconnect();
      this.destroyPlots();
      this.resizeObserver = null;
    }

    handleRetry = () => {
      void this.load();
    };

    destroyPlots() {
      for (const plot of this.plots || []) plot.destroy();
      this.plots = [];
    }

    async load() {
      await this.task.run({
        request: async (signal) => {
          const [manifest, summary] = await Promise.all([
            requestJson<SmokeManifest>("/smokeping/targets", {
              api: true,
              signal,
              timeout: REQUEST_TIMEOUT,
              label: "Targets",
            }),
            requestJson<SmokeSummary>("/smokeping/summary", {
              api: true,
              signal,
              timeout: REQUEST_TIMEOUT,
              label: "Summary",
            }),
          ]);
          if (signal.aborted) return null;
          if (
            !manifest ||
            !Array.isArray(manifest.targets) ||
            !Array.isArray(manifest.sources) ||
            !summary ||
            !Array.isArray(summary.samples)
          ) {
            throw new Error("Invalid SmokePing response");
          }

          const sourceMap = new Map<string, SmokeSource>(
            manifest.sources.map((source) => [source.id, source]),
          );
          const leaves = manifest.targets.filter(
            (target) =>
              Array.isArray(target.sources) && target.sources.length > 0,
          );
          const available = summary.samples.filter(
            (sample: SmokeSample) => sample.available,
          );
          const lossless = available.filter(
            (sample: SmokeSample) => sample.lossPercent === 0,
          );

          const losslessRatio = available.length
            ? (lossless.length / available.length) * 100
            : null;
          this.stats = {
            probes: String(manifest.sources.length),
            targets: String(leaves.length),
            lossless: formatPercent(losslessRatio),
            cadence: formatCadence(manifest.pings, manifest.step),
          };

          const pairCounts = new Map<string, number>();
          for (const sample of available) {
            pairCounts.set(
              sample.source,
              (pairCounts.get(sample.source) || 0) + 1,
            );
          }
          this.probes = manifest.sources
            .filter((source) => pairCounts.has(source.id))
            .map((source) => ({
              id: source.id,
              name: source.name || source.id,
              count: String(pairCounts.get(source.id) || 0),
            }));

          // Follow SmokePing's native presentation.charts + summary.charts rankings
          const targetMap = new Map<string, SmokeTarget>(
            manifest.targets.map((target) => [target.id, target]),
          );
          const chartDefs: SmokeChartDefinition[] = Array.isArray(
            manifest.presentation?.charts,
          )
            ? manifest.presentation.charts
            : [];
          const chartRankings: Record<
            string,
            { target: string; source: string }[]
          > =
            summary.charts && typeof summary.charts === "object"
              ? summary.charts
              : {};
          const seenPairs = new Set<string>();
          const chosen: ChartChoice[] = [];
          for (const def of chartDefs) {
            const entries: { target: string; source: string }[] = Array.isArray(
              chartRankings[def.metric],
            )
              ? chartRankings[def.metric]
              : [];
            const picked =
              entries.find(
                (item) =>
                  item?.target &&
                  item?.source &&
                  !seenPairs.has(`${item.target}\0${item.source}`),
              ) || entries.find((item) => item?.target && item?.source);
            if (!picked) continue;
            seenPairs.add(`${picked.target}\0${picked.source}`);
            chosen.push({
              chartTitle: def.title || def.menu || def.id,
              targetId: picked.target,
              sourceId: picked.source,
            });
          }

          const histories: ChartEntry[] = await Promise.all(
            chosen.map(async (item) => {
              const query = new URLSearchParams({
                target: item.targetId,
                sources: item.sourceId,
                range: RANGE,
                points: "160",
              });
              const data = await requestJson<SmokeHistoryResponse>(
                `/smokeping/history?${query}`,
                {
                  api: true,
                  signal,
                  timeout: REQUEST_TIMEOUT,
                  label: "History",
                },
              );
              const series = data?.series?.[0];
              if (!series || !Array.isArray(series.rows))
                throw new Error("Invalid SmokePing history response");
              const target = targetMap.get(item.targetId);
              return {
                chartTitle: item.chartTitle,
                targetId: item.targetId,
                sourceId: item.sourceId,
                targetLabel: cleanLabel(
                  target?.menu || target?.title || item.targetId,
                ),
                probeLabel: sourceMap.get(item.sourceId)?.name || item.sourceId,
                series,
              };
            }),
          );
          if (signal.aborted) return null;
          return { histories, generatedAt: summary.generatedAt };
        },
        onStart: () => {
          this.retryVisible = false;
          if (!this.loaded) this.message = "Loading…";
        },
        onSuccess: (data) => {
          if (!data) return;
          this.data = data.histories;
          this.drawCharts(data.histories);
          if (
            typeof data.generatedAt === "number" &&
            Number.isFinite(data.generatedAt)
          ) {
            this.updatedAt = new Date(data.generatedAt * 1000);
          }
          this.loaded = true;
          this.message = "";
        },
        onError: (error) => {
          this.message = this.loaded
            ? "Refresh failed. Showing previous charts."
            : "SmokePing data is unavailable.";
          this.retryVisible = true;
          notifyError("Failed to load SmokePing data.", error);
        },
      });
    }

    drawCharts(entries: ChartEntry[]) {
      if (!this.chartsEl) return;
      this.plots = renderCharts(this.chartsEl, entries, this.plots);
    }

    render() {
      const updatedAt = this.updatedAt;
      return html` <div class="ui-editorial-main">
          <div data-smokeping-content></div>
          <p
            class="smokeping-message"
            data-smokeping-message
            role="status"
            aria-live="polite"
            ?hidden=${!this.message}
          >
            ${this.message}
          </p>
          <div class="smokeping-charts" data-smokeping-charts></div>
          <p
            class="smokeping-updated"
            data-smokeping-updated
            ?hidden=${!updatedAt}
          >
            ${
              updatedAt
                ? html`Snapshot
                    <time datetime=${updatedAt.toISOString()}
                      >${formatTimeSeconds(updatedAt)}</time
                    >`
                : nothing
            }
          </p>
          <button
            class="ui-link-btn smokeping-retry"
            data-smokeping-retry
            type="button"
            ?hidden=${!this.retryVisible}
            @click=${this.handleRetry}
          >
            Retry
          </button>
        </div>
        <aside
          class="ui-editorial-aside ui-editorial-aside--sticky smokeping-sidebar"
          aria-label="SmokePing overview"
        >
          <div
            class="smokeping-stats"
            data-smokeping-stats
            ?hidden=${!this.stats}
          >
            <h2 class="smokeping-aside-heading">Overview</h2>
            <dl>
              <div>
                <dt>Probes</dt>
                <dd data-smokeping-probes-count>
                  ${this.stats?.probes ?? nothing}
                </dd>
              </div>
              <div>
                <dt>Targets</dt>
                <dd data-smokeping-targets-count>
                  ${this.stats?.targets ?? nothing}
                </dd>
              </div>
              <div>
                <dt>Lossless</dt>
                <dd data-smokeping-lossless>
                  ${this.stats?.lossless ?? nothing}
                </dd>
              </div>
              <div>
                <dt>Cadence</dt>
                <dd data-smokeping-cadence>
                  ${this.stats?.cadence ?? nothing}
                </dd>
              </div>
            </dl>
          </div>
          <div
            class="smokeping-probes"
            data-smokeping-probes
            ?hidden=${this.probes.length === 0}
          >
            <h2 class="smokeping-aside-heading">Probes</h2>
            <ul class="smokeping-probe-list" data-smokeping-probe-list>
              ${this.probes.map(
                (probe) => html`
                  <li class="smokeping-probe-item">
                    <a
                      class="smokeping-probe-link"
                      href=${probeUrl(probe.id)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <span class="smokeping-probe-name">${probe.name}</span>
                      <span class="smokeping-probe-count">${probe.count}</span>
                    </a>
                  </li>
                `,
              )}
            </ul>
          </div>
        </aside>`;
    }
  }

  customElements.define(tagName, SmokepingPage);
})();
