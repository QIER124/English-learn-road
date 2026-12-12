// ============================================================
// bank.js —— 首次使用时载入 App 自带的内置词库
// 数据来自 data/bank.json（由 tools/regroup_bank.mjs 生成）
// ============================================================

import { S, importWords } from './store.js';

/** 当前内置词库的单元分组版本（2 = 30 个单元版） */
export const BANK_GROUPING = 2;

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
      });
    }
  }
  return items;
}

async function fetchBank() {
  const res = await fetch('./data/bank.json');
  if (!res.ok) throw new Error('读取内置词库失败（HTTP ' + res.status + '）');
  return res.json();
}

export async function loadBank(mode = null) {
  const data = await fetchBank();
  const items = flatten(data);
  const useMode = mode || (S.words.length ? 'append' : 'replace');
  const r = await importWords(items, useMode);
  return r.added + r.updated;
}

/** 单元分组迁移用：小写单词 -> 新单元名 */
export async function loadBankMapping() {
  const data = await fetchBank();
  const map = new Map();
  for (const unit of data.units || []) {
    for (const w of unit.words || []) {
      if (w && w.t) map.set(String(w.t).toLowerCase(), unit.name);
    }
  }
  return map;
}

// ------------------------------------------------------------
// 基础词判定：内置词库里的词不允许改/删；自己加的才是"自建词"
// ------------------------------------------------------------
let bankTermSet = null;
let bankTermLoading = null;

export async function loadBankTermSet() {
  if (bankTermSet) return bankTermSet;
  if (bankTermLoading) return bankTermLoading;
  bankTermLoading = fetchBank()
    .then((data) => {
      const set = new Set();
      for (const unit of data.units || []) {
        for (const w of unit.words || []) if (w && w.t) set.add(String(w.t).toLowerCase());
      }
      bankTermSet = set;
      return set;
    })
    .catch(() => { bankTermSet = new Set(); return bankTermSet; });
  return bankTermLoading;
}

export function isBuiltinTerm(term) {
  if (!bankTermSet) return false;
  return bankTermSet.has(String(term || '').trim().toLowerCase());
}
