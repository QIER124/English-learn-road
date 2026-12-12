// ============================================================
// 学习页 —— 一张卡片，四个按钮
// v1.2：内容(今日任务/全部/单元/错词) + 排序(A→Z / Z→A / 乱序) 两行；
//       切换立即生效；顺序/倒序各自记进度，乱序每次从头；
//       轮回结算；打卡入口。
// ============================================================

import {
  S, answerNow, saveSettings, counts, todayStats, buildStudyQueue,
  updateCursor, clearCursor, cursorKey, settleRound, roundNumber,
  checkinToday, isCheckedInToday, reviewBuckets, todayGoal,
  advanceUnitCursor, beginRound, roundStats, evaluateCustomAchievements,
  ensureUnitSelected, updateArticle,
} from '../core/store.js';
import { checkBaseUnlocks, computeRoundScore } from '../core/achievements.js';
import { GRADES, intervalLabel } from '../core/srs.js';
import { el, icon, toast, pct, openSheet } from '../ui/dom.js';
import { rerender, go } from '../core/state.js';
import { speak, stop, hasVoice } from '../core/tts.js';

const CONTENTS = [
  { id: 'daily', label: '今日任务' },
  { id: 'all', label: '全部' },
  { id: 'unit', label: '单元' },
  { id: 'wrong', label: '错词' },
];

const ORDERS = [
  { id: 'alpha', label: '顺序 A→Z' },
  { id: 'alphaDesc', label: '倒序 Z→A' },
  { id: 'random', label: '乱序' },
];

const session = {
  key: '',
  queue: [],
  idx: 0,
  revealed: false,
  done: false,
  tally: { again: 0, hard: 0, good: 0, easy: 0 },
  started: 0,
  spoken: -1,
  seed: 0,
  round: false,
  settled: false,
};

let reviewOnly = false;
let articlesData = null;
let articlesLoading = null;
const panel = { tab: 0, showZh: false, open: false };
let hosts = null; // { root, key, head, body }

function currentMode() {
  if (reviewOnly) return 'reviewDue';
  return CONTENTS.some((x) => x.id === S.settings.mode) ? S.settings.mode : 'daily';
}

function currentOrder() {
  return ORDERS.some((x) => x.id === S.settings.order) ? S.settings.order : 'alpha';
}

function buildQueue(mode) {
  if (mode === 'reviewDue') {
    return S.words.filter((w) => w.lastAt > 0 && w.due <= Date.now()).sort((a, b) => a.due - b.due);
  }
  return buildStudyQueue(mode, Date.now(), { order: currentOrder(), round: session.round });
}

function ensureSession(mode) {
  const key = [mode, currentOrder(), session.round ? 'R' : 'N', S.settings.unit,
    S.settings.dailyNew, S.settings.dailyReview, S.settings.goalMode,
    S.settings.unitsPerDay, S.settings.unitCursor, session.seed].join('|');
  if (session.key === key) return;
  session.key = key;
  session.queue = buildQueue(mode);
  session.idx = 0;
  session.revealed = false;
  session.done = false;
  session.settled = false;
  session.tally = { again: 0, hard: 0, good: 0, easy: 0 };
  session.started = Date.now();
  session.spoken = -1;
}

function remount() {
  session.key = '';
  render(hosts && hosts.root);
}

function restart() {
  session.seed += 1;
  session.settled = false;
  remount();
}

function persist(patch) {
  saveSettings(patch).catch((e) => toast('设置保存失败：' + (e && e.message ? e.message : e)));
}

// 切换内容 / 排序：先改内存 + 立即重绘，再后台落盘
function switchContent(id) {
  if (id === S.settings.mode) { restart(); return; }
  S.settings.mode = id;
  remount();
  persist({ mode: id });
}

function switchOrder(id) {
  if (id === S.settings.order) { restart(); return; }
  S.settings.order = id;
  session.seed += 1;
  remount();
  persist({ order: id });
}

function speakWord(rate = S.settings.speechRate || 1.0) {
  const w = session.queue[session.idx];
  if (!w) return;
  if (!hasVoice()) { toast('系统里没有英文语音包，请在手机设置里下载', 2600); return; }
  speak(w.term, { rate });
}

