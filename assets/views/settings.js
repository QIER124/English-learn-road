// ============================================================
// 设置页 —— 学习参数、外观、数据管理
// ============================================================

import { S, saveSettings, resetLearningProgress, clearEverything, restoreBackup } from '../core/store.js';
import { el, icon, toast, confirmSheet, openSheet } from '../ui/dom.js';
import { rerender } from '../core/state.js';
import { backupJSON, download, stamp } from '../core/io.js';
import { loadBank } from '../core/bank.js';

const VERSION = '1.3.0';

function section(title, ...children) {
  return el('div', {},
    el('h2', { class: 'section', text: title }),
    el('div', { class: 'card', style: { marginTop: '8px' } }, ...children),
  );
}

function row(label, desc, control) {
  return el('div', { class: 'setting-row' },
    el('div', { class: 'grow' },
      el('div', { class: 'label', text: label }),
      desc ? el('div', { class: 'desc', text: desc }) : null,
    ),
    control,
  );
}

function toggle(checked, onChange) {
  const input = el('input', { type: 'checkbox', checked });
  input.addEventListener('change', () => onChange(input.checked));
  return el('label', { class: 'switch' }, input, el('span'));
}

function numberBox(value, { min = 0, max = 999, step = 5, onChange }) {
  const input = el('input', {
    class: 'input', type: 'number', value, min, max, step,
    style: { width: '84px', textAlign: 'center', padding: '8px 6px' },
  });
  input.addEventListener('change', () => {
    const v = Math.max(min, Math.min(max, Number(input.value) || min));
    input.value = v;
    onChange(v);
  });
  return input;
}

