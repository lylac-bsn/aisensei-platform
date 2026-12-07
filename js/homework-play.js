import { playPrompt, stopPrompt, unlockHomeworkAudio } from "./homework-audio.js?v=20261128-nofeedback";
import { hydrateHomeworkVoice, linesForQuestions } from "./homework-voice-bank.js?v=20261128-nofeedback";
import { playHomeworkSfx, preloadHomeworkSfx, resultSound, stopHomeworkSfx } from "./homework-sfx.js?v=20261031-hw-voicefix";
import { panelLoadingHtml } from "./hub-loading.js?v=20261205-loadui1";

const PRAISE = ["せいかい！", "すごいね！", "そのちょうし！", "ばっちり！", "やったね！", "いいね！"];
const MISS_TIPS = ["おしい！", "だいじょうぶ！", "つぎも がんばろう！", "もういっかい！"];
const REVIEW_PRAISE = ["せいかい！", "よくできたね！"];
/** Visual session progress: main homework fills ~90%, review fills the last ~10%. */
const MAIN_PROGRESS_CAP = 90;
const REVIEW_PROGRESS_CAP = 10;
let missTipCursor = 0;
let voiceDb = null;

let playGenerateVoice = true;

function playLine(text, lang) {
  return playPrompt(text, lang, {
    db: voiceDb,
    // Students should use teacher-shared clips. Preview/studio may allow generation.
    generate: playGenerateVoice,
  });
}