// ------------------------------------------------------------
// 打分：先翻页，再落盘
// ------------------------------------------------------------
function grade(g) {
  const w = session.queue[session.idx];
  if (!w) return;
  const mode = currentMode();
  const r = answerNow(w.id, g, mode);
  if (!r) return;

  // 进度记忆：顺序/倒序各记各的；乱序与轮回不记
  const trackKey = (!session.round && (mode === 'daily' || mode === 'all') && currentOrder() !== 'random')
    ? cursorKey(mode, currentOrder())
    : '';
  if (trackKey) updateCursor(trackKey, w.seq);

  // 自动打卡：当天第一次答题时记一次
  if (S.settings.autoCheckin && !isCheckedInToday()) {
    const c = checkinToday();
    if (c.ok) toast('已自动打卡 ✅', 1600);
  }

  session.tally[g] += 1;
  session.idx += 1;
  session.revealed = false;

  // 成就：答一题后检查一次基础成就（本轮的新解锁会在结算时加分）
  try {
    const fresh = checkBaseUnlocks();
    if (fresh.length) toast('🏆 解锁成就：' + fresh.map((a) => a.name).join('、'), 3000);
  } catch (e) { /* ignore */ }

  if (session.idx >= session.queue.length) {
    session.done = true;
    if (trackKey) clearCursor(trackKey);
    advanceUnitCursor().catch(() => {});
  }
  if (navigator.vibrate) navigator.vibrate(6);
  paintBody();
  r.persist.catch((err) => {
    toast('保存失败：' + (err && err.message ? err.message : err), 2600);
    paintBody();
  });
}

function reveal() {
  if (session.revealed) return;
  session.revealed = true;
  paintBody();
}

function tallyTotal() {
  const t = session.tally;
  return t.again + t.hard + t.good + t.easy;
}

/** 本轮结算：分数 = 四档加权 × 正确率加成 + 成就奖励分 */
function settle() {
  if (!S.settings.roundStartedAt) {
    toast('先点「轮回」开始一轮，才能结算分数', 2600);
    return null;
  }
  const st = roundStats();
  const customResults = evaluateCustomAchievements();
  const fresh = checkBaseUnlocks();
  const sc = computeRoundScore(st, fresh, customResults);
  const rec = settleRound({
    mode: 'all',
    order: currentOrder(),
    total: st.total,
    tally: st.tally,
    durationMin: st.minutes,
    score: sc.score,
    baseScore: sc.baseScore,
    achBonus: sc.achBonus,
    unlocked: fresh.map((a) => a.id),
    customResults,
  });
  session.round = false;
  session.settled = true;
  const bonusText = sc.achBonus ? `（含成就 +${sc.achBonus}）` : '';
  toast(`第 ${(S.settings.roundCount || {})[rec.order]} 轮结算：${rec.score} 分${bonusText}`, 3200);
  paintBody();
  return rec;
}

function startRound() {
  beginRound();
  session.round = true;
  session.seed += 1;
  remount();
  toast(`第 ${roundNumber(currentOrder()) + 1} 轮开始（全部单词）`, 2200);
}

// ------------------------------------------------------------
// 文章
// ------------------------------------------------------------
async function loadArticles() {
  if (articlesData) return articlesData;
  if (articlesLoading) return articlesLoading;
  articlesLoading = fetch('./data/articles.json')
    .then((r) => (r.ok ? r.json() : { articles: {} }))
    .then((j) => { articlesData = j && j.articles ? j : { articles: {} }; return articlesData; })
    .catch(() => { articlesData = { articles: {} }; return articlesData; });
  return articlesLoading;
}

function articlesFor(unit) {
  const builtin = (articlesData && articlesData.articles && articlesData.articles[unit]) || [];
  const mine = S.articles.filter((a) => a.unit === unit);
  return [...(Array.isArray(builtin) ? builtin : []), ...mine];
}

function renderArticleText(text, unitWords) {
  const re = /[A-Za-z][A-Za-z'-]*/g;
  const frag = el('span');
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
    const word = m[0];
    const lower = word.toLowerCase();
    if (unitWords.has(lower)) {
      frag.appendChild(el('mark', {
        class: 'hl', text: word,
        onclick: (e) => {
          e.stopPropagation();
          const rec = S.words.find((x) => x.term.toLowerCase() === lower);
          if (rec) { toast(`${rec.term}  ${rec.pos || ''} ${rec.meaning}`, 4000); speak(rec.term); }
        },
      }));
    } else {
      frag.appendChild(document.createTextNode(word));
    }
    last = m.index + word.length;
  }
  if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
  return el('div', { class: 'article-text' }, frag);
}

