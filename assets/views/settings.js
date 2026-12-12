// ============================================================
// 设置页 —— 学习参数、外观、数据管理
// ============================================================

import { S, saveSettings, resetProgress, clearEverything, restoreBackup } from '../core/store.js';
import { el, icon, toast, confirmSheet, openSheet } from '../ui/dom.js';
import { rerender } from '../core/state.js';
import { backupJSON, download, stamp } from '../core/io.js';
import { loadBank } from '../core/bank.js';

const VERSION = '1.0.0';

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
  root.appendChild(section('学习',
    row('每日新词上限', '每天最多学几个新词，学完就只复习', numberBox(s.dailyNew, {
      min: 0, max: 200, step: 5,
      onChange: (v) => { saveSettings({ dailyNew: v }); toast(`每天新词 ${v} 个`); },
    })),
    row('每日复习上限', '防止某天积压太多复习，一次刷不完', numberBox(s.dailyReview, {
      min: 10, max: 999, step: 10,
      onChange: (v) => { saveSettings({ dailyReview: v }); toast(`每天复习上限 ${v}`); },
    })),
    row('自动发音', '卡片出现时朗读单词（需要系统语音）', toggle(s.autoSpeak, (v) => saveSettings({ autoSpeak: v }))),
    row('显示音标', '关掉后卡片更安静，只看单词', toggle(s.showPhonetic, (v) => saveSettings({ showPhonetic: v }))),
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
    actionBtn('重置学习进度', '保留单词，清空所有复习记录和统计', async () => {
      const ok = await confirmSheet({
        title: '重置学习进度？',
        message: '所有单词会回到「未学」状态，作答记录和统计会被清空。单词本身不会丢。',
        okText: '重置', danger: true,
      });
      if (!ok) return;
      await resetProgress();
      toast('已重置学习进度');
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
