// ============================================================
// io.js —— 导入 / 导出
// 支持格式：
//   CSV / TSV  （表头中英文都认，也支持无表头：单词,音标,释义）
//   JSON       （本 App 备份、[{w,p,m}]、[{word,translations}] 等常见结构）
// ============================================================

import { S } from './store.js';

// ---------- 表头别名 ----------
const FIELD_ALIAS = {
  term: ['单词', 'word', 'term', '英文', '词', '词汇', 'headword'],
  phonetic: ['音标', 'phonetic', '发音', '读音', 'ph', 'p'],
  pos: ['词性', 'pos', 'part of speech', '类型'],
  meaning: ['释义', '意思', '中文', '中文释义', 'meaning', '翻译', 'translation', 'm', '词义'],
  example: ['例句', 'example', 'sentence', '句子', '英文例句'],
  exampleZh: ['例句翻译', '例句中文', '句意', 'examplezh', 'sentencecn', '例句释义'],
  unit: ['单元', 'unit', 'list', '分组', '课', '章节'],
  tags: ['标签', 'tag', 'tags', '分类'],
  note: ['备注', '笔记', 'note', 'notes', '助记'],
};

function mapField(raw) {
  const key = String(raw || '').trim().toLowerCase().replace(/[\s_\-]/g, '');
  for (const [field, aliases] of Object.entries(FIELD_ALIAS)) {
    if (aliases.some((a) => a.replace(/[\s_\-]/g, '') === key)) return field;
  }
  return null;
}

// ---------- CSV 解析（支持引号、换行、BOM） ----------
function detectDelimiter(text) {
  const line = text.split(/\r?\n/).find((l) => l.trim()) || '';
  const counts = [
    [',', (line.match(/,/g) || []).length],
    ['\t', (line.match(/\t/g) || []).length],
    [';', (line.match(/;/g) || []).length],
  ].sort((a, b) => b[1] - a[1]);
  return counts[0][0];
}

export function parseTable(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const delim = detectDelimiter(clean);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"') {
        if (clean[i + 1] === '"') { field += '"'; i += 1; } else { quoted = false; }
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === delim) {
      row.push(field); field = '';
    } else if (ch === '\n') {
      row.push(field); field = ''; rows.push(row); row = [];
    } else if (ch === '\r') {
      // 忽略，等 \n
    } else {
      field += ch;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }

  const nonEmpty = rows.filter((r) => r.some((c) => String(c).trim()));
  if (!nonEmpty.length) return [];

  // 判断第一行是不是表头
  const first = nonEmpty[0].map((c) => String(c).trim());
  const mapped = first.map(mapField);
  const isHeader = mapped.filter(Boolean).length >= Math.min(2, first.length);
  const header = isHeader ? mapped : ['term', 'phonetic', 'meaning'];
  const body = isHeader ? nonEmpty.slice(1) : nonEmpty;

  return body.map((cells) => {
    const item = {};
    header.forEach((f, i) => {
      if (!f) return;
      const v = (cells[i] ?? '').toString().trim();
      if (!v) return;
      if (f === 'tags') item.tags = v.split(/[;|、,，/]/).map((s) => s.trim()).filter(Boolean);
      else item[f] = v;
    });
    return item;
  }).filter((it) => it.term);
}

// ---------- JSON 解析（尽量兼容你以前的数据） ----------
function pickMeaning(it) {
  if (it.meaning) return it.meaning;
  if (it.m) return it.m;
  if (it.translation) return it.translation;
  if (Array.isArray(it.translations)) {
    return it.translations
      .map((t) => `${t.type ? t.type + '. ' : ''}${t.translation || ''}`)
      .filter(Boolean).join('；');
  }
  const trans = it.content?.word?.content?.trans;
  if (Array.isArray(trans)) return trans.map((t) => t.tranCn || t.translation || '').filter(Boolean).join('；');
  const simple = it.content?.trans;
  if (Array.isArray(simple)) return simple.map((t) => t.tranCn || '').filter(Boolean).join('；');
  return '';
}

function pickExample(it) {
  if (it.example || it.sentence) return { en: it.example || it.sentence, zh: it.exampleZh || it.sentenceCn || '' };
  const s = it.phrases;
  if (Array.isArray(s) && s.length) return { en: s[0].phrase || '', zh: s[0].translation || '' };
  const sentences = it.content?.word?.content?.sentence?.sentences
    || it.content?.sentence?.sentences
    || it.sentence?.sentences;
  if (Array.isArray(sentences) && sentences.length) {
    return { en: sentences[0].sContent || '', zh: sentences[0].sCn || '' };
  }
  return { en: '', zh: '' };
}

