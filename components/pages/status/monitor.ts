import { html, nothing, svg } from "lit";
import type { StatusCheck, StatusMonitor } from "../../types/api.ts";
import {
  formatChecked,
  formatLatency,
  formatUptime,
  stateInfo,
} from "./render.ts";

const levels = "▁▂▃▄▅▆▇█";

export function renderMonitor(
  monitor: StatusMonitor | undefined,
  history: StatusCheck[] | undefined,
) {
  const info = stateInfo(monitor?.status);
  const checks = Array.isArray(history) ? history.slice(-50) : [];
  const maxPing = Math.max(
    1,
    ...checks.map((check) => Number(check?.ping) || 0),
  );
  const serviceClass = `status-service is-${info.className}`;
  const serviceName = String(monitor?.name || "Unnamed service");
  const operational = checks.filter((check) => check?.status === 1).length;
  const heartbeatLabel = `${monitor?.name || "Service"}: ${operational} of the last ${checks.length} checks operational, oldest to newest`;

  const content = html` <div class="status-service-heading">
      <span class="status-service-name">${serviceName}</span>
      <span class="status-service-state">${info.label}</span>
    </div>
    ${
      checks.length
        ? html`
            <svg
              class="status-heartbeat"
              viewBox="0 0 ${checks.length * 10} 16"
              preserveAspectRatio="none"
              role="img"
              aria-label=${heartbeatLabel}
            >
              ${checks.map((check, index) => {
                const state = stateInfo(check?.status);
                const ping = Math.max(0, Number(check?.ping) || 0);
                const level =
                  state.className === "up"
                    ? Math.min(7, Math.round((ping / maxPing) * 7))
                    : 0;
                const title = `${state.label} / ${formatLatency(check?.ping)} / ${formatChecked(check?.time)}`;
                return svg`<text class="status-heartbeat-dot is-${state.className} notranslate" translate="no" x=${String(index * 10)} y="14" textLength="10" lengthAdjust="spacingAndGlyphs" aria-hidden="true">${levels[level]}<title>${title}</title></text>`;
              })}
            </svg>
          `
        : nothing
    }
    <div class="status-service-meta">
      <span class="status-service-uptime"
        >24h ${formatUptime(monitor?.uptime24h)}</span
      >
      <span class="status-service-ping">${formatLatency(monitor?.ping)}</span>
    </div>
    ${
      monitor?.message
        ? html`<p class="status-service-message">${String(monitor.message)}</p>`
        : nothing
    }`;

  if (monitor?.id) {
    return html`<a
      class=${serviceClass}
      href=${`https://status.gy.run/endpoints/${encodeURIComponent(monitor.id)}`}
      target="_blank"
      rel="noopener noreferrer"
      >${content}</a
    >`;
  }
  return html`<article class=${serviceClass}>${content}</article>`;
}
