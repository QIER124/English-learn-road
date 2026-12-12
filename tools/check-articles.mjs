// 校验 data/articles.json：30 个单元 × 2 篇，覆盖率、长度、翻译、wordsUsed 合法性
// 用法：node tools/check-articles.mjs [--min-coverage 0.6]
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

const problems = [];
let count = 0;
for (const unit of bank.units) {
  const list = arts[unit.name];
  if (!Array.isArray(list) || list.length !== 2) {
    problems.push(`${unit.name}: 应有 2 篇，实际 ${Array.isArray(list) ? list.length : 0}`);
    continue;
  }
  const words = new Set(unit.words.map((w) => w.t.toLowerCase()));
  list.forEach((a, idx) => {
    count += 1;
    const tag = `${unit.name}#${idx + 1}`;
    if (!a.text || !a.textZh) problems.push(`${tag}: 缺 text/textZh`);
    if ((a.coverage || 0) < MIN) problems.push(`${tag}: 覆盖率 ${a.coverage}`);
    const n = String(a.text || '').split(/\s+/).filter(Boolean).length;
    if (n < 150 || n > 320) problems.push(`${tag}: 词数 ${n}`);
    for (const w of a.wordsUsed || []) {
      if (!words.has(String(w).toLowerCase())) problems.push(`${tag}: wordsUsed 里有非本单元词 ${w}`);
    }
  });
}

console.log(JSON.stringify({
  units: bank.units.length,
  articles: count,
  model: store.model,
  generatedAt: store.generatedAt,
  minCoverage: MIN,
  problems: problems.slice(0, 15),
  problemCount: problems.length,
}));

if (problems.length) { console.error('ARTICLES FAIL'); process.exit(1); }
console.log('ARTICLES OK');
