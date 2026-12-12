import assert from 'node:assert/strict';
import { parseTable, wordsToCSV, parsePasteWords, parsePasteSentences } from '../assets/core/io.js';
import { applyGrade, makeWord, DAY, startOfDay } from '../assets/core/srs.js';
import { S, DEFAULT_SETTINGS, buildStudyQueue, sortAlpha, reviewBuckets, shuffleArr, normalizeModeSettings } from '../assets/core/store.js';

let passed = 0;
function ok(name, fn) { fn(); passed += 1; console.log('PASS ' + name); }

// ---------- CSV ----------
const csv = '单词,音标,释义\r\nabandon,"ə\'bændən",放弃\r\nabnormal,,"不正常的, 变态的"';
ok('CSV 解析', () => {
  const items = parseTable(csv);
  assert.equal(items.length, 2);
  assert.equal(items[0].term, 'abandon');
  assert.equal(items[0].phonetic, "ə'bændən");
  assert.equal(items[1].meaning, '不正常的, 变态的');
});

ok('CSV 导出转义', () => {
  const line = wordsToCSV([{ term: 'a,b', meaning: '甲', phonetic: 'x', pos: '', example: '', exampleZh: '', unit: '', tags: [], note: '' }]).split('\r\n')[1];
  assert.ok(line.startsWith('"a,b"'));
});

// ---------- SRS ----------
ok('SRS 四档打分', () => {
  const w = makeWord({ term: 'test', meaning: '测试' });
  let x = applyGrade(w, 'good');
  x = applyGrade(x, 'good');
  x = applyGrade(x, 'easy');
  x = applyGrade(x, 'again');
  assert.equal(x.lapses, 1);
  assert.equal(x.reps, 0);
  assert.equal(x.status, 'learning');
});

// ---------- 粘贴：单词 ----------
ok('粘贴单词：2 列', () => {
  const items = parsePasteWords('abandon | 放弃\n# 注释\n\nabnormal | 不正常的');
  assert.equal(items.length, 2);
  assert.equal(items[0].term, 'abandon');
  assert.equal(items[0].meaning, '放弃');
});

ok('粘贴单词：3/4/5 列与 Tab', () => {
  const three = parsePasteWords("abandon | ə'bændən | 放弃");
  assert.equal(three[0].phonetic, "ə'bændən");
  assert.equal(three[0].meaning, '放弃');
  const four = parsePasteWords("abandon | ə'bændən | v. | 放弃");
  assert.equal(four[0].pos, 'v.');
  assert.equal(four[0].meaning, '放弃');
  const five = parsePasteWords("abandon | ə'bændən | v. | 放弃 | Unit 01");
  assert.equal(five[0].unit, 'Unit 01');
  const tabbed = parsePasteWords('abandon\t放弃');
  assert.equal(tabbed[0].meaning, '放弃');
});

ok('粘贴单词：缺释义的行被跳过', () => {
  const items = parsePasteWords('abandon | \n|\nlonely | 孤独的');
  assert.equal(items.length, 1);
  assert.equal(items[0].term, 'lonely');
});

// ---------- 粘贴：句子 ----------
ok('粘贴句子：英文 | 中文 | 标签', () => {
  const rows = parsePasteSentences('The early bird catches the worm. | 早起的鸟儿有虫吃 | 谚语,励志\nOnly english line\n# 注释');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].zh, '早起的鸟儿有虫吃');
  assert.deepEqual(rows[0].tags, ['谚语', '励志']);
  assert.equal(rows[1].zh, '');
});

// ---------- 排序 ----------
ok('排序：A→Z / Z→A，同首字母按 seq', () => {
  const ws = [
    makeWord({ term: 'banana', meaning: '香蕉' }, 2),
    makeWord({ term: 'apple', meaning: '苹果' }, 1),
    makeWord({ term: 'avocado', meaning: '牛油果' }, 3),
  ];
  assert.deepEqual(sortAlpha(ws, 'alpha').map((w) => w.term), ['apple', 'avocado', 'banana']);
  assert.deepEqual(sortAlpha(ws, 'alphaDesc').map((w) => w.term), ['banana', 'avocado', 'apple']);
});

ok('乱序：元素不变、顺序会变', () => {
  const src = Array.from({ length: 20 }, (_, i) => i);
  const out = shuffleArr(src);
  assert.equal(out.length, src.length);
  assert.deepEqual([...out].sort((a, b) => a - b), src);
});

// ---------- 队列 ----------
function resetState(words, settings) {
  S.words = words;
  S.byId = new Map(words.map((w) => [w.id, w]));
  S.units = [...new Set(words.map((w) => w.unit).filter(Boolean))].sort();
  S.settings = { ...DEFAULT_SETTINGS, ...settings };
}

ok('今日队列：按单词数（无到期时只给新词）', () => {
  const words = [];
  for (let i = 0; i < 10; i += 1) words.push(makeWord({ term: 'w' + i, meaning: 'm', unit: 'Unit 01' }, i + 1));
  resetState(words, { goalMode: 'words', dailyNew: 3 });
  const q = buildStudyQueue('daily');
  assert.equal(q.length, 3);
});

