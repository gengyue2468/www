import { createMarquee } from "../../hooks/marquee.ts";
import { el as element } from "../../lib/dom.ts";
import type {
  VpsFilesystem,
  VpsInterface,
  VpsMonitor,
  VpsNode,
} from "../../types/api.ts";
import {
  bytes,
  capacity,
  cpuFields,
  finite,
  ioFields,
  latency,
  loadNumber,
  number,
  percent,
  rate,
  stale,
  statusOf,
  text,
  timeLabel,
  uptime,
  write,
  writeName,
} from "./format.ts";
import type { NodeView, TabSection } from "./node.ts";
import { metricRow, syncItems, tableRow, usageRatio } from "./rows.ts";

function setSectionAvailable(
  section: TabSection,
  available: boolean,
  fallback?: TabSection,
): void {
  section.button.hidden = !available;
  if (
    !available &&
    section.button.getAttribute("aria-selected") === "true" &&
    fallback
  ) {
    fallback.button.click();
  }
}

export function updateNode(view: NodeView, node: VpsNode, anchorId = ""): void {
  const status = statusOf(node);
  view.root.dataset.state = status;
  view.root.toggleAttribute("data-stale", stale(node.updatedAt));
  if (anchorId && view.anchorId !== anchorId) {
    view.anchorId = anchorId;
    view.heading.id = anchorId;
    view.permalink.href = `#${encodeURIComponent(anchorId)}`;
    view.permalink.setAttribute("aria-label", `链接到 ${text(node.name)}`);
  }
  view.anchor.href = `https://v-ps.net/systems/${encodeURIComponent(node.id)}`;
  writeName(view.name, text(node.name));
  write(view.state, status[0]!.toUpperCase() + status.slice(1));
  write(view.hardware, text(node.cpuModel));
  [
    percent(node.cpuPercent),
    capacity(node.memoryUsedBytes, node.memoryTotalBytes, node.memoryPercent),
    capacity(node.diskUsedBytes, node.diskTotalBytes, node.diskPercent),
  ].forEach((value, index) => write(view.values[index], value));
  [
    usageRatio(node.cpuPercent),
    usageRatio(node.memoryPercent, node.memoryUsedBytes, node.memoryTotalBytes),
    usageRatio(node.diskPercent, node.diskUsedBytes, node.diskTotalBytes),
  ].forEach((ratio, index) =>
    view.meters[index]!.style.setProperty("--vps-fill", ratio.toFixed(4)),
  );
  write(view.rx, `${rate(node.network?.rxBytesPerSecond)} ↓`);
  write(view.tx, `↑ ${rate(node.network?.txBytesPerSecond)}`);
  write(view.uptimeValue, uptime(node.uptimeSeconds));
  timeLabel(view.updated, node.updatedAt, "Updated ");
  const fields = [
    text(node.os),
    text(node.kernel),
    text(node.cpuModel),
    `${finite(node.cores) ? node.cores : "—"} / ${finite(node.threads) ? node.threads : "—"}`,
    Array.isArray(node.loadAverage)
      ? node.loadAverage
          .map((value) => (finite(value) ? loadNumber.format(value) : "—"))
          .join(" / ")
      : "—",
    text(node.agentVersion),
  ];
  Object.values(view.fields).forEach((field, index) =>
    write(field, fields[index] ?? ""),
  );
  view.swap.root.hidden =
    !finite(node.swapUsedBytes) && !finite(node.swapTotalBytes);
  write(
    view.swap.value,
    capacity(node.swapUsedBytes, node.swapTotalBytes, null),
  );
  view.swap.meter?.style.setProperty(
    "--vps-fill",
    usageRatio(null, node.swapUsedBytes, node.swapTotalBytes).toFixed(4),
  );
  const sensors: [string, number][] = [];
  if (
    node.temperaturesCelsius &&
    typeof node.temperaturesCelsius === "object" &&
    !Array.isArray(node.temperaturesCelsius)
  ) {
    for (const [name, value] of Object.entries(node.temperaturesCelsius)) {
      if (finite(value)) sensors.push([name, value]);
    }
  }
  view.thermal.hidden = !sensors.length;
  syncItems(
    view.temperatures,
    view.temperatureViews,
    sensors,
    (item) => item[0],
    ([name]) => {
      const row = metricRow("");
      const label = createMarquee();
      label.source.textContent = name;
      row.root.firstElementChild?.append(label.root);
      return row;
    },
    (row, [, value]) => {
      write(row.value, `${number.format(value)} °C`);
    },
  );

  const cpu = node.cpuBreakdown || {};
  const hasBreakdown = cpuFields.some(([key]) => finite(cpu[key]));
  view.breakdown.hidden = !hasBreakdown;
  for (const [key, row] of view.breakdownViews) {
    row.root.hidden = !finite(cpu[key]);
    write(row.value, percent(cpu[key]));
    if (key !== "idlePercent")
      row.root.style.setProperty("--vps-fill", usageRatio(cpu[key]).toFixed(4));
  }
  const cores = Array.isArray(node.cpuCorePercents)
    ? node.cpuCorePercents.map((value, index) => ({ index, value }))
    : [];
  view.perCpu.hidden = !cores.some((core) => finite(core.value));
  setSectionAvailable(
    view.processorSection,
    hasBreakdown || !view.perCpu.hidden,
    view.systemSection,
  );
  syncItems(
    view.coreList,
    view.coreViews,
    cores,
    (item) => String(item.index),
    (item) => metricRow(`CPU ${item.index}`),
    (row, item) => {
      write(row.value, percent(item.value));
      row.root.style.setProperty(
        "--vps-fill",
        usageRatio(item.value).toFixed(4),
      );
    },
  );

  const filesystems: VpsFilesystem[] = Array.isArray(node.filesystems)
    ? node.filesystems.filter((fs) => fs && typeof fs.name === "string")
    : [];
  view.filesystemGroup.hidden = !filesystems.length;
  syncItems(
    view.filesystemRows,
    view.filesystemViews,
    filesystems,
    (fs) => fs.name || "",
    () => {
      const row = tableRow(4);
      row.root.className = "vps-fs-row";
      const name = createMarquee();
      row.cells[0]!.append(name.root);
      row.label = name.source;
      return row;
    },
    (row, fs) => {
      write(row.label, text(fs.name));
      const usedPercent =
        finite(fs.usedBytes) &&
        fs.usedBytes >= 0 &&
        finite(fs.totalBytes) &&
        fs.totalBytes > 0
          ? (fs.usedBytes / fs.totalBytes) * 100
          : null;
      [bytes(fs.usedBytes), bytes(fs.totalBytes), percent(usedPercent)].forEach(
        (value, index) => write(row.cells[index + 1], value),
      );
      row.root.style.setProperty(
        "--vps-fill",
        usageRatio(usedPercent).toFixed(4),
      );
    },
  );
  const io = node.diskIo || {};
  view.ioGroup.hidden = !ioFields.some(([key]) => finite(io[key]));
  for (const [key, , format] of ioFields) {
    const row = view.ioViews.get(key);
    if (row) write(row.value, format(io[key]));
  }
  setSectionAvailable(
    view.storageSection,
    !view.filesystemGroup.hidden || !view.ioGroup.hidden,
    view.systemSection,
  );

  const networkSampleStale = stale(node.network?.sampledAt);
  view.networkTimeContainer.hidden = !networkSampleStale;
  if (networkSampleStale)
    timeLabel(
      view.networkTime,
      node.network?.sampledAt,
      "Older network sample: ",
    );
  const interfaces: [string, VpsInterface][] =
    node.network?.interfaces && typeof node.network.interfaces === "object"
      ? Object.entries(node.network.interfaces)
      : [];
  syncItems(
    view.interfaces,
    view.interfaceViews,
    interfaces,
    (item) => item[0],
    () => {
      const row = tableRow(5);
      const label = createMarquee();
      row.cells[0]!.append(label.root);
      row.label = label.source;
      return row;
    },
    (row, [name, data]) => {
      write(row.label, name);
      [
        rate(data?.rxBytesPerSecond),
        rate(data?.txBytesPerSecond),
        bytes(data?.rxBytesTotal),
        bytes(data?.txBytesTotal),
      ].forEach((value, index) => write(row.cells[index + 1], value));
    },
  );

  const monitors: (VpsMonitor & { id: string })[] = Array.isArray(node.monitors)
    ? node.monitors.filter((item): item is VpsMonitor & { id: string } =>
        Boolean(item && typeof item.id === "string"),
      )
    : [];
  view.emptyProbes.hidden = monitors.length !== 0;
  syncItems(
    view.monitorRows,
    view.monitorViews,
    monitors,
    (item) => item.id,
    () => {
      const row = tableRow(5);
      const target = createMarquee();
      const link = element<HTMLAnchorElement>("a", "vps-probe-link");
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.append(target.root);
      const info = createMarquee();
      info.root.classList.add("vps-probe-info");
      const rowInfo = element<HTMLSpanElement>("span");
      const rowSample = element<HTMLTimeElement>("time");
      row.target = target.source;
      row.link = link;
      row.info = rowInfo;
      row.sample = rowSample;
      info.source.append(rowInfo, document.createTextNode(" / "), rowSample);
      row.cells[0]!.append(link, info.root);
      return row;
    },
    (row, monitor) => {
      write(row.target, text(monitor.target));
      if (row.link)
        row.link.href = `https://v-ps.net/monitors/${encodeURIComponent(monitor.target || monitor.id)}`;
      const protocol = text(monitor.protocol).toUpperCase();
      const endpoint = `${protocol}${finite(monitor.port) ? ` :${monitor.port}` : ""}`;
      write(
        row.info,
        `${endpoint}${finite(monitor.intervalSeconds) ? ` / ${monitor.intervalSeconds}s` : ""}${monitor.enabled === false ? " / Disabled" : ""}`,
      );
      if (row.sample)
        timeLabel(
          row.sample,
          monitor.updatedAt,
          stale(monitor.updatedAt) ? "Older sample: " : "",
        );
      row.root.toggleAttribute("data-disabled", monitor.enabled === false);
      [
        latency(monitor.responseMs),
        latency(monitor.averageResponseMs1h),
        `${latency(monitor.minimumResponseMs1h)} – ${latency(monitor.maximumResponseMs1h)}`,
        percent(monitor.packetLossPercent1h),
      ].forEach((value, index) => write(row.cells[index + 1], value));
    },
  );
  view.marquee.connect();
  view.marquee.schedule();
}
