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
    const routeDate = new Date(value);
    if (Number.isFinite(routeDate.getTime())) {
      const iso = routeDate.toISOString();
      const slug = `${iso.slice(0, 10)}-${iso.slice(11, 19).replace(/:/g, "")}`;
      const link = element("a", "status-incident-link");
      link.href = `https://status.gy.run/incidents/${slug}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.append(time);
      timeMarquee.source.append(link);
      article.classList.add("status-incident--linked");
      article.addEventListener("click", event => {
        if (event.defaultPrevented || event.target.closest("a, button, input, select, textarea") || window.getSelection()?.toString()) return;
        link.click();
      });
    } else {
      timeMarquee.source.append(time);
    }
    row.append(timeMarquee.root);
    meta.append(row);
  }
  if (meta.childElementCount) article.append(meta);
  return article;
}
