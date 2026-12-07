/**
 * Teacher/Admin Report Hub — dashboard, lesson picker, detail, and editor routing.
 * Teacher/admin only. Does not change student-facing report UI.
 */

import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  where,
} from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { confirmAction } from "./ui-confirm.js?v=20261031-hw-voice";
import {
  journalDetailHtml,
  paintJournalPreview,
  chapterHeading,
} from "./teacher-report-journal.js?v=20261207-rptclean1";

const PAGE_SIZE = 20;
const DASH_STATE_KEY = "gc-report-dash-state";
const REPORT_GAME_LABEL = {
  minecraft: "マインクラフト",
  Minecraft: "マインクラフト",
  roblox: "Roblox",
  Roblox: "Roblox",
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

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

function clock(date) {
  const parts = jstParts(date);
  const hour = parts.hour === "24" ? "00" : parts.hour;
  return `${hour}:${parts.minute}`;
}

function sessionWhen(item) {
  if (!item.startsAt) return "日時未設定";
  const parts = jstParts(item.startsAt);
  const weekday = { Sun: "日", Mon: "月", Tue: "火", Wed: "水", Thu: "木", Fri: "金", Sat: "土" }[parts.weekday] || "";
  const date = `${Number(parts.month)}月${Number(parts.day)}日（${weekday}）`;
  const start = jstParts(item.startsAt);
  const end = item.endsAt ? jstParts(item.endsAt) : null;
  const startHour = start.hour === "24" ? "00" : start.hour;
  const endHour = end ? (end.hour === "24" ? "00" : end.hour) : "";
  const allDay = end && startHour === "00" && start.minute === "00" && endHour === "23" && end.minute === "59";
  return allDay ? `${date} · 終日` : `${date} · ${clock(item.startsAt)}${item.endsAt ? `–${clock(item.endsAt)}` : ""}`;
}

function mapClass(item) {
  const data = item.data ? item.data() : item;
  return {
    id: item.id,
    title: data.title || "クラス",
    teacherName: data.teacherName || "",
    teacherId: data.teacherId || "",
    game: data.game || "",
    startsAt: data.startsAt?.toDate?.() || data.startsAt || null,
    endsAt: data.endsAt?.toDate?.() || data.endsAt || null,
    status: data.status || "open",
  };
}

function gameLabel(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  return REPORT_GAME_LABEL[raw] || REPORT_GAME_LABEL[raw.toLowerCase()] || raw;
}

function friendlyTeacherName(value) {
  const name = String(value || "").trim();
  if (!name) return "";
  const lower = name.toLowerCase();
  // Drop role placeholders, but keep a real display name whenever we have one.
  if (["teacher", "admin", "owner", "user", "student", "parent", "管理者"].includes(lower)) return "";
  return name;
}

/** Prefer profile name, then class field, then a visible fallback when a teacher is assigned. */
function resolveTeacherLabel(profileName, className, teacherId = "") {
  return friendlyTeacherName(profileName)
    || friendlyTeacherName(className)
    || (teacherId ? "先生" : "");
}

function timeLabel(item) {
  if (!item.startsAt) return "時間未設定";
  const start = jstParts(item.startsAt);
  const end = item.endsAt ? jstParts(item.endsAt) : null;
  const startHour = start.hour === "24" ? "00" : start.hour;
  const endHour = end ? (end.hour === "24" ? "00" : end.hour) : "";
  const allDay = end && startHour === "00" && start.minute === "00" && endHour === "23" && end.minute === "59";
  if (allDay) return "終日";
  return `${clock(item.startsAt)}${item.endsAt ? `–${clock(item.endsAt)}` : ""}`;
}

function monthKey(date) {
  if (!date) return "";
  const parts = jstParts(date);
  return `${parts.year}-${parts.month}`;
}

function monthHeading(key) {
  if (!key) return "日付未設定";
  const [year, month] = key.split("-");
  return `${Number(year)}年${Number(month)}月`;
}

function setHubPageTitle(text) {
  const el = document.getElementById("hub-page-title");
  if (el) el.textContent = text;
}

function noteMillis(value) {
  return value?.toMillis?.() || (typeof value === "number" ? value : 0);
}

function saveDashState(state) {
  try {
    sessionStorage.setItem(DASH_STATE_KEY, JSON.stringify({
      filter: state.filter,
      query: state.query,
      classFilter: state.classFilter,
      teacherFilter: state.teacherFilter,
      monthFilter: state.monthFilter,
      sort: state.sort,
      page: state.page,
    }));
  } catch { /* ignore */ }
}

function loadDashState() {
  try {
    return JSON.parse(sessionStorage.getItem(DASH_STATE_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

async function loadTeacherNames(db, teacherIds) {
  const names = new Map();
  const ids = [...new Set(teacherIds.filter(Boolean))];
  await Promise.all(ids.map(async (id) => {
    try {
      const snap = await getDoc(doc(db, "users", id));
      const data = snap.data() || {};
      names.set(id, data.displayName || data.email || "先生");
    } catch {
      names.set(id, "先生");
    }
  }));
  return names;
}

async function loadReportsForTeachers(db, teacherIds) {
  const ids = [...new Set(teacherIds.filter(Boolean))];
  const reports = [];
  for (let i = 0; i < ids.length; i += 10) {
    const chunk = ids.slice(i, i + 10);
    if (!chunk.length) continue;
    const snap = chunk.length === 1
      ? await getDocs(query(collection(db, "classReports"), where("teacherId", "==", chunk[0])))
      : await getDocs(query(collection(db, "classReports"), where("teacherId", "in", chunk)));
    snap.docs.forEach((item) => {
      const data = item.data() || {};
      reports.push({
        id: item.id,
        classId: data.classId || "",
        teacherId: data.teacherId || "",
        summary: data.summary || "",
        phrases: Array.isArray(data.phrases) ? data.phrases : [],
        attendeeIds: Array.isArray(data.attendeeIds) ? data.attendeeIds : [],
        createdAt: noteMillis(data.createdAt),
      });
    });
  }
  return reports;
}

function latestReportByClass(reports) {
  const map = new Map();
  reports.forEach((report) => {
    if (!report.classId) return;
    const prev = map.get(report.classId);
    if (!prev || report.createdAt > prev.createdAt) map.set(report.classId, report);
  });
  return map;
}

/**
 * Shared eligibility:
 * - Incomplete = no published report yet (including future lessons).
 * - Creatable = incomplete + assigned teacher (publishReport requires teacherId == uid).
 */
function buildRows({ classes, reportsByClass, teacherNames, uid, lab = false }) {
  const byId = new Map();
  classes
    .filter((item) => item.status !== "cancelled" && item.status !== "draft")
    .forEach((item) => {
      // One card per lesson/session id. Same title+day can still be separate classes.
      if (!item.id || byId.has(item.id)) return;
      const report = reportsByClass.get(item.id) || null;
      const status = report ? "sent" : "missing";
      const resolvedTeacher = resolveTeacherLabel(
        teacherNames.get(item.teacherId),
        item.teacherName,
        item.teacherId,
      );
      const whenLabel = sessionWhen(item);
      const canCreate = status === "missing" && (lab || item.teacherId === uid);
      byId.set(item.id, {
        classId: item.id,
        classTitle: item.title,
        game: item.game || "",
        gameLabel: gameLabel(item.game),
        teacherId: item.teacherId,
        teacherName: resolvedTeacher,
        startsAt: item.startsAt,
        endsAt: item.endsAt,
        whenLabel,
        timeLabel: timeLabel(item),
        monthKey: monthKey(item.startsAt),
        status,
        report,
        adventureTitle: report ? chapterHeading(item.title, whenLabel) : "",
        excerpt: report?.summary || "",
        attendeeCount: report?.attendeeIds?.length || 0,
        canCreate,
        createBlockedReason: status === "missing" && !canCreate
          ? "担当の先生のみ作成できます"
          : "",
        canView: Boolean(report),
        sortAt: item.startsAt?.getTime?.() || report?.createdAt || 0,
      });
    });
  return [...byId.values()].sort((a, b) => b.sortAt - a.sortAt);
}

function statusLabel(status) {
  if (status === "sent") return "送信済み";
  if (status === "missing") return "未作成";
  return status;
}

function sectionTabs(active) {
  return `
    <div class="hw-section-tabs" role="tablist" aria-label="宿題とレポート">
      <button type="button" class="hw-section-tab${active === "homework" ? " is-current" : ""}" data-section="homework" role="tab" aria-selected="${active === "homework" ? "true" : "false"}">宿題</button>
      <button type="button" class="hw-section-tab${active === "report" ? " is-current" : ""}" data-section="report" role="tab" aria-selected="${active === "report" ? "true" : "false"}">レポート</button>
    </div>`;
}

function toastHtml() {
  return `<div class="lr-toast" id="lr-report-toast" hidden role="status" aria-live="polite">
    <strong id="lr-report-toast-title"></strong>
    <span id="lr-report-toast-body"></span>
  </div>`;
}

function showToast(root, title, body = "") {
  const toast = root.querySelector("#lr-report-toast");
  if (!toast) return;
  const titleEl = root.querySelector("#lr-report-toast-title");
  const bodyEl = root.querySelector("#lr-report-toast-body");
  if (titleEl) titleEl.textContent = title;
  if (bodyEl) {
    bodyEl.textContent = body;
    bodyEl.hidden = !body;
  }
  toast.hidden = false;
  toast.classList.add("is-show");
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.remove("is-show");
    toast.hidden = true;
  }, 4200);
}

/**
 * Mount the Report hub (dashboard by default).
 */
export async function mountReportHub(root, options = {}) {
  const {
    db,
    uid,
    role = "admin",
    lab = false,
    focusClassId = "",
    preferDetail = false,
    successMessage = "",
    onOpenHomework,
    renderReport,
  } = options;

  root._stopAttendance?.();
  const isOwner = role === "owner";
  const restored = loadDashState();
  const state = {
    view: "dashboard",
    filter: restored.filter || "all",
    query: restored.query || "",
    classFilter: restored.classFilter || "",
    // Teacher filter is owner-only; never restore another teacher's scope for admins.
    teacherFilter: isOwner ? (restored.teacherFilter || "") : "",
    monthFilter: restored.monthFilter || "",
    sort: restored.sort === "oldest" ? "oldest" : "newest",
    page: Number(restored.page) || 1,
    rows: [],
    teachers: [],
    classes: [],
    months: [],
    highlightClassId: "",
    detail: null,
    flash: successMessage || "",
  };
  setHubPageTitle("レポート");

  const paintShell = (body) => {
    setHubPageTitle("レポート");
    root.innerHTML = `
      <div class="hw-switch-shell hw-report-shell lr-report-hub">
        ${sectionTabs("report")}
        ${body}
        ${toastHtml()}
      </div>`;
    root.querySelector('[data-section="homework"]')?.addEventListener("click", () => {
      setHubPageTitle("宿題");
      if (typeof onOpenHomework === "function") onOpenHomework();
    });
    root.querySelector('[data-section="report"]')?.addEventListener("click", () => {
      if (state.view !== "dashboard") openDashboard();
    });
  };

  const openDashboard = async ({ keepFlash = false } = {}) => {
    state.view = "dashboard";
    if (!keepFlash) state.flash = state.flash || "";
    paintShell(`
      <div class="lr-dash">
        <header class="lr-dash-head">
          <div class="lr-dash-copy">
            <h2 class="lr-dash-title">レポート</h2>
            <p class="lr-dash-sub">レッスンの思い出と学びを記録しましょう。</p>
          </div>
          <button type="button" class="lr-create-btn" id="lr-create-report">
            <span aria-hidden="true">＋</span> レポートを作成
          </button>
        </header>
        <div class="lr-dash-stats" id="lr-dash-stats" role="tablist" aria-label="レポートの状態" aria-live="polite"></div>
        <div class="lr-dash-tools">
          <label class="lr-search-field">
            <span class="lr-search-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            </span>
            <input type="search" id="lr-dash-query" placeholder="クラス名・レポートを検索" value="${escapeHtml(state.query)}" autocomplete="off">
          </label>
          <select id="lr-dash-class" class="lr-dash-select" aria-label="クラスで絞り込み">
            <option value="">すべてのクラス</option>
          </select>
          <select id="lr-dash-teacher" class="lr-dash-select" hidden aria-label="先生で絞り込み"></select>
          <select id="lr-dash-month" class="lr-dash-select" aria-label="月で絞り込み">
            <option value="">すべての月</option>
          </select>
          <select id="lr-dash-sort" class="lr-dash-select" aria-label="並び替え">
            <option value="newest"${state.sort === "newest" ? " selected" : ""}>新しい順</option>
            <option value="oldest"${state.sort === "oldest" ? " selected" : ""}>古い順</option>
          </select>
        </div>
        <div id="lr-dash-list" class="lr-dash-list" aria-live="polite">
          <p class="lr-empty">読み込み中…</p>
        </div>
      </div>`);
    bindDashboard();
    await refreshRows();
    if (state.flash) {
      showToast(root, state.flash === true ? "レポートを送信しました！" : state.flash, "今日のレッスンの思い出を生徒に届けました。");
      state.flash = "";
    }
  };

  const setFilter = (filter) => {
    state.filter = filter || "all";
    state.page = 1;
    saveDashState(state);
    paintList();
  };

  const bindDashboard = () => {
    root.querySelector("#lr-create-report")?.addEventListener("click", () => openLessonPicker());
    const queryInput = root.querySelector("#lr-dash-query");
    queryInput?.addEventListener("input", () => {
      state.query = queryInput.value.trim();
      state.page = 1;
      saveDashState(state);
      paintList();
    });
    const classSelect = root.querySelector("#lr-dash-class");
    classSelect?.addEventListener("change", () => {
      state.classFilter = classSelect.value;
      state.page = 1;
      saveDashState(state);
      paintList();
    });
    const teacherSelect = root.querySelector("#lr-dash-teacher");
    teacherSelect?.addEventListener("change", () => {
      state.teacherFilter = teacherSelect.value;
      state.page = 1;
      saveDashState(state);
      paintList();
    });
    const monthSelect = root.querySelector("#lr-dash-month");
    monthSelect?.addEventListener("change", () => {
      state.monthFilter = monthSelect.value;
      state.page = 1;
      saveDashState(state);
      paintList();
    });
    const sortSelect = root.querySelector("#lr-dash-sort");
    sortSelect?.addEventListener("change", () => {
      state.sort = sortSelect.value === "oldest" ? "oldest" : "newest";
      state.page = 1;
      saveDashState(state);
      paintList();
    });
  };

  const refreshRows = async () => {
    const list = root.querySelector("#lr-dash-list");
    const stats = root.querySelector("#lr-dash-stats");
    if (list) list.innerHTML = `<p class="lr-empty">読み込み中…</p>`;
    try {
      const now = Date.now();
      if (lab) {
        const demoClass = {
          id: "lab-class",
          title: "プレビューのクラス",
          teacherId: uid || "lab",
          teacherName: "Learny先生",
          game: "Minecraft",
          startsAt: new Date(now - 3600000),
          endsAt: new Date(now - 600000),
          status: "open",
        };
        state.rows = buildRows({
          classes: [demoClass],
          reportsByClass: new Map(),
          teacherNames: new Map([[demoClass.teacherId, "Learny先生"]]),
          uid: demoClass.teacherId,
          lab: true,
        });
        state.classes = [demoClass.title];
        state.months = [...new Set(state.rows.map((row) => row.monthKey).filter(Boolean))];
        state.teachers = [{ id: demoClass.teacherId, name: "Learny先生" }];
        paintList();
        return;
      }

      // Owner: school-wide open classes. Individual teachers: only their own.
      const classQuery = isOwner
        ? query(collection(db, "classes"), where("status", "==", "open"))
        : query(collection(db, "classes"), where("teacherId", "==", uid));
      const classSnap = await getDocs(classQuery);
      let classes = classSnap.docs.map(mapClass).filter((item) => item.status !== "cancelled");
      if (isOwner) {
        classes = classes.filter((item) => item.status === "open");
      } else {
        classes = classes.filter((item) => item.teacherId === uid);
        state.teacherFilter = "";
      }

      const teacherIds = isOwner
        ? [...new Set(classes.map((item) => item.teacherId).filter(Boolean))]
        : [uid].filter(Boolean);
      const [reports, teacherNames] = await Promise.all([
        loadReportsForTeachers(db, teacherIds.length ? teacherIds : (uid ? [uid] : [])),
        loadTeacherNames(db, teacherIds),
      ]);
      const reportsByClass = latestReportByClass(reports);
      state.rows = buildRows({ classes, reportsByClass, teacherNames, uid, lab });
      // Belt-and-suspenders: never surface another teacher's row to non-owners.
      if (!isOwner && uid) {
        state.rows = state.rows.filter((row) => !row.teacherId || row.teacherId === uid);
      }
      state.classes = [...new Map(state.rows.map((row) => [row.classTitle, row.classTitle])).keys()]
        .sort((a, b) => a.localeCompare(b, "ja"));
      state.months = [...new Set(state.rows.map((row) => row.monthKey).filter(Boolean))]
        .sort((a, b) => b.localeCompare(a));
      state.teachers = isOwner
        ? teacherIds
          .map((id) => ({
            id,
            name: resolveTeacherLabel(teacherNames.get(id), "", id),
          }))
          .filter((item) => item.name)
          .sort((a, b) => a.name.localeCompare(b.name, "ja"))
        : [];
      paintList();
    } catch (error) {
      if (stats) stats.innerHTML = "";
      if (list) {
        list.innerHTML = `<p class="lr-empty is-error">読み込めませんでした。${escapeHtml(error.message || "")}</p>`;
      }
    }
  };

  const filteredRows = () => {
    const q = state.query.toLowerCase();
    const rows = state.rows.filter((row) => {
      if (state.filter === "missing" && row.status !== "missing") return false;
      if (state.filter === "sent" && row.status !== "sent") return false;
      if (state.classFilter && row.classTitle !== state.classFilter) return false;
      if (state.teacherFilter && row.teacherId !== state.teacherFilter) return false;
      if (state.monthFilter && row.monthKey !== state.monthFilter) return false;
      if (!q) return true;
      const hay = `${row.classTitle} ${row.adventureTitle} ${row.excerpt} ${row.whenLabel} ${row.gameLabel} ${row.teacherName}`.toLowerCase();
      return hay.includes(q);
    });
    rows.sort((a, b) => state.sort === "oldest" ? a.sortAt - b.sortAt : b.sortAt - a.sortAt);
    return rows;
  };

  const dateTile = (row) => {
    if (!row.startsAt) {
      return `<div class="lr-date-tile" aria-hidden="true"><span class="lr-date-month">—</span><strong>?</strong><span class="lr-date-week">日</span></div>`;
    }
    const parts = jstParts(row.startsAt);
    const weekday = { Sun: "日", Mon: "月", Tue: "火", Wed: "水", Thu: "木", Fri: "金", Sat: "土" }[parts.weekday] || "";
    return `<div class="lr-date-tile" aria-hidden="true">
      <span class="lr-date-month">${Number(parts.month)}月</span>
      <strong>${Number(parts.day)}</strong>
      <span class="lr-date-week">${weekday}</span>
    </div>`;
  };

  const paintList = () => {
    const list = root.querySelector("#lr-dash-list");
    const stats = root.querySelector("#lr-dash-stats");
    const teacherSelect = root.querySelector("#lr-dash-teacher");
    const classSelect = root.querySelector("#lr-dash-class");
    const monthSelect = root.querySelector("#lr-dash-month");
    if (!list) return;

    const allCount = state.rows.length;
    const sentCount = state.rows.filter((row) => row.status === "sent").length;
    const missingCount = state.rows.filter((row) => row.status === "missing").length;
    if (stats) {
      stats.innerHTML = `
        <button type="button" class="lr-stat is-all${state.filter === "all" ? " is-current" : ""}" data-filter="all" role="tab" aria-selected="${state.filter === "all" ? "true" : "false"}">
          <span class="lr-stat-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M6 4.5h5.2c1.6 0 2.9.8 3.5 2 .6-1.2 1.9-2 3.5-2H21V19h-2.8c-1.4 0-2.6.4-3.5 1.1-.9-.7-2.1-1.1-3.5-1.1H6V4.5z" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>
          </span>
          <span class="lr-stat-copy"><span class="lr-stat-label">すべて</span><strong>${allCount}<small>件</small></strong></span>
        </button>
        <button type="button" class="lr-stat is-missing${state.filter === "missing" ? " is-current" : ""}" data-filter="missing" role="tab" aria-selected="${state.filter === "missing" ? "true" : "false"}">
          <span class="lr-stat-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5v5l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span>
          <span class="lr-stat-copy"><span class="lr-stat-label">未作成</span><strong>${missingCount}<small>件</small></strong></span>
        </button>
        <button type="button" class="lr-stat is-sent${state.filter === "sent" ? " is-current" : ""}" data-filter="sent" role="tab" aria-selected="${state.filter === "sent" ? "true" : "false"}">
          <span class="lr-stat-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m8.2 12.2 2.6 2.6 5-5.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>
          </span>
          <span class="lr-stat-copy"><span class="lr-stat-label">送信済み</span><strong>${sentCount}<small>件</small></strong></span>
        </button>`;
      stats.querySelectorAll("[data-filter]").forEach((btn) => {
        btn.addEventListener("click", () => setFilter(btn.getAttribute("data-filter")));
      });
    }

    if (classSelect) {
      classSelect.innerHTML = `<option value="">すべてのクラス</option>${state.classes.map((name) =>
        `<option value="${escapeHtml(name)}"${name === state.classFilter ? " selected" : ""}>${escapeHtml(name)}</option>`).join("")}`;
    }

    if (monthSelect) {
      monthSelect.innerHTML = `<option value="">すべての月</option>${state.months.map((key) =>
        `<option value="${escapeHtml(key)}"${key === state.monthFilter ? " selected" : ""}>${escapeHtml(monthHeading(key))}</option>`).join("")}`;
    }

    if (teacherSelect) {
      const showTeacher = isOwner && state.teachers.length > 1;
      teacherSelect.hidden = !showTeacher;
      if (showTeacher) {
        teacherSelect.innerHTML = `<option value="">すべての先生</option>${state.teachers.map((item) =>
          `<option value="${escapeHtml(item.id)}"${item.id === state.teacherFilter ? " selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}`;
      } else {
        teacherSelect.innerHTML = "";
        state.teacherFilter = "";
      }
    }

    const rows = filteredRows();
    if (!state.rows.length) {
      list.innerHTML = `
        <div class="lr-empty-card">
          <img src="images/fukurou.svg" alt="" width="56" height="56">
          <h3>まだレポートがありません</h3>
          <p>レッスンの思い出を最初のレポートに残しましょう。</p>
          <button type="button" class="lr-create-btn" id="lr-empty-create"><span aria-hidden="true">＋</span> レポートを作成</button>
        </div>`;
      list.querySelector("#lr-empty-create")?.addEventListener("click", () => openLessonPicker());
      return;
    }

    if (!rows.length) {
      const missingOnly = state.filter === "missing";
      list.innerHTML = missingOnly && !state.query && !state.teacherFilter && !state.classFilter && !state.monthFilter
        ? `<div class="lr-empty-card">
            <img src="images/fukurou.svg" alt="" width="56" height="56">
            <h3>すべてのレポートが作成されています！</h3>
            <p>お疲れさまです。新しいレッスンが終わったら、またここに現れます。</p>
          </div>`
        : `<div class="lr-empty-card">
            <h3>条件に一致するレポートがありません</h3>
            <p>検索やフィルターを見直してください。</p>
            <button type="button" class="lr-btn-secondary" id="lr-reset-filters">フィルターをリセット</button>
          </div>`;
      list.querySelector("#lr-reset-filters")?.addEventListener("click", () => {
        state.filter = "all";
        state.query = "";
        state.classFilter = "";
        state.teacherFilter = "";
        state.monthFilter = "";
        state.page = 1;
        const input = root.querySelector("#lr-dash-query");
        if (input) input.value = "";
        saveDashState(state);
        paintList();
      });
      return;
    }

    const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;
    const start = (state.page - 1) * PAGE_SIZE;
    const pageRows = rows.slice(start, start + PAGE_SIZE);
    let lastMonth = "";
    const listHtml = pageRows.map((row) => {
      const heading = row.monthKey && row.monthKey !== lastMonth
        ? `<h3 class="lr-month-heading">${escapeHtml(monthHeading(row.monthKey))}</h3>`
        : "";
      lastMonth = row.monthKey || lastMonth;
      return `${heading}${cardHtml(row)}`;
    }).join("");

    list.innerHTML = `
      <div class="lr-card-list">
        ${listHtml}
      </div>
      ${totalPages > 1 ? `
        <div class="lr-pager">
          <button type="button" class="lr-btn-secondary" data-page-delta="-1" ${state.page <= 1 ? "disabled" : ""}>前へ</button>
          <span>${state.page} / ${totalPages}</span>
          <button type="button" class="lr-btn-secondary" data-page-delta="1" ${state.page >= totalPages ? "disabled" : ""}>次へ</button>
        </div>` : ""}`;

    list.querySelectorAll("[data-open-create]").forEach((btn) => {
      btn.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openEditor(btn.getAttribute("data-open-create"));
      });
    });
    list.querySelectorAll("[data-open-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const classId = btn.getAttribute("data-open-view");
        const row = state.rows.find((item) => item.classId === classId && item.report);
        if (row?.report) openDetail(row);
      });
    });
    list.querySelectorAll("[data-page-delta]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.page += Number(btn.getAttribute("data-page-delta") || 0);
        saveDashState(state);
        paintList();
        list.scrollIntoView({ block: "start", behavior: "smooth" });
      });
    });

    if (state.highlightClassId) {
      const highlighted = list.querySelector(`[data-class-id="${CSS.escape(state.highlightClassId)}"]`);
      highlighted?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      state.highlightClassId = "";
    }
  };

  const cardHtml = (row) => {
    let action = "";
    if (row.status === "sent") {
      action = `<button type="button" class="lr-card-btn is-secondary" data-open-view="${escapeHtml(row.classId)}">閲覧する</button>`;
    } else if (row.canCreate) {
      action = `<button type="button" class="lr-card-btn is-primary" data-open-create="${escapeHtml(row.classId)}">作成する</button>`;
    } else if (isOwner) {
      action = `<span class="lr-card-btn is-muted" title="担当の先生のみ作成できます">担当外</span>`;
    }
    const meta = [
      row.timeLabel,
      row.gameLabel,
      row.teacherName,
      row.status === "sent" && row.attendeeCount ? `出席 ${row.attendeeCount}人` : "",
    ].filter(Boolean).join(" · ");
    const statusIcon = row.status === "sent"
      ? `<svg viewBox="0 0 24 24"><path d="M6 4.5h5.2c1.6 0 2.9.8 3.5 2 .6-1.2 1.9-2 3.5-2H21V19h-2.8c-1.4 0-2.6.4-3.5 1.1-.9-.7-2.1-1.1-3.5-1.1H6V4.5z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m9.2 12.1 1.9 1.9 3.7-3.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`
      : `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 8v4.4l2.6 1.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`;
    return `
      <article class="lr-report-card is-${escapeHtml(row.status)}" data-class-id="${escapeHtml(row.classId)}">
        ${dateTile(row)}
        <div class="lr-report-card-body">
          <div class="lr-report-card-top">
            <h3>${escapeHtml(row.classTitle)}</h3>
            <span class="lr-card-status is-${escapeHtml(row.status)}">
              <span class="lr-card-status-icon" aria-hidden="true">${statusIcon}</span>
              ${statusLabel(row.status)}
            </span>
          </div>
          ${row.status === "sent" && row.adventureTitle
            ? `<p class="lr-report-card-adventure">${escapeHtml(row.adventureTitle)}</p>`
            : ""}
          <div class="lr-report-card-bottom">
            <p class="lr-report-card-meta">${escapeHtml(meta)}</p>
            ${action}
          </div>
        </div>
      </article>`;
  };

  const openLessonPicker = () => {
    const createBtn = root.querySelector("#lr-create-report");
    const allMissing = state.rows.filter((row) => row.status === "missing");
    const creatable = allMissing.filter((row) => row.canCreate);
    const blockedCount = Math.max(0, allMissing.length - creatable.length);
    let queryText = "";

    const dialog = document.createElement("dialog");
    dialog.className = "lr-modal lr-lesson-picker";
    dialog.setAttribute("aria-labelledby", "lr-modal-title");
    dialog.innerHTML = `
      <div class="lr-modal-card">
        <header class="lr-modal-head">
          <div class="lr-modal-head-main">
            <span class="lr-modal-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><path d="M6 4.5h5.2c1.6 0 2.9.8 3.5 2 .6-1.2 1.9-2 3.5-2H21V19h-2.8c-1.4 0-2.6.4-3.5 1.1-.9-.7-2.1-1.1-3.5-1.1H6V4.5z" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>
            </span>
            <div class="lr-modal-copy">
              <h3 id="lr-modal-title">レポートを作成</h3>
              <p>レポートを作成するレッスンを選択してください。</p>
            </div>
          </div>
          <button type="button" class="lr-modal-close" id="lr-picker-close" aria-label="閉じる">×</button>
        </header>
        <div class="lr-modal-body">
          <label class="lr-search-field lr-modal-search">
            <span class="lr-search-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            </span>
            <input type="search" id="lr-picker-query" placeholder="クラス名・日付で検索" autocomplete="off">
            <button type="button" class="lr-search-clear" id="lr-picker-clear" hidden aria-label="検索をクリア">×</button>
          </label>
          ${blockedCount ? `<p class="lr-modal-note">作成できるレッスン ${creatable.length}件 · 他の先生の未作成 ${blockedCount}件は担当の先生のみ作成できます。</p>` : ""}
          <div class="lr-picker-section-head">
            <strong>未作成のレッスン</strong>
            <span id="lr-picker-count">${creatable.length}件</span>
          </div>
          <div class="lr-picker-list" id="lr-picker-list" role="listbox" aria-label="未作成のレッスン"></div>
        </div>
        <footer class="lr-modal-foot">
          <p class="lr-modal-hint">レッスンを選択すると作成画面に進みます。</p>
          <button type="button" class="lr-btn-secondary" id="lr-picker-cancel">キャンセル</button>
        </footer>
      </div>`;
    document.body.appendChild(dialog);

    const queryInput = dialog.querySelector("#lr-picker-query");
    const clearBtn = dialog.querySelector("#lr-picker-clear");
    const listBox = dialog.querySelector("#lr-picker-list");
    const countEl = dialog.querySelector("#lr-picker-count");

    const closePicker = () => {
      if (dialog.open) dialog.close("cancel");
    };

    const paintPicker = () => {
      const q = queryText.toLowerCase();
      const rows = creatable.filter((row) => {
        if (!q) return true;
        return `${row.classTitle} ${row.whenLabel} ${row.gameLabel} ${row.teacherName}`.toLowerCase().includes(q);
      });
      if (countEl) countEl.textContent = `${rows.length}件`;
      if (clearBtn) clearBtn.hidden = !queryText;

      if (!creatable.length) {
        listBox.innerHTML = `
          <div class="lr-empty-card lr-picker-empty">
            <img src="images/fukurou.svg" alt="" width="48" height="48">
            <h3>未作成のレポートはありません</h3>
            <p>レポートを作成できるレッスンがここに表示されます。</p>
          </div>`;
        return;
      }
      if (!rows.length) {
        listBox.innerHTML = `
          <div class="lr-empty-card lr-picker-empty">
            <h3>該当するレッスンがありません</h3>
            <p>検索条件を変えてみてください。</p>
            <button type="button" class="lr-btn-secondary" id="lr-picker-reset-search">検索をクリア</button>
          </div>`;
        listBox.querySelector("#lr-picker-reset-search")?.addEventListener("click", () => {
          queryText = "";
          if (queryInput) queryInput.value = "";
          paintPicker();
          queryInput?.focus();
        });
        return;
      }

      listBox.innerHTML = rows.map((row) => {
        const meta = [row.timeLabel, row.gameLabel, row.teacherName]
          .filter(Boolean)
          .join(" · ");
        return `
          <button type="button" class="lr-picker-item" data-pick="${escapeHtml(row.classId)}" role="option">
            ${dateTile(row)}
            <span class="lr-picker-item-body">
              <span class="lr-picker-item-top">
                <strong>${escapeHtml(row.classTitle)}</strong>
                <span class="lr-card-status is-missing">未作成</span>
              </span>
              <span class="lr-picker-item-meta">${escapeHtml(meta)}</span>
            </span>
            <span class="lr-picker-chevron" aria-hidden="true">›</span>
          </button>`;
      }).join("");

      listBox.querySelectorAll("[data-pick]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.getAttribute("data-pick");
          dialog.close("ok");
          openEditor(id);
        });
      });
    };

    queryInput?.addEventListener("input", () => {
      queryText = queryInput.value.trim();
      paintPicker();
    });
    clearBtn?.addEventListener("click", () => {
      queryText = "";
      if (queryInput) queryInput.value = "";
      paintPicker();
      queryInput?.focus();
    });
    dialog.querySelector("#lr-picker-close")?.addEventListener("click", closePicker);
    dialog.querySelector("#lr-picker-cancel")?.addEventListener("click", closePicker);
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closePicker();
    });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closePicker();
    });
    dialog.addEventListener("close", () => {
      document.body.classList.remove("lr-modal-open");
      requestAnimationFrame(() => {
        try { dialog.remove(); } catch { /* ignore */ }
        createBtn?.focus?.();
      });
    }, { once: true });

    paintPicker();
    document.body.classList.add("lr-modal-open");
    try {
      dialog.showModal();
      queryInput?.focus();
    } catch {
      document.body.classList.remove("lr-modal-open");
      dialog.remove();
      if (creatable[0]) openEditor(creatable[0].classId);
    }
  };

  const openEditor = async (classId) => {
    if (!classId || typeof renderReport !== "function") return;
    const row = state.rows.find((item) => item.classId === classId);
    if (row?.status === "sent") {
      const ok = await confirmAction({
        title: "すでに送信済みです",
        message: "このレッスンのレポートは送信済みです。閲覧しますか？",
        confirmLabel: "閲覧する",
        cancelLabel: "もどる",
      });
      if (ok && row.report) openDetail(row);
      return;
    }
    if (row && row.teacherId && row.teacherId !== uid && !lab) {
      await confirmAction({
        title: "作成できません",
        message: "このクラスのレポートは、担当の先生のみ作成できます。",
        confirmLabel: "OK",
        cancelLabel: "とじる",
      });
      return;
    }
    state.view = "editor";
    saveDashState(state);
    await renderReport(root, db, uid, {
      lab,
      focusClassId: classId,
      onCreateHomework: onOpenHomework,
      onBackToDashboard: () => openDashboard(),
      onSentSuccess: async ({ classId } = {}) => {
        state.flash = "レポートを送信しました！";
        state.filter = "sent";
        state.page = 1;
        state.highlightClassId = classId || "";
        saveDashState(state);
        await openDashboard({ keepFlash: true });
      },
    });
  };

  const openDetail = async (row) => {
    if (!row) return;
    if (!lab && !isOwner && row.teacherId && row.teacherId !== uid) {
      await confirmAction({
        title: "閲覧できません",
        message: "ほかの先生のレポートは表示できません。",
        confirmLabel: "OK",
        cancelLabel: "とじる",
      });
      return;
    }
    state.view = "detail";
    state.detail = row;
    const report = row.report;
    const published = report.createdAt
      ? new Date(report.createdAt).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo" })
      : "";
    paintShell(`
      <div class="lr-detail">
        <div class="lr-detail-nav">
          <button type="button" class="lr-btn-ghost" id="lr-detail-back">← レポート一覧に戻る</button>
        </div>
        <header class="lr-detail-head">
          <div>
            <span class="lr-status is-ok">送信済み</span>
            <h2>${escapeHtml(row.classTitle)}</h2>
            <p class="lr-detail-meta">
              <span>${escapeHtml(row.whenLabel)}</span>
              ${row.gameLabel ? `<span>${escapeHtml(row.gameLabel)}</span>` : ""}
              ${row.teacherName ? `<span>${escapeHtml(row.teacherName)}</span>` : ""}
              ${published ? `<span>送信日時 ${escapeHtml(published)}</span>` : ""}
            </p>
          </div>
        </header>
        <div class="lr-detail-grid">
          ${journalDetailHtml()}
          <aside class="lr-detail-side lr-card">
            <p class="lr-section-title">レポート情報</p>
            <ul class="lr-detail-facts">
              <li><span>クラス</span><strong>${escapeHtml(row.classTitle)}</strong></li>
              <li><span>先生</span><strong>${escapeHtml(row.teacherName)}</strong></li>
              <li><span>状態</span><strong>送信済み</strong></li>
              <li><span>単語</span><strong>${report.phrases?.length || 0}組</strong></li>
              <li><span>届いた人数</span><strong>${report.attendeeIds?.length || 0}人</strong></li>
            </ul>
            <p class="gc-report-note">公開後の内容はここに表示されます。再編集・再送は、いまの仕組みでは行いません。</p>
          </aside>
        </div>
      </div>`);
    root.querySelector("#lr-detail-back")?.addEventListener("click", () => openDashboard());
    paintJournalPreview(root, {
      summary: report.summary || "",
      phrases: report.phrases || [],
      classTitle: row.classTitle,
      whenLabel: row.whenLabel,
      chapterTitle: chapterHeading(row.classTitle, row.whenLabel),
    });
  };

  // Initial route
  if (focusClassId) {
    await openDashboard();
    const row = state.rows.find((item) => item.classId === focusClassId);
    if (preferDetail && row?.report) {
      await openDetail(row);
      return;
    }
    if (row?.status === "sent" && preferDetail) {
      await openDetail(row);
      return;
    }
    await openEditor(focusClassId);
    return;
  }

  await openDashboard();
}