const PLAY_ICON = {
  back: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6 9 12l6 6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  star: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3.4 2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 15.8 7.2 18.3l.9-5.4L4.2 9.1l5.4-.8L12 3.4z"/></svg>`,
  speaker: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5l4.5 4V5Z"/><path d="M15 9.5a4 4 0 0 1 0 5"/><path d="M18 7a7.5 7.5 0 0 1 0 10"/></svg>`,
  regen: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 13.7-5.7L20 8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M20 4v4h-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M20 12a8 8 0 0 1-13.7 5.7L4 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M4 20v-4h4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  next: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h12M13 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  check: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  target: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>`,
  mascot: `<img src="images/fukurou.svg" alt="" class="hw-mascot-owl" width="88" height="95" decoding="async">`,
};

function nextMissTip() {
  const tip = MISS_TIPS[missTipCursor % MISS_TIPS.length];
  missTipCursor += 1;
  return tip;
}

function voiceLang(text) {
  return /[\u3040-\u30ff\u4e00-\u9fff]/.test(text) ? "ja" : "en";
}

function matchedIdsFromAttempt(attempt) {
  const matched = new Set();
  (attempt?.matched || []).forEach((mark) => {
    const [leftId, rightId] = String(mark || "").split(":");
    if (leftId) matched.add(leftId);
    if (rightId) matched.add(rightId);
  });
  return matched;
}

function sameChoice(a, b) {
  return String(a || "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase()
    === String(b || "")
      .normalize("NFKC")
      .trim()
      .replace(/\s+/g, " ")
      .toLowerCase();
}

function attemptRecorded(outcome) {
  if (!outcome) return false;
  return Boolean(outcome.correct || outcome.tries > 0 || (outcome.matched || []).length);
}

export async function mountHomeworkPlayer(root, options) {
  unlockHomeworkAudio();
  voiceDb = options.db || null;
  playGenerateVoice = options.generateVoice === true;
  const source = Array.isArray(options.questions) ? options.questions : [];
  const outcomes = new Map();
  const replay = Boolean(options.replay);
  const saved = replay ? null : await options.loadProgress?.().catch(() => null);
  if (saved?.attempts) {
    Object.entries(saved.attempts).forEach(([id, attempt]) => {
      if (attempt?.correct) outcomes.set(id, { correct: true, tries: attempt.tries || 1 });
      else if (attempt) outcomes.set(id, { correct: false, tries: attempt.tries || 1, matched: attempt.matched || [] });
    });
  }
  let order = source.filter((question) => !attemptRecorded(outcomes.get(question.id)));
  let reviewing = false;
  let reviewUsed = false;
  let cursor = 0;
  let praise = 0;
  let streak = 0;
  let stars = 0;
  let lastStarGain = 0;
  let soundToken = 0;
  if (!replay && saved?.completed) {
    stars = Math.max(0, Math.round(Number(saved.stars) || 0));
    reviewUsed = Boolean(saved.reviewCompleted);
    // Prefer local outcomes (same as preview) over a stale server correctCount.
    const savedCorrect = Math.max(
      countCorrect(),
      Math.round(Number(saved.correctCount) || 0)
    );
    // Viewing saved results: replay the celebration (owl, sound) but do not re-submit.
    await paintDone(savedCorrect, saved.total || source.length, true, { sync: false });
    return;
  }
  let pendingReviewIntro = false;
  if (!order.length) {
    const missed = source.filter((question) => {
      const outcome = outcomes.get(question.id);
      return outcome && !outcome.correct;
    });
    if (missed.length) {
      reviewUsed = true;
      reviewing = true;
      order = missed;
      pendingReviewIntro = true;
    } else {
      await paintDone(countCorrect(), source.length, false);
      return;
    }
  }
  await hydrateHomeworkVoice(linesForQuestions(source), options.db);
  /** Review questions the student has already checked (for continuous bar). */
  let reviewAttempted = 0;
  preloadHomeworkSfx();

  /** Earnable stars: miss = few, correct = more, streak = bonus (+ a little luck). */
  function computeStarGain(ok, streakAfter) {
    if (!ok) return 1 + Math.floor(Math.random() * 2); // 1–2
    const base = 10 + Math.floor(Math.random() * 6); // 10–15
    const streakExtra = Math.max(0, streakAfter - 1) * (3 + Math.floor(Math.random() * 3)); // +3–5 each
    const milestone = streakAfter > 0 && streakAfter % 5 === 0
      ? 12 + Math.floor(Math.random() * 9) // 12–20 every 5 in a row
      : 0;
    return base + streakExtra + milestone;
  }

  function playResult(ok) {
    const next = resultSound(streak, ok);
    streak = next.streak;
    lastStarGain = computeStarGain(ok, streak);
    stars += lastStarGain;
    return Promise.resolve(playHomeworkSfx(next.name));
  }

  function refreshStarsUi(play, { bump = false } = {}) {
    const host = play || root;
    const streakEl = host.querySelector(".hw-streak b");
    const wrap = host.querySelector(".hw-streak");
    if (streakEl) streakEl.textContent = String(stars);
    if (!wrap) return;
    wrap.title = `スター ${stars}`;
    wrap.setAttribute("aria-label", `スター ${stars}`);
    if (lastStarGain > 0) {
      wrap.querySelector(".hw-star-gain")?.remove();
      const gain = document.createElement("span");
      gain.className = "hw-star-gain";
      gain.textContent = `+${lastStarGain}`;
      wrap.appendChild(gain);
      window.setTimeout(() => gain.remove(), 900);
    }
    if (bump) {
      wrap.classList.remove("is-bump");
      void wrap.offsetWidth;
      wrap.classList.add("is-bump");
    } else {
      wrap.classList.remove("is-bump");
    }
  }

  function mainAttemptedCount() {
    return source.filter((question) => attemptRecorded(outcomes.get(question.id))).length;
  }

  function hasMissedQuestions() {
    return source.some((question) => {
      const outcome = outcomes.get(question.id);
      return outcome && !outcome.correct;
    });
  }

  /** Visual session progress only — scoring/reporting stay on existing attempt data. */
  function sessionProgress() {
    const mainTotal = Math.max(source.length, 1);
    const mainDone = mainAttemptedCount();
    if (!reviewing) {
      // Reserve the last 10% only when a missed-question review is still ahead.
      const reviewPending = !reviewUsed && hasMissedQuestions();
      const mainCap = reviewPending || mainDone < mainTotal ? MAIN_PROGRESS_CAP : 100;
      const mainPct = Math.min(mainCap, (mainDone / mainTotal) * mainCap);
      return { mainPct, reviewPct: 0, overall: mainPct };
    }
    const reviewTotal = Math.max(order.length, 1);
    const reviewDone = Math.min(
      Math.max(reviewAttempted, cursor + (attemptRecorded(outcomes.get(order[cursor]?.id)) ? 1 : 0), 0),
      order.length,
    );
    const reviewPct = (reviewDone / reviewTotal) * REVIEW_PROGRESS_CAP;
    return {
      mainPct: MAIN_PROGRESS_CAP,
      reviewPct,
      overall: MAIN_PROGRESS_CAP + reviewPct,
    };
  }

  function progressBarHtml({ forIntro = false } = {}) {
    const { mainPct, reviewPct, overall } = sessionProgress();
    const label = reviewing || forIntro ? "しゅくだいのしんちょく（ふくしゅうふくむ）" : "しんちょく";
    return `
      <div class="hw-bar hw-session-bar${reviewing || forIntro ? " is-review-phase" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(overall)}" aria-label="${label}">
        <span class="hw-bar-fill hw-bar-main" style="width:${mainPct}%"></span>
        <span class="hw-bar-fill hw-bar-review" style="width:${reviewPct}%; left:${mainPct}%"></span>
      </div>`;
  }

  function refreshSessionBar(play) {
    const bar = play?.querySelector(".hw-session-bar");
    if (!bar) return;
    const { mainPct, reviewPct, overall } = sessionProgress();
    bar.setAttribute("aria-valuenow", String(Math.round(overall)));
    const main = bar.querySelector(".hw-bar-main");
    const review = bar.querySelector(".hw-bar-review");
    if (main) main.style.width = `${mainPct}%`;
    if (review) {
      review.style.width = `${reviewPct}%`;
      review.style.left = `${mainPct}%`;
    }
  }

  function streakBadgeHtml() {
    return `<span class="hw-streak" title="スター ${stars}" aria-label="スター ${stars}">${PLAY_ICON.star}<b>${stars}</b></span>`;
  }

  function reviewRemaining() {
    return Math.max(order.length - cursor, 0);
  }

  function isLastInOrder() {
    return order.length > 0 && cursor >= order.length - 1;
  }

  /** True when 「つぎへ」 would open the result screen (not another question / review). */
  function nextLeadsToResults() {
    if (!isLastInOrder()) return false;
    if (reviewing || reviewUsed) return true;
    const missed = source.some((question) => {
      const outcome = outcomes.get(question.id);
      return outcome && !outcome.correct;
    });
    if (missed) return false;
    return source.every((question) => attemptRecorded(outcomes.get(question.id)));
  }

  function nextActionLabel() {
    return nextLeadsToResults() ? "けっかをみる" : "つぎへ";
  }

  function countCorrect() {
    return source.filter((question) => outcomes.get(question.id)?.correct).length;
  }

  function beginMissedReview(missed) {
    reviewUsed = true;
    reviewing = true;
    order = missed;
    cursor = 0;
    reviewAttempted = 0;
    paintReviewIntro(missed.length);
  }

  function animateStarCount(el, target, { duration = 900 } = {}) {
    if (!el) return;
    const end = Math.max(0, Math.round(Number(target) || 0));
    const reduceMotion = typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion || end <= 0) {
      el.textContent = String(end);
      return;
    }
    const start = Math.max(0, Math.floor(end * 0.55));
    const began = performance.now();
    const tick = (now) => {
      if (!el.isConnected) return;
      const t = Math.min(1, (now - began) / duration);
      const eased = 1 - ((1 - t) ** 3);
      el.textContent = String(Math.round(start + (end - start) * eased));
      if (t < 1) requestAnimationFrame(tick);
      else el.textContent = String(end);
    };
    el.textContent = String(start);
    requestAnimationFrame(tick);
  }

  /** Minimal character-focused gate before the one-time mistake review. */
  function paintReviewIntro(count) {
    soundToken += 1;
    stopHomeworkSfx();
    stopPrompt();
    root.innerHTML = "";
    const play = document.createElement("section");
    play.className = "hw-play hw-review-intro";
    const remainLabel = `のこり ${count} もん`;
    play.innerHTML = `
      <div class="hw-review-intro-shell">
        <div class="hw-review-intro-stage">
          <div class="hw-review-intro-group" role="status">
            <div class="hw-review-intro-stars">${streakBadgeHtml()}</div>
            <div class="hw-review-intro-mascot" aria-hidden="true">${PLAY_ICON.mascot}</div>
            <h2 class="hw-review-intro-title">あとすこし！</h2>
            <p class="hw-review-intro-copy">まちがえた もんだいに<br>もういちど チャレンジしよう！</p>
            <p class="hw-review-intro-remain" aria-live="polite">${remainLabel}</p>
            <button type="button" class="hw-review-intro-cta" data-review-start>チャレンジする</button>
          </div>
        </div>
      </div>`;
    play.querySelector("[data-review-start]")?.addEventListener("click", () => {
      render();
    });
    root.appendChild(play);
    const starValue = play.querySelector(".hw-review-intro-stars .hw-streak b");
    animateStarCount(starValue, stars, { duration: 1000 });
    play.querySelector(".hw-review-intro-stars .hw-streak")?.classList.add("is-countup");
  }

  function paintShell(question) {
    root.innerHTML = "";
    const play = document.createElement("section");
    play.className = reviewing ? "hw-play is-review" : "hw-play";
    const questionNo = Math.min(cursor + 1, order.length);
    const questionTotal = order.length;
    const remain = reviewRemaining();
    const remainLabel = remain === 1 ? "1もん" : `${remain}もん`;
    const topCenter = reviewing
      ? `<div class="hw-review-head" aria-live="polite">
            <span class="hw-review-time-tag is-compact"><span class="hw-review-time-ico" aria-hidden="true">${PLAY_ICON.regen}</span>ふくしゅうタイム</span>
            <p class="hw-review-remain-inline">のこり ${remainLabel}</p>
          </div>`
      : `<p class="hw-count" aria-live="polite"><strong>${questionNo}</strong> / ${questionTotal}</p>`;
    play.innerHTML = `
      <div class="hw-play-deco" aria-hidden="true">
        <span class="hw-blob hw-blob-a"></span>
        <span class="hw-blob hw-blob-b"></span>
        <span class="hw-blob hw-blob-c"></span>
        <span class="hw-spark hw-spark-a"></span>
        <span class="hw-spark hw-spark-b"></span>
      </div>
      <div class="hw-play-card">
        <div class="hw-top">
          ${options.onClose ? `<button type="button" class="hw-back" data-close aria-label="もどる" title="もどる">${PLAY_ICON.back}</button>` : `<span class="hw-back-spacer"></span>`}
          ${topCenter}
          <div class="hw-progress-meta">${streakBadgeHtml()}</div>
        </div>
        ${progressBarHtml()}
        <div class="hw-ask-block">
          <div class="hw-mascot" data-mascot aria-hidden="true">${PLAY_ICON.mascot}</div>
          <div class="hw-ask">
            <button type="button" class="hw-speaker" aria-label="きく">${PLAY_ICON.speaker}</button>
            <div class="hw-ask-text">
              <p class="hw-prompt"></p>
              <p class="hw-sub"></p>
            </div>
          </div>
        </div>
        <div class="hw-body"></div>
        <div class="hw-submit">
          <button type="button" class="hw-check" disabled>こたえをチェック</button>
          <button type="button" class="hw-next" hidden>${nextActionLabel()}</button>
          <div class="hw-feedback" hidden>
            <p class="hw-live" role="status"></p>
          </div>
        </div>
      </div>`;
    play.querySelector("[data-close]")?.addEventListener("click", () => {
      stopHomeworkSfx();
      stopPrompt();
      // Progress is already persisted per answer/pair; leaving resumes from saved state.
      options.onClose();
    });
    const prompt = play.querySelector(".hw-prompt");
    const sub = play.querySelector(".hw-sub");
    // Assigned questions drop lessonKind. An English promptEn is the sentence being asked.
    const englishLeads = /[A-Za-z]/.test(question.promptEn || "");
    if (question.type === "matching") {
      prompt.textContent = question.promptJa || "えいごを ならぼう";
      sub.textContent = "日本語をタップして、合う英語をタップしよう！";
      sub.hidden = false;
    } else if (englishLeads) {
      prompt.textContent = question.promptEn;
      prompt.classList.add("is-english");
      sub.textContent = question.promptJa || "";
      sub.hidden = !question.promptJa;
    } else {
      prompt.textContent = question.promptJa || "えいごを ならぼう";
      sub.textContent = question.promptEn || "";
      sub.hidden = !question.promptEn;
    }
    const spoken = question.speak?.prompt;
    const speaker = play.querySelector(".hw-speaker");
    speaker.hidden = !spoken?.text;
    const replay = () => {
      if (!spoken?.text) return;
      speaker.disabled = true;
      speaker.classList.add("is-speaking");
      playLine(spoken.text, spoken.lang).finally(() => {
        speaker.disabled = false;
        speaker.classList.remove("is-speaking");
      });
    };
    speaker.addEventListener("click", replay);
    // Play the question once on arrival. The speaker button repeats it.
    if (spoken?.text) replay();
    const next = play.querySelector(".hw-next");
    if (question.type === "matching") {
      next.hidden = false;
      next.disabled = true;
      next.classList.remove("is-ready", "is-continue");
    }
    next.addEventListener("click", () => {
      if (next.disabled || next.dataset.locked === "1") return;
      next.dataset.locked = "1";
      next.disabled = true;
      const current = outcomes.get(question.id);
      if (!current?.correct) outcomes.set(question.id, { correct: false, tries: current?.tries || 1 });
      advance();
    });
    root.appendChild(play);
    return play;
  }

  function speakAfter(soundDone, line) {
    const token = ++soundToken;
    return soundDone.then(() => {
      if (token !== soundToken) return;
      return playLine(line, voiceLang(line));
    });
  }

  function setFeedback(play, text, kind = "") {
    const wrap = play.querySelector(".hw-feedback");
    const live = play.querySelector(".hw-live");
    if (!wrap || !live) return;
    wrap.hidden = !text;
    wrap.classList.toggle("is-good", kind === "good");
    wrap.classList.toggle("is-miss", kind === "miss");
    live.textContent = text || "";
  }

  function lockAnswerUi(play, { success = false } = {}) {
    play.querySelectorAll("button, input").forEach((item) => {
      if (item.classList.contains("hw-next") || item.classList.contains("hw-back") || item.classList.contains("hw-speaker")) return;
      item.disabled = true;
    });
    const check = play.querySelector(".hw-check");
    const next = play.querySelector(".hw-next");
    if (check) {
      check.hidden = true;
      check.textContent = "こたえをチェック";
    }
    if (next) {
      next.hidden = false;
      next.disabled = false;
      next.textContent = nextActionLabel();
      next.classList.toggle("is-ready", success);
      next.classList.toggle("is-continue", !success);
      next.dataset.locked = "";
    }
    if (reviewing) {
      reviewAttempted = Math.max(reviewAttempted, cursor + 1);
    }
    // Refresh after every answered question (main + review), not only in review.
    refreshSessionBar(play);
  }

  /** Wrong answer: reveal the solution once, then continue (Duolingo-style). */
  function showMiss(play, solution = "") {
    play.classList.add("is-miss");
    play.classList.remove("is-good");
    lockAnswerUi(play, { success: false });
    const solutionText = String(solution || "").trim();
    const tip = reviewing ? "よくチャレンジしたね！" : nextMissTip();
    setFeedback(
      play,
      solutionText
        ? (reviewing
          ? `${tip} せいかいは「${solutionText}」だよ。`
          : `${tip} せいかいは「${solutionText}」だよ。`)
        : tip,
      "miss",
    );
    const mascot = play.querySelector("[data-mascot]");
    mascot?.classList.remove("is-celebrate", "is-cheer");
    mascot?.classList.add("is-encourage");
    const soundDone = playResult(false);
    refreshStarsUi(play, { bump: false });
    // Speak only the correct answer clip — no shared miss-phrase bank.
    if (solutionText) speakAfter(soundDone, solutionText);
  }

  function showCorrect(play, spoken, sound = true, message) {
    play.classList.add("is-good");
    play.classList.remove("is-miss");
    lockAnswerUi(play, { success: true });
    if (message !== undefined) {
      setFeedback(play, message, message ? "good" : "");
    } else if (reviewing) {
      setFeedback(play, REVIEW_PRAISE[praise % REVIEW_PRAISE.length], "good");
      praise += 1;
    } else {
      setFeedback(play, PRAISE[praise % PRAISE.length], "good");
      praise += 1;
    }
    const mascot = play.querySelector("[data-mascot]");
    mascot?.classList.remove("is-encourage");
    mascot?.classList.add("is-cheer");
    if (sound) {
      playResult(true);
      refreshStarsUi(play, { bump: true });
    } else {
      refreshStarsUi(play, { bump: false });
    }
  }

  function render() {
    const question = order[cursor];
    if (!question) {
      paintDone(countCorrect(), source.length);
      return;
    }
    const started = performance.now();
    const play = paintShell(question);
    const body = play.querySelector(".hw-body");
    const check = play.querySelector(".hw-check");
    const live = play.querySelector(".hw-live");
    let answer = null;
    const markReady = (ready) => {
      check.disabled = !ready;
    };

    if (question.type === "multipleChoice") {
      const choices = document.createElement("div");
      choices.className = "hw-choices";
      (question.choices || []).forEach((choice) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hw-choice";
        button.textContent = choice;
        button.addEventListener("click", () => {
          if (button.disabled) return;
          // Tap = listen + select. Submit only via チェック so students can hear first.
          answer = choice;
          play.classList.remove("is-miss");
          playLine(choice, voiceLang(choice));
          choices.querySelectorAll(".hw-choice").forEach((item) => {
            item.classList.toggle("is-picked", item === button);
            item.classList.remove("is-wrong", "is-right");
          });
          markReady(true);
        });
        choices.appendChild(button);
      });
      body.appendChild(choices);
    } else if (question.type === "spelling") {
      body.appendChild(buildLetters(question, (value, ready) => {
        answer = value;
        markReady(ready);
      }));
    } else if (question.type === "sentence") {
      body.appendChild(buildSentence(question, (tokens, ready) => {
        answer = tokens;
        markReady(ready);
      }));
    } else {
      check.hidden = true;
      const next = play.querySelector(".hw-next");
      const savedAttempt = saved?.attempts?.[question.id] || outcomes.get(question.id) || null;
      buildMatching(question, body, live, (ok) => {
        const sound = playResult(ok);
        refreshStarsUi(play, { bump: ok });
        return sound;
      }, async (leftId, rightId) => options.grade(question.id, {
        kind: "pair",
        leftId,
        rightId,
        elapsedMs: 0,
      }), async () => {
        await options.grade(question.id, { kind: "matching-done", elapsedMs: Math.round(performance.now() - started) });
        const prev = outcomes.get(question.id);
        outcomes.set(question.id, { correct: true, tries: (prev?.tries || 0) + 1 });
        showCorrect(play, "", false, "");
      }, () => {
        playResult(false);
        refreshStarsUi(play, { bump: false });
      }, next, {
        initialMatched: matchedIdsFromAttempt(savedAttempt),
      });
      return;
    }

    check.addEventListener("click", async () => {
      if (check.disabled || check.textContent === "つぎへ") return;
      check.disabled = true;
      check.textContent = "…";
      // Stop choice playback before feedback — never re-speak the wrong pick.
      stopPrompt();
      try {
        const result = await options.grade(question.id, {
          kind: "answer",
          answer,
          elapsedMs: Math.round(performance.now() - started),
        });
        const prev = outcomes.get(question.id);
        outcomes.set(question.id, { correct: Boolean(result.correct), tries: (prev?.tries || 0) + 1 });
        if (!play.isConnected) return;
        if (question.type === "multipleChoice") {
          const solution = result.solution || "";
          play.querySelectorAll(".hw-choice").forEach((button) => {
            if (sameChoice(button.textContent, answer)) {
              button.classList.add(result.correct ? "is-right" : "is-wrong");
            }
            if (!result.correct && solution && sameChoice(button.textContent, solution)) {
              button.classList.add("is-right");
            }
          });
        }
        if (result.correct) showCorrect(play);
        else showMiss(play, result.solution || "");
      } catch (error) {
        check.disabled = false;
        check.textContent = "こたえをチェック";
        setFeedback(play, error.message, "miss");
      }
    });
  }

  function advance() {
    soundToken += 1;
    stopHomeworkSfx();
    stopPrompt();
    cursor += 1;
    if (cursor < order.length) {
      render();
      return;
    }
    const missed = source.filter((question) => {
      const outcome = outcomes.get(question.id);
      return outcome && !outcome.correct;
    });
    if (missed.length && !reviewUsed) {
      beginMissedReview(missed);
      return;
    }
    paintDone(countCorrect(), source.length);
  }

  async function paintDone(correct, total, celebrate = true, { sync = celebrate } = {}) {
    soundToken += 1;
    stopHomeworkSfx();
    stopPrompt();
    let summary = { correct, total, percent: total ? Math.round((correct / total) * 100) : 0, stars };
    // Only call finish when the student just completed a run — not when
    // re-opening an already-finished homework summary screen.
    if (options.finish && sync) {
      root.innerHTML = `<section class="hw-play hw-result-loading">${panelLoadingHtml("けっかをよみこみ中…")}</section>`;
      try {
        const finished = await options.finish({
          correct,
          total,
          stars,
          reviewUsed,
        });
        summary = {
          ...summary,
          ...finished,
          // Keep the live session score (preview parity) if sync lagged.
          correct: Math.max(
            Number(correct) || 0,
            Number(finished?.correct) || 0
          ),
          total: Math.max(
            Number(total) || 0,
            Number(finished?.total) || 0
          ),
          stars: Math.max(
            Number(stars) || 0,
            Number(finished?.stars) || 0
          ),
        };
        summary.percent = summary.total
          ? Math.round((summary.correct / summary.total) * 100)
          : 0;
      } catch (error) {
        summary.error = error.message;
      }
    }
    const finalCorrect = Math.max(Number(summary.correct) || 0, Number(correct) || 0);
    const finalTotal = Math.max(Number(summary.total) || 0, Number(total) || 0) || total;
    const finalStars = Math.max(0, Math.round(Number(summary.stars ?? stars) || 0));
    stars = finalStars;
    if (summary.reviewCompleted) reviewUsed = true;
    const percent = finalTotal ? Math.round((finalCorrect / finalTotal) * 100) : 0;
    const encourage = percent >= 100
      ? "ぜんもん せいかい！ すごいね！"
      : (percent >= 80
        ? "すごいね！ よくできたね！"
        : "さいごまで よくがんばったね！");
    // Stars are session-earned during this homework run (including review), not an account balance.
    const reviewAck = reviewUsed
      ? `<p class="hw-done-review"><span class="hw-done-review-flare" aria-hidden="true"></span><span class="hw-done-review-ico" aria-hidden="true">${PLAY_ICON.check}</span>ふくしゅうも かんりょう！<span class="hw-done-review-flare" aria-hidden="true"></span></p>`
      : "";
    root.innerHTML = "";
    const done = document.createElement("section");
    done.className = `hw-play hw-done${celebrate ? " is-celebrate" : ""}`;
    const laurel = `<span class="hw-done-laurel" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 20c-4.2-1.6-7-4.8-7-9.2C5 5.6 8.2 3 12 3c3.8 0 7 2.6 7 7.8 0 4.4-2.8 7.6-7 9.2Z" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 20c-1.6-3.2-1.8-6.4-.6-9.6M12 20c1.6-3.2 1.8-6.4.6-9.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></span>`;
    done.innerHTML = `
      <div class="hw-done-decor" aria-hidden="true">
        <span class="hw-done-rays"></span>
        <div class="hw-done-clouds"></div>
        <img class="hw-done-fly" src="images/learny-celebration-fly.png" alt="" width="220" height="220" decoding="async">
          <img class="hw-done-peek" src="images/learny-celebration-peek.png?v=20261129-bleed11" alt="" width="492" height="390" decoding="async">
        <span class="hw-done-spark hw-done-spark-a"></span>
        <span class="hw-done-spark hw-done-spark-b"></span>
        <span class="hw-done-spark hw-done-spark-c"></span>
        <span class="hw-done-spark hw-done-spark-d"></span>
        <span class="hw-done-spark hw-done-spark-e"></span>
        <span class="hw-done-spark hw-done-spark-f"></span>
      </div>
      <div class="hw-done-workspace">
        <div class="hw-done-main">
          <div class="hw-done-ribbon-wrap">
            <div class="hw-done-ribbon" role="heading" aria-level="2">
              <svg class="hw-done-ribbon-art" viewBox="0 0 640 180" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
                <path class="hw-done-ribbon-tail" d="M30 34h52v112H30l24-56Z"/>
                <path class="hw-done-ribbon-tail" d="M610 34h-52v112h52l-24-56Z"/>
                <path class="hw-done-ribbon-face" d="M74 38c80-10 160-14 246-14s166 4 246 14v104c-80-10-160-14-246-14s-166 4-246 14V38Z"/>
                <path class="hw-done-ribbon-gold" d="M98 46c74-7 148-10 222-10s148 3 222 10"/>
                <path class="hw-done-ribbon-gold is-thin" d="M110 54c70-6 140-9 210-9s140 3 210 9"/>
                <path class="hw-done-ribbon-gold" d="M98 134c74-7 148-10 222-10s148 3 222 10"/>
                <path class="hw-done-ribbon-gold is-thin" d="M110 126c70-6 140-9 210-9s140 3 210 9"/>
              </svg>
              <span class="hw-done-ribbon-text">クエストクリア！</span>
            </div>
          </div>
          <p class="hw-done-encourage">${laurel}<span class="hw-done-encourage-copy">${encourage}</span>${laurel}</p>
          <div class="hw-done-stats" aria-label="せいせき">
            <article class="hw-done-stat is-correct">
              <header class="hw-done-stat-head"><span class="hw-done-stat-ico" aria-hidden="true">${PLAY_ICON.target}</span>せいかい</header>
              <div class="hw-done-stat-body">
                <p class="hw-done-stat-value">${finalCorrect} / ${finalTotal}</p>
                <p class="hw-done-stat-foot">もんだい</p>
              </div>
            </article>
            <article class="hw-done-stat is-stars">
              <header class="hw-done-stat-head"><span class="hw-done-stat-ico" aria-hidden="true">${PLAY_ICON.star}</span>あつめたスター</header>
              <div class="hw-done-stat-body">
                <p class="hw-done-stat-value"><span class="hw-done-stat-star" aria-hidden="true">${PLAY_ICON.star}</span><span class="hw-done-stat-num">${finalStars}</span><span class="hw-done-stat-star is-spacer" aria-hidden="true">${PLAY_ICON.star}</span></p>
                <p class="hw-done-stat-foot">スター</p>
              </div>
            </article>
          </div>
          ${reviewAck}
          <div class="hw-done-actions" data-done-actions></div>
        </div>
      </div>`;
    if (summary.error) {
      const warn = document.createElement("p");
      warn.className = "hw-done-error";
      warn.textContent = summary.error;
      done.querySelector(".hw-done-stats")?.after(warn);
    }
    const actions = done.querySelector("[data-done-actions]");
    if (options.onClose) {
      const finish = document.createElement("button");
      finish.type = "button";
      finish.className = "hw-done-cta";
      finish.innerHTML = `おわる<span class="hw-done-cta-arrow" aria-hidden="true">${PLAY_ICON.next}</span>`;
      finish.addEventListener("click", () => {
        stopHomeworkSfx();
        stopPrompt();
        options.onClose();
      });
      actions.appendChild(finish);
    }
    const again = document.createElement("button");
    again.type = "button";
    again.className = "hw-done-again";
    again.innerHTML = `<span class="hw-done-again-ico" aria-hidden="true">${PLAY_ICON.regen}</span>もういちど チャレンジ`;
    again.addEventListener("click", () => {
      stopHomeworkSfx();
      stopPrompt();
      mountHomeworkPlayer(root, { ...options, replay: true });
    });
    actions.appendChild(again);
    root.appendChild(done);
    if (celebrate) playHomeworkSfx("complete");
  }

  if (!source.length) {
    root.textContent = "もんだいが ありません。";
    return;
  }
  if (pendingReviewIntro) {
    pendingReviewIntro = false;
    paintReviewIntro(order.length);
    return;
  }
  render();
}

