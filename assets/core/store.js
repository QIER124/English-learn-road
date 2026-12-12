// ============================================================
// store.js —— 内存状态 + 所有读写动作
// 数据量是“一个人的单词本”，所以启动时一次性读进内存，
// 之后所有页面都从 S 里取，改完再写回 IndexedDB。
// ============================================================

import * as db from './db.js';
import { applyGrade, makeWord, statusOf, startOfDay, dayKey, DAY } from './srs.js';

export const DEFAULT_SETTINGS = {
  dailyNew: 20,       // 每天新词上限
  dailyReview: 300,   // 每天复习上限（防止爆量）
  mode: 'daily',      // 上次使用的学习模式
  unit: 'all',
  autoSpeak: false,   // 出现新卡时自动发音
  theme: 'auto',      // auto | light | dark
  showPhonetic: true,
};

export const S = {
  words: [],
  byId: new Map(),
  logs: [],
  settings: { ...DEFAULT_SETTINGS },
  units: [],
  loaded: false,
};

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit() { for (const fn of listeners) fn(); }

/** 启动时读取全部数据 */
export async function init() {
  const [words, logs, settings] = await Promise.all([
    db.allWords(),
    db.allLogs(),
    db.getMeta('settings', null),
  ]);
  S.words = (words || []).sort((a, b) => (a.seq || 0) - (b.seq || 0));
  rebuildIndex();
  S.logs = (logs || []).sort((a, b) => a.ts - b.ts);
  S.settings = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  S.loaded = true;
  return S;
}

function rebuildIndex() {
  S.byId = new Map(S.words.map((w) => [w.id, w]));
  const set = new Set();
  for (const w of S.words) if (w.unit) set.add(w.unit);
  S.units = [...set].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
}

export async function saveSettings(patch) {
  S.settings = { ...S.settings, ...patch };
  await db.setMeta('settings', S.settings);
  emit();
}

// ------------------------------------------------------------
// 单词的增删改
// ------------------------------------------------------------
export function nextSeq() {
  return S.words.reduce((m, w) => Math.max(m, w.seq || 0), 0) + 1;
}

const FIELDS = ['term', 'phonetic', 'pos', 'meaning', 'example', 'exampleZh', 'unit', 'tags', 'note'];

export async function addWord(input) {
  const w = makeWord(input, nextSeq());
  if (!w.term || !w.meaning) throw new Error('单词和释义不能为空');
  S.words.push(w);
  S.byId.set(w.id, w);
  if (w.unit && !S.units.includes(w.unit)) rebuildIndex();
  await db.saveWord(w);
  emit();
  return w;
}

export async function updateWord(id, patch) {
  const old = S.byId.get(id);
  if (!old) return null;
  const next = { ...old, ...patch, updatedAt: Date.now() };
  if (!next.term || !next.meaning) throw new Error('单词和释义不能为空');
  next.status = statusOf(next);
  Object.assign(old, next);
  await db.saveWord(next);
  if (patch.unit !== undefined) rebuildIndex();
  emit();
  return next;
}

export async function removeWord(id) {
  S.words = S.words.filter((w) => w.id !== id);
  S.byId.delete(id);
  await db.removeWord(id);
  emit();
}

// ------------------------------------------------------------
// 一次作答：更新 SRS 参数 + 记一条日志
// ------------------------------------------------------------
export async function answer(wordId, grade, mode = 'study') {
  const w = S.byId.get(wordId);
  if (!w) return null;
  const next = applyGrade(w, grade);
  Object.assign(w, next);
  const log = {
    wordId: w.id,
    grade,
    ts: Date.now(),
    mode,
    interval: next.interval,
  };
  S.logs.push(log);
  await Promise.all([db.saveWord(next), db.addLog(log)]);
  return next;
}

// ------------------------------------------------------------
// 批量导入 / 清空
// ------------------------------------------------------------
/**
 * @param items 规范化后的单词数组 [{term,meaning,...}]
 * @param mode 'merge' 合并更新 | 'append' 只加新词 | 'replace' 覆盖整个词库
 */
export async function importWords(items, mode = 'merge') {
  const now = Date.now();
  let seq = mode === 'replace' ? 1 : nextSeq();
  const result = { added: 0, updated: 0, skipped: 0 };

  if (mode === 'replace') {
    S.words = [];
    S.byId.clear();
    await db.clearWords();
  }

  const byTerm = new Map(S.words.map((w) => [w.term.toLowerCase(), w]));
  const fresh = [];

  for (const it of items) {
    const term = String(it.term || '').trim();
    const meaning = String(it.meaning || '').trim();
    if (!term || !meaning) { result.skipped += 1; continue; }
    const key = term.toLowerCase();
    const exist = byTerm.get(key);

    if (exist) {
      if (mode === 'append') { result.skipped += 1; continue; }
      // 合并：只覆盖有内容的字段，保留学习进度
      for (const f of FIELDS) {
        const v = it[f];
        if (v === undefined || v === null) continue;
        if (Array.isArray(v) ? v.length : String(v).trim()) exist[f] = v;
      }
      exist.updatedAt = now;
      fresh.push(exist);
      result.updated += 1;
    } else {
      const w = makeWord({ ...it, term, meaning }, seq++, now);
      S.words.push(w);
      S.byId.set(w.id, w);
      byTerm.set(key, w);
      fresh.push(w);
      result.added += 1;
    }
  }

  if (fresh.length) await db.saveWords(fresh);
  rebuildIndex();
  S.words.sort((a, b) => a.seq - b.seq);
  emit();
  return result;
}

