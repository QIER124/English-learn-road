// 为每个单元生成 2 篇文章（每篇覆盖该单元一半的单词）+ 中文翻译
//
// 用法：
//   node tools/generate-articles.mjs --units 1-3        # 只生成 1~3 单元
//   node tools/generate-articles.mjs --force             # 已达标也重写
//   node tools/generate-articles.mjs --model deepseek-chat
//   node tools/generate-articles.mjs --dry               # 只打印计划，不请求
//
// 依赖：~/.dsh/.credentials.yaml 里的 DEEPSEEK_API_KEY（或环境变量 DEEPSEEK_API_KEY）
// 输出：data/articles.json（原子写，跑完一个单元就落盘，可断点续跑）
import { readFileSync, writeFileSync, renameSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const bankPath = join(root, 'data', 'bank.json');
const outPath = join(root, 'data', 'articles.json');

const args = process.argv.slice(2);
function argValue(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const dry = args.includes('--dry');
const force = args.includes('--force');
const model = argValue('--model', 'deepseek-chat');
const unitRange = argValue('--units', '');
const apiBase = argValue('--api', 'https://api.deepseek.com');
const MIN_COVERAGE = Number(argValue('--min-coverage', '0.6')) || 0.6;

function readKey() {
  if (process.env.DEEPSEEK_API_KEY) return process.env.DEEPSEEK_API_KEY.trim();
  const p = join(homedir(), '.dsh', '.credentials.yaml');
  if (!existsSync(p)) return null;
  const m = readFileSync(p, 'utf8').match(/DEEPSEEK_API_KEY:\s*(sk-[A-Za-z0-9]+)/);
  return m ? m[1] : null;
}

const bank = JSON.parse(readFileSync(bankPath, 'utf8'));
const units = bank.units || [];
const selected = units.filter((u, i) => {
  const no = i + 1;
  if (!unitRange) return true;
  if (/^\d+-\d+$/.test(unitRange)) {
    const [a, b] = unitRange.split('-').map(Number);
    return no >= a && no <= b;
  }
  return no === Number(unitRange);
});

let store = { version: 1, model, generatedAt: '', articles: {} };
if (existsSync(outPath)) {
  try { store = JSON.parse(readFileSync(outPath, 'utf8')); } catch (e) { console.warn('现有 articles.json 解析失败，将重建'); }
}
store.articles = store.articles || {};

/** 把正文切成小写词集合，再做简单词形归并（复数/过去式/ing） */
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
  const base = String(w).toLowerCase();
  const forms = new Set([base, base + 's', base + 'es', base + 'ed', base + 'd', base + 'ing']);
  if (base.endsWith('y')) { forms.add(base.slice(0, -1) + 'ies'); forms.add(base.slice(0, -1) + 'ied'); }
  if (base.endsWith('e')) { forms.add(base.slice(0, -1) + 'ing'); }
  return forms;
}

function coverage(text, words) {
  const set = tokenSet(text);
  let hit = 0;
  for (const w of words) {
    if ([...formsOf(w)].some((f) => set.has(f))) hit += 1;
  }
  return words.length ? hit / words.length : 0;
}

function halves(unit) {
  const ws = unit.words.map((w) => w.t);
  const mid = Math.ceil(ws.length / 2);
  return [ws.slice(0, mid), ws.slice(mid)];
}

function promptFor(unitName, halfWords, allWords) {
  const list = halfWords.map((t) => {
    const rec = allWords.find((w) => w.t === t);
    return rec ? `${t} (${String(rec.m || '').slice(0, 40)})` : t;
  }).join('; ');
  return [
    '你是一位英语阅读教材作者。请用下面这些单词写一篇连贯的英语短文，并给出中文翻译。',
    '',
    '必须出现的单词（至少用上 60%，越多越好）：' + list,
    '',
    '要求：',
    '1. 180–240 个英文单词，4–5 段；主题自然（校园、科技、城市生活、学习等都可），有开头和结尾，读起来是一篇完整的文章，不要写成单词表或例句堆砌。',
    '2. 难度 B1–B2，句子长短交错；这些词要自然地嵌进句子里，不要为了用词而堆砌。',
    '3. 标题 3–8 个英文词，另给中文标题。',
    '4. 中文翻译要通顺自然，不要逐词硬译。',
    '5. 只输出 JSON，不要任何解释，格式：',
    '{"title":"...","titleZh":"...","text":"...","textZh":"..."}',
    '',
    '（这篇属于 ' + unitName + '）',
  ].join('\n');
}

async function callApi(key, prompt) {
  const res = await fetch(`${apiBase}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: '你只输出合法 JSON，不加代码块、不加解释。' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.8,
      max_tokens: 1600,
    }),
    signal: AbortSignal.timeout(90000),
  });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(`HTTP ${res.status}: ${t.slice(0, 300)}`);
  }
  const j = await res.json();
  const raw = j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '';
  const txt = String(raw).replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(txt); } catch (e) {
    const m = txt.match(/\{[\s\S]*\}/);
    if (m) return JSON.parse(m[0]);
    throw new Error('返回不是 JSON: ' + txt.slice(0, 200));
  }
}

const key = readKey();
if (!key && !dry) { console.error('找不到 DEEPSEEK_API_KEY（环境变量或 ~/.dsh/.credentials.yaml）'); process.exit(2); }

console.log(`units=${selected.length} model=${model} dry=${dry} minCoverage=${MIN_COVERAGE}`);
let okCount = 0;
let skipped = 0;

for (const unit of selected) {
  const name = unit.name;
  const existing = store.articles[name] || [];
  const good = existing.filter((a) => (a.coverage || 0) >= MIN_COVERAGE).length === 2;
  if (good && !force) { skipped += 1; continue; }

  const [h1, h2] = halves(unit);
  const results = [];
  for (const [idx, half] of [h1, h2].entries()) {
    if (dry) { console.log(`[dry] ${name} article ${idx + 1}: ${half.length} words`); continue; }
    let best = null;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const j = await callApi(key, promptFor(name, half, unit.words));
        const cov = coverage(`${j.title || ''} ${j.text || ''}`, half);
        const wordCount = String(j.text || '').split(/\s+/).filter(Boolean).length;
        if (!j.text || !j.textZh) throw new Error('缺 text/textZh');
        if (cov < MIN_COVERAGE) throw new Error(`覆盖率 ${(cov * 100).toFixed(0)}% < ${(MIN_COVERAGE * 100).toFixed(0)}%`);
        if (wordCount < 150 || wordCount > 320) throw new Error(`词数 ${wordCount} 不在 150–320`);
        best = {
          title: j.title || '',
          titleZh: j.titleZh || '',
          text: j.text,
          textZh: j.textZh,
          half: idx + 1,
          coverage: Number(cov.toFixed(2)),
          wordsUsed: half.filter((w) => coverage(j.text, [w]) > 0),
          createdAt: new Date().toISOString(),
        };
        break;
      } catch (e) {
        console.warn(`  ${name} #${idx + 1} 第${attempt}次失败: ${e.message}`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    if (!best) {
      best = { title: '', titleZh: '', text: '', textZh: '', half: idx + 1, coverage: 0, wordsUsed: [], error: 'generation failed', createdAt: new Date().toISOString() };
    }
    results.push(best);
    await new Promise((r) => setTimeout(r, 1200));
  }
  if (!dry) {
    store.articles[name] = results;
    store.model = model;
    store.generatedAt = new Date().toISOString();
    const tmp = outPath + '.tmp';
    writeFileSync(tmp, JSON.stringify(store), 'utf8');
    renameSync(tmp, outPath);
    const cov = results.map((r) => (r.coverage * 100).toFixed(0) + '%').join(' / ');
    console.log(`${name}: ${cov}${results.some((r) => r.error) ? ' ⚠️ 有失败' : ''}`);
    okCount += 1;
  }
}

if (!dry) {
  const names = Object.keys(store.articles);
  const bad = names.filter((n) => (store.articles[n] || []).some((a) => (a.coverage || 0) < MIN_COVERAGE));
  console.log(`\n完成：生成/更新 ${okCount} 个单元，跳过 ${skipped}；共 ${names.length} 个单元有文章；覆盖率不足：${bad.length ? bad.join(', ') : '无'}`);
}
