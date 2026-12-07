import { getAuth } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-auth.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, query, setDoc, where, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import {
  GAME_LABEL, LEVEL_LABEL, REPEAT_LABEL,
  classPhase, clockLabel, escapeHtml, jstKey, jstParts, labAttendance, labBookings, labClasses,
  labNote, labReport, labSaveNote, openHub, peekClass, peekWorkspaceTab, phaseLabel,
  rememberClass, rememberReturn, rememberWorkspaceTab, setHomeworkClass,
  setOpenReport, teachLabActive,
} from "./teacher-context.js?v=20261106-teacher";
import { duplicateClass, removeClass } from "./teacher-calendar.js?v=20261204-pub2";

const CHECKS = [
  ["roster", "予約した生徒を確認"],
  ["game", "Minecraft / Roblox を準備"],
  ["audio", "音声とマイクを確認"],
  ["vocab", "単語を見直す"],
  ["collab", "COllAB を準備"],
];

const LEVEL_JA = { beginner: "初級", intermediate: "中級", advanced: "上級" };

const ICONS = {
  overview: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/></svg>',
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 19v-1.2A3.3 3.3 0 0 0 12.7 14.5H7.3A3.3 3.3 0 0 0 4 17.8V19"/><circle cx="10" cy="8" r="3"/><path d="M20 19v-1.1a2.8 2.8 0 0 0-2.2-2.7"/><path d="M16.2 5.2a3 3 0 0 1 0 5.6"/></svg>',
  checklist: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11"/><path d="m4.5 6 1.2 1.2L8 4.8"/><path d="m4.5 12 1.2 1.2L8 10.8"/><path d="m4.5 18 1.2 1.2L8 16.8"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M8 3.5v3M16 3.5v3M3.5 9.5h17"/></svg>',
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7.5a4 4 0 0 1 8 0V10"/></svg>',
  attend: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 19v-1.2A3.3 3.3 0 0 0 12.7 14.5H7.3A3.3 3.3 0 0 0 4 17.8V19"/><circle cx="10" cy="8" r="3"/><path d="m16.5 11 1.5 1.5 3-3"/></svg>',
  collab: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="12" rx="2"/><path d="M8 20h8M12 16.5V20"/></svg>',
  homework: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4.5h9.5A2.5 2.5 0 0 1 18 7v13.5l-3-1.5-3 1.5-3-1.5-3 1.5z"/><path d="M9 9h6M9 12.5h6"/></svg>',
  report: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5h7.5L18.5 8v11.5a1.5 1.5 0 0 1-1.5 1.5H7a1.5 1.5 0 0 1-1.5-1.5v-14A1.5 1.5 0 0 1 7 4.5z"/><path d="M14.5 4.5V8H18"/><path d="M9 12h6M9 15.5h4"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h11.5L19 7v12.5a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19.5v-13A1.5 1.5 0 0 1 5 4.5z"/><path d="M8 4.5v5h7v-5M8 19.5v-6h8v6"/></svg>',
};

function mapClass(snap) {
  const data = snap.data ? snap.data() : snap;
  return {
    id: snap.id,
    title: data.title || "クラス",
    game: data.game || "",
    difficulty: data.difficulty || "",
    teacherId: data.teacherId || "",
    teacherName: data.teacherName || "",
    startsAt: data.startsAt?.toDate?.() || (data.startsAt ? new Date(data.startsAt) : null),
    endsAt: data.endsAt?.toDate?.() || (data.endsAt ? new Date(data.endsAt) : null),
    capacity: Number(data.capacity || 6),
    bookedCount: Number(data.bookedCount || 0),
    status: data.status || "open",
    seriesRepeat: data.seriesRepeat || "none",
    seriesCount: Number(data.seriesCount || 1),
    instructions: data.instructions || "",
  };
}

