import "../../content/content-tabs.ts";
import { Marquee, createMarquee } from "../../hooks/marquee.ts";
import { el as element } from "../../lib/dom.ts";
import { cpuFields, ioFields } from "./format.ts";
import { metricRow, type DataRow, type MetricRow } from "./rows.ts";

export interface TabSection {
  button: HTMLButtonElement;
  panel: HTMLDivElement;
}

export interface NodeView {
  root: HTMLElement;
  heading: HTMLHeadingElement;
  anchor: HTMLAnchorElement;
  permalink: HTMLAnchorElement;
  anchorId: string;
  name: HTMLElement;
  state: HTMLElement;
  hardware: HTMLElement;
  values: HTMLElement[];
  meters: HTMLElement[];
  rx: HTMLElement;
  tx: HTMLElement;
  uptimeValue: HTMLElement;
  updated: HTMLElement;
  updatedContainer: HTMLTimeElement;
  fields: Record<string, HTMLElement>;
  swap: MetricRow;
  thermal: HTMLElement;
  temperatures: HTMLElement;
  temperatureViews: Map<string, MetricRow>;
  systemSection: TabSection;
  processorSection: TabSection;
  breakdown: HTMLElement;
  breakdownViews: Map<string, MetricRow>;
  perCpu: HTMLElement;
  coreList: HTMLElement;
  coreViews: Map<string, MetricRow>;
  storageSection: TabSection;
  filesystemGroup: HTMLElement;
  filesystemRows: HTMLTableSectionElement;
  filesystemViews: Map<string, DataRow>;
  ioGroup: HTMLElement;
  ioViews: Map<string, MetricRow>;
  marquee: Marquee;
  networkTime: HTMLElement;
  networkTimeContainer: HTMLTimeElement;
  interfaces: HTMLTableSectionElement;
  interfaceViews: Map<string, DataRow>;
  monitorRows: HTMLTableSectionElement;
  monitorViews: Map<string, DataRow>;
  emptyProbes: HTMLElement;
}

let nodeSequence = 0;

function contentTab(
  tabList: HTMLElement,
  panelsRoot: HTMLElement,
  idPrefix: string,
  index: number,
  label: string,
  selected: boolean,
): TabSection {
  const id = `${idPrefix}-${index}`;
  const button = element<HTMLButtonElement>("button", "tab-button", label);
  button.type = "button";
  button.id = id;
  button.setAttribute("role", "tab");
  button.setAttribute("aria-selected", String(selected));
  button.setAttribute("aria-controls", `${id}-content`);
  button.tabIndex = selected ? 0 : -1;

  const panel = element<HTMLDivElement>("div", "tab-content");
  panel.id = `${id}-content`;
  panel.setAttribute("role", "tabpanel");
  panel.setAttribute("aria-labelledby", id);
  panel.hidden = !selected;

  tabList.append(button);
  panelsRoot.append(panel);
  return { button, panel };
}

function table(
  parent: Element,
  headings: string[],
  label: string,
): HTMLTableSectionElement {
  const scroll = element<HTMLDivElement>("div", "vps-table-scroll");
  scroll.tabIndex = 0;
  scroll.setAttribute("role", "region");
  scroll.setAttribute("aria-label", label);
  const root = element<HTMLTableElement>("table", "vps-table");
  const head = element<HTMLTableSectionElement>("thead");
  const row = element<HTMLTableRowElement>("tr");
  for (const heading of headings) {
    const cell = element<HTMLTableCellElement>("th", "", heading);
    cell.scope = "col";
    row.append(cell);
  }
  head.append(row);
  const body = element<HTMLTableSectionElement>("tbody");
  root.append(head, body);
  scroll.append(root);
  parent.append(scroll);
  return body;
}

