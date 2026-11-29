import { collection, doc, getDoc, getDocs, query, where } from "https://www.gstatic.com/firebasejs/11.0.1/firebase-firestore.js";
import { generateHomework, gradeAnswer, toPublic } from "./homework-engine.js?v=20261113-lesson";
import { confirmAction } from "./ui-confirm.js?v=20261031-hw-voicefix";
import { linesForQuestions, syncHomeworkVoiceRemote } from "./homework-voice-bank.js?v=20261128-nofeedback";
import { unlockHomeworkAudio } from "./homework-audio.js?v=20261128-nofeedback";
import { homeworkClass, setHomeworkClass } from "./teacher-context.js?v=20261106-teacher";
import { withHubLoading } from "./hub-loading.js?v=20261129-immersive10";

const CACHE = "20261129-immersive10";
const RESUME_KEY = "gc-hw-resume";
const HUB_ACTION_KEY = "gc-hub-action";
const HISTORY_KIND = "gcHwHub";

/**
 * Homework studio focus: collapse the desktop sidebar rail (no overlay/scrim).
 * Account controls stay in the sidebar; header utilities stay in the top bar.
 */
export function setHomeworkStudioFocus(on) {
  const hub = document.getElementById("platform-hub");
  if (!hub) return;

  // Drop legacy overlay chrome if a prior session left it behind.
  hub.querySelector(".gc-hw-chrome-toggle")?.remove();
  hub.querySelector(".gc-hw-chrome-scrim")?.remove();
  hub.querySelector(".gc-side-user-slot")?.remove();

  const toggle = document.getElementById("gc-side-toggle");
  if (on) {
    hub.classList.add("is-hw-studio-focus", "is-side-collapsed");
    hub.classList.remove("is-hw-chrome-open", "is-nav-open");
    if (toggle) {
      toggle.setAttribute("aria-expanded", "false");
      toggle.setAttribute("aria-label", "サイドバーをひらく");
      toggle.title = "サイドバーをひらく";
    }
    return;
  }

  hub.classList.remove("is-hw-studio-focus", "is-hw-chrome-open");
}

function readHwResume() {
  try {
    return JSON.parse(sessionStorage.getItem(RESUME_KEY) || "null");
  } catch {
    return null;
  }
}

function writeHwResume(patch) {
  try {
    const prev = readHwResume() || {};
    const next = {
      ...prev,
      ...patch,
      action: "assign-homework",
      updatedAt: Date.now(),
    };
    sessionStorage.setItem(RESUME_KEY, JSON.stringify(next));
    sessionStorage.setItem(HUB_ACTION_KEY, "assign-homework");
  } catch {
    /* ignore quota / private mode */
  }
}

const LEVEL_LABEL = {
  beginner: "Beginner",
  intermediate: "Intermediate",
  advanced: "Advanced",
};

const QUESTION_TYPE_LABEL = {
  multipleChoice: "4択",
  matching: "線つなぎ",
  spelling: "スペリング",
  sentence: "文づくり",
};

const ICONS = {
  books: `<svg class="hw-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H11v16H6.5A2.5 2.5 0 0 0 4 21.5V5.5Z" fill="currentColor" opacity=".22"/><path d="M13 3h4.5A2.5 2.5 0 0 1 20 5.5v16a2.5 2.5 0 0 0-2.5-2.5H13V3Z" fill="currentColor" opacity=".38"/><path d="M6.5 3H11v16H6.5A2.5 2.5 0 0 1 4 16.5v-11A2.5 2.5 0 0 1 6.5 3Zm6.5 0h4.5A2.5 2.5 0 0 1 20 5.5v11a2.5 2.5 0 0 1-2.5 2.5H13V3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M11 5.5H6.8M11 9H6.8M20 5.5h-4.2M20 9h-4.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  chart: `<svg class="hw-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="12" width="3.5" height="7" rx="1.2" fill="currentColor" opacity=".35"/><rect x="10.25" y="8" width="3.5" height="11" rx="1.2" fill="currentColor" opacity=".55"/><rect x="16.5" y="5" width="3.5" height="14" rx="1.2" fill="currentColor"/><path d="M3.5 20.5h17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  book: `<svg class="hw-ico hw-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5.8A2.8 2.8 0 0 1 7.8 3H19v15.5H7.8A2.8 2.8 0 0 0 5 21.3V5.8Z" fill="currentColor" opacity=".18"/><path d="M7.8 3H19v15.5H7.8A2.8 2.8 0 0 1 5 15.7V5.8A2.8 2.8 0 0 1 7.8 3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 7.2h7.2M9 10.4h5.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  layers: `<svg class="hw-ico hw-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.2 3.8 8.5 12 12.8l8.2-4.3L12 4.2Z" fill="currentColor" opacity=".2"/><path d="M12 4.2 3.8 8.5 12 12.8l8.2-4.3L12 4.2Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M3.8 12.2 12 16.5l8.2-4.3M3.8 15.8 12 20.1l8.2-4.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  person: `<svg class="hw-ico hw-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8.2" r="3.2" fill="currentColor" opacity=".25"/><circle cx="12" cy="8.2" r="3.2" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M5.5 18.8c1.4-3 3.7-4.5 6.5-4.5s5.1 1.5 6.5 4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  filter: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="9" cy="6" r="1.7" fill="currentColor"/><circle cx="15" cy="12" r="1.7" fill="currentColor"/><circle cx="12" cy="18" r="1.7" fill="currentColor"/></svg>`,
  draft: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 3H7.5A1.5 1.5 0 0 0 6 4.5v15A1.5 1.5 0 0 0 7.5 21h9a1.5 1.5 0 0 0 1.5-1.5V8.5L14 3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M14 3v5.5h5.5M9 12.5h6M9 16h4.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const TYPE_FILTERS = [
  { id: "all", label: "すべての形式" },
  { id: "4択", label: "4択" },
  { id: "線つなぎ", label: "線つなぎ" },
  { id: "スペリング", label: "スペリング" },
  { id: "文づくり", label: "文づくり" },
];

const OFFICIAL_SEEDS = [
  {
    id: "official-animals",
    title: "どうぶつ単語セット",
    description: "身近などうぶつの英単語を楽しく学びましょう！",
    level: "beginner",
    pairs: [
      ["さかな", "Fish"], ["ねこ", "Cat"], ["いぬ", "Dog"],
      ["とり", "Bird"], ["うさぎ", "Rabbit"], ["くま", "Bear"],
    ],
  },
  {
    id: "official-food",
    title: "たべもの・のみもの",
    description: "食事の場面で使う基本単語と短い文をつくります。",
    level: "beginner",
    pairs: [
      ["りんご", "Apple"], ["みず", "Water"], ["パン", "Bread"],
      ["ミルク", "Milk"], ["ごはん", "Rice"], ["たまご", "Egg"],
    ],
  },
  {
    id: "official-school",
    title: "がっこうのことば",
    description: "教室でよく使う単語を確認して、短い文もつくります。",
    level: "intermediate",
    pairs: [
      ["ほん", "Book"], ["えんぴつ", "Pencil"], ["かばん", "Bag"],
      ["いす", "Chair"], ["つくえ", "Desk"], ["せんせい", "Teacher"],
    ],
  },
];

const THEME_ART = {
  animals: {
    label: "どうぶつ",
    svg: `<svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="42" r="22" fill="#FFF9F0"/><circle cx="26" cy="24" r="9" fill="#FFF9F0"/><circle cx="54" cy="24" r="9" fill="#FFF9F0"/><circle cx="33" cy="40" r="3.2" fill="#5B463C"/><circle cx="47" cy="40" r="3.2" fill="#5B463C"/><ellipse cx="40" cy="49" rx="5" ry="3.5" fill="#F3B5A0"/><path d="M30 54c4 5 16 5 20 0" fill="none" stroke="#5B463C" stroke-width="2.4" stroke-linecap="round"/></svg>`,
  },
  food: {
    label: "たべもの",
    svg: `<svg viewBox="0 0 80 80" aria-hidden="true"><ellipse cx="40" cy="48" rx="18" ry="16" fill="#FFF5E6"/><path d="M28 38c0-10 6-18 12-18s12 8 12 18" fill="#F6C4A6"/><circle cx="40" cy="20" r="4" fill="#8FCF9A"/><path d="M40 24v8" stroke="#6BA978" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  },
  school: {
    label: "がっこう",
    svg: `<svg viewBox="0 0 80 80" aria-hidden="true"><rect x="24" y="28" width="32" height="28" rx="4" fill="#FFF9F0"/><path d="M20 34l20-12 20 12" fill="none" stroke="#FFF9F0" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><rect x="36" y="40" width="8" height="16" rx="1.5" fill="#7EB6E8"/><circle cx="40" cy="24" r="3" fill="#F6C4A6"/></svg>`,
  },
  transport: {
    label: "のりもの",
    svg: `<svg viewBox="0 0 80 80" aria-hidden="true"><rect x="16" y="34" width="48" height="20" rx="8" fill="#FFF9F0"/><path d="M28 34v-6a8 8 0 0 1 8-8h8a8 8 0 0 1 8 8v6" fill="#D7ECFF"/><circle cx="28" cy="56" r="5" fill="#5B463C"/><circle cx="52" cy="56" r="5" fill="#5B463C"/><rect x="34" y="38" width="8" height="6" rx="1.5" fill="#7EB6E8"/></svg>`,
  },
  colors: {
    label: "いろ・かたち",
    svg: `<svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="32" cy="34" r="12" fill="#FFD6E5"/><circle cx="48" cy="34" r="12" fill="#D7ECFF"/><circle cx="40" cy="48" r="12" fill="#E5F6ED"/></svg>`,
  },
  talk: {
    label: "かいわ",
    svg: `<svg viewBox="0 0 80 80" aria-hidden="true"><rect x="18" y="22" width="36" height="26" rx="12" fill="#FFF9F0"/><path d="M28 48l-6 10 14-8" fill="#FFF9F0"/><circle cx="30" cy="35" r="2.5" fill="#8A7468"/><circle cx="40" cy="35" r="2.5" fill="#8A7468"/><path d="M48 28h10a10 10 0 0 1 10 10v2a10 10 0 0 1-10 10h-2" fill="#EEE8FF"/></svg>`,
  },
  default: {
    label: "宿題",
    svg: `<svg viewBox="0 0 80 80" aria-hidden="true"><rect x="22" y="20" width="36" height="42" rx="8" fill="#FFF9F0"/><path d="M30 32h20M30 40h20M30 48h12" stroke="#C9B8AE" stroke-width="3" stroke-linecap="round"/><circle cx="52" cy="54" r="10" fill="#FFE4D6"/><path d="M52 49v10M47 54h10" stroke="#F27B65" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  },
};

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
  ));
}

function themeFor(item) {
  const hay = `${item.id} ${item.title} ${item.description}`.toLowerCase();
  if (/どうぶつ|動物|animal|ねこ|いぬ|くま|うさぎ/.test(hay)) return "animals";
  if (/たべもの|食べ|のみもの|food|りんご|ごはん|パン/.test(hay)) return "food";
  if (/がっこう|学校|school|えんぴつ|教室|つくえ/.test(hay)) return "school";
  if (/のりもの|車|バス|電車|transport|train/.test(hay)) return "transport";
  if (/いろ|色|かたち|color|形/.test(hay)) return "colors";
  if (/かいわ|会話|あいさつ|daily|会話/.test(hay)) return "talk";
  return "default";
}

function friendlyLoadError(error) {
  const msg = String(error?.message || "");
  console.error("[homework-library] list failed", error);
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
    return "宿題の読み込みに失敗しました。もう一度お試しください。";
  }
  return msg || "宿題の読み込みに失敗しました。もう一度お試しください。";
}

function officialCards() {
  return OFFICIAL_SEEDS.map((seed) => {
    const pack = generateHomework(seed.pairs.map(([ja, en]) => ({ ja, en })), {
      seed: seed.id.length * 97,
      level: seed.level,
      count: "",
      hints: true,
      sentenceDirection: "ja-to-en",
      types: { multipleChoice: true, matching: true, spelling: true, sentence: true },
    });
    const questions = (pack.questions || []).map((question) => ({ ...question, approved: true, review: false }));
    return {
      id: seed.id,
      title: seed.title,
      description: seed.description,
      level: seed.level,
      status: "draft",
      published: true,
      libraryReady: true,
      official: true,
      teacherId: "learny",
      creatorName: "Learny",
      questionCount: questions.length,
      types: ["4択", "線つなぎ", "スペリング", "文づくり"],
      dueOn: "",
      updatedAt: 0,
      _seed: { ...seed, questions, vocab: seed.pairs.map(([ja, en]) => ({ ja, en })) },
    };
  });
}

function questionPrompt(question) {
  return String(
    question?.promptJa
    || question?.promptEn
    || question?.prompt
    || question?.question
    || question?.text
    || question?.ja
    || "問題"
  ).trim();
}

function questionSummaryRows(questions) {
  return (questions || []).map((question, index) => {
    const type = QUESTION_TYPE_LABEL[question.type] || "問題";
    const prompt = questionPrompt(question).slice(0, 72);
    let detail = "";
    if (question.type === "matching" && Array.isArray(question.pairs) && question.pairs.length) {
      detail = `${question.pairs.length}組`;
    } else if (question.type === "multipleChoice" && question.answer) {
      detail = `正解: ${question.answer}`;
    } else if (question.type === "spelling" && question.answer) {
      detail = question.answer;
    } else if (question.type === "sentence" && (question.answer || question.accept?.[0])) {
      detail = question.answer || question.accept[0];
    }
    return {
      index: index + 1,
      type,
      prompt,
      detail: String(detail || "").slice(0, 48),
    };
  });
}

