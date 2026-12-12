// ============================================================
// parse-txt.mjs —— 把原始词表 txt 解析成 data/bank.json（30 单元）
//
// 源文件的真实情况（踩过的坑，别再改回“按行切”）：
//   1) 一条记录会跨多行（自动换行），甚至“序号单独一行、单词在下一行”；
//   2) 词性紧贴释义、没有空格（adj.可塑料的）；
//   3) 音标可能含逗号（led,li:d）或空格（jə:, jiə）；
//   4) 源里存在重复词条；
//   5) 旧解析器把 “chart tʃɑ:t n.图…” 切成词形 ch + 音标 ɑrt —— 因为词形正则用了惰性匹配。
//
// 现在的规则（严格、失败就进清单，绝不静默截断）：
//   · 记录边界 = 行首序号（可独占一行）；其余行并入当前记录
//   · 词形 = 第一个 token，必须纯英文（允许 ' . , ( ) -），不得含音标符号
//   · 词性 = 白名单 (n|vt|vi|v|adj|adv|ad|prep|pron|conj|int|art|num|aux|abbr|pl|interj).
//   · 有词性：词性之前是音标、之后是释义；无词性：按首个中日韩字符切成 音标|释义
//
// 用法：
//   node tools/parse-txt.mjs                         # 解析并写入 data/bank.json
//   node tools/parse-txt.mjs --dry                   # 只打印统计
//   node tools/parse-txt.mjs --src "D:/.../词表.txt" --units 30
// 输出：
//   data/bank.json（version 3，含 legacy 迁移表）
//   E:\AI\reports\bank-parse-report.json
// ============================================================
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { POS_RE, CJK_RE, IPA_RE, isPureTerm } from './lib/bank-rules.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const srcPath = arg('--src', 'D:/01-学习/英语学习资料/新建 文本文档.txt');
const unitsWanted = Number(arg('--units', '30')) || 30;
const dry = args.includes('--dry');
const outPath = join(root, 'data', 'bank.json');
const reportPath = join(root, '..', '..', 'reports', 'bank-parse-report.json');

/** 按“行首序号”切记录，其余行并入当前记录 */
function splitRecords(text) {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    .split('\n').map((l) => l.replace(/\u00a0/g, ' ').trim());
  const records = [];
  let cur = null;
  for (const line of lines) {
    if (!line) continue;
    if (/^序号/.test(line)) continue;
    if (/^\d+\s*$/.test(line) || /^\d+\s+\S/.test(line)) {
      cur = { head: line, more: [] };
      records.push(cur);
      continue;
    }
    if (cur) cur.more.push(line);
  }
  return records;
}

/** 找第一个“前面不含中文”的词性标记 */
function pickPos(rest) {
  const re = new RegExp(POS_RE.source, 'gi');
  let m;
  while ((m = re.exec(rest))) {
    const prefix = rest.slice(0, m.index);
    if (!CJK_RE.test(prefix)) return { index: m.index, len: m[0].length, pos: m[1].toLowerCase() };
  }
  return null;
}

/** 解析一条记录 → { idx, t, p, pos, m } 或 { error } */
function parseRecord(rec) {
  const head = rec.head.match(/^(\d+)\s*(.*)$/);
  if (!head) return { error: 'no-index', line: rec.head.slice(0, 120) };
  const idx = Number(head[1]);
  const body = [head[2], ...rec.more].join(' ').replace(/\s+/g, ' ').trim();
  if (!body) return { idx, error: 'empty-body' };

  const tm = body.match(/^(\S+)\s*(.*)$/);
  const rawTerm = tm[1];
  if (!isPureTerm(rawTerm)) return { idx, error: 'impure-term', term: rawTerm, line: body.slice(0, 120) };
  const term = rawTerm.replace(/[.,]+$/, '');
  const rest = (tm[2] || '').trim();

  let phonetic = '';
  let pos = '';
  let meaning = '';
  // 只在“词性标记前面看起来是音标（不含中文）”时才算词性，
  // 否则像 “as æs adv.…prep.…” 里的第二个 prep. 会被误当成词性。
  const pm = pickPos(rest);
  if (pm) {
    phonetic = rest.slice(0, pm.index).trim().replace(/^\[|\]$/g, '').trim();
    pos = pm.pos;
    meaning = rest.slice(pm.index + pm.len).trim();
  } else {
    const ci = rest.search(CJK_RE);
    if (ci >= 0) {
      phonetic = rest.slice(0, ci).trim().replace(/^\[|\]$/g, '').trim();
      meaning = rest.slice(ci).trim();
    } else {
      phonetic = rest;
      meaning = '';
    }
  }
  if (!meaning) return { idx, error: 'empty-meaning', term, line: body.slice(0, 120) };
  if (phonetic && CJK_RE.test(phonetic)) phonetic = '';
  return { idx, term, phonetic, pos, meaning };
}

