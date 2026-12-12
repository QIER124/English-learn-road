// 全局的界面状态：当前在哪个标签页 + 词库页的筛选/分页
export const ui = {
  view: 'study',          // study | library | sentences | stats | settings
  libTab: 'base',         // base（基础词 / 内置词库） | user（自建词）
  libQuery: '',
  libStatus: 'all',
  libUnit: 'all',
  libPage: 1,
};

let renderFn = () => {};

export function bindRerender(fn) { renderFn = fn; }
export function rerender() { renderFn(); }

/** 把当前页写进地址栏，刷新后还停在这一页（?view=xxx） */
export function syncUrl(view = ui.view) {
  if (typeof location === 'undefined' || !location.replace) return;
  try {
    const url = new URL(location.href);
    url.searchParams.set('view', view);
    history.replaceState(null, '', url);
  } catch (e) { /* 某些环境（file://）不支持 */ }
}

export function go(view) {
  if (ui.view === view) return;
  ui.view = view;
  syncUrl(view);
  renderFn();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

/** 启动时从 ?view= / #view= 读初始页 */
export function readViewFromUrl() {
  if (typeof location === 'undefined') return 'study';
  const allowed = ['study', 'library', 'sentences', 'stats', 'settings'];
  try {
    const q = new URLSearchParams(location.search).get('view');
    const h = (location.hash || '').replace(/^#view=/, '');
    const v = q || h;
    if (v && allowed.includes(v)) return v;
  } catch (e) { /* ignore */ }
  return 'study';
}
