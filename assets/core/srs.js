// ============================================================
// srs.js —— 间隔重复算法（艾宾浩斯 / SM-2 的简化版）
//
// 每张卡片有一个“记忆强度”，用四个按钮回答：
//   again 忘记 → 立刻重来（5 分钟后）
//   hard  模糊 → 间隔只延长 20%
//   good  记得 → 间隔 × 当前的 ease
//   easy  简单 → 间隔 × ease × 1.3，并把 ease 调高
//
// ease 是“这张卡对我有多容易”的系数，初始 2.5，范围 1.3 ~ 2.8。
// 这样每张卡自己会找到合适的复习节奏：生词频繁出现，熟词慢慢退场。
// ============================================================

export const DAY = 86400000;
export const MIN = 60000;

export const GRADES = {
  again: { label: '忘记', hint: '重来', key: '1' },
  hard: { label: '模糊', hint: '勉强想起', key: '2' },
  good: { label: '记得', hint: '想起来了', key: '3' },
  easy: { label: '简单', hint: '太轻松', key: '4' },
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 新建一个单词记录（带默认学习参数） */
export function makeWord(input, seq = 0, now = Date.now()) {
  const term = String(input.term || '').trim();
  return {
    id: input.id || (crypto.randomUUID ? crypto.randomUUID() : `w_${now}_${Math.random().toString(36).slice(2)}`),
    term,
    phonetic: String(input.phonetic || '').trim(),
    pos: String(input.pos || '').trim(),
    meaning: String(input.meaning || '').trim(),
    example: String(input.example || '').trim(),
    exampleZh: String(input.exampleZh || '').trim(),
    unit: String(input.unit || '').trim(),
    // '' = 未知来源（老数据/恢复的备份），启动时由 migrateWordSources 判定；
    // 手动新增、粘贴、文件导入由 store 显式写 'user'，内置词库写 'bank'
    source: String(input.source || ''),
    tags: Array.isArray(input.tags) ? input.tags.filter(Boolean) : [],
    note: String(input.note || '').trim(),
    seq,
    createdAt: now,
    updatedAt: now,
    // —— 学习状态 ——
    due: 0,          // 下次应该复习的时间戳；0 表示还没学过
    interval: 0,     // 当前间隔（天）
    ease: 2.5,       // 难度系数
    reps: 0,         // 连续答对次数（连续答对越多，间隔越长）
    lapses: 0,       // 遗忘次数
    correct: 0,
    wrong: 0,
    lastAt: 0,
    lastMissReason: '',
    missReasons: {},  // 每次忘记的原因统计，如 {meaning:3, spell:1}
    status: 'new',
  };
}

/** 忘记原因（更多元的评价维度） */
export const MISS_REASONS = {
  meaning: { label: '意思忘了', hint: '不记得释义' },
  spell: { label: '拼写', hint: '拼不出来' },
  pronounce: { label: '读音', hint: '不会读 / 听不出' },
  usage: { label: '不会用', hint: '知道意思但不会造句' },
};

/**
 * 掌握度：综合「准确率 + 稳定性 + 遗忘情况 + 是否造过句」打分，0~100。
 * 不再只看「记住/没记住」这一维度。
 */
export function masteryScore(w) {
  const total = (w.correct || 0) + (w.wrong || 0);
  if (!total) return 0;
  let score = (w.correct / total) * 100;
  // 遗忘会明显拉低
  score -= (w.lapses || 0) * 12;
  // 间隔越稳定，越接近掌握
  if (w.interval >= 30) score += 8;
  else if (w.interval >= 7) score += 4;
  // 造过句且用对了，加一点
  if (w.sentUsed > 0) score += 6;
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** 根据间隔和次数推断状态标签 */
export function statusOf(w) {
  if (!w.reps && !w.lapses) return w.lastAt ? 'learning' : 'new';
  if (w.interval >= 21 && w.reps >= 4) return 'mastered';
  if (w.reps >= 2) return 'review';
  return 'learning';
}

/**
 * 核心：回答一张卡之后，算出新的学习参数
 * @returns {object} 新的字段（不改原对象）
 */
export function applyGrade(w, grade, now = Date.now()) {
  let { interval, ease, reps, lapses, correct, wrong } = w;
  reps = reps || 0;
  ease = ease || 2.5;
  lapses = lapses || 0;
  correct = correct || 0;
  wrong = wrong || 0;

  if (grade === 'again') {
    lapses += 1;
    wrong += 1;
    reps = 0;
    interval = 0;
    ease = clamp(ease - 0.2, 1.3, 2.8);
  } else if (grade === 'hard') {
    correct += 1;
    reps += 1;
    interval = interval > 0 ? Math.max(1, Math.round(interval * 1.2)) : 1;
    ease = clamp(ease - 0.05, 1.3, 2.8);
  } else if (grade === 'good') {
    correct += 1;
    reps += 1;
    interval = interval > 0 ? Math.round(interval * ease) : 1;
  } else {
    correct += 1;
    reps += 1;
    interval = interval > 0 ? Math.round(interval * ease * 1.3) : 3;
    ease = clamp(ease + 0.15, 1.3, 2.8);
  }

  interval = clamp(interval, 0, 365);
  const due = grade === 'again' ? now + 5 * MIN : now + interval * DAY;
  const next = {
    ...w,
    interval,
    ease: Math.round(ease * 100) / 100,
    reps,
    lapses,
    correct,
    wrong,
    due,
    lastAt: now,
    updatedAt: now,
  };
  next.status = statusOf(next);
  return next;
}

/** 给按钮显示的下次间隔文案，例如“3 天后” */
export function intervalLabel(w, grade) {
  const probe = applyGrade(w, grade);
  if (grade === 'again') return '5 分钟';
  if (probe.interval <= 1) return '1 天';
  if (probe.interval < 30) return `${probe.interval} 天`;
  if (probe.interval < 365) return `${Math.round(probe.interval / 30)} 个月`;
  return '1 年';
}

/** 今天 0 点的时间戳 */
export function startOfDay(ts = Date.now()) {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** 日期 key: 2026-12-10 */
export function dayKey(ts = Date.now()) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 是否今天学过 */
export const isToday = (ts) => ts > 0 && dayKey(ts) === dayKey();
