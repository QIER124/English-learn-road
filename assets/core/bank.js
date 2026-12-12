// ============================================================
// bank.js —— 首次使用时载入 App 自带的内置词库
// 数据来自 data/bank.json（由 tools/build_bank.py 生成）
// ============================================================

import { S, importWords } from './store.js';

export async function loadBank(mode = null) {
  const res = await fetch('./data/bank.json');
  if (!res.ok) throw new Error('读取内置词库失败（HTTP ' + res.status + '）');
  const data = await res.json();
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
  const useMode = mode || (S.words.length ? 'append' : 'replace');
  const r = await importWords(items, useMode);
  return r.added + r.updated;
}
