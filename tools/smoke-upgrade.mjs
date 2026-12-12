// ============================================================
// smoke-upgrade.mjs —— 升级路径冒烟（v1.3 老数据 → v1.4）
//
// 做法：真实浏览器里先把内置词库“退回 v1.3 状态”（chart→ch、start→st、
//       再造一条同名不同义的自建词、删掉 bankVersion），刷新后验证启动迁移：
//   · ch → chart、st → start（原地改名，保留进度）
//   · 同名不同义的词保留为自建词
//   · bankVersion 变成 3
//
// 用法：node tools/smoke-upgrade.mjs   （需要完整权限跑无头 Edge）
// 退出码：0 通过；1 失败；2 环境错误
// ============================================================
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, stat, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, extname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png' };

const EDGE = ['C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'].find((p) => existsSync(p));
if (!EDGE) { console.error('找不到 msedge.exe'); process.exit(2); }

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (p.endsWith('/')) p += 'index.html';
      const abs = resolve(join(root, normalize(p)));
      if (!abs.startsWith(root)) { res.writeHead(403).end('forbidden'); return; }
      const s = await stat(abs);
      if (s.isDirectory()) { res.writeHead(302, { Location: p + '/' }).end(); return; }
      const body = await readFile(abs);
      res.writeHead(200, { 'Content-Type': TYPES[extname(abs)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(body);
    } catch { res.writeHead(404).end('not found'); }
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, port: server.address().port })));
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.ws.addEventListener('message', (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: ok, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message)); else ok(msg.result);
      }
    });
  }
  ready() { return new Promise((ok, fail) => { this.ws.addEventListener('open', () => ok(), { once: true }); this.ws.addEventListener('error', () => fail(new Error('ws error')), { once: true }); }); }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((ok, fail) => {
      this.pending.set(id, { resolve: ok, reject: fail });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); fail(new Error('timeout ' + method)); } }, 25000);
    });
  }
}

async function evaluate(cdp, expression, awaitPromise = false) {
  const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text + ' ' + (r.exceptionDetails.exception?.description || ''));
  return r.result ? r.result.value : undefined;
}

async function waitReady(cdp) {
  for (let i = 0; i < 80; i += 1) {
    await sleep(300);
    try { if (await evaluate(cdp, "document.documentElement.dataset.appReady === '1'")) return true; } catch { /* navigating */ }
  }
  return false;
}

const SEED_JS = `(async () => {
  const db = await import('/assets/core/db.js');
  const words = await db.allWords();
  const byTerm = new Map(words.map((w) => [String(w.term).toLowerCase(), w]));
  const chart = byTerm.get('chart');
  const start = byTerm.get('start');
  const apple = byTerm.get('apple');
  if (!chart || !start || !apple) {
    return { ok: false, why: 'fixture-missing', words: words.length, hasChart: !!chart, hasStart: !!start, hasApple: !!apple, sample: words.slice(0, 5).map((w) => w.t) };
  }

  // 退回 v1.3：截断词形 + 旧释义指纹 + 没有 source
  // 用 bank.json 里 legacy 记录的旧释义当指纹（与老版本真实数据逐字一致）
  const bank = await (await fetch('/data/bank.json')).json();
  const legacy = new Map((bank.legacy || []).map((x) => [String(x.from).toLowerCase(), x]));
  const legCh = legacy.get('ch');
  const legSt = legacy.get('st');
  if (!legCh || !legSt) return { ok: false, why: 'legacy-missing' };
  chart.term = 'ch';
  chart.meaning = legCh.m;
  chart.source = undefined;
  start.term = 'st';
  start.meaning = legSt.m;
  start.source = undefined;
  apple.source = undefined;

  // 同名不同义的自建词（v1.3 里会被误判成基础词）
  const mine = { ...apple, id: 'smoke-user-apple', term: 'apple', meaning: '我的苹果释义（自建）', seq: 99999, reps: 2, status: 'learning' };
  mine.source = undefined;

  await db.saveWords([chart, start, apple, mine]);
  const s = (await db.getMeta('settings', null)) || {};
  delete s.bankVersion;
  await db.setMeta('settings', s);
  return { ok: true, words: words.length };
})()`;

const VERIFY_JS = `(async () => {
  const { S } = await import('/assets/core/store.js');
  const list = S.words.map((w) => ({ t: w.term, m: w.meaning, s: w.source }));
  const find = (t) => list.filter((x) => x.t.toLowerCase() === t);
  return {
    total: list.length,
    bankVersion: S.settings.bankVersion,
    chart: find('chart'),
    st: find('st'),
    start: find('start'),
    ch: find('ch'),
    apples: find('apple'),
    bankCount: list.filter((x) => x.s === 'bank').length,
    userCount: list.filter((x) => x.s === 'user').length,
    unknownCount: list.filter((x) => !x.s).length,
  };
})()`;

