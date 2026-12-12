// ============================================================
// bank.js —— 内置词库：载入、词源判定、旧数据迁移表
// 数据来自 data/bank.json（由 tools/parse-txt.mjs 生成）
//   version 3：严格解析版（4441 词）+ legacy 改名映射
// ============================================================

import { S, importWords } from './store.js';

/** 当前内置词库版本（settings.bankVersion 与之比较，决定是否跑迁移） */
export const BANK_VERSION = 3;

/** 当前内置词库的单元分组版本（3 = 30 个单元版） */
export const BANK_GROUPING = 2;

/** 词形归一：小写 + 去末尾 . ,（与 tools/lib/bank-rules.mjs 的 termKey 一致） */
export function termKey(term) {
  return String(term || '').trim().replace(/[.,]+$/, '').toLowerCase();
}

let bankData = null;
let bankDataLoading = null;

/** 一次启动只拉一次 data/bank.json */
export function loadBankData() {
  if (bankData) return Promise.resolve(bankData);
  if (bankDataLoading) return bankDataLoading;
  bankDataLoading = fetch('./data/bank.json')
    .then((res) => {
      if (!res.ok) throw new Error('读取内置词库失败（HTTP ' + res.status + '）');
      return res.json();
    })
    .then((data) => { bankData = data; return data; })
    .catch((err) => { bankDataLoading = null; throw err; });
  return bankDataLoading;
}

function flatten(data) {
  const items = [];
  for (const unit of data.units || []) {
    for (const w of unit.words || []) {
      items.push({
        term: w.t,
        phonetic: w.p,
        pos: w.pos || '',
        meaning: w.m,
        unit: w.unit || unit.name,
        source: 'bank',
      });
    }
  }
  return items;
}

export async function loadBank(mode = null) {
  const data = await loadBankData();
  const items = flatten(data);
  const useMode = mode || (S.words.length ? 'append' : 'replace');
  const r = await importWords(items, useMode);
  return r.added + r.updated;
}

/** 单元分组迁移用：小写单词 -> 新单元名 */
export async function loadBankMapping() {
  const data = await loadBankData();
  const map = new Map();
  for (const unit of data.units || []) {
    for (const w of unit.words || []) {
      if (w && w.t) map.set(String(w.t).toLowerCase(), unit.name);
    }
  }
  return map;
}

/** 迁移/审计用：词形 -> { unit, phonetic, pos, meaning } */
export async function loadBankMap() {
  const data = await loadBankData();
  const map = new Map();
  for (const unit of data.units || []) {
    for (const w of unit.words || []) {
      if (!w || !w.t) continue;
      map.set(termKey(w.t), {
        unit: unit.name,
        phonetic: w.p || '',
        pos: w.pos || '',
        meaning: w.m || '',
      });
    }
  }
  return map;
}

/** 旧词形 -> 新词形 的改名映射（v1.3 → v1.4） */
export async function loadBankLegacy() {
  const data = await loadBankData();
  return Array.isArray(data.legacy) ? data.legacy : [];
}

// ------------------------------------------------------------
// 基础词判定：内置词库里的词默认只读；自己加的才是"自建词"
// 判定顺序：source 明确 > 词形兜底（source 缺失的老数据）
// ------------------------------------------------------------
let bankTermSet = null;

export async function loadBankTermSet() {
  const data = await loadBankData();
  if (!bankTermSet) {
    const set = new Set();
    for (const unit of data.units || []) {
      for (const w of unit.words || []) if (w && w.t) set.add(String(w.t).toLowerCase());
    }
    bankTermSet = set;
  }
  return bankTermSet;
}

export function isBuiltinWord(w) {
  if (!w) return false;
  if (w.source === 'bank') return true;
  if (w.source === 'user') return false;
  return isBuiltinTerm(w.term);
}

export function isBuiltinTerm(term) {
  if (!bankTermSet) return false;
  return bankTermSet.has(String(term || '').trim().toLowerCase());
}

/** 词+义 是否与内置词库完全一致（用于旧数据判定 source） */
export function makeBankWordTest(bankMap) {
  return (term, meaning) => {
    const rec = bankMap.get(termKey(term));
    if (!rec) return false;
    return String(rec.meaning || '').trim() === String(meaning || '').trim();
  };
}
