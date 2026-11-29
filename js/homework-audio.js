import {
  hasHomeworkVoice,
  hydrateHomeworkVoice,
  playHomeworkVoice,
  prepareHomeworkVoice,
  stopHomeworkVoice,
  unlockHomeworkAudio,
} from "./homework-voice-bank.js?v=20261128-nofeedback";

export { unlockHomeworkAudio };

let active = null;
let playToken = 0;

export function stopPrompt() {
  playToken += 1;
  active?.stop();
  active = null;
  stopHomeworkVoice();
}

async function playLearnyClip(text) {
  const voice = playHomeworkVoice(text);
  if (!voice) return false;
  active = { stop: () => stopHomeworkVoice() };
  return Boolean(await voice);
}

/**
 * Play a homework line with Learny's Gemini voice only.
 * Never falls back to browser speechSynthesis.
 * If the clip is missing, hydrate from cache / generate via Gemini TTS.
 */
export async function playPrompt(text, _lang, options = {}) {
  stopPrompt();
  const spoken = String(text || "").trim();
  if (!spoken) return "none";
  const token = playToken;
  const db = options.db;
  // Unlock during the tap gesture — hydrate/await would otherwise leave AudioContext suspended.
  unlockHomeworkAudio();

  if (await playLearnyClip(spoken)) return "learny";
  if (token !== playToken) return "none";

  await hydrateHomeworkVoice([spoken], db);
  if (token !== playToken) return "none";
  unlockHomeworkAudio();
  if (await playLearnyClip(spoken)) return "learny";
  if (token !== playToken) return "none";

  // Prefer shared teacher clips. Only synthesize when generation is allowed.
  if (options.generate === false) {
    // Retry once — first hydrate can race IndexedDB / Firestore on cold start.
    await hydrateHomeworkVoice([spoken], db);
    if (token !== playToken) return "none";
    unlockHomeworkAudio();
    if (await playLearnyClip(spoken)) return "learny";
    console.warn("[homework-audio] shared clip missing", spoken);
    return "none";
  }
  try {
    await prepareHomeworkVoice([spoken], { db, force: false });
  } catch (error) {
    console.warn("[homework-audio] gemini voice failed", spoken, error);
    return "none";
  }
  if (token !== playToken) return "none";
  if (!hasHomeworkVoice(spoken)) return "none";
  unlockHomeworkAudio();
  if (await playLearnyClip(spoken)) return "learny";
  return "none";
}
