// ============================================================
// ui.js —— 极小的一层 DOM 工具：创建元素、图标、提示、底部弹层
// 不用框架，是为了整个 App 不需要编译，改完代码刷新就生效。
// ============================================================

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * 创建元素
 * el('div', { className:'card' }, '文字', el('span', {}, 'x'))
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class' || k === 'className') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled' || k === 'selected') node[k] = v;
    else node.setAttribute(k, v);
  }
  append(node, children);
  return node;
}

export function append(node, children) {
  for (const child of children.flat(4)) {
    if (child === null || child === undefined || child === false || child === '') continue;
    node.appendChild(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const ICONS = {
  book: 'M4 5.5A2.5 2.5 0 0 1 6.5 3H19v15.5H6.5A2.5 2.5 0 0 0 4 21V5.5Zm0 0V21',
  cards: 'M7 7.5h10a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9.5a2 2 0 0 1 2-2Zm2-3h9a2 2 0 0 1 2 2v1',
  chart: 'M4 20V10m5 10V4m5 16v-7m5 7V8',
  gear: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm8-3.5a8 8 0 0 0-.15-1.5l2-1.55-2-3.46-2.37.95A8 8 0 0 0 15 3.9L14.7 1.5H9.3L9 3.9a8 8 0 0 0-2.48 1.54L4.15 4.5l-2 3.46 2 1.55A8 8 0 0 0 4 12c0 .51.05 1.01.15 1.5l-2 1.55 2 3.46 2.37-.95A8 8 0 0 0 9 19.1l.3 2.4h5.4l.3-2.4a8 8 0 0 0 2.48-1.54l2.37.95 2-3.46-2-1.55c.1-.49.15-.99.15-1.5Z',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5.5-1.5L21 21',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  speaker: 'M11 5 6.5 9H3v6h3.5L11 19V5Zm4.5 3.5a5 5 0 0 1 0 7M18 6a8.5 8.5 0 0 1 0 12',
  upload: 'M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16',
  download: 'M12 4v12m0 0 4.5-4.5M12 16l-4.5-4.5M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16',
  trash: 'M4 7h16M9 7V4.5h6V7m-8 0 .8 13.5h8.4L18 7M10 11v6m4-6v6',
  edit: 'M4 20h4l10-10a2.5 2.5 0 0 0-3.5-3.5L4.5 16.5 4 20Z',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z',
  sun: 'M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4',
  check: 'M5 12.5 10 17.5 19 6.5',
  flame: 'M12 22c4 0 7-2.7 7-6.5 0-4.5-4.5-6-4-11.5-3 1-6 4.5-6 8 0 1.6.6 2.7 1.4 3.4-.1-2 .8-3.6 2.1-4.6-.4 3 2.5 3.4 2.5 6.2 0 1.9-1.3 3.5-3 3.5-1.8 0-3-1.4-3-3.2',
  arrowLeft: 'M15 5l-7 7 7 7',
  refresh: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v4h-4',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  keyboard: 'M3 6.5h18v11H3v-11ZM7 10h.01M11 10h.01M15 10h.01M7 14h10',
};

export function icon(name, size = 20) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name] || ICONS.book);
  svg.appendChild(path);
  return svg;
}

// ---------------- 轻提示 ----------------
let toastTimer = null;
export function toast(msg, ms = 2000) {
  const node = document.getElementById('toast');
  if (!node) return;
  node.textContent = msg;
  node.hidden = false;
  requestAnimationFrame(() => node.classList.add('show'));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.classList.remove('show');
    setTimeout(() => { node.hidden = true; }, 250);
  }, ms);
}

// ---------------- 底部弹层 ----------------
export function openSheet({ title, body, footer, onClose }) {
  const root = document.getElementById('modal-root');
  const mask = el('div', { class: 'modal-mask' });
  const sheet = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true' });

  const close = () => {
    mask.remove();
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };

  sheet.appendChild(
    el('div', { class: 'sheet-head' },
      el('h3', { text: title || '' }),
      el('button', { class: 'icon-btn', type: 'button', onclick: close, 'aria-label': '关闭' }, icon('close', 18)),
    )
  );
  append(sheet, [body]);
  if (footer) sheet.appendChild(footer);

  mask.appendChild(sheet);
  mask.addEventListener('click', (e) => { if (e.target === mask) close(); });
  document.addEventListener('keydown', onKey);
  root.appendChild(mask);
  return { close, sheet };
}

export function confirmSheet({ title, message, okText = '确定', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const modal = openSheet({
      title,
      body: el('p', { class: 'muted', style: { margin: '0 0 4px' }, text: message }),
      footer: el('div', { class: 'sheet-actions' },
        el('button', { class: 'btn', onclick: () => { done(false); modal.close(); } }, '取消'),
        el('button', {
          class: 'btn ' + (danger ? 'danger' : 'primary'),
          onclick: () => { done(true); modal.close(); },
        }, okText),
      ),
      onClose: () => done(false),
    });
  });
}

// ---------------- 小工具 ----------------
export function pct(a, b) { return b > 0 ? Math.round((a / b) * 100) : 0; }

export function relTime(ts) {
  if (!ts) return '未学';
  const diff = Date.now() - ts;
  if (diff < 60000) return '刚刚';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  const d = Math.floor(diff / 86400000);
  if (d === 1) return '昨天';
  if (d < 30) return `${d} 天前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}