function buildLetters(question, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "hw-spell";

  const readout = document.createElement("p");
  readout.className = "hw-spell-readout";
  readout.setAttribute("aria-live", "polite");
  readout.setAttribute("aria-label", "いまの こたえ");

  const words = document.createElement("div");
  words.className = "hw-spell-words";

  const inputs = [];
  let word = null;
  const ensureWord = () => {
    if (word) return word;
    word = document.createElement("div");
    word.className = "hw-spell-word";
    word.setAttribute("role", "group");
    words.appendChild(word);
    return word;
  };

  (question.slots || []).forEach((slot) => {
    if (slot.type === "gap") {
      word = null;
      return;
    }
    const host = ensureWord();
    if (slot.type === "mark") {
      const mark = document.createElement("span");
      mark.className = "hw-letter-mark";
      mark.textContent = slot.text || "";
      mark.setAttribute("aria-hidden", "true");
      host.appendChild(mark);
      return;
    }
    const input = document.createElement("input");
    input.className = "hw-letter";
    input.maxLength = 1;
    input.inputMode = "text";
    input.autocomplete = "off";
    input.autocapitalize = "characters";
    input.spellcheck = false;
    input.setAttribute("aria-label", `もじ ${inputs.length + 1}`);
    if (question.hint && inputs.length === 0) {
      input.value = question.hint;
      input.readOnly = true;
      input.classList.add("is-hint");
    }
    inputs.push(input);
    host.appendChild(input);
  });

  const paintReadout = () => {
    let letterIndex = 0;
    const nodes = [];
    let filled = 0;
    (question.slots || []).forEach((slot) => {
      if (slot.type === "gap") {
        const space = document.createElement("span");
        space.className = "hw-spell-space";
        space.textContent = " ";
        nodes.push(space);
        return;
      }
      if (slot.type === "mark") {
        const mark = document.createElement("span");
        mark.className = "hw-spell-punct";
        mark.textContent = slot.text || "";
        nodes.push(mark);
        return;
      }
      const value = inputs[letterIndex]?.value || "";
      letterIndex += 1;
      const ch = document.createElement("span");
      if (value) {
        ch.className = "hw-spell-ch";
        ch.textContent = value;
        filled += 1;
      } else {
        ch.className = "hw-spell-blank";
        ch.textContent = "·";
      }
      nodes.push(ch);
    });
    readout.replaceChildren(...nodes);
    readout.classList.toggle("is-started", filled > 0);
    readout.classList.toggle("is-complete", filled > 0 && filled === inputs.length);
  };

  const publish = () => {
    paintReadout();
    onChange(inputs.map((input) => input.value).join(""), inputs.every((input) => input.value));
  };

  inputs.forEach((input, index) => {
    input.addEventListener("input", () => {
      const previous = input.dataset.letter || "";
      input.value = input.value.replace(/[^A-Za-z]/g, "").slice(-1).toUpperCase();
      if (input.value && input.value !== previous) playHomeworkSfx("select");
      input.dataset.letter = input.value;
      if (input.value) inputs.slice(index + 1).find((item) => !item.readOnly)?.focus();
      publish();
    });
    input.addEventListener("keydown", (event) => {
      if (event.key === "Backspace" && !input.value && !input.readOnly) {
        [...inputs].slice(0, index).reverse().find((item) => !item.readOnly)?.focus();
      }
    });
  });

  wrap.appendChild(readout);
  wrap.appendChild(words);
  publish();
  inputs.find((input) => !input.readOnly)?.focus();
  return wrap;
}

