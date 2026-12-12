// ============================================================
// repair-articles.mjs —— 词库重解析后，修 data/articles.json
//
// 做三件事：
//   1) 用 bank.json 的 legacy 映射，把 wordsUsed 里的旧词形（ch/le/st…）改成新词形；
//   2) 把已经不属于该单元的词从 wordsUsed 删掉（词库重新切片后有 30 个词换单元）；
//   3) 按新单元重新计算每篇的 coverage（存档值曾经是旧单元算的）。
// 最后列出 coverage < 阈值的单元（这些要用 generate-articles.mjs --units N 重新生成）。
//
// 用法：
//   node tools/repair-articles.mjs            # 修 + 报告
//   node tools/repair-articles.mjs --dry      # 只看会改什么
//   node tools/repair-articles.mjs --min-coverage 0.6
// ============================================================
import { readFileSync, writeFileSync, renameSync, copyFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const dry = args.includes('--dry');
const MIN = Number(arg('--min-coverage', '0.6')) || 0.6;

const bankPath = join(root, 'data', 'bank.json');
const artPath = join(root, 'data', 'articles.json');
const bank = JSON.parse(readFileSync(bankPath, 'utf8'));
const store = JSON.parse(readFileSync(artPath, 'utf8'));
const arts = store.articles || {};

/** 词形归一：小写 + 去掉末尾 . , —— 与 bank-rules.termKey 一致 */
const key = (t) => String(t || '').trim().replace(/[.,]+$/, '').toLowerCase();

const legacy = new Map();
for (const it of bank.legacy || []) legacy.set(key(it.from), it.to);

function tokenSet(text) {
  const set = new Set();
  for (const raw of String(text || '').toLowerCase().match(/[a-z][a-z'-]*/g) || []) {
    const w = raw.replace(/[^a-z'-]/g, '');
    if (!w) continue;
    set.add(w);
    for (const suf of ['s', 'es', 'ed', 'd', 'ing', 'ly', 'er', 'est']) {
      if (w.endsWith(suf) && w.length - suf.length >= 3) set.add(w.slice(0, -suf.length));
    }
    if (w.endsWith('ies') && w.length > 4) set.add(w.slice(0, -3) + 'y');
    if (w.endsWith('ied') && w.length > 4) set.add(w.slice(0, -3) + 'y');
    if (w.endsWith('ing') && w.length > 4) set.add(w.slice(0, -3) + 'e');
    if (w.endsWith('ed') && w.length > 3) set.add(w.slice(0, -2) + 'e');
  }
  return set;
}
function formsOf(w) {
  const b = String(w).toLowerCase();
  const f = new Set([b, b + 's', b + 'es', b + 'ed', b + 'd', b + 'ing']);
  if (b.endsWith('y')) { f.add(b.slice(0, -1) + 'ies'); f.add(b.slice(0, -1) + 'ied'); }
  if (b.endsWith('e')) f.add(b.slice(0, -1) + 'ing');
  return f;
}
function coverage(text, words) {
  const set = tokenSet(text);
  let hit = 0;
  for (const w of words) if ([...formsOf(w)].some((f) => set.has(f))) hit += 1;
  return words.length ? hit / words.length : 0;
}
function halfOf(unit, half) {
  const ws = unit.words.map((w) => w.t);
  const mid = Math.ceil(ws.length / 2);
  return half === 2 ? ws.slice(mid) : ws.slice(0, mid);
}

let remapped = 0;
let dropped = 0;
const lowCoverage = [];
const changedUnits = [];

for (const unit of bank.units || []) {
  const list = arts[unit.name];
  if (!Array.isArray(list)) continue;
  const unitKeys = new Set(unit.words.map((w) => key(w.t)));
  let unitChanged = false;
  for (const a of list) {
    const before = Array.isArray(a.wordsUsed) ? a.wordsUsed.slice() : [];
    const out = [];
    for (const raw of before) {
      const k = key(raw);
      if (unitKeys.has(k)) { out.push(raw); continue; }         // 还属于本单元
      const to = legacy.get(k);
      if (to && unitKeys.has(key(to))) { out.push(to); remapped += 1; unitChanged = true; continue; } // 改名后仍在本单元
      dropped += 1;
      unitChanged = true;
    }
    const cov = coverage(`${a.title || ''} ${a.text || ''}`, halfOf(unit, a.half));
    if (Math.abs((a.coverage || 0) - cov) > 0.001) { a.coverage = Number(cov.toFixed(2)); unitChanged = true; }
    a.wordsUsed = out;
    if (cov < MIN) lowCoverage.push(`${unit.name}#${a.half} ${(cov * 100).toFixed(0)}%`);
  }
  if (unitChanged) changedUnits.push(unit.name);
}

const result = {
  units: (bank.units || []).length,
  remapped,
  dropped,
  changedUnits: changedUnits.length,
  lowCoverage: lowCoverage.length,
  lowCoverageUnits: [...new Set(lowCoverage.map((s) => s.split('#')[0]))],
  lowCoverageDetail: lowCoverage,
  dry,
};

if (!dry) {
  if (existsSync(artPath)) copyFileSync(artPath, artPath + '.bak-v1.3');
  store.articles = arts;
  store.repairedAt = new Date().toISOString();
  const tmp = artPath + '.tmp';
  writeFileSync(tmp, JSON.stringify(store), 'utf8');
  renameSync(tmp, artPath);
}
console.log(JSON.stringify(result, null, 2));
