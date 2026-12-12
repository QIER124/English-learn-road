// ============================================================
// 好句页 —— 收藏的句子：搜索、朗读、新增、粘贴导入、删除
// ============================================================

import { S, addSentence, updateSentence, removeSentence, importSentences } from '../core/store.js';
import { el, icon, toast, openSheet, confirmSheet } from '../ui/dom.js';
import { parsePasteSentences } from '../core/io.js';
import { speak, hasVoice } from '../core/tts.js';

let query = '';
let listHost = null;
let countLabel = null;

function filtered() {
  const q = query.trim().toLowerCase();
  if (!q) return S.sentences;
  return S.sentences.filter((s) =>
    s.en.toLowerCase().includes(q)
    || (s.zh || '').includes(q)
    || (s.tags || []).some((t) => t.toLowerCase().includes(q)));
}

function openEditor(sentence = null) {
  const isNew = !sentence;
  const s = sentence || { en: '', zh: '', tags: [], source: '' };
  const fEn = el('textarea', { class: 'input', rows: 3, value: s.en || '', placeholder: 'The early bird catches the worm.' });
  const fZh = el('input', { class: 'input', value: s.zh || '', placeholder: '早起的鸟儿有虫吃' });
  const fTags = el('input', { class: 'input', value: (s.tags || []).join(' '), placeholder: '谚语 励志（空格或逗号分隔）' });
  const fSource = el('input', { class: 'input', value: s.source || '', placeholder: '来源：哪本书 / 哪篇文章（可空）' });

  const modal = openSheet({
    title: isNew ? '新增好句' : '编辑好句',
    body: el('div', {},
      el('div', { class: 'field' }, el('label', { text: '英文 *' }), fEn),
      el('div', { class: 'field' }, el('label', { text: '中文' }), fZh),
      el('div', { class: 'field' }, el('label', { text: '标签' }), fTags),
      el('div', { class: 'field' }, el('label', { text: '来源' }), fSource),
    ),
    footer: el('div', { class: 'sheet-actions' },
      el('button', {
        class: 'btn primary',
        onclick: async () => {
          try {
            const payload = {
              en: fEn.value.trim(),
              zh: fZh.value.trim(),
              tags: fTags.value.split(/[\s,，、;；/]+/).map((x) => x.trim()).filter(Boolean),
              source: fSource.value.trim(),
            };
            if (isNew) await addSentence(payload);
            else await updateSentence(sentence.id, payload);
            modal.close();
            toast(isNew ? '已收藏' : '已保存');
            paintList();
          } catch (err) { toast(err.message || '保存失败'); }
        },
      }, '保存'),
    ),
  });
}

function openImport() {
  const ta = el('textarea', {
    class: 'input', rows: 8,
    placeholder: '每行一句，用 | 分隔：\n英文 | 中文 | 标签\n\nThe early bird catches the worm. | 早起的鸟儿有虫吃 | 谚语',
  });
  const info = el('div', { class: 'tiny muted', style: { marginTop: '8px' } });
  const okBtn = el('button', { class: 'btn primary', disabled: true }, '导入');
  const parse = () => {
    const items = parsePasteSentences(ta.value);
    info.textContent = items.length ? `识别到 ${items.length} 句` : '还没有可导入的句子';
    okBtn.disabled = !items.length;
  };
  ta.addEventListener('input', parse);
  const modal = openSheet({
    title: '粘贴导入好句',
    body: el('div', {},
      el('p', { class: 'tiny muted', text: '每行一句；只有英文也行，中文和标签可留空。重复的句子会自动跳过。' }),
      ta, info,
    ),
    footer: el('div', { class: 'sheet-actions' }, okBtn),
  });
  okBtn.addEventListener('click', async () => {
    const items = parsePasteSentences(ta.value);
    if (!items.length) return;
    const r = await importSentences(items);
    modal.close();
    toast(`导入完成：新增 ${r.added}${r.skipped ? `，跳过 ${r.skipped}` : ''}`, 2800);
    paintList();
  });
}

function itemNode(s) {
  const actions = el('div', { class: 'row', style: { gap: '6px' } },
    el('button', {
      class: 'icon-btn', type: 'button', 'aria-label': '朗读',
      onclick: () => {
        if (!hasVoice()) { toast('系统里没有英文语音包', 2400); return; }
        speak(s.en, { rate: 0.95 });
      },
    }, icon('speaker', 16)),
    el('button', {
      class: 'icon-btn', type: 'button', 'aria-label': '编辑',
      onclick: () => openEditor(s),
    }, icon('edit', 16)),
    el('button', {
      class: 'icon-btn', type: 'button', 'aria-label': '删除',
      onclick: async () => {
        const ok = await confirmSheet({ title: '删除这句？', message: s.en, okText: '删除', danger: true });
        if (!ok) return;
        await removeSentence(s.id);
        toast('已删除');
        paintList();
      },
    }, icon('trash', 16)),
  );
  return el('div', { class: 'sentence-item' },
    el('div', { class: 'row between', style: { gap: '8px' } },
      el('div', { class: 'en', text: s.en, style: { flex: '1' } }),
      actions,
    ),
    s.zh ? el('div', { class: 'zh', text: s.zh }) : null,
    (s.tags && s.tags.length) || s.source
      ? el('div', { class: 'tiny muted', style: { marginTop: '4px' } },
        (s.tags || []).map((t) => '#' + t).join(' '),
        s.source ? ((s.tags && s.tags.length ? ' · ' : '') + '来自：' + s.source) : '')
      : null,
  );
}

function paintList() {
  if (!listHost) return;
  const rows = filtered();
  listHost.replaceChildren();
  if (countLabel) {
    countLabel.textContent = `共 ${rows.length} 句${S.sentences.length !== rows.length ? `（全部 ${S.sentences.length}）` : ''}`;
  }
  if (!rows.length) {
    listHost.appendChild(el('div', { class: 'card empty' },
      el('span', { class: 'big', text: '💬' }),
      el('div', { text: S.sentences.length ? '没有符合条件的句子' : '还没有收藏的句子' }),
      el('div', { class: 'tiny', text: '读文章时遇到好句子，就点「导入」粘贴进来' }),
    ));
    return;
  }
  const list = el('div', { class: 'card flat sentence-list' });
  for (const s of rows) list.appendChild(itemNode(s));
  listHost.appendChild(list);
}

export function render(root) {
  const search = el('input', {
    class: 'input', type: 'search', placeholder: '搜索句子 / 中文 / 标签…', value: query,
    oninput: (e) => { query = e.target.value; paintList(); },
  });
  root.appendChild(el('div', { class: 'toolbar' },
    el('div', { class: 'search-wrap' }, icon('search', 16), search),
  ));

  countLabel = el('span', { class: 'tiny muted' });
  root.appendChild(el('div', { class: 'row between', style: { flexWrap: 'wrap', gap: '8px', margin: '8px 0' } },
    countLabel,
    el('div', { class: 'row', style: { gap: '6px' } },
      el('button', { class: 'btn sm', type: 'button', onclick: () => openEditor() }, icon('plus', 15), '新增'),
      el('button', { class: 'btn sm', type: 'button', onclick: openImport }, icon('upload', 15), '导入'),
    ),
  ));

  listHost = el('div');
  root.appendChild(listHost);
  paintList();
}