function buildSentence(question, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "hw-sentence";
  const answer = document.createElement("div");
  answer.className = "hw-answer";
  const bank = document.createElement("div");
  bank.className = "hw-tiles";
  const picked = [];
  const paint = () => {
    answer.replaceChildren();
    picked.forEach((tile, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hw-tile";
      button.textContent = tile.text;
      button.addEventListener("click", () => {
        picked.splice(index, 1);
        playLine(tile.text, voiceLang(tile.text));
        paint();
      });
      answer.appendChild(button);
    });
    for (let index = picked.length; index < (question.slotCount || 0); index += 1) {
      const slot = document.createElement("span");
      slot.className = "hw-slot";
      answer.appendChild(slot);
    }
    bank.replaceChildren();
    (question.tiles || []).forEach((text, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "hw-tile";
      button.textContent = text;
      button.disabled = picked.some((tile) => tile.index === index);
      button.addEventListener("click", () => {
        if (picked.length >= question.slotCount) return;
        picked.push({ text, index });
        playLine(text, voiceLang(text));
        paint();
      });
      bank.appendChild(button);
    });
    onChange(picked.map((tile) => tile.text), picked.length === question.slotCount && question.slotCount > 0);
  };
  wrap.append(answer, bank);
  paint();
  return wrap;
}

