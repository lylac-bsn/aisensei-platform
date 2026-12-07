/**
 * Student Adventure Hub — 宿題クエスト + 冒険のきろく
 * Replaces the circular learn-hub wheel. Does not touch .hw-play gameplay.
 */

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

const ICONS = {
  clipboard: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="3.5" width="10" height="3" rx="1" fill="none" stroke="currentColor" stroke-width="1.7"/><rect x="5" y="5.5" width="14" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M9 11h6M9 14.5h4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  journal: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h10.5A1.5 1.5 0 0 1 19 5v15.5H8.5A2.5 2.5 0 0 0 6 23" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6 3.5A2.5 2.5 0 0 0 3.5 6v14A2.5 2.5 0 0 0 6 22.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9.5 8h6M9.5 11.5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h6.5A2.5 2.5 0 0 1 14 7v13.5H7A2 2 0 0 1 5 18.5v-14z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M19 4.5h-6.5A2.5 2.5 0 0 0 10 7v13.5h7A2 2 0 0 0 19 18.5v-14z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 7v13.5" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 6.5v11l9-5.5z" fill="currentColor"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8v3a4 4 0 0 1-8 0V4z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 5.5H5.5A2.5 2.5 0 0 0 5.5 10C7 10 8 8.5 8 7M16 5.5h2.5A2.5 2.5 0 0 1 18.5 10C17 10 16 8.5 16 7M10 14h4v2.5H10zM9 20h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  star: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.5 2.2 4.6 5 .7-3.6 3.5.9 5.1L12 15.2 7.5 17.4l.9-5.1L4.8 8.8l5-.7z" fill="currentColor"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5 10 17l8.5-9.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8 3.5v3.5M16 3.5v3.5M3.5 10h17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  person: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3.25" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5.5 19.2c1.6-3 4-4.5 6.5-4.5s4.9 1.5 6.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
};

function formatDueLabel(dueOn) {
  if (!dueOn) return "";
  const date = new Date(`${dueOn}T12:00:00+09:00`);
  if (Number.isNaN(date.getTime())) return dueOn;
  return date.toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
  });
}

function formatLessonDate(ms) {
  if (!ms) return "";
  return new Date(ms).toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
    weekday: "short",
  });
}

