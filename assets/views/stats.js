// ============================================================
// 统计页 —— 学习状态可视化
// ============================================================

import { S, todayStats, counts, streak, dailyCounts, forecast, unitProgress,
  isCheckedInToday, checkinToday, checkinStreak, lastRound } from '../core/store.js';
import { el, icon, pct, toast } from '../ui/dom.js';
import { rerender } from '../core/state.js';
import { dayKey, DAY } from '../core/srs.js';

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

  // ---- 打卡 ----
  const checkins = S.settings.checkins || [];
  const checkedToday = isCheckedInToday();
  const checkinDays = new Set(checkins.map((c) => c.date));
  const dots = el('div', { class: 'checkin-dots' });
  for (let i = 13; i >= 0; i -= 1) {
    const ts = Date.now() - i * DAY;
    dots.appendChild(el('span', {
      class: 'dot' + (checkinDays.has(dayKey(ts)) ? ' on' : ''),
      title: dayKey(ts),
    }));
  }
  const recent = checkins.slice(-5).reverse();
  const checkinCard = el('div', { class: 'card' },
    el('div', { class: 'row between', style: { gap: '8px' } },
      el('div', {},
        el('div', { style: { fontWeight: '600' }, text: checkedToday ? '今天已打卡 ✅' : '今天还没打卡' }),
        el('div', { class: 'tiny muted', text: `累计 ${checkins.length} 天 · 连续 ${checkinStreak()} 天` }),
      ),
      checkedToday ? null : el('button', {
        class: 'btn primary sm', type: 'button',
        onclick: () => {
          const r = checkinToday();
          if (r.ok) toast(`已打卡：昨天新词 ${r.rec.prevNew} · 复习 ${r.rec.prevReview} · 合计 ${r.rec.prevTotal}`, 3200);
          else toast('今天已经打过卡了', 2200);
          rerender();
        },
      }, '打卡'),
    ),
    dots,
    recent.length
      ? el('div', { style: { marginTop: '10px' } },
        el('div', { class: 'tiny muted', text: '最近打卡（打卡时统计的"前一天"数据）' }),
        ...recent.map((c) => el('div', { class: 'tiny', style: { marginTop: '4px' } },
          `${c.date} · 新词 ${c.prevNew} · 复习 ${c.prevReview} · 合计 ${c.prevTotal}`)),
      )
      : el('p', { class: 'tiny muted', style: { margin: '10px 0 0' }, text: '还没打过卡。每天学完点一下「打卡」，会记录前一天背了多少。' }),
  );
  root.appendChild(checkinCard);

  // ---- 最近一轮结算 ----
  const lr = lastRound();
  if (lr) {
    root.appendChild(el('div', { class: 'card flat' },
      el('div', { class: 'row between', style: { gap: '8px' } },
        el('b', { text: '最近一轮结算' }),
        el('span', { class: 'chip', text: lr.date }),
      ),
      el('div', { class: 'tiny muted', style: { marginTop: '6px' } },
        `${lr.order === 'alpha' ? '顺序' : lr.order === 'alphaDesc' ? '倒序' : '乱序'} · ${lr.total} 词 · 用时约 ${lr.durationMin} 分钟 · 记住 ${pct((lr.tally.good || 0) + (lr.tally.easy || 0), lr.total)}%`),
    ));
  }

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