function prefersReducedMotion() {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function buildMatching(question, body, live, playResult, gradePair, onDone, onMiss, nextBtn, resume = {}) {
  const wrap = document.createElement("div");
  wrap.className = "hw-match-wrap";
  const progress = document.createElement("p");
  progress.className = "hw-match-progress";
  progress.setAttribute("aria-live", "polite");
  const board = document.createElement("div");
  board.className = "hw-match";
  const totalPairs = (question.left || []).length;
  let leftId = "";
  let rightId = "";
  let busy = false;
  let finished = false;
  let celebrated = false;
  const matched = new Set(resume.initialMatched || []);
  let wrongIds = new Set();
  let flashIds = new Set();

  function pairedCount() {
    return matched.size / 2;
  }

  function updateProgress() {
    if (finished) {
      progress.textContent = "ぜんぶできた！すごい！";
      progress.classList.add("is-complete");
      return;
    }
    progress.classList.remove("is-complete");
    progress.textContent = `${pairedCount()} / ${totalPairs} ペア完成`;
  }

  function unlockNext() {
    if (!nextBtn) return;
    nextBtn.disabled = false;
    nextBtn.classList.add("is-ready");
    nextBtn.classList.remove("is-continue");
    nextBtn.dataset.locked = "";
  }

  const paint = () => {
    board.replaceChildren();
    ["left", "right"].forEach((side) => {
      const column = document.createElement("div");
      column.className = `hw-col hw-col-${side}`;
      (question[side] || []).forEach((item) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "hw-pair";
        button.dataset.side = side;
        button.dataset.id = item.id;
        const label = document.createElement("span");
        label.className = "hw-pair-label";
        label.textContent = item.text;
        button.appendChild(label);
        const done = matched.has(item.id);
        if (done) {
          const mark = document.createElement("span");
          mark.className = "hw-pair-check";
          mark.setAttribute("aria-hidden", "true");
          mark.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>`;
          button.appendChild(mark);
          button.setAttribute("aria-label", `${item.text}、せいこう`);
        }
        button.disabled = done || finished;
        button.classList.toggle("is-wrong", wrongIds.has(item.id));
        button.classList.toggle("is-flash", flashIds.has(item.id));
        button.classList.toggle("is-picked", !done && !wrongIds.has(item.id) && !flashIds.has(item.id) && (item.id === leftId || item.id === rightId));
        button.classList.toggle("is-done", done);
        button.addEventListener("click", () => choose(side, item.id, item.text));
        column.appendChild(button);
      });
      board.appendChild(column);
    });
    board.classList.toggle("is-busy", busy);
    board.setAttribute("aria-busy", busy ? "true" : "false");
    updateProgress();
  };

  function soundFor(ok) {
    try {
      return playResult(ok);
    } catch (error) {
      console.warn(error);
      return playHomeworkSfx(ok ? "correct" : "incorrect");
    }
  }

  async function choose(side, id, text) {
    if (busy || finished || matched.has(id)) return;
    if (side === "left") leftId = leftId === id ? "" : id;
    else rightId = rightId === id ? "" : id;
    const chosen = side === "left" ? leftId : rightId;
    const pairing = Boolean(leftId && rightId);
    wrongIds = new Set();
    flashIds = new Set();
    if (pairing) busy = true;
    paint();
    if (chosen && text) playLine(text, voiceLang(text));

    if (!pairing) {
      busy = false;
      return;
    }

    const pairLeft = leftId;
    const pairRight = rightId;
    try {
      // Grade without waiting for word audio — feedback must feel instant.
      const result = await gradePair(pairLeft, pairRight);
      if (result.correct) {
        matched.add(pairLeft);
        matched.add(pairRight);
        leftId = "";
        rightId = "";
        flashIds = new Set([pairLeft, pairRight]);
        paint();
        soundFor(true);
        const allDone = pairedCount() >= totalPairs && totalPairs > 0;
        if (allDone) {
          finished = true;
          updateProgress();
          live.textContent = "";
          flashIds = new Set();
          paint();
          if (!celebrated) {
            celebrated = true;
            await onDone();
            unlockNext();
          }
          return;
        }
        live.textContent = "せいかい！";
        const hold = prefersReducedMotion() ? 120 : 420;
        await new Promise((resolve) => setTimeout(resolve, hold));
        flashIds = new Set();
        if (board.isConnected) paint();
      } else {
        wrongIds = new Set([pairLeft, pairRight]);
        leftId = "";
        rightId = "";
        paint();
        live.textContent = "おしい！";
        onMiss("");
        board.classList.add("is-shake");
        window.setTimeout(() => board.classList.remove("is-shake"), prefersReducedMotion() ? 0 : 350);
        await new Promise((resolve) => setTimeout(resolve, prefersReducedMotion() ? 280 : 700));
        wrongIds = new Set();
        if (board.isConnected) paint();
      }
    } catch (error) {
      live.textContent = error.message;
      leftId = "";
      rightId = "";
      wrongIds = new Set();
      flashIds = new Set();
      if (board.isConnected) paint();
    } finally {
      busy = false;
      if (board.isConnected && !finished) paint();
    }
  }

  wrap.append(progress, board);
  body.appendChild(wrap);
  paint();

  // Resume: if every pair was already saved, finish the question so "つぎへ" unlocks.
  if (totalPairs > 0 && pairedCount() >= totalPairs) {
    finished = true;
    updateProgress();
    paint();
    busy = true;
    Promise.resolve()
      .then(() => onDone())
      .then(() => {
        celebrated = true;
        unlockNext();
      })
      .catch((error) => {
        live.textContent = error?.message || "つづきから再開できませんでした。";
        finished = false;
      })
      .finally(() => {
        busy = false;
        if (board.isConnected) paint();
      });
  }
}