export function render(root) {
  const s = S.settings;

  // ---------- 学习 ----------
  const goalSeg = el('div', { class: 'seg' });
  for (const g of [{ id: 'words', label: '按单词数' }, { id: 'units', label: '按单元数' }]) {
    goalSeg.appendChild(el('button', {
      type: 'button', 'aria-pressed': String(s.goalMode === g.id),
      onclick: () => { saveSettings({ goalMode: g.id }); toast(g.id === 'words' ? '每天按单词数安排' : '每天按单元数安排'); rerender(); },
    }, g.label));
  }

  const goalRows = [
    el('div', { style: { padding: '4px 0 8px' } }, goalSeg),
    s.goalMode === 'units'
      ? row('每天学几个单元', '从上次学到的单元往后排，每个单元的新词一次学完', numberBox(s.unitsPerDay, {
          min: 1, max: 10, step: 1,
          onChange: (v) => { saveSettings({ unitsPerDay: v, unitCursor: '' }); toast(`每天 ${v} 个单元`); },
        }))
      : row('每日新词上限', '每天最多学几个新词，学完就只复习', numberBox(s.dailyNew, {
          min: 0, max: 200, step: 5,
          onChange: (v) => { saveSettings({ dailyNew: v }); toast(`每天新词 ${v} 个`); },
        })),
    row('每日复习上限', '防止某天积压太多复习，一次刷不完', numberBox(s.dailyReview, {
      min: 10, max: 999, step: 10,
      onChange: (v) => { saveSettings({ dailyReview: v }); toast(`每天复习上限 ${v}`); },
    })),
    row('自动发音', '卡片出现时朗读单词（需要系统语音）', toggle(s.autoSpeak, (v) => saveSettings({ autoSpeak: v }))),
    row('朗读语速', '发音按钮与自动发音都按这个速度', (() => {
      const sel = el('select', { class: 'input', style: { width: '88px', padding: '8px 6px' }, onchange: (e) => saveSettings({ speechRate: Number(e.target.value) }) });
      for (const r of [0.8, 1.0, 1.2]) sel.appendChild(el('option', { value: r, selected: Number(s.speechRate) === r }, r + '×'));
      return sel;
    })()),
    row('显示音标', '关掉后卡片更安静，只看单词', toggle(s.showPhonetic, (v) => saveSettings({ showPhonetic: v }))),
  ];

  root.appendChild(section('学习',
    row('每日目标', s.goalMode === 'units' ? '按单元：每天学完指定数量的单元' : '按单词：每天学指定数量的新词', el('span', { class: 'chip', text: s.goalMode === 'units' ? `每天 ${s.unitsPerDay} 单元` : `每天 ${s.dailyNew} 词` })),
    ...goalRows,
  ));

  // ---------- 外观 ----------
  const themeSeg = el('div', { class: 'seg' });
  for (const t of [{ id: 'auto', label: '跟随系统' }, { id: 'light', label: '浅色' }, { id: 'dark', label: '深色' }]) {
    themeSeg.appendChild(el('button', {
      type: 'button', 'aria-pressed': String(s.theme === t.id),
      onclick: () => saveSettings({ theme: t.id }),
    }, t.label));
  }
  root.appendChild(section('外观', el('div', { style: { padding: '4px 0' } },
    el('div', { class: 'desc', style: { marginBottom: '8px' }, text: '主题' }),
    themeSeg,
  )));

  // ---------- 数据 ----------
  const fileInput = el('input', { type: 'file', accept: '.json', style: { display: 'none' } });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const ok = await confirmSheet({
        title: '恢复这份备份？',
        message: `备份里有 ${(data.words || []).length} 个单词。当前数据会被完全替换，建议先导出一次当前备份。`,
        okText: '恢复', danger: true,
      });
      if (!ok) return;
      const r = await restoreBackup(data);
      toast(`已恢复 ${r.words} 词、${r.logs} 条记录`, 3000);
      rerender();
    } catch (err) {
      toast('恢复失败：' + err.message, 3000);
    } finally {
      fileInput.value = '';
    }
  });

  const dataCard = el('div', { class: 'card', style: { marginTop: '8px' } });
  const actionBtn = (label, desc, handler, danger) => el('button', {
    class: 'btn block' + (danger ? ' danger' : ''), type: 'button',
    style: {
      justifyContent: 'flex-start', textAlign: 'left', marginTop: '8px',
      padding: '12px 14px', flexDirection: 'column', alignItems: 'flex-start', gap: '2px',
    },
    onclick: handler,
  },
    el('span', { text: label, style: { fontWeight: '600', color: danger ? 'var(--danger)' : 'inherit' } }),
    el('span', { class: 'tiny muted', text: desc }),
  );

  dataCard.append(
    actionBtn('导出完整备份', '含单词与全部学习记录，换手机时用它', () => {
      download(`词途备份-${stamp()}.json`, backupJSON(), 'application/json');
      toast('已导出备份');
    }),
    actionBtn('从备份恢复', '选择之前导出的 .json 文件', () => fileInput.click()),
    actionBtn('载入内置词库', '考研核心 4500 · 已存在的词不会重复添加', async () => {
      try {
        const n = await loadBank('append');
        toast(`已载入 ${n} 个单词`, 2600);
        rerender();
      } catch (err) {
        toast('载入失败：' + err.message);
      }
    }),
    actionBtn('重启学习', '清空背诵进度、轮回次数、打卡记录（词库/好句/文章/设置保留）', async () => {
      const ok = await confirmSheet({
        title: '重启学习？',
        message: '将清空：所有单词的背诵进度、答题记录、顺序/倒序的进度位置、轮回次数与记录、打卡记录、累计分数、自定义成就的本轮结果。\n\n会保留：词库里的词（基础词与自建词）、好句、自己导入的文章、全部设置、已解锁的成就徽章。',
        okText: '重启', danger: true,
      });
      if (!ok) return;
      await resetLearningProgress();
      toast('已重启：进度、轮回、打卡已清空，词库保留', 3200);
      rerender();
    }, true),
    actionBtn('清空全部数据', '删除词库和记录，回到刚安装的样子', async () => {
      const ok = await confirmSheet({
        title: '清空全部数据？',
        message: '词库、学习进度、统计记录都会删除，且无法恢复。',
        okText: '全部清空', danger: true,
      });
      if (!ok) return;
      await clearEverything();
      toast('已清空');
      rerender();
    }, true),
  );
  // ---------- 提醒 ----------
  const notifyTime = el('input', {
    class: 'input', type: 'time', value: s.notifyAt || '20:30',
    style: { width: '110px', padding: '8px 6px' },
    onchange: (e) => { saveSettings({ notifyAt: e.target.value }); toast('提醒时间已更新'); },
  });
  root.appendChild(section('复习提醒',
    row('每日提醒', '到点且当天还没学时弹一条通知；App 完全关闭时不会响（静态站没有服务器推送）',
      toggle(s.notifyEnabled, async (v) => {
        if (v && 'Notification' in window && Notification.permission === 'default') {
          try { await Notification.requestPermission(); } catch (e) { /* ignore */ }
        }
        if (v && 'Notification' in window && Notification.permission === 'denied') {
          toast('浏览器禁止了通知，可改成页内提醒', 3000);
        }
        saveSettings({ notifyEnabled: v });
      })),
    row('提醒时间', '当天超过这个时间还没学，就提醒一次', notifyTime),
    row('自动打卡', '当天第一次答题成功时自动打卡（记录前一天背了多少）',
      toggle(s.autoCheckin, (v) => saveSettings({ autoCheckin: v }))),
  ));

  root.appendChild(el('h2', { class: 'section', text: '数据' }), dataCard, fileInput);

  // ---------- 关于 ----------
  const about = el('div', { class: 'card' },
    el('div', { class: 'row between' },
      el('b', { text: '词途' }),
      el('span', { class: 'chip', text: 'v' + VERSION }),
    ),
    el('p', { class: 'tiny muted', style: { margin: '8px 0 0' } },
      `本地优先：所有数据只存在这台设备里，不上传任何服务器。共 ${S.words.length} 词，${S.logs.length} 条作答记录。`),
    el('p', { class: 'tiny muted', style: { margin: '6px 0 0' } , text: '换设备：先在旧设备「导出完整备份」，再在新设备「从备份恢复」。'}),
  );
  const storageLine = el('p', { class: 'tiny muted', style: { margin: '6px 0 0' } });
  about.appendChild(storageLine);
  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage.estimate().then((est) => {
      const mb = ((est.usage || 0) / 1048576).toFixed(1);
      storageLine.textContent = `约占用 ${mb} MB 本地空间 · PWA 离线可用`;
    }).catch(() => {});
  }
  root.appendChild(el('h2', { class: 'section', text: '关于' }), about);

  // 键盘提示
  root.appendChild(el('p', { class: 'tiny muted', style: { textAlign: 'center', margin: '4px 0 0' } },
    '电脑上：空格翻面，1/2/3/4 分别代表 忘记/模糊/记得/简单'));
}
