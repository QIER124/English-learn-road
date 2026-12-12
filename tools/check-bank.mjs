// 校验 data/bank.json：单元数、词数、字段完整、无重复词、legacy 迁移表合法
// 用法：node tools/check-bank.mjs [--units 30]
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPureTerm, POS_SET, termKey } from './lib/bank-rules.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const bankPath = join(here, '..', 'data', 'bank.json');
const args = process.argv.slice(2);
const wantUnits = Number((args[args.indexOf('--units') + 1] || '30').trim()) || 30;

const j = JSON.parse(readFileSync(bankPath, 'utf8'));
const units = j.units || [];
let words = 0;
const seen = new Map();
const problems = [];

for (const u of units) {
  if (!/^Unit \d{2}$/.test(u.name)) problems.push(`单元名不规范: ${u.name}`);
  if (!Array.isArray(u.words) || !u.words.length) problems.push(`${u.name} 没有单词`);
  for (const w of u.words || []) {
    words += 1;
    const t = String(w.t || '').trim();
    if (!t) problems.push(`${u.name} 有空单词`);
    else if (!isPureTerm(t)) problems.push(`词形不规范: ${t}`);
    if (!String(w.m || '').trim()) problems.push(`${t || '?'} 缺释义`);
    if (w.pos && !POS_SET.has(String(w.pos).toLowerCase().replace(/\.$/, ''))) {
      problems.push(`${t || '?'} 词性非法: ${w.pos}`);
    }
    const key = termKey(t);
    if (seen.has(key)) problems.push(`重复单词: ${t}（与 ${seen.get(key)} 重复）`);
    seen.set(key, t);
  }
}

if (units.length !== wantUnits) problems.push(`单元数 ${units.length} != ${wantUnits}`);
if (words !== j.count) problems.push(`实际词数 ${words} != count ${j.count}`);
if ((j.version || 0) < 3) problems.push(`version ${j.version} < 3（v1.4 重新解析版）`);

const sizes = units.map((u) => u.words.length);
if (Math.min(...sizes) < 145 || Math.max(...sizes) > 150) {
  problems.push(`单元词数超出 145–150：${Math.min(...sizes)}–${Math.max(...sizes)}`);
}

// legacy 迁移表：每条 from/to 都要能对上（to 必须在词库里，from 不能还活着）
const legacy = Array.isArray(j.legacy) ? j.legacy : [];
const rawTerms = new Set([...seen.values()].map((t) => t.toLowerCase()));
for (const it of legacy) {
  if (!it || !it.from || !it.to) { problems.push('legacy 条目缺 from/to'); continue; }
  if (!seen.has(termKey(it.to))) problems.push(`legacy.to 不在词库: ${it.to}`);
  // 旧词形（含末尾 . 的原样）不应还活着；P.M. → P.M 这类只差结尾点的属于正常改名
  if (rawTerms.has(String(it.from).toLowerCase())) problems.push(`legacy.from 仍在新词库: ${it.from}`);
}
if (!legacy.length) problems.push('legacy 迁移表为空（v1.4 应带 48 条改名映射）');
if (Array.isArray(j.legacyUnresolved) && j.legacyUnresolved.length) {
  problems.push(`legacy 有 ${j.legacyUnresolved.length} 条未解析，需人工确认`);
}

console.log(JSON.stringify({
  units: units.length,
  words,
  minSize: Math.min(...sizes),
  maxSize: Math.max(...sizes),
  version: j.version,
  legacy: legacy.length,
  problems: problems.slice(0, 10),
}, null, 0));

if (problems.length) {
  console.error(`FAIL: ${problems.length} 个问题`);
  process.exit(1);
}
console.log('BANK OK');
