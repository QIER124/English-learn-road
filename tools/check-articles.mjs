// 校验 data/articles.json：30 个单元 × 2 篇，覆盖率、长度、翻译、wordsUsed 合法性
// 用法：node tools/check-articles.mjs [--min-coverage 0.6]
// 说明（v1.4 起）：
//   · wordsUsed 必须属于该单元（按词形归一比较，忽略末尾 . ,）
//   · 存档 coverage 必须与重算值一致（差 > 0.02 视为过期，需跑 repair-articles.mjs）
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const i = args.indexOf('--min-coverage');
const MIN = i >= 0 ? Number(args[i + 1]) : 0.6;

const bank = JSON.parse(readFileSync(join(root, 'data', 'bank.json'), 'utf8'));
const store = JSON.parse(readFileSync(join(root, 'data', 'articles.json'), 'utf8'));
const arts = store.articles || {};
const key = (t) => String(t || '').trim().replace(/[.,]+$/, '').toLowerCase();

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

const problems = [];
let count = 0;
for (const unit of bank.units) {
  const list = arts[unit.name];
  if (!Array.isArray(list) || list.length !== 2) {
    problems.push(`${unit.name}: 应有 2 篇，实际 ${Array.isArray(list) ? list.length : 0}`);
    continue;
  }
  const ws = unit.words.map((w) => w.t);
  const wset = new Set(ws.map(key));
  const mid = Math.ceil(ws.length / 2);
  list.forEach((a, idx) => {
    count += 1;
    const tag = `${unit.name}#${idx + 1}`;
    if (!a.text || !a.textZh) problems.push(`${tag}: 缺 text/textZh`);
    if ((a.coverage || 0) < MIN) problems.push(`${tag}: 覆盖率 ${a.coverage}`);
    const n = String(a.text || '').split(/\s+/).filter(Boolean).length;
    if (n < 150 || n > 320) problems.push(`${tag}: 词数 ${n}`);
    for (const w of a.wordsUsed || []) {
      if (!wset.has(key(w))) problems.push(`${tag}: wordsUsed 里有非本单元词 ${w}`);
    }
    // 覆盖率必须与重算一致（防止存档值过期）
    const list2 = a.half === 2 ? ws.slice(mid) : ws.slice(0, mid);
    const recomputed = coverage(`${a.title || ''} ${a.text || ''}`, list2);
    if (Math.abs(recomputed - (a.coverage || 0)) > 0.02) {
      problems.push(`${tag}: coverage 存档 ${a.coverage} != 重算 ${recomputed.toFixed(2)}`);
    }
  });
}

console.log(JSON.stringify({
  units: bank.units.length,
  articles: count,
  model: store.model,
  generatedAt: store.generatedAt,
  repairedAt: store.repairedAt,
  minCoverage: MIN,
  problems: problems.slice(0, 15),
  problemCount: problems.length,
}));

if (problems.length) { console.error('ARTICLES FAIL'); process.exit(1); }
console.log('ARTICLES OK');
