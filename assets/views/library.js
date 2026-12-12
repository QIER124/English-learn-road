// ============================================================
// 词库页 —— 搜索、筛选、增删改、导入导出
// ============================================================

import { S, addWord, updateWord, removeWord, importWords } from '../core/store.js';
import { el, icon, toast, openSheet, confirmSheet, relTime } from '../ui/dom.js';
import { ui, rerender } from '../core/state.js';
import { parseFile, wordsToCSV, backupJSON, download, stamp } from '../core/io.js';

const PAGE = 60;

const STATUS_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'new', label: '未学' },
  { id: 'learning', label: '学习中' },
  { id: 'mastered', label: '已掌握' },
  { id: 'wrong', label: '错词' },
];

function filtered() {
  const q = ui.libQuery.trim().toLowerCase();
  return S.words.filter((w) => {
    if (ui.libUnit !== 'all' && w.unit !== ui.libUnit) return false;
    if (ui.libStatus === 'new' && w.lastAt) return false;
    if (ui.libStatus === 'learning' && !['learning', 'review'].includes(w.status)) return false;
    if (ui.libStatus === 'mastered' && w.status !== 'mastered') return false;
    if (ui.libStatus === 'wrong' && !w.wrong) return false;
    if (q && !(w.term.toLowerCase().includes(q) || w.meaning.includes(q))) return false;
    return true;
  });
}

// ------------------------------------------------------------
// 编辑 / 新增
// ------------------------------------------------------------
export function openEditor(word) {
  const isNew = !word;
  const data = word || { term: '', phonetic: '', pos: '', meaning: '', example: '', exampleZh: '', unit: '', tags: [], note: '' };

  const form = el('div');
  const make = (label, key, opts = {}) => {
    const input = opts.textarea
      ? el('textarea', { class: 'input', value: data[key] || '', rows: opts.rows || 2 })
      : el('input', { class: 'input', value: data[key] || '', placeholder: opts.placeholder || '' });
    form.appendChild(el('div', { class: 'field' },
      el('label', { text: label }),
      input,
    ));
    return input;
  };

  const fTerm = make('单词 *', 'term', { placeholder: 'abandon' });
  const fPhonetic = make('音标', 'phonetic', { placeholder: "ə'bændən" });
  const fPos = make('词性', 'pos', { placeholder: 'v. / n. / adj.' });
  const fMeaning = make('释义 *', 'meaning', { placeholder: '放弃；抛弃', textarea: true, rows: 2 });
  const fExample = make('例句', 'example', { placeholder: 'He abandoned the plan.', textarea: true, rows: 2 });
  const fExampleZh = make('例句翻译', 'exampleZh', { textarea: true, rows: 2 });
  const fUnit = make('单元 / 分组', 'unit', { placeholder: 'Unit 01' });
  const fTags = make('标签（用空格或逗号分隔）', 'tags', { placeholder: '考研 高频' });
  const fNote = make('备注 / 助记', 'note', { textarea: true, rows: 2 });

  const saveBtn = el('button', { class: 'btn primary', type: 'button' }, isNew ? '添加' : '保存');
  const footer = el('div', { class: 'sheet-actions' }, saveBtn);
  if (!isNew) {
    footer.insertBefore(el('button', {
      class: 'btn danger', type: 'button',
      onclick: async () => {
        const ok = await confirmSheet({ title: '删除这个单词？', message: `${data.term} 的学习记录也会一起删除。`, okText: '删除', danger: true });
        if (!ok) return;
        await removeWord(data.id);
        modal.close();
        toast('已删除');
        rerender();
      },
    }, '删除'), saveBtn);
  }

  const modal = openSheet({
    title: isNew ? '新增单词' : '编辑单词',
    body: form,
    footer,
  });

  saveBtn.addEventListener('click', async () => {
    const payload = {
      term: fTerm.value.trim(),
      phonetic: fPhonetic.value.trim(),
      pos: fPos.value.trim(),
      meaning: fMeaning.value.trim(),
      example: fExample.value.trim(),
      exampleZh: fExampleZh.value.trim(),
      unit: fUnit.value.trim(),
      note: fNote.value.trim(),
      tags: fTags.value.split(/[\s,，、;；/]+/).map((s) => s.trim()).filter(Boolean),
    };
    if (!payload.term || !payload.meaning) { toast('单词和释义不能为空'); return; }
    try {
      if (isNew) await addWord(payload);
      else await updateWord(data.id, payload);
      modal.close();
      toast(isNew ? '已添加' : '已保存');
      rerender();
    } catch (err) {
      toast(err.message || '保存失败');
    }
  });
}

