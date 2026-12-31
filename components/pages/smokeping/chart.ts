import uPlot from "uplot";
import { el as element } from "../../lib/dom.ts";
import { TIME_ZONE } from "../../lib/time.ts";
import { writeName } from "../vps/format.ts";
import type { SmokeSeries } from "../../types/api.ts";

const SMOKEPING_URL = "https://smokeping.uk";
export const RANGE = "10h";

const msFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const pctFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const axisTimeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const formatAxisLatency = (value: number) => {
  if (!Number.isFinite(value)) return "";
  return value >= 1000
    ? `${msFormat.format(value / 1000)} s`
    : `${msFormat.format(value)} ms`;
};

export const formatPercent = (value: number | null | undefined) =>
  value != null && Number.isFinite(value) ? `${pctFormat.format(value)}%` : "—";

export const formatCadence = (pings: number, step: number) => {
  const stepText = step % 60 === 0 ? `${step / 60} min` : `${step}s`;
  return `${pings} pings / ${stepText}`;
};

const targetUrl = (id: string, source: string) => {
  const path = id
    .split(".")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  const params = new URLSearchParams({ source, range: RANGE });
  return `${SMOKEPING_URL}/targets/${path}?${params}`;
};

export const probeUrl = (id: string) =>
  `${SMOKEPING_URL}/?source=${encodeURIComponent(id)}`;

export const cleanLabel = (value: unknown) =>
  String(value || "")
    .replace(/^(?:\[[^\]]+\]\s*)+/, "")
    .replace(/^([\u{1F1E6}-\u{1F1FF}]{2}\s*)(?:\[[^\]]+\]\s*)+/u, "$1")
    .trim();

export const chartHeight = (width: number) =>
  Math.round(Math.min(380, Math.max(260, width * 0.44)));

export type Plot = uPlot;

interface PlotContext {
  ctx: CanvasRenderingContext2D;
  data: unknown[][];
  series: { idxs?: [number, number] }[];
  bbox: { left: number; top: number; width: number; height: number };
  valToPos(value: number, scale: string, canvas?: boolean): number;
}

interface AxisContext {
  ctx: CanvasRenderingContext2D;
}

function getThemeColors() {
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue("--ink").trim() || "#1f1d18";
  const serif =
    styles.getPropertyValue("--font-serif").trim() || "et-book, Georgia, serif";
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

function buildSmokePlugin(
  pingsByIndex: number[][],
  lossesByIndex: (number | null)[],
) {
  return {
    hooks: {
      drawSeries: [
        (u: PlotContext, seriesIdx: number) => {
          if (seriesIdx !== 1) return;
          const { ctx } = u;
          const colors = getThemeColors();
          const xs = (u.data[0] ?? []) as number[];
          const iMin = Math.max(0, Math.floor(u.series[0]?.idxs?.[0] ?? 0));
          const iMax = Math.min(
            xs.length - 1,
            Math.ceil(u.series[0]?.idxs?.[1] ?? xs.length - 1),
          );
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
            if (loss == null || !Number.isFinite(loss) || loss <= 0) continue;
            const cx = u.valToPos(xs[i], "x", true);
            const left = Math.floor(cx - colW / 2);
            const h = Math.max(2, Math.round((Math.min(100, loss) / 100) * 10));
            ctx.globalAlpha = 0.65;
            ctx.fillRect(left, u.bbox.top + u.bbox.height - h, colW, h);
          }
          ctx.restore();
        },
      ],
    },
  };
}

export interface ChartEntry {
  chartTitle: string;
  targetId: string;
  sourceId: string;
  targetLabel: string;
  probeLabel: string;
  series: SmokeSeries;
}

/** Render all chart cards into the host and return the active uPlot instances. */
export function renderCharts(
  host: HTMLElement,
  entries: ChartEntry[],
  previousPlots: Plot[] = [],
): Plot[] {
  for (const plot of previousPlots) plot.destroy();
  host.replaceChildren();

  const plots: Plot[] = [];
  const colors = getThemeColors();
  const width = Math.max(280, Math.floor(host.clientWidth) || 560);
  const height = chartHeight(width);

  for (const entry of entries) {
    const { chartTitle, targetId, sourceId, targetLabel, probeLabel, series } =
      entry;
    const section = element("section", "smokeping-section");

    const header = element("div", "smokeping-chart-header");
    const heading = element("h2", "smokeping-chart-target");
    const link = element<HTMLAnchorElement>("a", "smokeping-chart-link");
    writeName(link, targetLabel);
    link.href = targetUrl(targetId, sourceId);
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    section.addEventListener("click", (event) => {
      if (
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest("a, button, input, select, textarea")) ||
        window.getSelection()?.toString()
      )
        return;
      link.click();
    });
    heading.append(link);
    header.append(
      heading,
      element("span", "smokeping-chart-meta", `${chartTitle} / ${probeLabel}`),
    );

    const xs: number[] = [];
    const medians: (number | null)[] = [];
    const pingsByIndex: number[][] = [];
    const lossesByIndex: (number | null)[] = [];
    let globalMax = 0;

    for (let i = 0; i < series.rows.length; i++) {
      const row = series.rows[i];
      xs.push(series.start + (i + 1) * series.step);
      const median = Number.isFinite(row?.[0]) ? row[0] : null;
      const loss = Number.isFinite(row?.[1]) ? row[1] : null;
      medians.push(median);
      lossesByIndex.push(loss);

      const pings: number[] = [];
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

    const chartHost = element("div", "smokeping-chart");
    section.append(header, chartHost);
    host.append(section);

    const yMax = globalMax > 0 ? globalMax * 1.12 : 10;
    const plot = new uPlot(
      {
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
            values: (_u: unknown, vals: number[]) =>
              vals.map((v) => axisTimeFormat.format(new Date(v * 1000))),
          },
          {
            stroke: colors.axis,
            grid: { stroke: colors.grid, width: 1 },
            ticks: { show: false },
            font: colors.axisFont,
            gap: 8,
            size: (u: AxisContext, values: number[]) => {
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
            values: (_u: unknown, vals: number[]) =>
              vals.map(formatAxisLatency),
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
      },
      [xs, medians],
      chartHost,
    );

    plots.push(plot);
  }
  return plots;
}
