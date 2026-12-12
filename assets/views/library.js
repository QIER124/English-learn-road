// ============================================================
// 词库页 —— 搜索、筛选、增删改、导入导出
// 导入分四类：单词（粘贴）/ 文件 / 句子（粘贴）/ 文章（表单）
// ============================================================

import { S, addWord, updateWord, removeWord, importWords, importSentences, addArticle, findDuplicates,
  wordsSorted, paginate } from '../core/store.js';
import { el, icon, toast, openSheet, confirmSheet } from '../ui/dom.js';
import { ui, rerender } from '../core/state.js';
import {
  parseFile, parsePasteWords, parsePasteSentences, wordsToCSV, backupJSON, download, stamp,
} from '../core/io.js';
import { isBuiltinWord } from '../core/bank.js';

const PAGE = 50;

const STATUS_FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'new', label: '未学' },
  { id: 'learning', label: '学习中' },
  { id: 'mastered', label: '已掌握' },
  { id: 'wrong', label: '错词' },
];

/** 在当前页签内按 搜索 / 状态 / 单元 过滤（排序与分组由 store.wordsSorted 负责） */
function filterRows(rows) {
  const q = ui.libQuery.trim().toLowerCase();
  return rows.filter((w) => {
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

  const builtin = !isNew && isBuiltinWord(data);
  if (builtin) {
    // 基础词：只读，不能改也不能删
    form.querySelectorAll('input, textarea').forEach((n) => { n.disabled = true; });
    form.insertBefore(el('div', { class: 'card flat', style: { marginBottom: '10px', padding: '8px 10px' } },
      el('span', { class: 'chip', text: '基础词' }),
      el('span', { class: 'tiny muted', style: { marginLeft: '6px' }, text: '内置词库的词不能修改或删除' }),
    ), form.firstChild);
  }

  const saveBtn = el('button', { class: 'btn primary', type: 'button' }, isNew ? '添加' : '保存');
  const footer = el('div', { class: 'sheet-actions' });
  let modal = null;
  if (builtin) {
    footer.appendChild(el('button', { class: 'btn', type: 'button', onclick: () => modal && modal.close() }, '关闭'));
  } else {
    footer.appendChild(saveBtn);
  }
  if (!isNew && !builtin) {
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

  modal = openSheet({
    title: isNew ? '新增单词' : builtin ? '查看单词（基础词）' : '编辑单词',
    body: form,
    footer,
  });

  if (builtin) return;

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
// 导入（四类：单词粘贴 / 文件 / 句子 / 文章）
// ------------------------------------------------------------
function modePicker(onChange) {
  const mods = [
    { id: 'append', title: '只新增（推荐）', desc: '已存在的单词会被拒绝导入，只加入新词。' },
    { id: 'replace', title: '覆盖整个词库', desc: '先清空所有单词和学习记录，再导入。慎用！' },
  ];
  let mode = 'append';
  const wrap = el('div', { class: 'radio-list', style: { marginTop: '4px' } });
  for (const m of mods) {
    const input = el('input', { type: 'radio', name: 'import-mode-' + Math.random().toString(36).slice(2), value: m.id, checked: m.id === mode });
    const item = el('label', { class: 'radio-item' + (m.id === mode ? ' active' : '') },
      input,
      el('div', {},
        el('div', { text: m.title, style: { fontWeight: '600' } }),
        el('div', { class: 'tiny muted', text: m.desc }),
      ),
    );
    input.addEventListener('change', () => {
      mode = m.id;
      [...wrap.children].forEach((c) => c.classList.remove('active'));
      item.classList.add('active');
      onChange && onChange(mode);
    });
    wrap.appendChild(item);
  }
  return { node: wrap, get mode() { return mode; } };
}

/**
 * 导入：已有单词一律拒绝（提醒 + 只导新词）。
 * 覆盖模式仍需二次确认。
 */
async function doImport(items, mode) {
  if (mode === 'replace') {
    const ok = await confirmSheet({
      title: '确定覆盖词库？',
      message: `现有 ${S.words.length} 个单词和全部学习记录都会被删除，无法撤销。建议先导出备份。`,
      okText: '覆盖', danger: true,
    });
    if (!ok) return null;
    const r = await importWords(items, 'replace');
    return { ...r, duplicates: [] };
  }

  const { duplicates, fresh } = findDuplicates(items);
  if (!fresh.length) {
    await confirmSheet({
      title: '这些单词已经存在',
      message: `${duplicates.slice(0, 5).map((d) => d.term).join('、')}${duplicates.length > 5 ? ' 等' : ''} 共 ${duplicates.length} 个已经在词库里，全部拒绝导入。`,
      okText: '知道了', danger: false,
    });
    return null;
  }
  if (duplicates.length) {
    const ok = await confirmSheet({
      title: '有重复单词，将拒绝导入',
      message: `已存在 ${duplicates.length} 个：${duplicates.slice(0, 5).map((d) => d.term).join('、')}${duplicates.length > 5 ? ' 等' : ''}。这些不会被导入，其余 ${fresh.length} 个新词继续导入？`,
      okText: '只导入新词',
    });
    if (!ok) return null;
  }
  const r = await importWords(fresh, 'append');
  return { ...r, skipped: Math.max(r.skipped || 0, duplicates.length), duplicates };
}

function openImport() {
  const TABS = [
    { id: 'words', label: '单词' },
    { id: 'file', label: '文件' },
    { id: 'sentences', label: '句子' },
    { id: 'article', label: '文章' },
  ];
  let tab = 'words';
  const host = el('div');
  const seg = el('div', { class: 'seg' });
  const sheet = openSheet({ title: '导入', body: el('div', {}, seg, host) });

  const paint = () => {
    [...seg.children].forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === tab)));
    host.replaceChildren();
    if (tab === 'words') host.appendChild(wordsPane());
    if (tab === 'file') host.appendChild(filePane());
    if (tab === 'sentences') host.appendChild(sentencesPane());
    if (tab === 'article') host.appendChild(articlePane());
  };

  for (const t of TABS) {
    seg.appendChild(el('button', {
      type: 'button', dataset: { tab: t.id }, 'aria-pressed': String(t.id === tab),
      onclick: () => { tab = t.id; paint(); },
    }, t.label));
  }

  // —— 单词粘贴 ——
  function wordsPane() {
    const box = el('div');
    const ta = el('textarea', {
      class: 'input', rows: 7,
      placeholder: '每行一个词，用 | 或 Tab 分隔：\n单词 | [音标] | [词性] | 释义 | [单元]\n\nabandon | 放弃；抛弃\nabandon | ə\'bændən | v. | 放弃；抛弃 | Unit 01',
    });
    const info = el('div', { class: 'tiny muted', style: { marginTop: '8px' } });
    const preview = el('div', { class: 'card flat', style: { marginTop: '8px', display: 'none', padding: '10px 12px' } });
    const okBtn = el('button', { class: 'btn primary block', style: { marginTop: '10px' }, disabled: true }, '开始导入');
    const mp = modePicker();
    const parse = () => {
      const items = parsePasteWords(ta.value);
      okBtn.disabled = !items.length;
      if (!items.length) { info.textContent = '还没有识别到单词'; preview.style.display = 'none'; return; }
      info.textContent = `识别到 ${items.length} 个单词`;
      preview.style.display = 'block';
      preview.replaceChildren(
        el('div', { class: 'tiny muted', style: { marginBottom: '6px' }, text: '预览前 3 个：' }),
        ...items.slice(0, 3).map((it) => el('div', { class: 'tiny' },
          el('b', { text: it.term }), ' ',
          el('span', { class: 'muted', text: (it.meaning || '').slice(0, 40) }),
          it.unit ? el('span', { class: 'chip', text: it.unit }) : null,
        )),
      );
    };
    ta.addEventListener('input', parse);
    okBtn.addEventListener('click', async () => {
      const items = parsePasteWords(ta.value);
      if (!items.length) return;
      okBtn.disabled = true;
      const r = await doImport(items, mp.mode);
      if (!r) { okBtn.disabled = false; return; }
      sheet.close();
      toast(`导入完成：新增 ${r.added}，更新 ${r.updated}${r.skipped ? `，跳过 ${r.skipped}` : ''}`, 3200);
      rerender();
    });
    box.append(
      el('p', { class: 'tiny muted', text: '一行一个词；最少两列（单词 + 释义）；# 开头是注释，空行忽略。' }),
      ta, info, preview,
      el('h2', { class: 'section', style: { marginTop: '14px' }, text: '导入方式' }), mp.node, okBtn,
    );
    return box;
  }

  // —— 文件（CSV / JSON） ——
  function filePane() {
    const box = el('div');
    let parsed = null;
    const info = el('div', { class: 'tiny muted', style: { marginTop: '10px' } });
    const preview = el('div', { class: 'card flat', style: { marginTop: '10px', display: 'none', padding: '10px 12px' } });
    const fileInput = el('input', { type: 'file', accept: '.csv,.tsv,.txt,.json', style: { display: 'none' } });
    const drop = el('div', { class: 'drop-zone' },
      el('div', { text: '把 CSV / JSON 文件拖到这里' }),
      el('div', { class: 'tiny', style: { marginTop: '4px' }, text: '或轻点选择文件' }),
    );
    const okBtn = el('button', { class: 'btn primary block', style: { marginTop: '10px' }, disabled: true }, '开始导入');
    const mp = modePicker();
    const sync = () => { okBtn.disabled = !parsed || !parsed.length; };
    const handle = async (file) => {
      try {
        info.textContent = `正在读取 ${file.name} …`;
        const res = await parseFile(file);
        parsed = res.items;
        if (!parsed.length) { info.textContent = '没有解析出单词，请检查表头是否包含「单词 / 释义」两列。'; preview.style.display = 'none'; sync(); return; }
        info.textContent = `已解析 ${parsed.length} 个单词（${res.kind.toUpperCase()}）`;
        preview.style.display = 'block';
        preview.replaceChildren(
          el('div', { class: 'tiny muted', style: { marginBottom: '6px' }, text: '预览前 3 个：' }),
          ...parsed.slice(0, 3).map((it) => el('div', { class: 'tiny' },
            el('b', { text: it.term }), ' ', el('span', { class: 'muted', text: it.meaning.slice(0, 40) }),
          )),
        );
        sync();
      } catch (err) { info.textContent = '读取失败：' + err.message; sync(); }
    };
    drop.addEventListener('click', () => fileInput.click());
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('drag'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('drag');
      if (e.dataTransfer.files && e.dataTransfer.files[0]) handle(e.dataTransfer.files[0]);
    });
    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files[0]) handle(fileInput.files[0]);
    });
    okBtn.addEventListener('click', async () => {
      if (!parsed || !parsed.length) return;
      okBtn.disabled = true;
      const r = await doImport(parsed, mp.mode);
      if (!r) { okBtn.disabled = false; return; }
      sheet.close();
      toast(`导入完成：新增 ${r.added}，更新 ${r.updated}${r.skipped ? `，跳过 ${r.skipped}` : ''}`, 3200);
      rerender();
    });
    box.append(drop, fileInput, info, preview,
      el('h2', { class: 'section', style: { marginTop: '14px' }, text: '导入方式' }), mp.node, okBtn);
    return box;
  }

  // —— 句子粘贴 ——
  function sentencesPane() {
    const box = el('div');
    const ta = el('textarea', {
      class: 'input', rows: 7,
      placeholder: '每行一句，用 | 分隔：\n英文 | 中文 | 标签\n\nThe early bird catches the worm. | 早起的鸟儿有虫吃 | 谚语',
    });
    const info = el('div', { class: 'tiny muted', style: { marginTop: '8px' } });
    const okBtn = el('button', { class: 'btn primary block', style: { marginTop: '10px' }, disabled: true }, '导入到「好句」');
    const parse = () => {
      const items = parsePasteSentences(ta.value);
      okBtn.disabled = !items.length;
      info.textContent = items.length ? `识别到 ${items.length} 句` : '还没有可导入的句子';
    };
    ta.addEventListener('input', parse);
    okBtn.addEventListener('click', async () => {
      const items = parsePasteSentences(ta.value);
      if (!items.length) return;
      const r = await importSentences(items);
      sheet.close();
      toast(`导入完成：新增 ${r.added}${r.skipped ? `，跳过 ${r.skipped}` : ''}`, 2800);
      rerender();
    });
    box.append(
      el('p', { class: 'tiny muted', text: '每行一句；只有英文也行，中文和标签可留空；重复句子自动跳过。导入后可在「好句」标签页查看。' }),
      ta, info, okBtn,
    );
    return box;
  }

  // —— 文章表单 ——
  function articlePane() {
    const box = el('div');
    const unitSel = el('select', { class: 'input' });
    for (const u of S.units) unitSel.appendChild(el('option', { value: u }, u));
    unitSel.appendChild(el('option', { value: '__custom__' }, '自定义单元…'));
    const unitInput = el('input', { class: 'input', placeholder: '输入单元名，如 Unit 03 或 我的文章', style: { display: 'none', marginTop: '6px' } });
    unitSel.addEventListener('change', () => {
      unitInput.style.display = unitSel.value === '__custom__' ? '' : 'none';
    });
    const fTitle = el('input', { class: 'input', placeholder: 'A Morning in the City' });
    const fEn = el('textarea', { class: 'input', rows: 6, placeholder: '粘贴英文正文…' });
    const fZh = el('textarea', { class: 'input', rows: 6, placeholder: '粘贴中文翻译…' });
    const okBtn = el('button', { class: 'btn primary block', style: { marginTop: '10px' } }, '保存这篇文章');
    const againBtn = el('button', { class: 'btn sm block', style: { marginTop: '8px' }, disabled: true }, '继续导入下一篇');

    const save = async () => {
      const unit = unitSel.value === '__custom__' ? unitInput.value.trim() : unitSel.value;
      try {
        await addArticle({ unit, title: fTitle.value.trim(), text: fEn.value.trim(), textZh: fZh.value.trim() });
        toast('已保存到本单元', 2400);
        againBtn.disabled = false;
        fTitle.value = ''; fEn.value = ''; fZh.value = '';
        rerender();
      } catch (err) { toast(err.message || '保存失败'); }
    };
    okBtn.addEventListener('click', save);
    againBtn.addEventListener('click', () => { againBtn.disabled = true; fEn.focus(); });
    box.append(
      el('p', { class: 'tiny muted', text: '给某个单元加一篇文章：选单元 → 填标题 → 贴英文正文 → 贴中文翻译。文章会出现在该单元的学习页里。' }),
      el('div', { class: 'field' }, el('label', { text: '单元' }), unitSel, unitInput),
      el('div', { class: 'field' }, el('label', { text: '标题' }), fTitle),
      el('div', { class: 'field' }, el('label', { text: '英文正文 *' }), fEn),
      el('div', { class: 'field' }, el('label', { text: '中文翻译' }), fZh),
      okBtn, againBtn,
    );
    return box;
  }

  paint();
}