function openArticleEditor(art) {
  const fTitle = el('input', { class: 'input', value: art.title || '', placeholder: '标题' });
  const fTitleZh = el('input', { class: 'input', value: art.titleZh || '', placeholder: '中文标题（可空）' });
  const fEn = el('textarea', { class: 'input', rows: 6, value: art.text || '' });
  const fZh = el('textarea', { class: 'input', rows: 6, value: art.textZh || '' });
  const modal = openSheet({
    title: '编辑文章',
    body: el('div', {},
      el('div', { class: 'field' }, el('label', { text: '标题' }), fTitle),
      el('div', { class: 'field' }, el('label', { text: '中文标题' }), fTitleZh),
      el('div', { class: 'field' }, el('label', { text: '英文正文 *' }), fEn),
      el('div', { class: 'field' }, el('label', { text: '中文翻译' }), fZh),
    ),
    footer: el('div', { class: 'sheet-actions' },
      el('button', {
        class: 'btn primary', type: 'button',
        onclick: async () => {
          try {
            await updateArticle(art.id, {
              title: fTitle.value.trim(),
              titleZh: fTitleZh.value.trim(),
              text: fEn.value.trim(),
              textZh: fZh.value.trim(),
            });
            modal.close();
            toast('已保存');
            paintBody();
          } catch (err) { toast(err.message || '保存失败'); }
        },
      }, '保存'),
    ),
  });
}

function articlePanel(unit) {
  const unitWords = new Set(S.words.filter((w) => w.unit === unit).map((w) => w.term.toLowerCase()));
  const box = el('div', { class: 'card flat article-panel' });
  box.appendChild(el('div', { class: 'row between', style: { gap: '8px' } },
    el('b', { text: '📖 本单元文章' }),
    el('button', {
      class: 'btn sm', type: 'button',
      onclick: () => { panel.open = !panel.open; paintBody(); },
    }, panel.open ? '收起' : '展开'),
  ));
  if (!panel.open) return box;

  const list = articlesFor(unit);
  if (!list.length) {
    box.appendChild(el('p', { class: 'tiny muted', style: { marginTop: '8px' } },
      '本单元还没有文章。可以自己导入，或用 tools/generate-articles.mjs 生成。'));
    return box;
  }
  const tabIdx = Math.min(panel.tab, list.length - 1);
  const art = list[tabIdx];
  const tabs = el('div', { class: 'seg', style: { marginTop: '8px' } });
  list.forEach((a, i) => {
    tabs.appendChild(el('button', {
      type: 'button', 'aria-pressed': String(i === tabIdx),
      onclick: () => { panel.tab = i; paintBody(); },
    }, a.source === 'user' ? '我导入的' : `文章 ${i + 1}`));
  });
  box.appendChild(tabs);
  box.appendChild(el('div', { style: { marginTop: '8px', fontWeight: '600' }, text: art.title || '' }));
  if (art.titleZh) box.appendChild(el('div', { class: 'tiny muted', text: art.titleZh }));
  box.appendChild(el('div', { class: 'row', style: { gap: '6px', marginTop: '6px', flexWrap: 'wrap' } },
    el('button', {
      class: 'btn sm', type: 'button',
      onclick: () => { panel.showZh = !panel.showZh; paintBody(); },
    }, panel.showZh ? '看英文' : '看中文'),
    el('button', {
      class: 'btn sm', type: 'button',
      onclick: () => { if (!hasVoice()) { toast('系统里没有英文语音包', 2400); return; } speak(art.text, { rate: 0.95 }); },
    }, '朗读全文'),
    ...(art.source === 'user' ? [
      el('button', { class: 'btn sm', type: 'button', onclick: () => openArticleEditor(art) }, '编辑'),
      el('button', {
        class: 'btn sm danger', type: 'button',
        onclick: async () => {
          const m = await import('../core/store.js');
          await m.removeArticle(art.id);
          panel.tab = 0;
          toast('已删除');
          paintBody();
        },
      }, '删除'),
    ] : []),
  ));
  box.appendChild(panel.showZh
    ? el('div', { class: 'article-text zh' }, art.textZh || '（暂无翻译）')
    : renderArticleText(art.text, unitWords));
  return box;
}

// ------------------------------------------------------------
// 骨架
// ------------------------------------------------------------
function buildSkeleton(root) {
  root.replaceChildren();
  const head = el('div', { class: 'study-head' });
  const body = el('div', { class: 'study-body' });
  root.appendChild(head);
  root.appendChild(body);
  hosts = { root, key: session.key, head, body };
}

