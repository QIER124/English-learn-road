// ============================================================
// audit-bank-llm.mjs —— 用 LLM 全量校对内置词库（词形 / 音标 / 词性 / 释义）
//
// 策略（保守）：
//   · 40 词一批，temperature 0，要求只输出“确实有错”的词条
//   · 结果落 data/bank-issues.json；断点续跑（进度写 E:\AI\tmp\bank-llm-progress.json）
//   · --apply 只应用 confidence=high 且 current 与当前值逐字相等的修正（防止覆盖人工修改）
//
// 用法：
//   node tools/audit-bank-llm.mjs --limit 40            # 冒烟（1 批）
//   node tools/audit-bank-llm.mjs                       # 全量（约 112 批）
//   node tools/audit-bank-llm.mjs --apply               # 全量 + 自动应用高置信修正
//   node tools/audit-bank-llm.mjs --apply-only          # 只应用已有 issues 里的高置信项
// ============================================================
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { isPureTerm, POS_SET, termKey } from './lib/bank-rules.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const apply = args.includes('--apply');
const applyOnly = args.includes('--apply-only');
const batchSize = Number(arg('--batch', '40')) || 40;
const limit = Number(arg('--limit', '0')) || 0;
const model = arg('--model', 'deepseek-chat');
const apiBase = arg('--api', 'https://api.deepseek.com');
const bankPath = join(root, 'data', 'bank.json');
const issuesPath = join(root, 'data', 'bank-issues.json');
const progressPath = join(root, '..', 'tmp', 'bank-llm-progress.json');

function readKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  const p = join(homedir(), '.dsh', '.credentials.yaml');
  if (!existsSync(p)) return null;
  const m = readFileSync(p, 'utf8').match(/DEEPSEEK_API_KEY:\s*(sk-[A-Za-z0-9]+)/);
  return m ? m[1] : null;
}

const bank = JSON.parse(readFileSync(bankPath, 'utf8'));
const rows = [];
const unitOf = new Map();
for (const u of bank.units || []) {
  for (const w of u.words || []) { rows.push(w); unitOf.set(w, u.name); }
}

const fields = ['t', 'p', 'pos', 'm'];
const label = { t: 'term', p: 'phonetic', pos: 'pos', m: 'meaning' };

const SYSTEM = '你是严谨的英语词库校对员，只输出合法 JSON，不要解释、不要代码块。';

function promptFor(batch) {
  const items = batch.map((w) => ({
    i: rows.indexOf(w),
    term: w.t, phonetic: w.p, pos: w.pos, meaning: w.m,
  }));
  return [
    '下面是一批英语词条（JSON 数组）。请只挑出“确实有错”的词条并给出正确值。',
    '判定标准：',
    '1. term 必须是完整的纯英文单词（可含 \' . - ( ) 等），不能是截断词（如 ch/abro/railro）；',
    '2. phonetic 是国际音标（不带方括号/斜杠），不能是中文，不能缺失（确实无音标的极少数词可留空）；',
    '3. pos 只能是 n/vt/vi/v/adj/adv/prep/pron/conj/int/art/num/aux/abbr/pl/interj 之一；',
    '4. meaning 是中文释义，不能混入音标或英文单词残余；明显缺字/错字要修。',
    '输出格式（没有错的词条就不要出现）：',
    '{"issues":[{"i":序号,"field":"term|phonetic|pos|meaning","current":"原文","suggested":"正确值","confidence":"high|low","reason":"简短理由"}]}',
    'confidence 只有在你非常确定时才写 high。不要改动本来就正确的词条，不要输出解释。',
    '',
    JSON.stringify(items),
  ].join('\n');
}

async function callApi(key, prompt) {
  const res = await fetch(apiBase + '/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: prompt },
      ],
      temperature: 0,
      max_tokens: 2200,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()).slice(0, 200));
  const j = await res.json();
  const raw = String(j.choices?.[0]?.message?.content || '');
  try { return JSON.parse(raw); } catch (e) {
    const m = raw.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('返回不是 JSON: ' + raw.slice(0, 200));
  }
}

function loadProgress() {
  if (!existsSync(progressPath)) return { done: [], issues: [] };
  try { return JSON.parse(readFileSync(progressPath, 'utf8')); } catch { return { done: [], issues: [] }; }
}
function saveProgress(p) {
  mkdirSync(dirname(progressPath), { recursive: true });
  writeFileSync(progressPath, JSON.stringify(p), 'utf8');
}