ok('今日队列：按单元数（只取当前单元的新词）', () => {
  const words = [];
  for (let i = 0; i < 4; i += 1) words.push(makeWord({ term: 'a' + i, meaning: 'm', unit: 'Unit 01' }, i + 1));
  for (let i = 0; i < 4; i += 1) words.push(makeWord({ term: 'b' + i, meaning: 'm', unit: 'Unit 02' }, 10 + i));
  resetState(words, { goalMode: 'units', unitsPerDay: 1, unitCursor: '' });
  const q1 = buildStudyQueue('daily');
  assert.equal(q1.length, 4);
  assert.ok(q1.every((w) => w.unit === 'Unit 01'));
  S.settings.unitCursor = 'Unit 02';
  const q2 = buildStudyQueue('daily');
  assert.equal(q2.length, 4);
  assert.ok(q2.every((w) => w.unit === 'Unit 02'));
});

ok('单元模式：内部固定按 seq', () => {
  const words = [
    makeWord({ term: 'zebra', meaning: 'm', unit: 'Unit 01' }, 3),
    makeWord({ term: 'apple', meaning: 'm', unit: 'Unit 01' }, 1),
    makeWord({ term: 'mango', meaning: 'm', unit: 'Unit 01' }, 2),
  ];
  resetState(words, { mode: 'unit', unit: 'Unit 01' });
  const q = buildStudyQueue('unit');
  assert.deepEqual(q.map((w) => w.term), ['apple', 'mango', 'zebra']);
});

// ---------- 复习分桶 ----------
ok('复习提醒分桶', () => {
  const now = Date.now();
  const mk = (due) => {
    const w = makeWord({ term: 'x' + Math.random(), meaning: 'm' });
    w.lastAt = now - DAY; w.due = due; w.reps = 1;
    return w;
  };
  resetState([mk(now - 1000), mk(now + 2 * 60000), mk(startOfDay(now) + DAY - 1000), mk(now + DAY)], {});
  const b = reviewBuckets(now);
  assert.equal(b.due, 1);
  assert.equal(b.soon, 1);
  assert.equal(b.laterToday, 1);
  assert.equal(b.tomorrow, 1);
});

// ---------- 进度记忆 / 排序 / 今日任务 ----------
import {
  updateCursor, clearCursor, cursorKey, findDuplicates, checkinToday, checkinStreak, settleRound,
} from '../assets/core/store.js';

function mkWords(terms, unit = 'Unit 01') {
  return terms.map((t, i) => makeWord({ term: t, meaning: 'm-' + t, unit }, i + 1));
}

ok('顺序模式：从游标之后继续', () => {
  const words = mkWords(['apple', 'banana', 'cherry', 'date', 'elder']);
  resetState(words, { mode: 'all', order: 'alpha' });
  S.settings.cursors = { 'all:alpha': 3 }; // cherry 的 seq
  const q = buildStudyQueue('all');
  assert.deepEqual(q.map((w) => w.term), ['date', 'elder']);
});

ok('倒序模式：自己的游标与顺序互不影响', () => {
  const words = mkWords(['apple', 'banana', 'cherry', 'date', 'elder']);
  resetState(words, { mode: 'all', order: 'alphaDesc' });
  S.settings.cursors = { 'all:alpha': 3, 'all:alphaDesc': 4 };
  const qDesc = buildStudyQueue('all');
  assert.deepEqual(qDesc.map((w) => w.term), ['cherry', 'banana', 'apple']);
  S.settings.order = 'alpha';
  const qAsc = buildStudyQueue('all');
  assert.deepEqual(qAsc.map((w) => w.term), ['date', 'elder']);
});

ok('乱序：不读也不写游标', () => {
  const words = mkWords(['apple', 'banana', 'cherry']);
  resetState(words, { mode: 'all', order: 'random' });
  S.settings.cursors = { 'all:alpha': 2 };
  const q = buildStudyQueue('all');
  assert.equal(q.length, 3);
});

ok('今日任务：新词按所选排序', () => {
  const words = mkWords(['apple', 'banana', 'cherry']);
  resetState(words, { mode: 'daily', order: 'alphaDesc', dailyNew: 3, goalMode: 'words' });
  const q = buildStudyQueue('daily');
  assert.deepEqual(q.map((w) => w.term), ['cherry', 'banana', 'apple']);
});

ok('游标写入/清理', () => {
  resetState(mkWords(['a', 'b']), {});
  updateCursor('all:alpha', 2);
  assert.equal(S.settings.cursors['all:alpha'], 2);
  clearCursor('all:alpha');
  assert.equal(S.settings.cursors['all:alpha'], undefined);
});