/** 旧词形 → 新词形的迁移表（客户端升级靠它原地改名，不丢学习进度） */
function buildLegacy(oldBank, words) {
  const newByKey = new Map(words.map((w) => [w.t.toLowerCase(), w]));
  const newByPhonetic = new Map();
  for (const w of words) {
    const k = (w.p || '').toLowerCase();
    if (!k) continue;
    if (!newByPhonetic.has(k)) newByPhonetic.set(k, []);
    newByPhonetic.get(k).push(w);
  }
  const legacy = [];
  const unresolved = [];
  if (!oldBank || !Array.isArray(oldBank.units)) return { legacy, unresolved };

  for (const unit of oldBank.units) {
    for (const w of unit.words || []) {
      const from = String(w.t || '').trim();
      if (!from) continue;
      if (newByKey.has(from.toLowerCase())) continue; // 还活着，不需要迁移
      const normalized = from.replace(/[.,]+$/, '').toLowerCase();
      const direct = newByKey.get(normalized);
      if (direct) {
        legacy.push({ from, to: direct.t, kind: 'normalize', p: w.p || '', pos: w.pos || '', m: w.m || '' });
        continue;
      }
      // 截断词：旧“释义”以新词的音标开头，且新词以旧词形为前缀
      const lead = String(w.m || '').trim().split(/\s+/)[0].replace(/^\[|\]$/g, '');
      const cands = (newByPhonetic.get(lead.toLowerCase()) || [])
        .filter((n) => n.t.toLowerCase().startsWith(from.toLowerCase()));
      if (cands.length === 1) {
        legacy.push({ from, to: cands[0].t, kind: 'truncated', p: w.p || '', pos: w.pos || '', m: w.m || '' });
      } else if (cands.length > 1) {
        unresolved.push({ from, reason: 'ambiguous', candidates: cands.map((c) => c.t) });
      } else {
        unresolved.push({ from, reason: 'no-candidate', lead });
      }
    }
  }
  return { legacy, unresolved };
}

// ---------------- 主流程 ----------------
if (!existsSync(srcPath)) {
  console.error('找不到源词表：' + srcPath);
  process.exit(2);
}
const rawText = readFileSync(srcPath, 'utf8');
const records = splitRecords(rawText);

const words = [];
const failures = [];
const warnings = [];
const duplicates = [];
const seen = new Map();

for (const rec of records) {
  const r = parseRecord(rec);
  if (r.error) { failures.push(r); continue; }
  if (!r.phonetic) warnings.push({ idx: r.idx, term: r.term, reason: 'no-phonetic' });
  if (!r.pos) warnings.push({ idx: r.idx, term: r.term, reason: 'no-pos' });
  if (IPA_RE.test(r.meaning)) warnings.push({ idx: r.idx, term: r.term, reason: 'ipa-in-meaning' });
  const key = r.term.toLowerCase();
  if (seen.has(key)) { duplicates.push({ idx: r.idx, term: r.term, keptIdx: seen.get(key) }); continue; }
  seen.set(key, r.idx);
  words.push({ idx: r.idx, t: r.term, p: r.phonetic, pos: r.pos, m: r.meaning });
}

// 30 单元：按源顺序切片（余数放在前面的单元）
const total = words.length;
const base = Math.floor(total / unitsWanted);
const rem = total % unitsWanted;
const units = [];
let cursor = 0;
for (let i = 0; i < unitsWanted; i += 1) {
  const size = base + (i < rem ? 1 : 0);
  units.push({
    name: 'Unit ' + String(i + 1).padStart(2, '0'),
    words: words.slice(cursor, cursor + size).map(({ t, p, pos, m }) => ({ t, p, pos, m })),
  });
  cursor += size;
}

// 读旧 bank（覆盖前），算迁移表
let oldBank = null;
let oldStats = null;
if (existsSync(outPath)) {
  try {
    oldBank = JSON.parse(readFileSync(outPath, 'utf8'));
    const oldTerms = new Set();
    for (const u of oldBank.units || []) for (const w of u.words || []) oldTerms.add(String(w.t).toLowerCase());
    const newTerms = new Set(words.map((w) => w.t.toLowerCase()));
    const removed = [...oldTerms].filter((t) => !newTerms.has(t));
    const added = [...newTerms].filter((t) => !oldTerms.has(t));
    oldStats = { oldCount: oldTerms.size, removed: removed.length, added: added.length, removedSample: removed.slice(0, 60), addedSample: added.slice(0, 60) };
  } catch (e) { oldBank = null; }
}
const { legacy, unresolved } = buildLegacy(oldBank, words);

const out = {
  name: '我的词表',
  version: 3,
  grouping: String(unitsWanted),
  count: total,
  perUnit: units.map((u) => u.words.length),
  builtFrom: srcPath,
  builtAt: new Date().toISOString(),
  units,
  legacy,
  legacyUnresolved: unresolved,
};

const summary = {
  src: srcPath,
  records: records.length,
  parsed: total,
  units: units.length,
  unitSizes: [units[0].words.length, units[units.length - 1].words.length],
  failures: failures.length,
  duplicates: duplicates.length,
  warnings: warnings.length,
  noPhonetic: warnings.filter((w) => w.reason === 'no-phonetic').length,
  ipaInMeaning: warnings.filter((w) => w.reason === 'ipa-in-meaning').length,
  legacyMapped: legacy.length,
  legacyUnresolved: unresolved.length,
  oldStats,
};

if (dry) {
  console.log(JSON.stringify({ dry: true, ...summary }, null, 2));
} else {
  const tmp = outPath + '.tmp';
  writeFileSync(tmp, JSON.stringify(out), 'utf8');
  renameSync(tmp, outPath);
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, JSON.stringify({
    ...summary,
    failures: failures.slice(0, 200),
    duplicates: duplicates.slice(0, 100),
    warnings: warnings.slice(0, 300),
    legacyUnresolved: unresolved,
  }, null, 2), 'utf8');
  console.log(JSON.stringify({ ...summary, report: reportPath }, null, 2));
}
