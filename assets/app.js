// ============================================================
// app.js —— 入口：启动、页面骨架、底部标签栏、键盘快捷键
// ============================================================

import {
  S, init, todayStats, counts, streak, saveSettings, migrateUnitGrouping, reviewBuckets, flushSettings,
  migrateWordSources, migrateBankRename, migrateBankRefresh,
} from './core/store.js';
import { dayKey } from './core/srs.js';
import { applyTheme, onSystemThemeChange } from './core/theme.js';
import { bindRerender, ui, go, readViewFromUrl, syncUrl } from './core/state.js';
import { el, icon, toast } from './ui/dom.js';
import {
  loadBankData, loadBank, loadBankMapping, BANK_GROUPING, BANK_VERSION, termKey, makeBankWordTest,
} from './core/bank.js';
import { APP_VERSION } from './core/version.js';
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

const TITLES = { study: '学习', library: '词库', sentences: '好句', stats: '统计', settings: '我的' };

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

  // 页面标题带上版本，方便 layout-check 与收藏夹识别
  document.title = `词途 · ${TITLES[ui.view] || '学习'} · v${APP_VERSION}`;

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

/** 把 bank.json 摊平成 termKey -> 词条 的映射 */
function bankMapFrom(data) {
  const map = new Map();
  for (const unit of data.units || []) {
    for (const w of unit.words || []) {
      if (!w || !w.t) continue;
      map.set(termKey(w.t), {
        unit: unit.name,
        phonetic: w.p || '',
        pos: w.pos || '',
        meaning: w.m || '',
      });
    }
  }
  return map;
}

/**
 * 旧数据升级（一次性）：
 *   1) 48 个截断词原地改名（按旧词库指纹，保留学习进度）
 *   2) 给没有 source 的老词判定来源（词形+释义都一致才算基础词）
 *   3) source=bank 的词按新词库刷新音标/词性/释义/单元
 */
async function migrateBankData(bankData) {
  const bankMap = bankMapFrom(bankData);
  const legacy = Array.isArray(bankData.legacy) ? bankData.legacy : [];
  let renamed = 0;
  let refreshed = 0;
  let removed = 0;

  try {
    const r = await migrateBankRename(bankMap, legacy);
    renamed = r.renamed;
    removed += r.removed;
  } catch (e) { console.warn('词库改名迁移失败', e); }

  try {
    await migrateWordSources(makeBankWordTest(bankMap));
  } catch (e) { console.warn('词源迁移失败', e); }

  try {
    const r = await migrateBankRefresh(bankMap);
    refreshed = r.refreshed;
    removed += r.removed;
  } catch (e) { console.warn('词库刷新失败', e); }

  return { renamed, refreshed, removed };
}

async function boot() {
  await init();
  // ?view= 深链：刷新/收藏都能直接落到某一页
  ui.view = readViewFromUrl();
  syncUrl(ui.view);

  // 语音列表异步加载：先预热，点发音时才不会"没声音"
  waitVoices().catch(() => {});

  let bankData = null;
  try {
    bankData = await loadBankData();
  } catch (e) {
    console.warn('内置词库读取失败', e);
  }

  if (!S.words.length) {
    // 第一次打开：载入内置词库
    if (bankData) {
      try {
        const n = await loadBank('replace');
        await saveSettings({ unitGrouping: BANK_GROUPING, bankVersion: BANK_VERSION });
        if (n) setTimeout(() => toast(`已载入内置词库 ${n} 词`, 2800), 400);
        localStorage.setItem('citu.seeded', String(Date.now()));
      } catch (e) {
        console.warn('内置词库载入失败', e);
      }
    }
  } else if (bankData) {
    // 老数据：先升级词库（改名/刷来源/刷新字段），再补新词
    if (Number(S.settings.bankVersion || 0) < BANK_VERSION) {
      try {
        const stat = await migrateBankData(bankData);
        const added = await loadBank('append');
        await saveSettings({ bankVersion: BANK_VERSION });
        const parts = [];
        if (stat.renamed) parts.push(`修正 ${stat.renamed} 个错词`);
        if (added) parts.push(`新增 ${added} 个词`);
        if (stat.removed) parts.push(`删除 ${stat.removed} 条旧记录`);
        if (parts.length) setTimeout(() => toast('词库已升级：' + parts.join('、') + '（学习进度保留）', 4200), 600);
      } catch (e) {
        console.warn('词库升级失败，下次启动重试', e);
      }
    } else {
      // 已升级过：只补词源（新装的备份恢复也可能带来没有 source 的词）
      try { await migrateWordSources(makeBankWordTest(bankMapFrom(bankData))); } catch (e) { /* ignore */ }
    }

    // 词库分组升级（89 单元 → 30 单元）：只改 unit 归属，学习进度保留
    if (S.settings.unitGrouping !== BANK_GROUPING) {
      try {
        const map = await loadBankMapping();
        const r = await migrateUnitGrouping(map, BANK_GROUPING);
        if (r.changed) setTimeout(() => toast('单元已重新分组为 30 单元版，学习进度保留', 3200), 500);
      } catch (e) {
        console.warn('单元分组迁移失败', e);
      }
    }
  }

  bindRerender(renderAll);
  onSystemThemeChange(() => applyTheme(S.settings.theme));
  renderAll();
  document.documentElement.dataset.appReady = '1';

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