// ---------- 导入查重 ----------
ok('查重：已存在的单词进 duplicates', () => {
  resetState(mkWords(['apple', 'banana']), {});
  const { duplicates, fresh } = findDuplicates([{ term: 'Apple', meaning: 'x' }, { term: 'cherry', meaning: 'y' }]);
  assert.equal(duplicates.length, 1);
  assert.equal(fresh.length, 1);
  assert.equal(fresh[0].term, 'cherry');
});

// ---------- 打卡 ----------
ok('打卡：一天一次 + 前一天快照', () => {
  const words = mkWords(['a', 'b']);
  resetState(words, {});
  const yesterday = Date.now() - DAY;
  S.logs = [
    { wordId: words[0].id, grade: 'good', ts: yesterday },
    { wordId: words[1].id, grade: 'again', ts: yesterday + 1000 },
    { wordId: words[0].id, grade: 'good', ts: yesterday + 2000 },
  ];
  const r1 = checkinToday();
  assert.equal(r1.ok, true);
  assert.equal(r1.rec.prevTotal, 3);
  assert.equal(r1.rec.prevNew, 2);
  assert.equal(r1.rec.prevReview, 1);
  const r2 = checkinToday();
  assert.equal(r2.ok, false);
  assert.equal(checkinStreak(), 1);
});

// ---------- 轮回结算 ----------
ok('结算：轮次 +1 且清掉游标', () => {
  resetState(mkWords(['a', 'b']), { order: 'alpha' });
  updateCursor('all:alpha', 2);
  const rec = settleRound({ mode: 'all', order: 'alpha', total: 2, tally: { again: 0, hard: 0, good: 2, easy: 0 }, durationMin: 3 });
  assert.equal(rec.total, 2);
  assert.equal(S.settings.roundCount.alpha, 1);
  assert.equal(S.settings.cursors['all:alpha'], undefined);
  assert.equal(S.settings.rounds[0].durationMin, 3);
});

// ---------- v1.3：单元兜底 / 成就 / 分数 ----------
import { beginRound, addCustomAchievement, evaluateCustomAchievements } from '../assets/core/store.js';
import { computeBaseAchievements, computeRoundScore } from '../assets/core/achievements.js';

ok('单元模式：unit=all 时兜底到第一个单元', () => {
  const words = [
    makeWord({ term: 'a', meaning: 'm', unit: 'Unit 01' }, 1),
    makeWord({ term: 'b', meaning: 'm', unit: 'Unit 02' }, 2),
  ];
  resetState(words, { mode: 'unit', unit: 'all' });
  const q = buildStudyQueue('unit');
  assert.equal(q.length, 1);
  assert.equal(q[0].unit, 'Unit 01');
});

ok('基础成就进度（打卡/好句/文章）', () => {
  resetState(mkWords(['a']), {});
  S.settings.checkins = [{ date: '2026-12-12' }];
  S.sentences = [{ id: 's1', en: 'x' }];
  S.articles = [{ id: 'a1', text: 'y' }];
  const base = computeBaseAchievements();
  const by = Object.fromEntries(base.map((a) => [a.id, a]));
  assert.equal(by.first_checkin.rawValue, 1);
  assert.equal(by.first_checkin.unlocked, false);
  assert.equal(by.checkin_7.value, 1);
  assert.equal(by.sentences_10.rawValue, 1);
  assert.equal(by.article_1.rawValue, 1);
});

ok('轮次分数：四档加权 × 正确率加成 + 成就奖励', () => {
  const st = { total: 10, tally: { again: 1, hard: 2, good: 5, easy: 2 } };
  const sc = computeRoundScore(st, [{ name: 'x' }], [{ achieved: true }, { achieved: false }]);
  assert.equal(sc.baseScore, 97);   // (-3 + 10 + 50 + 24) × 1.2
  assert.equal(sc.achBonus, 130);   // 基础 50 + 自定义 80
  assert.equal(sc.score, 227);
});

ok('自定义成就：待生效 -> 本轮判定', () => {
  const words = mkWords(['a', 'b']);
  resetState(words, {});
  const c = addCustomAchievement({ name: '本轮答 2 题', metric: 'answered', target: 2 });
  assert.equal(c.pending, true);
  beginRound();
  const active = (S.settings.customAchievements || []).find((x) => x.id === c.id);
  assert.equal(active.pending, false);
  const now = Date.now();
  S.logs = [
    { wordId: words[0].id, grade: 'good', ts: now },
    { wordId: words[1].id, grade: 'again', ts: now + 1 },
  ];
  const results = evaluateCustomAchievements();
  assert.equal(results[0].achieved, true);
  assert.equal(results[0].value, 2);
});

ok('旧 mode 值迁移为 内容+排序', () => {
  const a = normalizeModeSettings({ mode: 'seq' });
  assert.equal(a.mode, 'all');
  assert.equal(a.order, 'alpha');
  const b = normalizeModeSettings({ mode: 'shuffle' });
  assert.equal(b.order, 'random');
});

console.log(`\nRESULT passed=${passed}`);