export async function resetProgress() {
  const now = Date.now();
  const list = S.words.map((w) => {
    const next = {
      ...w,
      due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0,
      correct: 0, wrong: 0, lastAt: 0, status: 'new', updatedAt: now,
    };
    Object.assign(w, next);
    return next;
  });
  S.logs = [];
  await Promise.all([db.saveWords(list), db.clearLogs()]);
  emit();
}

export async function clearEverything() {
  S.words = [];
  S.byId.clear();
  S.units = [];
  S.logs = [];
  await db.wipeAll();
  emit();
}

/** 从备份文件恢复（单词 + 进度 + 日志） */
export async function restoreBackup(data) {
  const rawWords = Array.isArray(data.words) ? data.words : [];
  if (!rawWords.length) throw new Error('备份里没有单词');
  const now = Date.now();
  const words = rawWords
    .filter((w) => w && w.term && w.meaning)
    .map((w, i) => ({ ...makeWord(w, w.seq || i + 1, now), ...w }));
  const logs = (Array.isArray(data.logs) ? data.logs : []).filter((l) => l && l.wordId && l.ts);

  S.words = words.sort((a, b) => (a.seq || 0) - (b.seq || 0));
  rebuildIndex();
  S.logs = logs.sort((a, b) => a.ts - b.ts);
  if (data.settings) S.settings = { ...DEFAULT_SETTINGS, ...data.settings };

  await db.clearWords();
  await db.clearLogs();
  await db.saveWords(S.words);
  await db.saveLogs(S.logs);
  await db.setMeta('settings', S.settings);
  emit();
  return { words: S.words.length, logs: S.logs.length };
}

// ------------------------------------------------------------
// 统计
// ------------------------------------------------------------
/** 每个单词第一次被作答的时间（用来判断“今天学了多少新词”） */
function firstSeenMap() {
  const map = new Map();
  for (const l of S.logs) {
    const prev = map.get(l.wordId);
    if (prev === undefined || l.ts < prev) map.set(l.wordId, l.ts);
  }
  return map;
}

export function todayStats(now = Date.now()) {
  const key = dayKey(now);
  let reviewed = 0, correct = 0, wrong = 0;
  for (const log of S.logs) {
    if (dayKey(log.ts) !== key) continue;
    reviewed += 1;
    if (log.grade === 'again') wrong += 1; else correct += 1;
  }
  let newWords = 0;
  for (const ts of firstSeenMap().values()) if (dayKey(ts) === key) newWords += 1;
  return { reviewed, correct, wrong, newWords, accuracy: reviewed ? Math.round((correct / reviewed) * 100) : 0 };
}

export function counts(now = Date.now()) {
  const c = { total: S.words.length, new: 0, learning: 0, review: 0, mastered: 0, due: 0, todayNew: 0 };
  for (const w of S.words) {
    c[w.status] = (c[w.status] || 0) + 1;
    if (w.lastAt > 0 && w.due <= now) c.due += 1;
  }
  for (const ts of firstSeenMap().values()) if (dayKey(ts) === dayKey(now)) c.todayNew += 1;
  return c;
}

/** 连续学习天数（今天没学不扣，从昨天算） */
export function streak(now = Date.now()) {
  const days = new Set(S.logs.map((l) => dayKey(l.ts)));
  if (!days.size) return 0;
  let cursor = startOfDay(now);
  if (!days.has(dayKey(cursor))) cursor -= DAY;
  let n = 0;
  while (days.has(dayKey(cursor))) { n += 1; cursor -= DAY; }
  return n;
}

/** 最近 n 天每天的学习量（含今天） */
export function dailyCounts(n = 14, now = Date.now()) {
  const map = new Map();
  for (const l of S.logs) {
    const k = dayKey(l.ts);
    map.set(k, (map.get(k) || 0) + 1);
  }
  const out = [];
  const today = startOfDay(now);
  for (let i = n - 1; i >= 0; i -= 1) {
    const ts = today - i * DAY;
    const k = dayKey(ts);
    out.push({ key: k, ts, count: map.get(k) || 0 });
  }
  return out;
}

/** 未来 n 天的复习量预测（按当前 due 时间） */
export function forecast(n = 7, now = Date.now()) {
  const out = [];
  const base = startOfDay(now);
  for (let i = 0; i < n; i += 1) {
    const from = base + i * DAY;
    const to = from + DAY;
    const count = S.words.filter((w) => w.reps > 0 && w.due >= from && w.due < to).length;
    out.push({ ts: from, label: i === 0 ? '今天' : i === 1 ? '明天' : `${i}天`, count });
  }
  return out;
}

/** 每个单元的学习进度 */
export function unitProgress() {
  const map = new Map();
  for (const w of S.words) {
    const u = w.unit || '未分单元';
    if (!map.has(u)) map.set(u, { unit: u, total: 0, learned: 0, mastered: 0 });
    const row = map.get(u);
    row.total += 1;
    if (w.reps > 0 || w.lapses > 0) row.learned += 1;
    if (w.status === 'mastered') row.mastered += 1;
  }
  return [...map.values()].sort((a, b) => a.unit.localeCompare(b.unit, 'zh-CN', { numeric: true }));
}

/** 今日待办：到期复习数 + 还能学的新词数 */
export function todayQueueSize(now = Date.now()) {
  const c = counts(now);
  const newLeft = Math.max(0, S.settings.dailyNew - c.todayNew);
  return { due: c.due, newLeft };
}