function segRow(items, active, onPick) {
  const seg = el('div', { class: 'seg', role: 'group' });
  for (const it of items) {
    seg.appendChild(el('button', {
      type: 'button',
      'aria-pressed': String(it.id === active),
      onclick: () => onPick(it.id),
    }, it.label));
  }
  return seg;
}

function paintHeader() {
  const head = hosts.head;
  head.replaceChildren();
  const mode = currentMode();
  const order = currentOrder();

  if (reviewOnly) {
    head.appendChild(el('div', { class: 'row between card flat', style: { padding: '10px 12px' } },
      el('span', { text: '📚 只复习到期词' }),
      el('button', {
        class: 'btn sm', type: 'button',
        onclick: () => { reviewOnly = false; remount(); },
      }, '退出'),
    ));
    return;
  }

  head.appendChild(segRow(CONTENTS, mode, switchContent));

  const rowB = el('div', { class: 'row', style: { gap: '6px', marginTop: '8px', flexWrap: 'wrap' } });
  const orderSeg = segRow(ORDERS, order, switchOrder);
  orderSeg.style.flex = '1';
  orderSeg.style.minWidth = '150px';
  rowB.appendChild(orderSeg);
  rowB.appendChild(el('button', {
    class: 'btn sm', type: 'button', title: '全部单词从头再背一轮',
    onclick: () => startRound(),
  }, `轮回${roundNumber(order) ? ` · 第${roundNumber(order)}轮` : ''}`));
  rowB.appendChild(el('button', {
    class: 'btn sm', type: 'button',
    onclick: () => {
      const r = checkinToday();
      toast(r.ok ? `已打卡 ✅ 昨天：新词 ${r.rec.prevNew} · 复习 ${r.rec.prevReview} · 合计 ${r.rec.prevTotal}` : '今天已经打过卡了', 3000);
      paintHeader();
    },
  }, isCheckedInToday() ? '已打卡' : '打卡'));
  head.appendChild(rowB);

  if (mode === 'unit') {
    head.appendChild(el('div', { class: 'row', style: { marginTop: '8px' } },
      el('span', { class: 'tiny muted', text: '单元' }),
      (() => {
        const sel = el('select', {
          class: 'input', style: { flex: '1', padding: '8px 10px' },
          onchange: (e) => { S.settings.unit = e.target.value; session.seed += 1; remount(); persist({ unit: e.target.value }); },
        });
        const curUnit = ensureUnitSelected();
        for (const u of S.units) {
          const total = S.words.filter((w) => w.unit === u).length;
          sel.appendChild(el('option', { value: u, selected: curUnit === u }, `${u} · ${total} 词`));
        }
        return sel;
      })(),
    ));
    head.appendChild(el('p', { class: 'tiny muted', style: { margin: '6px 2px 0' }, text: '单元内固定按原始顺序，不受排序影响，也不记进度。' }));
  }
}

// ------------------------------------------------------------
// 正文
// ------------------------------------------------------------
function reminderCard() {
  const b = reviewBuckets();
  if (b.due === 0 && b.soon === 0 && b.laterToday === 0) return null;
  const parts = [];
  if (b.due) parts.push(`已到期 ${b.due} 词`);
  if (b.soon) parts.push(`5 分钟内 ${b.soon}`);
  if (b.laterToday) parts.push(`今天晚些 ${b.laterToday}`);
  return el('div', { class: 'card flat remind' },
    el('div', { class: 'row between', style: { gap: '8px' } },
      el('div', {},
        el('div', { text: '🔔 该复习了' }),
        el('div', { class: 'tiny muted', text: parts.join(' · ') + '（艾宾浩斯间隔）' }),
      ),
      b.due > 0 ? el('button', {
        class: 'btn primary sm', type: 'button',
        onclick: () => { reviewOnly = true; remount(); },
      }, '开始复习') : null,
    ),
  );
}

