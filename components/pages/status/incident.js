import { el as element } from "../../ui/dom.js";
import { createMarquee } from "../../ui/marquee.js";
import { formatDateTimeSeconds } from "../../ui/time.js";
import { parseUtcDate } from "./render.js";
import MarkdownIt from "markdown-it";

// Incident content comes from the API; never interpret embedded HTML as markup.
const incidentMarkdown = new MarkdownIt({ html: false, breaks: true, linkify: true });

export function renderIncident(item) {
  const article = element("article", "status-incident");
  const heading = element("div", "status-incident-header status-announcement-header");
  if (typeof item.type === "string" && item.type && item.type !== "none") {
    heading.append(element("span", "status-incident-style", item.type));
  }
  if (typeof item.message === "string" && item.message.trim()) {
    const content = element("div", "status-incident-content");
    content.innerHTML = incidentMarkdown.render(item.message);
    for (const image of content.querySelectorAll("img")) {
      image.loading = "lazy";
      image.decoding = "async";
    }
    heading.append(content);
  }
  if (heading.childElementCount) article.append(heading);
  const meta = element("div", "status-incident-meta");
  for (const value of [item.timestamp]) {
    if (typeof value !== "string" || !value.trim()) continue;
    const date = parseUtcDate(value);
    const row = element("span");
    const timeMarquee = createMarquee({ className: "status-incident-meta-time" });
    const time = element("time", "", Number.isFinite(date.getTime()) ? formatDateTimeSeconds(date) : value);
    if (Number.isFinite(date.getTime())) time.dateTime = date.toISOString();
    timeMarquee.source.append(time);
    row.append(timeMarquee.root);
    meta.append(row);
  }
  if (meta.childElementCount) article.append(meta);
  return article;
}
