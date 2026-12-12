// ============================================================
// 学习页 —— 一张卡片，四个按钮
// ============================================================

import { S, answer, saveSettings, counts, todayStats } from '../core/store.js';
import { GRADES, intervalLabel } from '../core/srs.js';
import { el, icon, toast, pct } from '../ui/dom.js';
import { rerender, go } from '../core/state.js';

const MODES = [
  { id: 'daily', label: '今日任务' },
  { id: 'seq', label: '顺序' },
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
};

const shuffle = (arr) => {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function buildQueue(mode) {
  const now = Date.now();
  const unit = S.settings.unit;
  let pool = S.words;
  if (mode === 'unit' && unit !== 'all') pool = pool.filter((w) => w.unit === unit);

  if (mode === 'daily') {
    const due = pool
      .filter((w) => w.lastAt > 0 && w.due <= now)
      .sort((a, b) => a.due - b.due)
      .slice(0, S.settings.dailyReview);
    const budget = Math.max(0, S.settings.dailyNew - counts(now).todayNew);
    const fresh = pool.filter((w) => !w.lastAt).slice(0, budget);
    return [...due, ...fresh];
  }
  if (mode === 'seq') {
    return pool.filter((w) => w.status !== 'mastered').sort((a, b) => a.seq - b.seq);
  }
  if (mode === 'shuffle') {
    return shuffle(pool.filter((w) => w.status !== 'mastered'));
  }
  if (mode === 'unit') {
    return pool.slice().sort((a, b) => a.seq - b.seq);
  }
  // wrong
  return pool
    .filter((w) => w.wrong > 0)
    .sort((a, b) => b.wrong - a.wrong || a.seq - b.seq);
}

function ensureSession(mode) {
  const key = [mode, S.settings.unit, S.settings.dailyNew, S.settings.dailyReview].join('|');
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
  rerender();
}

function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US';
    u.rate = 0.95;
    const voice = window.speechSynthesis.getVoices().find((v) => /en[-_]US/i.test(v.lang));
    if (voice) u.voice = voice;
    window.speechSynthesis.speak(u);
  } catch (e) { /* 忽略：部分浏览器不支持 */ }
}

function grade(g) {
  const w = session.queue[session.idx];
  if (!w) return;
  answer(w.id, g, S.settings.mode).then(() => {
    session.tally[g] += 1;
    session.idx += 1;
    session.revealed = false;
    if (session.idx >= session.queue.length) session.done = true;
    if (navigator.vibrate) navigator.vibrate(8);
    rerender();
  }).catch((err) => toast('保存失败：' + err.message));
}

function reveal() {
  if (!session.revealed) {
    session.revealed = true;
    rerender();
  }
}

// ------------------------------------------------------------
// 渲染
// ------------------------------------------------------------
export function render(root) {
  const mode = MODES.some((m) => m.id === S.settings.mode) ? S.settings.mode : 'daily';
  ensureSession(mode);

  const head = el('div', { class: 'study-head' });
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': '学习顺序' });
  for (const m of MODES) {
    seg.appendChild(el('button', {
      type: 'button',
      'aria-pressed': String(m.id === mode),
      onclick: () => { if (m.id !== mode) saveSettings({ mode: m.id }); },
    }, m.label));
  }
  head.appendChild(seg);

  if (mode === 'unit') {
    head.appendChild(el('div', { class: 'row' },
      el('span', { class: 'tiny muted', text: '单元' }),
      (() => {
        const sel = el('select', {
          class: 'input',
          style: { flex: '1', padding: '8px 10px' },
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
  }

  root.appendChild(head);

  if (session.done) {
    root.appendChild(finishCard(mode));
    return;
  }
  if (!session.queue.length) {
    root.appendChild(emptyCard(mode));
    return;
  }

  const w = session.queue[session.idx];
  const total = session.queue.length;
  const pos = session.idx + 1;

  // 进度
  root.appendChild(el('div', { class: 'progress-line' },
    el('span', { class: 'mono', text: `${pos} / ${total}` }),
    el('div', { class: 'progress-track' }, el('i', { style: { width: `${pct(session.idx, total)}%` } })),
    el('span', { text: `今日 ${todayStats().reviewed} 词` }),
  ));

  // 卡片
  const card = el('div', { class: 'word-card' });
  const main = el('div', { class: 'word-main' });
  main.appendChild(el('div', { class: 'word-term', text: w.term }));

  if (S.settings.showPhonetic && w.phonetic) {
    main.appendChild(el('div', { class: 'word-phonetic', text: `/${w.phonetic}/` }));
  }
  main.appendChild(el('div', { class: 'word-tags' },
    w.unit ? el('span', { class: 'chip', text: w.unit }) : null,
    w.status === 'new' ? el('span', { class: 'chip new', text: '新词' }) : null,
    w.lapses > 0 ? el('span', { class: 'chip learning', text: `遗忘 ${w.lapses} 次` }) : null,
  ));

  const speakBtn = el('button', {
    class: 'speak-btn', type: 'button', onclick: (e) => { e.stopPropagation(); speak(w.term); },
  }, icon('speaker', 15), ' 发音');
  main.appendChild(speakBtn);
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

  root.appendChild(card);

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
    root.appendChild(bar);
  } else {
    root.appendChild(el('div', { class: 'session-live' },
      el('span', { text: `本轮已答 ${session.idx} 词` }),
      el('span', { text: '·' }),
      el('span', { text: '先回想，再看答案' }),
    ));
  }

  // 自动发音
  if (S.settings.autoSpeak && session.spoken !== session.idx) {
    session.spoken = session.idx;
    speak(w.term);
  }
}

function finishCard(mode) {
  const t = session.tally;
  const total = t.again + t.hard + t.good + t.easy;
  const minutes = Math.max(1, Math.round((Date.now() - session.started) / 60000));
  const good = t.good + t.easy;
  return el('div', { class: 'card finish' },
    el('div', { class: 'big', text: '🎉' }),
    el('h3', { text: mode === 'daily' ? '今天的任务完成' : '这一轮完成了' }),
    el('p', { class: 'muted tiny', text: `共 ${total} 词 · 用时约 ${minutes} 分钟 · 记住 ${pct(good, total)}%` }),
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
  const map = {
    daily: {
      big: c.due > 0 ? '📚' : '✅',
      title: c.due > 0 ? `还有 ${c.due} 个词等着复习` : '今天的任务已完成',
      desc: c.due > 0
        ? '它们还没到复习时间，稍后再来。也可以切到「顺序」随便过一遍。'
        : `今日已学 ${ts.reviewed} 词。明天再来吧，记忆需要间隔。`,
    },
    seq: { big: '📖', title: '没有可学的词', desc: '词库是空的，去「词库」导入单词，或先载入内置词库。' },
    shuffle: { big: '🎲', title: '没有可学的词', desc: '词库是空的，先去导入单词吧。' },
    unit: { big: '🗂', title: '这个单元没有单词', desc: '换一个单元，或者在「词库」里导入带单元列的词表。' },
    wrong: { big: '🌱', title: '还没有错词', desc: '答「忘记」的词会进到这里，方便集中攻克。' },
  }[mode];
  return el('div', { class: 'card empty' },
    el('span', { class: 'big', text: map.big }),
    el('div', { style: { fontSize: '15px', color: 'var(--text)', fontWeight: '600', marginBottom: '6px' }, text: map.title }),
    el('div', { text: map.desc }),
    el('div', { style: { marginTop: '16px' } },
      el('button', { class: 'btn sm', onclick: () => go('library') }, '去词库看看'),
    ),
  );
}

// 键盘操作：空格翻面，1~4 打分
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
