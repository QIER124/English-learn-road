// 校验 data/bank.json：单元数、词数、字段完整、无重复词
// 用法：node tools/check-bank.mjs [--units 30]
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const bankPath = join(here, '..', 'data', 'bank.json');
const args = process.argv.slice(2);
const wantUnits = Number((args[args.indexOf('--units') + 1] || '30').trim()) || 30;

const j = JSON.parse(readFileSync(bankPath, 'utf8'));
const units = j.units || [];
let words = 0;
const seen = new Set();
const problems = [];

for (const u of units) {
  if (!/^Unit \d{2}$/.test(u.name)) problems.push(`单元名不规范: ${u.name}`);
  if (!Array.isArray(u.words) || !u.words.length) problems.push(`${u.name} 没有单词`);
  for (const w of u.words || []) {
    words += 1;
    const t = String(w.t || '').trim();
    if (!t) problems.push(`${u.name} 有空单词`);
    if (!String(w.m || '').trim()) problems.push(`${t || '?'} 缺释义`);
    const key = t.toLowerCase();
    if (seen.has(key)) problems.push(`重复单词: ${t}`);
    seen.add(key);
  }
}

if (units.length !== wantUnits) problems.push(`单元数 ${units.length} != ${wantUnits}`);
if (words !== j.count) problems.push(`实际词数 ${words} != count ${j.count}`);

const sizes = units.map((u) => u.words.length);
console.log(JSON.stringify({
  units: units.length,
  words,
  minSize: Math.min(...sizes),
  maxSize: Math.max(...sizes),
  version: j.version,
  problems: problems.slice(0, 10),
}, null, 0));

if (problems.length) {
  console.error(`FAIL: ${problems.length} 个问题`);
  process.exit(1);
}
console.log('BANK OK');
