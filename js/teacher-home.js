import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import { getFirestore, collection, documentId, getDocs, query, where, doc, getDoc } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import {
  GAME_LABEL,
  LEVEL_LABEL,
  classPhase,
  clockLabel,
  escapeHtml,
  jstKey,
  jstParts,
  labAttendance,
  labClasses,
  labNote,
  nextActionLabel,
  openWorkspace,
  phaseLabel,
  seatLabel,
  teachLabActive,
} from "./teacher-context.js?v=20261106-teacher";

const WEEKDAY = { Sun: "日", Mon: "月", Tue: "火", Wed: "水", Thu: "木", Fri: "金", Sat: "土" };
const WEEKDAY_SHORT = ["日", "月", "火", "水", "木", "金", "土"];

function greeting(name) {
  const hour = Number(jstParts(new Date()).hour);
  const hello = hour < 11 ? "おはようございます！" : hour < 17 ? "こんにちは！" : "こんばんは！";
  const who = name ? `${name}さん、` : "";
  return {
    hello: `${who}${hello}`,
    sub: "今日のクラスと生徒の進捗をチェックしましょう。",
  };
}

function pad(n) {
  return String(n).padStart(2, "0");
}

function shiftKey(key, days) {
  const [year, month, day] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

function shiftMonth(key, delta) {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-01`;
}

function monthCells(year, month) {
  const first = new Date(Date.UTC(year, month - 1, 1));
  const start = shiftKey(`${year}-${pad(month)}-01`, -first.getUTCDay());
  return Array.from({ length: 42 }, (_, index) => shiftKey(start, index));
}

function monthTitle(key) {
  const [year, month] = key.split("-").map(Number);
  return `${year}年${month}月`;
}

function dayLabel(key) {
  const date = new Date(`${key}T12:00:00+09:00`);
  return `${Number(key.slice(5, 7))}月${Number(key.slice(8))}日（${WEEKDAY_SHORT[date.getUTCDay()]}）`;
}

function mapClass(item) {
  const data = item.data ? item.data() : item;
  const id = item.id;
  return {
    id,
    title: data.title || "クラス",
    teacherName: data.teacherName || "",
    teacherId: data.teacherId || "",
    game: data.game || "",
    difficulty: data.difficulty || "",
    startsAt: data.startsAt?.toDate?.() || data.startsAt || null,
    endsAt: data.endsAt?.toDate?.() || data.endsAt || null,
    capacity: Number(data.capacity || 6),
    bookedCount: Number(data.bookedCount || 0),
    status: data.status || "open",
  };
}

async function recorded(db, ids) {
  const found = new Set();
  for (let index = 0; index < ids.length; index += 30) {
    const chunk = ids.slice(index, index + 30);
    if (!chunk.length) continue;
    const snap = await getDocs(query(collection(db, "attendance"), where(documentId(), "in", chunk)));
    snap.forEach((item) => found.add(item.id));
  }
  return found;
}

export async function renderTeacherHome(dash, role, displayName) {
  const lead = document.getElementById("hub-lead");
  const hubDate = document.getElementById("hub-date");
  const greetingNode = document.getElementById("hub-greeting");
  const name = String(displayName || "").trim();
  const hello = greeting(name && name !== "アカウント" ? name : "");
  if (greetingNode) greetingNode.textContent = hello.hello;
  if (lead) lead.textContent = hello.sub;
  const todayParts = jstParts(new Date());
  const weekday = WEEKDAY[todayParts.weekday] || "";
  if (hubDate) hubDate.textContent = `${Number(todayParts.year)}年${Number(todayParts.month)}月${Number(todayParts.day)}日（${weekday}）`;
  dash.className = "gc-dash gc-home td-app";
  dash.innerHTML = `<div class="td-skel" aria-hidden="true"><span></span><span></span><span></span></div>`;
  try {
    const todayKey = jstKey(new Date());
    const now = Date.now();
    const uid = teachLabActive() ? "lab" : getAuth().currentUser?.uid;
    if (!uid) {
      dash.replaceChildren();
      return;
    }
    let classes = [];
    let attendanceIds = new Set();
    let reportIds = new Set();
    let homeworkClassIds = new Set();
    const notes = new Map();
    if (teachLabActive()) {
      classes = labClasses().map(mapClass);
      classes.forEach((item) => {
        if (labAttendance(item.id)) attendanceIds.add(item.id);
        const note = labNote(item.id);
        if (note) notes.set(item.id, note);
      });
    } else {
      const db = getFirestore();
      // Owner home still scopes "mine" to the signed-in teacher for personal tasks,
      // while Report Hub / owner calendar stay school-wide. Admins only load own classes.
      const classQuery = role === "owner"
        ? query(collection(db, "classes"), where("status", "==", "open"))
        : query(collection(db, "classes"), where("teacherId", "==", uid));
      const snap = await getDocs(classQuery);
      classes = snap.docs.map(mapClass).filter((item) => item.status !== "cancelled");
      if (role === "owner") {
        classes = classes.filter((item) => item.teacherId === uid || item.status === "open");
      } else {
        classes = classes.filter((item) => item.teacherId === uid);
      }
      const teacherIds = [...new Set(classes.map((item) => item.teacherId).filter(Boolean))];
      const profileNames = new Map();
      await Promise.all(teacherIds.map(async (id) => {
        try {
          const user = await getDoc(doc(db, "users", id));
          const data = user.data() || {};
          profileNames.set(id, data.displayName || data.email || "");
        } catch { /* keep class.teacherName */ }
      }));
      classes = classes.map((item) => ({
        ...item,
        teacherName: String(profileNames.get(item.teacherId) || item.teacherName || "").trim()
          || (item.teacherId ? "先生" : ""),
      }));
      const mine = role === "owner" ? classes.filter((item) => item.teacherId === uid) : classes;
      const started = mine.filter((item) => item.startsAt && item.startsAt.getTime() <= now && item.status === "open");
      try {
        attendanceIds = await recorded(db, started.map((item) => item.id));
      } catch {
        attendanceIds = new Set();
      }
      try {
        const reports = await getDocs(query(collection(db, "classReports"), where("teacherId", "==", uid)));
        reports.forEach((item) => {
          const classId = item.data().classId;
          if (classId) reportIds.add(classId);
        });
      } catch { /* reports stay empty */ }
      try {
        const homework = await getDocs(query(collection(db, "homeworkAssignments"), where("teacherId", "==", uid)));
        homework.forEach((item) => {
          (item.data().classIds || []).forEach((id) => homeworkClassIds.add(id));
        });
      } catch { /* homework stay empty */ }
      const soon = mine.filter((item) => item.startsAt && jstKey(item.startsAt) === todayKey);
      await Promise.all(soon.map(async (item) => {
        try {
          const noteSnap = await getDoc(doc(db, "teacherPrivate", uid, "notes", item.id));
          if (noteSnap.exists()) notes.set(item.id, noteSnap.data());
        } catch { /* private notes are optional */ }
      }));
    }
    const mine = classes.filter((item) => teachLabActive() || item.teacherId === uid);
    const today = mine
      .filter((item) => item.startsAt && jstKey(item.startsAt) === todayKey)
      .sort((a, b) => (a.startsAt?.getTime?.() || 0) - (b.startsAt?.getTime?.() || 0));
    const pendingAttendance = today.filter((item) => item.status === "open" && item.startsAt.getTime() <= now && !attendanceIds.has(item.id)).length;
    const booked = today.reduce((sum, item) => sum + (item.bookedCount || 0), 0);
    const tasks = buildTasks(today, attendanceIds, reportIds, homeworkClassIds, notes, now);
    paint(dash, {
      today,
      pendingAttendance,
      booked,
      tasks,
      now,
      mine,
      todayKey,
      monthKey: `${todayKey.slice(0, 7)}-01`,
      selectedDay: todayKey,
    });
  } catch (error) {
    dash.innerHTML = `<p class="td-warn">${escapeHtml(error.message || "読み込めませんでした。")}</p>`;
  }
}

function buildTasks(today, attendanceIds, reportIds, homeworkClassIds, notes, now) {
  const tasks = [];
  today.forEach((item) => {
    if (item.status === "draft") return;
    const ended = item.endsAt && item.endsAt.getTime() <= now;
    const started = item.startsAt && item.startsAt.getTime() <= now;
    if (started && !attendanceIds.has(item.id)) {
      tasks.push({ classId: item.id, tab: "after", title: "出席を記録", detail: item.title, tone: "alert" });
    } else if (ended && !reportIds.has(item.id)) {
      tasks.push({ classId: item.id, tab: "after", title: "レポートを送る", detail: item.title, tone: "report" });
    }
    const note = notes.get(item.id);
    if (note?.homeworkRequired && !homeworkClassIds.has(item.id)) {
      tasks.push({ classId: item.id, tab: "after", title: "宿題を送る", detail: item.title, tone: "homework" });
    }
    if (!started && note && checklistOpen(note)) {
      tasks.push({ classId: item.id, tab: "overview", title: "授業の準備", detail: item.title, tone: "prep" });
    }
  });
  return tasks.slice(0, 6);
}

function checklistOpen(note) {
  const items = note.checklist || {};
  return Object.values(items).some((value) => value === false);
}

function classRowHtml(item, now, tasks) {
  const phase = classPhase(item, now);
  const unfinished = phase === "done" && tasks.some((task) => task.classId === item.id);
  const action = nextActionLabel(phase, unfinished);
  const when = `${clockLabel(item.startsAt)}–${clockLabel(item.endsAt)}`;
  return `
    <button type="button" class="td-class is-${phase}" data-class="${escapeHtml(item.id)}" data-tab="${phase === "done" ? "after" : "overview"}">
      <span class="td-class-time">${escapeHtml(when)}</span>
      <span class="td-class-copy">
        <strong>${escapeHtml(item.title)}</strong>
        <small>${escapeHtml(GAME_LABEL[item.game] || item.game || "ゲーム")} · ${escapeHtml(LEVEL_LABEL[item.difficulty] || item.difficulty || "")} · ${escapeHtml(seatLabel(item))}人 · ${escapeHtml(item.teacherName || "先生")}</small>
      </span>
      <span class="td-pill is-${phase}">${phaseLabel(phase)}</span>
      <span class="td-class-go">${action}</span>
    </button>`;
}

function calendarHtml(mine, monthKey, selectedDay, todayKey) {
  const [year, month] = monthKey.split("-").map(Number);
  const counts = new Map();
  mine.forEach((item) => {
    if (!item.startsAt) return;
    const key = jstKey(item.startsAt);
    counts.set(key, (counts.get(key) || 0) + 1);
  });
  const selected = mine
    .filter((item) => item.startsAt && jstKey(item.startsAt) === selectedDay)
    .sort((a, b) => (a.startsAt?.getTime?.() || 0) - (b.startsAt?.getTime?.() || 0));
  return `
    <section class="td-panel td-home-cal">
      <div class="td-panel-head">
        <h3>カレンダー</h3>
        <div class="td-home-cal-nav">
          <button type="button" class="td-icon" data-cal-shift="-1" aria-label="前の月">‹</button>
          <strong>${escapeHtml(monthTitle(monthKey))}</strong>
          <button type="button" class="td-icon" data-cal-shift="1" aria-label="次の月">›</button>
        </div>
      </div>
      <div class="td-home-cal-grid" role="grid" aria-label="月カレンダー">
        ${WEEKDAY_SHORT.map((label) => `<span class="td-home-cal-dow">${label}</span>`).join("")}
        ${monthCells(year, month).map((key) => {
          const inMonth = Number(key.slice(5, 7)) === month;
          const count = counts.get(key) || 0;
          return `<button type="button" class="td-home-cal-day${inMonth ? "" : " is-out"}${key === todayKey ? " is-today" : ""}${key === selectedDay ? " is-on" : ""}${count ? " has-class" : ""}" data-cal-day="${key}" aria-label="${escapeHtml(dayLabel(key))}${count ? `・${count}件` : ""}">
            <span>${Number(key.slice(-2))}</span>
            ${count ? `<i aria-hidden="true"></i>` : ""}
          </button>`;
        }).join("")}
      </div>
      <button type="button" class="td-home-cal-link" data-go="publish-class">マイカレンダーを開く →</button>
    </section>
    <section class="td-panel td-home-upcoming">
      <div class="td-panel-head">
        <h3>今後の予定</h3>
        <span class="td-home-upcoming-date">${escapeHtml(dayLabel(selectedDay))}</span>
      </div>
      ${selected.length
        ? `<div class="td-home-upcoming-list">${selected.map((item) => `
            <button type="button" class="td-agenda-card is-${classPhase(item)}" data-class="${escapeHtml(item.id)}" data-tab="overview">
              <em>${escapeHtml(clockLabel(item.startsAt))}–${escapeHtml(clockLabel(item.endsAt))}</em>
              <strong>${escapeHtml(item.title)}</strong>
              <small>${escapeHtml(GAME_LABEL[item.game] || "")} · ${escapeHtml(LEVEL_LABEL[item.difficulty] || "")} · ${escapeHtml(seatLabel(item))}人</small>
            </button>`).join("")}</div>`
        : `<p class="td-empty td-empty-compact">この日の予定はありません。</p>`}
    </section>`;
}

function paint(dash, state) {
  const {
    today,
    pendingAttendance,
    booked,
    tasks,
    now,
    mine,
    todayKey,
    monthKey,
    selectedDay,
  } = state;
  const cards = today.map((item) => classRowHtml(item, now, tasks)).join("");
  dash.innerHTML = `
    <div class="td-home">
      <div class="td-stats">
        <button type="button" class="td-stat is-classes" data-go="publish-class">
          <span class="td-stat-ico" aria-hidden="true">${ICON.calendar}</span>
          <strong>${today.length}</strong>
          <span>今日のクラス</span>
        </button>
        <button type="button" class="td-stat is-attend" data-go="attendance">
          <span class="td-stat-ico" aria-hidden="true">${ICON.check}</span>
          <strong>${pendingAttendance}</strong>
          <span>出席確認待ち</span>
        </button>
        <button type="button" class="td-stat is-booked" data-go="publish-class">
          <span class="td-stat-ico" aria-hidden="true">${ICON.users}</span>
          <strong>${booked}</strong>
          <span>今日の予約</span>
        </button>
      </div>
      <div class="td-home-layout">
        <div class="td-home-main">
          <section class="td-panel">
            <div class="td-panel-head">
              <h3>今日のクラス</h3>
              <button type="button" class="td-text" data-go="publish-class">すべて見る →</button>
            </div>
            ${cards || `<div class="td-empty-block"><span class="td-empty-ico" aria-hidden="true">${ICON.calendar}</span><p class="td-empty">今日のクラスはありません</p></div>`}
          </section>
          <div class="td-home-bottom">
            <section class="td-panel">
              <h3>やること</h3>
              ${tasks.length ? `<div class="td-tasks">${tasks.map((task) => `
                <button type="button" class="td-task is-${task.tone}" data-class="${escapeHtml(task.classId)}" data-tab="${escapeHtml(task.tab)}">
                  <strong>${escapeHtml(task.title)}</strong>
                  <small>${escapeHtml(task.detail)}</small>
                </button>`).join("")}</div>` : `<div class="td-empty-block is-ok"><span class="td-empty-ico" aria-hidden="true">${ICON.check}</span><p class="td-empty">対応が必要な作業はありません。すべて完了です！</p></div>`}
            </section>
            <section class="td-panel">
              <h3>クイック操作</h3>
              <div class="td-quick">
                <button type="button" class="td-quick-btn is-primary" data-go="publish-class" data-create="1">＋ クラスを作成</button>
                <button type="button" class="td-quick-btn" data-go="assign-homework" data-hw-create="1">宿題を作成</button>
                <button type="button" class="td-quick-btn" data-go="attendance">出席を記録</button>
              </div>
            </section>
          </div>
        </div>
        <div class="td-home-rail">
          ${calendarHtml(mine, monthKey, selectedDay, todayKey)}
        </div>
      </div>
    </div>`;

  dash.querySelectorAll("[data-class]").forEach((button) => {
    button.onclick = () => openWorkspace(button.dataset.class, button.dataset.tab || "overview");
  });
  dash.querySelectorAll("[data-go]").forEach((button) => {
    button.onclick = () => {
      if (button.dataset.create) {
        try { sessionStorage.setItem("gc-open-create", "1"); } catch { /* ignore */ }
      }
      if (button.dataset.hwCreate) {
        try { sessionStorage.setItem("gc-hw-open-create", "1"); } catch { /* ignore */ }
      }
      const target = document.querySelector(`[data-hub-action="${button.dataset.go}"]`);
      target?.click();
    };
  });
  dash.querySelectorAll("[data-cal-shift]").forEach((button) => {
    button.onclick = () => {
      paint(dash, {
        ...state,
        monthKey: shiftMonth(monthKey, Number(button.dataset.calShift)),
      });
    };
  });
  dash.querySelectorAll("[data-cal-day]").forEach((button) => {
    button.onclick = () => {
      const day = button.dataset.calDay;
      paint(dash, {
        ...state,
        selectedDay: day,
        monthKey: `${day.slice(0, 7)}-01`,
      });
    };
  });
}

const ICON = {
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 3v4M16 3v4M3 10h18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m8 12.5 2.5 2.5L16 9.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="9" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M4 19c.8-2.6 2.8-4 5-4s4.2 1.4 5 4M14 19c.4-1.5 1.6-2.4 3-2.4s2.5.8 3 2.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
