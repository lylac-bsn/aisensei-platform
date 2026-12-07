/**
 * Teacher Report — Adventure Journal live preview helpers.
 * Preview-only UI; does not change publish payload or student-facing screens.
 */

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function journalBookInner() {
  return `
    <div class="lr-journal-book" id="report-journal-book">
      <section class="lr-journal-page is-left" aria-label="今日の冒険">
        <p class="lr-journal-page-label">TODAY'S ADVENTURE</p>
        <h3 class="lr-journal-title" id="report-preview-chapter">今日のチャプター</h3>
        <p class="lr-journal-class" id="report-preview-class"></p>
        <p class="lr-journal-summary is-empty" id="report-preview-summary">レッスン内容を書くと、ここに物語が現れます。</p>
      </section>
      <div class="lr-journal-spine" aria-hidden="true"></div>
      <section class="lr-journal-page is-right" aria-label="今日覚えたこと">
        <p class="lr-journal-page-label">WHAT WE LEARNED</p>
        <p class="lr-journal-vocab-empty" id="report-preview-words-empty">英語と日本語を入れると、単語カードが並びます。</p>
        <ul class="lr-journal-vocab" id="report-preview-words" hidden></ul>
        <span class="lr-journal-stamp" aria-hidden="true">よくがんばったね</span>
      </section>
      <img class="lr-journal-mascot" src="images/fukurou.svg" alt="" width="64" height="64" decoding="async">
    </div>`;
}

/**
 * Build the open-book preview markup for the teacher Report workspace.
 */
export function journalPreviewHtml() {
  return `
    <aside class="gc-report-preview" aria-label="アドベンチャージャーナルのプレビュー">
      <div class="lr-journal-head">
        <p class="gc-kicker">アドベンチャージャーナル プレビュー</p>
        <p class="lr-journal-note">今後の見た目案です。いま届く内容はレッスンまとめと単語です。</p>
      </div>
      ${journalBookInner()}
    </aside>`;
}

/**
 * Read-only Adventure Journal for published report detail.
 */
export function journalDetailHtml() {
  return `
    <aside class="gc-report-preview lr-journal-detail" aria-label="送信済みアドベンチャージャーナル">
      <div class="lr-journal-head">
        <p class="gc-kicker">アドベンチャージャーナル</p>
        <p class="lr-journal-note">送信済みのレッスンレポートです。</p>
      </div>
      ${journalBookInner()}
    </aside>`;
}

/**
 * Fallback list title when no custom adventure title exists.
 */
export function fallbackReportTitle(whenLabel) {
  const day = String(whenLabel || "").split("·")[0]?.trim();
  return day ? `${day}のレッスンレポート` : "レッスンレポート";
}

/**
 * Derive a friendly chapter heading from class title + date label.
 */
export function chapterHeading(classTitle, whenLabel) {
  const title = String(classTitle || "").trim() || "クラス";
  if (!whenLabel || whenLabel === "日時未設定") return `${title}の冒険`;
  const day = String(whenLabel).split("·")[0]?.trim() || "";
  return day ? `${day}の冒険` : `${title}の冒険`;
}

/**
 * Update the live journal preview from current editor values.
 * @param {ParentNode} root
 * @param {{ summary?: string, phrases?: Array<{en:string, ja:string}>, classTitle?: string, whenLabel?: string, chapterTitle?: string }} data
 */
export function paintJournalPreview(root, data = {}) {
  const summaryEl = root.querySelector("#report-preview-summary");
  const wordsEl = root.querySelector("#report-preview-words");
  const wordsEmpty = root.querySelector("#report-preview-words-empty");
  const whenEl = root.querySelector("#report-preview-when");
  const chapterEl = root.querySelector("#report-preview-chapter");
  const classEl = root.querySelector("#report-preview-class");
  if (!summaryEl || !wordsEl) return;

  const summary = String(data.summary || "").trim();
  const classTitle = String(data.classTitle || "").trim();
  const whenLabel = String(data.whenLabel || "").trim();
  const phrases = Array.isArray(data.phrases) ? data.phrases : [];

  if (whenEl) whenEl.textContent = whenLabel || "日時を選ぶと表示されます";
  if (chapterEl) {
    chapterEl.textContent = String(data.chapterTitle || "").trim() || chapterHeading(classTitle, whenLabel);
  }
  if (classEl) classEl.textContent = classTitle ? `クラス：${classTitle}` : "";

  if (summary) {
    summaryEl.classList.remove("is-empty");
    summaryEl.textContent = summary;
  } else {
    summaryEl.classList.add("is-empty");
    summaryEl.textContent = "レッスン内容を書くと、ここに物語が現れます。";
  }

  const complete = phrases.filter((row) => row.en && row.ja);
  if (!complete.length) {
    wordsEl.hidden = true;
    wordsEl.innerHTML = "";
    if (wordsEmpty) wordsEmpty.hidden = false;
    return;
  }

  if (wordsEmpty) wordsEmpty.hidden = true;
  wordsEl.hidden = false;
  wordsEl.innerHTML = complete
    .map((row) => `<li><span>${escapeHtml(row.en)}</span><span>${escapeHtml(row.ja)}</span></li>`)
    .join("");
}

/**
 * Wire mobile Edit / Preview segmented control.
 * Returns a cleanup function.
 */
export function bindMobilePreviewToggle(root) {
  const layout = root.querySelector(".gc-report-layout");
  const toggle = root.querySelector(".lr-mobile-toggle");
  if (!layout || !toggle) return () => {};

  layout.classList.add("is-show-edit");
  const buttons = [...toggle.querySelectorAll("[data-mobile-view]")];
  const setView = (view) => {
    layout.classList.toggle("is-show-edit", view === "edit");
    layout.classList.toggle("is-show-preview", view === "preview");
    buttons.forEach((btn) => {
      const on = btn.getAttribute("data-mobile-view") === view;
      btn.classList.toggle("is-current", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
  };

  buttons.forEach((btn) => {
    btn.addEventListener("click", () => setView(btn.getAttribute("data-mobile-view") || "edit"));
  });
  setView("edit");

  return () => {
    layout.classList.remove("is-show-edit", "is-show-preview");
  };
}