function flattenJSON(data) {
  if (!data) return [];
  if (Array.isArray(data)) return data;
  if (Array.isArray(data.words)) return data.words;       // 本 App 备份
  if (Array.isArray(data.list)) return data.list;
  if (Array.isArray(data.data)) return data.data;
  if (data.units && Array.isArray(data.units)) {           // 内置词库格式
    const out = [];
    for (const u of data.units) {
      for (const w of u.words || []) out.push({ ...w, unit: w.unit || u.name });
    }
    return out;
  }
  // 单个对象包着 word
  if (data.headWord || data.word) return [data];
  return [];
}

export function normalizeJSON(data) {
  return flattenJSON(data).map((it) => {
    const ex = pickExample(it);
    const term = it.term || it.word || it.headWord || it.w || it.t || '';
    const unit = it.unit || it.list || it.unitName || '';
    return {
      term: String(term).trim(),
      phonetic: String(it.phonetic || it.p || it.usphone || it.ukphone || '').trim(),
      pos: String(it.pos || it.partOfSpeech || '').trim(),
      meaning: String(pickMeaning(it) || '').trim(),
      example: String(ex.en || '').trim(),
      exampleZh: String(ex.zh || '').trim(),
      unit: String(unit).trim(),
      tags: Array.isArray(it.tags) ? it.tags : [],
      note: String(it.note || '').trim(),
    };
  }).filter((it) => it.term && it.meaning);
}

/** 读一个 File，返回 { items, kind } */
export async function parseFile(file) {
  const name = (file.name || '').toLowerCase();
  const text = await file.text();
  if (name.endsWith('.json') || text.trim().startsWith('[') || text.trim().startsWith('{')) {
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('JSON 格式有误：' + e.message); }
    return { items: normalizeJSON(data), kind: 'json' };
  }
  return { items: parseTable(text), kind: 'csv' };
}

// ---------- 导出 ----------
const CSV_HEADER = ['单词', '音标', '词性', '释义', '例句', '例句翻译', '单元', '标签', '备注'];

const esc = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function wordsToCSV(words) {
  const lines = [CSV_HEADER.join(',')];
  for (const w of words) {
    lines.push([
      w.term, w.phonetic, w.pos, w.meaning, w.example, w.exampleZh, w.unit,
      (w.tags || []).join('/'), w.note,
    ].map(esc).join(','));
  }
  return '\uFEFF' + lines.join('\r\n');
}

export function backupJSON() {
  return JSON.stringify({
    app: 'citu',
    version: 2,
    exportedAt: new Date().toISOString(),
    settings: S.settings,
    words: S.words,
    logs: S.logs,
    sentences: S.sentences,
    articles: S.articles,
  }, null, 1);
}

export function download(filename, content, mime = 'text/plain;charset=utf-8') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

// ---------- 粘贴文本：单词 ----------
// 格式：一行一个词，| 或 Tab 分隔；# 开头是注释；空行忽略
//   单词 | [音标] | [词性] | 释义 | [单元]
//   最少两列（单词 + 释义）
export function parsePasteWords(text) {
  const rows = String(text || '').split(/\r?\n/);
  const items = [];
  for (const raw of rows) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.includes('|')
      ? line.split('|').map((s) => s.trim())
      : line.split(/\t/).map((s) => s.trim());
    if (parts.length < 2) continue;
    const [term, a, b, c, d] = parts;
    if (!term) continue;
    const item = { term };
    if (parts.length === 2) item.meaning = a;
    else if (parts.length === 3) { item.phonetic = a; item.meaning = b; }
    else if (parts.length === 4) { item.phonetic = a; item.pos = b; item.meaning = c; }
    else { item.phonetic = a; item.pos = b; item.meaning = c; item.unit = d; }
    if (!item.meaning) continue;
    items.push(item);
  }
  return items;
}

// ---------- 粘贴文本：好句 ----------
// 格式：一行一句，英文 | 中文 | [标签,标签]
export function parsePasteSentences(text) {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.includes('|')
      ? line.split('|').map((s) => s.trim())
      : line.split(/\t/).map((s) => s.trim());
    const en = parts[0];
    if (!en) continue;
    const tags = (parts[2] || '').split(/[,，、;；/]+/).map((s) => s.trim()).filter(Boolean);
    out.push({ en, zh: parts[1] || '', tags });
  }
  return out;
}