async function main() {
  const { server, port } = await startServer();
  const base = 'http://127.0.0.1:' + port;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const profile = join(root, '..', 'tmp', 'edge-smoke-' + stamp);
  await mkdir(profile, { recursive: true });
  const dbgPort = 9700 + Math.floor(Math.random() * 200);
  const proc = spawn(EDGE, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-sandbox', '--remote-debugging-port=' + dbgPort, '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 80; i += 1) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + dbgPort + '/json/list')).json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch { }
    await sleep(250);
  }
  if (!wsUrl) { proc.kill(); server.close(); throw new Error('Edge 调试端口没起来'); }

  const cdp = new CDP(wsUrl);
  await cdp.ready();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');

  // 1) 首次安装
  await cdp.send('Page.navigate', { url: base + '/index.html?view=library' });
  if (!await waitReady(cdp)) throw new Error('首次启动未就绪');
  const seeded = await evaluate(cdp, SEED_JS, true);
  console.log('seed:', JSON.stringify(seeded));
  if (!seeded || !seeded.ok) throw new Error('seeding 失败');

  // 2) 刷新，触发启动迁移
  await cdp.send('Page.navigate', { url: base + '/index.html?view=library' });
  if (!await waitReady(cdp)) throw new Error('升级后启动未就绪');
  await sleep(1200); // 等迁移落盘
  const v = await evaluate(cdp, VERIFY_JS, true);
  console.log('verify:', JSON.stringify(v, null, 1));

  const fail = [];
  if (!v.chart || v.chart.length !== 1 || v.chart[0].t !== 'chart') fail.push('ch 没有改名回 chart');
  if (v.ch && v.ch.length) fail.push('截断词 ch 仍存在');
  if (!v.start || v.start.length !== 1) fail.push('st 没有改名回 start');
  const apples = v.apples || [];
  if (apples.length !== 2) fail.push('同名不同义的两条 apple 应都在（实际 ' + apples.length + '）');
  if (!apples.some((x) => x.s === 'bank')) fail.push('apple 基础词来源不对');
  if (!apples.some((x) => x.s === 'user')) fail.push('同名自建词没有被判成 user');
  if (Number(v.bankVersion) !== 3) fail.push('bankVersion 不是 3（' + v.bankVersion + '）');
  if (v.unknownCount !== 0) fail.push('还有 ' + v.unknownCount + ' 条词没有 source');
  if (v.total !== 4442) fail.push('词数应为 4442（4441 + 1 条自建），实际 ' + v.total);

  // 3) 词库页：A→Z / 每页 50 / 基础·自建页签 / 翻页
  const lib1 = await evaluate(cdp, `(async () => {
    const { wordsSorted } = await import('/assets/core/store.js');
    const tabs = [...document.querySelectorAll('.seg.seg-tabs button')].map((b) => b.textContent);
    const rows = [...document.querySelectorAll('.word-item .t')].map((n) => n.textContent);
    const pager = (document.querySelector('.pager') || {}).textContent || '';
    const sorted = wordsSorted();
    return { tabs, rowCount: rows.length, first: rows[0], expectedFirst: sorted.base[0].term, pager, baseCount: sorted.base.length, userCount: sorted.user.length };
  })()`, true);
  console.log('library page1:', JSON.stringify(lib1));

  const lib2 = await evaluate(cdp, `(() => {
    const btn = [...document.querySelectorAll('.pager button')].find((b) => b.textContent.includes('下一页'));
    if (btn) btn.click();
    return !!(btn && !btn.disabled);
  })()`);
  await sleep(300);
  const lib3 = await evaluate(cdp, `(() => ({
    pager: (document.querySelector('.pager') || {}).textContent || '',
    rowCount: document.querySelectorAll('.word-item .t').length,
    first: (document.querySelector('.word-item .t') || {}).textContent || '',
  }))()`);
  console.log('library page2:', JSON.stringify(lib3));

  const lib4 = await evaluate(cdp, `(() => {
    const tabs = [...document.querySelectorAll('.seg.seg-tabs button')];
    tabs[tabs.length - 1].click();
    return tabs.length;
  })()`);
  await sleep(300);
  const lib5 = await evaluate(cdp, `(() => ({
    pager: (document.querySelector('.pager') || {}).textContent || '',
    rowCount: document.querySelectorAll('.word-item .t').length,
    rows: [...document.querySelectorAll('.word-item .t')].map((n) => n.textContent),
  }))()`);
  console.log('library user-tab:', JSON.stringify(lib5));

  const expectedPages = Math.ceil(lib1.baseCount / 50);
  if (!(lib1.rowCount === 50)) fail.push('词库第一页不是 50 行（' + lib1.rowCount + '）');
  if (lib1.first !== lib1.expectedFirst) fail.push('词库首词不是 A→Z 的第一个（' + lib1.first + ' vs ' + lib1.expectedFirst + '）');
  if (!lib1.pager.includes('第 1 / ' + expectedPages + ' 页')) fail.push('分页文案不对：' + lib1.pager);
  if (!lib1.tabs.some((t) => t.includes('基础词')) || !lib1.tabs.some((t) => t.includes('自建词'))) fail.push('缺少基础词/自建词页签');
  if (!lib2) fail.push('下一页按钮不可点');
  if (!lib3.pager.includes('第 2 / ' + expectedPages + ' 页')) fail.push('翻页后页码不对：' + lib3.pager);
  if (lib3.rowCount !== 50) fail.push('第二页不是 50 行（' + lib3.rowCount + '）');
  if (lib4 !== 2) fail.push('页签数量不对');
  if (lib5.rowCount !== 1) fail.push('自建词页签应只有 1 行（' + lib5.rowCount + '）');

  cdp.ws.close();
  try { proc.kill(); } catch { }
  server.close();
  await sleep(200);
  await rm(profile, { recursive: true, force: true }).catch(() => {});

  if (fail.length) { console.error('UPGRADE SMOKE FAIL:\n- ' + fail.join('\n- ')); process.exit(1); }
  console.log('UPGRADE SMOKE OK');
}

main().catch((e) => { console.error('SMOKE ERROR:', e.message); process.exit(2); });