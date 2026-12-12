// 全局的界面状态：当前在哪个标签页
export const ui = {
  view: 'study',          // study | library | stats | settings
  libQuery: '',
  libStatus: 'all',
  libUnit: 'all',
};

let renderFn = () => {};

export function bindRerender(fn) { renderFn = fn; }
export function rerender() { renderFn(); }

export function go(view) {
  if (ui.view === view) return;
  ui.view = view;
  renderFn();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}