async function loadBundle(classId, role) {
  if (teachLabActive()) {
    const item = labClasses().map(mapClass).find((row) => row.id === classId);
    if (!item) return null;
    const present = labAttendance(classId);
    return {
      item,
      students: labBookings(classId).map((row) => ({
        id: row.studentId,
        name: row.studentName,
        present: present ? present.has(row.studentId) : null,
        first: row.studentId !== "s1",
      })),
      attendanceSaved: Boolean(present),
      report: labReport(classId),
      homework: [],
      note: labNote(classId) || defaultNote(),
    };
  }
  const db = getFirestore();
  const uid = getAuth().currentUser?.uid;
  const snap = await getDoc(doc(db, "classes", classId));
  if (!snap.exists()) return null;
  const item = mapClass(snap);
  if (item.teacherId !== uid && role !== "owner") {
    return { denied: true, item: { id: item.id, title: item.title || "クラス" } };
  }
  const [bookingSnap, attendanceSnap, reportSnap, homeworkSnap, noteSnap] = await Promise.all([
    getDocs(query(collection(db, "bookings"), where("teacherId", "==", item.teacherId || uid))),
    getDoc(doc(db, "attendance", classId)),
    getDocs(query(collection(db, "classReports"), where("teacherId", "==", item.teacherId || uid))),
    getDocs(query(collection(db, "homeworkAssignments"), where("teacherId", "==", item.teacherId || uid))),
    getDoc(doc(db, "teacherPrivate", uid, "notes", classId)).catch(() => null),
  ]);
  const present = attendanceSnap.exists() ? new Set(attendanceSnap.data().presentIds || []) : null;
  const mine = bookingSnap.docs.map((row) => row.data()).filter((row) => row.status === "booked");
  const students = mine
    .filter((row) => row.classId === classId)
    .map((row) => ({
      id: row.studentId,
      name: row.studentName || "生徒",
      present: present ? present.has(row.studentId) : null,
      first: !mine.some((other) => other.studentId === row.studentId && other.classId !== classId && other.startsAt?.toMillis?.() < (item.startsAt?.getTime?.() || 0)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const report = reportSnap.docs.map((row) => row.data()).find((row) => row.classId === classId) || null;
  const homework = homeworkSnap.docs
    .map((row) => ({ id: row.id, ...row.data() }))
    .filter((row) => (row.classIds || []).includes(classId));
  return {
    item,
    students,
    attendanceSaved: attendanceSnap.exists(),
    report,
    homework,
    note: noteSnap?.exists?.() ? noteSnap.data() : defaultNote(),
  };
}

function defaultNote() {
  return {
    notes: "",
    homeworkRequired: false,
    checklist: Object.fromEntries(CHECKS.map(([id]) => [id, false])),
  };
}

function levelJa(level) {
  return LEVEL_JA[level] || LEVEL_LABEL[level] || level || "";
}

function gameMark(game) {
  if (game === "minecraft") return { letter: "M", tone: "minecraft" };
  if (game === "roblox") return { letter: "R", tone: "roblox" };
  return { letter: (GAME_LABEL[game] || "?")[0] || "?", tone: "other" };
}

function isAllDayItem(item) {
  if (!item?.startsAt || !item?.endsAt) return false;
  const start = clockLabel(item.startsAt);
  const end = clockLabel(item.endsAt);
  return start === "00:00"
    && (end === "23:59" || end === "00:00")
    && jstKey(item.startsAt) === jstKey(item.endsAt);
}

function whenLabel(item) {
  if (!item.startsAt) return "日時未設定";
  const parts = jstParts(item.startsAt);
  const weekday = { Sun: "日", Mon: "月", Tue: "火", Wed: "水", Thu: "木", Fri: "金", Sat: "土" }[parts.weekday] || "";
  const day = `${Number(parts.month)}月${Number(parts.day)}日（${weekday}）`;
  if (isAllDayItem(item)) return `${day} 終日`;
  const end = item.endsAt ? clockLabel(item.endsAt) : "";
  return `${day} ${clockLabel(item.startsAt)}${end ? `–${end}` : ""}`;
}

function statusMeta(item) {
  if (item.status === "cancelled") return { key: "cancelled", label: "キャンセル" };
  if (item.status === "draft") return { key: "draft", label: "下書き" };
  const phase = classPhase(item);
  return { key: phase, label: phaseLabel(phase) };
}

function capacityInfo(item) {
  const capacity = Number(item?.capacity);
  if (!Number.isFinite(capacity) || capacity <= 0) return null;
  const booked = Math.min(Math.max(0, Number(item.bookedCount || 0)), capacity);
  return { capacity, booked, free: Math.max(0, capacity - booked) };
}

function seatMeter(item) {
  const seats = capacityInfo(item);
  if (!seats) return "";
  return `<span class="cw-seats" aria-hidden="true">${Array.from({ length: seats.capacity }, (_, index) => (
    `<i class="${index < seats.booked ? "is-taken" : "is-free"}"></i>`
  )).join("")}</span>`;
}

function checklistProgress(note) {
  const checked = CHECKS.filter(([id]) => note?.checklist?.[id]).length;
  return { checked, total: CHECKS.length };
}

function afterProgress(bundle) {
  const hwRequired = Boolean(bundle.note?.homeworkRequired);
  const attendanceDone = Boolean(bundle.attendanceSaved);
  const reportDone = Boolean(bundle.report);
  const homeworkDone = Array.isArray(bundle.homework) && bundle.homework.length > 0;
  let total = 2;
  let done = (attendanceDone ? 1 : 0) + (reportDone ? 1 : 0);
  if (hwRequired) {
    total += 1;
    if (homeworkDone) done += 1;
  }
  return {
    hwRequired,
    attendanceDone,
    reportDone,
    homeworkDone,
    done,
    total,
    complete: total > 0 && done === total,
  };
}

export async function renderClassWorkspace(root, role) {
  root.hidden = false;
  root.classList.add("td-app");
  const classId = peekClass();
  if (!classId) {
    root.innerHTML = `<p class="td-empty">クラスが選ばれていません。</p>`;
    return;
  }
  root.innerHTML = `<div class="td-skel" aria-hidden="true"><span></span><span></span></div>`;
  let bundle;
  try {
    bundle = await loadBundle(classId, role);
  } catch (error) {
    root.innerHTML = `<p class="td-warn">${escapeHtml(error.message)}</p>`;
    return;
  }
  if (!bundle) {
    root.innerHTML = `<p class="td-empty">このクラスは見つかりません。</p>`;
    return;
  }
  if (bundle.denied) {
    root.innerHTML = `<p class="td-warn">このクラスは別の先生の担当です。</p>`;
    return;
  }
  let tab = peekWorkspaceTab();
  const paint = () => {
    root.innerHTML = view(bundle, tab);
    bind(root, bundle, tab, (next) => {
      tab = next;
      rememberWorkspaceTab(next);
      paint();
    }, role);
  };
  paint();
}

function view(bundle, tab) {
  const item = bundle.item;
  const status = statusMeta(item);
  const seats = capacityInfo(item);
  const mark = gameMark(item.game);
  const after = afterProgress(bundle);
  const bookedCount = bundle.students.length || Number(item.bookedCount || 0);
  return `
    <article class="td-work cw-work">
      <button type="button" class="cw-back" data-back>← マイカレンダーに戻る</button>
      <header class="cw-summary">
        <div class="cw-summary-main">
          <span class="cw-game is-${mark.tone}" aria-hidden="true">${escapeHtml(mark.letter)}</span>
          <div class="cw-summary-copy">
            <div class="cw-summary-top">
              <p class="cw-kicker">${escapeHtml(GAME_LABEL[item.game] || item.game || "クラス")} · ${escapeHtml(levelJa(item.difficulty))}</p>
              <span class="cw-status is-${status.key}">${escapeHtml(status.label)}</span>
            </div>
            <h2>${escapeHtml(item.title)}</h2>
            <p class="cw-when">${ICONS.calendar}<span>${escapeHtml(whenLabel(item))}</span></p>
            <div class="cw-summary-meta">
              <span>担当：${escapeHtml(item.teacherName || "自分")}</span>
              ${seats ? `<span>予約人数：${seats.booked} / ${seats.capacity}人</span>` : ""}
              ${seats ? `<span class="cw-remain">残り${seats.free}席</span>` : ""}
            </div>
            ${seats ? seatMeter(item) : ""}
          </div>
        </div>
        <div class="cw-menu">
          <button type="button" class="cw-more" data-menu-toggle aria-label="クラス管理" aria-expanded="false" aria-haspopup="true">
            ${ICONS.more}
          </button>
          <div class="cw-menu-panel" data-menu-panel hidden>
            <button type="button" data-dup>この設定で複製</button>
            <button type="button" class="is-danger" data-del>クラスを削除</button>
          </div>
        </div>
      </header>

      <div class="cw-tabs td-tabs" role="tablist">
        <button type="button" class="cw-tab td-tab${tab === "overview" ? " is-on" : ""}" data-tab="overview" role="tab" aria-selected="${tab === "overview"}">
          ${ICONS.overview}<span>概要</span>
        </button>
        <button type="button" class="cw-tab td-tab${tab === "students" ? " is-on" : ""}" data-tab="students" role="tab" aria-selected="${tab === "students"}">
          ${ICONS.users}<span>生徒 (${bookedCount})</span>
        </button>
        <button type="button" class="cw-tab td-tab${tab === "after" ? " is-on" : ""}" data-tab="after" role="tab" aria-selected="${tab === "after"}">
          ${ICONS.checklist}<span>授業後</span>
          ${!after.complete && after.total ? `<i class="cw-tab-dot" aria-label="未完了のタスクあり"></i>` : ""}
        </button>
      </div>

      <div class="cw-body td-work-body">
        ${tab === "students" ? studentsView(bundle) : tab === "after" ? afterView(bundle) : overviewView(bundle)}
      </div>
    </article>`;
}

function overviewView(bundle) {
  const item = bundle.item;
  const note = bundle.note || defaultNote();
  const prep = checklistProgress(note);
  const prepPct = prep.total ? Math.round((prep.checked / prep.total) * 100) : 0;
  const phase = classPhase(item);
  return `
    <div class="cw-overview">
      <section class="cw-card cw-details">
        <h3>クラス情報</h3>
        <dl class="cw-facts">
          <div><dt>繰り返し</dt><dd>${escapeHtml(REPEAT_LABEL[item.seriesRepeat] || "繰り返さない")}${item.seriesCount > 1 ? ` · ${item.seriesCount}回のうちの1回` : ""}</dd></div>
          <div><dt>クラス作成時のメモ</dt><dd>${item.instructions ? escapeHtml(item.instructions) : "作成時のメモはありません。"}</dd></div>
        </dl>
      </section>

      <div class="cw-prep-grid">
        <section class="cw-card cw-prep">
          <div class="cw-card-head">
            <h3>授業の準備</h3>
            <strong>${prep.checked} / ${prep.total}</strong>
          </div>
          <div class="cw-progress" aria-hidden="true"><span style="width:${prepPct}%"></span></div>
          <div class="cw-checks">
            ${CHECKS.map(([id, label]) => `
              <label class="cw-check${note.checklist?.[id] ? " is-on" : ""}">
                <input type="checkbox" data-check="${id}" ${note.checklist?.[id] ? "checked" : ""}>
                <span>${escapeHtml(label)}</span>
              </label>`).join("")}
          </div>
          <p class="cw-hint">準備チェックは任意です。すべて完了していなくても授業を行えます。</p>
        </section>

        <section class="cw-card cw-memo">
          <div class="cw-card-head">
            <h3>自分用メモ</h3>
            <span class="cw-private">${ICONS.lock}<span>非公開</span></span>
          </div>
          <p class="cw-hint">このメモは先生だけが読めます。生徒や保護者には送られません。</p>
          <textarea id="td-private-note" maxlength="2000" placeholder="授業で使いたい単語や、前回つまずいたところなどをメモしましょう。">${escapeHtml(note.notes || "")}</textarea>
          <div class="cw-memo-actions">
            <button type="button" class="cw-primary" id="td-save-note">${ICONS.save}<span>メモを保存</span></button>
          </div>
          <p class="td-note" id="td-note-status" hidden></p>
        </section>
      </div>

      <section class="cw-card cw-hw-setting">
        <h3>宿題の設定</h3>
        <label class="cw-toggle-row">
          <input type="checkbox" id="td-hw-required" ${note.homeworkRequired ? "checked" : ""}>
          <span>
            <strong>この授業では宿題を配信する</strong>
            <small>宿題が必要なレッスンの場合に設定してください。任意の宿題は未完了タスクに数えません。</small>
          </span>
        </label>
      </section>

      <section class="cw-card cw-tools">
        <h3>クラスツール</h3>
        <div class="cw-tool-grid">
          ${toolCard("attendance", ICONS.attend, bundle.attendanceSaved ? "出席記録を見る" : "出席を記録", "生徒の出席状況を確認・記録する", phase === "done")}
          ${toolCard("quiz", ICONS.collab, "COllABを開く", "授業で使うツールを開く", phase === "soon" || phase === "live")}
          ${toolCard("homework", ICONS.homework, bundle.homework.length ? "宿題を見る" : "宿題を作成", "学んだ英語を復習する宿題を作成する", phase === "done" && Boolean(note.homeworkRequired))}
          ${toolCard("report", ICONS.report, bundle.report ? "レポートを見る" : "レポートを作成", "今日の学びを生徒に届ける", phase === "done")}
        </div>
      </section>
    </div>`;
}

function toolCard(jump, icon, title, description, emphasize) {
  return `
    <button type="button" class="cw-tool${emphasize ? " is-emphasis" : ""}" data-jump="${jump}">
      <span class="cw-tool-ico" aria-hidden="true">${icon}</span>
      <span class="cw-tool-copy">
        <strong>${escapeHtml(title)}</strong>
        <small>${escapeHtml(description)}</small>
      </span>
      <span class="cw-tool-go" aria-hidden="true">${ICONS.chevron}</span>
    </button>`;
}

function studentsView(bundle) {
  const seats = capacityInfo(bundle.item);
  const booked = bundle.students.length;
  if (!booked) {
    return `
      <section class="cw-card">
        <div class="cw-card-head">
          <h3>参加する生徒</h3>
          <strong>${seats ? `0 / ${seats.capacity}人` : "0人"}</strong>
        </div>
        <p class="td-empty">まだ予約している生徒はいません。</p>
      </section>`;
  }
  return `
    <section class="cw-card cw-students-head">
      <div class="cw-card-head">
        <h3>参加する生徒</h3>
        <strong>${seats ? `${booked} / ${seats.capacity}人` : `${booked}人`}</strong>
      </div>
    </section>
    <div class="cw-student-list">
      ${bundle.students.map((student) => {
        const attend = student.present == null ? "未記録" : student.present ? "出席" : "欠席";
        return `
          <article class="cw-student${student.first ? " is-first" : ""}">
            <span class="cw-avatar" aria-hidden="true">${escapeHtml((student.name || "?").slice(0, 1))}</span>
            <div class="cw-student-copy">
              <div class="cw-student-top">
                <strong>${escapeHtml(student.name)}</strong>
                ${student.first ? `<span class="cw-chip">はじめまして</span>` : ""}
              </div>
              <small>予約済み</small>
              <div class="cw-student-stats">
                <div><span>この先生のクラス</span><b>${student.first ? "はじめて" : "以前も予約あり"}</b></div>
                <div><span>出席状況</span><b>${attend}</b></div>
              </div>
              ${student.first ? `<p class="cw-student-note">この先生のクラスに初めて参加する生徒です。</p>` : ""}
            </div>
          </article>`;
      }).join("")}
    </div>
    ${seats ? `
      <section class="cw-card">
        <h3>クラスの予約状況</h3>
        <div class="cw-slot-grid">
          ${Array.from({ length: seats.capacity }, (_, index) => {
            const taken = index < seats.booked;
            return `<div class="cw-slot${taken ? " is-taken" : ""}"><span>${taken ? "予約済" : "空き"}</span></div>`;
          }).join("")}
        </div>
      </section>` : ""}
    <p class="cw-hint">出席の詳しい記録、宿題、レポートは「授業後」から開けます。連絡先などの個人情報はここには出しません。</p>`;
}

function afterView(bundle) {
  const progress = afterProgress(bundle);
  const pct = progress.total ? Math.round((progress.done / progress.total) * 100) : 0;
  const attendanceLabel = progress.attendanceDone ? "記録済み" : "未記録";
  const reportLabel = progress.reportDone ? "送信済み" : "未作成";
  let homeworkLabel = "任意";
  if (progress.hwRequired) homeworkLabel = progress.homeworkDone ? "配信済み" : "未配信";
  else if (progress.homeworkDone) homeworkLabel = "配信済み（任意）";
  else homeworkLabel = "不要";

  return `
    <section class="cw-card cw-after-head">
      <div class="cw-card-head">
        <div>
          <h3>授業後のタスク</h3>
          <p class="cw-hint">レッスン後の記録をまとめましょう。</p>
        </div>
        <strong class="cw-after-count">${progress.done} / ${progress.total}</strong>
      </div>
      <div class="cw-progress" aria-hidden="true"><span style="width:${pct}%"></span></div>
    </section>

    ${progress.complete ? `
      <section class="cw-card cw-success">
        <strong>授業後のタスクが完了しました！</strong>
        <p>おつかれさまでした。</p>
      </section>` : ""}

    <div class="cw-task-list">
      <article class="cw-task${progress.attendanceDone ? " is-done" : ""}">
        <div class="cw-task-top">
          <span class="cw-tool-ico" aria-hidden="true">${ICONS.attend}</span>
          <div>
            <strong>出席を記録</strong>
            <p>参加した生徒の出席状況を記録しましょう。</p>
          </div>
          <span class="cw-task-status">${attendanceLabel}</span>
        </div>
        <button type="button" class="cw-primary" data-jump="attendance">${progress.attendanceDone ? "出席記録を見る" : "出席を記録する"}</button>
      </article>

      <article class="cw-task${progress.reportDone ? " is-done" : ""}">
        <div class="cw-task-top">
          <span class="cw-tool-ico" aria-hidden="true">${ICONS.report}</span>
          <div>
            <strong>レッスンレポート</strong>
            <p>今日の授業内容や学んだ英語を生徒に届けましょう。</p>
          </div>
          <span class="cw-task-status">${reportLabel}</span>
        </div>
        <button type="button" class="cw-primary" data-jump="report">${progress.reportDone ? "レポートを見る" : "レポートを作成"}</button>
      </article>

      <article class="cw-task${progress.homeworkDone ? " is-done" : ""}${progress.hwRequired ? "" : " is-optional"}">
        <div class="cw-task-top">
          <span class="cw-tool-ico" aria-hidden="true">${ICONS.homework}</span>
          <div>
            <strong>宿題クエスト</strong>
            <p>今日学んだ英語を復習する宿題を作成しましょう。</p>
          </div>
          <span class="cw-task-status">${homeworkLabel}</span>
        </div>
        <button type="button" class="cw-primary" data-jump="homework">${progress.homeworkDone ? "宿題を見る" : "宿題を作成・送信"}</button>
      </article>
    </div>

    ${bundle.report ? `<section class="cw-card"><h3>送ったレポート</h3><p>${escapeHtml(bundle.report.summary || "")}</p></section>` : ""}
    ${bundle.homework.length ? `<section class="cw-card"><h3>このクラスの宿題</h3><ul class="cw-hw-list">${bundle.homework.map((item) => `<li>${escapeHtml(item.title || "宿題")}</li>`).join("")}</ul></section>` : ""}
    <p class="cw-hint">欠席や未提出を、宿題がない授業のエラーにはしません。宿題が必要なときだけ概要の「宿題の設定」をオンにします。</p>`;
}

function bind(root, bundle, tab, setTab) {
  root.querySelectorAll("[data-tab]").forEach((button) => {
    button.onclick = () => setTab(button.dataset.tab);
  });
  root.querySelector("[data-back]").onclick = () => {
    if (bundle.item?.startsAt) {
      try { sessionStorage.setItem("gc-focus-day", jstKey(bundle.item.startsAt)); } catch { /* ignore */ }
    }
    openHub("publish-class");
  };
  root.querySelectorAll("[data-jump]").forEach((button) => {
    button.onclick = () => leaveFor(bundle.item.id, button.dataset.jump);
  });

  const menuToggle = root.querySelector("[data-menu-toggle]");
  const menuPanel = root.querySelector("[data-menu-panel]");
  const closeMenu = () => {
    if (!menuPanel || !menuToggle) return;
    menuPanel.hidden = true;
    menuToggle.setAttribute("aria-expanded", "false");
  };
  menuToggle?.addEventListener("click", (event) => {
    event.stopPropagation();
    const open = menuPanel.hidden;
    menuPanel.hidden = !open;
    menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
  });
  root.querySelector("[data-dup]")?.addEventListener("click", () => {
    closeMenu();
    duplicateClass(bundle.item);
  });
  root.querySelector("[data-del]")?.addEventListener("click", async () => {
    closeMenu();
    const removed = await removeClass(bundle.item);
    if (removed) openHub("publish-class");
  });
  if (root._cwMenuClose) root.removeEventListener("click", root._cwMenuClose);
  root._cwMenuClose = (event) => {
    if (!menuPanel || menuPanel.hidden) return;
    if (event.target.closest?.(".cw-menu")) return;
    closeMenu();
  };
  root.addEventListener("click", root._cwMenuClose);

  root.querySelectorAll("[data-check]").forEach((input) => {
    input.addEventListener("change", () => {
      const label = input.closest(".cw-check");
      label?.classList.toggle("is-on", input.checked);
      const checked = [...root.querySelectorAll("[data-check]:checked")].length;
      const head = root.querySelector(".cw-prep .cw-card-head strong");
      const bar = root.querySelector(".cw-prep .cw-progress span");
      if (head) head.textContent = `${checked} / ${CHECKS.length}`;
      if (bar) bar.style.width = `${Math.round((checked / CHECKS.length) * 100)}%`;
    });
  });
  root.querySelector("#td-save-note")?.addEventListener("click", () => saveNote(root, bundle));
}

function leaveFor(classId, jump) {
  rememberClass(classId);
  rememberReturn(classId);
  if (jump === "homework") {
    setHomeworkClass(classId);
    openHub("assign-homework");
    return;
  }
  if (jump === "report") {
    setOpenReport(classId);
    openHub("assign-homework");
    return;
  }
  openHub(jump);
}

async function saveNote(root, bundle) {
  const status = root.querySelector("#td-note-status");
  const checklist = {};
  root.querySelectorAll("[data-check]").forEach((input) => {
    checklist[input.dataset.check] = input.checked;
  });
  const note = {
    notes: root.querySelector("#td-private-note").value.trim().slice(0, 2000),
    homeworkRequired: root.querySelector("#td-hw-required").checked,
    checklist,
  };
  status.hidden = false;
  status.classList.remove("is-ok", "is-error");
  status.textContent = "保存しています…";
  try {
    if (teachLabActive()) labSaveNote(bundle.item.id, note);
    else {
      const uid = getAuth().currentUser.uid;
      await setDoc(doc(getFirestore(), "teacherPrivate", uid, "notes", bundle.item.id), {
        ...note,
        updatedAt: serverTimestamp(),
      });
    }
    bundle.note = note;
    status.classList.add("is-ok");
    status.textContent = "保存しました。生徒と保護者には送っていません。";
  } catch (error) {
    status.classList.add("is-error");
    status.textContent = error.message || "保存できませんでした。";
  }
}
