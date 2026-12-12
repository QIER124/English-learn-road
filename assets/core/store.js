// ============================================================
// store.js —— 内存状态 + 所有读写动作
// 数据量是“一个人的单词本”，所以启动时一次性读进内存，
// 之后所有页面都从 S 里取，改完再写回 IndexedDB。
// ============================================================

import * as db from './db.js';
import { applyGrade, makeWord, statusOf, startOfDay, dayKey, DAY } from './srs.js';

export const DEFAULT_SETTINGS = {
  dailyNew: 20,        // 按单词模式：每天新词上限
  dailyReview: 300,    // 每天复习上限（防止爆量）
  goalMode: 'words',   // words | units
  unitsPerDay: 1,      // 按单元模式：每天学几个单元
  unitCursor: '',      // 按单元模式：当前推进到的单元
  order: 'alpha',      // 排序：alpha（A→Z）| alphaDesc（Z→A）| random（乱序）
  mode: 'daily',       // 内容：daily（今日任务）| all（全部）| unit | wrong
  cursors: {},         // 进度记忆：{ "daily:alpha": lastSeq, "all:alphaDesc": lastSeq }
  unit: 'all',
  autoSpeak: false,    // 出现新卡时自动发音
  speechRate: 1.0,     // 朗读语速
  theme: 'auto',       // auto | light | dark
  showPhonetic: true,
  notifyEnabled: false,
  notifyAt: '20:30',
  lastNotifiedDay: '',
  autoCheckin: true,   // 当天首次答题自动打卡
  checkins: [],        // [{date, at, prevDate, prevNew, prevReview, prevTotal}]
  rounds: [],          // 结算记录 [{id, date, at, mode, order, total, tally, durationMin, score, ...}]
  roundCount: {},      // 完成的轮次：{ alpha: 3 }
  roundStartedAt: 0,   // 当前轮回开始时间；0 = 没有进行中的轮回
  totalScore: 0,       // 累计分数
  achievements: {},    // 已解锁基础成就：{ id: 时间戳 }
  customAchievements: [], // 自定义成就 [{id,name,metric,target,createdAt,pending,lastResult}]
  unitGrouping: 1,     // 词库单元分组版本（2 = 30 单元版），用于触发迁移
  bankVersion: 0,      // 内置词库版本（3 = v1.4 严格重解析版），用于触发词库升级
};

/** 旧版本 mode 值（seq/desc/shuffle）迁移成「内容 + 排序」两维 */
export function normalizeModeSettings(settings) {
  const s = { ...settings };
  if (s.mode === 'seq') { s.mode = 'all'; s.order = 'alpha'; }
  else if (s.mode === 'desc') { s.mode = 'all'; s.order = 'alphaDesc'; }
  else if (s.mode === 'shuffle') { s.mode = 'all'; s.order = 'random'; }
  if (!['daily', 'all', 'unit', 'wrong'].includes(s.mode)) s.mode = 'daily';
  if (!['alpha', 'alphaDesc', 'random'].includes(s.order)) s.order = 'alpha';
  if (!s.cursors || typeof s.cursors !== 'object') s.cursors = {};
  if (!Array.isArray(s.checkins)) s.checkins = [];
  if (!Array.isArray(s.rounds)) s.rounds = [];
  if (!s.roundCount || typeof s.roundCount !== 'object') s.roundCount = {};
  if (!s.achievements || typeof s.achievements !== 'object') s.achievements = {};
  if (!Array.isArray(s.customAchievements)) s.customAchievements = [];
  if (typeof s.totalScore !== 'number') s.totalScore = 0;
  if (typeof s.roundStartedAt !== 'number') s.roundStartedAt = 0;
  return s;
}

export const S = {
  words: [],
  byId: new Map(),
  logs: [],
  sentences: [],
  articles: [],
  settings: { ...DEFAULT_SETTINGS },
  units: [],
  loaded: false,
};

const listeners = new Set();
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit() { for (const fn of listeners) fn(); }

/** 启动时读取全部数据 */
export async function init() {
  const [words, logs, sentences, articles, settings] = await Promise.all([
    db.allWords(),
    db.allLogs(),
    db.allSentences(),
    db.allArticles(),
    db.getMeta('settings', null),
  ]);
  S.words = (words || []).sort((a, b) => (a.seq || 0) - (b.seq || 0));
  rebuildIndex();
  S.logs = (logs || []).sort((a, b) => a.ts - b.ts);
  S.sentences = (sentences || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  S.articles = (articles || []).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  S.settings = normalizeModeSettings({ ...DEFAULT_SETTINGS, ...(settings || {}) });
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

// ---- 高频写入（学习游标）用防抖，避免每答一题写一次库 ----
let settingsTimer = null;
function scheduleSettingsSave() {
  if (settingsTimer) clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    settingsTimer = null;
    db.setMeta('settings', S.settings).catch(() => {});
  }, 800);
}

