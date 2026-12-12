// ============================================================
// tts.js —— 系统语音朗读（Web Speech API）
// 要点：语音列表是异步加载的，首次 getVoices() 常常是空数组，
// 所以启动时先 waitVoices() 缓存；iOS 还要求 speak() 必须在用户手势内同步调用。
// ============================================================

let voicesReady = null;
let cachedVoice = null;

function pickVoice() {
  const list = window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  if (!list.length) return null;
  return list.find((v) => /en[-_]US/i.test(v.lang))
    || list.find((v) => /en[-_]GB/i.test(v.lang))
    || list.find((v) => /^en/i.test(v.lang))
    || null;
}

/** 等待语音列表加载（最多 1.5s），返回是否可用 */
export function waitVoices(timeout = 1500) {
  if (!('speechSynthesis' in window)) return Promise.resolve(false);
  if (voicesReady) return voicesReady;
  voicesReady = new Promise((resolve) => {
    cachedVoice = pickVoice();
    if (cachedVoice) { resolve(true); return; }
    let done = false;
    const finish = (ok) => { if (done) return; done = true; cachedVoice = pickVoice(); resolve(ok || !!cachedVoice); };
    window.speechSynthesis.addEventListener('voiceschanged', () => finish(true), { once: true });
    // 有些浏览器不会触发 voiceschanged，兜底轮询
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      if (pickVoice()) { clearInterval(timer); finish(true); }
      else if (tries * 150 >= timeout) { clearInterval(timer); finish(false); }
    }, 150);
  });
  return voicesReady;
}

export function hasVoice() {
  return !!(cachedVoice || pickVoice());
}

/**
 * 朗读一段文本。必须在点击回调里同步调用（不要 await 之后再调）。
 * @param {string} text
 * @param {{rate?:number, lang?:string}} opts
 * @returns {boolean} 是否真的发起了朗读
 */
export function speak(text, opts = {}) {
  const s = String(text || '').trim();
  if (!s || !('speechSynthesis' in window)) return false;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(s);
    u.lang = opts.lang || 'en-US';
    u.rate = opts.rate || 1.0;
    const voice = cachedVoice || pickVoice();
    if (voice) { u.voice = voice; cachedVoice = voice; }
    window.speechSynthesis.speak(u);
    return true;
  } catch (e) {
    return false;
  }
}

export function stop() {
  try { window.speechSynthesis.cancel(); } catch (e) { /* ignore */ }
}