async function runScan(key) {
  const progress = loadProgress();
  const done = new Set(progress.done);
  const issues = progress.issues || [];
  const batches = [];
  for (let i = 0; i < rows.length; i += batchSize) batches.push(i);

  let n = 0;
  const todo = batches.filter((start, idx) => {
    if (done.has(idx)) return false;
    if (limit && n >= Math.ceil(limit / batchSize)) return false;
    n += 1;
    return true;
  });
  console.log('词条 ' + rows.length + ' 条，批次 ' + batches.length + '，本次待跑 ' + todo.length + ' 批（已完成 ' + done.size + '）');

  let cursor = 0;
  const worker = async () => {
    while (cursor < todo.length) {
      const my = cursor; cursor += 1;
      const start = todo[my];
      const batch = rows.slice(start, start + batchSize);
      const bi = batches.indexOf(start);
      let parsed = null;
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        try { parsed = await callApi(key, promptFor(batch)); break; }
        catch (e) {
          console.warn('batch ' + bi + ' 第' + attempt + '次失败: ' + e.message);
          await new Promise((r) => setTimeout(r, 1200 * attempt));
        }
      }
      if (!parsed) { console.warn('batch ' + bi + ' 放弃（下次续跑）'); continue; }
      const list = Array.isArray(parsed.issues) ? parsed.issues : [];
      for (const it of list) {
        const idx = Number(it.i);
        if (!Number.isFinite(idx) || idx < 0 || idx >= rows.length) continue;
        const field = String(it.field || '').toLowerCase();
        const map = { term: 't', phonetic: 'p', pos: 'pos', meaning: 'm' };
        const f = map[field];
        if (!f) continue;
        issues.push({
          i: idx, field: label[f], current: String(it.current ?? rows[idx][f] ?? ''),
          actual: String(rows[idx][f] ?? ''),
          suggested: String(it.suggested ?? ''), confidence: String(it.confidence || 'low'),
          reason: String(it.reason || '').slice(0, 120), unit: unitOf.get(rows[idx]) || '',
        });
      }
      done.add(bi);
      progress.done = [...done].sort((a, b) => a - b);
      progress.issues = issues;
      saveProgress(progress);
      console.log('batch ' + bi + ' ok，累计 issues ' + issues.length + '，已完成 ' + done.size + '/' + batches.length);
      await new Promise((r) => setTimeout(r, 250));
    }
  };
  await Promise.all([worker(), worker()]);   // 并发 2

  mkdirSync(dirname(issuesPath), { recursive: true });
  writeFileSync(issuesPath, JSON.stringify({
    at: new Date().toISOString(), model, batches: batches.length, done: [...done].sort((a, b) => a - b), issues,
  }, null, 2), 'utf8');
  return issues;
}

function applyHighConfidence() {
  if (!existsSync(issuesPath)) { console.log('没有 data/bank-issues.json，跳过应用'); return { applied: 0 }; }
  const data = JSON.parse(readFileSync(issuesPath, 'utf8'));
  const list = Array.isArray(data.issues) ? data.issues : [];
  const mapField = { term: 't', phonetic: 'p', pos: 'pos', meaning: 'm' };

  // 备份 + 逐条校验
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backupPath = join(root, '..', '..', 'backup', 'bank-pre-llm-' + stamp + '.json');
  mkdirSync(dirname(backupPath), { recursive: true });
  copyFileSync(bankPath, backupPath);

  const seenKeys = new Map();
  for (const w of rows) {
    if (!seenKeys.has(termKey(w.t))) seenKeys.set(termKey(w.t), w);
  }

  let applied = 0;
  const skipped = [];
  for (const it of list) {
    if (it.confidence !== 'high') { skipped.push({ ...it, why: 'low-confidence' }); continue; }
    const f = mapField[it.field];
    if (!f) { skipped.push({ ...it, why: 'bad-field' }); continue; }
    const w = rows[it.i];
    if (!w) { skipped.push({ ...it, why: 'no-row' }); continue; }
    if (String(w[f] ?? '') !== String(it.current ?? '')) { skipped.push({ ...it, why: 'current-changed' }); continue; }
    const val = String(it.suggested || '').trim();
    if (!val) { skipped.push({ ...it, why: 'empty-suggestion' }); continue; }
    if (f === 't') {
      // 词形改动会牵动词库单元/文章覆盖，一律留给人工确认，不自动应用
      skipped.push({ ...it, why: 'term-needs-manual' });
      continue;
    }
    if (f === 't') {
      if (!isPureTerm(val)) { skipped.push({ ...it, why: 'impure-term' }); continue; }
      const other = seenKeys.get(termKey(val));
      if (other && other !== w) { skipped.push({ ...it, why: 'duplicate-term' }); continue; }
      seenKeys.delete(termKey(w.t));
      w.t = val;
      seenKeys.set(termKey(val), w);
    } else if (f === 'pos') {
      const p = val.replace(/\.$/, '').toLowerCase();
      if (!POS_SET.has(p)) { skipped.push({ ...it, why: 'bad-pos' }); continue; }
      w.pos = p;
    } else {
      w[f] = val;
    }
    it.applied = true;
    applied += 1;
  }

  if (applied) {
    const tmp = bankPath + '.tmp';
    writeFileSync(tmp, JSON.stringify(bank), 'utf8');
    renameSync(tmp, bankPath);
  }
  writeFileSync(issuesPath, JSON.stringify({ ...data, appliedAt: new Date().toISOString(), applied, skipped }, null, 2), 'utf8');
  console.log('已应用高置信修正 ' + applied + ' 条；跳过 ' + skipped.length + ' 条（详见 data/bank-issues.json）');
  console.log('词库已备份：' + backupPath);
  return { applied, skipped };
}

const key = readKey();
if (!key && !applyOnly) { console.error('找不到 DEEPSEEK_API_KEY'); process.exit(2); }

if (applyOnly) {
  applyHighConfidence();
} else {
  const issues = await runScan(key);
  if (apply) applyHighConfidence();
  const high = issues.filter((x) => x.confidence === 'high').length;
  console.log('\n完成：issues ' + issues.length + ' 条（high ' + high + '）；结果 data/bank-issues.json');
}