/** 页面隐藏/关闭前强制把设置写盘 */
export function flushSettings() {
  if (settingsTimer) { clearTimeout(settingsTimer); settingsTimer = null; }
  return db.setMeta('settings', S.settings).catch(() => {});
}

// ------------------------------------------------------------
// 单词的增删改
// ------------------------------------------------------------
export function nextSeq() {
  return S.words.reduce((m, w) => Math.max(m, w.seq || 0), 0) + 1;
}

const FIELDS = ['term', 'phonetic', 'pos', 'meaning', 'example', 'exampleZh', 'unit', 'tags', 'note'];

/** 词+义 归一化键：同名同义才算重复（同名不同义是两条词） */
export function wordKey(term, meaning) {
  return String(term || '').trim().toLowerCase() + '\u0001' +
    String(meaning || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export async function addWord(input) {
  const w = makeWord({ ...input, source: input.source || 'user' }, nextSeq());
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
// 一次作答
// ------------------------------------------------------------
/**
 * 同步版本：立刻把新状态写进内存（界面可以马上翻到下一张），
 * 落盘在后台进行。返回 { word, persist }，persist 失败时可回滚。
 */
export function answerNow(wordId, grade, mode = 'study') {
  const w = S.byId.get(wordId);
  if (!w) return null;
  const before = { ...w };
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
  const persist = Promise.all([db.saveWord(next), db.addLog(log)]).catch((err) => {
    Object.assign(w, before);
    S.logs.pop();
    throw err;
  });
  return { word: w, before, persist };
}

/** 兼容旧调用：等待落盘完成后再返回 */
export async function answer(wordId, grade, mode = 'study') {
  const r = answerNow(wordId, grade, mode);
  if (!r) return null;
  await r.persist;
  return r.word;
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

  const byKey = new Map(S.words.map((w) => [wordKey(w.term, w.meaning), w]));
  const fresh = [];

  for (const it of items) {
    const term = String(it.term || '').trim();
    const meaning = String(it.meaning || '').trim();
    if (!term || !meaning) { result.skipped += 1; continue; }
    const key = wordKey(term, meaning);
    const exist = byKey.get(key);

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
      const w = makeWord({ ...it, term, meaning, source: it.source || 'user' }, seq++, now);
      S.words.push(w);
      S.byId.set(w.id, w);
      byKey.set(key, w);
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

// ------------------------------------------------------------
// 好句（收集的句子）
// ------------------------------------------------------------
function makeSentence(input, now = Date.now()) {
  return {
    id: input.id || (crypto.randomUUID ? crypto.randomUUID() : `s_${now}_${Math.random().toString(36).slice(2)}`),
    en: String(input.en || '').trim(),
    zh: String(input.zh || '').trim(),
    tags: Array.isArray(input.tags) ? input.tags.filter(Boolean) : [],
    source: String(input.source || '').trim(),
    createdAt: now,
  };
}

export async function addSentence(input) {
  const s = makeSentence(input);
  if (!s.en) throw new Error('句子不能为空');
  S.sentences.unshift(s);
  await db.saveSentence(s);
  emit();
  return s;
}

export async function updateSentence(id, patch) {
  const old = S.sentences.find((x) => x.id === id);
  if (!old) return null;
  Object.assign(old, patch, { updatedAt: Date.now() });
  await db.saveSentence(old);
  emit();
  return old;
}

export async function removeSentence(id) {
  S.sentences = S.sentences.filter((x) => x.id !== id);
  await db.removeSentence(id);
  emit();
}

/** 批量导入句子：按 en 去重，返回 {added, skipped} */
export async function importSentences(items) {
  const now = Date.now();
  const seen = new Set(S.sentences.map((x) => x.en.toLowerCase()));
  const fresh = [];
  let skipped = 0;
  for (const it of items) {
    const en = String(it.en || '').trim();
    if (!en) { skipped += 1; continue; }
    if (seen.has(en.toLowerCase())) { skipped += 1; continue; }
    seen.add(en.toLowerCase());
    const s = makeSentence({ ...it, en }, now);
    S.sentences.unshift(s);
    fresh.push(s);
  }
  if (fresh.length) await db.saveSentences(fresh);
  emit();
  return { added: fresh.length, skipped };
}

// ------------------------------------------------------------
// 自己导入的文章
// ------------------------------------------------------------
export async function addArticle(input) {
  const now = Date.now();
  const a = {
    id: input.id || (crypto.randomUUID ? crypto.randomUUID() : `a_${now}_${Math.random().toString(36).slice(2)}`),
    unit: String(input.unit || '').trim(),
    title: String(input.title || '').trim() || '未命名文章',
    titleZh: String(input.titleZh || '').trim(),
    text: String(input.text || '').trim(),
    textZh: String(input.textZh || '').trim(),
    source: 'user',
    createdAt: now,
  };
  if (!a.text) throw new Error('英文正文不能为空');
  S.articles.push(a);
  await db.saveArticle(a);
  emit();
  return a;
}

export async function removeArticle(id) {
  S.articles = S.articles.filter((x) => x.id !== id);
  await db.removeArticle(id);
  emit();
}

// ------------------------------------------------------------
// 单元分组迁移（89 单元 → 30 单元）
// ------------------------------------------------------------
/**
 * @param {Map<string,string>} termToUnit 小写单词 -> 新单元
 * @param {number} grouping 新分组版本号
 * @returns {Promise<{changed:number, grouping:number}>}
 */
export async function migrateUnitGrouping(termToUnit, grouping) {
  const updates = [];
  for (const w of S.words) {
    const u = termToUnit.get(String(w.term || '').toLowerCase());
    if (u && u !== w.unit) { w.unit = u; updates.push(w); }
  }
  if (updates.length) await db.saveWords(updates);
  rebuildIndex();
  // 旧单元名（如 Unit 45 / Unit 89）在新分组里不存在了，重置掉，免得学习页显示空单元
  const patch = { unitGrouping: grouping, unitCursor: '' };
  if (S.settings.unit !== 'all' && !S.units.includes(S.settings.unit)) patch.unit = 'all';
  await saveSettings(patch);
  return { changed: updates.length, grouping };
}

// ------------------------------------------------------------
// 学习队列
// ------------------------------------------------------------
export function shuffleArr(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 字母序：A→Z / Z→A，同首字母按 seq 保持稳定 */
export function sortAlpha(words, dir = 'alpha') {
  const sign = dir === 'alphaDesc' ? -1 : 1;
  return words.slice().sort((a, b) => {
    const c = String(a.term).localeCompare(String(b.term), 'en', { sensitivity: 'base' });
    if (c !== 0) return c * sign;
    return (a.seq || 0) - (b.seq || 0);
  });
}

function unitHasNewWords(unit) {
  return S.words.some((w) => w.unit === unit && !w.lastAt);
}

/** 从 unitCursor 开始，取 n 个单元里所有"没学过的词" */
export function freshByUnits(n = 1) {
  const units = S.units;
  if (!units.length) return [];
  let start = units.indexOf(S.settings.unitCursor);
  if (start < 0) start = 0;
  const out = [];
  let counted = 0;
  for (let i = start; i < units.length && counted < n; i += 1) {
    const u = units[i];
    const fresh = S.words.filter((w) => w.unit === u && !w.lastAt);
    if (!fresh.length) continue;
    out.push(...fresh);
    counted += 1;
  }
  return out;
}

export function orderWords(list, order = 'alpha') {
  if (order === 'random') return shuffleArr(list);
  return sortAlpha(list, order === 'alphaDesc' ? 'alphaDesc' : 'alpha');
}

export function cursorKey(mode, order) {
  return mode + ':' + order;
}

/** 从游标之后开始（游标是"最后答过的那题的 seq"） */
function applyCursor(list, key) {
  const cur = S.settings.cursors && S.settings.cursors[key];
  if (!cur) return list;
  const idx = list.findIndex((w) => (w.seq || 0) === cur);
  if (idx < 0) return list;
  return list.slice(idx + 1);
}

/** 记录进度（内存立即生效，落盘防抖 800ms） */
export function updateCursor(key, seq) {
  if (!key || !seq) return;
  S.settings = { ...S.settings, cursors: { ...(S.settings.cursors || {}), [key]: seq } };
  scheduleSettingsSave();
}

/** 一轮背完：清掉这个排序的游标，下一轮从头 */
export function clearCursor(key) {
  if (!key || !S.settings.cursors || !(key in S.settings.cursors)) return;
  const cursors = { ...S.settings.cursors };
  delete cursors[key];
  S.settings = { ...S.settings, cursors };
  scheduleSettingsSave();
}

/** 纯逻辑：给没有 source 的词标记来源（bank = 内置词库且词+义一致，user = 其余） */
export function markWordSources(words, isBankWord) {
  const updates = [];
  for (const w of words) {
    if (w.source === 'bank' || w.source === 'user') continue;
    w.source = isBankWord(w.term, w.meaning) ? 'bank' : 'user';
    updates.push(w);
  }
  return updates;
}

/** 旧数据迁移：给没有 source 的词标记来源（词形+释义都必须与内置词库一致） */
export async function migrateWordSources(isBankWord) {
  const updates = markWordSources(S.words, isBankWord);
  if (updates.length) await db.saveWords(updates);
  return updates.length;
}

// ------------------------------------------------------------
// 内置词库升级（v1.3 4439 词 → v1.4 4441 词，48 个截断词改名）
//   顺序很重要：先改名 → 再判词源 → 最后刷新/删除
// ------------------------------------------------------------
const normKey = (t) => String(t || '').trim().replace(/[.,]+$/, '').toLowerCase();

/**
 * 第一步（纯逻辑）：按 legacy 映射把截断词原地改名，保留 seq 与学习进度。
 * 用旧词库指纹（旧释义）兜底，用户改过的词绝不动。
 * @returns {{renamed: Array, removed: Array}|{error: string}}
 */
export function planBankRename(words, bankMap, legacy) {
  const legacyByKey = new Map();
  for (const it of legacy || []) {
    if (it && it.from && it.to) legacyByKey.set(String(it.from).trim().toLowerCase(), it);
  }
  const byTerm = new Map();
  for (const w of words) byTerm.set(String(w.term || '').trim().toLowerCase(), w);

  const renamed = [];
  const removed = [];
  for (const w of words) {
    const leg = legacyByKey.get(String(w.term || '').trim().toLowerCase());
    if (!leg) continue;
    if (w.source === 'user') continue;
    if (String(w.meaning || '').trim() !== String(leg.m || '').trim()) continue; // 指纹不符 → 不是同一个词
    const rec = bankMap.get(normKey(leg.to));
    if (!rec) continue;
    const target = byTerm.get(String(leg.to).trim().toLowerCase());
    if (target && target !== w) { removed.push(w); continue; } // 目标词形已存在，旧词是垃圾
    renamed.push({
      word: w,
      to: leg.to,
      patch: {
        term: leg.to,
        phonetic: rec.phonetic || '',
        pos: rec.pos || '',
        meaning: rec.meaning || '',
        unit: rec.unit || w.unit,
      },
    });
  }
  return { renamed, removed };
}

/** 第二步（纯逻辑）：source === 'bank' 的词按新词库刷新字段；新词库里没有的删掉 */
export function planBankRefresh(words, bankMap) {
  const refreshed = [];
  const removed = [];
  for (const w of words) {
    if (w.source !== 'bank') continue;
    const rec = bankMap.get(normKey(w.term));
    if (!rec) { removed.push(w); continue; }
    const patch = {
      phonetic: rec.phonetic || '',
      pos: rec.pos || '',
      meaning: rec.meaning || '',
      unit: rec.unit || w.unit,
    };
    const changed = ['phonetic', 'pos', 'meaning', 'unit']
      .some((f) => String(w[f] || '') !== String(patch[f] || ''));
    if (changed) refreshed.push({ word: w, patch });
  }
  return { refreshed, removed };
}

/** 应用改名（第一步） */
export async function migrateBankRename(bankMap, legacy) {
  const plan = planBankRename(S.words, bankMap, legacy);
  const now = Date.now();
  const saves = [];
  for (const r of plan.renamed) { Object.assign(r.word, r.patch, { updatedAt: now }); saves.push(r.word); }
  for (const w of plan.removed) { S.byId.delete(w.id); }
  if (plan.removed.length) {
    const drop = new Set(plan.removed.map((w) => w.id));
    S.words = S.words.filter((w) => !drop.has(w.id));
    for (const id of drop) await db.removeWord(id);
  }
  if (saves.length) await db.saveWords(saves);
  rebuildIndex();
  emit();
  return { renamed: plan.renamed.length, removed: plan.removed.length };
}

/** 应用刷新（第二步，必须放在 migrateWordSources 之后） */
export async function migrateBankRefresh(bankMap) {
  const plan = planBankRefresh(S.words, bankMap);
  const now = Date.now();
  const saves = [];
  for (const r of plan.refreshed) { Object.assign(r.word, r.patch, { updatedAt: now }); saves.push(r.word); }
  if (plan.removed.length) {
    const drop = new Set(plan.removed.map((w) => w.id));
    for (const id of drop) { S.byId.delete(id); await db.removeWord(id); }
    S.words = S.words.filter((w) => !drop.has(w.id));
  }
  if (saves.length) await db.saveWords(saves);
  rebuildIndex();
  emit();
  return { refreshed: plan.refreshed.length, removed: plan.removed.length };
}

// ------------------------------------------------------------
// 词库页：A→Z 分组 + 分页
// ------------------------------------------------------------
/** 基础词 / 自建词 两组，各自按词形 A→Z（大小写不敏感，同词按 seq 稳定） */
export function wordsSorted() {
  const base = [];
  const user = [];
  for (const w of S.words) {
    if (w.source === 'bank') base.push(w);
    else if (w.source === 'user') user.push(w);
    else user.push(w); // 未知来源兜底进自建（启动迁移会补上真实来源）
  }
  return { base: sortAlpha(base, 'alpha'), user: sortAlpha(user, 'alpha') };
}

/** 纯前端分页：page 会被钳制到 [1, pages] */
export function paginate(list, page = 1, size = 50) {
  const total = Array.isArray(list) ? list.length : 0;
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(Math.max(1, Math.floor(page) || 1), pages);
  const from = total ? (p - 1) * size : 0;
  const to = Math.min(total, from + size);
  return { items: total ? list.slice(from, to) : [], page: p, pages, total, from, to, size };
}

export function ensureUnitSelected() {
  const u = S.settings.unit;
  if (u && u !== 'all' && S.units.includes(u)) return u;
  const first = S.units[0] || '';
  if (first && S.settings.unit !== first) {
    S.settings.unit = first;
    scheduleSettingsSave();
  }
  return first || 'all';
}

export function buildStudyQueue(mode = S.settings.mode, now = Date.now(), opts = {}) {
  const s = S.settings;
  const order = opts.order || s.order;
  const round = !!opts.round;      // 轮回：全部单词、从第 1 个开始、不读写游标
  const unit = s.unit;

  // 单元模式：内容和顺序都固定（不再有"全部单元"）
  if (mode === 'unit') {
    const u = (unit && unit !== 'all' && S.units.includes(unit)) ? unit : (S.units[0] || '');
    const pool = u ? S.words.filter((w) => w.unit === u) : S.words.slice(0, 0);
    return pool.slice().sort((a, b) => (a.seq || 0) - (b.seq || 0));
  }
  // 错词
  if (mode === 'wrong') {
    return S.words
      .filter((w) => w.wrong > 0)
      .sort((a, b) => b.wrong - a.wrong || a.seq - b.seq);
  }
  // 今日任务：到期复习 + 新词（新词按所选排序、各自记进度）
  if (mode === 'daily') {
    const due = S.words
      .filter((w) => w.lastAt > 0 && w.due <= now)
      .sort((a, b) => a.due - b.due)
      .slice(0, s.dailyReview);
    if (round) {
      // 轮回按全部词重背（不重复混入到期词）
      return orderWords(S.words, order);
    }
    let freshBase = s.goalMode === 'units'
      ? freshByUnits(s.unitsPerDay)
      : S.words.filter((w) => !w.lastAt);
    let fresh = orderWords(freshBase, order);
    if (order !== 'random') fresh = applyCursor(fresh, cursorKey('daily', order));
    const budget = Math.max(0, s.dailyNew - counts(now).todayNew);
    return [...due, ...fresh.slice(0, budget)];
  }
  // 全部（未掌握）：按所选排序、各自记进度
  let list = orderWords(round ? S.words : S.words.filter((w) => w.status !== 'mastered'), order);
  if (!round && order !== 'random') list = applyCursor(list, cursorKey('all', order));
  return list;
}

/** 每轮结束后：单元模式下把 unitCursor 推进到下一个还有新词的单元 */
export async function advanceUnitCursor() {
  if (S.settings.goalMode !== 'units') return;
  const units = S.units;
  let idx = units.indexOf(S.settings.unitCursor);
  if (idx < 0) idx = 0;
  // 当前单元已经没有新词了，就往后找
  if (!unitHasNewWords(units[idx])) {
    for (let i = idx + 1; i < units.length; i += 1) {
      if (unitHasNewWords(units[i])) {
        await saveSettings({ unitCursor: units[i] });
        return;
      }
    }
    await saveSettings({ unitCursor: '' });
  }
}

// ------------------------------------------------------------
// 打卡
// ------------------------------------------------------------
export function isCheckedInToday(now = Date.now()) {
  return (S.settings.checkins || []).some((c) => c.date === dayKey(now));
}

/** 打卡：记录今天 + 快照"昨天"的新词/复习/合计。一天只记一次。 */
export function checkinToday(now = Date.now()) {
  const today = dayKey(now);
  const exist = (S.settings.checkins || []).find((c) => c.date === today);
  if (exist) return { ok: false, reason: 'already', rec: exist };

  const prevDate = dayKey(now - DAY);
  let prevTotal = 0;
  for (const log of S.logs) if (dayKey(log.ts) === prevDate) prevTotal += 1;
  let prevNew = 0;
  for (const ts of firstSeenMap().values()) if (dayKey(ts) === prevDate) prevNew += 1;

  const rec = {
    date: today,
    at: now,
    prevDate,
    prevNew,
    prevReview: Math.max(0, prevTotal - prevNew),
    prevTotal,
  };
  S.settings = { ...S.settings, checkins: [...(S.settings.checkins || []), rec] };
  scheduleSettingsSave();
  return { ok: true, rec };
}

/** 连续打卡天数（今天没打就从昨天算） */
export function checkinStreak(now = Date.now()) {
  const days = new Set((S.settings.checkins || []).map((c) => c.date));
  if (!days.size) return 0;
  let cursor = startOfDay(now);
  if (!days.has(dayKey(cursor))) cursor -= DAY;
  let n = 0;
  while (days.has(dayKey(cursor))) { n += 1; cursor -= DAY; }
  return n;
}

export function lastCheckin() {
  const list = S.settings.checkins || [];
  return list.length ? list[list.length - 1] : null;
}

// ------------------------------------------------------------
// 轮回结算
// ------------------------------------------------------------
/** 一轮结束：记一条结算（含分数与成就），轮次 +1，结束本轮并清该排序游标 */
export function settleRound(info) {
  const {
    mode, order, total, tally, durationMin,
    score = 0, baseScore = 0, achBonus = 0, unlocked = [], customResults = [],
  } = info || {};
  const rec = {
    id: 'r_' + Date.now(),
    date: dayKey(),
    at: Date.now(),
    mode,
    order,
    total,
    tally: { ...tally },
    durationMin,
    score,
    baseScore,
    achBonus,
    unlocked: [...unlocked],
    customResults: [...customResults],
  };
  const rounds = [rec, ...(S.settings.rounds || [])].slice(0, 100);
  const roundCount = { ...(S.settings.roundCount || {}) };
  roundCount[order] = (roundCount[order] || 0) + 1;
  S.settings = {
    ...S.settings,
    rounds,
    roundCount,
    totalScore: (S.settings.totalScore || 0) + score,
    roundStartedAt: 0,
  };
  scheduleSettingsSave();
  clearCursor(cursorKey(mode, order));
  return rec;
}

/** 开始新一轮：打开本轮窗口，自定义成就里的"下轮生效"在这时激活 */
export function beginRound() {
  S.settings = {
    ...S.settings,
    roundStartedAt: Date.now(),
    customAchievements: (S.settings.customAchievements || []).map((c) => ({ ...c, pending: false })),
  };
  scheduleSettingsSave();
  return S.settings.roundStartedAt;
}

/** 本轮统计（全部从日志推算，重启 App 也不丢） */
export function roundStats(now = Date.now()) {
  const start = S.settings.roundStartedAt || 0;
  const logs = start ? S.logs.filter((l) => l.ts >= start) : [];
  const tally = { again: 0, hard: 0, good: 0, easy: 0 };
  const ids = new Set();
  for (const l of logs) {
    tally[l.grade] = (tally[l.grade] || 0) + 1;
    ids.add(l.wordId);
  }
  const total = logs.length;
  const correct = total - tally.again;
  return {
    start,
    total,
    tally,
    unique: ids.size,
    accuracy: total ? Math.round((correct / total) * 100) : 0,
    minutes: start ? Math.max(1, Math.round((now - start) / 60000)) : 0,
  };
}

// ------------------------------------------------------------
// 自定义成就
// ------------------------------------------------------------
export const CUSTOM_METRICS = {
  answered: { label: '本轮答题数', unit: '题', value: (st) => st.total, target: 50 },
  accuracy: { label: '本轮记住率', unit: '%', value: (st) => st.accuracy, target: 80 },
  goodEasy: { label: '本轮「记得+简单」次数', unit: '次', value: (st) => (st.tally.good || 0) + (st.tally.easy || 0), target: 40 },
  duration: { label: '本轮用时', unit: '分钟', value: (st) => st.minutes, target: 10 },
};

export function addCustomAchievement({ name, metric, target }) {
  const m = CUSTOM_METRICS[metric] ? metric : 'answered';
  const t = Math.max(1, Math.round(Number(target) || CUSTOM_METRICS[m].target));
  const c = {
    id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
    name: String(name || '').trim() || CUSTOM_METRICS[m].label + ' ' + t + CUSTOM_METRICS[m].unit,
    metric: m,
    target: t,
    createdAt: Date.now(),
    pending: true,        // 下一轮生效
    lastResult: null,
  };
  S.settings = { ...S.settings, customAchievements: [...(S.settings.customAchievements || []), c] };
  scheduleSettingsSave();
  return c;
}

export function updateCustomAchievement(id, patch) {
  const list = (S.settings.customAchievements || []).map((c) => (
    c.id === id ? { ...c, ...patch, pending: true, lastResult: null } : c
  ));
  S.settings = { ...S.settings, customAchievements: list };
  scheduleSettingsSave();
  return list.find((c) => c.id === id) || null;
}

export function removeCustomAchievement(id) {
  S.settings = { ...S.settings, customAchievements: (S.settings.customAchievements || []).filter((c) => c.id !== id) };
  scheduleSettingsSave();
}

export function customProgress() {
  const st = roundStats();
  return (S.settings.customAchievements || []).map((c) => {
    const metric = CUSTOM_METRICS[c.metric] || CUSTOM_METRICS.answered;
    const value = c.pending ? 0 : metric.value(st);
    return { ...c, value, targetUnit: metric.unit, metricLabel: metric.label, achieved: c.pending ? false : value >= c.target };
  });
}

/** 按本轮数据评估自定义成就（结算时调用），并写回 lastResult */
export function evaluateCustomAchievements() {
  const st = roundStats();
  const results = [];
  const list = (S.settings.customAchievements || []).map((c) => {
    if (c.pending) { results.push({ id: c.id, name: c.name, value: 0, target: c.target, achieved: false, skipped: true }); return c; }
    const metric = CUSTOM_METRICS[c.metric] || CUSTOM_METRICS.answered;
    const value = metric.value(st);
    const achieved = value >= c.target;
    results.push({ id: c.id, name: c.name, value, target: c.target, achieved, unit: metric.unit });
    return { ...c, lastResult: { roundAt: Date.now(), value, target: c.target, achieved } };
  });
  S.settings = { ...S.settings, customAchievements: list };
  scheduleSettingsSave();
  return results;
}

export function roundNumber(order = S.settings.order) {
  return (S.settings.roundCount && S.settings.roundCount[order]) || 0;
}

export function lastRound() {
  const list = S.settings.rounds || [];
  return list.length ? list[0] : null;
}

// ------------------------------------------------------------
// 导入查重：同名 + 同义 才算重复；同名不同义视为新词（v1.4 放宽）
// ------------------------------------------------------------
export function findDuplicates(items) {
  const have = new Set(S.words.map((w) => wordKey(w.term, w.meaning)));
  const duplicates = [];
  const fresh = [];
  for (const it of items) {
    const k = wordKey(it.term, it.meaning);
    if (!k) continue;
    if (have.has(k)) duplicates.push(it); else fresh.push(it);
  }
  return { duplicates, fresh };
}

// ------------------------------------------------------------
// 重置 / 清空 / 恢复
// ------------------------------------------------------------
export async function updateArticle(id, patch) {
  const a = S.articles.find((x) => x.id === id);
  if (!a) return null;
  Object.assign(a, patch, { updatedAt: Date.now() });
  if (!String(a.text || '').trim()) throw new Error('英文正文不能为空');
  await db.saveArticle(a);
  emit();
  return a;
}

/**
 * 重启学习：清空背诵进度 / 轮次 / 打卡 / 自定义成就结果 / 累计分数，
 * **保留**词库（基础词 + 自建词）、好句、自建文章、全部偏好设置、已解锁徽章。
 */
export async function resetLearningProgress() {
  const now = Date.now();
  const list = S.words.map((w) => {
    const next = {
      ...w,
      due: 0, interval: 0, ease: 2.5, reps: 0, lapses: 0,
      correct: 0, wrong: 0, lastAt: 0, status: 'new',
      lastMissReason: '', missReasons: {}, updatedAt: now,
    };
    Object.assign(w, next);
    return next;
  });
  S.logs = [];
  S.settings = {
    ...S.settings,
    cursors: {},
    checkins: [],
    rounds: [],
    roundCount: {},
    roundStartedAt: 0,
    totalScore: 0,
    unitCursor: '',
    customAchievements: (S.settings.customAchievements || []).map((c) => ({ ...c, pending: true, lastResult: null })),
  };
  await Promise.all([db.saveWords(list), db.clearLogs(), db.setMeta('settings', S.settings)]);
  emit();
  return { words: list.length };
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
  S.sentences = [];
  S.articles = [];
  await db.wipeAll();
  emit();
}

/** 从备份文件恢复（单词 + 进度 + 日志 + 好句 + 文章） */
export async function restoreBackup(data) {
  const rawWords = Array.isArray(data.words) ? data.words : [];
  if (!rawWords.length) throw new Error('备份里没有单词');
  const now = Date.now();
  const words = rawWords
    .filter((w) => w && w.term && w.meaning)
    .map((w, i) => ({ ...makeWord(w, w.seq || i + 1, now), ...w }));
  const logs = (Array.isArray(data.logs) ? data.logs : []).filter((l) => l && l.wordId && l.ts);
  const sentences = (Array.isArray(data.sentences) ? data.sentences : []).filter((x) => x && x.en);
  const articles = (Array.isArray(data.articles) ? data.articles : []).filter((x) => x && x.text);

  S.words = words.sort((a, b) => (a.seq || 0) - (b.seq || 0));
  rebuildIndex();
  S.logs = logs.sort((a, b) => a.ts - b.ts);
  S.sentences = sentences;
  S.articles = articles;
  if (data.settings) S.settings = { ...DEFAULT_SETTINGS, ...data.settings };

  await db.clearWords();
  await db.clearLogs();
  await db.clearSentences();
  await db.clearArticles();
  await db.saveWords(S.words);
  await db.saveLogs(S.logs);
  if (S.sentences.length) await db.saveSentences(S.sentences);
  for (const a of S.articles) await db.saveArticle(a);
  await db.setMeta('settings', S.settings);
  emit();
  return { words: S.words.length, logs: S.logs.length, sentences: S.sentences.length, articles: S.articles.length };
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
  return [...map.values()].sort((a, b) => {
    // “未分单元”永远排最后
    if (a.unit === '未分单元') return 1;
    if (b.unit === '未分单元') return -1;
    return a.unit.localeCompare(b.unit, 'zh-CN', { numeric: true });
  });
}

/** 今日待办：到期复习数 + 还能学的新词数 */
export function todayQueueSize(now = Date.now()) {
  const c = counts(now);
  const newLeft = Math.max(0, S.settings.dailyNew - c.todayNew);
  return { due: c.due, newLeft };
}

// ------------------------------------------------------------
// 艾宾浩斯提醒：把到期词按"什么时候到期"分桶
// ------------------------------------------------------------
export function reviewBuckets(now = Date.now()) {
  const MIN5 = 5 * 60000;
  const todayEnd = startOfDay(now) + DAY;
  const tomorrowEnd = todayEnd + DAY;
  const out = { due: 0, soon: 0, laterToday: 0, tomorrow: 0, thisWeek: 0 };
  for (const w of S.words) {
    if (!w.lastAt || !w.due) continue;
    const d = w.due;
    if (d <= now) out.due += 1;
    else if (d <= now + MIN5) out.soon += 1;
    else if (d < todayEnd) out.laterToday += 1;
    else if (d < tomorrowEnd) out.tomorrow += 1;
    else if (d < todayEnd + 7 * DAY) out.thisWeek += 1;
  }
  return out;
}

/** 今日目标完成度（按单词 / 按单元两种口径） */
export function todayGoal(now = Date.now()) {
  const s = S.settings;
  const ts = todayStats(now);
  const c = counts(now);
  if (s.goalMode === 'units') {
    // 单元口径：今天学过的单元数（按日志里出现过的单元去重）
    const today = dayKey(now);
    const units = new Set();
    for (const l of S.logs) {
      if (dayKey(l.ts) !== today) continue;
      const w = S.byId.get(l.wordId);
      if (w && w.unit) units.add(w.unit);
    }
    return { mode: 'units', done: units.size, target: s.unitsPerDay, label: `今日 ${units.size}/${s.unitsPerDay} 单元` };
  }
  return {
    mode: 'words',
    done: Math.min(ts.newWords, s.dailyNew),
    target: s.dailyNew,
    updated: ts.newWords,
    label: `今日 ${Math.min(ts.newWords, s.dailyNew)}/${s.dailyNew} 词`,
  };
}
