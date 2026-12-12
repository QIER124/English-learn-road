// ============================================================
// app.js —— 入口：启动、页面骨架、底部标签栏、键盘快捷键
// ============================================================

import {
  S, init, todayStats, counts, streak, saveSettings, migrateUnitGrouping, reviewBuckets, flushSettings,
} from './core/store.js';
import { dayKey } from './core/srs.js';
import { applyTheme, onSystemThemeChange } from './core/theme.js';
import { bindRerender, ui, go } from './core/state.js';
import { el, icon, toast } from './ui/dom.js';
import { loadBank, loadBankMapping, loadBankTermSet, BANK_GROUPING } from './core/bank.js';
import { checkBaseUnlocks } from './core/achievements.js';
import { waitVoices } from './core/tts.js';

import * as study from './views/study.js';
import * as library from './views/library.js';
import * as sentences from './views/sentences.js';
import * as stats from './views/stats.js';
import * as settings from './views/settings.js';

const VIEWS = { study, library, sentences, stats, settings };

const TABS = [
  { id: 'study', label: '学习', icon: 'cards' },
  { id: 'library', label: '词库', icon: 'book' },
  { id: 'sentences', label: '好句', icon: 'list' },
  { id: 'stats', label: '统计', icon: 'chart' },
  { id: 'settings', label: '我的', icon: 'gear' },
];

function topbar() {
  const ts = todayStats();
  const c = counts();
  const days = streak();
  const sub = c.total
    ? `今日 ${ts.reviewed} 词 · 待复习 ${c.due} · 连续 ${days} 天`
    : '还没有单词，先去词库导入';

  const themeBtn = el('button', {
    class: 'icon-btn', type: 'button', 'aria-label': '切换主题',
    onclick: () => {
      const dark = document.documentElement.dataset.theme === 'dark';
      saveSettings({ theme: dark ? 'light' : 'dark' });
    },
  }, icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 18));

  return el('header', { class: 'topbar' },
    el('div', { class: 'brand' },
      el('div', { class: 'brand-logo', text: '词' }),
      el('div', { class: 'grow' },
        el('h1', { text: '词途' }),
        el('p', { class: 'sub', text: sub }),
      ),
    ),
    themeBtn,
  );
}

function tabbar() {
  const nav = el('nav', { class: 'tabbar', role: 'tablist' });
  for (const t of TABS) {
    nav.appendChild(el('button', {
      class: 'tab', type: 'button', role: 'tab',
      'aria-current': ui.view === t.id ? 'page' : 'false',
      onclick: () => go(t.id),
    }, icon(t.icon, 22), el('span', { text: t.label })));
  }
  return nav;
}

function renderAll() {
  applyTheme(S.settings.theme);
  const app = document.getElementById('app');
  app.replaceChildren();
  app.appendChild(topbar());
  const main = el('main', { id: 'main' });
  app.appendChild(main);
  app.appendChild(tabbar());

  const view = VIEWS[ui.view] || study;
  try {
    view.render(main);
  } catch (err) {
    console.error(err);
    main.appendChild(el('div', { class: 'card empty' },
      el('span', { class: 'big', text: '⚠️' }),
      el('div', { text: '这个页面出错了' }),
      el('div', { class: 'tiny', text: String(err && err.message || err) }),
    ));
  }
}

/** 到点且今天还没学时弹一条本地通知（纯静态站，只在 App 打开/回到前台时判断） */
function maybeNotify() {
  const s = S.settings;
  if (!s.notifyEnabled) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const today = dayKey(Date.now());
  if (s.lastNotifiedDay === today) return;
  const [h, m] = String(s.notifyAt || '20:30').split(':').map(Number);
  const now = new Date();
  if (now.getHours() * 60 + now.getMinutes() < (h || 20) * 60 + (m || 30)) return;
  const ts = todayStats();
  if (ts.reviewed > 0) return;
  const b = reviewBuckets();
  const total = b.due + b.soon + b.laterToday;
  if (!total) return;
  try {
    new Notification('词途 · 该复习了', {
      body: `今天还有 ${total} 个词到期（已到期 ${b.due}）`,
      icon: './icons/icon-192.png',
      tag: 'citu-review',
    });
    saveSettings({ lastNotifiedDay: today });
  } catch (e) { /* 有些环境不支持构造通知 */ }
}

async function boot() {
  await init();
  // 预加载内置词表，用于判断「基础词不可改」
  loadBankTermSet().catch(() => {});

  // 语音列表异步加载：先预热，点发音时才不会"没声音"
  waitVoices().catch(() => {});

  // 第一次打开：自动载入内置词库（可随时在设置里清空）
  if (!S.words.length) {
    try {
      const n = await loadBank('replace');
      await saveSettings({ unitGrouping: BANK_GROUPING });
      if (n) setTimeout(() => toast(`已载入内置词库 ${n} 词`, 2800), 400);
      localStorage.setItem('citu.seeded', String(Date.now()));
    } catch (e) {
      console.warn('内置词库载入失败', e);
    }
  } else if (S.settings.unitGrouping !== BANK_GROUPING) {
    // 词库分组升级（89 单元 → 30 单元）：只改 unit 归属，学习进度保留
    try {
      const map = await loadBankMapping();
      const r = await migrateUnitGrouping(map, BANK_GROUPING);
      if (r.changed) setTimeout(() => toast(`单元已重新分组为 ${BANK_GROUPING === 2 ? '30' : ''} 单元版，学习进度保留`, 3200), 500);
    } catch (e) {
      console.warn('单元分组迁移失败', e);
    }
  }

  bindRerender(renderAll);
  onSystemThemeChange(() => applyTheme(S.settings.theme));
  renderAll();

  // 启动时检查一次成就
  try {
    const fresh = checkBaseUnlocks();
    if (fresh.length) setTimeout(() => toast('🏆 解锁成就：' + fresh.map((a) => a.name).join('、'), 3200), 800);
  } catch (e) { /* ignore */ }

  document.addEventListener('keydown', (e) => {
    if (document.querySelector('.modal-mask')) return;
    if (ui.view === 'study') study.handleKey(e);
  });

  // 回到前台时再判断一次提醒
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      maybeNotify();
      if (ui.view === 'study') renderAll();
    } else {
      flushSettings();
    }
  });
  window.addEventListener('pagehide', () => { flushSettings(); });
  setTimeout(maybeNotify, 1500);

  // 注册 Service Worker（离线可用）
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW 注册失败', e));
  }
}

boot().catch((err) => {
  console.error(err);
  const app = document.getElementById('app');
  app.replaceChildren(el('div', { class: 'boot' },
    el('div', { class: 'boot-logo', text: '词' }),
    el('div', { class: 'boot-text', text: '打开失败：' + (err && err.message || err) }),
    el('button', {
      class: 'btn sm', style: { marginTop: '10px' },
      onclick: () => location.reload(),
    }, '重试'),
  ));
});