// ------------------------------------------------------------
// 导入
// ------------------------------------------------------------
function openImport() {
  let parsed = null;
  const info = el('div', { class: 'tiny muted', style: { marginTop: '10px' } });
  const preview = el('div', { class: 'card flat', style: { marginTop: '10px', display: 'none', padding: '10px 12px' } });

  const fileInput = el('input', { type: 'file', accept: '.csv,.tsv,.txt,.json', style: { display: 'none' } });
  const drop = el('div', { class: 'drop-zone' },
    el('div', { text: '把 CSV / JSON 文件拖到这里' }),
    el('div', { class: 'tiny', style: { marginTop: '4px' }, text: '或轻点选择文件' }),
  );

  const pick = () => fileInput.click();
  drop.addEventListener('click', pick);
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('drag');
    if (e.dataTransfer.files && e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]);
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files && fileInput.files[0]) handleFile(fileInput.files[0]);
  });

  async function handleFile(file) {
    try {
      info.textContent = `正在读取 ${file.name} …`;
      const res = await parseFile(file);
      parsed = res.items;
      if (!parsed.length) {
        info.textContent = '没有解析出单词，请检查表头是否包含「单词 / 释义」两列。';
        preview.style.display = 'none';
        syncBtn();
        return;
      }
      info.textContent = `已解析 ${parsed.length} 个单词（${res.kind.toUpperCase()}）`;
      preview.style.display = 'block';
      preview.replaceChildren(
        el('div', { class: 'tiny muted', style: { marginBottom: '6px' }, text: '预览前 3 个：' }),
        ...parsed.slice(0, 3).map((it) => el('div', { class: 'tiny' },
          el('b', { text: it.term }), ' ', el('span', { class: 'muted', text: it.meaning.slice(0, 40) }),
        )),
      );
      syncBtn();
    } catch (err) {
      info.textContent = '读取失败：' + err.message;
      syncBtn();
    }
  }

  const mods = [
    { id: 'merge', title: '合并更新（推荐）', desc: '按单词匹配：已有的补充信息，新词加入词库；学习进度保留。' },
    { id: 'append', title: '只添加新词', desc: '已存在的单词原样跳过，不覆盖任何内容。' },
    { id: 'replace', title: '覆盖整个词库', desc: '先清空所有单词和学习记录，再导入。慎用！' },
  ];
  let mode = 'merge';
  const radioWrap = el('div', { class: 'radio-list', style: { marginTop: '4px' } });
  for (const m of mods) {
    const input = el('input', { type: 'radio', name: 'import-mode', value: m.id, checked: m.id === mode });
    const item = el('label', { class: 'radio-item' + (m.id === mode ? ' active' : '') },
      input,
      el('div', {},
        el('div', { text: m.title, style: { fontWeight: '600' } }),
        el('div', { class: 'tiny muted', text: m.desc }),
      ),
    );
    input.addEventListener('change', () => {
      mode = m.id;
      [...radioWrap.children].forEach((c) => c.classList.remove('active'));
      item.classList.add('active');
    });
    radioWrap.appendChild(item);
  }

  const okBtn = el('button', { class: 'btn primary', type: 'button', disabled: true }, '开始导入');
  const syncBtn = () => { okBtn.disabled = !parsed || !parsed.length; };
  const modal = openSheet({
    title: '导入单词',
    body: el('div', {},
      drop, fileInput, info, preview,
      el('h2', { class: 'section', style: { marginTop: '16px' }, text: '导入方式' }),
      radioWrap,
      el('div', { class: 'tiny muted', style: { marginTop: '12px', lineHeight: '1.7' } },
        '表头示例：', el('br'),
        el('code', { text: '单词,音标,词性,释义,例句,例句翻译,单元,标签,备注' }), el('br'),
        '只有「单词 / 释义」两列也能导入，其余可留空。',
      ),
    ),
    footer: el('div', { class: 'sheet-actions' }, okBtn),
  });

  const timer = null;
  okBtn.addEventListener('click', async () => {
    if (!parsed || !parsed.length) return;
    if (mode === 'replace') {
      const ok = await confirmSheet({
        title: '确定覆盖词库？',
        message: `现有 ${S.words.length} 个单词和全部学习记录都会被删除，无法撤销。建议先导出备份。`,
        okText: '覆盖', danger: true,
      });
      if (!ok) return;
    }
    okBtn.disabled = true;
    okBtn.textContent = '导入中…';
    try {
      const r = await importWords(parsed, mode);
      modal.close();
      toast(`导入完成：新增 ${r.added}，更新 ${r.updated}${r.skipped ? `，跳过 ${r.skipped}` : ''}`, 3200);
      rerender();
    } catch (err) {
      toast('导入失败：' + err.message);
      okBtn.disabled = false;
      okBtn.textContent = '开始导入';
    }
  });
}

// ------------------------------------------------------------
// 导出
// ------------------------------------------------------------
function openExport() {
  const n = S.words.length;
  const body = el('div', {},
    el('p', { class: 'tiny muted', text: `当前词库 ${n} 词。CSV 适合用 Excel 打开修改；JSON 备份包含学习进度。` }),
  );
  const mk = (title, desc, fn) => el('button', {
    class: 'btn block', type: 'button',
    style: { justifyContent: 'flex-start', textAlign: 'left', marginTop: '8px', padding: '12px 14px' },
    onclick: fn,
  }, el('div', {},
    el('div', { text: title, style: { fontWeight: '600' } }),
    el('div', { class: 'tiny muted', text: desc }),
  ));

  const modal = openSheet({ title: '导出', body });
  body.appendChild(mk('导出词表 CSV', '用 Excel 编辑后可以再导入回来', () => {
    download(`词表-${stamp()}.csv`, wordsToCSV(S.words), 'text/csv;charset=utf-8');
    toast('已导出 CSV');
    modal.close();
  }));
  body.appendChild(mk('导出完整备份 JSON', '包含单词、学习进度和全部作答记录', () => {
    download(`词途备份-${stamp()}.json`, backupJSON(), 'application/json');
    toast('已导出备份');
    modal.close();
  }));
}