function formatLessonDateLong(ms) {
  if (!ms) return "日時未設定";
  return new Date(ms).toLocaleString("ja-JP", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "long",
    day: "numeric",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function teacherReportLabel(name) {
  const raw = String(name || "").trim();
  if (!raw) return "";
  const labeled = /先生$/.test(raw) ? raw : `${raw}先生`;
  return `${labeled}からのレポート`;
}

function phrasePreview(item, limit = 3) {
  const phrases = Array.isArray(item.phrases) ? item.phrases : [];
  return phrases
    .map((row) => String(row?.en || "").trim())
    .filter(Boolean)
    .slice(0, limit);
}

function phraseCount(item) {
  const phrases = Array.isArray(item.phrases) ? item.phrases : [];
  return phrases.filter((row) => row?.en || row?.ja).length;
}

function enrichRow(row, progressMap) {
  const progress = progressMap?.get(row.assignmentId) || null;
  const total = Number(progress?.total || row.item.questionCount || 0) || 0;
  const done = row.state.completed
    ? total
    : (Array.isArray(progress?.doneIds) ? progress.doneIds.length : Number(progress?.correctCount) || 0);
  const percent = Number(progress?.percent) || row.state.percent
    || (total ? Math.round((done / total) * 100) : 0);
  const stars = Number(progress?.stars) || 0;
  const completedAt = progress?.finishedAt?.toMillis?.()
    || noteMillis(progress?.finishedAt)
    || progress?.completedAt?.toMillis?.()
    || Number(progress?.completedAtMs)
    || noteMillis(progress?.completedAt)
    || 0;
  return {
    ...row,
    progress,
    total,
    done,
    percent: Math.min(100, Math.max(0, percent)),
    stars,
    completedAt,
  };
}

function noteMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number") return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function isActiveQuest(row) {
  return !row.state.completed;
}

function isInProgress(row) {
  return !row.state.completed && row.state.started;
}

function isUpcoming(row) {
  return !row.state.completed && !row.state.started;
}

function statusLabel(row) {
  if (row.state.completed) return "クエストクリア";
  if (row.state.overdue) return "期限切れ";
  if (row.state.started) return "チャレンジ中";
  return "これから";
}

function actionLabel(row) {
  if (row.state.completed) return "結果を見る";
  if (row.state.started) return "つづきから";
  return "はじめる";
}

function featuredActionLabel(row) {
  if (row.state.started) return "つづきからはじめる";
  return "クエストをはじめる";
}

/** Class name only when it adds info beyond the homework title. */
function distinctClassName(row) {
  const title = String(row.item.title || "").trim();
  const className = String(row.item.className || "").trim();
  if (!className || className === title) return "";
  return className;
}

function cardTone(row) {
  if (row.state.completed) return "done";
  if (row.state.overdue) return "late";
  if (row.state.started) return "progress";
  return "new";
}

function starCaption(stars) {
  const n = Math.max(0, Math.round(Number(stars) || 0));
  if (n === 3) return "3つのスターをゲット！";
  if (n === 1) return "1つのスターをゲット！";
  if (n === 2) return "2つのスターをゲット！";
  if (n > 0) return `${n}スターをゲット！`;
  return "";
}

function starsDisplayHtml(stars) {
  const n = Math.max(0, Math.round(Number(stars) || 0));
  if (!n) return "";
  const caption = starCaption(n);
  if (n <= 3) {
    const icons = [0, 1, 2].map((i) => (
      `<span class="ah-star ${i < n ? "is-on" : "is-off"}" aria-hidden="true">${ICONS.star}</span>`
    )).join("");
    return `
      <div class="ah-card-stars" aria-label="${n}スター">
        <div class="ah-star-row">${icons}</div>
        ${caption ? `<p class="ah-star-caption">${escapeHtml(caption)}</p>` : ""}
      </div>`;
  }
  return `
    <div class="ah-card-stars" aria-label="${n}スター">
      <div class="ah-star-row is-count">
        <span class="ah-star is-on" aria-hidden="true">${ICONS.star}</span>
        <strong class="ah-star-num">${n}</strong>
      </div>
      <p class="ah-star-caption">${escapeHtml(caption)}</p>
    </div>`;
}

function selectFeatured(activeRows) {
  if (!activeRows.length) return null;
  const inProgress = activeRows
    .filter((row) => isInProgress(row))
    .sort((a, b) => String(a.item.dueOn || "9999").localeCompare(String(b.item.dueOn || "9999")));
  if (inProgress.length) return inProgress[0];
  const byDue = [...activeRows].sort((a, b) => (
    String(a.item.dueOn || "9999").localeCompare(String(b.item.dueOn || "9999"))
    || (b.item.time || 0) - (a.item.time || 0)
  ));
  return byDue[0] || null;
}

function reportClassName(item) {
  return String(item.className || item.classTitle || "").trim() || "レッスン";
}

function reportExcerpt(item) {
  const summary = String(item.summary || "").trim();
  if (!summary) return "";
  return summary.length > 110 ? `${summary.slice(0, 109)}…` : summary;
}

function goBookLessons() {
  const btn = document.querySelector('[data-hub-action="book"]');
  if (!btn) return false;
  btn.dataset.hubLabel = "講座を予約";
  btn.click();
  return true;
}

/**
 * @param {HTMLElement} root
 * @param {{
 *   uid: string,
 *   homeworkRows: Array,
 *   reports: Array,
 *   progressMap: Map,
 *   learnHubUi: { mode: string, homeworkId: string, reportId: string },
 *   persistUi: () => void,
 *   getStartHomework: () => (Function|null),
 *   onRefresh: () => void,
 * }} options
 */
export function mountAdventureHub(root, options) {
  const {
    homeworkRows: rawRows = [],
    reports = [],
    progressMap = new Map(),
    learnHubUi,
    persistUi,
    getStartHomework,
    onRefresh,
  } = options;

  const rows = rawRows.map((row) => enrichRow(row, progressMap));
  const activeRows = rows.filter(isActiveQuest);
  const completedRows = rows.filter((row) => row.state.completed)
    .sort((a, b) => (b.completedAt || b.item.time || 0) - (a.completedAt || a.item.time || 0));
  const inProgressCount = rows.filter(isInProgress).length;
  const upcomingCount = rows.filter(isUpcoming).length;
  const completedCount = completedRows.length;
  const featured = selectFeatured(activeRows);

  let mode = learnHubUi.mode === "reports" ? "reports" : "homework";
  // active | progress | upcoming | done — overview + collection stay in sync
  let hwFilter = activeRows.length ? "active" : (completedCount ? "done" : "active");
  let hwSort = "newest";
  let openReportId = mode === "reports" ? String(learnHubUi.reportId || "") : "";
  if (openReportId && !reports.some((item) => item.id === openReportId)) openReportId = "";

  if (mode === "homework" && learnHubUi.homeworkId) {
    const focus = rows.find((row) => row.assignmentId === learnHubUi.homeworkId);
    if (focus?.state.completed) hwFilter = "done";
    else if (focus && isInProgress(focus)) hwFilter = "progress";
    else if (focus && isUpcoming(focus)) hwFilter = "upcoming";
  }

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  root._learnWheelCleanup?.();
  root._learnWheelCleanup = null;

  root.innerHTML = `
    <div class="gc-learn-hub is-adventure" id="adventure-hub">
      <div class="gc-learn-home ah-home" id="learn-home">
        <header class="ah-head">
          <h1 class="ah-title">学びの冒険</h1>
          <p class="ah-lead" id="ah-lead">今日も楽しく英語にチャレンジしよう！</p>
          <div class="ah-tabs" role="tablist" aria-label="学びの冒険のきりかえ">
            <button type="button" class="ah-tab" role="tab" id="ah-tab-homework" data-ah-mode="homework"
              aria-controls="ah-panel-homework" aria-selected="true">
              <span class="ah-tab-ico" aria-hidden="true">${ICONS.clipboard}</span>
              <span>宿題クエスト</span>
            </button>
            <button type="button" class="ah-tab" role="tab" id="ah-tab-reports" data-ah-mode="reports"
              aria-controls="ah-panel-reports" aria-selected="false">
              <span class="ah-tab-ico" aria-hidden="true">${ICONS.journal}</span>
              <span>冒険のきろく</span>
            </button>
          </div>
        </header>
        <div class="ah-panels">
          <section class="ah-panel" id="ah-panel-homework" role="tabpanel" aria-labelledby="ah-tab-homework"></section>
          <section class="ah-panel" id="ah-panel-reports" role="tabpanel" aria-labelledby="ah-tab-reports" hidden></section>
        </div>
      </div>
      <div class="gc-learn-play" id="hw-play" hidden></div>
    </div>`;

  const hubRoot = root.querySelector("#adventure-hub");
  const home = root.querySelector("#learn-home");
  const playHost = root.querySelector("#hw-play");
  const hwPanel = root.querySelector("#ah-panel-homework");
  const reportPanel = root.querySelector("#ah-panel-reports");
  const lead = root.querySelector("#ah-lead");
  const platformHub = document.getElementById("platform-hub");

  const setHomeworkFocus = (on) => {
    hubRoot?.classList.toggle("is-playing", on);
    platformHub?.classList.toggle("is-hw-focus", on);
    if (on) platformHub?.classList.remove("is-nav-open");
  };

  const showHome = () => {
    if (playHost) {
      playHost.hidden = true;
      playHost.replaceChildren();
    }
    if (home) home.hidden = false;
    setHomeworkFocus(false);
  };

  const showPlay = () => {
    if (home) home.hidden = true;
    if (playHost) playHost.hidden = false;
    setHomeworkFocus(true);
  };

  const launchHomework = (assignmentId, format, extras = {}) => {
    const fn = typeof getStartHomework === "function" ? getStartHomework() : null;
    if (typeof fn === "function") fn(assignmentId, format, extras);
  };

  const persist = () => {
    learnHubUi.mode = mode;
    if (typeof persistUi === "function") persistUi();
  };

  const setMode = (next, { openReport = openReportId } = {}) => {
    mode = next === "reports" ? "reports" : "homework";
    openReportId = mode === "reports" ? openReport : "";
    learnHubUi.mode = mode;
    if (mode === "homework") learnHubUi.reportId = "";
    else learnHubUi.reportId = openReportId;
    persist();
    paint();
  };

  function questBookArt({ hero = false } = {}) {
    return `
      <div class="ah-quest-illust" aria-hidden="true">
        <span class="ah-spark a">${ICONS.star}</span>
        <span class="ah-spark b">${ICONS.star}</span>
        <span class="ah-spark c">${ICONS.star}</span>
        <div class="ah-quest-book${hero ? " is-hero" : ""}">
          <span class="ah-quest-star">${ICONS.star}</span>
          <span class="ah-quest-book-label">QUEST</span>
        </div>
      </div>`;
  }

  function scrollArtHtml() {
    return `
      <div class="ah-scroll-art" aria-hidden="true">
        <span class="ah-scroll-roll"></span>
        <span class="ah-scroll-body">
          <span class="ah-scroll-seal">${ICONS.star}</span>
        </span>
        <span class="ah-scroll-roll is-bottom"></span>
      </div>`;
  }

  function trophyArtHtml() {
    return `
      <div class="ah-trophy-art" aria-hidden="true">
        <span class="ah-spark a">${ICONS.star}</span>
        <span class="ah-spark b">${ICONS.star}</span>
        <span class="ah-trophy-cup">${ICONS.trophy}</span>
      </div>`;
  }

  function emptyStageHtml() {
    return `
      <article class="ah-stage is-empty">
        ${questBookArt({ hero: true })}
        <h2>つぎの冒険を準備中！</h2>
        <p>新しい宿題が届いたら、ここからチャレンジできるよ。</p>
        <button type="button" class="ah-btn is-primary is-pill" data-ah-book>
          <span class="ah-btn-ico" aria-hidden="true">${ICONS.calendar}</span>
          <span>レッスンの予定を見る</span>
        </button>
      </article>`;
  }

  function celebrationHtml() {
    const countLine = completedCount === 1
      ? "1つのクエストをクリアしたよ！"
      : `${completedCount}つのクエストをクリアしたよ！`;
    return `
      <article class="ah-celebrate" aria-label="すべてのクエストをクリア">
        <div class="ah-celebrate-copy">
          <h2>すべてのクエストをクリア！</h2>
          <p>よくがんばったね！つぎの冒険も楽しみにしていてね。</p>
          <p class="ah-celebrate-count">
            <span class="ah-celebrate-ico" aria-hidden="true">${ICONS.trophy}</span>
            <span>${escapeHtml(countLine)}</span>
          </p>
        </div>
        <div class="ah-celebrate-art" aria-hidden="true">
          ${trophyArtHtml()}
        </div>
      </article>`;
  }

  function featuredHtml(row) {
    const due = formatDueLabel(row.item.dueOn);
    const className = distinctClassName(row);
    const qLabel = row.total ? `${row.done} / ${row.total} 問` : (row.percent ? `${row.percent}%` : "");
    const progressBlock = row.state.started && !row.state.completed
      ? `<div class="ah-progress" aria-label="進捗 ${row.percent}%">
           <div class="ah-progress-track"><span style="width:${Math.max(row.percent ? 8 : 0, row.percent)}%"></span></div>
           <p class="ah-progress-label">${escapeHtml(qLabel || `${row.percent}%`)}</p>
         </div>`
      : (row.total
        ? `<p class="ah-featured-meta-q">${row.total} 問のクエスト</p>`
        : "");

    return `
      <article class="ah-featured" data-featured-id="${escapeHtml(row.assignmentId)}">
        <div class="ah-featured-copy">
          <p class="ah-kicker">NEXT QUEST</p>
          <h2>つぎのクエストに出かけよう！</h2>
          <p class="ah-featured-title">${escapeHtml(row.item.title || "きょうのしゅくだい")}</p>
          <div class="ah-featured-facts">
            ${className ? `<span>${escapeHtml(className)}</span>` : ""}
            <span>${due ? `${escapeHtml(due)}まで` : "期日なし"}</span>
            <span class="ah-status is-${cardTone(row)}">${escapeHtml(statusLabel(row))}</span>
          </div>
          ${progressBlock}
          <button type="button" class="ah-btn is-primary" data-ah-hw="${escapeHtml(row.assignmentId)}"
            data-format="${escapeHtml(row.item.format || "")}" data-replay="">
            <span>${escapeHtml(featuredActionLabel(row))}</span>
            <span aria-hidden="true">▶</span>
          </button>
        </div>
        <div class="ah-featured-art" aria-hidden="true">
          ${questBookArt({ hero: true })}
          <img class="ah-featured-mascot" src="images/fukurou.svg" alt="" width="88" height="96" decoding="async">
        </div>
      </article>`;
  }

  function overviewHtml() {
    const items = [
      {
        key: "progress",
        count: inProgressCount,
        label: "チャレンジ中",
        icon: ICONS.play,
        selected: hwFilter === "progress",
      },
      {
        key: "upcoming",
        count: upcomingCount,
        label: "これから",
        icon: ICONS.clipboard,
        selected: hwFilter === "upcoming",
      },
      {
        key: "done",
        count: completedCount,
        label: "クエストクリア",
        icon: ICONS.trophy,
        selected: hwFilter === "done",
      },
    ];
    return `
      <div class="ah-overview" role="group" aria-label="宿題のフィルター">
        ${items.map((item) => `
          <button type="button"
            class="ah-stat is-${item.key}${item.selected ? " is-selected" : ""}"
            data-ah-hw-filter="${item.key}"
            aria-pressed="${item.selected ? "true" : "false"}">
            <span class="ah-stat-ico" aria-hidden="true">${item.icon}</span>
            <div class="ah-stat-copy">
              <strong>${item.count}</strong>
              <span>${item.label}</span>
            </div>
          </button>`).join("")}
      </div>`;
  }

  function questCardHtml(row) {
    const tone = cardTone(row);
    const completed = Boolean(row.state.completed);
    const className = distinctClassName(row);
    const due = formatDueLabel(row.item.dueOn);
    const qCount = row.total ? `${row.total}問` : "";
    const btnClass = completed ? "is-secondary" : "is-card";
    const kicker = completed
      ? "QUEST CLEAR!"
      : (tone === "progress" ? "IN PROGRESS" : (tone === "late" ? "TIME UP" : "NEW QUEST"));
    const topArt = completed
      ? scrollArtHtml()
      : (tone === "progress"
        ? `<span class="ah-card-glyph" aria-hidden="true">${ICONS.book}</span>`
        : `<span class="ah-card-glyph" aria-hidden="true">${ICONS.clipboard}</span>`);

    const badge = completed
      ? `<span class="ah-clear-badge"><span aria-hidden="true">${ICONS.check}</span>クリア！</span>`
      : `<span class="ah-status is-${tone}">${escapeHtml(statusLabel(row))}</span>`;

    const progress = !completed && row.state.started
      ? `<div class="ah-progress is-compact" aria-label="進捗 ${row.percent}%">
           <div class="ah-progress-meta">
             <span>${row.total ? `${row.done} / ${row.total}問` : "チャレンジ中"}</span>
             <span>${row.percent}%</span>
           </div>
           <div class="ah-progress-track is-gold"><span style="width:${Math.max(row.percent ? 6 : 0, row.percent)}%"></span></div>
         </div>`
      : "";

    const metaBits = [];
    if (completed) {
      metaBits.push(`<span class="ah-card-meta-line"><span aria-hidden="true">${ICONS.check}</span>クエストクリア${qCount ? `・${escapeHtml(qCount)}` : ""}</span>`);
      if (row.completedAt) {
        metaBits.push(`<span>${escapeHtml(formatLessonDate(row.completedAt))}クリア</span>`);
      }
    } else {
      if (due) metaBits.push(`<span>${escapeHtml(due)}まで</span>`);
      else metaBits.push(`<span>期日なし</span>`);
      if (qCount) metaBits.push(`<span>${escapeHtml(qCount)}</span>`);
      if (className) metaBits.push(`<span>${escapeHtml(className)}</span>`);
    }

    return `
      <article class="ah-quest-card is-${tone}">
        <div class="ah-quest-card-hero">
          <p class="ah-card-kicker">${kicker}</p>
          ${badge}
          <div class="ah-quest-card-art">${topArt}</div>
          ${completed ? starsDisplayHtml(row.stars) : ""}
        </div>
        <div class="ah-quest-card-body">
          <h3 class="ah-quest-card-title">${escapeHtml(row.item.title || "宿題")}</h3>
          ${completed && className ? `<p class="ah-quest-card-class">${escapeHtml(className)}</p>` : ""}
          <div class="ah-quest-card-meta">${metaBits.join("")}</div>
          ${progress}
          <button type="button" class="ah-btn ${btnClass}" data-ah-hw="${escapeHtml(row.assignmentId)}"
            data-format="${escapeHtml(row.item.format || "")}" data-replay="">
            <span>${escapeHtml(actionLabel(row))}</span>
            <span aria-hidden="true">${ICONS.arrow}</span>
          </button>
        </div>
      </article>`;
  }

  function sortRows(list) {
    const copy = [...list];
    if (hwSort === "due") {
      return copy.sort((a, b) => (
        String(a.item.dueOn || "9999").localeCompare(String(b.item.dueOn || "9999"))
        || (b.item.time || 0) - (a.item.time || 0)
      ));
    }
    // newest: completed by completion date, otherwise assignment time
    return copy.sort((a, b) => {
      const aTime = a.completedAt || a.item.time || 0;
      const bTime = b.completedAt || b.item.time || 0;
      return bTime - aTime;
    });
  }

  function filteredRows() {
    if (hwFilter === "done") return sortRows(completedRows);
    if (hwFilter === "progress") return sortRows(activeRows.filter(isInProgress));
    if (hwFilter === "upcoming") return sortRows(activeRows.filter(isUpcoming));
    return sortRows(activeRows);
  }

  function collectionEmptyHtml() {
    if (hwFilter === "done") {
      return `
        <div class="ah-inline-empty">
          <span class="ah-past-trophy" aria-hidden="true">${ICONS.trophy}</span>
          <strong>これからクエストをクリアしていこう！</strong>
          <p>クリアした宿題がここにたまっていくよ。</p>
        </div>`;
    }
    return `
      <div class="ah-inline-empty">
        <span class="ah-past-trophy" aria-hidden="true">${ICONS.clipboard}</span>
        <strong>いまチャレンジできるクエストはないよ</strong>
        <p>クリア済みのコレクションを見てみよう。</p>
      </div>`;
  }

  function collectionHtml(list, { featuredId = "" } = {}) {
    const challengeOn = hwFilter !== "done";
    const gridRows = featuredId
      ? list.filter((row) => row.assignmentId !== featuredId)
      : list;
    const sortLabel = hwFilter === "done" ? "クリアした順" : "新しい順";
    const dueLabel = "提出期日順";

    return `
      <section class="ah-collection" aria-labelledby="ah-collection-title">
        <div class="ah-collection-head">
          <h2 id="ah-collection-title">クエストコレクション</h2>
          <div class="ah-collection-tools">
            <div class="ah-filters" role="tablist" aria-label="コレクションのフィルター">
              <button type="button" class="ah-filter${challengeOn ? " is-active" : ""}"
                data-ah-hw-filter="active" role="tab" aria-selected="${challengeOn ? "true" : "false"}">
                チャレンジする (${activeRows.length})
              </button>
              <button type="button" class="ah-filter${!challengeOn ? " is-active" : ""}"
                data-ah-hw-filter="done" role="tab" aria-selected="${!challengeOn ? "true" : "false"}">
                クリア済み (${completedCount})
              </button>
            </div>
            <label class="ah-sort">
              <span class="visually-hidden">並びかえ</span>
              <select data-ah-hw-sort aria-label="並びかえ">
                <option value="newest" ${hwSort === "newest" ? "selected" : ""}>${sortLabel}</option>
                <option value="due" ${hwSort === "due" ? "selected" : ""}>${dueLabel}</option>
              </select>
            </label>
          </div>
        </div>
        ${gridRows.length
          ? `<div class="ah-quest-grid">${gridRows.map((row) => questCardHtml(row)).join("")}</div>`
          : (featuredId ? "" : collectionEmptyHtml())}
      </section>`;
  }

  function paintHomework() {
    const neverAssigned = !rows.length;
    if (neverAssigned) {
      hwPanel.innerHTML = emptyStageHtml();
      return;
    }

    const allClear = !activeRows.length && completedCount > 0;
    const list = filteredRows();
    const showFeatured = Boolean(
      featured
      && (hwFilter === "active"
        || (hwFilter === "progress" && isInProgress(featured))
        || (hwFilter === "upcoming" && isUpcoming(featured)))
    );

    hwPanel.innerHTML = `
      ${allClear ? celebrationHtml() : ""}
      ${overviewHtml()}
      ${showFeatured ? featuredHtml(featured) : ""}
      ${collectionHtml(list, { featuredId: showFeatured ? featured.assignmentId : "" })}`;
  }

  function journalCardHtml(item) {
    const day = formatLessonDate(item.time) || "日付未設定";
    const className = reportClassName(item);
    const teacherLine = teacherReportLabel(item.teacherName);
    const excerpt = reportExcerpt(item);
    const count = phraseCount(item);
    const preview = phrasePreview(item, 3);
    const chips = preview.length
      ? `<div class="ah-report-chips">${preview.map((word) => `<span>${escapeHtml(word)}</span>`).join("")}</div>`
      : "";

    return `
      <article class="ah-report-card">
        <div class="ah-report-top">
          <div class="ah-lesson-book" aria-hidden="true">
            <span class="ah-lesson-book-mark"></span>
            <span class="ah-lesson-book-badge">
              <span class="ah-lesson-book-star">${ICONS.star}</span>
              <span>LESSON</span>
            </span>
          </div>
          <div class="ah-report-meta">
            <p class="ah-report-date">${escapeHtml(day)}</p>
            <h3 class="ah-report-class">${escapeHtml(className)}</h3>
            ${teacherLine ? `
              <p class="ah-report-teacher">
                <span class="ah-report-teacher-ico" aria-hidden="true">${ICONS.person}</span>
                <span>${escapeHtml(teacherLine)}</span>
              </p>` : ""}
            ${count ? `<p class="ah-report-vocab-count">今日学んだ英単語：${count}つ</p>` : ""}
          </div>
        </div>
        ${excerpt || chips ? `
          <div class="ah-report-body">
            ${excerpt ? `<p class="ah-report-excerpt">${escapeHtml(excerpt)}</p>` : ""}
            ${chips}
          </div>` : ""}
        <button type="button" class="ah-btn is-card" data-ah-report="${escapeHtml(item.id)}">
          <span>レポートを読む</span>
          <span aria-hidden="true">→</span>
        </button>
      </article>`;
  }

  function vocabCardsHtml(phrases) {
    const rows = phrases.filter((row) => row?.en || row?.ja);
    if (!rows.length) {
      return `<p class="ah-reader-empty">きょうの英単語はまだないよ。</p>`;
    }
    return `
      <ul class="ah-vocab-list">
        ${rows.map((row, i) => {
          const en = String(row.en || "").trim();
          const ja = String(row.ja || "").trim();
          const id = `ah-vocab-${i}`;
          return `
            <li>
              <button type="button" class="ah-vocab-card" id="${id}"
                data-ah-vocab
                aria-pressed="false"
                aria-label="${escapeHtml(en || "英単語")}${ja ? `、訳は ${ja}` : ""}">
                <span class="ah-vocab-face is-en">${escapeHtml(en || "—")}</span>
                <span class="ah-vocab-face is-ja" hidden>${escapeHtml(ja || "—")}</span>
                <span class="ah-vocab-hint">タップで訳をみる</span>
              </button>
            </li>`;
        }).join("")}
      </ul>
      <p class="ah-reader-note">発音ボタンは、いまのレポートではまだ使えないよ。</p>`;
  }

  function readerHtml(item, index) {
    if (!item) return "";
    const summary = String(item.summary || "").trim();
    const phrases = Array.isArray(item.phrases) ? item.phrases : [];
    const className = reportClassName(item);
    const when = formatLessonDateLong(item.time);
    const teacher = String(item.teacherName || "").trim();
    const teacherLine = teacherReportLabel(teacher);
    const prev = reports[index + 1];
    const next = reports[index - 1];

    return `
      <div class="ah-reader ${reduceMotion ? "" : "is-opening"}" data-ah-reader>
        <div class="ah-reader-toolbar">
          <button type="button" class="ah-back" data-ah-reader-back>← 冒険のきろくに戻る</button>
          <div class="ah-reader-nav">
            <button type="button" class="ah-nav-btn" data-ah-report-nav="${prev ? escapeHtml(prev.id) : ""}" ${prev ? "" : "disabled"}>前のレポート</button>
            <button type="button" class="ah-nav-btn" data-ah-report-nav="${next ? escapeHtml(next.id) : ""}" ${next ? "" : "disabled"}>つぎのレポート</button>
          </div>
        </div>
        <div class="ah-reader-book" aria-label="レッスンレポート">
          <section class="ah-reader-page is-left" aria-label="きょうのレッスン">
            <p class="ah-reader-label">きょうのレッスン</p>
            <p class="ah-reader-when">${escapeHtml(when)}</p>
            <h2 class="ah-reader-title">${escapeHtml(className)}</h2>
            ${teacherLine ? `<p class="ah-reader-teacher">${escapeHtml(teacherLine)}</p>` : ""}
            <div class="ah-reader-summary ${summary ? "" : "is-empty"}">
              ${summary ? escapeHtml(summary) : "レッスンのまとめはまだないよ。"}
            </div>
          </section>
          <div class="ah-reader-spine" aria-hidden="true"></div>
          <section class="ah-reader-page is-right" aria-label="きょう学んだ英語">
            <p class="ah-reader-label">きょう学んだ英語</p>
            ${vocabCardsHtml(phrases)}
          </section>
          <img class="ah-reader-mascot" src="images/fukurou.svg" alt="" width="56" height="60" decoding="async">
        </div>
      </div>`;
  }

  function paintReports() {
    if (openReportId) {
      const index = reports.findIndex((item) => item.id === openReportId);
      const item = index >= 0 ? reports[index] : null;
      if (!item) {
        openReportId = "";
        learnHubUi.reportId = "";
        persist();
      } else {
        learnHubUi.reportId = item.id;
        persist();
        reportPanel.innerHTML = readerHtml(item, index);
        return;
      }
    }

    reportPanel.innerHTML = `
      <section class="ah-memories" aria-labelledby="ah-memories-title">
        <header class="ah-memories-head">
          <span class="ah-memories-ico" aria-hidden="true">${ICONS.journal}</span>
          <div>
            <h2 id="ah-memories-title">レッスンの思い出</h2>
            <p>先生から届いたレポートで、レッスンで学んだ英語を振り返ろう！</p>
          </div>
        </header>
        ${reports.length ? `
          <div class="ah-collection-head ah-memories-list-head">
            <h3 id="ah-journal-list-title">これまでのレッスン</h3>
            <p class="ah-journal-count">届いたレポート：${reports.length}件</p>
          </div>
          <div class="ah-report-list">${reports.map((item) => journalCardHtml(item)).join("")}</div>`
        : `
          <article class="ah-stage is-empty is-reports">
            ${questBookArt()}
            <h2>先生からのレポートを待っているよ！</h2>
            <p>レッスンで学んだことや英単語が、先生から届くよ。</p>
          </article>`}
      </section>`;
  }

  function paint() {
    const homeworkSelected = mode === "homework";
    root.querySelectorAll("[data-ah-mode]").forEach((btn) => {
      const on = btn.dataset.ahMode === mode;
      btn.classList.toggle("is-active", on);
      btn.setAttribute("aria-selected", on ? "true" : "false");
    });
    hwPanel.hidden = !homeworkSelected;
    reportPanel.hidden = homeworkSelected;
    if (lead) {
      lead.textContent = homeworkSelected
        ? "今日も楽しく英語にチャレンジしよう！"
        : "先生から届いたレポートで、レッスンで学んだ英語を振り返ろう！";
    }
    if (homeworkSelected) paintHomework();
    else paintReports();
  }

  hubRoot?.addEventListener("change", (event) => {
    const sort = event.target.closest("[data-ah-hw-sort]");
    if (sort) {
      hwSort = sort.value === "due" ? "due" : "newest";
      paintHomework();
    }
  });

  hubRoot?.addEventListener("click", (event) => {
    const tab = event.target.closest("[data-ah-mode]");
    if (tab) {
      setMode(tab.dataset.ahMode, { openReport: "" });
      return;
    }

    const filter = event.target.closest("[data-ah-hw-filter]");
    if (filter) {
      const next = filter.dataset.ahHwFilter;
      hwFilter = ["progress", "upcoming", "done", "active"].includes(next) ? next : "active";
      paintHomework();
      return;
    }

    const book = event.target.closest("[data-ah-book]");
    if (book) {
      goBookLessons();
      return;
    }

    const hwBtn = event.target.closest("[data-ah-hw]");
    if (hwBtn) {
      const id = hwBtn.dataset.ahHw;
      learnHubUi.homeworkId = id;
      persist();
      launchHomework(id, hwBtn.dataset.format || "", {
        replay: hwBtn.dataset.replay === "1",
      });
      return;
    }

    const reportBtn = event.target.closest("[data-ah-report]");
    if (reportBtn) {
      openReportId = reportBtn.dataset.ahReport || "";
      learnHubUi.reportId = openReportId;
      persist();
      paintReports();
      return;
    }

    const back = event.target.closest("[data-ah-reader-back]");
    if (back) {
      openReportId = "";
      learnHubUi.reportId = "";
      persist();
      paintReports();
      return;
    }

    const nav = event.target.closest("[data-ah-report-nav]");
    if (nav && nav.dataset.ahReportNav) {
      openReportId = nav.dataset.ahReportNav;
      learnHubUi.reportId = openReportId;
      persist();
      paintReports();
      return;
    }

    const vocab = event.target.closest("[data-ah-vocab]");
    if (vocab) {
      const pressed = vocab.getAttribute("aria-pressed") === "true";
      const next = !pressed;
      vocab.setAttribute("aria-pressed", next ? "true" : "false");
      const en = vocab.querySelector(".is-en");
      const ja = vocab.querySelector(".is-ja");
      const hint = vocab.querySelector(".ah-vocab-hint");
      if (en) en.hidden = next;
      if (ja) ja.hidden = !next;
      if (hint) hint.textContent = next ? "タップで英語にもどる" : "タップで訳をみる";
      vocab.classList.toggle("is-revealed", next);
    }
  });

  paint();

  return {
    home,
    playHost,
    showHome,
    showPlay,
    setHomeworkFocus,
    refresh: onRefresh,
  };
}
