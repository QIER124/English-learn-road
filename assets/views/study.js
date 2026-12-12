// ============================================================
// 学习页 —— 一张卡片，四个按钮
// 设计要点：
//   * 打分后"先跳转、后落盘"：界面立刻翻到下一张，写库在后台，失败回滚
//   * 只重绘学习页自己的区域，不整页重建（不闪、不丢滚动位置）
//   * 单元模式：顶部可看本单元文章（内置 2 篇 + 自己导入的）
// ============================================================

import {
  S, answerNow, saveSettings, counts, todayStats, buildStudyQueue,
  reviewBuckets, todayGoal, advanceUnitCursor, shuffleArr,
} from '../core/store.js';
import { GRADES, intervalLabel } from '../core/srs.js';
import { el, icon, toast, pct } from '../ui/dom.js';
import { rerender, go } from '../core/state.js';
import { speak, stop, hasVoice } from '../core/tts.js';

const MODES = [
  { id: 'daily', label: '今日任务' },
  { id: 'seq', label: '顺序' },
  { id: 'desc', label: '倒序' },
  { id: 'shuffle', label: '乱序' },
  { id: 'unit', label: '单元' },
  { id: 'wrong', label: '错词' },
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
};

// 只复习到期词的临时模式
let reviewOnly = false;

// 文章资源（内置）
let articlesData = null;
let articlesLoading = null;
// 文章面板状态
const panel = { tab: 0, showZh: false, open: false };

// 当前挂载的节点
let hosts = null; // { root, key, head, body }

function currentMode() {
  if (reviewOnly) return 'reviewDue';
  const m = S.settings.mode;
  return MODES.some((x) => x.id === m) ? m : 'daily';
}

function buildQueue(mode) {
  if (mode === 'reviewDue') {
    return S.words
      .filter((w) => w.lastAt > 0 && w.due <= Date.now())
      .sort((a, b) => a.due - b.due);
  }
  if (mode === 'shuffle') {
    const base = S.words.filter((w) => w.status !== 'mastered');
    // 用 seed 让"每次进入乱序"都真的重洗
    const arr = shuffleArr(base);
    if (session.seed % 2 === 1) arr.reverse();
    return arr;
  }
  return buildStudyQueue(mode);
}

function ensureSession(mode) {
  const key = [mode, S.settings.unit, S.settings.dailyNew, S.settings.dailyReview,
    S.settings.goalMode, S.settings.unitsPerDay, S.settings.unitCursor, session.seed].join('|');
  if (session.key === key) return;
  session.key = key;
  session.queue = buildQueue(mode);
  session.idx = 0;
  session.revealed = false;
  session.done = false;
  session.tally = { again: 0, hard: 0, good: 0, easy: 0 };
  session.started = Date.now();
  session.spoken = -1;
}