function sampleLines(item) {
  if (item._seed?.questions?.length) {
    return item._seed.questions.slice(0, 3).map((q, index) => {
      const prompt = questionPrompt(q);
      return `${index + 1}. ${prompt.slice(0, 60)}`;
    });
  }
  if (item._seed?.vocab?.length) {
    return item._seed.vocab.slice(0, 4).map((row) => `${row.ja} → ${row.en}`);
  }
  return [];
}

export async function mountHomeworkHub(root, options) {
  // Flush/tear down an open studio so leave-save can finish and listeners detach.
  try { root._confirmLeave?.(); } catch { /* ignore */ }
  root._stopHomeworkStudio?.();
  if (root._hwHubPopstate) {
    window.removeEventListener("popstate", root._hwHubPopstate);
    root._hwHubPopstate = null;
  }
  // Library / landing are normal hub screens — restore chrome if we left the studio.
  if (options.initialView !== "studio") setHomeworkStudioFocus(false);

  const resume = options.skipResume ? null : readHwResume();
  const resumeView = resume?.view;
  // Homework ↔ Report switch via in-page tabs (no separate landing chooser).
  const startView = options.initialView === "assign" || resumeView === "assign"
    ? "assign"
    : "library";
  const isOwner = options.role === "owner";
  const startTab = ["all", "official", "mine", "sent", ...(isOwner ? ["teachers"] : [])].includes(options.initialTab)
    ? options.initialTab
    : "all";
  const state = {
    view: startView,
    tab: startTab,
    query: "",
    level: "all",
    type: "all",
    sort: "recent",
    items: [],
    selected: null,
    previewId: null,
    loadError: "",
    classes: [],
    classStudents: {},
    sentItems: [],
    sentClasses: [],
    sentClassFilter: "all",
    sentDetail: null,
    sentDetailOrigin: "sent",
    sentLoading: false,
    sentError: "",
    teacherItems: [],
    teacherTeachers: [],
    teacherClasses: [],
    teacherFilter: "all",
    teacherClassFilter: "all",
    teacherStatusFilter: "all",
    teacherLoading: false,
    teacherError: "",
    mineScope: "published",
    selecting: false,
    selectedIds: new Set(),
  };

  const hub = document.createElement("div");
  hub.className = "hw-hub hw-studio hw-switch-shell";
  root.replaceChildren(hub);

  let historySilent = false;
  let lastHistoryKey = "";

  const hubHistoryPayload = (view, extra = {}) => ({
    [HISTORY_KIND]: 1,
    view,
    tab: extra.tab || state.tab || "all",
    selectedId: extra.selectedId || state.selected?.id || null,
    sentId: extra.sentId || state.sentDetail?.assignment?.id || null,
    sentOrigin: extra.sentOrigin || state.sentDetailOrigin || "sent",
  });

  const hubHistoryKey = (payload) => [
    payload.view,
    payload.tab || "",
    payload.selectedId || "",
    payload.sentId || "",
  ].join("|");

  const syncHubHistory = (view, { mode = "push", ...extra } = {}) => {
    if (historySilent && mode === "push") return;
    const payload = hubHistoryPayload(view, extra);
    const key = hubHistoryKey(payload);
    if (mode === "none") {
      lastHistoryKey = key;
      return;
    }
    if (mode === "replace" || !history.state?.[HISTORY_KIND]) {
      history.replaceState(payload, "");
      lastHistoryKey = key;
      return;
    }
    if (key === lastHistoryKey) return;
    history.pushState(payload, "");
    lastHistoryKey = key;
  };

  const rememberView = (view, extra = {}) => {
    writeHwResume({
      view,
      pack: view === "studio" ? (extra.pack ?? readHwResume()?.pack ?? null) : null,
      selectedId: view === "assign" ? (extra.selectedId || state.selected?.id || null) : null,
      ...extra,
    });
  };

  const paint = async ({ historyMode = "push" } = {}) => {
    if (state.view === "landing") {
      state.view = "library";
    }
    if (state.view === "assign" && state.selected) {
      rememberView("assign", { selectedId: state.selected.id });
      hub.innerHTML = assignHtml(state.selected);
      await bindAssign(state.selected);
      syncHubHistory("assign", { mode: historyMode, selectedId: state.selected.id });
      return;
    }
    if (state.view === "sent-detail" && state.sentDetail?.assignment?.id) {
      rememberView("library");
      hub.innerHTML = sentDetailHtml(state.sentDetail);
      bindSentDetail();
      syncHubHistory("sent-detail", {
        mode: historyMode,
        sentId: state.sentDetail.assignment.id,
        sentOrigin: state.sentDetailOrigin,
      });
      return;
    }
    rememberView("library");
    hub.innerHTML = libraryHtml();
    bindLibrary();
    await Promise.all([
      refreshLibrary(),
      refreshSent({ quiet: true }),
      isOwner ? refreshTeacherHomework({ quiet: true }) : Promise.resolve(),
    ]);
    syncHubHistory("library", { mode: historyMode });
  };

  function sectionTabsHtml(active = "homework") {
    return `
      <div class="hw-section-tabs" role="tablist" aria-label="宿題とレポート">
        <button type="button" class="hw-section-tab${active === "homework" ? " is-current" : ""}" data-section="homework" role="tab" aria-selected="${active === "homework" ? "true" : "false"}">宿題</button>
        <button type="button" class="hw-section-tab${active === "report" ? " is-current" : ""}" data-section="report" role="tab" aria-selected="${active === "report" ? "true" : "false"}">レポート</button>
      </div>`;
  }

  function classContextBanner() {
    const classId = homeworkClass();
    if (!classId) return "";
    const sent = state.sentItems.filter((item) => (item.classIds || []).includes(classId));
    const title = sent[0]?.classNames?.[0] || state.classes.find((row) => row.id === classId)?.title || "選択中のクラス";
    return `
      <section class="td-hw-context">
        <strong>${escapeHtml(title)} に出す宿題</strong>
        <p>${sent.length ? sent.slice(0, 3).map((item) => escapeHtml(item.title)).join("、") : "このクラスへの送信はまだありません。"}</p>
        <button type="button" class="td-text" id="hw-clear-class">クラスの指定を外す</button>
      </section>`;
  }

  function libraryHtml() {
    return `
      <div class="hw-lib">
        ${sectionTabsHtml("homework")}
        ${classContextBanner()}
        <header class="hw-lib-hero">
          <div class="hw-lib-hero-copy">
            <h2><span class="hw-lib-hero-icon" aria-hidden="true">${ICONS.books}</span>宿題ライブラリ</h2>
            <p>お気に入りの宿題を見つけて、生徒に届けましょう！</p>
          </div>
          <button type="button" class="hw-lib-create-btn" data-lib="create">
            <span class="hw-lib-create-plus" aria-hidden="true">＋</span>
            新しい宿題を作成
          </button>
        </header>
        <div class="hw-lib-toolbar">
          <label class="hw-lib-search">
            <span class="hw-lib-search-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="20" height="20"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
            </span>
            <input id="hw-lib-q" type="search" placeholder="宿題のタイトルやキーワードで検索..." aria-label="宿題を検索" autocomplete="off">
            <button type="button" class="hw-lib-search-clear" id="hw-lib-clear" hidden aria-label="検索をクリア">×</button>
          </label>
          <div class="hw-lib-filter-wrap">
            <button type="button" class="hw-lib-filter-btn" id="hw-lib-filter-btn" aria-haspopup="dialog" aria-expanded="false" aria-controls="hw-lib-filter-panel" title="絞り込み・並び替え" aria-label="絞り込み・並び替え">
              <span class="hw-lib-filter-ico" aria-hidden="true">${ICONS.filter}</span>
              <span class="hw-lib-filter-badge" id="hw-lib-filter-badge" hidden>0</span>
            </button>
            <div class="hw-lib-filter-panel" id="hw-lib-filter-panel" hidden role="dialog" aria-label="絞り込み・並び替え">
              <p class="hw-lib-filter-panel-title">絞り込み・並び替え</p>
              <label class="hw-lib-filter-field">
                <span>レベル</span>
                <select id="hw-lib-level" aria-label="難易度で絞り込み">
                  <option value="all">すべてのレベル</option>
                  <option value="beginner">Beginner</option>
                  <option value="intermediate">Intermediate</option>
                  <option value="advanced">Advanced</option>
                </select>
              </label>
              <label class="hw-lib-filter-field">
                <span>問題形式</span>
                <select id="hw-lib-type" aria-label="問題形式で絞り込み">
                  ${TYPE_FILTERS.map((row) => `<option value="${row.id}">${escapeHtml(row.label)}</option>`).join("")}
                </select>
              </label>
              <label class="hw-lib-filter-field">
                <span>並び替え</span>
                <select id="hw-lib-sort" aria-label="並び替え">
                  <option value="recent">新しい順</option>
                  <option value="alpha">名前順</option>
                </select>
              </label>
              <button type="button" class="hw-lib-filter-reset" id="hw-lib-filter-reset">リセット</button>
            </div>
          </div>
        </div>
        <div class="hw-lib-tabs" role="tablist" aria-label="宿題ライブラリ">
          <button type="button" class="hw-lib-tab${state.tab === "all" ? " is-current" : ""}" data-tab="all" role="tab">すべて</button>
          <button type="button" class="hw-lib-tab${state.tab === "official" ? " is-current" : ""}" data-tab="official" role="tab">公式テンプレート</button>
          <button type="button" class="hw-lib-tab${state.tab === "mine" ? " is-current" : ""}" data-tab="mine" role="tab">マイライブラリ</button>
          <button type="button" class="hw-lib-tab${state.tab === "sent" ? " is-current" : ""}" data-tab="sent" role="tab">送信済み</button>
          ${isOwner ? `<button type="button" class="hw-lib-tab${state.tab === "teachers" ? " is-current" : ""}" data-tab="teachers" role="tab">先生の宿題リスト</button>` : ""}
        </div>
        <div class="hw-mine-toolbar" id="hw-mine-toolbar" ${state.tab === "mine" ? "" : "hidden"}>
          <button type="button" class="hw-lib-draft-btn${state.mineScope === "draft" ? " is-current" : ""}" id="hw-mine-drafts" aria-pressed="${state.mineScope === "draft" ? "true" : "false"}"><span class="hw-lib-draft-ico" aria-hidden="true">${ICONS.draft}</span>下書き <em>${mineDraftCount()}</em></button>
        </div>
        <div class="hw-sent-toolbar" id="hw-sent-toolbar" ${state.tab === "sent" ? "" : "hidden"}>
          <label class="hw-lib-filter">
            <span class="visually-hidden">クラス</span>
            <select id="hw-sent-class" aria-label="クラスで絞り込み">
              <option value="all">すべてのクラス</option>
              ${state.sentClasses.map((row) => `
                <option value="${escapeHtml(row.id)}"${state.sentClassFilter === row.id ? " selected" : ""}>${escapeHtml(row.title)}</option>
              `).join("")}
            </select>
          </label>
          <p class="hw-sent-hint">クラスごとの送信済み宿題と、生徒の正誤・進捗を確認できます。</p>
        </div>
        <div class="hw-sent-toolbar hw-teacher-toolbar" id="hw-teacher-toolbar" ${state.tab === "teachers" ? "" : "hidden"}>
          <label class="hw-lib-filter">
            <span class="visually-hidden">先生</span>
            <select id="hw-teacher-filter" aria-label="先生名で絞り込み">
              <option value="all">すべての先生</option>
              ${state.teacherTeachers.map((row) => `
                <option value="${escapeHtml(row.id)}"${state.teacherFilter === row.id ? " selected" : ""}>${escapeHtml(row.name)}</option>
              `).join("")}
            </select>
          </label>
          <label class="hw-lib-filter">
            <span class="visually-hidden">クラス</span>
            <select id="hw-teacher-class" aria-label="クラスで絞り込み">
              <option value="all">すべてのクラス</option>
              ${state.teacherClasses.map((row) => `
                <option value="${escapeHtml(row.id)}"${state.teacherClassFilter === row.id ? " selected" : ""}>${escapeHtml(row.title)}</option>
              `).join("")}
            </select>
          </label>
          <label class="hw-lib-filter">
            <span class="visually-hidden">状態</span>
            <select id="hw-teacher-status" aria-label="状態で絞り込み">
              <option value="all"${state.teacherStatusFilter === "all" ? " selected" : ""}>すべて（作成・送信）</option>
              <option value="draft"${state.teacherStatusFilter === "draft" ? " selected" : ""}>作成のみ</option>
              <option value="assigned"${state.teacherStatusFilter === "assigned" ? " selected" : ""}>送信済み</option>
            </select>
          </label>
          <p class="hw-sent-hint">先生が作った宿題・送信先クラス・進捗分析をまとめて確認できます。</p>
        </div>
        <div class="hw-select-toolbar" id="hw-select-toolbar" hidden>
          <div class="hw-select-mode" id="hw-select-mode" hidden>
            <label class="hw-select-all">
              <input type="checkbox" id="hw-select-all" aria-label="表示中の宿題をすべて選択">
              <span>すべて選択</span>
            </label>
            <span class="hw-select-count" id="hw-select-count">未選択</span>
          </div>
          <div class="hw-select-actions">
            <button type="button" class="hw-select-toggle" id="hw-select-toggle" aria-pressed="false">選択</button>
            <button type="button" class="hw-select-delete" id="hw-select-delete" disabled>削除</button>
          </div>
        </div>
        <div id="hw-lib-banner" class="hw-lib-banner" hidden></div>
        <div id="hw-lib-grid" class="hw-lib-grid${state.tab === "sent" ? " is-sent" : ""}" aria-live="polite"></div>
        <p id="hw-lib-status" class="hw-lib-status" hidden></p>
        <div id="hw-lib-preview" class="hw-lib-preview" hidden></div>
      </div>`;
  }

  function assignHtml(item) {
    return `
      <div class="hw-lib hw-lib-assign">
        <nav class="hw-lib-crumb" aria-label="パンくず">
          <button type="button" class="hw-lib-crumb-link" data-lib="library">宿題ライブラリ</button>
          <span aria-hidden="true">/</span>
          <span>配信</span>
        </nav>
        <header class="hw-lib-hero hw-lib-hero-compact">
          <div class="hw-lib-hero-copy">
            <h2>宿題を配信</h2>
            <p>「${escapeHtml(item.title)}」をクラスに出します。音声の作り直しは不要です。</p>
          </div>
        </header>
        <section class="hw-flow-card hw-assign-card">
          <div class="hw-assign-grid">
            <div class="hw-assign-pane">
              <div class="hw-assign-pane-head">
                <h4>1. クラスを選ぶ</h4>
                <p>複数選ぶと、それぞれの生徒に出ます。</p>
              </div>
              <div id="hw-lib-classes" class="hw-classes"></div>
            </div>
            <div class="hw-assign-pane">
              <div class="hw-assign-pane-head">
                <h4>2. 提出期日</h4>
                <p>この日までに終わらせます。</p>
              </div>
              <label class="hw-field hw-assign-due">
                <span class="hw-assign-due-label">期日</span>
                <input id="hw-lib-due" type="date">
              </label>
              <div class="hw-assign-pane-head hw-assign-students-head">
                <h4>選んだクラスの生徒</h4>
                <p id="hw-lib-students-summary">クラスを選ぶと表示されます</p>
              </div>
              <div id="hw-lib-students" class="hw-assign-students">
                <p class="hw-assign-students-empty">クラスにチェックを入れると、予約している生徒が出ます。</p>
              </div>
            </div>
          </div>
          <div class="hw-lib-summary" id="hw-lib-assign-summary"></div>
          <div class="hw-actions hw-actions-foot">
            <button type="button" class="hw-quiet" data-lib="library">キャンセル</button>
            <button type="button" class="hw-lib-create-btn" id="hw-lib-send">宿題を配信する</button>
          </div>
          <p id="hw-lib-assign-status" class="hw-lib-status" hidden></p>
        </section>
      </div>`;
  }

  function bindSectionTabs() {
    hub.querySelectorAll("[data-section]").forEach((btn) => {
      btn.onclick = () => {
        const section = btn.getAttribute("data-section");
        if (section === "report") {
          options.openReport?.();
          return;
        }
        if (section === "homework" && state.view !== "library") {
          state.view = "library";
          paint();
        }
      };
    });
  }

  function bindLibrary() {
    bindSectionTabs();
    hub.querySelector('[data-lib="create"]').onclick = () => openCreate();
    hub.querySelector("#hw-clear-class")?.addEventListener("click", () => {
      setHomeworkClass("");
      paint();
    });
    hub.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = async () => {
        state.tab = btn.dataset.tab || "all";
        state.selecting = false;
        state.selectedIds.clear();
        updateTabs();
        syncSentToolbar();
        if (state.tab === "sent") await refreshSent();
        else if (state.tab === "teachers") await refreshTeacherHomework();
        else paintLibraryGrid();
      };
    });
    hub.querySelector("#hw-mine-drafts")?.addEventListener("click", () => {
      state.mineScope = state.mineScope === "draft" ? "published" : "draft";
      state.selecting = false;
      state.selectedIds.clear();
      paintLibraryGrid();
    });
    hub.querySelector("#hw-select-toggle")?.addEventListener("click", () => {
      state.selecting = !state.selecting;
      if (!state.selecting) state.selectedIds.clear();
      paintLibraryGrid();
    });
    hub.querySelector("#hw-select-all")?.addEventListener("change", () => {
      if (!state.selecting) return;
      const items = currentDeletableItems();
      const input = hub.querySelector("#hw-select-all");
      if (input?.checked) items.forEach((item) => state.selectedIds.add(item.id));
      else items.forEach((item) => state.selectedIds.delete(item.id));
      paintLibraryGrid();
    });
    hub.querySelector("#hw-select-delete")?.addEventListener("click", () => deleteSelected());
    const sentClass = hub.querySelector("#hw-sent-class");
    if (sentClass) {
      sentClass.value = state.sentClassFilter;
      sentClass.onchange = () => {
        state.sentClassFilter = sentClass.value || "all";
        paintLibraryGrid();
      };
    }
    const teacherFilter = hub.querySelector("#hw-teacher-filter");
    if (teacherFilter) {
      teacherFilter.value = state.teacherFilter;
      teacherFilter.onchange = () => {
        state.teacherFilter = teacherFilter.value || "all";
        paintLibraryGrid();
      };
    }
    const teacherClass = hub.querySelector("#hw-teacher-class");
    if (teacherClass) {
      teacherClass.value = state.teacherClassFilter;
      teacherClass.onchange = () => {
        state.teacherClassFilter = teacherClass.value || "all";
        paintLibraryGrid();
      };
    }
    const teacherStatus = hub.querySelector("#hw-teacher-status");
    if (teacherStatus) {
      teacherStatus.value = state.teacherStatusFilter;
      teacherStatus.onchange = () => {
        state.teacherStatusFilter = teacherStatus.value || "all";
        paintLibraryGrid();
      };
    }
    const search = hub.querySelector("#hw-lib-q");
    const clear = hub.querySelector("#hw-lib-clear");
    search.value = state.query;
    clear.hidden = !state.query;
    search.oninput = () => {
      state.query = search.value.trim();
      clear.hidden = !search.value;
      paintLibraryGrid();
    };
    clear.onclick = () => {
      search.value = "";
      state.query = "";
      clear.hidden = true;
      paintLibraryGrid();
      search.focus();
    };
    bindLibraryFilters();
  }

  function filterActiveCount() {
    return [
      state.level !== "all",
      state.type !== "all",
      state.sort !== "recent",
    ].filter(Boolean).length;
  }

  function syncFilterButton(open = null) {
    const btn = hub.querySelector("#hw-lib-filter-btn");
    const panel = hub.querySelector("#hw-lib-filter-panel");
    const badge = hub.querySelector("#hw-lib-filter-badge");
    if (!btn || !panel) return;
    const isOpen = open == null ? !panel.hidden : open;
    panel.hidden = !isOpen;
    btn.classList.toggle("is-open", isOpen);
    btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
    const count = filterActiveCount();
    btn.classList.toggle("is-active", count > 0);
    if (badge) {
      badge.hidden = count === 0;
      badge.textContent = String(count);
    }
  }

  function bindLibraryFilters() {
    const level = hub.querySelector("#hw-lib-level");
    const type = hub.querySelector("#hw-lib-type");
    const sort = hub.querySelector("#hw-lib-sort");
    const btn = hub.querySelector("#hw-lib-filter-btn");
    const panel = hub.querySelector("#hw-lib-filter-panel");
    const reset = hub.querySelector("#hw-lib-filter-reset");
    if (!level || !type || !sort || !btn || !panel) return;
    level.value = state.level;
    type.value = state.type;
    sort.value = state.sort;
    const onChange = () => {
      state.level = level.value;
      state.type = type.value;
      state.sort = sort.value;
      syncFilterButton(true);
      paintLibraryGrid();
    };
    level.onchange = onChange;
    type.onchange = onChange;
    sort.onchange = onChange;
    btn.onclick = (event) => {
      event.stopPropagation();
      syncFilterButton(panel.hidden);
    };
    reset?.addEventListener("click", () => {
      state.level = "all";
      state.type = "all";
      state.sort = "recent";
      level.value = "all";
      type.value = "all";
      sort.value = "recent";
      syncFilterButton(true);
      paintLibraryGrid();
    });
    panel.addEventListener("click", (event) => event.stopPropagation());
    root._hwLibFilterCleanup?.();
    const onDocPointer = (event) => {
      if (panel.hidden) return;
      if (panel.contains(event.target) || btn.contains(event.target)) return;
      syncFilterButton(false);
    };
    const onDocKey = (event) => {
      if (event.key === "Escape" && !panel.hidden) syncFilterButton(false);
    };
    document.addEventListener("pointerdown", onDocPointer);
    document.addEventListener("keydown", onDocKey);
    root._hwLibFilterCleanup = () => {
      document.removeEventListener("pointerdown", onDocPointer);
      document.removeEventListener("keydown", onDocKey);
    };
    syncFilterButton(false);
  }

  function updateTabs() {
    hub.querySelectorAll(".hw-lib-tab").forEach((tab) => {
      tab.classList.toggle("is-current", tab.dataset.tab === state.tab);
    });
    syncMineToolbar();
  }

  function isMineDraft(item) {
    return !item.official && item.teacherId === options.uid && item.published !== true;
  }

  function isMinePublished(item) {
    return !item.official && item.teacherId === options.uid && item.published === true;
  }

  function mineDraftCount() {
    return state.items.filter((item) => isMineDraft(item)).length;
  }

  function syncMineToolbar() {
    const bar = hub.querySelector("#hw-mine-toolbar");
    const btn = hub.querySelector("#hw-mine-drafts");
    if (bar) bar.hidden = state.tab !== "mine";
    if (!btn) return;
    const on = state.mineScope === "draft";
    btn.classList.toggle("is-current", on);
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    const em = btn.querySelector("em");
    if (em) em.textContent = String(mineDraftCount());
  }

  function skeletonHtml() {
    return Array.from({ length: 6 }, () => `
      <article class="hw-lib-card is-skeleton" aria-hidden="true">
        <div class="hw-lib-card-art"></div>
        <div class="hw-lib-card-body">
          <div class="hw-skel-line" style="width:40%"></div>
          <div class="hw-skel-line" style="width:78%"></div>
          <div class="hw-skel-line" style="width:92%"></div>
          <div class="hw-skel-line" style="width:55%"></div>
          <div class="hw-skel-btn"></div>
        </div>
      </article>`).join("");
  }

  function showBanner(message, { retry = false } = {}) {
    const banner = hub.querySelector("#hw-lib-banner");
    if (!banner) return;
    if (!message) {
      banner.hidden = true;
      banner.innerHTML = "";
      return;
    }
    banner.hidden = false;
    banner.innerHTML = `
      <div class="hw-lib-banner-inner">
        <p>${escapeHtml(message)}</p>
        ${retry ? `<button type="button" class="hw-lib-banner-retry" id="hw-lib-retry">再読み込み</button>` : ""}
      </div>`;
    banner.querySelector("#hw-lib-retry")?.addEventListener("click", () => {
      if (state.tab === "sent") refreshSent();
      else if (state.tab === "teachers") refreshTeacherHomework();
      else refreshLibrary();
    });
  }

  async function refreshLibrary() {
    const grid = hub.querySelector("#hw-lib-grid");
    if (grid && state.tab !== "sent" && state.tab !== "teachers") grid.innerHTML = skeletonHtml();
    showBanner("");
    state.loadError = "";
    try {
      const remote = await options.callFunction("listHomeworkLibrary", {});
      const mineAndShared = Array.isArray(remote.items) ? remote.items : [];
      state.items = [...officialCards(), ...mineAndShared];
      updateTabs();
      if (state.tab !== "sent" && state.tab !== "teachers") paintLibraryGrid();
    } catch (error) {
      state.loadError = friendlyLoadError(error);
      state.items = officialCards();
      updateTabs();
      if (state.tab !== "sent" && state.tab !== "teachers") {
        paintLibraryGrid();
        showBanner(state.loadError, { retry: true });
      }
    }
  }

  function syncSentToolbar() {
    const toolbar = hub.querySelector("#hw-sent-toolbar");
    const teacherToolbar = hub.querySelector("#hw-teacher-toolbar");
    const grid = hub.querySelector("#hw-lib-grid");
    if (toolbar) toolbar.hidden = state.tab !== "sent";
    if (teacherToolbar) teacherToolbar.hidden = state.tab !== "teachers";
    if (grid) grid.classList.toggle("is-sent", state.tab === "sent");
    const select = hub.querySelector("#hw-sent-class");
    if (select) {
      const current = state.sentClassFilter;
      select.innerHTML = `
        <option value="all">すべてのクラス</option>
        ${state.sentClasses.map((row) => `
          <option value="${escapeHtml(row.id)}">${escapeHtml(row.title)}</option>
        `).join("")}`;
      select.value = state.sentClasses.some((row) => row.id === current) ? current : "all";
      state.sentClassFilter = select.value;
    }
    const teacherSelect = hub.querySelector("#hw-teacher-filter");
    if (teacherSelect) {
      const current = state.teacherFilter;
      teacherSelect.innerHTML = `
        <option value="all">すべての先生</option>
        ${state.teacherTeachers.map((row) => `
          <option value="${escapeHtml(row.id)}">${escapeHtml(row.name)}</option>
        `).join("")}`;
      teacherSelect.value = state.teacherTeachers.some((row) => row.id === current) ? current : "all";
      state.teacherFilter = teacherSelect.value;
    }
    const teacherClass = hub.querySelector("#hw-teacher-class");
    if (teacherClass) {
      const current = state.teacherClassFilter;
      teacherClass.innerHTML = `
        <option value="all">すべてのクラス</option>
        ${state.teacherClasses.map((row) => `
          <option value="${escapeHtml(row.id)}">${escapeHtml(row.title)}</option>
        `).join("")}`;
      teacherClass.value = state.teacherClasses.some((row) => row.id === current) ? current : "all";
      state.teacherClassFilter = teacherClass.value;
    }
    const teacherStatus = hub.querySelector("#hw-teacher-status");
    if (teacherStatus) teacherStatus.value = state.teacherStatusFilter;
  }

  async function refreshTeacherHomework({ quiet = false } = {}) {
    if (!isOwner) return;
    if (!quiet && state.tab === "teachers") {
      const grid = hub.querySelector("#hw-lib-grid");
      if (grid) grid.innerHTML = skeletonHtml();
    }
    state.teacherLoading = true;
    state.teacherError = "";
    try {
      const remote = await options.callFunction("listOwnerTeacherHomework", {});
      state.teacherItems = Array.isArray(remote.items) ? remote.items : [];
      state.teacherTeachers = Array.isArray(remote.teachers) ? remote.teachers : [];
      state.teacherClasses = Array.isArray(remote.classes) ? remote.classes : [];
      updateTabs();
      syncSentToolbar();
      if (state.tab === "teachers") paintLibraryGrid();
    } catch (error) {
      state.teacherError = friendlyLoadError(error);
      if (!quiet && state.tab === "teachers") {
        showBanner(state.teacherError, { retry: true });
        paintLibraryGrid();
      }
    } finally {
      state.teacherLoading = false;
    }
  }

  async function refreshSent({ quiet = false } = {}) {
    if (!quiet && state.tab === "sent") {
      const grid = hub.querySelector("#hw-lib-grid");
      if (grid) grid.innerHTML = skeletonHtml();
    }
    state.sentLoading = true;
    state.sentError = "";
    try {
      const remote = await options.callFunction("listSentHomework", {});
      state.sentItems = Array.isArray(remote.items) ? remote.items : [];
      state.sentClasses = Array.isArray(remote.classes) ? remote.classes : [];
      updateTabs();
      syncSentToolbar();
      if (state.tab === "sent") paintLibraryGrid();
    } catch (error) {
      state.sentError = friendlyLoadError(error);
      if (!quiet && state.tab === "sent") {
        showBanner(state.sentError, { retry: true });
        paintLibraryGrid();
      }
    } finally {
      state.sentLoading = false;
    }
  }

  function filteredItems() {
    const q = state.query.toLowerCase();
    let rows = state.items.filter((item) => {
      if (state.tab === "official" && !item.official) return false;
      if (state.tab === "mine" && (item.official || item.teacherId !== options.uid)) return false;
      if (state.tab === "mine" && state.mineScope === "draft" && item.published === true) return false;
      if (state.tab === "mine" && state.mineScope !== "draft" && item.published !== true) return false;
      if (state.tab === "all" && !item.official && item.published !== true) return false;
      if (state.level !== "all" && item.level !== state.level) return false;
      if (state.type !== "all" && !(item.types || []).includes(state.type)) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.description} ${item.creatorName} ${(item.types || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
    if (state.sort === "alpha") {
      rows = [...rows].sort((a, b) => String(a.title).localeCompare(String(b.title), "ja"));
    } else {
      rows = [...rows].sort((a, b) => {
        if (a.official && !b.official) return -1;
        if (!a.official && b.official) return 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
    }
    return rows;
  }

  function filteredSentItems() {
    const q = state.query.toLowerCase();
    let rows = state.sentItems.filter((item) => {
      if (state.sentClassFilter !== "all" && !(item.classIds || []).includes(state.sentClassFilter)) return false;
      if (state.level !== "all" && item.level !== state.level) return false;
      if (!q) return true;
      const hay = `${item.title} ${(item.classNames || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
    if (state.sort === "alpha") {
      rows = [...rows].sort((a, b) => String(a.title).localeCompare(String(b.title), "ja"));
    } else {
      rows = [...rows].sort((a, b) => (b.createdAt || b.updatedAt || 0) - (a.createdAt || a.updatedAt || 0));
    }
    return rows;
  }

  function filteredTeacherItems() {
    const q = state.query.toLowerCase();
    let rows = state.teacherItems.filter((item) => {
      if (state.teacherFilter !== "all" && item.teacherId !== state.teacherFilter) return false;
      if (state.teacherClassFilter !== "all" && !(item.classIds || []).includes(state.teacherClassFilter)) return false;
      if (state.teacherStatusFilter === "draft" && item.status !== "draft") return false;
      if (state.teacherStatusFilter === "assigned" && item.status !== "assigned") return false;
      if (state.level !== "all" && item.level !== state.level) return false;
      if (state.type !== "all" && !(item.types || []).includes(state.type)) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.description || ""} ${item.teacherName || ""} ${item.creatorName || ""} ${(item.classNames || []).join(" ")} ${(item.types || []).join(" ")}`.toLowerCase();
      return hay.includes(q);
    });
    if (state.sort === "alpha") {
      rows = [...rows].sort((a, b) => String(a.title).localeCompare(String(b.title), "ja"));
    } else {
      rows = [...rows].sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    }
    return rows;
  }

  function emptyHtml() {
    if (state.tab === "teachers") {
      const filtering = Boolean(
        state.query
        || state.teacherFilter !== "all"
        || state.teacherClassFilter !== "all"
        || state.teacherStatusFilter !== "all"
        || state.level !== "all"
        || state.type !== "all"
      );
      return `
        <div class="hw-lib-empty-state">
          <div class="hw-lib-empty-art" aria-hidden="true">${THEME_ART.default.svg}</div>
          <h3>${filtering ? "条件に合う先生の宿題がありません" : "先生の宿題はまだありません"}</h3>
          <p>${filtering ? "先生名・クラス・状態などの条件を変えてみてください。" : "先生が宿題を作成・送信すると、ここに一覧と分析が集まります。"}</p>
        </div>`;
    }
    if (state.tab === "sent") {
      const filtering = Boolean(state.query || state.sentClassFilter !== "all" || state.level !== "all");
      return `
        <div class="hw-lib-empty-state">
          <div class="hw-lib-empty-art" aria-hidden="true">${THEME_ART.default.svg}</div>
          <h3>${filtering ? "条件に合う送信済み宿題がありません" : "まだ送信した宿題がありません"}</h3>
          <p>${filtering ? "クラスや検索条件を変えてみてください。" : "ライブラリから宿題を配信すると、ここに結果が集まります。"}</p>
        </div>`;
    }
    const searching = Boolean(state.query || state.level !== "all" || state.type !== "all");
    if (searching) {
      return `
        <div class="hw-lib-empty-state">
          <div class="hw-lib-empty-art" aria-hidden="true">${THEME_ART.default.svg}</div>
          <h3>該当する宿題が見つかりませんでした</h3>
          <p>キーワードやフィルターを変えてみてください。</p>
          <button type="button" class="hw-quiet" id="hw-lib-reset-filters">条件をクリア</button>
        </div>`;
    }
    if (state.tab === "mine") {
      const drafts = state.mineScope === "draft";
      return `
        <div class="hw-lib-empty-state">
          <div class="hw-lib-empty-art" aria-hidden="true">${THEME_ART.default.svg}</div>
          <h3>${drafts ? "下書きはありません" : "公開した宿題はまだありません"}</h3>
          <p>${drafts ? "作成中の宿題はここに入ります。" : "下書きは「下書き」に入ります。公開すると、ここに並びます。"}</p>
          <button type="button" class="hw-lib-create-btn" data-lib="create-empty">＋ 新しい宿題を作成</button>
        </div>`;
    }
    return `
      <div class="hw-lib-empty-state">
        <div class="hw-lib-empty-art" aria-hidden="true">${THEME_ART.default.svg}</div>
        <h3>まだ宿題がありません</h3>
        <p>公式テンプレートか、新しくつくった宿題がここに並びます。</p>
      </div>`;
  }

  function formatSentDate(ms) {
    if (!ms) return "";
    try {
      return new Date(ms).toLocaleDateString("ja-JP", {
        timeZone: "Asia/Tokyo",
        month: "short",
        day: "numeric",
      });
    } catch {
      return "";
    }
  }

  function formatDueShort(dueOn) {
    if (!dueOn) return "期日なし";
    try {
      return `${new Date(`${dueOn}T12:00:00+09:00`).toLocaleDateString("ja-JP", {
        timeZone: "Asia/Tokyo",
        month: "short",
        day: "numeric",
      })}まで`;
    } catch {
      return dueOn;
    }
  }

  function sentCardHtml(item) {
    const classes = (item.classNames || []).join("・") || "クラス未設定";
    const sentOn = formatSentDate(item.createdAt || item.updatedAt);
    const picked = state.selecting && state.selectedIds.has(item.id);
    return `
      <article class="hw-sent-card${picked ? " is-selected" : ""}" data-sent-open="${escapeHtml(item.id)}" role="button" tabindex="0" aria-label="${escapeHtml(item.title)}の進捗を見る">
        ${selectBox(item)}
        <div class="hw-sent-card-top">
          <span class="hw-lib-badge is-level-${escapeHtml(item.level || "beginner")}">${escapeHtml(LEVEL_LABEL[item.level] || item.level || "Beginner")}</span>
          <small>${escapeHtml(sentOn ? `${sentOn} 配信` : "配信済み")}</small>
        </div>
        <h3>${escapeHtml(item.title)}</h3>
        <p class="hw-sent-card-classes">${escapeHtml(classes)}</p>
        <div class="hw-sent-card-stats">
          <span>${ICONS.person}<em>${item.assigneeCount || 0}人</em></span>
          <span>${ICONS.book}<em>${item.questionCount || 0}問</em></span>
          <span><em>${escapeHtml(formatDueShort(item.dueOn))}</em></span>
        </div>
        <div class="hw-sent-card-actions">
          <button type="button" class="hw-lib-use" data-sent-open="${escapeHtml(item.id)}">進捗・分析を見る →</button>
          <button type="button" class="hw-sent-delete" data-sent-del="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.title)}を削除">削除</button>
        </div>
      </article>`;
  }

  function teacherCardHtml(item) {
    const theme = themeFor(item);
    const art = THEME_ART[theme] || THEME_ART.default;
    const assigned = item.status === "assigned";
    const classes = (item.classNames || []).join("・") || (assigned ? "クラス未設定" : "未配信");
    const typeCount = (item.types || []).length;
    const avg = assigned && item.avgPercent != null ? `${item.avgPercent}%` : "—";
    const picked = state.selecting && state.selectedIds.has(item.id);
    const statusBadge = assigned
      ? `<span class="hw-lib-badge is-shared">送信済み</span>`
      : `<span class="hw-lib-badge is-private">作成のみ</span>`;
    const levelBadge = `<span class="hw-lib-badge is-level-${escapeHtml(item.level || "beginner")}">${escapeHtml(LEVEL_LABEL[item.level] || item.level || "Beginner")}</span>`;
    const privacy = `<span class="hw-lib-badge ${item.published ? "is-shared" : "is-private"}">${item.published ? "公開中" : "非公開"}</span>`;
    const desc = item.description
      || (assigned
        ? `${item.teacherName || "先生"} · ${classes}`
        : `${item.teacherName || "先生"} · 未配信`);
    const moreMenu = `
              <div class="hw-lib-more">
                <button type="button" class="hw-lib-more-btn" data-more aria-label="その他の操作">⋯</button>
                <div class="hw-lib-menu" hidden>
                  <button type="button" class="is-danger" data-teacher-del="${escapeHtml(item.id)}">削除</button>
                </div>
              </div>`;
    const actions = assigned
      ? `<button type="button" class="hw-lib-use" data-sent-open="${escapeHtml(item.id)}">進捗・分析を見る →</button>
            <div class="hw-lib-card-secondary">${moreMenu}</div>`
      : `<button type="button" class="hw-lib-use is-muted" disabled title="まだ送信されていません">未送信</button>
            <div class="hw-lib-card-secondary">${moreMenu}</div>`;
    const openAttr = assigned
      ? ` data-sent-open="${escapeHtml(item.id)}" role="button" tabindex="0" aria-label="${escapeHtml(item.title)}の進捗を見る"`
      : "";
    return `
      <article class="hw-lib-card hw-teacher-lib-card theme-${theme}${picked ? " is-selected" : ""}"${openAttr}>
        ${selectBox(item)}
        <div class="hw-lib-card-art" aria-hidden="true">
          <span class="hw-lib-card-art-label">${escapeHtml(art.label)}</span>
          ${art.svg}
        </div>
        <div class="hw-lib-card-body">
          <div class="hw-lib-card-badges">${statusBadge}${levelBadge}${privacy}</div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="hw-lib-card-desc">${escapeHtml(desc)}</p>
          <div class="hw-lib-card-stats">
            <span title="問題数">${ICONS.book}<em>${item.questionCount || 0}問</em></span>
            ${assigned ? `
              <span title="配信人数">${ICONS.person}<em>${item.assigneeCount || 0}人</em></span>
              <span title="平均正答率"><em>平均 ${escapeHtml(avg)}</em></span>
            ` : `
              <span title="問題の種類">${ICONS.layers}<em>${typeCount ? `${typeCount}種類` : "問題パック"}</em></span>
              <span title="作成者">${ICONS.person}<em>${escapeHtml(item.teacherName || "先生")}</em></span>
            `}
          </div>
          <div class="hw-lib-card-actions">
            ${actions}
          </div>
        </div>
      </article>`;
  }

  function bindSentOpenNodes(grid, origin = "sent") {
    grid.querySelectorAll("[data-sent-open]").forEach((node) => {
      const open = () => openSentDetail(node.dataset.sentOpen, origin);
      if (node.tagName === "BUTTON") {
        node.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          open();
        };
      } else {
        node.onclick = open;
        node.onkeydown = (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open();
          }
        };
      }
    });
  }

  function paintLibraryGrid() {
    const grid = hub.querySelector("#hw-lib-grid");
    if (!grid) return;
    closeMenus();
    syncSentToolbar();
    syncMineToolbar();
    syncSelectToolbar();
    if (state.tab === "teachers") {
      const items = filteredTeacherItems();
      if (!items.length) {
        grid.innerHTML = emptyHtml();
        return;
      }
      grid.innerHTML = items.map((item) => teacherCardHtml(item)).join("");
      bindSentOpenNodes(grid, "teachers");
      bindSelection(grid);
      bindTeacherCardActions(grid);
      return;
    }
    if (state.tab === "sent") {
      const items = filteredSentItems();
      if (!items.length) {
        grid.innerHTML = emptyHtml();
        return;
      }
      grid.innerHTML = items.map((item) => sentCardHtml(item)).join("");
      bindSentOpenNodes(grid, "sent");
      bindSelection(grid);
      grid.querySelectorAll("[data-sent-del]").forEach((btn) => {
        btn.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          deleteSentItem(btn.dataset.sentDel);
        };
      });
      return;
    }
    const items = filteredItems();
    if (!items.length) {
      grid.innerHTML = emptyHtml();
      grid.querySelector("#hw-lib-reset-filters")?.addEventListener("click", () => {
        state.query = "";
        state.level = "all";
        state.type = "all";
        state.sort = "recent";
        const search = hub.querySelector("#hw-lib-q");
        const clear = hub.querySelector("#hw-lib-clear");
        if (search) search.value = "";
        if (clear) clear.hidden = true;
        const level = hub.querySelector("#hw-lib-level");
        const type = hub.querySelector("#hw-lib-type");
        const sort = hub.querySelector("#hw-lib-sort");
        if (level) level.value = "all";
        if (type) type.value = "all";
        if (sort) sort.value = "recent";
        syncFilterButton(false);
        paintLibraryGrid();
      });
      grid.querySelector('[data-lib="create-empty"]')?.addEventListener("click", () => openCreate());
      return;
    }
    grid.innerHTML = items.map((item) => cardHtml(item)).join("");
    bindCardActions(grid);
    bindSelection(grid);
  }

  function canDeleteLibraryItem(item) {
    return Boolean(item && !item.official && item.teacherId === options.uid);
  }

  function currentDeletableItems() {
    if (state.tab === "sent") return filteredSentItems();
    if (state.tab === "teachers") return filteredTeacherItems();
    return filteredItems().filter((item) => canDeleteLibraryItem(item));
  }

  function selectBox(item) {
    if (!state.selecting) return "";
    const picked = state.selectedIds.has(item.id);
    return `<label class="hw-card-check"><input type="checkbox" data-select="${escapeHtml(item.id)}"${picked ? " checked" : ""} aria-label="${escapeHtml(item.title || "宿題")}を選択"></label>`;
  }

  function syncSelectToolbar() {
    const bar = hub.querySelector("#hw-select-toolbar");
    if (!bar) return;
    const items = currentDeletableItems();
    const visible = new Set(items.map((item) => item.id));
    for (const id of [...state.selectedIds]) {
      if (!visible.has(id)) state.selectedIds.delete(id);
    }
    const count = items.filter((item) => state.selectedIds.has(item.id)).length;
    bar.hidden = items.length === 0;
    const mode = hub.querySelector("#hw-select-mode");
    const toggle = hub.querySelector("#hw-select-toggle");
    const all = hub.querySelector("#hw-select-all");
    const countEl = hub.querySelector("#hw-select-count");
    const del = hub.querySelector("#hw-select-delete");
    if (mode) mode.hidden = !state.selecting;
    if (toggle) {
      toggle.textContent = state.selecting ? "やめる" : "選択";
      toggle.setAttribute("aria-pressed", state.selecting ? "true" : "false");
      toggle.classList.toggle("is-on", state.selecting);
    }
    if (all) {
      all.checked = state.selecting && items.length > 0 && count === items.length;
      all.indeterminate = state.selecting && count > 0 && count < items.length;
    }
    if (countEl) countEl.textContent = count ? `${count}件選択` : "未選択";
    if (del) del.disabled = !state.selecting || count === 0;
  }

  function bindSelection(grid) {
    grid.querySelectorAll(".hw-card-check").forEach((label) => {
      label.onclick = (event) => event.stopPropagation();
    });
    grid.querySelectorAll("[data-select]").forEach((input) => {
      input.onchange = () => {
        const id = input.dataset.select;
        if (!id) return;
        if (input.checked) state.selectedIds.add(id);
        else state.selectedIds.delete(id);
        input.closest(".hw-lib-card, .hw-sent-card")?.classList.toggle("is-selected", input.checked);
        syncSelectToolbar();
      };
    });
  }

  async function deleteSelected() {
    const items = currentDeletableItems().filter((item) => state.selectedIds.has(item.id));
    if (!items.length) return;
    const assigned = items.filter((item) => item.status === "assigned").length;
    const ok = await confirmAction({
      title: `${items.length}件の宿題を削除しますか？`,
      message: assigned
        ? `選んだ${items.length}件を削除します。\n送信済み${assigned}件は、生徒側の宿題と進捗も消えます。\nこの操作は取り消せません。`
        : `選んだ${items.length}件を削除します。この操作は取り消せません。`,
      confirmLabel: "削除する",
      cancelLabel: "やめる",
      danger: true,
    });
    if (!ok) return;
    let failed = 0;
    for (const item of items) {
      try {
        await options.callFunction("deleteHomeworkPack", { id: item.id });
        state.selectedIds.delete(item.id);
      } catch (error) {
        failed += 1;
        console.warn("[homework-library] bulk delete", error);
      }
    }
    const removed = items.length - failed;
    if (state.tab === "sent") {
      await refreshSent();
      if (isOwner) await refreshTeacherHomework({ quiet: true });
    } else if (state.tab === "teachers") {
      await refreshTeacherHomework();
      await refreshLibrary();
      if (assigned) await refreshSent({ quiet: true });
    } else {
      await refreshLibrary();
      if (isOwner) await refreshTeacherHomework({ quiet: true });
      if (assigned) await refreshSent({ quiet: true });
    }
    setLibStatus(
      failed ? `${removed}件削除しました。${failed}件は削除できませんでした。` : `${removed}件削除しました。`,
      failed ? "" : "ok"
    );
  }

  function statusLabel(status) {
    if (status === "completed") return "完了";
    if (status === "in_progress") return "進行中";
    return "未着手";
  }

  function typeLabel(type) {
    return QUESTION_TYPE_LABEL[type] || type || "問題";
  }

  function formatDuration(ms) {
    const total = Math.max(0, Math.round(Number(ms) / 1000));
    if (!total) return "—";
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    if (minutes < 1) return `${seconds}秒`;
    if (minutes < 60) return `${minutes}分`;
    return `${Math.floor(minutes / 60)}時間${minutes % 60}分`;
  }

  async function openSentDetail(id, origin = "sent", { historyMode = "push" } = {}) {
    if (!id) return;
    state.sentDetailOrigin = origin === "teachers" ? "teachers" : "sent";
    state.view = "sent-detail";
    hub.innerHTML = `
      <div class="hw-lib hw-sent-detail">
        <p class="hw-lib-status is-loading">進捗を読み込み中…</p>
      </div>`;
    try {
      const detail = await options.callFunction("getSentHomeworkDetail", { id });
      state.sentDetail = detail;
      hub.innerHTML = sentDetailHtml(detail);
      bindSentDetail();
      syncHubHistory("sent-detail", {
        mode: historyMode,
        sentId: detail.assignment?.id || id,
        sentOrigin: state.sentDetailOrigin,
      });
    } catch (error) {
      state.view = "library";
      state.tab = state.sentDetailOrigin;
      hub.innerHTML = libraryHtml();
      bindLibrary();
      if (state.sentDetailOrigin === "teachers") await refreshTeacherHomework();
      else await refreshSent();
      syncHubHistory("library", { mode: historyMode === "none" ? "none" : "replace" });
      showBanner(friendlyLoadError(error), { retry: true });
      setLibStatus("送信済み宿題の詳細を開けませんでした。");
    }
  }

  function sentDetailHtml(detail) {
    const assignment = detail.assignment || {};
    const summary = detail.summary || {};
    const students = Array.isArray(detail.students) ? detail.students : [];
    const questions = Array.isArray(detail.questions) ? detail.questions : [];
    const classes = (assignment.classNames || []).join("・") || "クラス未設定";
    const backLabel = state.sentDetailOrigin === "teachers" ? "先生の宿題リスト" : "送信済み";
    const teacherMeta = state.sentDetailOrigin === "teachers" && assignment.teacherName
      ? `${escapeHtml(assignment.teacherName)} · `
      : "";
    return `
      <div class="hw-lib hw-sent-detail">
        <nav class="hw-lib-crumb" aria-label="パンくず">
          <button type="button" class="hw-lib-crumb-link" data-sent-back>${escapeHtml(backLabel)}</button>
          <span aria-hidden="true">/</span>
          <span>進捗・分析</span>
        </nav>
        <header class="hw-lib-hero hw-lib-hero-compact">
          <div class="hw-lib-hero-copy">
            <h2>${escapeHtml(assignment.title || "宿題")}</h2>
            <p>${teacherMeta}${escapeHtml(classes)} · ${escapeHtml(formatDueShort(assignment.dueOn))} · ${assignment.questionCount || 0}問</p>
          </div>
          <div class="hw-sent-detail-actions">
            <button type="button" class="hw-quiet" data-sent-back>一覧にもどる</button>
            <button type="button" class="hw-sent-delete is-solid" data-sent-del="${escapeHtml(assignment.id || "")}">この配信を削除</button>
          </div>
        </header>
        <section class="hw-sent-summary" aria-label="まとめ">
          <article><strong>${summary.assigneeCount || 0}</strong><span>配信人数</span></article>
          <article><strong>${summary.completedCount || 0}</strong><span>完了</span></article>
          <article><strong>${summary.avgPercent || 0}%</strong><span>平均正答率</span></article>
          <article><strong>${summary.avgStars || 0}</strong><span>平均スター</span></article>
        </section>
        <section class="hw-sent-panel">
          <div class="hw-sent-panel-head">
            <h3>生徒の進捗</h3>
            <p>名前を開くと、正答・スター・問題ごとの結果が確認できます。</p>
          </div>
          <div class="hw-sent-students">
            ${students.length ? students.map((student) => `
              <details class="hw-sent-student tone-${escapeHtml(student.status)}">
                <summary>
                  <span class="hw-sent-student-name">${escapeHtml(student.name)}</span>
                  <span class="hw-sent-student-status">${escapeHtml(statusLabel(student.status))}</span>
                  <span class="hw-sent-student-score">${student.correctCount || 0}/${student.total || 0}</span>
                  <span class="hw-sent-student-stars" title="あつめたスター">${student.stars ? `★ ${student.stars}` : "★ –"}</span>
                  <span class="hw-sent-student-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, student.percent || 0))}%"></i></span>
                  <span class="hw-sent-student-pct">${student.percent || 0}%</span>
                </summary>
                <div class="hw-sent-student-body">
                  <p class="hw-sent-student-meta">
                    学習時間 ${escapeHtml(formatDuration(student.timeSpentMs))}
                    ${student.stars ? ` · スター ${student.stars}` : ""}
                    ${student.reviewCompleted ? " · ふくしゅう完了" : ""}
                    ${student.firstAttempted
                      ? ` · 初回正解 ${student.firstCorrectCount || 0}/${student.firstAttempted}`
                      : ""}
                    ${student.struggleVocab?.length ? ` · 苦戦単語: ${escapeHtml(student.struggleVocab.join(", "))}` : ""}
                  </p>
                  <ul class="hw-sent-attempt-list">
                    ${(student.attempts || []).map((attempt) => `
                      <li class="${attempt.tried ? (attempt.correct ? "is-ok" : "is-ng") : "is-pending"}">
                        <span class="hw-sent-attempt-mark" aria-hidden="true">${attempt.tried ? (attempt.correct ? "○" : "×") : "–"}</span>
                        <span class="hw-sent-attempt-main">
                          <strong>${escapeHtml(typeLabel(attempt.type))}</strong>
                          <small>${escapeHtml(attempt.prompt || "（問題文なし）")}</small>
                        </span>
                        <span class="hw-sent-attempt-side">
                          ${attempt.tried
                            ? `${attempt.firstCorrect === false ? "初回ミス · " : (attempt.firstCorrect === true ? "初回正解 · " : "")}${attempt.tries || 0}回`
                            : "未回答"}
                        </span>
                      </li>
                    `).join("")}
                  </ul>
                </div>
              </details>
            `).join("") : `<p class="hw-sent-empty">この宿題に割り当てられた生徒がいません。</p>`}
          </div>
        </section>
        <section class="hw-sent-panel">
          <div class="hw-sent-panel-head">
            <h3>問題別の正誤分析</h3>
            <p>どの問題でつまずいているかを確認できます。</p>
          </div>
          <div class="hw-sent-questions">
            ${questions.length ? `
              <div class="hw-sent-q-table" role="table" aria-label="問題別分析">
                <div class="hw-sent-q-row is-head" role="row">
                  <span role="columnheader">問題</span>
                  <span role="columnheader">正答</span>
                  <span role="columnheader">誤答</span>
                  <span role="columnheader">正答率</span>
                  <span role="columnheader">初回正解</span>
                </div>
                ${questions.map((question) => `
                  <div class="hw-sent-q-row" role="row">
                    <span class="hw-sent-q-prompt" role="cell">
                      <strong>${escapeHtml(typeLabel(question.type))}</strong>
                      <small>${escapeHtml(question.prompt || "（問題文なし）")}</small>
                      ${question.struggles ? `<em class="hw-sent-q-warn">苦戦 ${question.struggles}人</em>` : ""}
                    </span>
                    <span role="cell">${question.correct || 0}</span>
                    <span role="cell">${question.incorrect || 0}</span>
                    <span role="cell">${question.correctRate == null ? "—" : `${question.correctRate}%`}</span>
                    <span role="cell">${question.firstCorrectRate == null ? "—" : `${question.firstCorrectRate}%`}</span>
                  </div>
                `).join("")}
              </div>
            ` : `<p class="hw-sent-empty">問題データがありません。</p>`}
          </div>
        </section>
      </div>`;
  }

  async function backToSentList() {
    const tab = state.sentDetailOrigin === "teachers" ? "teachers" : "sent";
    state.view = "library";
    state.tab = tab;
    state.sentDetail = null;
    hub.innerHTML = libraryHtml();
    bindLibrary();
    updateTabs();
    syncSentToolbar();
    paintLibraryGrid();
    if (tab === "teachers") {
      if (!state.teacherItems.length) await refreshTeacherHomework();
    } else if (!state.sentItems.length) {
      await refreshSent();
    }
  }

  function bindSentDetail() {
    hub.querySelectorAll("[data-sent-back]").forEach((btn) => {
      btn.onclick = () => { backToSentList(); };
    });
    hub.querySelectorAll("[data-sent-del]").forEach((btn) => {
      btn.onclick = () => deleteSentItem(btn.dataset.sentDel, { fromDetail: true });
    });
  }

  async function deleteTeacherItem(id) {
    if (!id) return;
    const item = state.teacherItems.find((row) => row.id === id);
    const title = item?.title || "この宿題";
    const assigned = item?.status === "assigned";
    const people = item?.assigneeCount || 0;
    const ok = await confirmAction({
      title: assigned ? "配信を削除しますか？" : "宿題を削除しますか？",
      message: assigned
        ? `「${title}」の配信を削除します。\n生徒側の宿題と進捗も消えます${people ? `（${people}人分）` : ""}。\nこの操作は取り消せません。`
        : `「${title}」を削除します。この操作は取り消せません。`,
      confirmLabel: "削除する",
      cancelLabel: "やめる",
      danger: true,
    });
    if (!ok) return;
    try {
      await options.callFunction("deleteHomeworkPack", { id });
      state.teacherItems = state.teacherItems.filter((row) => row.id !== id);
      updateTabs();
      paintLibraryGrid();
      setLibStatus(assigned ? "先生の送信済み宿題を削除しました。" : "先生の宿題を削除しました。", "ok");
    } catch (error) {
      setLibStatus(error.message || "削除できませんでした。");
    }
  }

  async function deleteSentItem(id, { fromDetail = false } = {}) {
    if (!id) return;
    const item = state.sentItems.find((row) => row.id === id)
      || state.teacherItems.find((row) => row.id === id);
    const title = item?.title || state.sentDetail?.assignment?.title || "この宿題";
    const people = item?.assigneeCount || state.sentDetail?.summary?.assigneeCount || 0;
    const ok = await confirmAction({
      title: "配信を削除しますか？",
      message: `「${title}」の配信を削除します。\n生徒側の宿題と進捗も消えます${people ? `（${people}人分）` : ""}。\nこの操作は取り消せません。`,
      confirmLabel: "削除する",
      cancelLabel: "やめる",
      danger: true,
    });
    if (!ok) return;
    try {
      await options.callFunction("deleteHomeworkPack", { id });
      state.sentItems = state.sentItems.filter((row) => row.id !== id);
      state.teacherItems = state.teacherItems.filter((row) => row.id !== id);
      state.sentDetail = null;
      updateTabs();
      if (fromDetail || state.view === "sent-detail") {
        await backToSentList();
      } else {
        paintLibraryGrid();
      }
      setLibStatus("送信済み宿題を削除しました。", "ok");
    } catch (error) {
      setLibStatus(error.message || "削除できませんでした。");
    }
  }

  function bindTeacherCardActions(grid) {
    const stopAnd = (handler) => (event) => {
      event.preventDefault();
      event.stopPropagation();
      handler(event);
    };
    grid.querySelectorAll("[data-teacher-del]").forEach((btn) => {
      btn.onclick = stopAnd(() => deleteTeacherItem(btn.dataset.teacherDel));
    });
    grid.querySelectorAll("[data-more]").forEach((btn) => {
      btn.onclick = stopAnd(() => {
        const menu = btn.parentElement?.querySelector(".hw-lib-menu");
        const open = menu && !menu.hidden;
        closeMenus();
        if (menu && !open) menu.hidden = false;
      });
    });
  }

  function bindCardActions(grid) {
    const stopAnd = (handler) => (event) => {
      event.preventDefault();
      event.stopPropagation();
      handler(event);
    };
    grid.querySelectorAll("[data-open]").forEach((card) => {
      card.onclick = (event) => {
        if (event.target.closest(".hw-card-check, button, a")) return;
        openPreview(card.dataset.open);
      };
      card.onkeydown = (event) => {
        if (event.target !== card) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openPreview(card.dataset.open);
        }
      };
    });
    grid.querySelectorAll("[data-edit-card]").forEach((card) => {
      card.onclick = (event) => {
        if (event.target.closest(".hw-card-check, button, a")) return;
        openEdit(card.dataset.editCard);
      };
      card.onkeydown = (event) => {
        if (event.target !== card) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          openEdit(card.dataset.editCard);
        }
      };
    });
    grid.querySelectorAll("[data-use]").forEach((btn) => {
      btn.onclick = stopAnd(() => useItem(btn.dataset.use));
    });
    grid.querySelectorAll("[data-preview]").forEach((btn) => {
      btn.onclick = stopAnd(() => openStudentPreview(btn.dataset.preview));
    });
    grid.querySelectorAll("[data-edit]").forEach((btn) => {
      btn.onclick = stopAnd(() => openEdit(btn.dataset.edit));
    });
    grid.querySelectorAll("[data-dup]").forEach((btn) => {
      btn.onclick = stopAnd(() => duplicateItem(btn.dataset.dup));
    });
    grid.querySelectorAll("[data-pub]").forEach((btn) => {
      btn.onclick = stopAnd(() => togglePublished(btn.dataset.pub, btn.dataset.on !== "1"));
    });
    grid.querySelectorAll("[data-del]").forEach((btn) => {
      btn.onclick = stopAnd(() => deleteItem(btn.dataset.del));
    });
    grid.querySelectorAll("[data-more]").forEach((btn) => {
      btn.onclick = stopAnd(() => {
        const menu = btn.parentElement?.querySelector(".hw-lib-menu");
        const open = menu && !menu.hidden;
        closeMenus();
        if (menu && !open) menu.hidden = false;
      });
    });
  }

  function closeMenus() {
    hub.querySelectorAll(".hw-lib-menu").forEach((menu) => { menu.hidden = true; });
  }

  hub.addEventListener("click", (event) => {
    if (!event.target.closest(".hw-lib-more")) closeMenus();
  });

  function useItem(id) {
    const item = state.items.find((row) => row.id === id);
    if (!item) return;
    if (!item.libraryReady && !item.official) {
      setLibStatus("この宿題はまだ音声確認が終わっていません。編集して完成させてから配信してください。");
      return;
    }
    state.selected = item;
    state.view = "assign";
    paint();
  }

  function cardHtml(item) {
    const theme = themeFor(item);
    const art = THEME_ART[theme] || THEME_ART.default;
    const mine = !item.official && item.teacherId === options.uid;
    const originBadge = item.official
      ? `<span class="hw-lib-badge is-official">公式</span>`
      : (mine
        ? `<span class="hw-lib-badge is-mine">先生が作成</span>`
        : `<span class="hw-lib-badge is-shared">公開</span>`);
    const levelBadge = `<span class="hw-lib-badge is-level-${escapeHtml(item.level || "beginner")}">${escapeHtml(LEVEL_LABEL[item.level] || item.level || "Beginner")}</span>`;
    const privacy = mine
      ? `<span class="hw-lib-badge ${item.published ? "is-shared" : "is-private"}">${item.published ? "公開中" : "非公開"}</span>`
      : "";
    const typeCount = (item.types || []).length;
    const draft = mine && item.published !== true;
    const selectable = canDeleteLibraryItem(item);
    const picked = state.selecting && selectable && state.selectedIds.has(item.id);
    const menuItems = mine ? `
      <button type="button" data-edit="${escapeHtml(item.id)}">編集</button>
      <button type="button" data-dup="${escapeHtml(item.id)}">複製</button>
      <button type="button" data-pub="${escapeHtml(item.id)}" data-on="${item.published ? "1" : "0"}">${item.published ? "非公開にする" : "公開する"}</button>
      <button type="button" class="is-danger" data-del="${escapeHtml(item.id)}">削除</button>`
      : `<button type="button" data-dup="${escapeHtml(item.id)}">マイライブラリに複製</button>`;
    const moreMenu = `
              <div class="hw-lib-more">
                <button type="button" class="hw-lib-more-btn" data-more aria-label="その他の操作">⋯</button>
                <div class="hw-lib-menu" hidden>${menuItems}</div>
              </div>`;
    const actions = draft
      ? `<button type="button" class="hw-lib-use" data-edit="${escapeHtml(item.id)}">編集</button>
            <div class="hw-lib-card-secondary">${moreMenu}</div>`
      : `<button type="button" class="hw-lib-use" data-use="${escapeHtml(item.id)}">この宿題を使う →</button>
            <div class="hw-lib-card-secondary">
              <button type="button" class="hw-lib-preview-btn" data-preview="${escapeHtml(item.id)}">
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="2"/></svg>
                プレビュー
              </button>
              ${moreMenu}
            </div>`;

    return `
      <article class="hw-lib-card theme-${theme}${picked ? " is-selected" : ""}" ${draft ? `data-edit-card="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.title)}を編集"` : `data-open="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.title)}をプレビュー"`} role="button" tabindex="0">
        ${selectable ? selectBox(item) : ""}
        <div class="hw-lib-card-art" aria-hidden="true">
          <span class="hw-lib-card-art-label">${escapeHtml(art.label)}</span>
          ${art.svg}
        </div>
        <div class="hw-lib-card-body">
          <div class="hw-lib-card-badges">${originBadge}${levelBadge}${privacy}</div>
          <h3>${escapeHtml(item.title)}</h3>
          <p class="hw-lib-card-desc">${escapeHtml(item.description || "単語とクイズの宿題パックです。")}</p>
          <div class="hw-lib-card-stats">
            <span title="問題数">${ICONS.book}<em>${item.questionCount || 0}問</em></span>
            <span title="問題の種類">${ICONS.layers}<em>${typeCount ? `${typeCount}種類` : "問題パック"}</em></span>
            <span title="作成者">${ICONS.person}<em>${escapeHtml(item.creatorName || "先生")}</em></span>
          </div>
          <div class="hw-lib-card-actions">
            ${actions}
          </div>
        </div>
      </article>`;
  }

  function previewQuestionsHtml(rows) {
    if (!rows.length) {
      return `<p class="hw-lib-preview-muted">表示できる問題がありません。</p>`;
    }
    const typeCounts = rows.reduce((map, row) => {
      map[row.type] = (map[row.type] || 0) + 1;
      return map;
    }, {});
    const typeLine = Object.entries(typeCounts)
      .map(([type, n]) => `${type} ${n}`)
      .join(" · ");
    return `
      <p class="hw-lib-preview-types">${escapeHtml(typeLine)}</p>
      <ol class="hw-lib-preview-qlist">
        ${rows.map((row) => `
          <li>
            <span class="hw-lib-qsum-type">${escapeHtml(row.type)}</span>
            <div class="hw-lib-qsum-copy">
              <strong>${row.index}. ${escapeHtml(row.prompt)}</strong>
              ${row.detail ? `<small>${escapeHtml(row.detail)}</small>` : ""}
            </div>
          </li>`).join("")}
      </ol>`;
  }

  async function loadPreviewQuestions(item) {
    if (Array.isArray(item._questions) && item._questions.length) return item._questions;
    if (item._seed?.questions?.length) {
      item._questions = item._seed.questions;
      return item._questions;
    }
    if (options.lab || String(item.id || "").startsWith("official-")) {
      item._questions = item._questions || [];
      return item._questions;
    }
    const pack = await options.callFunction("getHomeworkEditor", { id: item.id });
    item._questions = Array.isArray(pack.questions) ? pack.questions : [];
    if (pack.libraryReady) item.libraryReady = true;
    if (!item.questionCount) item.questionCount = item._questions.length;
    return item._questions;
  }

  async function openStudentPreview(id) {
    unlockHomeworkAudio();
    const item = state.items.find((row) => row.id === id);
    if (!item) return;
    const summary = hub.querySelector("#hw-lib-preview");
    if (summary) {
      summary.hidden = true;
      summary.innerHTML = "";
    }
    return withHubLoading(async () => {
    setLibStatus("生徒画面を開いています…", "");
    let questions = [];
    try {
      questions = await loadPreviewQuestions(item);
    } catch (error) {
      setLibStatus(friendlyLoadError(error) || "生徒画面を開けませんでした。");
      return;
    }
    if (!questions.length) {
      setLibStatus("この宿題の問題を読み込めませんでした。");
      return;
    }
    let mountHomeworkPlayer;
    try {
      ({ mountHomeworkPlayer } = await import(`./homework-play.js?v=${CACHE}`));
    } catch (error) {
      console.error("[homework-library] player import failed", error);
      setLibStatus("生徒画面を開けませんでした。");
      return;
    }
    const byId = new Map(questions.map((question) => [question.id, question]));
    let stage = root.querySelector("#hw-lib-play");
    if (!stage) {
      stage = document.createElement("div");
      stage.id = "hw-lib-play";
      stage.className = "hw-play-stage";
      root.appendChild(stage);
    }
    hub.hidden = true;
    stage.hidden = false;
    setLibStatus("");
    await mountHomeworkPlayer(stage, {
      title: item.title || "宿題",
      questions: questions.map((question) => toPublic(question)),
      db: options.db,
      generateVoice: false,
      grade: async (questionId, payload) => {
        const question = byId.get(questionId);
        if (payload?.kind === "matching-done") return { correct: true, solution: "" };
        if (payload?.kind === "pair") return gradeAnswer(question, payload);
        return gradeAnswer(question, payload?.answer);
      },
      onClose: () => {
        stage.hidden = true;
        stage.replaceChildren();
        hub.hidden = false;
      },
    });
    }, "生徒画面をよみこみ中…");
  }

  async function openPreview(id) {
    const item = state.items.find((row) => row.id === id);
    const host = hub.querySelector("#hw-lib-preview");
    if (!item || !host) return;
    state.previewId = id;
    let audioNote = item.official || item.libraryReady
      ? "音声確認済み（そのまま配信できます）"
      : "音声確認が未完了です";
    host.hidden = false;
    host.innerHTML = previewShell(item, `<p class="hw-lib-preview-loading">問題を読み込み中…</p>`, audioNote);
    bindPreview(item);
    let rows = [];
    try {
      const questions = await loadPreviewQuestions(item);
      rows = questionSummaryRows(questions);
      if (item.official || item.libraryReady) {
        audioNote = "音声確認済み（そのまま配信できます）";
      }
    } catch (error) {
      console.warn("[homework-library] preview load", error);
      host.innerHTML = previewShell(
        item,
        `<p class="hw-lib-preview-muted">問題一覧を読み込めませんでした。</p>`,
        audioNote
      );
      bindPreview(item);
      return;
    }
    host.innerHTML = previewShell(item, previewQuestionsHtml(rows), audioNote);
    bindPreview(item);
  }

  function canEditPreviewMeta(item) {
    return Boolean(item && !item.official && item.teacherId === options.uid && item.status !== "assigned");
  }

  function previewShell(item, questionsHtml, audioNote) {
    const theme = themeFor(item);
    const art = THEME_ART[theme] || THEME_ART.default;
    const count = item.questionCount || item._questions?.length || 0;
    const editable = canEditPreviewMeta(item);
    const titleBlock = editable
      ? `<label class="hw-lib-preview-edit">
            <span class="visually-hidden">タイトル</span>
            <input id="hw-preview-title" class="hw-lib-preview-title-input" type="text" maxlength="80" value="${escapeHtml(item.title || "")}" placeholder="宿題のタイトル">
          </label>`
      : `<h3>${escapeHtml(item.title)}</h3>`;
    const descValue = item.description || "";
    const descBlock = editable
      ? `<label class="hw-lib-preview-edit">
            <span class="visually-hidden">サブタイトル</span>
            <textarea id="hw-preview-desc" class="hw-lib-preview-desc-input" maxlength="160" rows="2" placeholder="単語とクイズの宿題パックです。">${escapeHtml(descValue)}</textarea>
          </label>
          <p id="hw-preview-save" class="hw-lib-preview-save" hidden role="status" aria-live="polite"></p>`
      : `<p class="hw-lib-card-desc">${escapeHtml(descValue || "単語とクイズの宿題パックです。")}</p>`;
    return `
      <div class="hw-lib-preview-backdrop" data-preview-close></div>
      <aside class="hw-lib-preview-panel" role="dialog" aria-modal="true" aria-label="宿題プレビュー">
        <button type="button" class="hw-lib-preview-close" data-preview-close aria-label="閉じる">×</button>
        <div class="hw-lib-preview-scroll">
          <div class="hw-lib-preview-art theme-${theme}" aria-hidden="true">${art.svg}</div>
          <div class="hw-lib-card-badges">
            <span class="hw-lib-badge ${item.official ? "is-official" : "is-mine"}">${item.official ? "公式" : "先生が作成"}</span>
            <span class="hw-lib-badge is-level-${escapeHtml(item.level || "beginner")}">${escapeHtml(LEVEL_LABEL[item.level] || item.level)}</span>
          </div>
          ${titleBlock}
          ${descBlock}
          <dl class="hw-lib-preview-meta">
            <div><dt>作成者</dt><dd>${escapeHtml(item.creatorName || "先生")}</dd></div>
            <div><dt>問題数</dt><dd>${count}問</dd></div>
            <div><dt>問題形式</dt><dd>${escapeHtml((item.types || []).join("・") || "問題パック")}</dd></div>
            <div><dt>音声</dt><dd>${escapeHtml(audioNote)}</dd></div>
          </dl>
          <h4>プレビュー <em>${count ? `${count}問` : ""}</em></h4>
          ${questionsHtml}
        </div>
        <div class="hw-lib-preview-foot">
          <button type="button" class="hw-lib-use" data-preview-use="${escapeHtml(item.id)}">この宿題を使う →</button>
        </div>
      </aside>`;
  }

  function syncCardMeta(item) {
    const grid = hub.querySelector("#hw-lib-grid");
    const card = grid?.querySelector(`[data-open="${CSS.escape(item.id)}"]`);
    if (!card) return;
    const h3 = card.querySelector("h3");
    const desc = card.querySelector(".hw-lib-card-desc");
    if (h3) h3.textContent = item.title || "";
    if (desc) desc.textContent = item.description || "単語とクイズの宿題パックです。";
    card.setAttribute("aria-label", `${item.title || "宿題"}をプレビュー`);
  }

  function setPreviewSaveStatus(kind, message) {
    const el = hub.querySelector("#hw-preview-save");
    if (!el) return;
    el.hidden = !message;
    el.className = `hw-lib-preview-save${kind ? ` is-${kind}` : ""}`;
    el.textContent = message || "";
  }

  function bindPreviewMeta(item) {
    if (!canEditPreviewMeta(item)) return;
    const titleInput = hub.querySelector("#hw-preview-title");
    const descInput = hub.querySelector("#hw-preview-desc");
    if (!titleInput || !descInput) return;
    let timer = 0;
    let seq = 0;
    const flush = (immediate = false) => {
      window.clearTimeout(timer);
      const run = () => {
        const token = ++seq;
        autosavePreviewMeta(item, titleInput.value, descInput.value)
          .then((ok) => {
            if (token !== seq) return;
            if (ok) setPreviewSaveStatus("ok", "自動保存しました");
          })
          .catch((error) => {
            if (token !== seq) return;
            setPreviewSaveStatus("bad", error?.message || "保存に失敗しました");
          });
      };
      if (immediate) {
        setPreviewSaveStatus("", "保存しています…");
        run();
        return;
      }
      setPreviewSaveStatus("", "保存しています…");
      timer = window.setTimeout(run, 550);
    };
    titleInput.addEventListener("input", () => flush(false));
    descInput.addEventListener("input", () => flush(false));
    titleInput.addEventListener("blur", () => flush(true));
    descInput.addEventListener("blur", () => flush(true));
  }

  async function autosavePreviewMeta(item, rawTitle, rawDesc) {
    const title = String(rawTitle || "").trim().slice(0, 80) || "きょうのしゅくだい";
    const description = String(rawDesc || "").trim().slice(0, 160);
    if (title === (item.title || "") && description === (item.description || "")) {
      setPreviewSaveStatus("", "");
      return false;
    }
    if (!options.callFunction) throw new Error("保存できませんでした。");
    let result = null;
    try {
      result = await options.callFunction("updateHomeworkPackMeta", {
        id: item.id,
        title,
        description,
      });
    } catch (error) {
      const message = String(error?.message || error?.code || "");
      // Fallback when the lightweight meta endpoint is not deployed yet.
      if (!/not-found|NOT_FOUND|not found|internal|INTERNAL|unimplemented|UNIMPLEMENTED/i.test(message)
        && !/does not exist|not been deployed|404/i.test(message)) {
        throw error;
      }
      const pack = await options.callFunction("getHomeworkEditor", { id: item.id });
      if (pack?.readOnly) throw new Error("この宿題は編集できません。");
      await options.callFunction("saveHomeworkPack", {
        id: item.id,
        status: "draft",
        title,
        description,
        level: pack.level || item.level || "beginner",
        published: pack.published !== false,
        libraryReady: Boolean(pack.libraryReady ?? item.libraryReady),
        vocab: pack.vocab || [],
        questions: pack.questions || [],
        settings: pack.settings || {},
        dueOn: pack.dueOn || "",
        classIds: [],
      });
      result = { title, description };
    }
    item.title = result?.title || title;
    item.description = result?.description ?? description;
    const listed = state.items.find((row) => row.id === item.id);
    if (listed && listed !== item) {
      listed.title = item.title;
      listed.description = item.description;
    }
    syncCardMeta(item);
    return true;
  }

  function bindPreview(item) {
    const host = hub.querySelector("#hw-lib-preview");
    if (!host) return;
    host.querySelectorAll("[data-preview-close]").forEach((el) => {
      el.onclick = () => {
        host.hidden = true;
        host.innerHTML = "";
        state.previewId = null;
      };
    });
    host.querySelector("[data-preview-use]")?.addEventListener("click", () => {
      host.hidden = true;
      useItem(item.id);
    });
    bindPreviewMeta(item);
  }

  function setLibStatus(message, kind = "bad") {
    const el = hub.querySelector("#hw-lib-status") || hub.querySelector("#hw-lib-assign-status");
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || "";
    el.className = `hw-lib-status${kind ? ` is-${kind}` : ""}`;
  }

  async function openCreate() {
    try {
      await openStudio(null);
    } catch (error) {
      setLibStatus(friendlyLoadError(error) || error.message || "編集画面を開けませんでした。");
    }
  }

  async function openStudio(pack, { historyMode = "push" } = {}) {
    return withHubLoading(async () => {
      let mountTeacherHomework;
      try {
        ({ mountTeacherHomework } = await import(`./homework-studio.js?v=${CACHE}`));
      } catch (error) {
        console.error("[homework-library] studio import failed", error);
        throw new Error("編集画面を開けませんでした。ページを再読み込みしてからもう一度お試しください。");
      }
      rememberView("studio", { pack: pack || null });
      syncHubHistory("studio", { mode: historyMode });
      setHomeworkStudioFocus(true);
      try {
        await mountTeacherHomework(root, {
          ...options,
          ...(pack ? { initialPack: pack } : {}),
          onStudioSnapshot: (snapshot) => rememberView("studio", { pack: snapshot }),
          openLibrary: (opts = {}) => {
            setHomeworkStudioFocus(false);
            rememberView("library");
            // Replace the studio history entry so Back from library returns to the prior hub screen.
            syncHubHistory("library", { mode: "replace", tab: opts.tab || "all" });
            return withHubLoading(
              () => mountHomeworkHub(root, {
                ...options,
                initialView: "library",
                initialTab: opts.tab || "all",
                libNotice: opts.notice || "",
                skipResume: true,
              }),
              "ライブラリをよみこみ中…",
            );
          },
          openReport: options.openReport,
        });
      } catch (error) {
        setHomeworkStudioFocus(false);
        throw error;
      }
    }, "編集画面をよみこみ中…");
  }

  async function openEdit(id) {
    if (!id) return;
    const item = state.items.find((row) => row.id === id);
    if (String(id).startsWith("official-")) {
      const seed = item?._seed;
      if (!seed) {
        setLibStatus("公式テンプレートを開けませんでした。");
        return;
      }
      try {
        await openStudio({
          id: "",
          status: "draft",
          title: seed.title,
          description: seed.description,
          level: seed.level,
          published: true,
          libraryReady: true,
          vocab: seed.vocab,
          questions: seed.questions,
          settings: {
            hints: true,
            sentenceDirection: "ja-to-en",
            types: { multipleChoice: true, matching: true, spelling: true, sentence: true },
          },
        });
      } catch (error) {
        setLibStatus(friendlyLoadError(error));
      }
      return;
    }
    if (item && item.teacherId && item.teacherId !== options.uid) {
      openPreview(id);
      return;
    }
    try {
      const pack = await options.callFunction("getHomeworkEditor", { id });
      await openStudio(pack);
    } catch (error) {
      setLibStatus(friendlyLoadError(error));
    }
  }

  async function duplicateItem(id) {
    setLibStatus("複製しています…", "");
    try {
      if (String(id).startsWith("official-")) {
        const seed = state.items.find((item) => item.id === id)?._seed;
        if (!seed) throw new Error("公式テンプレートが見つかりません。");
        const title = `${seed.title}（コピー）`;
        const settings = {
          hints: true,
          sentenceDirection: "ja-to-en",
          types: { multipleChoice: true, matching: true, spelling: true, sentence: true },
        };
        const questions = (seed.questions || []).map((question) => ({
          ...question,
          approved: true,
          review: false,
        }));
        const result = await options.callFunction("saveHomeworkPack", {
          status: "draft",
          title,
          description: seed.description,
          level: seed.level,
          published: false,
          libraryReady: true,
          vocab: seed.vocab,
          questions,
          settings,
        });
        const newId = result?.id || result?.result?.id;
        if (!newId) throw new Error("複製に失敗しました。");
        // Open immediately with local pack data (no second fetch).
        setLibStatus("");
        await openStudio({
          id: newId,
          status: "draft",
          title,
          description: seed.description || "",
          level: seed.level || "beginner",
          published: false,
          libraryReady: true,
          vocab: seed.vocab || [],
          questions,
          settings,
        });
        return;
      }
      const result = await options.callFunction("duplicateHomeworkPack", { id });
      const newId = result?.id || result?.result?.id;
      if (!newId) throw new Error("複製に失敗しました。");
      let pack = null;
      try {
        pack = await options.callFunction("getHomeworkEditor", { id: newId });
      } catch (error) {
        console.warn("[homework-library] getHomeworkEditor after duplicate", error);
      }
      setLibStatus("");
      if (pack?.questions) {
        await openStudio(pack);
        return;
      }
      await openEdit(newId);
    } catch (error) {
      console.error("[homework-library] duplicate failed", error);
      const message = String(error?.message || "");
      if (/編集画面|studio import|failed to fetch|load failed|network/i.test(message)) {
        setLibStatus(message.includes("編集画面")
          ? message
          : "複製はできましたが、編集画面を開けませんでした。マイライブラリから開いてください。");
        return;
      }
      setLibStatus(friendlyLoadError(error) || message || "複製に失敗しました。");
    }
  }

  async function togglePublished(id, published) {
    try {
      await options.callFunction("setHomeworkPublished", { id, published });
      await refreshLibrary();
      setLibStatus(published ? "公開しました。" : "非公開にしました。", "ok");
    } catch (error) {
      setLibStatus(error.message || "公開設定を変更できませんでした。");
    }
  }

  async function deleteItem(id) {
    if (!await confirmAction({
      title: "この宿題を削除しますか？",
      message: "この操作は取り消せません。",
      confirmLabel: "削除する",
      cancelLabel: "やめる",
      danger: true,
    })) return;
    try {
      await options.callFunction("deleteHomeworkPack", { id });
      await refreshLibrary();
      setLibStatus("削除しました。", "ok");
    } catch (error) {
      setLibStatus(error.message || "削除できませんでした。");
    }
  }

  async function ensureAssignQuestions(item) {
    if (Array.isArray(item._questions)) return item._questions;
    if (item._seed?.questions?.length) {
      item._questions = item._seed.questions;
      return item._questions;
    }
    if (options.lab || String(item.id || "").startsWith("official-")) {
      item._questions = [];
      return item._questions;
    }
    try {
      const pack = await options.callFunction("getHomeworkEditor", { id: item.id });
      item._questions = Array.isArray(pack.questions) ? pack.questions : [];
      if (!item.questionCount) item.questionCount = item._questions.length;
    } catch (error) {
      console.warn("[homework-library] assign questions", error);
      item._questions = [];
    }
    return item._questions;
  }

  async function bindAssign(item) {
    hub.querySelectorAll('[data-lib="library"]').forEach((btn) => {
      btn.onclick = () => {
        state.view = "library";
        state.selected = null;
        paint();
      };
    });
    await loadAssignClasses();
    paintAssignSummary(item);
    ensureAssignQuestions(item).then(() => paintAssignSummary(item));
    hub.querySelector("#hw-lib-classes")?.addEventListener("change", async (event) => {
      if (!event.target.matches("[data-class]")) return;
      event.target.closest(".hw-class-card")?.classList.toggle("is-on", event.target.checked);
      await paintAssignStudents();
      paintAssignSummary(item);
    });
    hub.querySelector("#hw-lib-due")?.addEventListener("change", () => paintAssignSummary(item));
    hub.querySelector("#hw-lib-send").onclick = () => sendAssignment(item);
  }

  function selectedClassIds() {
    return [...hub.querySelectorAll("[data-class]:checked")].map((input) => input.value);
  }

  function paintAssignSummary(item) {
    const host = hub.querySelector("#hw-lib-assign-summary");
    if (!host) return;
    const wasOpen = host.querySelector(".hw-lib-qsum")?.open === true;
    const classIds = selectedClassIds();
    const names = classIds.map((id) => state.classes.find((row) => row.id === id)?.title || id);
    const due = hub.querySelector("#hw-lib-due")?.value || "";
    const people = classIds.reduce((sum, id) => sum + (state.classStudents[id]?.length || 0), 0);
    const questions = Array.isArray(item._questions) ? item._questions : null;
    const rows = questionSummaryRows(questions || []);
    const count = item.questionCount || rows.length || 0;
    let questionBlock = "";
    if (questions === null) {
      questionBlock = `
        <details class="hw-lib-qsum"${wasOpen ? " open" : ""}>
          <summary>
            <span>問題の一覧</span>
            <em>読み込み中…</em>
          </summary>
          <p class="hw-lib-qsum-empty">問題を読み込んでいます…</p>
        </details>`;
    } else if (!rows.length) {
      questionBlock = `
        <details class="hw-lib-qsum"${wasOpen ? " open" : ""}>
          <summary>
            <span>問題の一覧</span>
            <em>0問</em>
          </summary>
          <p class="hw-lib-qsum-empty">表示できる問題がありません。</p>
        </details>`;
    } else {
      const typeCounts = rows.reduce((map, row) => {
        map[row.type] = (map[row.type] || 0) + 1;
        return map;
      }, {});
      const typeLine = Object.entries(typeCounts)
        .map(([type, n]) => `${type} ${n}`)
        .join(" · ");
      questionBlock = `
        <details class="hw-lib-qsum"${wasOpen ? " open" : ""}>
          <summary>
            <span>問題の一覧</span>
            <em>${rows.length}問 · タップして表示</em>
          </summary>
          <p class="hw-lib-qsum-types">${escapeHtml(typeLine)}</p>
          <ol class="hw-lib-qsum-list">
            ${rows.map((row) => `
              <li>
                <span class="hw-lib-qsum-type">${escapeHtml(row.type)}</span>
                <div class="hw-lib-qsum-copy">
                  <strong>${escapeHtml(row.prompt)}</strong>
                  ${row.detail ? `<small>${escapeHtml(row.detail)}</small>` : ""}
                </div>
              </li>`).join("")}
          </ol>
        </details>`;
    }
    host.innerHTML = `
      <h4>3. 内容を確認</h4>
      <dl class="hw-summary-list">
        <div><dt>タイトル</dt><dd>${escapeHtml(item.title)}</dd></div>
        <div><dt>問題</dt><dd>${count}問</dd></div>
        <div><dt>クラス</dt><dd>${names.length ? names.map(escapeHtml).join("、") : "未選択"}</dd></div>
        <div><dt>提出期日</dt><dd>${due ? escapeHtml(due) : "なし"}</dd></div>
        <div><dt>配信先</dt><dd>${people ? `${people}人` : "—"}</dd></div>
      </dl>
      ${questionBlock}`;
  }

  async function studentsForClass(classId) {
    if (state.classStudents[classId]) return state.classStudents[classId];
    if (options.lab || !options.db || classId === "lab-class") {
      const demo = [
        { id: "lab-1", name: "プレビュー生徒 A" },
        { id: "lab-2", name: "プレビュー生徒 B" },
      ];
      state.classStudents[classId] = demo;
      return demo;
    }
    try {
      const snap = await getDocs(query(collection(options.db, "bookings"), where("classId", "==", classId)));
      const rows = [];
      const seen = new Set();
      for (const docSnap of snap.docs) {
        const data = docSnap.data();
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
    } catch {
      state.classStudents[classId] = [];
      return [];
    }
  }

  async function paintAssignStudents() {
    const host = hub.querySelector("#hw-lib-students");
    const summary = hub.querySelector("#hw-lib-students-summary");
    if (!host) return;
    const selected = selectedClassIds();
    if (!selected.length) {
      if (summary) summary.textContent = "クラスを選ぶと表示されます";
      host.innerHTML = `<p class="hw-assign-students-empty">クラスにチェックを入れると、予約している生徒が出ます。</p>`;
      return;
    }
    host.innerHTML = `<p class="hw-assign-students-loading">生徒を読み込み中…</p>`;
    const groups = [];
    for (const classId of selected) {
      const students = await studentsForClass(classId);
      groups.push({
        title: state.classes.find((row) => row.id === classId)?.title || classId,
        students,
      });
    }
    const total = groups.reduce((sum, group) => sum + group.students.length, 0);
    if (summary) summary.textContent = `${groups.length}クラス · ${total}人`;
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
          : `<p class="hw-assign-students-empty">このクラスに予約している生徒はまだいません。</p>`}
      </section>`).join("");
  }

  async function loadAssignClasses() {
    const host = hub.querySelector("#hw-lib-classes");
    if (!host) return;
    if (options.lab || !options.db) {
      state.classes = [{ id: "lab-class", title: "プレビューのクラス" }];
      host.innerHTML = `<label class="hw-class-card">
        <input data-class type="checkbox" value="lab-class">
        <span class="hw-class-card-body"><strong>プレビューのクラス</strong><small>2人</small></span>
      </label>`;
      return;
    }
    const me = await getDoc(doc(options.db, "users", options.uid));
    const role = me.data()?.role;
    const classQuery = role === "owner"
      ? query(collection(options.db, "classes"), where("status", "==", "open"))
      : query(collection(options.db, "classes"), where("teacherId", "==", options.uid));
    const snap = await getDocs(classQuery);
    state.classes = snap.docs.map((item) => ({ id: item.id, title: item.data().title || "クラス" }));
    host.innerHTML = state.classes.length
      ? state.classes.map((item) => `<label class="hw-class-card">
          <input data-class type="checkbox" value="${escapeHtml(item.id)}">
          <span class="hw-class-card-body"><strong>${escapeHtml(item.title)}</strong><small>…</small></span>
        </label>`).join("")
      : `<p class="hw-note">担当クラスがまだありません。</p>`;
    const preset = homeworkClass();
    if (preset) {
      const input = [...host.querySelectorAll("[data-class]")].find((item) => item.value === preset);
      if (input) {
        input.checked = true;
        input.closest(".hw-class-card")?.classList.add("is-on");
        paintAssignStudents();
      }
    }
    state.classes.forEach((item) => {
      studentsForClass(item.id).then((students) => {
        const card = [...host.querySelectorAll(".hw-class-card")].find((el) => el.querySelector(`[data-class][value="${item.id}"]`));
        const small = card?.querySelector("small");
        if (small) small.textContent = `${students.length}人`;
      }).catch(() => {});
    });
  }

  async function sendAssignment(item) {
    const classIds = selectedClassIds();
    const dueOn = hub.querySelector("#hw-lib-due")?.value || "";
    const sendBtn = hub.querySelector("#hw-lib-send");
    if (!classIds.length) {
      setLibStatus("出すクラスを選んでください。");
      return;
    }
    sendBtn.disabled = true;
    setLibStatus("宿題を生徒に送信しています・・・", "");
    try {
      const questions = item.official && item._seed?.questions?.length
        ? item._seed.questions
        : await ensureAssignQuestions(item);
      if (options.db && questions?.length) {
        const sync = await syncHomeworkVoiceRemote(
          linesForQuestions(questions),
          options.db,
          { force: true },
        );
        if (sync.missing.length || sync.failed.length) {
          setLibStatus(
            `音声の共有に失敗しました（未共有 ${(sync.missing.length || 0) + (sync.failed.length || 0)}件）。宿題スタジオで音声を確認してから配信してください。`,
          );
          sendBtn.disabled = false;
          return;
        }
      }
      if (item.official && item._seed) {
        await options.callFunction("saveHomeworkPack", {
          status: "assigned",
          title: item.title,
          description: item.description,
          level: item.level,
          dueOn,
          classIds,
          vocab: item._seed.vocab,
          questions: item._seed.questions,
          published: false,
          libraryReady: false,
          settings: {
            hints: true,
            sentenceDirection: "ja-to-en",
            types: { multipleChoice: true, matching: true, spelling: true, sentence: true },
          },
        });
      } else {
        await options.callFunction("assignHomeworkFromTemplate", {
          templateId: item.id,
          classIds,
          dueOn,
        });
      }
      setLibStatus("宿題を配信しました。ライブラリにもどれます。", "ok");
      setTimeout(() => {
        state.view = "library";
        state.selected = null;
        paint();
      }, 900);
    } catch (error) {
      setLibStatus(error.message || "配信に失敗しました。");
      sendBtn.disabled = false;
    }
  }

  root._confirmLeave = () => true;

  const applyHubHistory = async (snap) => {
    if (!snap?.[HISTORY_KIND]) return false;
    historySilent = true;
    try {
      if (snap.view === "studio") {
        const pack = readHwResume()?.pack || null;
        await openStudio(pack, { historyMode: "none" });
        return true;
      }
      setHomeworkStudioFocus(false);
      if (!hub.isConnected) {
        await mountHomeworkHub(root, {
          ...options,
          initialView: snap.view === "sent-detail" || snap.view === "assign" ? "library" : (snap.view || "library"),
          initialTab: snap.tab || "all",
          skipResume: true,
          historyRestore: snap,
        });
        return true;
      }
      if (snap.tab) state.tab = snap.tab;
      if (snap.view === "landing") {
        state.view = "library";
        state.selected = null;
        await paint({ historyMode: "none" });
        return true;
      }
      if (snap.view === "assign" && snap.selectedId) {
        if (!state.items.length) await refreshLibrary();
        const item = state.items.find((row) => row.id === snap.selectedId);
        if (item) {
          state.selected = item;
          state.view = "assign";
          await paint({ historyMode: "none" });
          return true;
        }
      }
      if (snap.view === "sent-detail" && snap.sentId) {
        await openSentDetail(snap.sentId, snap.sentOrigin || "sent", { historyMode: "none" });
        return true;
      }
      state.view = "library";
      state.selected = null;
      await paint({ historyMode: "none" });
      return true;
    } finally {
      historySilent = false;
    }
  };

  if (root._hwHubPopstate) {
    window.removeEventListener("popstate", root._hwHubPopstate);
  }
  root._hwHubPopstate = (event) => {
    const snap = event.state;
    if (!snap?.[HISTORY_KIND]) return;
    applyHubHistory(snap).catch((error) => {
      console.warn("[homework-library] history restore failed", error);
    });
  };
  window.addEventListener("popstate", root._hwHubPopstate);
  const prevStop = root._stopHomeworkStudio;
  root._stopHomeworkStudio = () => {
    window.removeEventListener("popstate", root._hwHubPopstate);
    root._hwHubPopstate = null;
    try { root._hwLibFilterCleanup?.(); } catch { /* ignore */ }
    root._hwLibFilterCleanup = null;
    try { prevStop?.(); } catch { /* ignore */ }
  };

  if (options.historyRestore?.[HISTORY_KIND]) {
    await applyHubHistory(options.historyRestore);
  } else {
    await paint({ historyMode: "replace" });
  }

  if (options.libNotice) {
    setLibStatus(options.libNotice, "ok");
  }

  if (!options.skipResume && !options.historyRestore && resumeView === "studio" && resume?.pack) {
    try {
      await openStudio(resume.pack);
    } catch (error) {
      console.warn("[homework-library] resume studio failed", error);
    }
  } else if (!options.skipResume && !options.historyRestore && resumeView === "assign" && resume?.selectedId) {
    const item = state.items.find((row) => row.id === resume.selectedId);
    if (item) {
      state.selected = item;
      state.view = "assign";
      await paint();
    }
  }
}
