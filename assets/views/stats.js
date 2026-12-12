// ============================================================
// 统计页 —— 学习状态可视化
// ============================================================

import { S, todayStats, counts, streak, dailyCounts, forecast, unitProgress,
  isCheckedInToday, checkinToday, checkinStreak, lastRound,
  CUSTOM_METRICS, customProgress, addCustomAchievement, updateCustomAchievement, removeCustomAchievement } from '../core/store.js';
import { computeBaseAchievements } from '../core/achievements.js';
import { el, icon, pct, toast, openSheet, confirmSheet } from '../ui/dom.js';
import { rerender } from '../core/state.js';
import { dayKey, DAY } from '../core/srs.js';

function statCard(key, value, unit, accent) {
  return el('div', { class: 'stat' },
    el('div', { class: 'k', text: key }),
    el('div', { class: 'v', style: accent ? { color: accent } : null },
      String(value), unit ? el('small', { text: unit }) : null),
  );
}

function openCustomEditor(s) {
  const isNew = !s;
  const fName = el('input', { class: 'input', value: (s && s.name) || '', placeholder: '例如：本轮答对 100 题' });
  const fMetric = el('select', { class: 'input' });
  for (const [k, m] of Object.entries(CUSTOM_METRICS)) {
    fMetric.appendChild(el('option', { value: k, selected: (s ? s.metric : 'answered') === k }, `${m.label}（单位：${m.unit}）`));
  }
  const fTarget = el('input', { class: 'input', type: 'number', min: '1', value: String((s && s.target) || 50) });
  const modal = openSheet({
    title: isNew ? '新建自定义成就' : '编辑自定义成就',
    body: el('div', {},
      el('p', { class: 'tiny muted', text: '自定义成就在下一轮轮回开始后生效；每轮结算时判定，达成会加分并永久保留徽章。' }),
      el('div', { class: 'field' }, el('label', { text: '名称' }), fName),
      el('div', { class: 'field' }, el('label', { text: '判定口径' }), fMetric),
      el('div', { class: 'field' }, el('label', { text: '目标值' }), fTarget),
    ),
    footer: el('div', { class: 'sheet-actions' },
      el('button', {
        class: 'btn primary',
        onclick: () => {
          const payload = { name: fName.value.trim(), metric: fMetric.value, target: Number(fTarget.value) };
          if (isNew) addCustomAchievement(payload);
          else updateCustomAchievement(s.id, payload);
          modal.close();
          toast('已保存，下一轮生效', 2600);
          rerender();
        },
      }, '保存'),
    ),
  });
}

function achievementCard() {
  const base = computeBaseAchievements();
  const unlockedCount = base.filter((a) => a.unlocked).length;
  const rounds = S.settings.rounds || [];
  const best = rounds.reduce((m, r) => Math.max(m, r.score || 0), 0);
  const customs = customProgress();

  const grid = el('div', { class: 'ach-grid' });
  for (const a of base) {
    grid.appendChild(el('div', { class: 'ach' + (a.unlocked ? ' on' : '') },
      el('div', { class: 'ach-ic', text: a.icon }),
      el('div', { class: 'ach-body' },
        el('div', { class: 'ach-name', text: a.name }),
        el('div', { class: 'tiny muted', text: a.desc }),
        el('div', { class: 'ach-bar' }, el('i', { style: { width: pct(a.value, a.target) + '%' } })),
        el('div', { class: 'tiny muted', text: a.unlocked ? '已解锁 ✓' : `${a.value} / ${a.target}` }),
      ),
    ));
  }

  const customBox = el('div');
  if (customs.length) {
    for (const c of customs) {
      const status = c.pending ? '下一轮生效'
        : c.lastResult ? (c.lastResult.achieved ? '上一轮已达成 ✓' : '上一轮未达成')
          : '本轮进行中';
      customBox.appendChild(el('div', { class: 'ach-row' },
        el('div', { class: 'grow' },
          el('div', { style: { fontWeight: '600' }, text: c.name }),
          el('div', { class: 'tiny muted', text: `${c.metricLabel} · 目标 ${c.target}${c.targetUnit} · ${status}` }),
          el('div', { class: 'ach-bar', style: { marginTop: '6px' } },
            el('i', { style: { width: pct(Math.min(c.value, c.target), c.target) + '%' } })),
          el('div', { class: 'tiny muted', text: `本轮 ${c.value} / ${c.target}${c.targetUnit}` }),
        ),
        el('div', { class: 'row', style: { gap: '4px' } },
          el('button', { class: 'icon-btn', type: 'button', 'aria-label': '编辑', onclick: () => openCustomEditor(c) }, icon('edit', 15)),
          el('button', {
            class: 'icon-btn', type: 'button', 'aria-label': '删除',
            onclick: async () => {
              const ok = await confirmSheet({ title: '删除这个自定义成就？', message: c.name, okText: '删除', danger: true });
              if (!ok) return;
              removeCustomAchievement(c.id);
              rerender();
            },
          }, icon('trash', 15)),
        ),
      ));
    }
  } else {
    customBox.appendChild(el('p', { class: 'tiny muted', text: '还没有自定义成就。可以自己定一个目标，比如「本轮记住率 85%」。' }));
  }

  return el('div', { class: 'card' },
    el('div', { class: 'row between', style: { gap: '8px' } },
      el('div', {},
        el('div', { style: { fontWeight: '600' }, text: '🏆 成就' }),
        el('div', { class: 'tiny muted', text: `总积分 ${S.settings.totalScore || 0} · 最高一轮 ${best} · 基础成就 ${unlockedCount}/${base.length}` }),
      ),
      el('button', { class: 'btn sm', type: 'button', onclick: () => openCustomEditor(null) }, icon('plus', 15), '自定义'),
    ),
    grid,
    el('h2', { class: 'section', style: { marginTop: '14px' }, text: '自定义成就' }),
    customBox,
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
        `${lr.order === 'alpha' ? '顺序' : lr.order === 'alphaDesc' ? '倒序' : '乱序'} · ${lr.total} 词 · 用时约 ${lr.durationMin} 分钟 · 记住 ${pct((lr.tally.good || 0) + (lr.tally.easy || 0), lr.total)}% · ${lr.score || 0} 分`),
    ));
  }

  // ---- 成就 ----
  root.appendChild(achievementCard());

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

  // ---- 近 14 天（标签隔天显示 + 今天，避免 14 个日期挤在一起） ----
  const max = Math.max(...week.map((d) => d.count), 1);
  const bars = el('div', { class: 'bars bars-14' });
  week.forEach((d, i) => {
    const h = Math.round((d.count / max) * 100);
    const last = i === week.length - 1;
    const label = last ? '今天' : (i % 2 === 0 ? d.key.slice(8) : '');
    bars.appendChild(el('div', { class: 'col' },
      el('div', {
        class: 'b' + (d.count ? '' : ' zero'),
        style: { height: `${Math.max(d.count ? 4 : 2, h)}%` },
        title: `${d.key}：${d.count} 词`,
      }),
      el('span', { class: 'lbl', text: label }),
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
      box.appendChild(el('div', { class: 'unit-row' + (u.unit === '未分单元' ? ' pending' : '') },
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