// ------------------------------------------------------------
// 页面
// ------------------------------------------------------------
export function render(root) {
  let page = 1;
  const listBox = el('div', { class: 'card flat word-list' });
  const countLabel = el('span', { class: 'tiny muted' });
  const moreBtn = el('button', { class: 'btn sm block', type: 'button', style: { marginTop: '10px' } }, '加载更多');

  const paint = () => {
    const rows = filtered();
    const shown = rows.slice(0, page * PAGE);
    listBox.replaceChildren();
    if (!rows.length) {
      listBox.appendChild(el('div', { class: 'empty' },
        el('span', { class: 'big', text: '🔍' }),
        el('div', { text: S.words.length ? '没有符合条件的单词' : '词库还是空的' }),
      ));
    } else {
      for (const w of shown) {
        listBox.appendChild(el('button', {
          class: 'word-item', type: 'button', onclick: () => openEditor(w),
        },
          el('div', {},
            el('span', { class: 't', text: w.term }),
            w.phonetic ? el('span', { class: 'p', text: `/${w.phonetic}/` }) : null,
          ),
          el('div', { class: 'tail' },
            el('span', { class: `chip ${w.status}`, text: statusText(w) }),
          ),
          el('div', { class: 'm', text: w.meaning }),
        ));
      }
    }
    countLabel.textContent = `共 ${rows.length} 词`;
    const left = rows.length - shown.length;
    moreBtn.classList.toggle('hidden', left <= 0);
    moreBtn.textContent = `加载更多（还有 ${left} 词）`;
  };

  const statusText = (w) => {
    if (!w.lastAt) return '未学';
    if (w.status === 'mastered') return '已掌握';
    if (w.wrong > 0 && w.reps === 0) return '错词';
    return '学习中';
  };

  // 搜索
  const search = el('input', {
    class: 'input', type: 'search', placeholder: '搜索单词或释义…', value: ui.libQuery,
    oninput: (e) => { ui.libQuery = e.target.value; page = 1; paint(); },
  });
  root.appendChild(el('div', { class: 'toolbar' },
    el('div', { class: 'search-wrap' }, icon('search', 16), search),
  ));

  // 状态筛选
  const seg = el('div', { class: 'seg' });
  for (const f of STATUS_FILTERS) {
    seg.appendChild(el('button', {
      type: 'button', 'aria-pressed': String(ui.libStatus === f.id),
      onclick: () => { ui.libStatus = f.id; rerender(); },
    }, f.label));
  }
  root.appendChild(seg);

  // 单元筛选 + 操作
  const actions = el('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '8px' } },
    el('div', { class: 'row', style: { gap: '8px' } },
      countLabel,
      (() => {
        if (!S.units.length) return null;
        const sel = el('select', {
          class: 'input', style: { width: 'auto', padding: '6px 8px', fontSize: '12.5px' },
          onchange: (e) => { ui.libUnit = e.target.value; rerender(); },
        });
        sel.appendChild(el('option', { value: 'all', selected: ui.libUnit === 'all' }, '全部单元'));
        for (const u of S.units) sel.appendChild(el('option', { value: u, selected: ui.libUnit === u }, u));
        return sel;
      })(),
    ),
    el('div', { class: 'row', style: { gap: '6px' } },
      el('button', { class: 'btn sm', type: 'button', onclick: () => openEditor(null) }, icon('plus', 15), '新增'),
      el('button', { class: 'btn sm', type: 'button', onclick: openImport }, icon('upload', 15), '导入'),
      el('button', { class: 'btn sm', type: 'button', onclick: openExport }, icon('download', 15), '导出'),
    ),
  );
  root.appendChild(actions);

  paint();
  root.appendChild(listBox);
  moreBtn.addEventListener('click', () => { page += 1; paint(); });
  root.appendChild(moreBtn);

  // 空词库时给个一键载入
  if (!S.words.length) {
    root.appendChild(el('div', { class: 'card', style: { textAlign: 'center' } },
      el('div', { class: 'tiny muted', style: { marginBottom: '10px' }, text: '也可以先载入 App 自带的内置词库（考研核心 4500）' }),
      el('button', {
        class: 'btn primary sm', type: 'button',
        onclick: async () => {
          const { loadBank } = await import('../core/bank.js');
          const n = await loadBank();
          toast(`已载入 ${n} 个单词`, 2600);
          rerender();
        },
      }, '载入内置词库'),
    ));
  }
}