function paintBody() {
  const body = hosts.body;
  body.replaceChildren();
  const mode = currentMode();
  const goal = todayGoal();
  const rem = reminderCard();
  if (rem) body.appendChild(rem);

  if (session.done) {
    body.appendChild(finishCard(mode));
    return;
  }
  if (!session.queue.length) {
    body.appendChild(emptyCard(mode));
    return;
  }

  const w = session.queue[session.idx];
  const total = session.queue.length;
  const pos = session.idx + 1;

  body.appendChild(el('div', { class: 'progress-line' },
    el('span', { class: 'mono', text: `${pos} / ${total}` }),
    el('div', { class: 'progress-track' }, el('i', { style: { width: `${pct(session.idx, total)}%` } })),
    el('span', { text: session.round ? `轮回 · ${goal.label}` : goal.label }),
  ));

  if (mode === 'unit' && w.unit && S.settings.unit !== 'all') {
    if (!articlesData) loadArticles().then(() => { if (hosts) paintBody(); }).catch(() => {});
    body.appendChild(articlePanel(w.unit));
  }

  const card = el('div', { class: 'word-card' });
  const main = el('div', { class: 'word-main' });
  main.appendChild(el('div', { class: 'word-term', text: w.term, onclick: () => speakWord(1.0) }));
  if (S.settings.showPhonetic && w.phonetic) {
    main.appendChild(el('div', { class: 'word-phonetic', text: `/${w.phonetic}/` }));
  }
  main.appendChild(el('div', { class: 'word-tags' },
    w.unit ? el('span', { class: 'chip', text: w.unit }) : null,
    w.status === 'new' ? el('span', { class: 'chip new', text: '新词' }) : null,
    w.lapses > 0 ? el('span', { class: 'chip learning', text: `遗忘 ${w.lapses} 次` }) : null,
  ));
  main.appendChild(el('div', { class: 'speak-row' },
    el('button', { class: 'speak-btn', type: 'button', onclick: (e) => { e.stopPropagation(); speakWord(1.0); } },
      icon('speaker', 15), ' 发音'),
    el('button', { class: 'speak-btn', type: 'button', onclick: (e) => { e.stopPropagation(); speakWord(0.7); } },
      icon('speaker', 15), ' 慢速'),
  ));
  card.appendChild(main);

  if (!session.revealed) {
    card.appendChild(el('button', {
      class: 'reveal-hint', type: 'button', style: { width: '100%' },
      onclick: reveal,
    }, '轻点显示释义　·　空格键也可以'));
  } else {
    const ans = el('div', { class: 'answer' });
    ans.appendChild(el('div', { class: 'meaning' },
      w.pos ? el('span', { class: 'pos', text: w.pos }) : null,
      w.meaning,
    ));
    if (w.example) {
      ans.appendChild(el('div', { class: 'example' },
        el('div', { class: 'en', text: w.example }),
        w.exampleZh ? el('div', { class: 'zh', text: w.exampleZh }) : null,
      ));
    }
    if (w.note) ans.appendChild(el('div', { class: 'note', text: '注：' + w.note }));
    if (w.tags && w.tags.length) {
      ans.appendChild(el('div', { class: 'row', style: { flexWrap: 'wrap', gap: '5px' } },
        ...w.tags.map((t) => el('span', { class: 'chip', text: '#' + t }))));
    }
    card.appendChild(ans);
  }
  body.appendChild(card);

  if (session.revealed) {
    const bar = el('div', { class: 'grade-bar' });
    for (const [g, meta] of Object.entries(GRADES)) {
      bar.appendChild(el('button', {
        class: 'grade', type: 'button', dataset: { g }, onclick: () => grade(g),
      },
        el('span', { text: meta.label }),
        el('small', { text: intervalLabel(w, g) }),
        el('kbd', { text: meta.key }),
      ));
    }
    body.appendChild(bar);
  } else {
    body.appendChild(el('div', { class: 'session-live' },
      el('span', { text: `本轮已答 ${session.idx} 词` }),
      el('span', { text: '·' }),
      el('span', { text: '先回想，再看答案' }),
    ));
  }

  if (S.settings.autoSpeak && session.spoken !== session.idx) {
    session.spoken = session.idx;
    speakWord(S.settings.speechRate || 1.0);
  }
}

