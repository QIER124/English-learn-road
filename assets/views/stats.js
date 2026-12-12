// ============================================================
// 统计页 —— 学习状态可视化
// ============================================================

import { S, todayStats, counts, streak, dailyCounts, forecast, unitProgress } from '../core/store.js';
import { el, icon, pct } from '../ui/dom.js';

function statCard(key, value, unit, accent) {
  return el('div', { class: 'stat' },
    el('div', { class: 'k', text: key }),
    el('div', { class: 'v', style: accent ? { color: accent } : null },
      String(value), unit ? el('small', { text: unit }) : null),
  );
}

export function render(root) {
  const ts = todayStats();
  const c = counts();
  const days = streak();
  const week = dailyCounts(14);

  // ---- 顶部四张卡 ----
  root.appendChild(el('div', { class: 'stat-grid' },
    statCard('今日学习', ts.reviewed, '词'),
    statCard('今日新词', ts.newWords, '个', 'var(--accent)'),
    statCard('连续学习', days, '天', days > 0 ? 'var(--warn)' : null),
    statCard('正确率', ts.reviewed ? ts.accuracy : '—', ts.reviewed ? '%' : ''),
  ));

  // ---- 掌握情况 ----
  const total = Math.max(1, c.total);
  const parts = [
    { key: '未学', n: c.new || 0, color: '#c3cfdd' },
    { key: '学习中', n: (c.learning || 0) + (c.review || 0), color: '#e0a83a' },
    { key: '已掌握', n: c.mastered || 0, color: '#0e8a94' },
  ];
  const bar = el('div', { class: 'stack-bar' });
  for (const p of parts) {
    if (!p.n) continue;
    bar.appendChild(el('i', { style: { width: `${(p.n / total) * 100}%`, background: p.color } }));
  }
  root.appendChild(el('div', { class: 'card' },
    el('div', { class: 'row between', style: { marginBottom: '10px' } },
      el('b', { text: '词库掌握情况' }),
      el('span', { class: 'tiny muted', text: `共 ${c.total} 词 · 待复习 ${c.due}` }),
    ),
    bar,
    el('div', { class: 'legend' },
      ...parts.map((p) => el('span', {},
        el('i', { style: { background: p.color } }),
        `${p.key} ${p.n}（${pct(p.n, total)}%）`,
      )),
    ),
  ));

  // ---- 近 14 天 ----
  const max = Math.max(...week.map((d) => d.count), 1);
  const bars = el('div', { class: 'bars' });
  week.forEach((d, i) => {
    const h = Math.round((d.count / max) * 100);
    bars.appendChild(el('div', { class: 'col' },
      el('div', {
        class: 'b' + (d.count ? '' : ' zero'),
        style: { height: `${Math.max(d.count ? 4 : 2, h)}%` },
        title: `${d.key}：${d.count} 词`,
      }),
      el('span', { class: 'lbl', text: i === week.length - 1 ? '今天' : d.key.slice(5).replace('-', '/') }),
    ));
  });
  root.appendChild(el('div', { class: 'card' },
    el('div', { class: 'row between', style: { marginBottom: '4px' } },
      el('b', { text: '最近 14 天' }),
      el('span', { class: 'tiny muted', text: `共 ${week.reduce((s, d) => s + d.count, 0)} 词` }),
    ),
    bars,
  ));

  // ---- 未来复习 ----
  const fc = forecast(7);
  const fmax = Math.max(...fc.map((d) => d.count), 1);
  const fbars = el('div', { class: 'bars', style: { height: '72px' } });
  for (const d of fc) {
    fbars.appendChild(el('div', { class: 'col' },
      el('div', {
        class: 'b' + (d.count ? '' : ' zero'),
        style: { height: `${Math.max(d.count ? 4 : 2, Math.round((d.count / fmax) * 100))}%`, background: 'var(--primary)' },
        title: `${d.label}：${d.count} 词`,
      }),
      el('span', { class: 'lbl', text: d.label }),
    ));
  }
  root.appendChild(el('div', { class: 'card' },
    el('div', { class: 'row between', style: { marginBottom: '4px' } },
      el('b', { text: '未来 7 天复习量' }),
      el('span', { class: 'tiny muted', text: '按现在的记忆节奏预测' }),
    ),
    fbars,
  ));

  // ---- 单元进度 ----
  const ups = unitProgress();
  if (ups.length > 1) {
    const box = el('div', { class: 'unit-progress' });
    for (const u of ups) {
      box.appendChild(el('div', { class: 'unit-row' },
        el('span', { class: 'name', text: u.unit }),
        el('div', { class: 'progress-track' },
          el('i', { style: { width: `${pct(u.learned, u.total)}%` } })),
        el('span', { class: 'num', text: `${u.learned}/${u.total}` }),
      ));
    }
    root.appendChild(el('div', { class: 'card' },
      el('div', { class: 'row between', style: { marginBottom: '10px' } },
        el('b', { text: '各单元进度' }),
        el('span', { class: 'tiny muted', text: '进度 = 学过的词 / 总词数' }),
      ),
      box,
    ));
  }

  // ---- 空状态引导 ----
  if (!c.total) {
    root.appendChild(el('div', { class: 'card empty' },
      el('span', { class: 'big', text: '📊' }),
      el('div', { text: '还没有学习数据' }),
      el('div', { class: 'tiny', text: '去「学习」开始第一张卡片吧' }),
    ));
  }
}
