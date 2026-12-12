// ============================================================
// bank-rules.mjs —— 内置词库的“质量规则”（纯函数，无 IO）
//
// 供 tools/audit-bank.mjs（CLI 审计）与 tools/unit_test.mjs（单测）共用。
// 词条形状（bank.json 里的单元词）：{ t, p, pos, m }
// 也接受 App 里的词条形状：{ term, phonetic, pos, meaning }
// ============================================================

/** 词性白名单（源 txt 里实际出现过的全部标记） */
export const POS_LIST = [
  'n', 'vt', 'vi', 'v', 'adj', 'adv', 'ad', 'prep', 'pron', 'conj',
  'int', 'art', 'num', 'aux', 'abbr', 'pl', 'interj',
];
export const POS_SET = new Set(POS_LIST);

/** 词性标记（前面必须是行首/空白/标点，避免把 “ad.” 认成 “dad.” 的一部分） */
export const POS_RE = new RegExp(`(?:^|[\\s;:,，；])((?:${POS_LIST.join('|')}))\\.`, 'i');

/** 国际音标里常见的符号（用来判断“释义里混进了音标”） */
export const IPA_RE = /[əɪʊæɑɔɜθðʃʒŋˈˌːɒʌæ]/;

/** 中日韩文字与中文标点（用来切“音标 / 释义”边界） */
export const CJK_RE = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;

/** 合法词形：纯英文开头，允许 ' . , ( ) - ，不含空格与音标符号 */
const TERM_RE = /^[A-Za-z][A-Za-z'.,()\-]*$/;

/** 末尾的 . 或 , 是排版残留（P.M. / etc. / esp.），归一化时去掉 */
export function termKey(term) {
  return String(term || '').trim().replace(/[.,]+$/, '').toLowerCase();
}

export function isPureTerm(term) {
  const t = String(term || '').trim();
  if (!t) return false;
  if (IPA_RE.test(t)) return false;
  if (CJK_RE.test(t)) return false;
  return TERM_RE.test(t);
}

/** 音标字段的基本形状：不能有中文、不能有空格以外的怪字符 */
export function isPlausiblePhonetic(p) {
  const s = String(p || '').trim();
  if (!s) return false;
  if (CJK_RE.test(s)) return false;
  if (/[0-9]/.test(s)) return false; // 音标里不该有数字（有就是解析错位）
  if (/\|/.test(s)) return false;
  return true;
}

/** 把一条单元词/App 词条统一成 {term, phonetic, pos, meaning} */
export function normalizeRow(w) {
  return {
    term: String((w && (w.t !== undefined ? w.t : w.term)) || '').trim(),
    phonetic: String((w && (w.p !== undefined ? w.p : w.phonetic)) || '').trim(),
    pos: String((w && w.pos) || '').trim(),
    meaning: String((w && (w.m !== undefined ? w.m : w.meaning)) || '').trim(),
    unit: String((w && w.unit) || '').trim(),
  };
}

/**
 * 审计一批词条。
 * @param {Array} words 词条数组（单元词或 App 词条都行）
 * @returns {{issues: Array, counts: Object, total: number}}
 */
export function auditWords(words) {
  const issues = [];
  const seen = new Map();
  const list = Array.isArray(words) ? words : [];
  const push = (w, field, code, detail) => issues.push({
    term: w.term, unit: w.unit || '', field, code, detail: detail || '',
  });

  for (const raw of list) {
    const w = normalizeRow(raw);
    if (!w.term) { push(w, 'term', 'empty-term'); continue; }
    if (!isPureTerm(w.term)) push(w, 'term', 'impure-term', w.term);
    if (w.term.length > 24) push(w, 'term', 'long-term', String(w.term.length));
    if (!w.meaning) push(w, 'meaning', 'empty-meaning');
    if (w.meaning && IPA_RE.test(w.meaning)) push(w, 'meaning', 'ipa-in-meaning', w.meaning.slice(0, 40));
    if (!w.phonetic) push(w, 'phonetic', 'missing-phonetic');
    else if (!isPlausiblePhonetic(w.phonetic)) push(w, 'phonetic', 'bad-phonetic', w.phonetic);
    if (w.pos && !POS_SET.has(w.pos.replace(/\.$/, '').toLowerCase())) {
      push(w, 'pos', 'bad-pos', w.pos);
    }
    const key = termKey(w.term);
    if (seen.has(key)) push(w, 'term', 'duplicate', '与 ' + seen.get(key).term + ' 重复');
    else seen.set(key, w);
  }

  const counts = {};
  for (const it of issues) counts[it.code] = (counts[it.code] || 0) + 1;
  return { issues, counts, total: list.length };
}

/** 只报“结构上确定有问题”的项（release 卡口用） */
export const HARD_CODES = new Set([
  'empty-term', 'impure-term', 'empty-meaning', 'missing-phonetic',
  'bad-phonetic', 'bad-pos', 'duplicate',
]);