function restart() {
  session.key = '';
  session.seed += 1;
  render(hosts && hosts.root);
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
  const r = answerNow(w.id, g, currentMode());
  if (!r) return;
  session.tally[g] += 1;
  session.idx += 1;
  session.revealed = false;
  if (session.idx >= session.queue.length) {
    session.done = true;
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
  const nodes = [];
  const re = /[A-Za-z][A-Za-z'-]*/g;
  let last = 0;
  let m;
  const frag = el('span');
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
  nodes.push(frag);
  return el('div', { class: 'article-text' }, ...nodes);
}

function articlePanel(unit) {
  const unitWords = new Set(S.words.filter((w) => w.unit === unit).map((w) => w.term.toLowerCase()));
  const box = el('div', { class: 'card flat article-panel' });
  const head = el('div', { class: 'row between', style: { gap: '8px' } },
    el('b', { text: '📖 本单元文章' }),
    el('button', {
      class: 'btn sm', type: 'button',
      onclick: () => { panel.open = !panel.open; paintBody(); },
    }, panel.open ? '收起' : '展开'),
  );
  box.appendChild(head);
  if (!panel.open) return box;

  const list = articlesFor(unit);
  if (!list.length) {
    box.appendChild(el('p', { class: 'tiny muted', style: { marginTop: '8px' } },
      '本单元还没有文章。可以用 tools/generate-articles.mjs 生成，或在「词库 → 导入 → 文章」里自己导入。'));
    return box;
  }
  const tabIdx = Math.min(panel.tab, list.length - 1);
  const art = list[tabIdx];
  const tabs = el('div', { class: 'seg', style: { marginTop: '8px' } });
  list.forEach((a, i) => {
    tabs.appendChild(el('button', {
      type: 'button', 'aria-pressed': String(i === tabIdx),
      onclick: () => { panel.tab = i; paintBody(); },
    }, a.source === 'user' ? `我导入的${list.filter((x) => x.source === 'user').length > 1 ? i + 1 : ''}` : `文章 ${i + 1}`));
  });
  box.appendChild(tabs);
  box.appendChild(el('div', { style: { marginTop: '8px', fontWeight: '600' }, text: art.title || '' }));
  if (art.titleZh) box.appendChild(el('div', { class: 'tiny muted', text: art.titleZh }));

  const actions = el('div', { class: 'row', style: { gap: '6px', marginTop: '6px', flexWrap: 'wrap' } },
    el('button', {
      class: 'btn sm', type: 'button',
      onclick: () => { panel.showZh = !panel.showZh; paintBody(); },
    }, panel.showZh ? '看英文' : '看中文'),
    el('button', {
      class: 'btn sm', type: 'button',
      onclick: () => { if (!hasVoice()) { toast('系统里没有英文语音包', 2400); return; } speak(art.text, { rate: 0.95 }); },
    }, '朗读全文'),
    art.source === 'user' ? el('button', {
      class: 'btn sm danger', type: 'button',
      onclick: async () => {
        const m = await import('../core/store.js');
        await m.removeArticle(art.id);
        panel.tab = 0;
        toast('已删除');
        paintBody();
      },
    }, '删除') : null,
  );
  box.appendChild(actions);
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

function paintHeader() {
  const head = hosts.head;
  head.replaceChildren();
  const mode = currentMode();

  if (reviewOnly) {
    head.appendChild(el('div', { class: 'row between card flat', style: { padding: '10px 12px' } },
      el('span', { text: '📚 只复习到期词' }),
      el('button', {
        class: 'btn sm', type: 'button',
        onclick: () => { reviewOnly = false; session.key = ''; render(hosts.root); },
      }, '退出'),
    ));
    return;
  }

  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': '学习模式' });
  for (const m of MODES) {
    seg.appendChild(el('button', {
      type: 'button',
      'aria-pressed': String(m.id === mode),
      onclick: () => {
        if (m.id === mode) { // 再点一次 = 重开这一轮（乱序会重洗）
          session.seed += 1;
          session.key = '';
          render(hosts.root);
          return;
        }
        saveSettings({ mode: m.id });
      },
    }, m.label));
  }
  head.appendChild(seg);

  if (mode === 'unit') {
    head.appendChild(el('div', { class: 'row', style: { marginTop: '8px' } },
      el('span', { class: 'tiny muted', text: '单元' }),
      (() => {
        const sel = el('select', {
          class: 'input', style: { flex: '1', padding: '8px 10px' },
          onchange: (e) => saveSettings({ unit: e.target.value }),
        });
        sel.appendChild(el('option', { value: 'all', selected: S.settings.unit === 'all' }, `全部单元（${S.units.length}）`));
        for (const u of S.units) {
          const total = S.words.filter((w) => w.unit === u).length;
          sel.appendChild(el('option', { value: u, selected: S.settings.unit === u }, `${u} · ${total} 词`));
        }
        return sel;
      })(),
    ));
    head.appendChild(el('p', { class: 'tiny muted', style: { margin: '6px 2px 0' }, text: '单元内按原始顺序排列，不受「顺序 / 倒序 / 乱序」影响。' }));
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
        onclick: () => { reviewOnly = true; session.key = ''; render(hosts.root); },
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
    el('span', { text: goal.label }),
  ));

  // 单元模式：先放文章面板（文章数据异步加载，只在还没加载时触发一次重绘）
  if (mode === 'unit' && w.unit && S.settings.unit !== 'all') {
    if (!articlesData) loadArticles().then(() => { if (hosts) paintBody(); }).catch(() => {});
    body.appendChild(articlePanel(w.unit));
  }

  const card = el('div', { class: 'word-card' });
  const main = el('div', { class: 'word-main' });
  main.appendChild(el('div', {
    class: 'word-term', text: w.term,
    onclick: () => speakWord(1.0),
  }));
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
        class: 'grade', type: 'button', dataset: { g },
        onclick: () => grade(g),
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
  const total = t.again + t.hard + t.good + t.easy;
  const minutes = Math.max(1, Math.round((Date.now() - session.started) / 60000));
  const good = t.good + t.easy;
  const goal = todayGoal();
  return el('div', { class: 'card finish' },
    el('div', { class: 'big', text: '🎉' }),
    el('h3', { text: mode === 'daily' || mode === 'reviewDue' ? '今天的任务完成' : '这一轮完成了' }),
    el('p', { class: 'muted tiny', text: `共 ${total} 词 · 用时约 ${minutes} 分钟 · 记住 ${pct(good, total)}% · ${goal.label}` }),
    el('div', { class: 'row', style: { justifyContent: 'center', gap: '16px', margin: '14px 0 4px', flexWrap: 'wrap' } },
      statPill('忘记', t.again, 'var(--danger)'),
      statPill('模糊', t.hard, 'var(--warn)'),
      statPill('记得', t.good, 'var(--accent)'),
      statPill('简单', t.easy, 'var(--ok)'),
    ),
    el('div', { class: 'sheet-actions' },
      el('button', { class: 'btn', onclick: restart }, '再来一轮'),
      el('button', { class: 'btn primary', onclick: () => go('stats') }, '看统计'),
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
        ? '它们还没到复习时间，稍后再来。也可以切到「顺序」随便过一遍。'
        : `今日已学 ${ts.reviewed} 词（${goal.label}）。明天再来吧，记忆需要间隔。`,
    },
    reviewDue: { big: '✅', title: '没有到期的词', desc: '记忆节奏还没到，明天再来。' },
    seq: { big: '📖', title: '没有可学的词', desc: '词库是空的，去「词库」导入单词，或先载入内置词库。' },
    desc: { big: '📖', title: '没有可学的词', desc: '词库是空的，先去导入单词吧。' },
    shuffle: { big: '🎲', title: '没有可学的词', desc: '词库是空的，先去导入单词吧。' },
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
  const mode = currentMode();
  ensureSession(mode);
  if (!hosts || hosts.root !== root || hosts.key !== session.key) buildSkeleton(root);
  hosts.key = session.key;
  paintHeader();
  paintBody();
}

// 键盘：空格翻面，1~4 打分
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

export { stop };
