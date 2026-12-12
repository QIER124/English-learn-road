// ============================================================
// 设置页 —— 版本 / 学习参数 / 重启学习 / 外观 / 提醒 / 数据
// v1.4：版本号置顶、「重启学习」从数据卡拎到学习设置正下方、加「检查更新」
// ============================================================

import { S, saveSettings, resetLearningProgress, clearEverything, restoreBackup } from '../core/store.js';
import { el, icon, toast, confirmSheet } from '../ui/dom.js';
import { rerender } from '../core/state.js';
import { backupJSON, download, stamp } from '../core/io.js';
import { loadBank } from '../core/bank.js';
import { APP_VERSION } from '../core/version.js';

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

/** 检查更新：注销 SW + 清空所有缓存 → 重新加载（拿不到新版时一键救急） */
async function hardReload() {
  toast('正在清掉旧缓存并重新加载…', 1600);
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) await reg.unregister();
    }
    if (typeof caches !== 'undefined' && caches.keys) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch (e) {
    console.warn('清理缓存失败', e);
  }
  setTimeout(() => location.reload(), 300);
}

export function render(root) {
  const s = S.settings;

  // ---------- 版本条（页面最顶部，不滚动也能看到） ----------
  const versionCard = el('div', { class: 'card flat version-card' },
    el('div', { class: 'row between', style: { gap: '10px', flexWrap: 'wrap' } },
      el('div', { class: 'grow' },
        el('div', { style: { fontWeight: '600' }, text: `词途 v${APP_VERSION}` }),
        el('div', { class: 'tiny muted', text: '拿不到新版就点右边：清掉旧缓存重新打开' }),
      ),
      el('button', { class: 'btn sm', type: 'button', onclick: hardReload }, '检查更新'),
    ),
  );
  root.appendChild(versionCard);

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
      onChange: (v) => { saveSettings({ dailyReview: v }); toast(`每天复习上限 ${v} 个`); },
    })),
    row('自动发音', '卡片出现时朗读单词（需要系统语音）', toggle(s.autoSpeak, (v) => saveSettings({ autoSpeak: v }))),
    row('朗读语速', '发音按钮与自动发音都按这个速度', (() => {
      const sel = el('select', { class: 'input', style: { width: '88px', padding: '8px 6px' }, onchange: (e) => saveSettings({ speechRate: Number(e.target.value) }) });
      for (const r of [0.8, 1.0, 1.2]) sel.appendChild(el('option', { value: r, selected: Number(s.speechRate) === r }, r + '×'));
      return sel;
    })()),
    row('显示音标', '关掉后卡片更安静，只看单词', toggle(s.showPhonetic, (v) => saveSettings({ showPhonetic: v }))),
  ];

  root.appendChild(section('学习', ...goalRows));

  // ---------- 重启学习（学习设置正下方，醒目危险区，不滚动也能看到） ----------
  root.appendChild(
    el('div', { class: 'restart-block' },
      el('div', { class: 'restart-title' },
        el('b', { text: '重启学习' }),
        el('span', { class: 'chip danger', text: '危险' }),
      ),
      el('div', { class: 'tiny muted', style: { margin: '4px 0 10px' }, text: '清空背诵进度、答题记录、顺序/倒序进度位置、轮回次数与记录、打卡记录、累计分数、自定义成就本轮结果；保留词库里的词、好句、自建文章、全部设置、已解锁徽章。' }),
      el('button', {
        class: 'btn danger block', type: 'button',
        onclick: async () => {
          const ok = await confirmSheet({
            title: '重启学习？',
            message: '将清空：所有单词的背诵进度、答题记录、进度位置、轮回次数与记录、打卡记录、累计分数、自定义成就本轮结果。\n\n会保留：词库里的词（基础词与自建词）、好句、自己导入的文章、全部设置、已解锁的成就徽章。',
            okText: '重启', danger: true,
          });
          if (!ok) return;
          await resetLearningProgress();
          toast('已重启：进度、轮回、打卡已清空，词库保留', 3200);
          rerender();
        },
      }, '重启学习（清空进度 · 轮回 · 打卡）'),
    ),
  );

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
    actionBtn('载入内置词库', '考研核心 4441 · 已存在的词不会重复添加', async () => {
      try {
        const n = await loadBank('append');
        toast(`已载入 ${n} 个单词`, 2600);
        rerender();
      } catch (err) {
        toast('载入失败：' + err.message);
      }
    }),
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
  root.appendChild(section('数据', dataCard));
  root.appendChild(fileInput);

  // ---------- 关于 ----------
  const about = el('div', { class: 'card' },
    el('div', { class: 'row between' },
      el('b', { text: '词途 · 我的单词本' }),
      el('span', { class: 'chip', text: 'v' + APP_VERSION }),
    ),
    el('p', { class: 'tiny muted', style: { margin: '8px 0 0' } },
      `本地优先：所有数据只存在这台设备里，不上传任何服务器。共 ${S.words.length} 词，${S.logs.length} 条作答记录。`),
    el('p', { class: 'tiny muted', style: { margin: '6px 0 0' } }, '换设备：先在旧设备「导出完整备份」，再在新设备「从备份恢复」。'),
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