function finishCard(mode) {
  const t = session.tally;
  const total = tallyTotal();
  const minutes = Math.max(1, Math.round((Date.now() - session.started) / 60000));
  const good = t.good + t.easy;
  const goal = todayGoal();
  const inRound = !!S.settings.roundStartedAt;
  const st = inRound ? roundStats() : null;

  const actions = el('div', { class: 'sheet-actions' });
  if (inRound) {
    actions.appendChild(el('button', {
      class: 'btn primary', type: 'button',
      onclick: () => { if (!session.settled) settle(); startRound(); },
    }, '结算 + 轮回重背'));
    actions.appendChild(el('button', {
      class: 'btn', type: 'button',
      onclick: () => settle(),
    }, session.settled ? '已结算' : '结算本轮'));
  } else {
    actions.appendChild(el('button', { class: 'btn', type: 'button', onclick: restart }, '再来一轮'));
    actions.appendChild(el('button', {
      class: 'btn primary', type: 'button',
      onclick: () => startRound(),
    }, '开始轮回'));
  }

  return el('div', { class: 'card finish' },
    el('div', { class: 'big', text: inRound ? '🔄' : '🎉' }),
    el('h3', { text: inRound ? `第 ${roundNumber(currentOrder()) + 1} 轮进行中` : '这一轮完成了' }),
    el('p', { class: 'muted tiny', text: `共 ${total} 词 · 用时约 ${minutes} 分钟 · 记住 ${pct(good, total)}% · ${goal.label}` }),
    st ? el('p', { class: 'tiny muted', text: `本轮累计：${st.total} 题 · 记住率 ${st.accuracy}% · 用时 ${st.minutes} 分钟` }) : null,
    el('div', { class: 'row', style: { justifyContent: 'center', gap: '16px', margin: '14px 0 4px', flexWrap: 'wrap' } },
      statPill('忘记', t.again, 'var(--danger)'),
      statPill('模糊', t.hard, 'var(--warn)'),
      statPill('记得', t.good, 'var(--accent)'),
      statPill('简单', t.easy, 'var(--ok)'),
    ),
    session.settled ? el('p', { class: 'tiny muted', text: '本轮已结算（分数可在统计页看到）' }) : null,
    actions,
    el('div', { class: 'row', style: { justifyContent: 'center', marginTop: '10px' } },
      el('button', { class: 'btn sm', onclick: () => go('stats') }, '看统计'),
    ),
  );
}

function statPill(label, value, color) {
  return el('div', { style: { textAlign: 'center' } },
    el('div', { style: { fontSize: '20px', fontWeight: '700', color } }, String(value)),
    el('div', { class: 'tiny muted', text: label }),
  );
}

function emptyCard(mode) {
  const c = counts();
  const ts = todayStats();
  const goal = todayGoal();
  const map = {
    daily: {
      big: c.due > 0 ? '📚' : '✅',
      title: c.due > 0 ? `还有 ${c.due} 个词等着复习` : '今天的任务已完成',
      desc: c.due > 0
        ? '它们还没到复习时间，稍后再来。也可以切到「全部」随便过一遍。'
        : `今日已学 ${ts.reviewed} 词（${goal.label}）。明天再来吧，记忆需要间隔。`,
    },
    reviewDue: { big: '✅', title: '没有到期的词', desc: '记忆节奏还没到，明天再来。' },
    all: { big: '📖', title: '没有可学的词', desc: '词库是空的，去「词库」导入单词，或先载入内置词库。' },
    unit: { big: '🗂', title: '这个单元没有单词', desc: '换一个单元，或者在「词库」里导入带单元列的词表。' },
    wrong: { big: '🌱', title: '还没有错词', desc: '答「忘记」的词会进到这里，方便集中攻克。' },
  }[mode] || { big: '📖', title: '没有可学的词', desc: '去词库导入单词吧。' };
  return el('div', { class: 'card empty' },
    el('span', { class: 'big', text: map.big }),
    el('div', { style: { fontSize: '15px', color: 'var(--text)', fontWeight: '600', marginBottom: '6px' }, text: map.title }),
    el('div', { text: map.desc }),
    el('div', { style: { marginTop: '16px' } },
      el('button', { class: 'btn sm', onclick: () => go('library') }, '去词库看看'),
    ),
  );
}

// ------------------------------------------------------------
// 对外
// ------------------------------------------------------------
export function render(root) {
  if (!root) return;
  session.round = !!S.settings.roundStartedAt;
  const mode = currentMode();
  if (mode === 'unit') ensureUnitSelected();
  ensureSession(mode);
  if (!hosts || hosts.root !== root || hosts.key !== session.key) buildSkeleton(root);
  hosts.key = session.key;
  paintHeader();
  paintBody();
}

export function handleKey(e) {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (session.done || !session.queue.length) return;
  if (e.code === 'Space' || e.key === 'Enter') {
    e.preventDefault();
    if (!session.revealed) reveal();
    return;
  }
  const map = { 1: 'again', 2: 'hard', 3: 'good', 4: 'easy' };
  if (map[e.key] && session.revealed) {
    e.preventDefault();
    grade(map[e.key]);
  }
}

export { stop, rerender };
