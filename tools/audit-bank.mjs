// ============================================================
// audit-bank.mjs —— 内置词库结构审计（拼写 / 音标 / 词性 / 释义）
//
// 用法：
//   node tools/audit-bank.mjs                # 打印摘要 + 写 JSON
//   node tools/audit-bank.mjs --strict       # 有“硬问题”就退出码 1
//   node tools/audit-bank.mjs --json         # 只输出 JSON
// 输出：E:\AI\reports\bank-audit.json
// ============================================================
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditWords, HARD_CODES } from './lib/bank-rules.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const strict = args.includes('--strict');
const onlyJson = args.includes('--json');
const outPath = join(root, '..', '..', 'reports', 'bank-audit.json');

const bank = JSON.parse(readFileSync(join(root, 'data', 'bank.json'), 'utf8'));
const rows = [];
for (const u of bank.units || []) {
  for (const w of u.words || []) rows.push({ ...w, unit: u.name });
}

const result = auditWords(rows);
const hard = result.issues.filter((it) => HARD_CODES.has(it.code));
const soft = result.issues.filter((it) => !HARD_CODES.has(it.code));

const summary = {
  total: result.total,
  issues: result.issues.length,
  hard: hard.length,
  soft: soft.length,
  counts: result.counts,
  samples: result.issues.slice(0, 20),
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify({
  at: new Date().toISOString(),
  bank: { count: bank.count, units: (bank.units || []).length, version: bank.version },
  ...summary,
  hardIssues: hard,
  softIssues: soft,
}, null, 2), 'utf8');

if (onlyJson) {
  console.log(JSON.stringify({ ...summary, report: outPath }, null, 2));
} else {
  console.log('词条 ' + result.total + ' 条，问题 ' + result.issues.length + ' 条（硬问题 ' + hard.length + ' / 软问题 ' + soft.length + '）');
  for (const [code, n] of Object.entries(result.counts)) console.log('  ' + code.padEnd(18) + n);
  for (const it of result.issues.slice(0, 15)) console.log('  - [' + it.code + '] ' + it.term + (it.unit ? '@' + it.unit : '') + ' ' + it.detail);
  console.log('报告：' + outPath);
}
if (strict && hard.length) {
  console.error('AUDIT FAIL: ' + hard.length + ' 条硬问题');
  process.exit(1);
}
