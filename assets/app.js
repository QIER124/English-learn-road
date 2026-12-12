// ============================================================
// app.js —— 入口：启动、页面骨架、底部标签栏、键盘快捷键
// ============================================================

import { S, init, todayStats, counts, streak, saveSettings } from './core/store.js';
import { applyTheme, onSystemThemeChange } from './core/theme.js';
import { bindRerender, ui, go } from './core/state.js';
import { el, icon, toast } from './ui/dom.js';
import { loadBank } from './core/bank.js';

import * as study from './views/study.js';
import * as library from './views/library.js';
import * as stats from './views/stats.js';
import * as settings from './views/settings.js';

const VIEWS = { study, library, stats, settings };

const TABS = [
  { id: 'study', label: '学习', icon: 'cards' },
  { id: 'library', label: '词库', icon: 'book' },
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

async function boot() {
  await init();

  // 第一次打开：自动载入内置词库（可随时在设置里清空）
  if (!S.words.length) {
    try {
      const n = await loadBank('replace');
      if (n) setTimeout(() => toast(`已载入内置词库 ${n} 词`, 2800), 400);
      localStorage.setItem('citu.seeded', String(Date.now()));
    } catch (e) {
      console.warn('内置词库载入失败', e);
    }
  }

  bindRerender(renderAll);
  onSystemThemeChange(() => applyTheme(S.settings.theme));
  renderAll();

  // 键盘：学习页可用空格 / 1-4
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('.modal-mask')) return;
    if (ui.view === 'study') study.handleKey(e);
  });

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
