// ============================================================
// achievements.js —— 成就：13 个基础成就（终身）+ 本轮分数结算
// 说明：
//   * 基础成就进度按全历史累计，解锁永久保留；
//   * 自定义成就按"本轮"计算，结算时判定，轮回开始激活；
//   * 分数 = 四档加权 × 正确率加成 + 成就奖励分。
// ============================================================

import { S, counts, checkinStreak, saveSettings } from './store.js';
import { dayKey } from './srs.js';

function uniqueLearned() {
  return new Set(S.logs.map((l) => l.wordId)).size;
}

function maxDayAnswers() {
  const map = new Map();
  for (const l of S.logs) {
    const k = dayKey(l.ts);
    map.set(k, (map.get(k) || 0) + 1);
  }
  return map.size ? Math.max(...map.values()) : 0;
}

function unitsDone() {
  const map = new Map();
  for (const w of S.words) {
    const u = w.unit || '';
    if (!u) continue;
    const row = map.get(u) || { total: 0, learned: 0 };
    row.total += 1;
    if (w.reps > 0 || w.lapses > 0) row.learned += 1;
    map.set(u, row);
  }
  let done = 0;
  for (const row of map.values()) if (row.total > 0 && row.learned >= row.total) done += 1;
  return done;
}

/** 13 个基础成就（不可改、不可删） */
export const BASE_ACHIEVEMENTS = [
  { id: 'first_checkin', name: '初次打卡', icon: '📅', desc: '完成 1 次打卡', target: 1, value: () => (S.settings.checkins || []).length },
  { id: 'checkin_7', name: '坚持一周', icon: '🗓️', desc: '累计打卡 7 次', target: 7, value: () => (S.settings.checkins || []).length },
  { id: 'checkin_30', name: '月度习惯', icon: '🏅', desc: '累计打卡 30 次', target: 30, value: () => (S.settings.checkins || []).length },
  { id: 'streak_7', name: '连续七天', icon: '🔥', desc: '连续打卡 7 天', target: 7, value: () => checkinStreak() },
  { id: 'words_100', name: '破百', icon: '📚', desc: '累计学过 100 个不同单词', target: 100, value: uniqueLearned },
  { id: 'words_500', name: '五百词', icon: '🎓', desc: '累计学过 500 个不同单词', target: 500, value: uniqueLearned },
  { id: 'master_100', name: '掌握百词', icon: '🧠', desc: '掌握 100 个单词', target: 100, value: () => counts().mastered || 0 },
  { id: 'round_1', name: '第一轮', icon: '🔄', desc: '完成 1 轮轮回结算', target: 1, value: () => (S.settings.rounds || []).length },
  { id: 'round_5', name: '轮回五次', icon: '🔁', desc: '完成 5 轮轮回结算', target: 5, value: () => (S.settings.rounds || []).length },
  { id: 'unit_done', name: '通关单元', icon: '🗂️', desc: '完整学完 1 个单元', target: 1, value: unitsDone },
  { id: 'sentences_10', name: '好句收藏家', icon: '💬', desc: '收藏 10 句好句', target: 10, value: () => S.sentences.length },
  { id: 'article_1', name: '自己写文章', icon: '📖', desc: '导入 1 篇自己的文章', target: 1, value: () => S.articles.length },
  { id: 'day_100', name: '单日百词', icon: '⚡', desc: '单日作答 100 次', target: 100, value: maxDayAnswers },
];

/** 计算基础成就进度（已解锁的保留） */
export function computeBaseAchievements() {
  const unlocked = S.settings.achievements || {};
  return BASE_ACHIEVEMENTS.map((a) => {
    const raw = Math.max(0, Number(a.value()) || 0);
    return {
      ...a,
      rawValue: raw,
      value: Math.min(raw, a.target),
      unlocked: !!unlocked[a.id],
      unlockedAt: unlocked[a.id] || 0,
    };
  });
}

/** 检查并写回新解锁的基础成就，返回新解锁列表 */
export function checkBaseUnlocks() {
  const unlocked = { ...(S.settings.achievements || {}) };
  const fresh = [];
  const now = Date.now();
  for (const a of BASE_ACHIEVEMENTS) {
    if (unlocked[a.id]) continue;
    if ((Number(a.value()) || 0) >= a.target) {
      unlocked[a.id] = now;
      fresh.push(a);
    }
  }
  if (fresh.length) {
    S.settings = { ...S.settings, achievements: unlocked };
    saveSettings({ achievements: unlocked }).catch(() => {});
  }
  return fresh;
}

/** 本轮分数：四档加权 × 正确率加成 + 成就奖励（基础 50/个，自定义 80/个） */
export function computeRoundScore(stats, newBaseUnlocks = [], customResults = []) {
  const t = stats.tally || {};
  const again = t.again || 0;
  const hard = t.hard || 0;
  const good = t.good || 0;
  const easy = t.easy || 0;
  const total = stats.total || 0;
  const base = again * -3 + hard * 5 + good * 10 + easy * 12;
  const rate = total ? (total - again) / total : 0;
  const mult = rate >= 0.9 ? 1.2 : rate >= 0.75 ? 1.1 : 1;
  const baseScore = Math.max(0, Math.round(base * mult));
  const achievedCustom = (customResults || []).filter((r) => r.achieved).length;
  const achBonus = newBaseUnlocks.length * 50 + achievedCustom * 80;
  return {
    score: baseScore + achBonus,
    baseScore,
    achBonus,
    accuracy: Math.round(rate * 100),
    newBaseCount: newBaseUnlocks.length,
    customCount: achievedCustom,
  };
}
