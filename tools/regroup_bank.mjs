// 重新划分单元：89 个单元（每单元 50 词）→ 30 个单元（每单元约 148 词）
// 用法：node tools/regroup_bank.mjs [--units 30] [--dry]
// 输出：data/bank.json（原子覆盖）+ 控制台摘要
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const bankPath = join(root, 'data', 'bank.json');

const args = process.argv.slice(2);
const wantUnits = Number((args[args.indexOf('--units') + 1] || '30').trim()) || 30;
const dry = args.includes('--dry');

const old = JSON.parse(readFileSync(bankPath, 'utf8'));
const words = [];
for (const u of old.units || []) {
  for (const w of u.words || []) words.push(w);
}
if (!words.length) throw new Error('旧词库没有单词');

const total = words.length;
const base = Math.floor(total / wantUnits);
const rem = total % wantUnits;
const units = [];
let cursor = 0;
for (let i = 0; i < wantUnits; i += 1) {
  const size = base + (i < rem ? 1 : 0);
  const name = `Unit ${String(i + 1).padStart(2, '0')}`;
  units.push({ name, words: words.slice(cursor, cursor + size) });
  cursor += size;
}

const out = {
  name: old.name || '我的词表',
  version: 2,
  grouping: String(wantUnits),
  count: total,
  perUnit: units.map((u) => u.words.length),
  units,
};

console.log(`words=${total} units=${units.length} sizes=${units[0].words.length}…${units[units.length - 1].words.length}`);
if (dry) {
  console.log('[dry] 不写文件');
  process.exit(0);
}
const tmp = bankPath + '.tmp';
writeFileSync(tmp, JSON.stringify(out), 'utf8');
renameSync(tmp, bankPath);
console.log('written:', bankPath, `${(JSON.stringify(out).length / 1024).toFixed(0)} KB`);
