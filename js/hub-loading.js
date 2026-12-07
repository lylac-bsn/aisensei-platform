/** Shared hub loading overlay for page/feature transitions. */

let depth = 0;

function ensureLoadingEl() {
  let el = document.getElementById("hub-loading");
  if (el) return el;
  const host = document.querySelector(".gc-workspace") || document.getElementById("platform-hub");
  if (!host) return null;
  el = document.createElement("div");
  el.id = "hub-loading";
  el.className = "gc-loading";
  el.hidden = true;
  el.setAttribute("aria-hidden", "true");
  el.innerHTML = `
    <div class="gc-loading-card" role="status" aria-live="polite" aria-busy="true">
      <span class="gc-loading-spin" aria-hidden="true"></span>
      <p class="gc-loading-text">よみこみ中…</p>
    </div>`;
  host.appendChild(el);
  return el;
}

/** Inline panel placeholder matching the hub loading card. */
export function panelLoadingHtml(message = "よみこみ中…") {
  const text = String(message || "よみこみ中…");
  const safe = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
  return `
    <div class="gc-panel-loading" role="status" aria-live="polite" aria-busy="true">
      <div class="gc-loading-card">
        <span class="gc-loading-spin" aria-hidden="true"></span>
        <p class="gc-loading-text">${safe}</p>
      </div>
    </div>`;
}

export function showHubLoading(message = "よみこみ中…") {
  const el = ensureLoadingEl();
  if (!el) return;
  depth += 1;
  const text = el.querySelector(".gc-loading-text");
  if (text) text.textContent = message || "よみこみ中…";
  el.hidden = false;
  el.setAttribute("aria-hidden", "false");
  document.getElementById("platform-hub")?.setAttribute("aria-busy", "true");
}

export function hideHubLoading() {
  depth = Math.max(0, depth - 1);
  if (depth > 0) return;
  const el = document.getElementById("hub-loading");
  if (el) {
    el.hidden = true;
    el.setAttribute("aria-hidden", "true");
  }
  document.getElementById("platform-hub")?.removeAttribute("aria-busy");
}

export async function withHubLoading(task, message = "よみこみ中…") {
  showHubLoading(message);
  try {
    return await task();
  } finally {
    hideHubLoading();
  }
}