export function createNode(): NodeView {
  const idPrefix = `vps-node-${++nodeSequence}`;
  const root = element<HTMLElement>("article", "vps-node");
  const header = element<HTMLElement>("header", "vps-node-header");
  const heading = element<HTMLDivElement>("div", "vps-node-heading");
  const name = element<HTMLHeadingElement>("h2");
  const permalink = element<HTMLAnchorElement>("a", "vps-node-permalink", "#");
  const anchor = element<HTMLAnchorElement>("a", "vps-node-title-link");
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  root.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      (event.target instanceof Element &&
        event.target.closest(
          "a, button, input, select, textarea, [role='tab'], [role='region']",
        )) ||
      window.getSelection()?.toString()
    )
      return;
    anchor.click();
  });
  const nameText = createMarquee();
  anchor.append(nameText.root);
  name.append(permalink, anchor);
  const state = element<HTMLSpanElement>("span", "vps-state");
  heading.append(name, state);
  const sub = element<HTMLDivElement>("div", "vps-node-sub");
  const hardware = element<HTMLParagraphElement>("p", "vps-hardware");
  const hardwareText = createMarquee();
  hardware.append(hardwareText.root);
  const updatedContainer = element<HTMLTimeElement>("time", "vps-node-updated");
  const updatedText = createMarquee();
  updatedContainer.append(updatedText.root);
  sub.append(hardware, updatedContainer);
  header.append(heading, sub);

  const metrics = element<HTMLDListElement>("dl", "vps-metrics");
  const meters: HTMLElement[] = [];
  const values = ["CPU", "Memory", "Disk"].map((label) => {
    const group = element<HTMLDivElement>(
      "div",
      "vps-metric vps-metric--meter",
    );
    const value = element<HTMLElement>("dd");
    const content = createMarquee();
    content.source.textContent = "—";
    value.append(content.root);
    group.append(element("dt", "", label), value);
    metrics.append(group);
    meters.push(group);
    return content.source;
  });

  const networkMetric = element<HTMLDivElement>(
    "div",
    "vps-metric vps-metric--wide",
  );
  const networkValue = element<HTMLElement>("dd");
  const networkText = createMarquee();
  const rx = element<HTMLSpanElement>("span", "vps-net-rx");
  const tx = element<HTMLSpanElement>("span", "vps-net-tx");
  networkText.source.append(rx, document.createTextNode("  "), tx);
  networkValue.append(networkText.root);
  networkMetric.append(element("dt", "", "Network"), networkValue);

  const uptimeMetric = element<HTMLDivElement>("div", "vps-metric");
  const uptimeValueWrap = element<HTMLElement>("dd");
  const uptimeText = createMarquee();
  uptimeValueWrap.append(uptimeText.root);
  uptimeMetric.append(element("dt", "", "Uptime"), uptimeValueWrap);

  metrics.append(networkMetric, uptimeMetric);

  const tabsHost = element<HTMLElement>("content-tabs", "tabs vps-tabs");
  const tabList = element<HTMLDivElement>("div", "tab-list");
  tabList.setAttribute("role", "tablist");
  tabList.setAttribute("aria-label", "Server details");
  const panels = element<HTMLDivElement>("div", "tab-panels");
  tabsHost.append(tabList, panels);
  root.append(header, metrics, tabsHost);

  const marquee = new Marquee(root, root, { preserveUpdates: true });
  tabList.addEventListener("click", () => marquee.schedule());
  tabList.addEventListener("keydown", () => marquee.schedule());

  const systemSection = contentTab(
    tabList,
    panels,
    idPrefix,
    0,
    "System",
    true,
  );
  const system = systemSection.panel;
  const systemList = element<HTMLDListElement>("dl", "vps-system");
  const fields: Record<string, HTMLElement> = {};
  for (const label of [
    "OS",
    "Kernel",
    "CPU",
    "Cores / threads",
    "Load average",
    "Agent",
  ]) {
    const group = element("div");
    const value = element("dd");
    const content = createMarquee();
    value.append(content.root);
    group.append(element("dt", "", label), value);
    systemList.append(group);
    fields[label] = content.source;
  }
  system.append(systemList);
  const swap = metricRow("Swap");
  const swapMeter = swap.root.lastElementChild;
  if (swapMeter instanceof HTMLElement) {
    swapMeter.className = "vps-swap-meter";
    swap.meter = swapMeter;
  }
  systemList.append(swap.root);
  const thermal = element<HTMLDivElement>("div", "vps-extra");
  thermal.append(element("p", "vps-subtitle", "Temperatures"));
  const temperatures = element<HTMLDListElement>(
    "dl",
    "vps-system vps-temperatures",
  );
  thermal.append(temperatures);
  system.append(thermal);

  const processorSection = contentTab(
    tabList,
    panels,
    idPrefix,
    1,
    "CPU",
    false,
  );
  const processor = processorSection.panel;
  const breakdown = element<HTMLDListElement>("dl", "vps-cpu-breakdown");
  const breakdownViews = new Map<string, MetricRow>(
    cpuFields.map(([key, label]): [string, MetricRow] => {
      const row = metricRow(label);
      if (key === "idlePercent") row.root.dataset.passive = "";
      breakdown.append(row.root);
      return [key, row];
    }),
  );
  processor.append(breakdown);
  const perCpu = element<HTMLDivElement>("div", "vps-extra");
  perCpu.append(element("p", "vps-subtitle", "Per CPU"));
  const coreList = element<HTMLDListElement>("dl", "vps-core-usage");
  perCpu.append(coreList);
  processor.append(perCpu);

  const storageSection = contentTab(
    tabList,
    panels,
    idPrefix,
    2,
    "Storage",
    false,
  );
  const storage = storageSection.panel;
  const filesystemGroup = element<HTMLDivElement>("div", "vps-extra");
  const filesystemRows = table(
    filesystemGroup,
    ["Filesystem", "Used", "Total", "Usage"],
    "Filesystems",
  );
  storage.append(filesystemGroup);
  const ioGroup = element<HTMLDivElement>("div", "vps-extra");
  ioGroup.append(element("p", "vps-subtitle", "Disk I/O"));
  const ioList = element<HTMLDListElement>("dl", "vps-io-metrics");
  const ioViews = new Map<string, MetricRow>(
    ioFields.map(([key, label]): [string, MetricRow] => {
      const row = metricRow(label);
      ioList.append(row.root);
      return [key, row];
    }),
  );
  ioGroup.append(ioList);
  storage.append(ioGroup);

  const networkSection = contentTab(
    tabList,
    panels,
    idPrefix,
    3,
    "Interfaces",
    false,
  );
  const network = networkSection.panel;
  const networkTimeContainer = element<HTMLTimeElement>(
    "time",
    "vps-sample-time",
  );
  const networkTimeText = createMarquee();
  networkTimeContainer.append(networkTimeText.root);
  network.append(networkTimeContainer);
  const interfaces = table(
    network,
    ["Interface", "Receive", "Send", "Received total", "Sent total"],
    "Network interfaces",
  );

  const probesSection = contentTab(
    tabList,
    panels,
    idPrefix,
    4,
    "Probes",
    false,
  );
  const probes = probesSection.panel;
  const monitorRows = table(
    probes,
    ["Target", "Now", "1h avg", "1h min–max", "1h loss"],
    "Network probes",
  );
  const emptyProbes = element("p", "vps-table-note", "No probes.");
  probes.append(emptyProbes);

  return {
    root,
    heading: name,
    anchor,
    permalink,
    anchorId: "",
    name: nameText.source,
    state,
    hardware: hardwareText.source,
    values,
    meters,
    rx,
    tx,
    uptimeValue: uptimeText.source,
    updated: updatedText.source,
    updatedContainer,
    fields,
    swap,
    thermal,
    temperatures,
    temperatureViews: new Map(),
    systemSection,
    processorSection,
    breakdown,
    breakdownViews,
    perCpu,
    coreList,
    coreViews: new Map(),
    storageSection,
    filesystemGroup,
    filesystemRows,
    filesystemViews: new Map(),
    ioGroup,
    ioViews,
    marquee,
    networkTime: networkTimeText.source,
    networkTimeContainer,
    interfaces,
    interfaceViews: new Map(),
    monitorRows,
    monitorViews: new Map(),
    emptyProbes,
  };
}
