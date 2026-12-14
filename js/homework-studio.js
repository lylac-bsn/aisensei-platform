import { doc, getDoc, getDocs, query, collection, where } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import {
  regenerateAt,
  updateSentence,
  updateQuestion,
  gradeAnswer,
  toPublic,
} from "./homework-engine.js?v=20261113-lesson-english";
import { mountHomeworkPlayer } from "./homework-play.js?v=20261205-playfix3";
import { playPrompt, stopPrompt, unlockHomeworkAudio } from "./homework-audio.js?v=20261128-nofeedback";
import {
  disconnectHomeworkVoiceSessions,
  hasHomeworkVoice,
  hydrateHomeworkVoice,
  linesForQuestions,
  prepareHomeworkVoice,
  syncHomeworkVoiceRemote,
} from "./homework-voice-bank.js?v=20261128-nofeedback";
import { cacheKey } from "./homework-voice-lines.js?v=20261128-nofeedback";
import { confirmAction } from "./ui-confirm.js?v=20261031-hw-voicefix";
import { clockLabel, jstKey, jstParts } from "./teacher-context.js?v=20261106-teacher";

const TYPE_LABEL = {
  multipleChoice: "4択",
  matching: "線つなぎ",
  spelling: "スペリング",
  sentence: "文づくり",
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function hasLessonKana(value) {
  return /[\u3040-\u30ff\u4e00-\u9fff]/.test(String(value || ""));
}

function confirmTranslations(rows) {
  const dialog = document.createElement("dialog");
  dialog.className = "gc-modal gc-confirm hw-translate-dialog";
  dialog.setAttribute("aria-labelledby", "hw-translate-title");
  dialog.innerHTML = `
    <form method="dialog" class="gc-confirm-card hw-translate-card">
      <div class="gc-confirm-copy">
        <h3 id="hw-translate-title">日本語を確認</h3>
        <p class="hw-translate-lead">この意味で問題を作ります。ちがうところは直してください。</p>
        <p class="hw-translate-tip">確認する前に、英語の文法ミスもあわせてチェックしてください。</p>
      </div>
      <div class="hw-translate-list">
        ${rows.map((row, index) => `
          <label class="hw-translate-row">
            <span class="hw-translate-en">${escapeHtml(row.en)}</span>
            <input type="text" data-ja="${index}" value="${escapeHtml(row.ja || "")}" maxlength="40" autocomplete="off" spellcheck="false" aria-label="${escapeHtml(row.en)} の日本語" />
          </label>`).join("")}
      </div>
      <p class="hw-translate-note" data-translate-note hidden>すべての行に日本語を入れてください。</p>
      <div class="gc-confirm-actions">
        <button type="submit" class="gc-confirm-cancel" value="cancel">やめる</button>
        <button type="submit" class="gc-confirm-ok" value="ok">
          <span class="hw-translate-ok-label">この意味で問題をつくる</span>
          <span class="hw-translate-ok-busy" hidden>
            <span class="hw-translate-spinner" aria-hidden="true"></span>
            <span>問題をつくっています…</span>
          </span>
        </button>
      </div>
      <div class="hw-translate-loading" data-translate-loading hidden>
        <span class="hw-translate-spinner is-lg" aria-hidden="true"></span>
        <strong>問題をつくっています…</strong>
        <p>少々お待ちください。</p>
      </div>
    </form>`;
  const form = dialog.querySelector("form");
  const ok = dialog.querySelector(".gc-confirm-ok");
  const cancel = dialog.querySelector(".gc-confirm-cancel");
  const note = dialog.querySelector("[data-translate-note]");
  const loading = dialog.querySelector("[data-translate-loading]");
  const okLabel = dialog.querySelector(".hw-translate-ok-label");
  const okBusy = dialog.querySelector(".hw-translate-ok-busy");
  const refresh = () => {
    if (dialog.classList.contains("is-loading")) return;
    const ready = [...dialog.querySelectorAll("[data-ja]")].every((input) => hasLessonKana(input.value));
    ok.disabled = !ready;
    if (note) note.hidden = ready;
  };
  const setLoading = (busy) => {
    dialog.classList.toggle("is-loading", busy);
    dialog.setAttribute("aria-busy", busy ? "true" : "false");
    if (loading) loading.hidden = !busy;
    if (okLabel) okLabel.hidden = busy;
    if (okBusy) okBusy.hidden = !busy;
    if (cancel) cancel.disabled = busy;
    dialog.querySelectorAll("[data-ja]").forEach((input) => {
      input.readOnly = busy;
    });
    if (busy) {
      ok.disabled = true;
    } else {
      refresh();
    }
  };
  dialog.addEventListener("input", refresh);
  document.body.appendChild(dialog);
  refresh();
  return new Promise((resolve) => {
    let settled = false;
    const removeDialog = () => {
      requestAnimationFrame(() => {
        try { dialog.remove(); } catch { /* ignore */ }
      });
    };
    const finishCancel = () => {
      if (settled) return;
      settled = true;
      resolve(null);
      removeDialog();
    };
    const finishConfirm = (lines) => {
      if (settled) return;
      settled = true;
      resolve({
        lines,
        done: () => {
          try {
            if (dialog.open) dialog.close("ok");
          } catch { /* ignore */ }
          removeDialog();
        },
      });
    };
    form.addEventListener("submit", (event) => {
      if (event.submitter?.value !== "ok") return;
      event.preventDefault();
      if (dialog.classList.contains("is-loading")) return;
      const ready = [...dialog.querySelectorAll("[data-ja]")].every((input) => hasLessonKana(input.value));
      if (!ready) {
        refresh();
        return;
      }
      const lines = rows.map((row, index) => ({
        en: row.en,
        ja: dialog.querySelector(`[data-ja="${index}"]`)?.value.trim() || "",
      }));
      setLoading(true);
      finishConfirm(lines);
    });
    dialog.addEventListener("close", () => {
      if (settled) return;
      finishCancel();
    }, { once: true });
    dialog.addEventListener("cancel", (event) => {
      if (dialog.classList.contains("is-loading")) {
        event.preventDefault();
        return;
      }
      event.preventDefault();
      dialog.close("cancel");
    });
    try {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } catch {
      finishCancel();
    }
    dialog.querySelector("[data-ja]")?.focus();
  });
}

const WEEKDAY_JA = { Sun: "日", Mon: "月", Tue: "火", Wed: "水", Thu: "木", Fri: "金", Sat: "土" };
const DUE_WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const DUE_CAL_ICON = `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8 13h.01M12 13h.01M16 13h.01M8 16.5h.01M12 16.5h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`;

function parseIsoDate(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

function toIsoDate(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "";
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function formatDueLabel(value) {
  const date = parseIsoDate(value);
  if (!date) return "期日を選ぶ";
  const weekday = DUE_WEEKDAYS[date.getDay()] || "";
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日（${weekday}）`;
}

export function bindLearnyDatePicker(input, { placeholder = "期日を選ぶ" } = {}) {
  if (!input || input.dataset.learnyPicker === "1") return null;
  input.dataset.learnyPicker = "1";
  input.classList.add("hw-due-native");
  input.setAttribute("tabindex", "-1");
  input.setAttribute("aria-hidden", "true");

  const wrap = document.createElement("div");
  wrap.className = "hw-due-picker";
  input.parentNode?.insertBefore(wrap, input);
  wrap.appendChild(input);

  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = "hw-due-trigger";
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-expanded", "false");
  trigger.innerHTML = `
    <span class="hw-due-trigger-ico" aria-hidden="true">${DUE_CAL_ICON}</span>
    <span class="hw-due-trigger-label" data-due-label>${escapeHtml(placeholder)}</span>
    <span class="hw-due-trigger-caret" aria-hidden="true"></span>`;
  wrap.appendChild(trigger);

  const popover = document.createElement("div");
  popover.className = "hw-due-popover";
  popover.hidden = true;
  popover.setAttribute("role", "dialog");
  popover.setAttribute("aria-label", "提出期日を選ぶ");
  wrap.appendChild(popover);

  const label = trigger.querySelector("[data-due-label]");
  let view = parseIsoDate(input.value) || new Date();
  view = new Date(view.getFullYear(), view.getMonth(), 1);

  const syncLabel = () => {
    const value = input.value || "";
    const text = value ? formatDueLabel(value) : placeholder;
    if (label) label.textContent = text;
    trigger.classList.toggle("has-value", Boolean(value));
  };

  const placePopover = () => {
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(296, window.innerWidth - 24);
    let left = rect.left;
    if (left + width > window.innerWidth - 12) left = Math.max(12, window.innerWidth - width - 12);
    if (left < 12) left = 12;
    popover.style.width = `${width}px`;
    popover.style.left = `${left}px`;
    popover.style.right = "auto";
    popover.hidden = false;
    const height = popover.offsetHeight || 320;
    const below = rect.bottom + 8;
    const above = rect.top - height - 8;
    const fitsBelow = below + height <= window.innerHeight - 12;
    popover.style.top = `${fitsBelow || above < 12 ? Math.min(below, window.innerHeight - height - 12) : Math.max(12, above)}px`;
  };

  const close = () => {
    if (popover.hidden) return;
    popover.hidden = true;
    wrap.classList.remove("is-open");
    trigger.setAttribute("aria-expanded", "false");
    popover.style.top = "";
    popover.style.left = "";
    popover.style.width = "";
  };

  const setValue = (iso) => {
    const next = iso || "";
    if (input.value === next) {
      syncLabel();
      return;
    }
    input.value = next;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    syncLabel();
  };

  const paintPopover = () => {
    const selected = parseIsoDate(input.value);
    const today = new Date();
    const todayIso = toIsoDate(today);
    const year = view.getFullYear();
    const month = view.getMonth();
    const firstDow = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDow; i += 1) cells.push(`<span class="hw-due-day is-blank"></span>`);
    for (let day = 1; day <= daysInMonth; day += 1) {
      const iso = toIsoDate(new Date(year, month, day));
      const isSelected = selected && toIsoDate(selected) === iso;
      const isToday = iso === todayIso;
      cells.push(`
        <button type="button" class="hw-due-day${isSelected ? " is-selected" : ""}${isToday ? " is-today" : ""}" data-due-day="${iso}" aria-pressed="${isSelected ? "true" : "false"}">
          ${day}
        </button>`);
    }
    popover.innerHTML = `
      <div class="hw-due-popover-head">
        <button type="button" class="hw-due-nav" data-due-nav="-1" aria-label="前の月">‹</button>
        <strong>${year}年${month + 1}月</strong>
        <button type="button" class="hw-due-nav" data-due-nav="1" aria-label="次の月">›</button>
      </div>
      <div class="hw-due-weekdays">${DUE_WEEKDAYS.map((day) => `<span>${day}</span>`).join("")}</div>
      <div class="hw-due-grid">${cells.join("")}</div>
      <div class="hw-due-popover-foot">
        <button type="button" class="hw-due-foot-btn" data-due-clear>クリア</button>
        <button type="button" class="hw-due-foot-btn is-accent" data-due-today>今日</button>
      </div>`;
  };

  const open = () => {
    const selected = parseIsoDate(input.value);
    view = selected
      ? new Date(selected.getFullYear(), selected.getMonth(), 1)
      : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    paintPopover();
    if (!popover.isConnected || popover.parentElement !== document.body) {
      document.body.appendChild(popover);
    }
    wrap.classList.add("is-open");
    trigger.setAttribute("aria-expanded", "true");
    placePopover();
  };

  trigger.addEventListener("click", () => {
    if (popover.hidden) open();
    else close();
  });

  popover.addEventListener("click", (event) => {
    const nav = event.target.closest("[data-due-nav]");
    if (nav) {
      view = new Date(view.getFullYear(), view.getMonth() + Number(nav.dataset.dueNav || 0), 1);
      paintPopover();
      placePopover();
      return;
    }
    if (event.target.closest("[data-due-clear]")) {
      setValue("");
      close();
      return;
    }
    if (event.target.closest("[data-due-today]")) {
      setValue(toIsoDate(new Date()));
      close();
      return;
    }
    const day = event.target.closest("[data-due-day]");
    if (day?.dataset.dueDay) {
      setValue(day.dataset.dueDay);
      close();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (wrap.contains(event.target) || popover.contains(event.target)) return;
    close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") close();
  });
  window.addEventListener("resize", () => {
    if (!popover.hidden) placePopover();
  });
  window.addEventListener("scroll", () => {
    if (!popover.hidden) placePopover();
  }, true);

  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  if (descriptor?.set && descriptor?.get) {
    Object.defineProperty(input, "value", {
      configurable: true,
      enumerable: true,
      get() { return descriptor.get.call(this); },
      set(next) {
        descriptor.set.call(this, next);
        syncLabel();
      },
    });
  }

  syncLabel();
  return { sync: syncLabel, close, open };
}

function asClassDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value.toDate === "function") {
    const date = value.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
  }
  if (typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value.seconds === "number") {
    const date = new Date(value.seconds * 1000);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function shiftJstKey(key, days) {
  const ms = new Date(`${key}T12:00:00+09:00`).getTime() + days * 86400000;
  return jstKey(new Date(ms));
}

function mondayKey(key) {
  const parts = jstParts(new Date(`${key}T12:00:00+09:00`));
  const index = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[parts.weekday] ?? 0;
  const offset = index === 0 ? 6 : index - 1;
  return shiftJstKey(key, -offset);
}

function mapAssignableClass(id, data = {}) {
  return {
    id,
    title: data.title || "クラス",
    teacherId: data.teacherId || "",
    teacherName: data.teacherName || "",
    startsAt: asClassDate(data.startsAt),
    endsAt: asClassDate(data.endsAt),
    status: data.status || "open",
    bookedCount: Number(data.bookedCount || 0),
  };
}

function labClassAt(uid, id, title, dayOffset, hour, teacherId = uid) {
  const key = shiftJstKey(jstKey(new Date()), dayOffset);
  const start = `${String(hour).padStart(2, "0")}:00`;
  const endHour = String(hour + 1).padStart(2, "0");
  return mapAssignableClass(id, {
    title,
    teacherId,
    teacherName: teacherId === uid ? "プレビュー" : "ほかの先生",
    startsAt: new Date(`${key}T${start}:00+09:00`),
    endsAt: new Date(`${key}T${endHour}:00:00+09:00`),
    status: "open",
    bookedCount: dayOffset === 0 ? 3 : 0,
  });
}

function labAssignableClasses(uid) {
  return [
    labClassAt(uid, "lab-past", "きのうのクラス", -1, 16),
    labClassAt(uid, "lab-today", "きょうのマイクラ初級", 0, 16),
    labClassAt(uid, "lab-soon", "金①マイクラ初級 (2/2)", 2, 16),
    labClassAt(uid, "lab-animals", "Let's Learn About Animals! (1/4)", 5, 10),
    labClassAt(uid, "lab-other", "水①ロブ英語初級 (4/4)", 5, 14, "other-teacher"),
    labClassAt(uid, "lab-later", "マイクラ初級金1 (5/6)", 9, 18),
  ];
}

export async function mountTeacherHomework(root, options) {
  const state = {
    pairs: [],
    questions: [],
    warnings: [],
    draftId: "",
    status: "draft",
    dirty: false,
    classes: [],
    filter: "all",
    wordKey: "",
    wordFilters: {},
    audioReady: false,
    audioBuilding: false,
    /** Content (phrases/words) checked — never cleared when voice generation fails. */
    phrasesConfirmed: false,
    /** Last bulk generate failed, stopped, or left missing clips. */
    voiceGenFailed: false,
    editor: null,
    offerNext: false,
    flowStep: "build", // build | assign | confirm
    buildPhase: "create", // create | phrases | audio (within build)
    classStudents: {},
    classScope: "mine",
    viewerRole: "",
  };
  const pickedClassIds = new Set();
  const countRequested = new Set();
  const voiceBusy = new Map();
  const audioReviewed = new Map();
  const heardLines = new Set();
  const lineBusy = new Set();
  /** Display-line cacheKey → speak-as override (Chirp reads this; students still see display text). */
  const voiceReadings = new Map();
  /** Lines waiting for a forced remake after (or instead of) the active bulk generate. */
  const regenQueue = new Map();
  let regenDrainPromise = null;
  let regenDrainStartedAt = 0;
  /** One-word Chirp remake is ~1–3s; treat longer silent drains as stuck. */
  const REMAKE_STUCK_MS = 20000;
  const retryNeedsRecheck = new Set();
  const lineKey = (text) => cacheKey(text);
  const normalizeSpeakAs = (value) => String(value || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 160);
  const getSpeakAs = (line) => voiceReadings.get(lineKey(line)) || "";
  const setSpeakAs = (line, value) => {
    const key = lineKey(line);
    const spoken = normalizeSpeakAs(value);
    // Keep what the teacher typed, including a reading that matches the word.
    // Clearing it here made the 読み方 field go blank on every regenerate.
    if (!spoken) voiceReadings.delete(key);
    else voiceReadings.set(key, spoken);
  };
  /** Build { [displayText]: speakAs } for the given lines (omit empty). */
  const readingsPayload = (lines = []) => {
    const out = {};
    (lines || []).forEach((line) => {
      const spoken = getSpeakAs(line);
      if (spoken) out[String(line || "").trim()] = spoken;
    });
    return out;
  };
  const speakAsFieldHtml = (line, { disabled = false } = {}) => {
    const encoded = encodeURIComponent(line);
    const spoken = getSpeakAs(line);
    return `<label class="hw-audio-line-reading">
      <span class="hw-audio-line-reading-label">読み方</span>
      <input type="text" class="hw-audio-line-reading-input" data-act="speak-as" data-line="${encoded}" value="${escapeHtml(spoken)}" placeholder="例: ぎょーざ / tuh-may-toe" maxlength="160" autocomplete="off" spellcheck="false" ${disabled ? "disabled" : ""} />
    </label>`;
  };
  const markLinesHeard = (lines = []) => {
    lines.forEach((line) => {
      const text = String(line || "").trim();
      if (text) heardLines.add(lineKey(text));
    });
  };
  const acceptReusableRetryLines = () => {};
  const allLinesHeard = (lines = []) => (
    lines.length > 0 && lines.every((line) => heardLines.has(lineKey(line)))
  );
  const editorDirty = () => {
    if (!state.editor) return false;
    const question = state.questions[state.editor.index];
    if (!question) return Boolean(state.editor.dirty);
    if (question.type !== "sentence") return Boolean(state.editor.dirty);
    return state.editor.promptJa !== (question.promptJa || "")
      || state.editor.sentence !== (question.display || "")
      || Boolean(state.editor.dirty);
  };
  root.replaceChildren();
  const studio = document.createElement("div");
  const stage = document.createElement("div");
  stage.className = "hw-play-stage";
  stage.hidden = true;
  root.append(studio, stage);

  studio.className = "hw-studio hw-switch-shell td-app hw-wizard";
  studio.innerHTML = `
    <header class="hw-page-head">
      ${options.openLibrary ? `<button type="button" class="hw-lib-back hw-lib-back-text" data-hw="library" aria-label="ライブラリに戻る"><span class="hw-lib-back-ico" aria-hidden="true">${ICON.left}</span><span>ライブラリ</span></button>` : ""}
      <div class="hw-page-head-row">
        <div class="hw-page-head-copy">
          <h2>授業の英語からつくる</h2>
        </div>
        <div class="hw-page-head-actions">
          <button type="button" class="hw-quiet hw-ico-btn hw-head-draft" id="hw-draft" disabled title="マイライブラリに保存。生徒には送られず、他の先生にも公開されません">
            <span class="hw-btn-ico" aria-hidden="true">${ICON.save}</span>下書き保存
          </button>
          <p id="hw-draft-status" class="hw-head-draft-status" hidden role="status" aria-live="polite"></p>
        </div>
      </div>
    </header>
    <nav class="hw-flow-steps" id="hw-flow-steps" aria-label="宿題づくりの手順">
      <button type="button" class="hw-flow-step is-current" data-flow-goto="build" data-build-phase="create" data-step-n="1" aria-current="step">
        <span class="hw-flow-num" aria-hidden="true"><em>1</em><span class="hw-flow-mark"></span></span>
        <span class="hw-flow-label">つくる</span>
      </button>
      <button type="button" class="hw-flow-step" data-flow-goto="build" data-build-phase="phrases" data-flow-need="questions" data-step-n="2">
        <span class="hw-flow-num" aria-hidden="true"><em>2</em><span class="hw-flow-mark"></span></span>
        <span class="hw-flow-label">文の確認</span>
      </button>
      <button type="button" class="hw-flow-step" data-flow-goto="build" data-build-phase="audio" data-flow-need="phrases" data-step-n="3">
        <span class="hw-flow-num" aria-hidden="true"><em>3</em><span class="hw-flow-mark"></span></span>
        <span class="hw-flow-label">音声の確認</span>
      </button>
      <button type="button" class="hw-flow-step" data-flow-goto="assign" data-flow-need="ready" data-step-n="4">
        <span class="hw-flow-num" aria-hidden="true"><em>4</em><span class="hw-flow-mark"></span></span>
        <span class="hw-flow-label">配信設定</span>
      </button>
      <button type="button" class="hw-flow-step" data-flow-goto="confirm" data-flow-need="ready" data-step-n="5">
        <span class="hw-flow-num" aria-hidden="true"><em>5</em><span class="hw-flow-mark"></span></span>
        <span class="hw-flow-label">送信</span>
      </button>
    </nav>
    <div class="hw-layout" id="hw-build-layout">
      <form class="hw-composer" id="hw-form">
        <section class="hw-section hw-section-basic" aria-label="宿題の設定">
          <div class="hw-fields hw-fields-basic">
            <label class="hw-field hw-field-title">宿題名
              <input id="hw-title" class="hw-title-input" type="text" maxlength="80" value="きょうのしゅくだい" placeholder="きょうのしゅくだい">
            </label>
            <div class="hw-fields-meta">
            <label class="hw-field">レベル
              <select id="hw-level">
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
              </select>
            </label>
            </div>
          </div>
          <div class="hw-type-picker" aria-labelledby="hw-sec-types">
            <div class="hw-section-head hw-type-picker-head">
              <h3 id="hw-sec-types"><span class="hw-sec-ico" aria-hidden="true">${ICON.grid}</span>問題の種類</h3>
              <p>入れる問題タイプを選びます。オフにした種類はつくられません。</p>
            </div>
            <div class="hw-type-toggles" role="group" aria-label="問題の種類">
              <label class="hw-type-toggle is-mcq">
                <span class="hw-type-toggle-copy">
                  <strong>4択</strong>
                  <small>まちがい選択肢から選ぶ</small>
                </span>
                <input type="checkbox" name="hw-type" value="multipleChoice" checked data-hw-type="multipleChoice" aria-label="4択を含める">
                <span class="hw-type-switch" aria-hidden="true"><span class="hw-type-switch-knob"></span></span>
              </label>
              <label class="hw-type-toggle is-match">
                <span class="hw-type-toggle-copy">
                  <strong>線つなぎ</strong>
                  <small>日本語と英語をつなぐ</small>
                </span>
                <input type="checkbox" name="hw-type" value="matching" checked data-hw-type="matching" aria-label="線つなぎを含める">
                <span class="hw-type-switch" aria-hidden="true"><span class="hw-type-switch-knob"></span></span>
              </label>
              <label class="hw-type-toggle is-spell">
                <span class="hw-type-toggle-copy">
                  <strong>スペリング</strong>
                  <small>文字をうめて書く</small>
                </span>
                <input type="checkbox" name="hw-type" value="spelling" checked data-hw-type="spelling" aria-label="スペリングを含める">
                <span class="hw-type-switch" aria-hidden="true"><span class="hw-type-switch-knob"></span></span>
              </label>
              <label class="hw-type-toggle is-sentence">
                <span class="hw-type-toggle-copy">
                  <strong>文づくり</strong>
                  <small>単語をならべて文にする</small>
                </span>
                <input type="checkbox" name="hw-type" value="sentence" checked data-hw-type="sentence" aria-label="文づくりを含める">
                <span class="hw-type-switch" aria-hidden="true"><span class="hw-type-switch-knob"></span></span>
              </label>
            </div>
          </div>
        </section>

        <section class="hw-section" aria-labelledby="hw-sec-lesson">
          <div class="hw-section-head">
            <h3 id="hw-sec-lesson"><span class="hw-sec-ico" aria-hidden="true">${ICON.paste}</span>授業の英語</h3>
            <p>英語の単語や文を1行ずつ入れてください。日本語と問題は下書きになります。</p>
          </div>
          <textarea id="hw-lesson-text" rows="5" placeholder="I need wood.&#10;Wait for me.&#10;Where are you?&#10;I found iron." aria-label="授業の英語"></textarea>
          <p id="hw-lesson-status" class="hw-help" hidden role="status"></p>
          <div class="hw-actions hw-actions-foot">
            <button type="button" class="hw-primary hw-ico-btn" id="hw-lesson-apply"><span class="hw-btn-ico" aria-hidden="true">${ICON.sparkle}</span>問題をつくる</button>
          </div>
        </section>

      </form>

      <aside class="hw-sidepane" aria-label="つくった問題">
        <div id="hw-warnings"></div>
        <div id="hw-side-status" class="hw-side-status" hidden role="status" aria-live="polite"></div>
        <div class="hw-tools" id="hw-tools" hidden>
          <div id="hw-voice" class="hw-voice-panel" hidden role="status" aria-live="polite">
            <div class="hw-voice-panel-head">
              <p class="hw-voice-panel-label" id="hw-voice-panel-label">音声の進捗</p>
              <button type="button" class="hw-voice-stop" id="hw-voice-stop" hidden aria-label="音声生成を停止" title="いまの音声生成だけを停止（文の確認にはもどりません）">${ICON.stop}</button>
            </div>
            <p class="hw-voice-panel-text"><span id="hw-voice-text"></span><span class="hw-voice-dots" aria-hidden="true"><span></span><span></span><span></span></span></p>
            <p class="hw-voice-panel-now" id="hw-voice-now" hidden></p>
            <p class="hw-voice-panel-note" id="hw-voice-panel-note">生成のあいだに、すでにできている音声をきいて確認できます。おかしいものは「作り直し」でキューに入れます。</p>
          </div>
        </div>
        <div id="hw-empty" class="hw-empty">
          <strong>まだ問題がありません</strong>
          <p>左の英語を入れて「問題をつくる」を押すと、ここに出ます。</p>
        </div>
        <div id="hw-review" class="hw-review" hidden>
          <div class="hw-word-bar" id="hw-word-bar" hidden>
            <div class="hw-word-bar-top">
              <div class="hw-word-bar-kinds" id="hw-word-bar-kinds">
                <p class="hw-word-bar-label">種類</p>
                <div id="hw-word-tabs" class="hw-word-tabs" role="tablist" aria-label="問題の種類"></div>
              </div>
              <button type="button" class="hw-quiet hw-preview-btn hw-ico-btn" id="hw-preview"><span class="hw-btn-ico hw-preview-ico" aria-hidden="true">${ICON.eye}</span><span class="hw-preview-label">生徒画面</span></button>
            </div>
            <div class="hw-word-subfilters">
              <p class="hw-word-bar-label" id="hw-word-filter-label">フィルタ</p>
              <div class="hw-word-filter-row">
                <div class="hw-filters" role="tablist" aria-label="問題フィルタ">
                  <button type="button" class="hw-filter is-current" data-filter="all" role="tab" aria-selected="true"><span class="hw-filter-ico" aria-hidden="true">${ICON.grid}</span>すべて</button>
                  <button type="button" class="hw-filter" data-filter="needs" role="tab" aria-selected="false"><span class="hw-filter-ico" aria-hidden="true">${ICON.clock}</span>未確認</button>
                  <button type="button" class="hw-filter" data-filter="done" role="tab" aria-selected="false"><span class="hw-filter-ico" aria-hidden="true">${ICON.check}</span>確認済</button>
                </div>
                <button type="button" class="hw-confirm-all-word" id="hw-confirm-all-word" hidden><span class="hw-btn-ico" aria-hidden="true">${ICON.checkCircle}</span>全て確認済</button>
              </div>
            </div>
          </div>
          <div id="hw-list" class="hw-list"></div>
        </div>
      </aside>
    </div>

    <section class="hw-flow-panel" id="hw-flow-assign" hidden>
      <div class="hw-assign-banner">
        <strong>配信するクラスを選択</strong>
        <p>宿題を届けるクラスと提出期日を設定しましょう。</p>
      </div>
      <div class="hw-assign-grid">
        <div class="hw-assign-pane hw-assign-pane-classes">
          <div class="hw-assign-pane-head">
            <h4>クラス一覧</h4>
            <p id="hw-class-scope-note">あなたの担当クラス · 今日以降</p>
          </div>
          <div class="hw-class-tools">
            <label class="hw-class-search">
              <span class="visually-hidden">クラスを検索</span>
              <span class="hw-class-search-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></span>
              <input id="hw-class-search" type="search" placeholder="クラス名や日付で検索" autocomplete="off" enterkeyhint="search">
            </label>
            <div class="hw-class-scope" id="hw-class-scope" hidden>
              <button type="button" data-class-scope="mine" aria-pressed="true">自分のクラス</button>
              <button type="button" data-class-scope="all" aria-pressed="false">すべてのクラス</button>
            </div>
          </div>
          <div id="hw-classes" class="hw-classes"></div>
        </div>
        <div class="hw-assign-pane hw-assign-pane-summary">
          <section class="hw-assign-summary-card">
            <div class="hw-assign-pane-head">
              <h4>提出期日</h4>
            </div>
            <label class="hw-field hw-assign-due">
              <span class="visually-hidden">期日</span>
              <input id="hw-due" type="date" autocomplete="off">
            </label>
            <p class="hw-assign-due-hint">提出期日の設定は任意です</p>
          </section>
          <section class="hw-assign-summary-card">
            <div class="hw-assign-pane-head hw-assign-students-head">
              <h4>配信先</h4>
              <p id="hw-students-summary" hidden>クラスを選ぶと表示</p>
            </div>
            <div id="hw-assign-pills" class="hw-assign-pills" hidden></div>
            <div id="hw-class-students" class="hw-assign-students">
              <p class="hw-assign-students-empty">クラスを選ぶと配信先が出ます。</p>
            </div>
          </section>
          <section class="hw-assign-summary-card hw-options-section" aria-labelledby="hw-sec-options">
            <div class="hw-assign-pane-head">
              <h4 id="hw-sec-options">公開</h4>
            </div>
            <label class="hw-option-card" for="hw-published">
              <span class="hw-option-row">
                <input id="hw-published" type="checkbox" checked>
                <span class="hw-option-text">他の先生にも公開（完成して送信するときだけ）</span>
              </span>
            </label>
          </section>
        </div>
      </div>
      <p id="hw-assign-status" class="hw-flow-status" hidden role="status" aria-live="polite"></p>
      <div class="hw-actions hw-actions-foot hw-actions-foot-inline" hidden>
        <button type="button" class="hw-quiet hw-ico-btn" data-flow="back-build"><span class="hw-btn-ico" aria-hidden="true">${ICON.left}</span>戻る</button>
        <button type="button" class="hw-primary" id="hw-goto-confirm">確認画面へ</button>
      </div>
    </section>

    <section class="hw-flow-panel" id="hw-flow-confirm" hidden>
      <div class="hw-section-head hw-confirm-head">
        <h3>内容を確認して送信</h3>
        <p class="hw-section-hint">宿題の内容と配信先を確認しましょう。</p>
      </div>
      <div id="hw-confirm-summary" class="hw-confirm-summary"></div>
      <p id="hw-confirm-status" class="hw-flow-status" hidden role="status" aria-live="polite"></p>
      <div class="hw-actions hw-actions-foot hw-actions-foot-inline" hidden>
        <button type="button" class="hw-quiet hw-ico-btn" data-flow="back-assign"><span class="hw-btn-ico" aria-hidden="true">${ICON.left}</span>戻る</button>
        <button type="button" class="hw-primary hw-ico-btn" id="hw-assign"><span class="hw-btn-ico" aria-hidden="true">${ICON.send}</span>クラスに出す</button>
      </div>
    </section>
    <footer class="hw-wizard-foot" id="hw-wizard-foot">
      <p class="hw-wizard-foot-step" id="hw-wizard-foot-label">ステップ 1 / 5</p>
      <div class="hw-wizard-foot-actions">
        <button type="button" class="hw-quiet hw-ico-btn" id="hw-foot-back" hidden><span class="hw-btn-ico" aria-hidden="true">${ICON.left}</span>戻る</button>
        <button type="button" class="hw-primary hw-ico-btn" id="hw-foot-next">次へ</button>
      </div>
    </footer>
    <div class="hw-drawer" id="hw-drawer" hidden>
      <button type="button" class="hw-drawer-backdrop" data-drawer="cancel" aria-label="編集を閉じる"></button>
      <div class="hw-drawer-panel" role="dialog" aria-modal="true" aria-labelledby="hw-drawer-title">
        <div class="hw-drawer-head">
          <div class="hw-drawer-head-copy">
            <p class="hw-drawer-kicker" id="hw-drawer-kicker">問題を編集</p>
            <h3 id="hw-drawer-title">編集・確認</h3>
            <p class="hw-drawer-sub" id="hw-drawer-sub">内容を確認して、宿題を完成させよう！</p>
          </div>
          <button type="button" class="hw-drawer-close" data-drawer="cancel" aria-label="閉じる">${ICON.close}</button>
        </div>
        <div class="hw-drawer-body" id="hw-drawer-body"></div>
        <footer class="hw-drawer-foot">
          <p class="hw-drawer-block" id="hw-drawer-block" hidden></p>
          <div class="hw-drawer-foot-row">
            <div class="hw-drawer-foot-sec">
              <button type="button" class="hw-drawer-skip" data-drawer="prev" id="hw-drawer-prev" aria-label="前の問題へ" title="前の問題へ">${ICON.left}</button>
              <button type="button" class="hw-drawer-skip" data-drawer="next" id="hw-drawer-skip" aria-label="次の確認へ" title="次の確認へ">${ICON.right}</button>
            </div>
            <div class="hw-drawer-foot-main">
              <button type="button" class="hw-drawer-save" data-drawer="save" id="hw-drawer-save" title="編集内容を保存"><span class="hw-drawer-save-ico" aria-hidden="true">${ICON.save}</span><span class="hw-drawer-save-label">保存</span></button>
              <button type="button" class="hw-drawer-confirm" data-drawer="confirm" id="hw-drawer-confirm"><span class="hw-drawer-confirm-ico" aria-hidden="true"></span><span class="hw-drawer-confirm-label">音声を確認</span></button>
            </div>
          </div>
        </footer>
      </div>
    </div>
    `;

  studio.querySelector("#hw-form").addEventListener("submit", (event) => event.preventDefault());
  const sideStatus = studio.querySelector("#hw-side-status");
  const reviewEl = studio.querySelector("#hw-review");
  const listEl = studio.querySelector("#hw-list");
  const warningsEl = studio.querySelector("#hw-warnings");
  const tools = studio.querySelector("#hw-tools");
  const preview = studio.querySelector("#hw-preview");
  const voiceNote = studio.querySelector("#hw-voice");
  const voiceNoteText = studio.querySelector("#hw-voice-text");
  const voiceNoteNow = studio.querySelector("#hw-voice-now");
  const voiceStopBtn = studio.querySelector("#hw-voice-stop");
  let voiceAbort = null;
  let voiceStopRequested = false;
  const drawer = studio.querySelector("#hw-drawer");
  const drawerBody = studio.querySelector("#hw-drawer-body");
  const drawerPanel = studio.querySelector(".hw-drawer-panel");
  let voicePlaying = false;
  let voicePlayToken = 0;
  const previewLabel = "生徒画面";
  const lineFromButton = (el) => {
    const encoded = el?.closest("[data-line]")?.dataset.line;
    if (!encoded) return "";
    try {
      return decodeURIComponent(encoded);
    } catch {
      return "";
    }
  };
  const voicePanelLabel = studio.querySelector("#hw-voice-panel-label");
  const voicePanelNote = studio.querySelector("#hw-voice-panel-note");
  const setVoiceWait = (message, kind = "", currentLines = []) => {
    const waiting = Boolean(message);
    const busy = kind === "busy" || (waiting && !kind);
    const active = (Array.isArray(currentLines) ? currentLines : [currentLines])
      .map((line) => String(line || "").trim())
      .filter(Boolean);
    preview.disabled = kind === "busy" || message.includes("つくり");
    const previewLabelEl = preview.querySelector(".hw-preview-label");
    const previewIco = preview.querySelector(".hw-preview-ico");
    // Status already lives in the voice panel above — keep this button labeled 生徒画面.
    if (previewLabelEl) previewLabelEl.textContent = previewLabel;
    else preview.textContent = previewLabel;
    if (previewIco) previewIco.hidden = false;
    preview.setAttribute("aria-busy", preview.disabled ? "true" : "false");
    preview.title = preview.disabled ? "音声の準備が終わるまでお待ちください" : "";
    if (!voiceNote || !voiceNoteText) return;
    voiceNote.hidden = !waiting;
    voiceNote.classList.toggle("is-busy", busy);
    voiceNote.classList.toggle("is-ok", kind === "ok");
    voiceNote.classList.toggle("is-bad", kind === "bad");
    voiceNoteText.textContent = message || "";
    if (voicePanelLabel) {
      voicePanelLabel.textContent = kind === "bad"
        ? "音声生成に失敗"
        : (kind === "ok" ? "音声の準備完了" : "音声の進捗");
    }
    if (voicePanelNote) {
      // Keep the panel to a single status line — no extra coaching copy.
      voicePanelNote.hidden = true;
      voicePanelNote.textContent = "";
    }
    if (voiceStopBtn) {
      const showStop = waiting && busy && state.audioBuilding && !voiceStopRequested;
      voiceStopBtn.hidden = !showStop;
      voiceStopBtn.disabled = voiceStopRequested;
    }
    if (voiceNoteNow) {
      if (waiting && active.length) {
        voiceNoteNow.hidden = false;
        voiceNoteNow.textContent = active.length === 1
          ? `いまつくっている音声：${active[0]}`
          : `いまつくっている音声：${active.join(" ／ ")}`;
      } else {
        voiceNoteNow.hidden = true;
        voiceNoteNow.textContent = "";
      }
    }
  };

  const enterAudioPhase = () => {
    state.phrasesConfirmed = true;
    state.audioReady = true;
    state.buildPhase = "audio";
    if (state.filter === "all") state.filter = "needs";
  };

  /** Keep the main voice panel in sync with remake queue / missing clips (not only bulk generate). */
  const paintVoicePanelIdle = () => {
    if (state.audioBuilding) return;
    if (remakeLooksStuck()) {
      clearRemakeLocks("idle watchdog", { abortVoice: true });
    }
    pruneRegenQueueIfReady();
    // Orphan queue with no active drain → either restart or drop.
    if (regenQueue.size && !regenDrainPromise && !state.audioBuilding) {
      console.warn("[homework studio] orphan remake queue on idle", [...regenQueue.keys()]);
      drainRegenQueue();
      return;
    }
    // Stale busy flags (hung remake / interrupted drain) used to leave the panel
    // spinning on "作り直しています…" forever even after prepare finished.
    if (lineBusy.size && !regenDrainPromise && !regenQueue.size) {
      console.warn("[homework studio] clearing stale lineBusy", [...lineBusy]);
      lineBusy.clear();
    }
    if (regenQueue.size || (lineBusy.size && regenDrainPromise)) {
      const fromQueue = [...regenQueue.values()].map((item) => item.text).filter(Boolean);
      const unique = [...new Set(fromQueue)].slice(0, 3);
      const label = unique.length ? `「${unique.join("」「")}」` : "音声";
      setVoiceWait(`${label} を作り直しています…`, "busy", unique);
      setStatus("", "");
      return;
    }
    if (!state.audioReady && !state.phrasesConfirmed) {
      setVoiceWait("", "");
      return;
    }
    const missing = missingVoiceLines().length;
    // Local clips are what teachers hear — don't keep a sticky "failed" flag
    // after every line is playable (remote sync hiccups used to do that).
    if (!missing && !hasVisibleMissingVoice()) state.voiceGenFailed = false;
    // Never show the green "complete" state while anything is still missing locally.
    if (missing || hasVisibleMissingVoice()) {
      state.voiceGenFailed = true;
      setVoiceWait(
        missing
          ? `音声をつくれませんでした（残り ${missing} 件）。`
          : "音声をつくれませんでした。",
        "bad",
      );
      setStatus("", "");
      return;
    }
    setVoiceWait("音声の準備ができました。", "ok");
    setStatus("", "");
  };

  const requestVoiceStop = () => {
    if (!state.audioBuilding || voiceStopRequested) return;
    voiceStopRequested = true;
    if (voiceStopBtn) {
      voiceStopBtn.disabled = true;
      voiceStopBtn.hidden = false;
    }
    setVoiceWait("音声生成を停止しています…", "busy");
    try { voiceAbort?.abort(); } catch { /* ignore */ }
    disconnectHomeworkVoiceSessions();
    stopPrompt();
  };
  voiceStopBtn?.addEventListener("click", (event) => {
    event.preventDefault();
    requestVoiceStop();
  });
  const speakLinesFor = (question, draft) => {
    const lines = [];
    const push = (value) => {
      const text = String(value || "").trim();
      if (text) lines.push(text);
    };
    if (draft && question?.type === "sentence") {
      push(draft.promptJa);
      pushSentencePieces(lines, question, draft.sentence);
      return [...new Set(lines)];
    }
    if (draft && question?.type === "multipleChoice") {
      push(draft.promptJa);
      (draft.choices || []).forEach(push);
      push(draft.answer);
      return [...new Set(lines)];
    }
    if (draft && question?.type === "spelling") {
      push(draft.promptJa);
      push(draft.answer);
      return [...new Set(lines)];
    }
    if (draft && question?.type === "matching") {
      push(draft.promptJa);
      (draft.pairs || []).forEach((pair) => {
        push(pair.ja);
        push(pair.en);
      });
      return [...new Set(lines)];
    }
    push(question?.speak?.prompt?.text);
    push(question?.promptJa);
    push(question?.promptEn);
    (question?.choices || []).forEach(push);
    (question?.left || []).forEach((item) => push(item?.text));
    (question?.right || []).forEach((item) => push(item?.text));
    (question?.tiles || []).forEach(push);
    if (question?.type === "sentence") pushSentencePieces(lines, question, question?.display || "");
    else if (Array.isArray(question?.answer)) push(question.answer.join(" "));
    else push(question?.answer);
    push(question?.display);
    return [...new Set(lines)];
  };
  const sentenceTokens = (text) => String(text || "")
    .trim()
    .replace(/[.!?。！？]+$/g, "")
    .split(/\s+/)
    .filter(Boolean);
  const pushSentencePieces = (bucket, question, sentenceText) => {
    const sentence = String(sentenceText || "").trim();
    const saved = String(
      Array.isArray(question?.answer) ? question.answer.join(" ") : (question?.display || "")
    ).trim();
    const tokens = sentenceTokens(sentence || saved);
    tokens.forEach((token) => bucket.push(token));
    const sameSentence = !sentence || !saved || sentenceTokens(sentence).join(" ") === sentenceTokens(saved).join(" ");
    if (sameSentence) {
      (question?.tiles || []).forEach((tile) => {
        const text = String(tile || "").trim();
        if (text) bucket.push(text);
      });
    }
    if (tokens.length > 1) bucket.push(tokens.join(" "));
  };
  const audioLineRole = (line, question, draft) => {
    if (question?.type !== "sentence") return "";
    const ja = String(draft?.promptJa ?? question?.promptJa ?? "").trim();
    const sentence = sentenceTokens(draft?.sentence ?? question?.display ?? "").join(" ");
    if (ja && line === ja) return "問題文";
    if (sentence && line === sentence) return "文";
    return "単語";
  };
  const voiceKeyFor = (question, draft) => speakLinesFor(question, draft).join("\n");
  const syncReviewedFromHeard = (question, draft) => {
    const lines = speakLinesFor(question, draft);
    if (!lines.length) return;
    if (allLinesHeard(lines) && lines.every((line) => hasHomeworkVoice(line))) {
      audioReviewed.set(question.id, voiceKeyFor(question, draft));
    }
  };
  const voiceStateFor = (question, draft) => {
    if (!state.audioReady) return "locked";
    const id = question?.id;
    if (voiceBusy.get(id) === "error") return "error";
    if (voiceBusy.get(id) === "busy") return "busy";
    const lines = speakLinesFor(question, draft);
    if (!lines.length) return "missing";
    if (!lines.every((line) => hasHomeworkVoice(line))) return "missing";
    syncReviewedFromHeard(question, draft);
    if (audioReviewed.get(id) === voiceKeyFor(question, draft)) return "ready";
    if (allLinesHeard(lines)) return "ready";
    return "stale";
  };
  const sentenceTotals = () => {
    const total = state.questions.length;
    const confirmed = state.questions.filter((question) => question.approved).length;
    return { total, confirmed, pending: total - confirmed };
  };
  const retryLinesPending = () => false;
  const firstPendingIndex = (from = 0) => {
    for (let index = from; index < state.questions.length; index += 1) {
      if (needsConfirm(state.questions[index])) return index;
    }
    for (let index = 0; index < from; index += 1) {
      if (needsConfirm(state.questions[index])) return index;
    }
    return -1;
  };
  // Questions the teacher actually left, newest last. Previous returns here
  // even after that question is confirmed. Next still jumps to the next unconfirmed.
  const drawerBack = [];
  const pushDrawerBack = (fromIndex) => {
    const id = state.questions[fromIndex]?.id;
    if (!id || drawerBack[drawerBack.length - 1] === id) return;
    drawerBack.push(id);
  };
  const drawerBackIndex = () => {
    const currentId = state.questions[state.editor?.index]?.id;
    for (let i = drawerBack.length - 1; i >= 0; i -= 1) {
      const id = drawerBack[i];
      if (id === currentId) continue;
      const index = state.questions.findIndex((question) => question.id === id);
      if (index >= 0) return index;
    }
    return -1;
  };
  const popDrawerBack = () => {
    const currentId = state.questions[state.editor?.index]?.id;
    while (drawerBack.length) {
      const id = drawerBack.pop();
      if (id === currentId) continue;
      const index = state.questions.findIndex((question) => question.id === id);
      if (index >= 0) return index;
    }
    return -1;
  };
  const lessonText = studio.querySelector("#hw-lesson-text");
  const lessonStatus = studio.querySelector("#hw-lesson-status");
  const lessonApply = studio.querySelector("#hw-lesson-apply");
  let lessonBusy = false;
  const setLessonStatus = (message) => {
    if (!lessonStatus) return;
    lessonStatus.hidden = !message;
    lessonStatus.textContent = message || "";
  };
  const adoptBuiltQuestions = (questions, pairs, warnings) => {
    state.pairs = pairs;
    state.questions = questions.map((question) => ({
      ...question,
      approved: false,
      source: question.source || "lesson",
      review: question.review !== false,
    }));
    state.warnings = warnings;
    state.status = "draft";
    state.dirty = true;
    state.offerNext = false;
    state.audioReady = false;
    state.audioBuilding = false;
    state.phrasesConfirmed = false;
    state.voiceGenFailed = false;
    state.buildPhase = "phrases";
    state.flowStep = "build";
    state.filter = "all";
    state.wordKey = "";
    state.wordFilters = {};
    audioReviewed.clear();
    heardLines.clear();
    retryNeedsRecheck.clear();
    lineBusy.clear();
    regenQueue.clear();
    voiceBusy.clear();
    voiceReadings.clear();
    setVoiceWait("", "");
    if (state.editor) closeEditor(true);
    paintQuestions();
  };
  studio.querySelectorAll("[data-hw-type]").forEach((input) => {
    input.addEventListener("change", () => {
      const enabled = Object.values(selectedTypes()).some(Boolean);
      if (!enabled) {
        input.checked = true;
        setLessonStatus("問題の種類は1つ以上オンにしてください。");
        return;
      }
      setLessonStatus("");
      scheduleStudioResume();
    });
  });

  lessonApply.addEventListener("click", async () => {
    if (lessonBusy) return;
    const text = lessonText.value;
    const types = selectedTypes();
    if (!Object.values(types).some(Boolean)) {
      setLessonStatus("問題の種類は1つ以上オンにしてください。");
      return;
    }
    if (!/[A-Za-z]/.test(text)) {
      setLessonStatus("英語を入力してください。");
      return;
    }
    if (options.lab || !options.callFunction) {
      setLessonStatus("プレビューでは授業の英語から作れません。");
      return;
    }
    if (state.questions.length) {
      const ok = await confirmAction({
        title: "問題を作り直しますか？",
        message: "いまの問題は、入力した英語から作り直した問題に置き換わります。",
        confirmLabel: "作り直す",
        cancelLabel: "やめる",
        danger: true,
      });
      if (!ok) return;
    }
    lessonBusy = true;
    lessonApply.disabled = true;
    setLessonStatus("日本語をつくっています…");
    try {
      const preview = await options.callFunction("draftLessonHomework", { text, stage: "translate", types });
      const translations = Array.isArray(preview.translations) ? preview.translations : [];
      if (!translations.length) throw new Error("日本語を作れませんでした。");
      lessonApply.disabled = false;
      const confirmed = await confirmTranslations(translations);
      if (!confirmed) {
        setLessonStatus("日本語の確認をやめました。");
        return;
      }
      lessonApply.disabled = true;
      setLessonStatus("問題をつくっています…");
      try {
        const result = await options.callFunction("draftLessonHomework", {
          stage: "questions",
          lines: confirmed.lines,
          types,
        });
        const questions = result.questions || [];
        if (!questions.length) throw new Error("問題がつくれませんでした。");
        adoptBuiltQuestions(questions, result.vocab || [], result.warnings || []);
        const note = (result.warnings || []).filter(Boolean).join(" ");
        setLessonStatus("");
        setStatus("ok", note
          ? `${questions.length}問作成しました。${note}`
          : `${questions.length}問作成しました。問題文と答えを確認し、「文の確認完了」を押してください。`);
      } finally {
        confirmed.done?.();
      }
    } catch (error) {
      console.error("[homework-studio] lesson draft failed", error);
      setLessonStatus(error?.message || "問題を作れませんでした。もう一度お試しください。");
    } finally {
      lessonBusy = false;
      lessonApply.disabled = false;
    }
  });
  studio.querySelector('[data-hw="library"]')?.addEventListener("click", async () => {
    if (state.editor) commitDrawerEdits({ quiet: true });
    if (state.questions.length && state.status !== "assigned") {
      setDraftHeadStatus("", "下書きを保存しています…");
      try {
        await persistDraftQuietly({ silent: true });
      } catch (error) {
        if (!await confirmAction({
          title: "下書きを保存できませんでした",
          message: "ライブラリに戻りますか？編集中の内容は端末に残っていない場合があります。",
          confirmLabel: "もどる",
          cancelLabel: "とどまる",
          danger: true,
        })) return;
      }
    }
    state.dirty = false;
    options.openLibrary?.({
      tab: "draft",
      notice: state.questions.length
        ? "下書きを保存しました（非公開・未配信）"
        : "",
    });
  });
  const missingVoiceLines = () => {
    // Same set the generator builds — avoid false positives from draft-only variants.
    const lines = [...linesForQuestions(state.questions)];
    const seen = new Set();
    return lines.filter((line) => {
      const text = String(line || "").trim();
      if (!text) return false;
      const key = lineKey(text);
      if (seen.has(key)) return false;
      seen.add(key);
      return !hasHomeworkVoice(text);
    });
  };

  /** True only when the teacher UI itself would show a missing/error clip. */
  const hasVisibleMissingVoice = () => state.questions.some((question) => {
    const voice = voiceStateFor(question);
    return voice === "missing" || voice === "error";
  });

  const refreshVoiceReviewUi = () => {
    paintQuestions();
    if (state.editor && !voicePlaying) paintDrawer();
    if (!state.audioBuilding && !regenDrainPromise) paintVoicePanelIdle();
  };

  const clearRemakeLocks = (reason = "", { keepQueue = false, abortVoice = false } = {}) => {
    if (reason) console.warn("[homework studio] clear remake locks", reason, {
      lineBusy: [...lineBusy],
      queued: [...regenQueue.keys()],
      drainAgeMs: regenDrainStartedAt ? Date.now() - regenDrainStartedAt : 0,
      keepQueue,
      abortVoice,
    });
    // Only abort in-flight TTS when the remake itself is wedged — never while
    // clearing stale UI after a successful bulk generate filled the clip.
    if (abortVoice) disconnectHomeworkVoiceSessions();
    lineBusy.clear();
    if (!keepQueue) regenQueue.clear();
    regenDrainPromise = null;
    regenDrainStartedAt = 0;
  };

  const remakeLooksStuck = () => Boolean(
    regenDrainPromise
    && regenDrainStartedAt
    && (Date.now() - regenDrainStartedAt > REMAKE_STUCK_MS),
  );

  /** Drop remake-queue entries that already have fresh audio (e.g. bulk generate filled them). */
  const pruneRegenQueueIfReady = () => {
    let pruned = 0;
    for (const [key, item] of [...regenQueue.entries()]) {
      // A missing line filled by the bulk job can leave the queue.
      // A teacher remake of an existing word must stay queued until it is rebuilt.
      if (!item.creating || !hasHomeworkVoice(item.text)) continue;
      regenQueue.delete(key);
      lineBusy.delete(key);
      pruned += 1;
    }
    if (pruned) {
      console.info("[homework studio] pruned remake queue (audio ready)", { pruned, left: regenQueue.size });
    }
  };

  /**
   * Queue a forced remake. While bulk audio is building, clips stay playable until
   * queued — then they wait and regenerate after (or as soon as) the batch finishes.
   *
   * One word remake should finish in ~1–3s (Chirp). If the panel spins longer,
   * a hung drain lock was almost always the cause.
   */
  const enqueueVoiceRegen = async (lines, { question = null } = {}) => {
    const targets = [...new Map(
      (lines || [])
        .map((line) => String(line || "").trim())
        .filter(Boolean)
        .map((line) => [lineKey(line), line]),
    ).values()];
    if (!targets.length) {
      setStatus("bad", "作り直す音声がありません。");
      return false;
    }
    if (!state.phrasesConfirmed || (!state.audioReady && !state.audioBuilding)) {
      setStatus("bad", "先に「音声をつくる」を押してください。");
      return false;
    }
    if (remakeLooksStuck()) clearRemakeLocks("stuck before enqueue", { abortVoice: true });

    const accepted = [];
    targets.forEach((line) => {
      const key = lineKey(line);
      if (regenQueue.has(key)) return;
      // If a previous remake left this key busy forever, free it and re-queue.
      if (lineBusy.has(key) && remakeLooksStuck()) {
        lineBusy.delete(key);
      }
      if (lineBusy.has(key)) return;
      const creating = !hasHomeworkVoice(line);
      regenQueue.set(key, { text: line, creating });
      heardLines.delete(key);
      accepted.push({ text: line, creating });
    });
    if (!accepted.length) {
      // Already queued / busy. If nothing is draining, the queue is orphaned —
      // that left the drawer stuck on 「作り直し待ち…」 after TTS finished elsewhere.
      if (regenDrainPromise && !remakeLooksStuck()) return true;
      // Still waiting behind an in-flight bulk generate — keep the queue, do not abort TTS.
      if (state.audioBuilding && regenQueue.size) return true;
      if (regenQueue.size && !state.audioBuilding) {
        console.warn("[homework studio] restart orphan remake queue", [...regenQueue.keys()]);
        return drainRegenQueue();
      }
      clearRemakeLocks("enqueue with no accepted targets");
      paintVoicePanelIdle();
      return false;
    }

    stopPrompt();
    voicePlaying = false;
    if (question) {
      audioReviewed.delete(question.id);
      if (question.approved) {
        const index = state.questions.findIndex((item) => item.id === question.id);
        if (index >= 0) {
          state.questions[index] = { ...question, approved: false, review: true };
        }
      }
    }
    accepted.forEach(({ text }) => {
    });
    const queuedBehindBuild = state.audioBuilding;
    const phrases = accepted.map((item) => item.text);
    const label = phrases.length === 1 ? `「${phrases[0]}」` : `「${phrases.slice(0, 3).join("」「")}」`;
    setStatus("", "");
    setVoiceWait(
      queuedBehindBuild
        ? `${label} を作り直し待ち…`
        : `${label} を作り直しています…`,
      "busy",
      phrases,
    );
    refreshVoiceReviewUi();
    if (!queuedBehindBuild) await drainRegenQueue();
    return true;
  };

  const drainRegenQueue = () => {
    if (state.audioBuilding) return Promise.resolve();
    pruneRegenQueueIfReady();
    if (!regenQueue.size) {
      if (!regenDrainPromise) {
        lineBusy.clear();
        paintVoicePanelIdle();
      }
      return Promise.resolve();
    }
    if (regenDrainPromise) {
      if (!remakeLooksStuck()) return regenDrainPromise;
      clearRemakeLocks("stuck drain restarted", { abortVoice: true, keepQueue: true });
    }
    regenDrainStartedAt = Date.now();
    regenDrainPromise = (async () => {
      try {
        while (regenQueue.size && !state.audioBuilding) {
          pruneRegenQueueIfReady();
          if (!regenQueue.size) break;
          const batch = [...regenQueue.entries()];
          regenQueue.clear();
          // Skip lines bulk generate already refilled after forget.
          const pending = batch.filter(([, item]) => !item.creating || !hasHomeworkVoice(item.text));
          pending.forEach(([key]) => lineBusy.add(key));
          const targets = pending.map(([, item]) => item.text);
          const targetKeys = pending.map(([key]) => key);
          if (!targets.length) {
            console.info("[homework studio] remake skipped (already ready)", {
              keys: batch.map(([key]) => key),
            });
            continue;
          }
          const busyLine = targets.length === 1
            ? `「${targets[0]}」を作り直しています…`
            : `「${targets.slice(0, 3).join("」「")}」を作り直しています…`;
          setStatus("", "");
          setVoiceWait(busyLine, "busy", targets);
          refreshVoiceReviewUi();
          try {
            console.info("[homework studio] remake start", { targets });
            const voice = await prepareHomeworkVoice(targets, {
              db: options.db,
              force: true,
              readings: readingsPayload(targets),
              onProgress: (_done, _total, info = {}) => {
                if (info.making > 0) {
                  const now = (info.currentLines || []).filter(Boolean);
                  const label = now.length
                    ? `「${now.join("」「")}」`
                    : (info.currentLine ? `「${info.currentLine}」` : "音声");
                  setVoiceWait(`${label} を作り直しています…`, "busy", now.length ? now : targets);
                }
              },
            });
            console.info("[homework studio] remake done", {
              targets,
              made: (voice.total || 0) - (voice.failed?.length || 0),
              failed: voice.failed || [],
              ms: Date.now() - regenDrainStartedAt,
            });
            targetKeys.forEach((key, index) => {
              if ((voice.failed || []).includes(targets[index])) return;
              heardLines.delete(key);
              regenQueue.delete(key);
            });
            if (voice.failed.length) {
              state.voiceGenFailed = true;
              setVoiceWait(
                targets.length === 1
                  ? `「${targets[0]}」の音声をつくれませんでした。`
                  : `音声をつくれませんでした（失敗 ${voice.failed.length}件）。`,
                "bad",
                targets,
              );
            } else {
              if (!missingVoiceLines().length) state.voiceGenFailed = false;
              setVoiceWait(
                targets.length === 1
                  ? `「${targets[0]}」の音声を作り直しました。`
                  : `${targets.length}件の音声を作り直しました。`,
                "ok",
              );
            }
          } catch (error) {
            console.warn("[homework studio] remake error", targets, error);
            state.voiceGenFailed = true;
            setVoiceWait(
              targets.length === 1
                ? `「${targets[0]}」の音声をつくれませんでした。`
                : "音声をつくれませんでした。",
              "bad",
            );
          } finally {
            targetKeys.forEach((key, index) => {
              lineBusy.delete(key);
              if (hasHomeworkVoice(targets[index] || "")) regenQueue.delete(key);
            });
            pruneRegenQueueIfReady();
            refreshVoiceReviewUi();
          }
        }
      } finally {
        regenDrainPromise = null;
        regenDrainStartedAt = 0;
        pruneRegenQueueIfReady();
        if (regenQueue.size && !state.audioBuilding) await drainRegenQueue();
        else if (!state.audioBuilding) {
          lineBusy.clear();
          paintVoicePanelIdle();
          if (state.editor && !voicePlaying) paintDrawer();
          paintQuestions();
        }
      }
    })();
    return regenDrainPromise;
  };

  const confirmTexts = () => {
    if (!state.questions.length) {
      setStatus("bad", "先に英語を入れて「問題をつくる」を押してください。");
      return;
    }
    state.phrasesConfirmed = true;
    state.audioReady = false;
    state.audioBuilding = false;
    state.buildPhase = "audio";
    state.flowStep = "build";
    paintQuestions();
    setStatus("ok", "文を確認しました。下の「音声をつくる」を押すまで音声は作りません。");
  };

  const makeAllVoice = async ({ force = false } = {}) => {
    if (!state.questions.length) {
      setStatus("bad", "先に英語を入れて「問題をつくる」を押してください。");
      return;
    }
    if (!state.phrasesConfirmed) {
      setStatus("bad", "先に問題文と答えを確認してください。");
      return;
    }
    if (state.audioBuilding) return;
    // Don't start a bulk pass while a remake is in flight — that race left the
    // panel stuck on "作り直しています…" after a no-op cached prepare.
    if (regenDrainPromise || lineBusy.size) {
      setStatus("", "作り直しが終わるまでお待ちください。");
      return;
    }
    const lines = [...linesForQuestions(state.questions)];
    if (!lines.length) {
      setStatus("bad", "音声にする文がありません。");
      return;
    }
    const waitLine = (done, total, info = {}) => {
      if (info.reused || (info.making === 0 && done >= total)) {
        return `音声の準備ができました（${info.cached || total}件）。`;
      }
      if (info.making > 0) {
        const now = (info.currentLines || []).filter(Boolean);
        if (now.length) return `「${now.join("」「")}」を作成しています…`;
        return `音声を作成しています ${info.makingDone || 0} / ${info.making}…`;
      }
      return `音声を準備しています ${done} / ${total}…`;
    };
    const refreshVoiceUi = () => {
      paintQuestions();
      // Don't rebuild the open drawer while a clip is playing — that would cut off listening.
      if (state.editor && !voicePlaying) paintDrawer();
    };
    tools.hidden = false;
    // Enter audio phase immediately so failures never bounce back to phrase-check.
    enterAudioPhase();
    state.voiceGenFailed = false;
    state.audioBuilding = true;
    voiceStopRequested = false;
    voiceAbort = new AbortController();
    const signal = voiceAbort.signal;
    setStatus("", "");
    setVoiceWait("保存済みの音声を読み込んでいます…", "busy");
    refreshVoiceUi();
    let stopped = false;
    try {
      // Unlock cached clips first so teachers can listen while the rest generate.
      if (!force) {
        await hydrateHomeworkVoice(lines, options.db);
        if (signal.aborted) throw Object.assign(new Error("音声生成を停止しました。"), { name: "AbortError" });
        acceptReusableRetryLines();
      } else {
        // Full remake includes retry lines — they need a fresh listen-check.
      }
      refreshVoiceUi();
      setVoiceWait("新しい音声を作成し、既存の音声を表示しています…", "busy");
      const voice = await prepareHomeworkVoice(lines, {
        db: options.db,
        force,
        signal,
        readings: readingsPayload(lines),
        onProgress: (_done, _total, info = {}) => {
          if (signal.aborted) return;
          if (!force) acceptReusableRetryLines();
          // Remake-from-drawer forgets a line mid-bulk; as soon as TTS lands,
          // drop it from 「作り直し待ち」 so the UI cannot stick after done.
          pruneRegenQueueIfReady();
          setVoiceWait(
            waitLine(_done, _total, info),
            info.reused ? "ok" : "busy",
            info.currentLines || (info.currentLine ? [info.currentLine] : []),
          );
          refreshVoiceUi();
        },
      });
      if (signal.aborted) throw Object.assign(new Error("音声生成を停止しました。"), { name: "AbortError" });
      // Bulk generate may fill clips that were waiting in the remake queue —
      // prune so the drawer cannot stay on 「作り直し待ち…」 forever.
      pruneRegenQueueIfReady();
      const localMissing = missingVoiceLines();
      const shareFail = (voice.syncFailed?.length || 0) + (voice.syncMissing?.length || 0);
      // Judge success by playable local clips. prepareHomeworkVoice may put
      // remote sync misses into `failed` even when memory already has the audio.
      if (localMissing.length) {
        state.voiceGenFailed = true;
        enterAudioPhase();
        setStatus("", "");
        setVoiceWait(
          `音声をつくれませんでした（残り ${localMissing.length} 件）。`,
          "bad",
        );
      } else {
        state.voiceGenFailed = false;
        enterAudioPhase();
        state.filter = "needs";
        if (state.wordKey) state.wordFilters[state.wordKey] = "needs";
        state.questions.forEach((question) => {
          if (!question.approved) return;
          const heard = speakLinesFor(question);
          markLinesHeard(heard);
          audioReviewed.set(question.id, voiceKeyFor(question));
        });
        if (!force) acceptReusableRetryLines();
        if (shareFail) {
          setStatus(
            "",
            "音声は用意できました。共有の同期に失敗した文があります。送信前にもう一度お試しください。",
          );
        } else {
          setStatus("", "");
        }
        if (regenQueue.size) {
          setVoiceWait("作り直しを実行しています…", "busy");
        } else {
          setVoiceWait("音声の準備ができました。", "ok");
        }
      }
      refreshVoiceUi();
    } catch (error) {
      stopped = error?.name === "AbortError" || signal.aborted || voiceStopRequested;
      enterAudioPhase();
      state.voiceGenFailed = true;
      setStatus("", "");
      if (stopped) {
        setVoiceWait("音声生成を停止しました。", "bad");
        paintQuestions();
      } else {
        setVoiceWait("音声をつくれませんでした。", "bad");
        paintQuestions();
      }
    } finally {
      state.audioBuilding = false;
      voiceStopRequested = false;
      voiceAbort = null;
      if (voiceStopBtn) {
        voiceStopBtn.hidden = true;
        voiceStopBtn.disabled = false;
      }
      refreshVoiceUi();
      // Run any remakes teachers queued while listening during the bulk generate.
      if (!stopped) await drainRegenQueue();
      else paintVoicePanelIdle();
    }
  };

  studio.querySelector("#hw-preview").onclick = () => openPreview();
  studio.querySelector("#hw-draft").onclick = () => save("draft");
  studio.querySelector("#hw-assign").onclick = () => save("assigned");
  const goAssign = () => {
    if (!readyForAssign()) {
      setStatus("bad", assignBlockReason());
      return;
    }
    setFlowStep("assign");
  };
  const goConfirm = () => {
    if (!readyForAssign()) {
      setStatus("bad", assignBlockReason());
      return;
    }
    if (!selectedClasses().length) {
      setStatus("bad", "出すクラスを選んでください。");
      return;
    }
    setFlowStep("confirm");
  };
  studio.querySelector("#hw-goto-confirm")?.addEventListener("click", goConfirm);
  studio.querySelectorAll("[data-flow='back-build']").forEach((btn) => {
    btn.addEventListener("click", () => setFlowStep("build"));
  });
  studio.querySelectorAll("[data-flow='back-assign']").forEach((btn) => {
    btn.addEventListener("click", () => setFlowStep("assign"));
  });
  studio.querySelector("#hw-foot-back")?.addEventListener("click", () => {
    const step = state.flowStep || "build";
    if (step === "confirm") setFlowStep("assign");
    else if (step === "assign") setFlowStep("build", { buildPhase: "audio" });
    else if (state.buildPhase === "audio") setFlowStep("build", { buildPhase: "phrases" });
    else if (state.buildPhase === "phrases") setFlowStep("build", { buildPhase: "create" });
  });
  studio.querySelector("#hw-foot-next")?.addEventListener("click", () => {
    const step = state.flowStep || "build";
    if (step === "confirm") {
      studio.querySelector("#hw-assign")?.click();
      return;
    }
    if (step === "assign") {
      goConfirm();
      return;
    }
    if (state.buildPhase === "create") {
      if (!state.questions.length) studio.querySelector("#hw-lesson-apply")?.click();
      else setFlowStep("build", { buildPhase: "phrases" });
      return;
    }
    if (state.buildPhase === "phrases") {
      if (state.phrasesConfirmed || state.audioReady) {
        setFlowStep("build", { buildPhase: "audio" });
        return;
      }
      confirmTexts();
      return;
    }
    // Audio phase: generate / retry from the footer, then advance when ready.
    if (state.audioBuilding) return;
    const missingVoice = missingVoiceLines().length;
    const remakingVoice = Boolean(regenDrainPromise || regenQueue.size || lineBusy.size);
    if (!state.audioReady || (missingVoice > 0 && !remakingVoice) || hasVisibleMissingVoice()) {
      makeAllVoice();
      return;
    }
    goAssign();
  });
  studio.querySelector("#hw-flow-steps")?.addEventListener("click", (event) => {
    const stepBtn = event.target.closest("[data-flow-goto]");
    if (!stepBtn || stepBtn.disabled) return;
    const target = stepBtn.dataset.flowGoto;
    const need = stepBtn.dataset.flowNeed || "";
    const buildPhase = stepBtn.dataset.buildPhase || "";
    if (need === "questions" && !state.questions.length) {
      setStatus("bad", "先に英語を入れて「問題をつくる」を押してください。");
      return;
    }
    if (need === "phrases" && !(state.phrasesConfirmed || state.audioReady)) {
      setStatus("bad", "先に文の確認を終え、「文の確認完了」で音声へ進んでください。");
      return;
    }
    if (need === "ready" && !readyForAssign()) {
      setStatus("bad", assignBlockReason());
      return;
    }
    if (target === "confirm" && !selectedClasses().length && state.flowStep !== "confirm") {
      setStatus("bad", "先にクラスを選んでください。");
      setFlowStep("assign");
      return;
    }
    if (target === "build") setFlowStep("build", { buildPhase: buildPhase || undefined });
    else setFlowStep(target);
  });
  studio.addEventListener("change", (event) => {
    if (!event.target.closest("[data-class], #hw-due, #hw-published")) return;
    paintFlow();
    const assignBtn = studio.querySelector("#hw-assign");
    if (assignBtn) {
      assignBtn.disabled = !readyForAssign() || !selectedClasses().length || state.status === "assigned";
    }
    if (event.target.matches("[data-class]")) {
      const id = String(event.target.value || "");
      if (event.target.checked) pickedClassIds.add(id);
      else pickedClassIds.delete(id);
      event.target.closest(".hw-class-card")?.classList.toggle("is-on", event.target.checked);
      paintClassStudents();
    }
    if (state.flowStep === "confirm") paintConfirmSummary();
    paintWizardFoot();
  });
  studio.querySelector("#hw-class-search")?.addEventListener("input", () => {
    paintClassPicker();
  });
  studio.querySelector("#hw-class-scope")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-class-scope]");
    if (!button || state.viewerRole !== "owner") return;
    state.classScope = button.dataset.classScope === "all" ? "all" : "mine";
    paintClassPicker();
  });
  studio.querySelectorAll("[data-filter]").forEach((button) => {
    button.onclick = () => {
      const nextFilter = button.dataset.filter || "all";
      state.filter = nextFilter;
      if (state.wordKey) state.wordFilters[state.wordKey] = nextFilter;
      paintQuestions();
    };
  });

  function confirmAllInCurrentWord() {
    if (state.status === "assigned") {
      setStatus("bad", "出した宿題は変更できません。");
      return;
    }
    if (!state.audioReady) {
      setStatus("bad", "先に「すべての文と問題を確認した。」を押して声を用意してください。");
      return;
    }
    if (!state.wordKey) return;

    const wordLabel = wordTabs().find((tab) => tab.key === state.wordKey)?.ja || state.wordKey;
    const scoped = questionsForWord(state.wordKey);
    let confirmed = 0;
    let skipped = 0;
    scoped.forEach(({ question, index }) => {
      if (question.approved) return;
      const lines = speakLinesFor(question);
      if (!lines.length || !lines.every((line) => hasHomeworkVoice(line))) {
        skipped += 1;
        return;
      }
      markLinesHeard(lines);
      audioReviewed.set(question.id, voiceKeyFor(question));
      state.questions[index] = { ...question, approved: true, review: false };
      confirmed += 1;
    });

    if (!confirmed && !skipped) {
      setStatus("ok", `「${wordLabel}」はすでに全て確認済みです。`);
      return;
    }
    if (!confirmed && skipped) {
      setStatus("bad", `「${wordLabel}」の音声がまだ揃っていません。先に音声を用意してください。`);
      return;
    }

    state.dirty = true;
    state.filter = "done";
    state.wordFilters[state.wordKey] = "done";
    if (state.editor && questionsForWord(state.wordKey).some(({ index }) => index === state.editor.index)) {
      paintDrawer();
    }
    paintQuestions();
    setStatus("ok", skipped
      ? `「${wordLabel}」を ${confirmed} 件確認済みにしました（音声未生成 ${skipped} 件は残しています）。`
      : `「${wordLabel}」の音声を全て確認済みにしました。`);
  }

  studio.querySelector("#hw-confirm-all-word")?.addEventListener("click", () => {
    confirmAllInCurrentWord();
  });
  reviewEl.addEventListener("click", (event) => {
    const wordBtn = event.target.closest("[data-word]");
    if (!wordBtn || !reviewEl.contains(wordBtn)) return;
    if (wordBtn.closest(".hw-filters")) return;
    const nextWord = wordBtn.dataset.word || "";
    if (!nextWord) return;
    state.wordKey = nextWord;
    state.filter = state.wordFilters[nextWord] || (state.audioReady ? "needs" : "all");
    paintQuestions();
  });

  const closeMenus = () => {
    studio.querySelectorAll(".hw-menu[open]").forEach((menu) => menu.removeAttribute("open"));
  };

  async function rebuildQuestion(index) {
    const question = state.questions[index];
    if (!question) return { error: "問題が見つかりません。" };
    if (question.source === "lesson") {
      const text = String(question.lessonEn || "").trim();
      if (!text || options.lab || !options.callFunction) return { error: "この問題は作り直せません。" };
      const result = await options.callFunction("draftLessonHomework", { text, types: selectedTypes() });
      const match = (result.questions || []).find((item) => item.lessonKind === question.lessonKind);
      if (!match) return { error: "この問題は作り直せません。" };
      return {
        question: {
          ...match,
          id: question.id,
          approved: false,
          review: true,
          source: "lesson",
        },
      };
    }
    const next = regenerateAt(state.questions, index, state.pairs, {
      seed: Date.now(),
      level: studio.querySelector("#hw-level").value,
      hints: true,
      sentenceDirection: "ja-to-en",
    });
    if (next.error) return { error: next.error };
    return { questions: next.questions };
  }

  reviewEl.addEventListener("click", async (event) => {
    const filterBtn = event.target.closest("[data-filter]");
    if (filterBtn) return;
    const card = event.target.closest(".hw-card[data-index]");
    const button = event.target.closest("[data-act]");
    if (!card && !button) return;
    const index = Number((button || card)?.closest("[data-index]")?.dataset.index);
    if (!Number.isInteger(index)) return;
    const question = state.questions[index];
    if (!question) return;
    const act = button?.dataset.act;
    if (act === "edit" || (!act && card && !event.target.closest(".hw-menu"))) {
      closeMenus();
      if (state.editor && state.editor.index !== index) pushDrawerBack(state.editor.index);
      openEditor(index);
      return;
    }
    if (!act) return;
    if (act === "remove") {
      if (state.editor?.index === index) closeEditor(true);
      state.questions.splice(index, 1);
      if (state.editor && state.editor.index > index) state.editor.index -= 1;
      state.dirty = true;
      paintQuestions();
      return;
    }
    if (act === "up" && index > 0) {
      [state.questions[index - 1], state.questions[index]] = [state.questions[index], state.questions[index - 1]];
      if (state.editor?.index === index) state.editor.index = index - 1;
      else if (state.editor?.index === index - 1) state.editor.index = index;
    }
    if (act === "down" && index < state.questions.length - 1) {
      [state.questions[index + 1], state.questions[index]] = [state.questions[index], state.questions[index + 1]];
      if (state.editor?.index === index) state.editor.index = index + 1;
      else if (state.editor?.index === index + 1) state.editor.index = index;
    }
    if (act === "regen") {
      setStatus("", "問題を作り直しています…");
      let next;
      try {
        next = await rebuildQuestion(index);
      } catch (error) {
        setStatus("bad", error?.message || "問題を作り直せませんでした。");
        return;
      }
      if (next.error) {
        setStatus("bad", next.error);
        return;
      }
      const oldId = question.id;
      if (next.question) state.questions[index] = next.question;
      else state.questions = next.questions;
      audioReviewed.delete(oldId);
      voiceBusy.delete(oldId);
      if (state.editor?.index === index) openEditor(index);
      setStatus("ok", "問題を作り直しました。");
    }
    state.dirty = true;
    closeMenus();
    paintQuestions();
  });

  reviewEl.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const card = event.target.closest(".hw-card[data-index]");
    if (!card || event.target.closest(".hw-menu, button, summary")) return;
    event.preventDefault();
    const index = Number(card.dataset.index);
    if (!Number.isInteger(index) || !state.questions[index]) return;
    closeMenus();
    if (state.editor && state.editor.index !== index) pushDrawerBack(state.editor.index);
    openEditor(index);
  });

  drawer.addEventListener("click", async (event) => {
    const action = event.target.closest("[data-drawer]")?.dataset.drawer
      || event.target.closest("[data-act]")?.dataset.act;
    if (!action || !state.editor) return;
    const index = state.editor.index;
    const question = state.questions[index];
    if (!question) return;
    if (action === "cancel") {
      closeEditor();
      return;
    }
    if (action === "play-voice" || action === "play-line") {
      if (!state.audioReady) {
        setStatus("bad", "先に右の「すべての文と問題を確認した。」を押してください。");
        return;
      }
      const draft = readDraft();
      const lines = speakLinesFor(question, draft);
      // Prefer the exact text on the clicked row — index can drift vs draft/question order.
      const clicked = lineFromButton(event.target);
      const selected = action === "play-line"
        ? [clicked].filter(Boolean)
        : lines;
      if (!selected.length) {
        setStatus("bad", "きく文がありません。");
        return;
      }
      if (selected.some((line) => !hasHomeworkVoice(line))) {
        setStatus("bad", "先に音声を生成してください。");
        return;
      }
      stopPrompt();
      const myToken = ++voicePlayToken;
      voicePlaying = true;
      try {
        for (const line of selected) {
          if (myToken !== voicePlayToken) break;
          const played = await playPrompt(line, /[\u3040-\u30ff\u4e00-\u9fff]/.test(line) ? "ja" : "en", { db: options.db, generate: false });
          if (myToken !== voicePlayToken) break;
          if (played === "learny") markLinesHeard([line]);
        }
        if (myToken === voicePlayToken) syncReviewedFromHeard(question, draft);
      } finally {
        if (myToken === voicePlayToken) {
          voicePlaying = false;
          paintDrawer();
          paintQuestions();
        }
      }
      return;
    }
    if (action === "regen-line" || action === "regen-voice") {
      if (!state.audioReady) {
        setStatus("bad", "先に右の「すべての文と問題を確認した。」を押してください。");
        return;
      }
      const draft = readDraft();
      const allLines = speakLinesFor(question, draft);
      const clicked = lineFromButton(event.target);
      const targets = action === "regen-line"
        ? [clicked].filter(Boolean)
        : allLines;
      if (!targets.length) {
        setStatus("bad", "作り直す音声がありません。");
        return;
      }
      // Still-generating first-time clips stay in the bulk job; ready ones can re-queue.
      if (state.audioBuilding && targets.every((line) => !hasHomeworkVoice(line) && !regenQueue.has(lineKey(line)))) {
        setStatus("", "この音声はいま生成中です。できてから作り直せます。");
        return;
      }
      if (action === "regen-line" && clicked) {
        captureSpeakAsFromEl(event.target, clicked);
      } else {
        targets.forEach((line) => {
          const row = drawerBody.querySelector(`.hw-audio-line[data-line="${CSS.escape(encodeURIComponent(line))}"]`);
          const input = row?.querySelector?.('[data-act="speak-as"]');
          if (input) setSpeakAs(line, input.value);
        });
      }
      await enqueueVoiceRegen(targets, { question });
      return;
    }
    if (action === "confirm-line") {
      const clicked = lineFromButton(event.target);
      if (!clicked || !hasHomeworkVoice(clicked)) {
        setStatus("bad", "先に音声を生成してください。");
        return;
      }
      const key = lineKey(clicked);
      if (lineBusy.has(key) || regenQueue.has(key)) return;
      heardLines.add(key);
      syncReviewedFromHeard(question, readDraft());
      paintDrawer();
      paintQuestions();
      return;
    }
    if (action === "move-up" || action === "move-down") {
      const target = action === "move-up" ? index - 1 : index + 1;
      if (target < 0 || target >= state.questions.length) return;
      // Autosave current edits before reordering — no discard prompt.
      if (state.editor.dirty || editorDirty()) commitDrawerEdits({ quiet: true });
      [state.questions[index], state.questions[target]] = [state.questions[target], state.questions[index]];
      state.editor = { ...state.editor, index: target, dirty: false };
      state.dirty = true;
      paintQuestions();
      paintDrawer();
      setStatus("ok", "順番を変えました。");
      return;
    }
    if (action === "remove") {
      if (!await confirmAction({
        title: "この問題をけしますか？",
        message: "けした問題はもとにもどせません。",
        confirmLabel: "けす",
        cancelLabel: "やめる",
        danger: true,
      })) return;
      const oldId = question.id;
      state.questions.splice(index, 1);
      audioReviewed.delete(oldId);
      voiceBusy.delete(oldId);
      state.dirty = true;
      if (!state.questions.length) {
        closeEditor(true);
        paintQuestions();
        setStatus("ok", "問題をけしました。");
      return;
    }
      const nextIndex = Math.min(index, state.questions.length - 1);
      openEditor(nextIndex);
      paintQuestions();
      setStatus("ok", "問題をけしました。");
      return;
    }
    if (action === "regen") {
      setStatus("", "問題を作り直しています…");
      let next;
      try {
        next = await rebuildQuestion(index);
      } catch (error) {
        setStatus("bad", error?.message || "問題を作り直せませんでした。");
        return;
      }
      if (next.error) {
        setStatus("bad", next.error);
        return;
      }
      const oldId = question.id;
      if (next.question) {
        state.questions[index] = next.question;
      } else {
        state.questions = next.questions.map((item, itemIndex) => (
          itemIndex === index
            ? { ...item, approved: false, review: true }
            : item
        ));
      }
      audioReviewed.delete(oldId);
      voiceBusy.delete(oldId);
      state.dirty = true;
      openEditor(index);
      paintQuestions();
      setStatus("ok", "問題を作り直しました。");
      return;
    }
    if (action === "save") {
      window.clearTimeout(autoCommitTimer);
      const result = commitDrawerEdits({ quiet: false });
      if (result.error) return;
      if (result.removed) {
        closeEditor(true);
        paintQuestions();
        setStatus("ok", "この文を宿題からはずしました。");
        return;
      }
      closeEditor(true);
      paintQuestions();
      setStatus("ok", "保存しました。");
      return;
    }
    if (action === "confirm") {
      const confirmBtn = studio.querySelector("#hw-drawer-confirm");
      if (confirmBtn?.disabled) {
        paintDrawerChrome();
        return;
      }
      confirmBtn.disabled = true;
      window.clearTimeout(autoCommitTimer);
      // Flush any pending field edits before approving.
      commitDrawerEdits({ quiet: true });
      const result = commitDraft({ approve: true });
      if (result.error) {
        setStatus("bad", result.error);
        paintDrawer();
        return;
      }
      const nextPending = firstPendingIndex(index + 1);
      state.offerNext = false;
      setStatus("ok", "音声を確認しました。");
      drawerPanel?.classList.add("is-confirmed-flash");
      paintQuestions();
      paintDrawer();
      await new Promise((resolve) => setTimeout(resolve, 280));
      drawerPanel?.classList.remove("is-confirmed-flash");
      if (nextPending >= 0 && nextPending !== index) {
        pushDrawerBack(index);
        openEditor(nextPending);
      } else {
        closeEditor(true);
        paintQuestions();
        setStatus("ok", readyForAssign()
          ? "すべての音声を確認しました。下の「配信設定へ」を押してください。"
          : "すべての音声を確認しました。");
      }
      return;
    }
    if (action === "next" || action === "prev") {
      // Autosave before leaving this question — closing/moving never discards edits.
      if (state.editor.dirty || editorDirty()) commitDrawerEdits({ quiet: true });
      const target = action === "next"
        ? firstPendingIndex(index + 1)
        : popDrawerBack();
      if (target < 0 || target === index) {
        setStatus("ok", action === "next" ? "次の確認待ちはありません。" : "前の問題はありません。");
        state.offerNext = false;
        return;
      }
      state.offerNext = false;
      if (action === "next") pushDrawerBack(index);
      openEditor(target);
      setStatus("ok", action === "next" ? "次の問題をチェックしましょう。" : "前の問題をチェックしましょう。");
    }
  });

  let autoCommitTimer = 0;
  let autoPersistTimer = 0;
  let autoPersistSeq = 0;
  let resumeSnapTimer = 0;

  function creationComplete() {
    return Boolean(
      state.questions.length
      && state.questions.every((question) => question.approved)
      && state.audioReady
      && !missingVoiceLines().length
      && !retryLinesPending()
    );
  }

  function studioSnapshot() {
    return {
      id: state.draftId || "",
      status: state.status || "draft",
      title: studio.querySelector("#hw-title")?.value || "",
      level: studio.querySelector("#hw-level")?.value || "beginner",
      dueOn: studio.querySelector("#hw-due")?.value || "",
      vocab: state.pairs,
      questions: state.questions,
      // Resume snapshots never mark packs public — publish only on send / library toggle.
      published: false,
      libraryReady: creationComplete(),
      flowStep: state.flowStep || "build",
      buildPhase: state.buildPhase || "create",
      classIds: selectedClasses(),
      settings: settings(),
      audioReady: Boolean(state.audioReady),
      phrasesConfirmed: Boolean(state.phrasesConfirmed || state.audioReady),
      voiceGenFailed: Boolean(state.voiceGenFailed),
      heardLines: [...heardLines],
      voiceReadings: Object.fromEntries(voiceReadings),
    };
  }

  function rememberStudio() {
    try {
      options.onStudioSnapshot?.(studioSnapshot());
    } catch {
      /* ignore */
    }
  }

  function scheduleStudioResume() {
    window.clearTimeout(resumeSnapTimer);
    resumeSnapTimer = window.setTimeout(rememberStudio, 250);
  }

  async function persistDraftQuietly({ silent = false } = {}) {
    if (state.status === "assigned") return;
    if (!state.questions.length) return;
    if (options.lab && !options.callFunction) return;
    const seq = ++autoPersistSeq;
    try {
      const result = await options.callFunction("saveHomeworkPack", {
        id: state.draftId || "",
        status: "draft",
        title: studio.querySelector("#hw-title").value,
        level: studio.querySelector("#hw-level").value,
        dueOn: studio.querySelector("#hw-due").value,
        classIds: [],
        vocab: state.pairs,
        questions: state.questions,
        settings: settings(),
        // Never publish from auto-save / leave — only explicit send may share.
        published: false,
        libraryReady: creationComplete(),
      });
      if (seq !== autoPersistSeq) return;
      if (result?.id) state.draftId = result.id;
      state.dirty = false;
      if (!silent) setStatus("ok", "自動保存しました。");
    } catch (error) {
      if (seq !== autoPersistSeq) return;
      console.warn("[homework-studio] auto-save failed", error);
      if (!silent) setStatus("bad", error.message || "自動保存に失敗しました。");
      throw error;
    }
  }

  function schedulePersist() {
    scheduleStudioResume();
    if (state.status === "assigned") return;
    window.clearTimeout(autoPersistTimer);
    autoPersistTimer = window.setTimeout(() => {
      persistDraftQuietly({ silent: true }).catch(() => { /* surfaced in persistDraftQuietly */ });
    }, 900);
  }

  function flushDraftForLeave() {
    if (state.editor) {
      try { commitDrawerEdits({ quiet: true }); } catch { /* ignore */ }
    }
    if (state.questions.length && state.status !== "assigned") {
      void persistDraftQuietly({ silent: true });
    }
  }

  // Leaving mid-create: keep work as an unpublished My Library draft (never discard / never publish).
  root._stopHomeworkStudio?.();
  const onStudioPageHide = () => { flushDraftForLeave(); };
  root._confirmLeave = () => {
    flushDraftForLeave();
    return true;
  };
  root._stopHomeworkStudio = () => {
    window.clearTimeout(autoPersistTimer);
    window.clearTimeout(resumeSnapTimer);
    window.removeEventListener("pagehide", onStudioPageHide);
    window.removeEventListener("beforeunload", onStudioPageHide);
    if (root._confirmLeave) root._confirmLeave = null;
    root._stopHomeworkStudio = null;
  };
  window.addEventListener("pagehide", onStudioPageHide);
  window.addEventListener("beforeunload", onStudioPageHide);

  function commitDrawerEdits({ quiet = true } = {}) {
    if (!state.editor || state.status === "assigned") return { error: "" };
    const before = state.questions[state.editor.index];
    if (!before) return { error: "" };
    const result = commitDraft({ approve: false });
    if (result.error) {
      // Keep typing mid-edit (empty choice, short spelling, etc.) without flashing errors.
      if (!quiet) setStatus("bad", result.error);
      state.editor.dirty = true;
      return result;
    }
    paintQuestions();
    schedulePersist();
    return result;
  }

  const captureSpeakAsFromEl = (el, line) => {
    const text = String(line || "").trim();
    if (!text) return;
    const row = el?.closest?.(".hw-audio-line");
    const input = row?.querySelector?.('[data-act="speak-as"]');
    if (input) setSpeakAs(text, input.value);
  };

  const syncDraftFromDrawer = (event) => {
    if (event?.target?.closest?.('[data-act="speak-as"]')) return;
    if (!state.editor) return;
    const question = state.questions[state.editor.index];
    if (!question) return;
    if (state.status === "assigned") return;
    const draft = readDraft();
    const key = voiceKeyFor(question, draft);
    if (audioReviewed.get(question.id) !== key) audioReviewed.delete(question.id);
    state.editor.dirty = true;
    state.dirty = true;
    if (question.type === "sentence") {
      state.editor.promptJa = draft.promptJa;
      state.editor.sentence = draft.sentence;
      state.editor.include = draft.include;
    }
    paintDrawerChrome();
    // Rebuild audio checklist so line labels/counts stay in sync while editing.
    const audioCard = drawerBody.querySelector("[data-status-audio]")?.closest(".hw-review-card");
    const voice = voiceStateFor(question, draft);
    const nextAudio = audioLinesHtml(question, draft, voice);
    if (audioCard) {
      const wrap = document.createElement("div");
      wrap.innerHTML = nextAudio.trim();
      const next = wrap.firstElementChild;
      if (next) audioCard.replaceWith(next);
    }
    const textDone = Boolean(question.approved) && !editorDirty();
    const textBadge = drawerBody.querySelector("[data-status-text]");
    if (textBadge) {
      textBadge.className = `hw-soft-badge ${textDone ? "is-ok" : "is-wait"}`;
      textBadge.textContent = textDone ? "完了" : "確認待ち";
    }
    window.clearTimeout(autoCommitTimer);
    autoCommitTimer = window.setTimeout(() => {
      commitDrawerEdits({ quiet: true });
    }, 350);
  };
  drawerBody.addEventListener("input", syncDraftFromDrawer);
  drawerBody.addEventListener("change", syncDraftFromDrawer);

  const onSpeakAsEdit = (event) => {
    const input = event.target?.closest?.('[data-act="speak-as"]');
    if (!input) return;
    const line = lineFromButton(input);
    if (!line) return;
    setSpeakAs(line, input.value);
    const row = input.closest(".hw-audio-line");
    row?.classList.toggle("has-reading", Boolean(getSpeakAs(line)));
    schedulePersist();
  };
  studio.addEventListener("input", onSpeakAsEdit);
  studio.addEventListener("change", onSpeakAsEdit);

;

  function setDraftHeadStatus(kind, message) {
    const target = studio.querySelector("#hw-draft-status");
    if (!target) return;
    const text = message || "";
    target.hidden = !text;
    target.className = `hw-head-draft-status${kind ? ` is-${kind}` : ""}`;
    target.textContent = text;
  }

  function setStatus(kind, message) {
    const text = message || "";
    const flowStatus = state.flowStep === "assign"
      ? studio.querySelector("#hw-assign-status")
      : (state.flowStep === "confirm"
        ? studio.querySelector("#hw-confirm-status")
        : null);
    const target = flowStatus || sideStatus;
    if (!target) return;
    if (sideStatus && sideStatus !== target) {
      sideStatus.hidden = true;
      sideStatus.textContent = "";
    }
    studio.querySelectorAll(".hw-flow-status").forEach((el) => {
      if (el !== target) {
        el.hidden = true;
        el.textContent = "";
      }
    });
    target.hidden = !text;
    target.className = `${flowStatus ? "hw-flow-status" : "hw-side-status"}${kind ? ` is-${kind}` : ""}`;
    target.textContent = text;
  }

  function selectedClasses() {
    const allowed = new Set(selectableClasses().map((item) => item.id));
    return [...pickedClassIds].filter((id) => allowed.has(id));
  }

  function selectedTypes() {
    const types = {
      multipleChoice: false,
      matching: false,
      spelling: false,
      sentence: false,
    };
    studio.querySelectorAll("[data-hw-type]").forEach((input) => {
      const key = input.dataset.hwType;
      if (key in types) types[key] = Boolean(input.checked);
    });
    return types;
  }

  function applyTypeToggles(types = {}) {
    studio.querySelectorAll("[data-hw-type]").forEach((input) => {
      const key = input.dataset.hwType;
      if (!(key in types)) return;
      input.checked = types[key] !== false;
    });
  }

  function settings() {
    return {
      level: studio.querySelector("#hw-level").value,
      types: selectedTypes(),
      voiceReadings: Object.fromEntries(voiceReadings),
    };
  }

  function readDraft() {
    const question = state.questions[state.editor.index];
    if (!question) return { promptJa: "", sentence: "", include: true };
    if (question.type === "sentence") {
      return {
        promptJa: drawerBody.querySelector('[data-field="promptJa"]')?.value.trim() || "",
        sentence: drawerBody.querySelector('[data-field="sentence"]')?.value.trim() || "",
        include: drawerBody.querySelector('[data-field="include"]')?.checked ?? true,
      };
    }
    if (question.type === "multipleChoice") {
      const choices = [...drawerBody.querySelectorAll('[data-field="choice"]')].map((input) => input.value.trim());
      const answerIndex = Number(drawerBody.querySelector('[data-field="answer"]:checked')?.value ?? 0);
      return {
        promptJa: drawerBody.querySelector('[data-field="promptJa"]')?.value.trim() || "",
        choices,
        answer: choices[answerIndex] || "",
        include: true,
      };
    }
    if (question.type === "spelling") {
      return {
        promptJa: drawerBody.querySelector('[data-field="promptJa"]')?.value.trim() || "",
        answer: drawerBody.querySelector('[data-field="answer"]')?.value.trim() || "",
        include: true,
      };
    }
    if (question.type === "matching") {
      return {
        promptJa: drawerBody.querySelector('[data-field="promptJa"]')?.value.trim() || "",
        pairs: [...drawerBody.querySelectorAll("[data-match-row]")].map((row) => ({
          leftId: row.dataset.leftId || "",
          rightId: row.dataset.rightId || "",
          ja: row.querySelector('[data-field="pair-ja"]')?.value.trim() || "",
          en: row.querySelector('[data-field="pair-en"]')?.value.trim() || "",
        })),
        include: true,
      };
    }
    return {
      promptJa: question.promptJa || "",
      sentence: question.display || "",
      include: true,
    };
  }

  function commitDraft({ approve }) {
    const index = state.editor.index;
    const question = state.questions[index];
    const draft = readDraft();
    if (question.type !== "sentence") {
      if (approve) {
        const voice = voiceStateFor(question, draft);
        if (voice === "locked") return { error: "先に右の「すべての文と問題を確認した。」を押してください。" };
        if (voice === "missing" || voice === "busy") {
          return { error: "先に音声を生成し、1つずつきいて確認してください。" };
        }
        if (voice === "error") return { error: "音声エラーがあります。作り直してから確認してください。" };
        if (voice === "stale") return { error: "すべての音声を再生して確認してから「音声を確認」を押してください。" };
      }
      const updated = updateQuestion(question, draft);
      if (updated.error) return updated;
      const nextKey = voiceKeyFor(updated.question);
      const prevKey = voiceKeyFor(question);
      let nextApproved = Boolean(question.approved);
      if (approve) nextApproved = true;
      else if (nextKey !== prevKey) nextApproved = false;
      if (nextKey !== prevKey) audioReviewed.delete(question.id);
      if (approve) {
        markLinesHeard(speakLinesFor(updated.question));
        audioReviewed.set(updated.question.id, nextKey);
      }
      state.questions[index] = {
        ...updated.question,
        approved: nextApproved,
        review: !nextApproved,
      };
      state.editor.dirty = false;
      state.dirty = true;
      return { error: "" };
    }
    if (!draft.include) {
      if (approve) return { error: "宿題に入れる場合だけ確認できます。チェックを入れてください。" };
      audioReviewed.delete(question.id);
      voiceBusy.delete(question.id);
      state.questions.splice(index, 1);
      state.editor = null;
      state.dirty = true;
      return { error: "", removed: true };
    }
    if (approve) {
      const voice = voiceStateFor(question, draft);
      if (voice === "locked") return { error: "先に右の「すべての文と問題を確認した。」を押してください。" };
      if (voice === "missing" || voice === "busy") {
        return { error: "先にフレーズ音声を生成し、きいて確認してください。" };
      }
      if (voice === "error") return { error: "音声エラーがあります。作り直してから確認してください。" };
      if (voice === "stale") return { error: "単語も含め、すべての音声を再生して確認してから「音声を確認」を押してください。" };
    }
    const textChanged = draft.promptJa !== (question.promptJa || "") || draft.sentence !== (question.display || "");
    let nextApproved = Boolean(question.approved);
    if (approve) nextApproved = true;
    else if (textChanged) nextApproved = false;
    const updated = updateSentence(question, {
      promptJa: draft.promptJa,
      sentence: draft.sentence,
      approved: nextApproved,
    }, state.pairs, Date.now());
    if (updated.error) return updated;
    if (textChanged) {
      audioReviewed.delete(question.id);
      if (question.approved) nextApproved = false;
    }
    if (approve) {
      markLinesHeard(speakLinesFor(updated.question));
      audioReviewed.set(question.id, voiceKeyFor(updated.question));
    }
    state.questions[index] = {
      ...updated.question,
      approved: nextApproved,
      review: !nextApproved,
    };
    state.editor = {
      ...state.editor,
      promptJa: draft.promptJa,
      sentence: draft.sentence,
      include: draft.include,
      dirty: false,
    };
    state.dirty = true;
    return { error: "" };
  }

  function openEditor(index) {
    const question = state.questions[index];
    if (!question) return;
    // Switching cards autosaves — no discard confirmation.
    if (state.editor && state.editor.index !== index && (state.editor.dirty || editorDirty())) {
      commitDrawerEdits({ quiet: true });
    }
    voicePlaying = false;
    stopPrompt();
    state.editor = {
      index,
      promptJa: question.promptJa || "",
      sentence: question.display || "",
      include: true,
      dirty: false,
    };
    drawer.hidden = false;
    document.body.classList.add("hw-drawer-open");
    requestAnimationFrame(() => drawer.classList.add("is-open"));
    paintDrawer();
    paintQuestions();
    drawerBody.querySelector("textarea, input, button")?.focus();
  }

  function closeEditor(force = false) {
    // Closing always keeps edits (autosave). No discard confirmation.
    if (!force && state.editor && (state.editor.dirty || editorDirty())) {
      commitDrawerEdits({ quiet: true });
    }
    stopPrompt();
    voicePlaying = false;
    state.editor = null;
    state.offerNext = false;
    drawerBack.length = 0;
    drawer.classList.remove("is-open");
    drawer.hidden = true;
    document.body.classList.remove("hw-drawer-open");
    drawerPanel?.classList.remove("is-confirmed-flash");
    paintQuestions();
  }

  function confirmBlockReason(question, draft, voice) {
    if (question.type === "sentence") {
      if (!draft.include) return "宿題に含める場合だけ確認できます。スイッチをオンにしてください。";
      if (!draft.promptJa || !draft.sentence) return "日本語と英語の文を入れてください。";
    }
    if (voice === "locked") return "内容を確認したら、下の「文の確認完了」で音声へ進んでください。";
    // Only block this question while ITS clips are still missing — other questions may still be generating.
    if (voice === "missing" && state.audioBuilding) {
      return "この問題の残りの音声ができてから確認できます。生成済みのものはいま聞けます。";
    }
    if (voice === "missing") return "先に音声を生成してください。";
    if (voice === "busy") return "この問題の音声の生成が終わるまでお待ちください。";
    if (voice === "error") return "音声エラーがあります。作り直してから確認してください。";
    if (voice === "stale") {
      return "再生すると、その文・単語は確認済みになります。すべて再生してから「音声を確認」を押してください。";
    }
    if (question.approved && voice === "ready") return "";
    return "";
  }

  function paintDrawerChrome() {
    if (!state.editor) return;
    const question = state.questions[state.editor.index];
    const draft = readDraft();
    const voice = voiceStateFor(question, draft);
    const confirmBtn = studio.querySelector("#hw-drawer-confirm");
    const saveBtn = studio.querySelector("#hw-drawer-save");
    const skipBtn = studio.querySelector("#hw-drawer-skip");
    const prevBtn = studio.querySelector("#hw-drawer-prev");
    const blockEl = studio.querySelector("#hw-drawer-block");
    const alreadyDone = question.approved && voice === "ready" && !editorDirty();
    // Confirm is per-question: ready once this question's clips are heard, even while others generate.
    const canConfirm = voice === "ready"
      && !alreadyDone
      && (question.type !== "sentence" || (draft.include && Boolean(draft.promptJa && draft.sentence)));
    const blockReason = alreadyDone
      ? ""
      : (canConfirm ? "" : confirmBlockReason(question, draft, voice));
    const nextPending = firstPendingIndex(state.editor.index + 1);
    const hasNext = nextPending >= 0 && nextPending !== state.editor.index;
    const hasPrev = drawerBackIndex() >= 0;
    if (saveBtn) {
      const canSave = state.status !== "assigned"
        && (question.type !== "sentence" || Boolean(draft.promptJa || draft.sentence) || draft.include === false);
      saveBtn.hidden = false;
      saveBtn.disabled = !canSave;
      saveBtn.classList.toggle("is-dirty", Boolean(state.editor.dirty || editorDirty()));
    }
    confirmBtn.hidden = alreadyDone;
    confirmBtn.disabled = !canConfirm;
    const confirmLabel = confirmBtn.querySelector(".hw-drawer-confirm-label");
    if (confirmLabel) confirmLabel.textContent = "音声を確認";
    else confirmBtn.textContent = "音声を確認";
    if (skipBtn) {
      skipBtn.hidden = !hasNext;
      skipBtn.disabled = !hasNext;
    }
    if (prevBtn) {
      prevBtn.hidden = !hasPrev;
      prevBtn.disabled = !hasPrev;
    }
    if (blockEl) {
      blockEl.hidden = alreadyDone || canConfirm || !blockReason;
      blockEl.textContent = blockReason;
    }
    const atStart = state.editor.index <= 0;
    const atEnd = state.editor.index >= state.questions.length - 1;
    drawerBody.querySelector('[data-act="move-up"]')?.toggleAttribute("disabled", atStart);
    drawerBody.querySelector('[data-act="move-down"]')?.toggleAttribute("disabled", atEnd);
    studio.querySelector("#hw-drawer-kicker").textContent = `Q${state.editor.index + 1} · ${TYPE_LABEL[question.type] || "問題"}`;
    const correctingText = state.buildPhase === "phrases";
    studio.querySelector("#hw-drawer-title").textContent = correctingText
      ? "問題文を直す"
      : (question.type === "sentence" ? "文と音声をチェック" : "問題と音声をチェック");
    studio.querySelector("#hw-drawer-sub").textContent = correctingText
      ? "文を直せます。保存したあとは「音声の確認」にもどれます。"
      : (alreadyDone
        ? "この問題は確認済みです。次の確認へ進めます。"
        : (voice === "ready"
          ? "この問題の音声はそろっています。確認できます。"
          : (state.audioBuilding
            ? "生成済みの音声はいま確認できます。まだのものは準備中です。"
            : (state.audioReady
              ? "内容を見直して、音声を再生するとその文・単語が確認済みになります。"
              : "内容を編集できます。確認できたら閉じて、下の「文の確認完了」で音声へ進んでください。"))));
  }

  function audioLinesHtml(question, draft, voice) {
    const lines = speakLinesFor(question, draft);
    const audioLocked = !state.audioReady || voice === "locked";
    const heardCount = lines.filter((line) => heardLines.has(lineKey(line))).length;
    const readyCount = lines.filter((line) => hasHomeworkVoice(line)).length;
    if (audioLocked) {
      return `
        <section class="hw-review-card">
          <div class="hw-review-card-head">
            <span class="hw-review-ico is-audio" aria-hidden="true">${ICON.speaker}</span>
            <h4>音声を確認</h4>
            <span class="hw-soft-badge is-wait" data-status-audio="">未作成</span>
          </div>
          <p class="hw-help">問題文や選択肢はここで編集できます。保存するときは下の「保存」を押してください。内容がよければ閉じて、下の「文の確認完了」で音声へ進んでください。</p>
        </section>`;
    }
    return `
      <section class="hw-review-card">
        <div class="hw-review-card-head">
          <span class="hw-review-ico is-audio" aria-hidden="true">${ICON.speaker}</span>
          <h4>音声を確認</h4>
          ${state.audioBuilding && readyCount < lines.length
            ? `<span class="hw-soft-badge is-wait" data-status-audio="">準備中 ${readyCount}/${lines.length}</span>`
            : voiceBadge(voice).replace("class=\"hw-voice-badge", "data-status-audio=\"\" class=\"hw-voice-badge")}
        </div>
        <p class="hw-help">${state.audioBuilding && readyCount < lines.length
          ? `生成済みの音声（${readyCount}/${lines.length}）はいま確認・作り直しできます。読み方がおかしいときは「読み方」を書いてから作り直してください。`
          : `この問題で使う音声です。再生すると、その文・単語は確認済みになります。（${heardCount} / ${lines.length}）`}</p>
        <div class="hw-audio-lines" role="list">
          ${lines.map((line) => {
            const key = lineKey(line);
            const heard = heardLines.has(key);
            const ready = hasHomeworkVoice(line);
            const queued = regenQueue.has(key);
            const making = state.audioBuilding && !ready && !queued;
            const busy = lineBusy.has(key) || voice === "busy" || making || queued;
            const encoded = encodeURIComponent(line);
            const unconfirmed = ready && !heard && !busy && !making && !queued;
            const needsGenerate = !ready && !busy && !making && !queued;
            const regenDisabled = lineBusy.has(key) || queued || making;
            const cap = lineBusy.has(key)
              ? (ready ? "作り直し中…" : "Generate…")
              : queued ? "作り直し待ち…"
                : making ? "生成中…"
                  : needsGenerate ? "Generate"
                    : heard ? "確認済み"
                      : "未確認";
            const role = audioLineRole(line, question, draft);
            const confirmDisabled = !ready || busy || heard;
            return `<div class="hw-audio-line${heard ? " is-heard" : ""}${unconfirmed ? " is-unconfirmed" : ""}${needsGenerate ? " is-generate" : ""}${queued ? " is-queued" : ""}${!ready && !queued ? " is-missing" : ""}${busy ? " is-busy" : ""}${getSpeakAs(line) ? " has-reading" : ""}" role="listitem" data-line="${encoded}">
              <button type="button" class="hw-audio-line-play" data-act="play-line" data-line="${encoded}" aria-label="${escapeHtml(line)} をきく" ${!ready || lineBusy.has(key) || queued ? "disabled" : ""}>
                ${ICON.play}
              </button>
              <div class="hw-audio-line-copy">
                <p class="hw-audio-line-text">${role ? `<span class="hw-audio-line-role">${escapeHtml(role)}</span>` : ""}${escapeHtml(line)}</p>
                <p class="hw-audio-line-cap">${cap}</p>
              </div>
              <button type="button" class="hw-audio-line-ok" data-act="confirm-line" data-line="${encoded}" ${confirmDisabled ? "disabled" : ""}>${heard ? "確認済" : "確認"}</button>
              <button type="button" class="hw-audio-line-regen${needsGenerate ? " is-generate" : ""}" data-act="regen-line" data-line="${encoded}" aria-label="${needsGenerate ? `${escapeHtml(line)} の音声を Generate` : `${escapeHtml(line)} の音声を作り直す`}" title="${needsGenerate ? "Generate" : (queued ? "作り直しキューに追加済み" : "読み方を指定して作り直す")}" ${regenDisabled ? "disabled" : ""}>${needsGenerate ? "Generate" : ICON.regen}</button>
              ${speakAsFieldHtml(line)}
            </div>`;
          }).join("")}
        </div>
      </section>`;
  }

  function questionEditHtml(question) {
    const index = state.editor.index;
    const tools = `
      <div class="hw-edit-tools" role="toolbar" aria-label="問題の操作">
        <button type="button" class="hw-drawer-ghost" data-act="move-up" ${index <= 0 ? "disabled" : ""}>上へ</button>
        <button type="button" class="hw-drawer-ghost" data-act="move-down" ${index >= state.questions.length - 1 ? "disabled" : ""}>下へ</button>
        <button type="button" class="hw-drawer-ghost hw-drawer-icon-btn" data-act="regen" aria-label="最初から" title="最初から">${ICON.repeat}</button>
        <button type="button" class="hw-drawer-danger" data-act="remove">けす</button>
      </div>`;
    if (question.type === "multipleChoice") {
      const choices = question.choices || [];
      return `
        ${tools}
        <section class="hw-review-card">
          <div class="hw-review-card-head">
            <span class="hw-review-ico" aria-hidden="true">${ICON.pencil}</span>
            <h4>4択を編集</h4>
          </div>
          <label class="hw-soft-field">問題文（日本語）
            <textarea data-field="promptJa" rows="2" spellcheck="false">${escapeHtml(question.promptJa || "")}</textarea>
          </label>
          ${question.lessonKind === "en-to-ja" && question.promptEn ? `<p class="hw-help">英語: ${escapeHtml(question.promptEn)}</p>` : ""}
          <div class="hw-choice-edit">
            ${(choices.length ? choices : ["", "", "", ""]).map((choice, choiceIndex) => `
              <label class="hw-choice-edit-row">
                <input type="radio" name="hw-answer" data-field="answer" value="${choiceIndex}" ${normChoice(choice) === normChoice(question.answer) || (!question.answer && choiceIndex === 0) ? "checked" : ""} aria-label="正解${choiceIndex + 1}">
                <input type="text" data-field="choice" maxlength="120" value="${escapeHtml(choice)}" placeholder="選択肢 ${choiceIndex + 1}" aria-label="選択肢 ${choiceIndex + 1}">
              </label>`).join("")}
          </div>
          <p class="hw-help">正解の左○を選んでください。編集したら下の「保存」を押してください。</p>
        </section>`;
    }
    if (question.type === "spelling") {
      return `
        ${tools}
        <section class="hw-review-card">
          <div class="hw-review-card-head">
            <span class="hw-review-ico" aria-hidden="true">${ICON.pencil}</span>
            <h4>スペリングを編集</h4>
          </div>
          <label class="hw-soft-field">問題文（日本語）
            <textarea data-field="promptJa" rows="2" spellcheck="false">${escapeHtml(question.promptJa || "")}</textarea>
          </label>
          <label class="hw-soft-field">正解の英語
            <input type="text" data-field="answer" maxlength="40" value="${escapeHtml(question.display || question.answer || "")}" spellcheck="false">
          </label>
        </section>`;
    }
    if (question.type === "matching") {
      const correctPairs = (question.pairs || []).map((pair, pairIndex) => ({
        leftId: pair.leftId,
        rightId: pair.rightId,
        ja: question.left?.find((item) => item.id === pair.leftId)?.text || "",
        en: question.right?.find((item) => item.id === pair.rightId)?.text || "",
        index: pairIndex,
      }));
      return `
        ${tools}
        <section class="hw-review-card">
          <div class="hw-review-card-head">
            <span class="hw-review-ico" aria-hidden="true">${ICON.pencil}</span>
            <h4>線つなぎを編集</h4>
          </div>
          <label class="hw-soft-field">問題文（日本語）
            <textarea data-field="promptJa" rows="2" spellcheck="false">${escapeHtml(question.promptJa || "")}</textarea>
          </label>
          <div class="hw-match-guide">
            <strong>正しい組み合わせ</strong>
            <p>ここは正解のペアです。生徒の画面では左右がバラバラに並びます。</p>
          </div>
          <div class="hw-match-edit">
            ${correctPairs.map((pair, pairIndex) => `
              <div class="hw-match-edit-row" data-match-row data-left-id="${escapeHtml(pair.leftId || "")}" data-right-id="${escapeHtml(pair.rightId || "")}">
                <span class="hw-match-num">${pairIndex + 1}</span>
                <input type="text" data-field="pair-ja" maxlength="40" value="${escapeHtml(pair.ja)}" placeholder="日本語" aria-label="正解ペア ${pairIndex + 1} の日本語">
                <span class="hw-match-eq" aria-hidden="true">=</span>
                <input type="text" data-field="pair-en" maxlength="40" value="${escapeHtml(pair.en)}" placeholder="English" aria-label="正解ペア ${pairIndex + 1} の英語">
              </div>`).join("")}
          </div>
          <p class="hw-help">編集したら下の「保存」を押してください。生徒画面では左右の並びがシャッフルされます。</p>
        </section>`;
    }
    return `${tools}<p class="hw-help">この問題タイプはプレビューのみです。</p>`;
  }

  function normChoice(value) {
    return String(value || "").trim().toLowerCase();
  }

  function sectionStatus(done, pendingLabel, doneLabel, attr = "") {
    return done
      ? `<span class="hw-soft-badge is-ok" ${attr}>${doneLabel}</span>`
      : `<span class="hw-soft-badge is-wait" ${attr}>${pendingLabel}</span>`;
  }

  function paintDrawer() {
    if (!state.editor) return;
    const scrollTop = drawerBody.scrollTop;
    const active = document.activeElement;
    const focusLine = active?.dataset?.line ? lineFromButton(active) : "";
    const focusAct = active?.dataset?.act || "";
    const focusStart = typeof active?.selectionStart === "number" ? active.selectionStart : null;
    const focusEnd = typeof active?.selectionEnd === "number" ? active.selectionEnd : null;
    const question = state.questions[state.editor.index];
    const audioFirst = state.buildPhase === "audio" && Boolean(state.audioReady);
    if (question.type === "sentence") {
      const draft = state.editor;
      const voice = voiceStateFor(question, draft);
      const textDone = Boolean(question.approved) && !editorDirty();
      const toolsHtml = `
        <div class="hw-edit-tools" role="toolbar" aria-label="問題の操作">
          <button type="button" class="hw-drawer-ghost" data-act="move-up" ${state.editor.index <= 0 ? "disabled" : ""}>上へ</button>
          <button type="button" class="hw-drawer-ghost" data-act="move-down" ${state.editor.index >= state.questions.length - 1 ? "disabled" : ""}>下へ</button>
          <button type="button" class="hw-drawer-ghost hw-drawer-icon-btn" data-act="regen" aria-label="最初から" title="最初から">${ICON.repeat}</button>
          <button type="button" class="hw-drawer-danger" data-act="remove">けす</button>
        </div>`;
      const textHtml = `
        <section class="hw-review-card">
          <div class="hw-review-card-head">
            <span class="hw-review-ico" aria-hidden="true">${ICON.pencil}</span>
            <h4>文章を確認</h4>
            ${sectionStatus(textDone, "確認待ち", "完了", 'data-status-text=""')}
          </div>
          <label class="hw-soft-field">日本語
            <textarea data-field="promptJa" rows="3" spellcheck="false">${escapeHtml(draft.promptJa)}</textarea>
          </label>
          <label class="hw-soft-field">英語
            <textarea data-field="sentence" rows="3" spellcheck="false">${escapeHtml(draft.sentence)}</textarea>
          </label>
        </section>`;
      const includeHtml = `
        <label class="hw-soft-switch">
          <span class="hw-soft-switch-copy">
            <strong>この文を宿題に含める</strong>
            <small>オフにすると出題されません</small>
          </span>
          <input data-field="include" type="checkbox" role="switch" ${draft.include ? "checked" : ""} aria-label="この文を宿題に含める">
        </label>`;
      const audioHtml = audioLinesHtml(question, draft, voice);
      drawerBody.innerHTML = audioFirst
        ? `${audioHtml}${toolsHtml}${textHtml}${includeHtml}`
        : `${toolsHtml}${textHtml}${audioHtml}${includeHtml}`;
    } else {
      // Build fields first so readDraft() matches the audio list order/labels.
      drawerBody.innerHTML = questionEditHtml(question);
      const draft = readDraft();
      const voice = voiceStateFor(question, draft);
      const audioHtml = audioLinesHtml(question, draft, voice);
      if (audioFirst) drawerBody.insertAdjacentHTML("afterbegin", audioHtml);
      else drawerBody.insertAdjacentHTML("beforeend", audioHtml);
    }
    drawerBody.scrollTop = scrollTop;
    if (focusLine && focusAct) {
      const next = [...drawerBody.querySelectorAll("[data-act]")].find((el) => (
        el.dataset.act === focusAct && lineFromButton(el) === focusLine
      ));
      if (next) {
        next.focus({ preventScroll: true });
        if (focusStart != null && typeof next.setSelectionRange === "function") {
          try { next.setSelectionRange(focusStart, focusEnd ?? focusStart); } catch { /* not a text field */ }
        }
      }
    }
    drawerBody.scrollTop = scrollTop;
    paintDrawerChrome();
  }

  function wordTabs() {
    const order = ["multipleChoice", "matching", "spelling", "sentence"];
    const present = new Set(state.questions.map((question) => question.type));
    const types = order.filter((type) => present.has(type)).map((type) => ({
      key: type,
      ja: TYPE_LABEL[type] || "問題",
      en: TYPE_LABEL[type] || "問題",
    }));
    if (!types.length) return types;
    return [{ key: "all", ja: "問題集", en: "問題集" }, ...types];
  }

  function questionsForWord(wordKey = state.wordKey) {
    return state.questions
      .map((question, index) => ({ question, index }))
      .filter(({ question }) => !wordKey || wordKey === "all" || question.type === wordKey);
  }

  function readyForAssign() {
    if (!state.questions.length || state.status === "assigned") return false;
    if (!state.phrasesConfirmed || !state.audioReady) return false;
    if (missingVoiceLines().length || hasVisibleMissingVoice()) return false;
    if (state.questions.some((question) => !question.approved)) return false;
    return true;
  }

  function assignBlockReason() {
    if (!state.questions.length) return "先に英語を入れて「問題をつくる」を押してください。";
    if (state.status === "assigned") return "出した宿題は変更できません。";
    if (!state.phrasesConfirmed) {
      return "まず問題文と答えを確認し、下の「文の確認完了」を押してください。";
    }
    if (!state.audioReady) {
      return "下の「音声をつくる」を押して音声を作成してください。";
    }
    if (missingVoiceLines().length || hasVisibleMissingVoice()) {
      return "足りない／失敗した音声があります。下の「再試行」か、問題の「作り直し」を使ってください。";
    }
    if (state.questions.some((question) => !question.approved)) {
      return "すべての問題の音声をきいて確認してから、クラスと期日の設定へ進んでください。";
    }
    return "まだ次へ進めません。";
  }

  function syncBuildPhase() {
    if (state.flowStep !== "build") return;
    if (!state.questions.length) {
      state.buildPhase = "create";
      return;
    }
    if (state.buildPhase === "create") state.buildPhase = "phrases";
    if (state.buildPhase === "audio" && !(state.phrasesConfirmed || state.audioReady)) {
      state.buildPhase = "phrases";
    }
    if (state.buildPhase !== "phrases" && state.buildPhase !== "audio") {
      state.buildPhase = (state.phrasesConfirmed || state.audioReady) ? "audio" : "phrases";
    }
  }

  function setFlowStep(step, { buildPhase } = {}) {
    if (!["build", "assign", "confirm"].includes(step)) step = "build";
    if ((step === "assign" || step === "confirm") && !readyForAssign()) {
      setStatus("bad", assignBlockReason());
      step = "build";
      buildPhase = state.audioReady || state.phrasesConfirmed ? "audio" : "phrases";
    }
    if (step === "confirm" && !selectedClasses().length) {
      setStatus("bad", "出すクラスを選んでください。");
      step = "assign";
    }
    if (step === "build" && buildPhase === "audio" && !state.phrasesConfirmed && !state.audioReady) {
      setStatus("bad", "先に文の確認を終え、「文の確認完了」で音声へ進んでください。");
      buildPhase = state.questions.length ? "phrases" : "create";
    }
    state.flowStep = step;
    if (step === "build") {
      state.buildPhase = buildPhase || (
        !state.questions.length ? "create"
          : (state.audioReady || state.phrasesConfirmed ? "audio" : "phrases")
      );
    }
    if (step !== "build" && state.editor) closeEditor(true);
    else if (step === "build" && state.editor) {
      const saved = commitDrawerEdits({ quiet: true });
      if (!saved.error) paintDrawer();
    }
    paintFlow();
    paintQuestions();
    if (step === "assign") paintClassStudents();
    if (step === "confirm") paintConfirmSummary();
    if (step === "assign" || step === "confirm") {
      studio.querySelector(step === "assign" ? "#hw-flow-assign" : "#hw-flow-confirm")
        ?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    scheduleStudioResume();
  }

  function paintFlow() {
    const buildLayout = studio.querySelector("#hw-build-layout");
    const assignPanel = studio.querySelector("#hw-flow-assign");
    const confirmPanel = studio.querySelector("#hw-flow-confirm");
    const step = state.flowStep || "build";
    syncBuildPhase();
    if (buildLayout) buildLayout.hidden = step !== "build";
    if (assignPanel) assignPanel.hidden = step !== "assign";
    if (confirmPanel) confirmPanel.hidden = step !== "confirm";

    const hasQuestions = state.questions.length > 0;
    const phrasesDone = Boolean(state.phrasesConfirmed || state.audioReady);
    const ready = readyForAssign();
    const sent = state.status === "assigned";
    const pastCreate = hasQuestions || step === "assign" || step === "confirm" || sent;
    const pastPhrases = Boolean(phrasesDone || step === "assign" || step === "confirm" || sent);
    const pastAudio = Boolean(
      (ready || step === "assign" || step === "confirm" || sent) && hasQuestions && phrasesDone
    );
    const pastAssign = step === "confirm" || sent;
    const activeBuild = step === "build" ? state.buildPhase : "";

    studio.querySelectorAll(".hw-flow-step").forEach((btn) => {
      const goto = btn.dataset.flowGoto;
      const need = btn.dataset.flowNeed || "";
      const phase = btn.dataset.buildPhase || "";
      const current = !sent && (
        (goto === "build" && step === "build" && phase === activeBuild)
        || (goto === step && goto !== "build")
      );
      const done = (phase === "create" && pastCreate)
        || (phase === "phrases" && pastPhrases)
        || (phase === "audio" && pastAudio)
        || (goto === "assign" && pastAssign)
        || (goto === "confirm" && sent);
      const locked = !sent && (
        (need === "questions" && !hasQuestions)
        || (need === "phrases" && !phrasesDone)
        || (need === "ready" && !ready && !pastAudio)
        || (goto === "confirm" && !selectedClasses().length && step !== "confirm")
      );
      btn.classList.toggle("is-current", Boolean(current));
      btn.classList.toggle("is-done", Boolean(done) && !current);
      btn.classList.toggle("is-locked", Boolean(locked) && !current && !done);
      btn.setAttribute("aria-current", current ? "step" : "false");
      btn.disabled = Boolean(locked) && !current;
      const mark = btn.querySelector(".hw-flow-mark");
      if (mark) mark.innerHTML = done && !current ? ICON.check : "";
    });
    paintWizardFoot();
  }

  function wizardStepIndex() {
    const step = state.flowStep || "build";
    if (step === "assign") return 4;
    if (step === "confirm") return 5;
    if (state.buildPhase === "phrases") return 2;
    if (state.buildPhase === "audio") return 3;
    return 1;
  }

  function paintWizardFoot() {
    const label = studio.querySelector("#hw-wizard-foot-label");
    const back = studio.querySelector("#hw-foot-back");
    const next = studio.querySelector("#hw-foot-next");
    const n = wizardStepIndex();
    if (label) label.textContent = `ステップ ${n} / 5`;
    if (back) back.hidden = n <= 1 || state.status === "assigned";
    if (!next) return;
    next.disabled = false;
    next.title = "";
    next.classList.remove("is-send", "is-needed", "is-retry-voice");
    if (state.status === "assigned") {
      next.disabled = true;
      next.innerHTML = "送信済み";
      return;
    }
    if (n === 5) {
      next.classList.add("is-send");
      next.innerHTML = `<span class="hw-btn-ico" aria-hidden="true">${ICON.send}</span>クラスに出す`;
      next.disabled = !readyForAssign() || !selectedClasses().length;
      return;
    }
    if (n === 4) {
      next.innerHTML = `確認画面へ<span class="hw-btn-ico" aria-hidden="true">${ICON.next}</span>`;
      next.disabled = !selectedClasses().length;
      return;
    }
    if (n === 3) {
      const missingVoice = missingVoiceLines().length;
      const remakingVoice = Boolean(regenDrainPromise || regenQueue.size || lineBusy.size);
      if (!missingVoice && !hasVisibleMissingVoice()) state.voiceGenFailed = false;
      if (state.audioBuilding) {
        next.disabled = true;
        next.innerHTML = `<span class="hw-btn-ico" aria-hidden="true">${ICON.speaker}</span>音声をつくり中…`;
        next.title = "音声の準備が終わるまでお待ちください";
        return;
      }
      if (!state.audioReady) {
        next.classList.add("is-needed");
        next.innerHTML = `<span class="hw-btn-ico" aria-hidden="true">${ICON.speaker}</span>音声をつくる`;
        next.title = "確認した問題文と答えの音声を作ります";
        return;
      }
      if ((missingVoice > 0 || hasVisibleMissingVoice()) && !remakingVoice) {
        next.classList.add("is-needed", "is-retry-voice");
        next.innerHTML = `<span class="hw-btn-ico" aria-hidden="true">${ICON.regen}</span>再試行`;
        next.title = missingVoice
          ? `足りない音声が ${missingVoice} 件あります。再生成します`
          : "失敗・不足している音声だけを再生成します";
        return;
      }
      next.innerHTML = `配信設定へ<span class="hw-btn-ico" aria-hidden="true">${ICON.next}</span>`;
      next.disabled = !readyForAssign();
      next.title = next.disabled ? assignBlockReason() : "";
      return;
    }
    if (n === 2) {
      if (state.phrasesConfirmed || state.audioReady) {
        next.innerHTML = `音声の確認へ<span class="hw-btn-ico" aria-hidden="true">${ICON.next}</span>`;
        next.title = "音声の確認ステップへ進みます";
        return;
      }
      next.classList.add("is-needed");
      next.innerHTML = `<span class="hw-btn-ico" aria-hidden="true">${ICON.checkCircle}</span>文の確認完了`;
      next.title = "問題文と答えの確認を終えます。音声はまだ作りません";
      return;
    }
    next.innerHTML = state.questions.length
      ? `文の確認へ<span class="hw-btn-ico" aria-hidden="true">${ICON.next}</span>`
      : `<span class="hw-btn-ico" aria-hidden="true">${ICON.sparkle}</span>問題をつくる`;
  }

  function paintConfirmSummary() {
    const host = studio.querySelector("#hw-confirm-summary");
    if (!host) return;
    const title = studio.querySelector("#hw-title")?.value || "きょうのしゅくだい";
    const level = studio.querySelector("#hw-level")?.value || "beginner";
    const levelLabel = { beginner: "Beginner", intermediate: "Intermediate", advanced: "Advanced" }[level] || level;
    const due = studio.querySelector("#hw-due")?.value || "";
    const classIds = selectedClasses();
    const classRows = classIds.map((id) => {
      const found = state.classes.find((item) => item.id === id);
      const students = state.classStudents[id];
      const count = Array.isArray(students)
        ? students.length
        : (Number.isFinite(found?.bookedCount) ? found.bookedCount : null);
      return {
        id,
        title: found?.title || id,
        count,
        seatText: count != null && found?.capacity
          ? `${count}/${found.capacity}`
          : (count != null ? `${count}人` : ""),
      };
    });
    const { total, confirmed } = sentenceTotals();
    const words = state.pairs.length;
    const sharePublic = studio.querySelector("#hw-published")?.checked !== false;
    const audioDone = total > 0 && confirmed >= total && state.audioReady;
    const studentTotal = classRows.reduce((sum, row) => sum + (Number(row.count) || 0), 0);
    host.innerHTML = `
      <div class="hw-confirm-grid">
        <section class="hw-confirm-card">
          <div class="hw-confirm-card-head">
            <h4>宿題の内容</h4>
            <button type="button" class="hw-confirm-edit" data-confirm-edit="build">編集</button>
          </div>
          <strong class="hw-confirm-title">${escapeHtml(title)}</strong>
          <span class="hw-confirm-level">${escapeHtml(levelLabel)}</span>
          <div class="hw-confirm-stats">
            <span>${words} 単語</span>
            <span>${total} 問題</span>
            <span class="${audioDone ? "is-ok" : ""}">${confirmed}/${total} 音声確認済み</span>
          </div>
          <p class="hw-confirm-audio-note ${audioDone ? "is-ok" : ""}">${audioDone
            ? `<span aria-hidden="true">${ICON.checkCircle}</span>すべての音声を確認済み`
            : "音声確認がまだ終わっていません"}</p>
        </section>
        <section class="hw-confirm-card">
          <div class="hw-confirm-card-head">
            <h4>配信設定</h4>
            <button type="button" class="hw-confirm-edit" data-confirm-edit="assign">編集</button>
          </div>
          <dl class="hw-confirm-dl">
            <div><dt>クラス</dt><dd>${classRows.length
              ? classRows.map((row) => `${escapeHtml(row.title)}${row.seatText ? ` (${escapeHtml(row.seatText)})` : ""}`).join("、")
              : "未選択"}</dd></div>
            <div><dt>提出期日</dt><dd>${due ? escapeHtml(due) : "なし"}</dd></div>
            <div><dt>公開設定</dt><dd>${sharePublic ? "他の先生にも公開" : "非公開（自分だけ）"}</dd></div>
          </dl>
          <p class="hw-confirm-recipients">現在予約している生徒：${studentTotal}人</p>
        </section>
      </div>`;
    host.querySelectorAll("[data-confirm-edit]").forEach((btn) => {
      btn.onclick = () => {
        const target = btn.dataset.confirmEdit;
        if (target === "assign") setFlowStep("assign");
        else setFlowStep("build", { buildPhase: "phrases" });
      };
    });
  }

  function paintQuestions() {
    scheduleStudioResume();
      state.warnings = state.warnings.filter((warning) => !warning.includes("文をつくる問題は提案"));
    warningsEl.innerHTML = state.warnings.map((warning) => `<p class="hw-note">${escapeHtml(warning)}</p>`).join("");
    tools.hidden = !state.questions.length;
    const empty = studio.querySelector("#hw-empty");
    if (empty) empty.hidden = state.questions.length > 0;
    reviewEl.hidden = !state.questions.length;
    const draftBtn = studio.querySelector("#hw-draft");
    if (draftBtn) draftBtn.disabled = !state.questions.length || state.status === "assigned";
    const assignBtn = studio.querySelector("#hw-assign");
    if (assignBtn) {
      assignBtn.disabled = !readyForAssign() || !selectedClasses().length || state.status === "assigned";
    }
    paintWizardFoot();
    paintFlow();

    const tabs = wordTabs({ usedOnly: true });
    if (!tabs.some((tab) => tab.key === state.wordKey)) {
      state.wordKey = tabs[0]?.key || "";
    }
    if (state.wordKey) {
      const fallbackFilter = state.audioReady ? "needs" : "all";
      state.filter = state.wordFilters[state.wordKey] || state.filter || fallbackFilter;
      state.wordFilters[state.wordKey] = state.filter;
    }

    const wordBarEl = studio.querySelector("#hw-word-bar");
    const wordTabsEl = studio.querySelector("#hw-word-tabs");
    const wordKindsEl = studio.querySelector("#hw-word-bar-kinds");
    const wordFilterLabel = studio.querySelector("#hw-word-filter-label");
    const wordSubfilters = studio.querySelector(".hw-word-subfilters");
    if (wordBarEl && wordTabsEl) {
      const showBar = state.questions.length > 0;
      const showWords = showBar && tabs.length > 0;
      // Keep the bar visible whenever questions exist so 生徒画面 stays beside 種類.
      wordBarEl.hidden = !showBar;
      if (wordKindsEl) wordKindsEl.hidden = !showWords;
      const wordButtons = showWords
        ? tabs.map((tab) => {
          // Show pending dots in both text-confirm and audio-confirm phases.
          const inTab = (question) => tab.key === "all" || question.type === tab.key;
          const pendingHere = state.questions.some((question) => inTab(question) && needsConfirm(question));
          const confirmedHere = !pendingHere
            && state.questions.some((question) => inTab(question));
          const on = state.wordKey === tab.key;
          const statusIco = confirmedHere
            ? `<span class="hw-word-status" aria-hidden="true">${ICON.check}</span>`
            : "";
          const pendingDot = pendingHere
            ? `<span class="hw-word-dot" aria-hidden="true"></span>`
            : "";
          return `<button type="button" class="hw-word-tab${on ? " is-current" : ""}${pendingHere ? " has-pending" : ""}${confirmedHere ? " is-confirmed" : ""}" data-word="${escapeHtml(tab.key)}" role="tab" aria-selected="${on ? "true" : "false"}" title="${escapeHtml(tab.en)}${pendingHere ? "（未確認あり）" : confirmedHere ? "（確認済）" : ""}">${escapeHtml(tab.ja)}${statusIco}${pendingDot}</button>`;
        }).join("")
        : "";
      wordTabsEl.innerHTML = wordButtons;
    }

    if (wordSubfilters) {
      wordSubfilters.hidden = state.buildPhase === "phrases" || !state.questions.length;
    }

    const scoped = questionsForWord(state.wordKey);
    const wordLabel = tabs.find((tab) => tab.key === state.wordKey)?.ja || state.wordKey || "この単語";
    if (wordFilterLabel) {
      wordFilterLabel.textContent = `「${wordLabel}」のフィルタ`;
    }

    const reviewingVoice = state.audioReady && state.buildPhase !== "phrases";
    const needsCount = reviewingVoice
      ? scoped.filter(({ question }) => needsConfirm(question)).length
      : 0;
    const doneCount = reviewingVoice
      ? scoped.filter(({ question }) => Boolean(question.approved)).length
      : 0;
    studio.querySelectorAll("[data-filter]").forEach((button) => {
      const key = button.dataset.filter;
      const on = key === state.filter;
      button.classList.toggle("is-current", on);
      button.setAttribute("aria-selected", on ? "true" : "false");
      if (key === "all") {
        button.classList.remove("has-pending");
        button.innerHTML = `<span class="hw-filter-ico" aria-hidden="true">${ICON.grid}</span>すべて<span class="hw-filter-count">${scoped.length}</span>`;
      } else if (key === "needs") {
        button.classList.toggle("has-pending", needsCount > 0);
        button.innerHTML = `<span class="hw-filter-ico" aria-hidden="true">${ICON.clock}</span>未確認<span class="hw-filter-count">${needsCount}</span>${needsCount > 0 ? `<span class="hw-filter-dot" aria-hidden="true"></span>` : ""}`;
      } else if (key === "done") {
        button.classList.remove("has-pending");
        button.innerHTML = `<span class="hw-filter-ico" aria-hidden="true">${ICON.check}</span>確認済<span class="hw-filter-count">${doneCount}</span>`;
      }
    });
    const confirmAllBtn = studio.querySelector("#hw-confirm-all-word");
    if (confirmAllBtn) {
      const canBulk = reviewingVoice && state.status !== "assigned" && needsCount > 0;
      confirmAllBtn.hidden = !reviewingVoice || state.status === "assigned";
      confirmAllBtn.disabled = !canBulk;
    }

    const visible = scoped.filter(({ question }) => {
      if (!reviewingVoice) return true;
      if (state.filter === "needs") return needsConfirm(question);
      if (state.filter === "done") return Boolean(question.approved);
      return true;
    });
    listEl.innerHTML = visible.length
      ? visible.map(({ question, index }) => collapsedCardHtml(question, index, {
        voice: voiceStateFor(question),
        active: state.editor?.index === index,
        wordKey: "all",
        audioReady: reviewingVoice,
      })).join("")
      : `<p class="hw-note">${!reviewingVoice && state.filter !== "all"
        ? "文と問題を確認したら「すべての文と問題を確認した。」を押してください。"
        : state.filter === "needs"
          ? `「${escapeHtml(wordLabel)}」の音声は全て確認済みです。`
          : `「${escapeHtml(wordLabel)}」には、この条件の問題はありません。`}</p>`;

  }


  async function save(mode) {
    const pending = state.questions.some((question) => !question.approved);
    if (!state.questions.length) {
      setStatus("bad", "先に英語を入れて「問題をつくる」を押してください。");
      return;
    }
    if (mode === "assigned" && pending) {
      setStatus("bad", "すべての問題の音声を確認してから出してください。");
      return;
    }
    if (mode === "assigned" && (!state.audioReady || missingVoiceLines().length)) {
      setStatus("bad", "先に「すべての文と問題を確認した。」を押して声を用意してから出してください。");
      return;
    }
    const classIds = selectedClasses();
    if (mode === "assigned" && !classIds.length) {
      setStatus("bad", "出すクラスを選んでください。");
      return;
    }
    if (!options.callFunction) {
      setStatus("bad", "保存できませんでした。ページを再読み込みしてからもう一度お試しください。");
      return;
    }
    const draftButtons = [studio.querySelector("#hw-draft")].filter(Boolean);
    const assignBtn = studio.querySelector("#hw-assign");
    if (mode === "draft") draftButtons.forEach((btn) => { btn.disabled = true; });
    if (mode === "assigned" && assignBtn) assignBtn.disabled = true;
    if (mode === "draft") setDraftHeadStatus("", "保存しています…");
    else setStatus("", "出しています…");
    try {
      const allApproved = state.questions.length > 0 && state.questions.every((question) => question.approved);
      const voiceReady = Boolean(allApproved && state.audioReady && !missingVoiceLines().length);
      const sharePublic = studio.querySelector("#hw-published")?.checked !== false;
      const packBase = {
        id: state.draftId || "",
        title: studio.querySelector("#hw-title").value,
        level: studio.querySelector("#hw-level").value,
        dueOn: studio.querySelector("#hw-due").value,
        vocab: state.pairs,
        questions: state.questions,
        settings: settings(),
      };
      let result;
      if (mode === "draft") {
        // Explicit draft button: private My Library only — never publish from here.
        result = await options.callFunction("saveHomeworkPack", {
          ...packBase,
          status: "draft",
          classIds: [],
          published: false,
          libraryReady: creationComplete(),
        });
        state.draftId = result.id || state.draftId;
        state.status = "draft";
      } else {
        // Creation must be complete before send. Publish only when the share box is checked.
        // Always keep a My Library copy, then send a separate assigned copy to the class.
        if (!creationComplete()) {
          setStatus("bad", assignBlockReason());
          return;
        }
        // Teacher confirmation often uses local IndexedDB. Re-publish clips so students can load them.
        setStatus("ok", "宿題を生徒に送信しています・・・");
        const voiceLines = [...linesForQuestions(state.questions)];
        // Force re-publish so short/corrupt remote clips cannot block student playback.
        const sync = await syncHomeworkVoiceRemote(voiceLines, options.db, { force: true });
        if (sync.missing.length || sync.failed.length) {
          setStatus(
            "bad",
            `音声の共有に失敗しました（未共有 ${(sync.missing.length || 0) + (sync.failed.length || 0)}件）。音声の確認画面で「再試行」を押してから送ってください。`,
          );
          return;
        }
        const template = await options.callFunction("saveHomeworkPack", {
          ...packBase,
          status: "draft",
          classIds: [],
          published: sharePublic === true,
          libraryReady: true,
        });
        state.draftId = template.id || state.draftId;
        result = await options.callFunction("assignHomeworkFromTemplate", {
          templateId: state.draftId,
          classIds,
          dueOn: packBase.dueOn,
        });
        result = {
          ...result,
          id: state.draftId,
          published: sharePublic,
        };
        state.status = "assigned";
      }
      state.dirty = false;
      if (mode === "draft") {
        setDraftHeadStatus("ok", "マイライブラリに下書き保存しました（非公開・未配信）");
        paintQuestions();
      } else {
        const count = Number(result.assigneeCount) || 0;
        const sentMessage = sharePublic
          ? (count > 0
            ? `宿題を送りました（${count}人・他の先生にも公開）`
            : "宿題を送りました（他の先生にも公開）")
          : (count > 0
            ? `宿題を送りました（${count}人・マイライブラリに保存）`
            : "宿題を送りました（マイライブラリに保存）");
        state.flowStep = "confirm";
        paintQuestions();
        paintConfirmSummary();
        setStatus("ok", sentMessage);
        if (typeof options.openLibrary === "function") {
          window.setTimeout(() => {
            options.openLibrary({
              tab: "mine",
              notice: sentMessage,
            });
          }, 900);
        }
      }
    } catch (error) {
      console.error("[homework-studio] save failed", error);
      if (mode === "draft") setDraftHeadStatus("bad", error?.message || "保存に失敗しました。");
      else setStatus("bad", error?.message || "保存に失敗しました。");
    } finally {
      if (mode === "draft") {
        draftButtons.forEach((btn) => {
          btn.disabled = !state.questions.length || state.status === "assigned";
        });
      }
      if (mode === "assigned" && assignBtn) {
        assignBtn.disabled = state.status === "assigned"
          || !selectedClasses().length
          || !readyForAssign();
      }
    }
  }

  function openPreview() {
    if (!state.questions.length) return;
    unlockHomeworkAudio();
    studio.hidden = true;
    stage.hidden = false;
    const byId = new Map(state.questions.map((question) => [question.id, question]));
    mountHomeworkPlayer(stage, {
      title: studio.querySelector("#hw-title").value,
      questions: state.questions.map(toPublic),
      db: options.db,
      generateVoice: false,
      grade: async (id, payload) => {
        const question = byId.get(id);
        if (payload.kind === "matching-done") return { correct: true, solution: "" };
        if (payload.kind === "pair") return gradeAnswer(question, payload);
        return gradeAnswer(question, payload.answer);
      },
      onClose: () => {
        stopPrompt();
        stage.hidden = true;
        stage.replaceChildren();
        studio.hidden = false;
      },
    });
  }

  function applyEditor(pack) {
    state.draftId = pack.id || "";
    state.status = pack.status || "draft";
    state.questions = (pack.questions || []).map((question) => ({
      ...question,
      approved: Boolean(question.approved),
      review: !question.approved,
    }));
    state.pairs = pack.vocab || [];
    state.warnings = pack.status === "assigned" ? ["出した宿題は変更できません。"] : [];
    studio.querySelector("#hw-title").value = pack.title || "きょうのしゅくだい";
    if (lessonText) {
      const fromLesson = (pack.questions || []).some((question) => question.source === "lesson");
      const lines = fromLesson
        ? [...new Set((pack.vocab || []).map((pair) => String(pair.en || "").trim()).filter(Boolean))]
        : [];
      lessonText.value = lines.join("\n");
    }
    if (pack.level) studio.querySelector("#hw-level").value = pack.level;
    if (pack.settings?.types) applyTypeToggles(pack.settings.types);
    studio.querySelector("#hw-due").value = pack.dueOn || "";
    state.audioReady = false;
    state.audioBuilding = false;
    state.phrasesConfirmed = false;
    state.voiceGenFailed = false;
    state.buildPhase = "create";
    state.filter = "all";
    state.wordKey = "";
    state.wordFilters = {};
    audioReviewed.clear();
    heardLines.clear();
    retryNeedsRecheck.clear();
    lineBusy.clear();
    regenQueue.clear();
    voiceBusy.clear();
    voiceReadings.clear();
    const savedReadings = pack.settings?.voiceReadings || pack.voiceReadings || {};
    Object.entries(savedReadings).forEach(([key, value]) => {
      const spoken = normalizeSpeakAs(value);
      if (key && spoken) voiceReadings.set(String(key), spoken);
    });
    state.dirty = false;
    state.flowStep = "build";
    paintQuestions();
  }

  bindLearnyDatePicker(studio.querySelector("#hw-due"));
  await loadClasses();
  if (options.initialPack) {
    applyEditor(options.initialPack);
    // Keep 「他の先生にも公開」 on by default — it applies only when sending, not to drafts.
    const published = studio.querySelector("#hw-published");
    if (published) published.checked = true;
    if (Array.isArray(options.initialPack.classIds) && options.initialPack.classIds.length) {
      options.initialPack.classIds.map(String).forEach((id) => pickedClassIds.add(id));
      paintClassPicker();
      paintClassStudents();
    }
    if (options.initialPack.audioReady || options.initialPack.phrasesConfirmed) {
      state.phrasesConfirmed = true;
    }
    if (options.initialPack.audioReady) {
      state.audioReady = true;
      state.buildPhase = "audio";
      const lines = [...linesForQuestions(state.questions)];
      markLinesHeard(lines);
      acceptReusableRetryLines();
    } else if (state.phrasesConfirmed) {
      state.buildPhase = "audio";
    } else if (state.questions.length) {
      state.buildPhase = "phrases";
    }
    if (options.initialPack.voiceGenFailed) state.voiceGenFailed = true;
    if (Array.isArray(options.initialPack.heardLines)) {
      options.initialPack.heardLines.forEach((key) => heardLines.add(key));
    }
    const resumeStep = options.initialPack.flowStep;
    if (resumeStep && resumeStep !== "build") {
      state.flowStep = resumeStep;
      paintFlow();
      paintQuestions();
      if (resumeStep === "assign") paintClassStudents();
      if (resumeStep === "confirm") paintConfirmSummary();
    } else if (options.initialPack.buildPhase) {
      state.buildPhase = options.initialPack.buildPhase;
      paintFlow();
    }
  }
  rememberStudio();

  async function studentsForClass(classId) {
    if (state.classStudents[classId]) return state.classStudents[classId];
    if (options.lab || !options.db || classId === "lab-class") {
      const demo = [
        { id: "lab-1", name: "プレビュー生徒 A" },
        { id: "lab-2", name: "プレビュー生徒 B" },
        { id: "lab-3", name: "プレビュー生徒 C" },
      ];
      state.classStudents[classId] = demo;
      return demo;
    }
    try {
      const snap = await getDocs(query(collection(options.db, "bookings"), where("classId", "==", classId)));
      const rows = [];
      const seen = new Set();
      for (const item of snap.docs) {
        const data = item.data();
        if (data.status !== "booked" || !data.studentId || seen.has(data.studentId)) continue;
        seen.add(data.studentId);
        let name = data.studentName;
        if (!name) {
          try {
            const user = await getDoc(doc(options.db, "users", data.studentId));
            name = user.data()?.displayName || "生徒";
          } catch {
            name = "生徒";
          }
        }
        rows.push({ id: data.studentId, name: String(name || "生徒") });
      }
      rows.sort((a, b) => a.name.localeCompare(b.name, "ja"));
      state.classStudents[classId] = rows;
      return rows;
        } catch (error) {
      console.warn("class students", classId, error);
      state.classStudents[classId] = [];
      return [];
    }
  }

  async function paintClassStudents() {
    const host = studio.querySelector("#hw-class-students");
    const pills = studio.querySelector("#hw-assign-pills");
    const summary = studio.querySelector("#hw-students-summary");
    if (!host) return;
    const selected = selectedClasses();
    studio.querySelectorAll(".hw-class-card").forEach((card) => {
      const input = card.querySelector("[data-class]");
      card.classList.toggle("is-on", Boolean(input?.checked));
    });
    paintWizardFoot();
    if (!selected.length) {
      if (summary) summary.hidden = true;
      if (pills) {
        pills.hidden = true;
        pills.innerHTML = "";
      }
      host.innerHTML = `<p class="hw-assign-students-empty">クラスを選ぶと配信先が出ます。</p>`;
      return;
    }
    host.innerHTML = `<p class="hw-assign-students-loading">生徒を読み込み中…</p>`;
    if (pills) pills.hidden = true;
    const groups = [];
    for (const classId of selected) {
      const meta = state.classes.find((item) => item.id === classId);
      const students = await studentsForClass(classId);
      const countEl = [...studio.querySelectorAll("[data-class-count]")].find((el) => el.getAttribute("data-class-count") === classId);
      if (countEl) countEl.textContent = `${students.length}人`;
      groups.push({
        id: classId,
        title: meta?.title || classId,
        students,
      });
    }
    // Selection may have changed while awaiting.
    if (selectedClasses().join(",") !== selected.join(",")) return;
    const total = groups.reduce((sum, group) => sum + group.students.length, 0);
    if (summary) summary.hidden = true;
    if (pills) {
      pills.hidden = false;
      pills.innerHTML = `
        <span class="hw-assign-pill is-class">${groups.length} クラス</span>
        <span class="hw-assign-pill is-people">${total} 人</span>`;
    }
    host.innerHTML = groups.map((group) => `
      <section class="hw-student-group">
        <div class="hw-student-group-head">
          <strong>${escapeHtml(group.title)}</strong>
          <span>${group.students.length}人</span>
        </div>
        ${group.students.length
          ? `<ul class="hw-student-list">${group.students.map((student, index) => `
              <li class="hw-student-chip">
                <span class="hw-student-avatar" aria-hidden="true">${escapeHtml((student.name || "?").slice(0, 1))}</span>
                <span class="hw-student-name">${escapeHtml(student.name)}</span>
                <span class="hw-student-index">${index + 1}</span>
              </li>`).join("")}</ul>`
          : `<p class="hw-assign-students-empty">予約している生徒はまだいません。</p>`}
      </section>`).join("");
    paintWizardFoot();
  }

  function selectableClasses() {
    const todayKey = jstKey(new Date());
    const mineOnly = state.viewerRole !== "owner" || state.classScope !== "all";
    return state.classes
      .filter((item) => {
        if (item.status === "cancelled" || item.status === "draft") return false;
        if (!item.startsAt) return false;
        if (jstKey(item.startsAt) < todayKey) return false;
        if (mineOnly && item.teacherId !== options.uid) return false;
        return true;
      })
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  }

  function classHaystack(item) {
    const parts = jstParts(item.startsAt);
    const weekday = WEEKDAY_JA[parts.weekday] || "";
    const dateLabel = `${Number(parts.year)}年${Number(parts.month)}月${Number(parts.day)}日`;
    return [
      item.title,
      item.teacherName,
      dateLabel,
      `${Number(parts.month)}/${Number(parts.day)}`,
      weekday,
      clockLabel(item.startsAt),
      item.endsAt ? clockLabel(item.endsAt) : "",
      jstKey(item.startsAt),
    ].join(" ").toLocaleLowerCase("ja");
  }

  function classTimeLabel(item) {
    const parts = item.startsAt ? jstParts(item.startsAt) : null;
    const date = parts ? `${Number(parts.month)}/${Number(parts.day)}` : "";
    const start = clockLabel(item.startsAt);
    const end = item.endsAt ? clockLabel(item.endsAt) : "";
    const time = start && end && end !== start ? `${start}-${end}` : (start || "時間未定");
    return date ? `${date} ${time}` : time;
  }

  function classCountLabel(item) {
    const students = state.classStudents[item.id];
    if (Array.isArray(students)) return `${students.length}人`;
    if (Number.isFinite(item.bookedCount)) return `${item.bookedCount}人`;
    return "…";
  }

  function prefetchClassCounts(items) {
    items.forEach((item) => {
      if (countRequested.has(item.id)) return;
      countRequested.add(item.id);
      studentsForClass(item.id).then((students) => {
        const countEl = studio.querySelector(`[data-class-count="${CSS.escape(item.id)}"]`);
        if (countEl) countEl.textContent = `${students.length}人`;
      }).catch(() => {});
    });
  }

  function paintClassPicker() {
    const host = studio.querySelector("#hw-classes");
    if (!host) return;
    const isOwner = state.viewerRole === "owner";
    const scopeBar = studio.querySelector("#hw-class-scope");
    if (scopeBar) scopeBar.hidden = !isOwner;
    scopeBar?.querySelectorAll("[data-class-scope]").forEach((button) => {
      const on = (button.dataset.classScope || "mine") === (isOwner ? state.classScope : "mine");
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });
    const pool = selectableClasses();
    const queryText = studio.querySelector("#hw-class-search")?.value.trim().toLocaleLowerCase("ja") || "";
    const shown = queryText ? pool.filter((item) => classHaystack(item).includes(queryText)) : pool;
    const note = studio.querySelector("#hw-class-scope-note");
    if (note) {
      note.textContent = shown.length ? `${shown.length}件` : "0件";
    }
    const pastCount = state.classes.filter((item) => {
      if (!item.startsAt || item.status === "cancelled" || item.status === "draft") return false;
      if (jstKey(item.startsAt) >= jstKey(new Date())) return false;
      if (!(isOwner && state.classScope === "all") && item.teacherId !== options.uid) return false;
      return true;
    }).length;
    if (!shown.length) {
      host.innerHTML = `<p class="hw-class-empty">${queryText
        ? `「${escapeHtml(queryText)}」に一致するクラスはありません。`
        : "今日以降のクラスはありません。"}</p>${pastCount && !queryText
        ? `<p class="hw-class-past-note">終了した${pastCount}件は表示していません。</p>`
        : ""}`;
      return;
    }
    const todayKey = jstKey(new Date());
    const tomorrowKey = shiftJstKey(todayKey, 1);
    const thisWeek = mondayKey(todayKey);
    const nextWeek = shiftJstKey(thisWeek, 7);
    const groups = new Map();
    shown.forEach((item) => {
      const key = jstKey(item.startsAt);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    const selected = new Set(selectedClasses());
    host.innerHTML = [...groups.entries()].map(([key, items]) => {
      const parts = jstParts(new Date(`${key}T12:00:00+09:00`));
      const weekday = WEEKDAY_JA[parts.weekday] || "";
      let relation = "それ以降";
      if (key === todayKey) relation = "今日";
      else if (key === tomorrowKey) relation = "明日";
      else if (mondayKey(key) === thisWeek) relation = "今週";
      else if (mondayKey(key) === nextWeek) relation = "来週";
      return `<section class="hw-class-day${key === todayKey ? " is-today" : ""}">
        <div class="hw-class-day-mark" aria-hidden="true">
          <span>${Number(parts.month)}月</span>
          <strong>${Number(parts.day)}</strong>
          <span>${escapeHtml(weekday)}</span>
        </div>
        <div class="hw-class-day-list">
          <p class="hw-class-day-kicker">${relation}</p>
          ${items.map((item) => {
            const on = selected.has(item.id);
            const teacher = isOwner && state.classScope === "all" && item.teacherName
              ? `<span class="hw-class-teacher">${escapeHtml(item.teacherName)}</span>`
              : "";
            return `<label class="hw-class-card${on ? " is-on" : ""}">
              <input data-class type="checkbox" value="${escapeHtml(item.id)}"${on ? " checked" : ""}>
              <span class="hw-class-card-body">
                <span class="hw-class-when">${escapeHtml(classTimeLabel(item))}</span>
                <strong>${escapeHtml(item.title)}</strong>
                ${teacher}
                <small data-class-count="${escapeHtml(item.id)}">${escapeHtml(classCountLabel(item))}</small>
              </span>
            </label>`;
          }).join("")}
        </div>
      </section>`;
    }).join("") + (pastCount && !queryText
      ? `<p class="hw-class-past-note">終了した${pastCount}件は表示していません。</p>`
      : "");
    prefetchClassCounts(pool);
  }

  async function loadClasses() {
    const host = studio.querySelector("#hw-classes");
    if (!host) return;
    if (options.lab || !options.db) {
      state.viewerRole = options.role || "owner";
      state.classes = labAssignableClasses(options.uid || "lab");
      pickedClassIds.add("lab-today");
      paintClassPicker();
      paintClassStudents();
      return;
    }
    const me = await getDoc(doc(options.db, "users", options.uid));
    state.viewerRole = me.data()?.role || options.role || "";
    const classQuery = state.viewerRole === "owner"
      ? query(collection(options.db, "classes"), where("status", "==", "open"))
      : query(collection(options.db, "classes"), where("teacherId", "==", options.uid));
    const snap = await getDocs(classQuery);
    state.classes = snap.docs.map((item) => mapAssignableClass(item.id, item.data()));
    state.classStudents = {};
    paintClassPicker();
    paintClassStudents();
  }
}

function vocabNorm(value) {
  return String(value || "").trim().toLowerCase();
}

function questionVocabKeys(question) {
  const raw = String(question?.vocabKey || "").trim();
  if (raw) {
    return raw.split(",").map((part) => vocabNorm(part)).filter(Boolean);
  }
  if (question?.type === "matching") {
    return (question.right || []).map((item) => vocabNorm(item.text)).filter(Boolean);
  }
  if (question?.answer && !Array.isArray(question.answer)) {
    return [vocabNorm(question.answer)].filter(Boolean);
  }
  if (question?.display) return [vocabNorm(question.display)].filter(Boolean);
  return [];
}

function questionBelongsToWord(question, wordKey) {
  if (!wordKey || wordKey === "all") return true;
  const target = vocabNorm(wordKey);
  return questionVocabKeys(question).includes(target);
}

function matchingPairForWord(question, wordKey) {
  if (question?.type !== "matching") return null;
  const target = vocabNorm(wordKey);
  if (!target || target === "all") {
    const first = question.pairs?.[0];
    if (!first) return null;
    return {
      ja: question.left?.find((item) => item.id === first.leftId)?.text || "",
      en: question.right?.find((item) => item.id === first.rightId)?.text || "",
      extra: Math.max(0, (question.pairs?.length || 0) - 1),
    };
  }
  const right = (question.right || []).find((item) => vocabNorm(item.text) === target);
  if (!right) return null;
  const pair = (question.pairs || []).find((item) => item.rightId === right.id);
  const ja = question.left?.find((item) => item.id === pair?.leftId)?.text || "";
  return {
    ja,
    en: right.text || "",
    extra: Math.max(0, (question.pairs?.length || 0) - 1),
  };
}

function needsConfirm(question) {
  return !question.approved;
}

const ICON = {
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 10 6 6 6-6"/></svg>',
  left: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  right: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  regen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8"/><path d="M20 4v4h-4"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 16"/><path d="M4 20v-4h4"/></svg>',
  repeat: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h13"/><path d="m14 5 3 3-3 3"/><path d="M20 16H7"/><path d="m10 13-3 3 3 3"/></svg>',
  remove: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M8 7l1 12h6l1-12"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6.5v11l9-5.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 6h3.5v12H7zm6.5 0H17v12h-3.5z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.2"/></svg>',
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4.5L19 9.5 14.5 5 4 15.5V20z"/><path d="m13.8 5.7 4.5 4.5"/></svg>',
  speaker: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h3l5 4V6L7 10H4z"/><path d="M15.5 9.5a3.2 3.2 0 0 1 0 5"/><path d="M17.5 7.2a6 6 0 0 1 0 9.6"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5 9.5 17 19 7.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  checkCircle: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m8 12.2 2.8 2.8L16.5 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  help: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9.6 9.2a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.3.9-1.3 1.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="12" cy="16.6" r="1.05" fill="currentColor"/></svg>',
  clock: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7.5V12l3 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  grid: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/></svg>',
  eye: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.6-6.5 9.5-6.5S21.5 12 21.5 12 17.9 18.5 12 18.5 2.5 12 2.5 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.75" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>',
  send: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12 20 4l-6.5 16-2.2-6.3L4 12z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  users: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 18.5c1.2-2.6 3.2-4 5.5-4s4.3 1.4 5.5 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="17" cy="9" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M15.2 18.5c.7-1.6 1.8-2.6 3.3-2.9" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  calendar: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 3.5v3M16 3.5v3M4 9.5h16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10M14 4v6M8 14v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  tags: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5V5.8A1.8 1.8 0 0 1 5.8 4H12l8 8-7.2 7.2L4 12.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="9" cy="9" r="1.2"/></svg>',
  paste: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="12" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10 7V5.8A1.8 1.8 0 0 1 11.8 4h2.4A1.8 1.8 0 0 1 16 5.8V7" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M5 11V8.8A1.8 1.8 0 0 1 6.8 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  sparkle: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 13.6 9l5.4 1.6-5.4 1.6L12 17.8l-1.6-5.6L5 10.6 10.4 9 12 3.5z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M18.5 15.5 19.2 18l2.3.7-2.3.7-.7 2.3-.7-2.3-2.3-.7 2.3-.7.7-2.3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>',
  doc: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3.5h7l4 4V20a1.5 1.5 0 0 1-1.5 1.5h-9.5A1.5 1.5 0 0 1 5.5 20V5A1.5 1.5 0 0 1 7 3.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 3.5V8h4.5M8.5 12h7M8.5 15.5h7" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
  signal: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 17.5v-3M10 17.5v-6M15 17.5v-9M20 17.5v-12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  hash: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 7 19M17 5l-2 14M4.5 9.5h15M3.5 14.5h15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4.5h11.5L19.5 7.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V6A1.5 1.5 0 0 1 5 4.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 4.5v5h7v-5M8 19v-6.5h8V19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  grip: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="7" r="1.3" fill="currentColor"/><circle cx="15" cy="7" r="1.3" fill="currentColor"/><circle cx="9" cy="12" r="1.3" fill="currentColor"/><circle cx="15" cy="12" r="1.3" fill="currentColor"/><circle cx="9" cy="17" r="1.3" fill="currentColor"/><circle cx="15" cy="17" r="1.3" fill="currentColor"/></svg>',
  mcq: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="5" width="16" height="3.5" rx="1.5"/><rect x="4" y="10.5" width="16" height="3.5" rx="1.5"/><rect x="4" y="16" width="16" height="3.5" rx="1.5"/></svg>',
  match: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h6M13 7h6M5 17h6M13 17h6M11 7l2 10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  spell: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19V5h5.5a3.5 3.5 0 0 1 0 7H5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 12h5M14 19V5h4a3 3 0 0 1 0 6h-4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  sentence: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h10M4 17h13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  book: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15.5H7.5A2.5 2.5 0 0 0 5 21V5.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 7.5h6.5M9 11h4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
};

const TYPE_ICON = {
  multipleChoice: ICON.mcq,
  matching: ICON.match,
  spelling: ICON.spell,
  sentence: ICON.sentence,
};

const TYPE_TONE = {
  multipleChoice: "is-mcq",
  matching: "is-match",
  spelling: "is-spell",
  sentence: "is-sentence",
};

function voiceBadge(state) {
  if (state === "locked") return `<span class="hw-voice-badge is-wait">未作成</span>`;
  if (state === "busy") return `<span class="hw-voice-badge is-busy">生成中</span>`;
  if (state === "error") return `<span class="hw-voice-badge is-error">生成エラー</span>`;
  if (state === "ready") return `<span class="hw-voice-badge is-ready">確認済み</span>`;
  if (state === "stale") return `<span class="hw-voice-badge is-wait">確認待ち</span>`;
  return `<span class="hw-voice-badge is-missing">音声未生成</span>`;
}

function voiceHint(state) {
  if (state === "busy") return "新しい音声を作っています。終わるまでお待ちください。";
  if (state === "error") return "音声の生成に失敗しました。もう一度作り直してください。";
  if (state === "ready") return "このフレーズの音声は確認済みです。";
  if (state === "stale") return "再生すると、その文・単語は確認済みになります。";
  return "まだ音声がありません。「音声を作り直す」で生成できます。";
}

function drawerStatusHtml(question, voice) {
  if (question.approved && voice === "ready") {
    return `<span class="hw-soft-badge is-ok">確認済み</span>`;
  }
  const labels = [];
  if (!question.approved) labels.push(`<span class="hw-soft-badge is-wait">確認待ち</span>`);
  else labels.push(`<span class="hw-soft-badge is-ok">内容は確認済み</span>`);
  if (voice === "error") labels.push(`<span class="hw-soft-badge is-error">生成エラー</span>`);
  else if (voice === "busy") labels.push(`<span class="hw-soft-badge is-busy">生成中</span>`);
  else if (voice === "missing" || voice === "locked") labels.push(`<span class="hw-soft-badge is-wait">音声未生成</span>`);
  else if (voice === "ready") labels.push(`<span class="hw-soft-badge is-ok">音声の確認済み</span>`);
  else labels.push(`<span class="hw-soft-badge is-wait">音声の確認待ち</span>`);
  return labels.join("");
}

function statusLabelsHtml(question, voice) {
  return drawerStatusHtml(question, voice);
}

function previewLines(question, wordKey = "all") {
  if (question.type === "sentence") {
    return {
      ja: question.promptJa || "",
      en: question.display || "",
    };
  }
  if (question.type === "multipleChoice") {
    if (question.lessonKind === "en-to-ja") {
      return { ja: question.answer || "", en: question.promptEn || question.display || "" };
    }
    return { ja: question.promptJa || "", en: question.answer || "" };
  }
  if (question.type === "spelling") {
    return { ja: question.promptJa || "", en: question.display || question.answer || "" };
  }
  if (question.type === "matching") {
    const pair = matchingPairForWord(question, wordKey);
    if (!pair) return { ja: question.promptJa || "", en: "" };
    const more = pair.extra > 0 ? ` ほか${pair.extra}` : "";
    return { ja: pair.ja || question.promptJa || "", en: pair.en ? `${pair.en}${more}` : "" };
  }
  return { ja: question.promptJa || "", en: "" };
}

function collapsedCardHtml(question, index, options = {}) {
  const audioReady = Boolean(options.audioReady);
  const pending = audioReady && needsConfirm(question);
  const voice = options.voice || "missing";
  const lines = previewLines(question, options.wordKey || "all");
  const typeTone = TYPE_TONE[question.type] || "";
  const tone = pending ? "is-pending" : (audioReady && question.approved) ? "is-confirmed" : "is-ready";
  const status = audioReady
    ? (question.approved
      ? `<span class="hw-pill is-ok"><span class="hw-pill-ico" aria-hidden="true">${ICON.check}</span>確認済</span>`
      : `<span class="hw-pill is-warn"><span class="hw-pill-ico" aria-hidden="true">${ICON.clock}</span>未確認</span>`)
    : "";
  const audio = audioReady
    ? `<span class="hw-card-audio">${voice === "ready" ? "音声OK" : voice === "error" ? "エラー" : "音声待ち"}</span>`
    : "";
  return `<article class="hw-card is-clickable ${tone} ${typeTone}${options.active ? " is-active" : ""}" data-index="${index}" tabindex="0" role="button" aria-label="Q${index + 1} を編集・確認">
    <div class="hw-card-top">
      <div class="hw-card-meta">
        <span class="hw-q-num">Q${index + 1}</span>
        <span class="hw-type-pill"><span class="hw-type-pill-ico" aria-hidden="true">${TYPE_ICON[question.type] || ICON.grid}</span>${TYPE_LABEL[question.type] || "問題"}</span>
        ${status}
      </div>
      <details class="hw-menu">
        <summary class="hw-icon-btn" aria-label="メニュー">${ICON.more}</summary>
        <div class="hw-menu-panel" role="menu">
          <button type="button" data-act="up" role="menuitem">上へ</button>
          <button type="button" data-act="down" role="menuitem">下へ</button>
          <button type="button" data-act="regen" role="menuitem">作り直す</button>
          <button type="button" data-act="remove" role="menuitem">けす</button>
        </div>
      </details>
    </div>
    <p class="hw-card-ja">${escapeHtml(lines.ja) || "—"}</p>
    <p class="hw-card-en">${escapeHtml(lines.en) || "—"}</p>
    ${audio ? `<div class="hw-card-foot">${audio}</div>` : ""}
  </article>`;
}

function summaryHtml(question) {
  if (question.type === "multipleChoice") {
    return `<div class="hw-choices-preview">${(question.choices || []).map((choice) => `<span class="hw-chip${choice === question.answer ? " is-key" : ""}">${escapeHtml(choice)}</span>`).join("")}</div>`;
  }
  if (question.type === "matching") {
    return `<div class="hw-match-preview">${(question.pairs || []).map((pair) => {
      const ja = question.left.find((item) => item.id === pair.leftId)?.text || "";
      const en = question.right.find((item) => item.id === pair.rightId)?.text || "";
      return `<p class="hw-key">${escapeHtml(ja)} = ${escapeHtml(en)}</p>`;
    }).join("")}</div>`;
  }
  if (question.type === "spelling") return `<p class="hw-key">${escapeHtml(question.display || question.answer || "")}</p>`;
  return "";
}