// ------------------------------------------------------------
// 导出
// ------------------------------------------------------------
function openExport() {
  const n = S.words.length;
  const body = el('div', {},
    el('p', { class: 'tiny muted', text: `当前词库 ${n} 词、${S.sentences.length} 句好句。CSV 适合用 Excel 打开修改；JSON 备份包含学习进度。` }),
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
  body.appendChild(mk('导出完整备份 JSON', '包含单词、学习进度、好句和导入的文章', () => {
    download(`词途备份-${stamp()}.json`, backupJSON(), 'application/json');
    toast('已导出备份');
    modal.close();
  }));
}

// ------------------------------------------------------------
// 页面
// ------------------------------------------------------------
export function render(root) {
  const listBox = el('div', { class: 'card flat word-list' });
  const countLabel = el('span', { class: 'tiny muted' });
  const pagerBox = el('div', { class: 'pager' });

  const tabBtn = { base: null, user: null };
  const statusBtn = new Map();

  const paint = () => {
    const sorted = wordsSorted();
    const all = sorted[ui.libTab] || [];
    const rows = filterRows(all);
    const pg = paginate(rows, ui.libPage, PAGE);
    ui.libPage = pg.page; // 钳制后的页码写回界面状态

    // 页签计数 + 选中态
    for (const id of ['base', 'user']) {
      const b = tabBtn[id];
      if (!b) continue;
      b.textContent = (id === 'base' ? '基础词' : '自建词') + `（${(sorted[id] || []).length}）`;
      b.setAttribute('aria-pressed', String(ui.libTab === id));
    }
    for (const [id, b] of statusBtn) b.setAttribute('aria-pressed', String(ui.libStatus === id));

    // 列表
    listBox.replaceChildren();
    if (!rows.length) {
      listBox.appendChild(el('div', { class: 'empty' },
        el('span', { class: 'big', text: '🔍' }),
        el('div', { text: all.length ? '没有符合条件的单词' : (ui.libTab === 'base' ? '基础词还是空的' : '还没有自建词') }),
      ));
    } else {
      for (const w of pg.items) {
        listBox.appendChild(el('button', {
          class: 'word-item', type: 'button', onclick: () => openEditor(w),
        },
          el('div', {},
            el('span', { class: 't', text: w.term }),
            w.phonetic ? el('span', { class: 'p', text: `/${w.phonetic}/` }) : null,
          ),
          el('div', { class: 'tail' },
            el('span', { class: `chip ${w.status}`, text: statusText(w) }),
            isBuiltinWord(w) ? null : el('span', { class: 'chip', text: '自建' }),
          ),
          el('div', { class: 'm', text: w.meaning }),
        ));
      }
    }

    countLabel.textContent = `共 ${rows.length} 词`;

    // 翻页条
    pagerBox.replaceChildren();
    if (pg.pages > 1 || rows.length) {
      const mkBtn = (label, page, disabled) => {
        const b = el('button', { class: 'btn sm', type: 'button', disabled }, label);
        if (!disabled) {
          b.addEventListener('click', () => { ui.libPage = page; paint(); });
        }
        return b;
      };
      pagerBox.append(
        mkBtn('上一页', pg.page - 1, pg.page <= 1),
        el('span', { class: 'tiny muted mono', text: `第 ${pg.page} / ${pg.pages} 页` }),
        mkBtn('下一页', pg.page + 1, pg.page >= pg.pages),
      );
      if (rows.length) {
        pagerBox.appendChild(el('span', { class: 'tiny muted', text: `${pg.from + 1}–${pg.to} / ${pg.total}` }));
      }
    }
  };

  const statusText = (w) => {
    if (!w.lastAt) return '未学';
    if (w.status === 'mastered') return '已掌握';
    if (w.wrong > 0 && w.reps === 0) return '错词';
    return '学习中';
  };

  const search = el('input', {
    class: 'input', type: 'search', placeholder: '搜索单词或释义…', value: ui.libQuery,
    oninput: (e) => { ui.libQuery = e.target.value; ui.libPage = 1; paint(); },
  });
  root.appendChild(el('div', { class: 'toolbar' },
    el('div', { class: 'search-wrap' }, icon('search', 16), search),
  ));

  // 顶部两个页签：基础词 / 自建词（各自独立分页）
  const libSeg = el('div', { class: 'seg seg-tabs' });
  for (const id of ['base', 'user']) {
    const b = el('button', {
      type: 'button', 'aria-pressed': String(ui.libTab === id),
      onclick: () => { ui.libTab = id; ui.libPage = 1; paint(); },
    }, id === 'base' ? '基础词' : '自建词');
    tabBtn[id] = b;
    libSeg.appendChild(b);
  }
  root.appendChild(libSeg);

  // 状态筛选：切到 current 页签内生效
  const seg = el('div', { class: 'seg' });
  for (const f of STATUS_FILTERS) {
    const b = el('button', {
      type: 'button', 'aria-pressed': String(ui.libStatus === f.id),
      onclick: () => { ui.libStatus = f.id; ui.libPage = 1; paint(); },
    }, f.label);
    statusBtn.set(f.id, b);
    seg.appendChild(b);
  }
  root.appendChild(seg);

  const unitSel = (() => {
    if (!S.units.length) return null;
    const sel = el('select', {
      class: 'input', style: { width: 'auto', padding: '6px 8px', fontSize: '12.5px' },
      onchange: (e) => { ui.libUnit = e.target.value; ui.libPage = 1; paint(); },
    });
    sel.appendChild(el('option', { value: 'all', selected: ui.libUnit === 'all' }, '全部单元'));
    for (const u of S.units) sel.appendChild(el('option', { value: u, selected: ui.libUnit === u }, u));
    return sel;
  })();

  const actions = el('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '8px' } },
    el('div', { class: 'row', style: { gap: '8px' } }, countLabel, unitSel),
    el('div', { class: 'row', style: { gap: '6px' } },
      el('button', { class: 'btn sm', type: 'button', onclick: () => openEditor(null) }, icon('plus', 15), '新增'),
      el('button', { class: 'btn sm', type: 'button', onclick: openImport }, icon('upload', 15), '导入'),
      el('button', { class: 'btn sm', type: 'button', onclick: openExport }, icon('download', 15), '导出'),
    ),
  );
  root.appendChild(actions);

  paint();
  root.appendChild(listBox);
  root.appendChild(pagerBox);

  if (!S.words.length) {
    root.appendChild(el('div', { class: 'card', style: { textAlign: 'center' } },
      el('div', { class: 'tiny muted', style: { marginBottom: '10px' }, text: '也可以先载入 App 自带的内置词库（考研核心 4441）' }),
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

