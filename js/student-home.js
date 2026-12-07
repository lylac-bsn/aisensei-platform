import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import { getFirestore, collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";

function jstParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map((part) => [part.type, part.value]));
}

function jstKey(date) {
  const parts = jstParts(date);
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function clock(date) {
  const parts = jstParts(date);
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${hour}:${parts.minute}`;
}

function weekdayJa(date) {
  const map = { Sun: "日", Mon: "月", Tue: "火", Wed: "水", Thu: "木", Fri: "金", Sat: "土" };
  return map[jstParts(date).weekday] || "";
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[ch]));
}

function noteMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function tokyoYmd(date = new Date()) {
  return jstKey(date);
}

function addDaysYmd(ymd, days) {
  const date = new Date(`${ymd}T12:00:00+09:00`);
  date.setDate(date.getDate() + days);
  return tokyoYmd(date);
}

function formatShortDate(date) {
  if (!date) return "";
  const p = jstParts(date);
  return `${Number(p.month)}月${Number(p.day)}日`;
}

function formatFullDate(date) {
  if (!date) return "";
  return `${formatShortDate(date)}（${weekdayJa(date)}）`;
}

function relativeTime(ms) {
  if (!ms) return "";
  const diff = Date.now() - ms;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "いま";
  if (min < 60) return `${min}分前`;
  const hour = Math.floor(min / 60);
  if (hour < 24) return `${hour}時間前`;
  const day = Math.floor(hour / 24);
  if (day < 7) return `${day}日前`;
  return formatShortDate(new Date(ms));
}

function classFromDoc(snap) {
  const data = snap.data() || {};
  return {
    id: snap.id,
    title: data.title || "クラス",
    teacherName: data.teacherName || "",
    startsAt: data.startsAt?.toDate?.() || null,
    endsAt: data.endsAt?.toDate?.() || null,
    capacity: Number(data.capacity || 0),
    bookedCount: Number.isFinite(Number(data.bookedCount)) ? Number(data.bookedCount) : null,
    teacherId: data.teacherId || "",
    status: data.status || "open",
  };
}

function timeLabel(item) {
  if (!item.startsAt) return "";
  const start = clock(item.startsAt);
  const end = item.endsAt ? clock(item.endsAt) : "";
  return end ? `${start}–${end}` : start;
}

function homeworkProgressState(item, progress) {
  const completed = Boolean(progress?.completed);
  const started = Boolean(
    progress?.startedAt
    || (Array.isArray(progress?.doneIds) && progress.doneIds.length)
    || Number(progress?.correctCount) > 0
    || Number(progress?.percent) > 0
    || (progress?.attempts && Object.keys(progress.attempts).length),
  );
  const today = tokyoYmd();
  const dueOn = String(item.dueOn || "");
  const overdue = Boolean(dueOn && dueOn < today && !completed);
  const dueSoon = Boolean(dueOn && !completed && !overdue && dueOn <= addDaysYmd(today, 3));
  let status = "not_started";
  if (completed) status = "completed";
  else if (overdue) status = "overdue";
  else if (dueSoon) status = started ? "due_soon_progress" : "due_soon";
  else if (started) status = "in_progress";
  const total = Number(progress?.total || item.questionCount || 0) || 0;
  const done = completed
    ? total
    : (Array.isArray(progress?.doneIds) ? progress.doneIds.length : Number(progress?.correctCount) || 0);
  const percent = Number(progress?.percent) || (total ? Math.round((done / total) * 100) : 0);
  return { status, completed, started, overdue, dueSoon, percent, done, total };
}

function homeworkActionLabel(state) {
  if (state.completed) return "結果を見る";
  if (state.started) return "つづきから";
  return "はじめる";
}

function dueLabel(dueOn) {
  if (!dueOn) return "";
  const [y, m, d] = dueOn.split("-").map(Number);
  if (!y || !m || !d) return "";
  return `${m}月${d}日まで`;
}

const TIPS = [
  "今日もすこしずつ英語を楽しもう！",
  "まちがえても大丈夫！ チャレンジすることが大切だよ。",
  "新しい英単語を使ってみよう！",
  "昨日よりひとつできることが増えたら、すてきだね！",
  "すこしの時間でも、毎日つづけるのが力になるよ。",
  "大きなこえで、英語のことばをまねしてみよう！",
];

function tipForToday() {
  const key = tokyoYmd().replace(/-/g, "");
  const index = Number(key) % TIPS.length;
  return TIPS[index];
}

const ICONS = {
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 3.5v3.5M16 3.5v3.5M3.5 10h17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h9.5A2.5 2.5 0 0 1 17 7v12.5H7A2 2 0 0 0 5 21.5z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 4.5A2 2 0 0 0 3 6.5v13A2 2 0 0 0 5 21.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 8h6.5M8 11.5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  mail: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m4.5 7.5 7.5 5.5 7.5-5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  journal: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h10.5A1.5 1.5 0 0 1 19 5v15.5H8.5A2.5 2.5 0 0 0 6 23" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M6 3.5A2.5 2.5 0 0 0 3.5 6v14A2.5 2.5 0 0 0 6 22.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9.5 8h6M9.5 11.5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 13.4 8.6 18.5 10 13.4 11.4 12 16.5 10.6 11.4 5.5 10l5.1-1.4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

function goHub(action, label = "") {
  const btn = document.querySelector(`[data-hub-action="${action}"]`);
  if (!btn) return;
  if (label) btn.dataset.hubLabel = label;
  btn.click();
}

function openLearnHub(uid, patch = {}) {
  try {
    const key = `gc-learn-hub-ui-${uid}`;
    let current = { mode: "homework", homeworkId: "", reportId: "" };
    try {
      current = { ...current, ...JSON.parse(sessionStorage.getItem(key) || "{}") };
    } catch { /* ignore */ }
    sessionStorage.setItem(key, JSON.stringify({
      mode: patch.mode === "reports" ? "reports" : "homework",
      homeworkId: String(patch.homeworkId || current.homeworkId || ""),
      reportId: String(patch.reportId || ""),
    }));
  } catch { /* ignore */ }
  goHub("my-homework", "宿題とレポート");
}

function openBooking(dayKey = "") {
  if (dayKey) {
    try { sessionStorage.setItem("gc-focus-day", dayKey); } catch { /* ignore */ }
  }
  goHub("book", "講座を予約");
}

async function loadBookedClasses(db, uid) {
  const snap = await getDocs(query(collection(db, "bookings"), where("studentId", "==", uid)));
  const ids = [];
  snap.forEach((item) => {
    const data = item.data();
    if (data.status === "booked" && data.classId) ids.push(data.classId);
  });
  const unique = [...new Set(ids)];
  const classes = await Promise.all(unique.map(async (id) => {
    const docSnap = await getDoc(doc(db, "classes", id));
    return docSnap.exists() ? classFromDoc(docSnap) : null;
  }));
  return classes.filter((item) => item && item.status === "open" && item.startsAt);
}

async function loadHomeworkBundle(db, uid) {
  const snap = await getDocs(collection(db, "studentHomework", uid, "items"));
  const homework = snap.docs.map((item) => ({
    id: item.id,
    assignmentId: item.id,
    ...item.data(),
    time: noteMillis(item.data().createdAt),
  }));
  const progressEntries = await Promise.all(homework.map(async (item) => {
    const assignmentId = item.assignmentId || item.id;
    try {
      const prog = await getDoc(doc(db, "homeworkProgress", `${assignmentId}_${uid}`));
      return [assignmentId, prog.exists() ? prog.data() : null];
    } catch {
      return [assignmentId, null];
    }
  }));
  const progressMap = new Map(progressEntries);
  const rows = homework.map((item) => {
    const assignmentId = item.assignmentId || item.id;
    const state = homeworkProgressState(item, progressMap.get(assignmentId));
    return { item, state, assignmentId };
  });
  return rows;
}

async function loadReports(db, uid) {
  try {
    const snap = await getDocs(query(collection(db, "classReports"), where("attendeeIds", "array-contains", uid)));
    return snap.docs.map((item) => ({
      id: item.id,
      ...item.data(),
      time: noteMillis(item.data().createdAt),
    })).sort((a, b) => b.time - a.time);
  } catch {
    return null;
  }
}

async function loadInbox(db, uid) {
  try {
    const snap = await getDocs(collection(db, "inbox", uid, "items"));
    return snap.docs.map((item) => ({
      id: item.id,
      ...item.data(),
      time: noteMillis(item.data().createdAt),
    })).sort((a, b) => b.time - a.time);
  } catch {
    return null;
  }
}

function skeletonHtml() {
  return `
    <div class="sh-dash" aria-busy="true">
      <div class="sh-skel sh-skel-hero"></div>
      <div class="sh-overview">
        <div class="sh-skel sh-skel-stat"></div>
        <div class="sh-skel sh-skel-stat"></div>
        <div class="sh-skel sh-skel-stat"></div>
      </div>
      <div class="sh-grid">
        <div class="sh-skel sh-skel-card"></div>
        <div class="sh-skel sh-skel-card"></div>
        <div class="sh-skel sh-skel-card"></div>
        <div class="sh-skel sh-skel-card"></div>
      </div>
    </div>`;
}

function heroPrimaryCta(incompleteHw, nextLesson) {
  if (incompleteHw[0]) {
    const row = incompleteHw[0];
    return {
      label: row.state.started ? "宿題のつづきをする" : "宿題をはじめる",
      kind: "homework",
      id: row.assignmentId,
    };
  }
  if (nextLesson?.startsAt) {
    return {
      label: "レッスンを見る",
      kind: "lesson",
      day: jstKey(nextLesson.startsAt),
    };
  }
  return null;
}

function overviewNextLessonLabel(next) {
  if (!next?.startsAt) return { value: "予定なし", meta: "つぎのレッスン" };
  return {
    value: formatShortDate(next.startsAt),
    meta: timeLabel(next) || "つぎのレッスン",
  };
}

function renderHero(name, cta) {
  const dateParts = jstParts(new Date());
  const weekday = weekdayJa(new Date());
  const dateText = `${Number(dateParts.month)}月${Number(dateParts.day)}日（${weekday}）`;
  const greet = name ? `おかえりなさい、${escapeHtml(name)}さん！` : "おかえりなさい！";
  const ctaHtml = cta
    ? `<button type="button" class="sh-hero-cta" data-sh-cta="${escapeHtml(cta.kind)}" data-sh-id="${escapeHtml(cta.id || "")}" data-sh-day="${escapeHtml(cta.day || "")}">
        <span>${escapeHtml(cta.label)}</span>${ICONS.arrow}
      </button>`
    : "";
  return `
    <section class="sh-hero">
      <div class="sh-hero-copy">
        <p class="sh-hero-date">${escapeHtml(dateText)}</p>
        <h2 class="sh-hero-title">${greet}</h2>
        <p class="sh-hero-lead">今日も英語の冒険を楽しもう！</p>
        ${ctaHtml}
      </div>
      <div class="sh-hero-art" aria-hidden="true">
        <div class="sh-hero-scene">
          <span class="sh-hill sh-hill-a"></span>
          <span class="sh-hill sh-hill-b"></span>
          <span class="sh-sun"></span>
          <span class="sh-cloud sh-cloud-a"></span>
          <span class="sh-cloud sh-cloud-b"></span>
          <span class="sh-letter" style="left:12%;top:28%">A</span>
          <span class="sh-letter" style="left:78%;top:18%">B</span>
          <span class="sh-star" style="left:64%;top:36%">✦</span>
        </div>
        <img class="sh-hero-mascot" src="images/fukurou.svg" alt="" width="168" height="168" decoding="async">
      </div>
    </section>`;
}

function renderOverview({ nextLesson, incompleteCount, unreadCount }) {
  const next = overviewNextLessonLabel(nextLesson);
  return `
    <div class="sh-overview">
      <button type="button" class="sh-stat" data-sh-nav="book" data-sh-day="${nextLesson?.startsAt ? escapeHtml(jstKey(nextLesson.startsAt)) : ""}">
        <span class="sh-stat-ico is-cal">${ICONS.calendar}</span>
        <span class="sh-stat-label">つぎのレッスン</span>
        <strong class="sh-stat-value">${escapeHtml(next.value)}</strong>
        <span class="sh-stat-meta">${escapeHtml(next.meta)}</span>
      </button>
      <button type="button" class="sh-stat" data-sh-nav="homework">
        <span class="sh-stat-ico is-hw">${ICONS.book}</span>
        <span class="sh-stat-label">のこりの宿題</span>
        <strong class="sh-stat-value">${incompleteCount}こ</strong>
        <span class="sh-stat-meta">クエスト</span>
      </button>
      <button type="button" class="sh-stat" data-sh-nav="inbox">
        <span class="sh-stat-ico is-mail">${ICONS.mail}</span>
        <span class="sh-stat-label">新しいお知らせ</span>
        <strong class="sh-stat-value">${unreadCount}けん</strong>
        <span class="sh-stat-meta">おてがみ</span>
      </button>
    </div>`;
}

function lessonRowHtml(item, now) {
  const started = item.startsAt && item.startsAt.getTime() <= now;
  const ended = item.endsAt && item.endsAt.getTime() <= now;
  const state = ended ? "done" : started ? "live" : "soon";
  const badge = ended ? "終了" : started ? "進行中" : "予定";
  const day = item.startsAt ? Number(jstParts(item.startsAt).day) : "";
  const week = item.startsAt ? weekdayJa(item.startsAt) : "";
  const teacher = item.teacherName ? `<small>${escapeHtml(item.teacherName)}</small>` : "";
  return `
    <button type="button" class="sh-lesson is-${state}" data-sh-nav="book" data-sh-day="${escapeHtml(jstKey(item.startsAt))}">
      <span class="sh-lesson-date"><em>${escapeHtml(String(day))}</em><span>${escapeHtml(week)}</span></span>
      <span class="sh-lesson-body">
        <strong>${escapeHtml(item.title)}</strong>
        <span>${escapeHtml(timeLabel(item))}${teacher ? " · " : ""}${teacher}</span>
      </span>
      <em class="sh-lesson-badge">${badge}</em>
    </button>`;
}

function renderLessonsCard(upcoming, now) {
  const rows = upcoming.slice(0, 3);
  const body = rows.length
    ? `<div class="sh-lesson-list">${rows.map((item) => lessonRowHtml(item, now)).join("")}</div>`
    : `<div class="sh-empty">
        <strong>つぎのレッスンを楽しみにしていてね！</strong>
        <p>すきなときにレッスンを予約できるよ。</p>
      </div>`;
  return `
    <section class="sh-card sh-card-lessons">
      <div class="sh-card-head">
        <h3><span class="sh-card-ico">${ICONS.calendar}</span>レッスンの予定</h3>
        <button type="button" class="sh-link" data-sh-nav="book">すべて見る</button>
      </div>
      ${body}
      <button type="button" class="sh-secondary" data-sh-nav="book">レッスンを予約する</button>
    </section>`;
}

function homeworkRowHtml(row) {
  const { item, state, assignmentId } = row;
  const action = homeworkActionLabel(state);
  const due = dueLabel(item.dueOn);
  const progressText = state.total
    ? `${state.done}/${state.total}問クリア`
    : (state.completed ? "クリア！" : "まだはじめていないよ");
  return `
    <article class="sh-hw">
      <div class="sh-hw-copy">
        <strong>${escapeHtml(item.title || "宿題")}</strong>
        <span>${escapeHtml([item.className, due].filter(Boolean).join(" · ") || "宿題クエスト")}</span>
        <div class="sh-hw-progress" aria-label="進捗 ${state.percent}%">
          <span class="sh-hw-bar"><i style="width:${Math.max(0, Math.min(100, state.percent))}%"></i></span>
          <em>${escapeHtml(progressText)} · ${state.percent}%</em>
        </div>
      </div>
      <button type="button" class="sh-primary sh-hw-cta" data-sh-nav="homework-open" data-sh-id="${escapeHtml(assignmentId)}">${escapeHtml(action)}</button>
    </article>`;
}

function renderHomeworkCard(rows) {
  const incomplete = rows.filter((row) => !row.state.completed)
    .sort((a, b) => {
      const rank = (s) => (s.overdue ? 0 : s.dueSoon ? 1 : s.started ? 2 : 3);
      return rank(a.state) - rank(b.state) || String(a.item.dueOn || "").localeCompare(String(b.item.dueOn || ""));
    });
  const completedAll = rows.length > 0 && incomplete.length === 0;
  let body = "";
  if (!rows.length) {
    body = `<div class="sh-empty">
      <strong>新しい宿題はまだないよ。</strong>
      <p>つぎのクエストを楽しみにしていてね！</p>
    </div>`;
  } else if (completedAll) {
    body = `<div class="sh-empty is-celebrate">
      <img src="images/fukurou.svg" alt="" width="56" height="56" decoding="async">
      <strong>すべての宿題をクリアしたよ！</strong>
      <p>よくがんばったね！</p>
    </div>`;
  } else {
    body = `<div class="sh-hw-list">${incomplete.slice(0, 3).map(homeworkRowHtml).join("")}</div>`;
  }
  return `
    <section class="sh-card sh-card-hw">
      <div class="sh-card-head">
        <h3><span class="sh-card-ico">${ICONS.book}</span>宿題クエスト</h3>
        <button type="button" class="sh-link" data-sh-nav="homework">すべて見る</button>
      </div>
      ${body}
    </section>`;
}

function reportRowHtml(report) {
  const summary = String(report.summary || "").trim();
  const excerpt = summary.length > 72 ? `${summary.slice(0, 71)}…` : summary;
  const when = report.time ? formatFullDate(new Date(report.time)) : "";
  return `
    <button type="button" class="sh-report" data-sh-nav="report-open" data-sh-id="${escapeHtml(report.id)}">
      <span class="sh-report-ico" aria-hidden="true">${ICONS.journal}<em>★</em></span>
      <span class="sh-report-copy">
        <strong>${escapeHtml(when || "さいきんのきろく")}</strong>
        <span>${escapeHtml(excerpt || "レッスンのきろくをよんでみよう")}</span>
        <em>きろくを読む</em>
      </span>
    </button>`;
}

function renderReportsCard(reports) {
  const list = Array.isArray(reports) ? reports.slice(0, 2) : [];
  const body = !reports
    ? `<div class="sh-empty"><strong>きろくを読みこめませんでした。</strong><p>あとでもう一度ためしてみてね。</p></div>`
    : list.length
      ? `<div class="sh-report-list">${list.map(reportRowHtml).join("")}</div>`
      : `<div class="sh-empty"><strong>これからの冒険をここにきろくしていこう！</strong></div>`;
  return `
    <section class="sh-card sh-card-reports">
      <div class="sh-card-head">
        <h3><span class="sh-card-ico">${ICONS.journal}</span>冒険のきろく</h3>
        <button type="button" class="sh-link" data-sh-nav="reports">すべて見る</button>
      </div>
      ${body}
    </section>`;
}

function inboxRowHtml(item) {
  const unread = item.read !== true;
  const title = String(item.title || item.body || "おしらせ").trim();
  const preview = String(item.body || "").trim();
  const short = preview && preview !== title
    ? (preview.length > 48 ? `${preview.slice(0, 47)}…` : preview)
    : "";
  return `
    <button type="button" class="sh-mail${unread ? " is-unread" : ""}" data-sh-nav="inbox">
      <span class="sh-mail-ico" aria-hidden="true">${ICONS.mail}${unread ? "<i></i>" : ""}</span>
      <span class="sh-mail-copy">
        <strong>${escapeHtml(title.length > 36 ? `${title.slice(0, 35)}…` : title)}</strong>
        ${short ? `<span>${escapeHtml(short)}</span>` : ""}
        <em>${escapeHtml(relativeTime(item.time))}</em>
      </span>
    </button>`;
}

function renderInboxCard(messages) {
  const list = Array.isArray(messages) ? messages.slice(0, 3) : [];
  const body = !messages
    ? `<div class="sh-empty"><strong>おてがみを読みこめませんでした。</strong></div>`
    : list.length
      ? `<div class="sh-mail-list">${list.map(inboxRowHtml).join("")}</div>`
      : `<div class="sh-empty"><strong>新しいおてがみはまだないよ。</strong></div>`;
  return `
    <section class="sh-card sh-card-inbox">
      <div class="sh-card-head">
        <h3><span class="sh-card-ico">${ICONS.mail}</span>おてがみ</h3>
        <button type="button" class="sh-link" data-sh-nav="inbox">すべて見る</button>
      </div>
      ${body}
      ${list.length ? `<p class="sh-card-foot">先生からのメッセージをチェックしよう</p>` : ""}
    </section>`;
}

function renderProgressCard(rows) {
  const completed = rows.filter((row) => row.state.completed).length;
  if (!rows.length && completed === 0) return "";
  return `
    <section class="sh-card sh-card-progress">
      <div class="sh-card-head">
        <h3><span class="sh-card-ico">${ICONS.sparkle}</span>がんばりのきろく</h3>
      </div>
      <div class="sh-progress-stats">
        <div><strong>${completed}</strong><span>クリアした宿題</span></div>
        <div><strong>${rows.length}</strong><span>これまでのクエスト</span></div>
      </div>
    </section>`;
}

function renderTipCard() {
  return `
    <section class="sh-tip">
      <img src="images/fukurou.svg" alt="" width="44" height="44" decoding="async">
      <div>
        <p class="sh-tip-kicker">Learny先生のひとこと</p>
        <p class="sh-tip-text">${escapeHtml(tipForToday())}</p>
      </div>
    </section>`;
}

function bindDashboard(root, uid) {
  root.querySelectorAll("[data-sh-nav], [data-sh-cta]").forEach((el) => {
    el.addEventListener("click", (event) => {
      event.preventDefault();
      const nav = el.dataset.shNav || el.dataset.shCta || "";
      const id = el.dataset.shId || "";
      const day = el.dataset.shDay || "";
      if (nav === "book" || nav === "lesson") openBooking(day);
      else if (nav === "homework") openLearnHub(uid, { mode: "homework" });
      else if (nav === "homework-open") openLearnHub(uid, { mode: "homework", homeworkId: id });
      else if (nav === "reports") openLearnHub(uid, { mode: "reports" });
      else if (nav === "report-open") openLearnHub(uid, { mode: "reports", reportId: id });
      else if (nav === "inbox") goHub("inbox", "受信箱");
    });
  });
}

export async function renderStudentHome(dash, displayName) {
  const menu = document.getElementById("hub-menu");
  menu?.classList.add("is-student-dash");
  const lead = document.getElementById("hub-lead");
  const hubDate = document.getElementById("hub-date");
  const greeting = document.getElementById("hub-greeting");
  if (lead) lead.textContent = "";
  if (hubDate) hubDate.textContent = "";
  if (greeting) greeting.textContent = "";

  dash.className = "gc-dash gc-home sh-home";
  dash.innerHTML = skeletonHtml();

  const db = getFirestore();
  const uid = getAuth().currentUser?.uid;
  if (!uid) {
    dash.replaceChildren();
    menu?.classList.remove("is-student-dash");
    return;
  }

  const name = String(displayName || "").trim();
  const now = Date.now();
  const todayKey = tokyoYmd();

  const [classesResult, homeworkResult, reportsResult, inboxResult] = await Promise.allSettled([
    loadBookedClasses(db, uid),
    loadHomeworkBundle(db, uid),
    loadReports(db, uid),
    loadInbox(db, uid),
  ]);

  const classes = classesResult.status === "fulfilled" ? classesResult.value : [];
  const hwRows = homeworkResult.status === "fulfilled" ? homeworkResult.value : [];
  const reports = reportsResult.status === "fulfilled" ? reportsResult.value : null;
  const messages = inboxResult.status === "fulfilled" ? inboxResult.value : null;

  const upcoming = [...classes]
    .filter((item) => item.endsAt ? item.endsAt.getTime() >= now - 30 * 60000 : (item.startsAt?.getTime?.() || 0) >= now - 60 * 60000)
    .sort((a, b) => (a.startsAt?.getTime?.() || 0) - (b.startsAt?.getTime?.() || 0));

  const nextLesson = upcoming.find((item) => (item.startsAt?.getTime?.() || 0) >= now - 15 * 60000)
    || upcoming[0]
    || null;

  const incomplete = hwRows.filter((row) => !row.state.completed);
  const unreadCount = Array.isArray(messages) ? messages.filter((item) => item.read !== true).length : 0;
  const cta = heroPrimaryCta(incomplete, nextLesson);

  const progressCard = renderProgressCard(hwRows);

  dash.innerHTML = `
    <div class="sh-dash">
      ${renderHero(name, cta)}
      ${renderOverview({ nextLesson, incompleteCount: incomplete.length, unreadCount })}
      <div class="sh-grid">
        ${renderLessonsCard(upcoming.length ? upcoming : classes.filter((c) => jstKey(c.startsAt) >= todayKey).sort((a, b) => a.startsAt - b.startsAt), now)}
        ${renderHomeworkCard(hwRows)}
        ${renderReportsCard(reports)}
        ${renderInboxCard(messages)}
        ${progressCard}
        ${renderTipCard()}
      </div>
    </div>`;

  bindDashboard(dash, uid);
}
