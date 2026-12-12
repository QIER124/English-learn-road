// ============================================================
// layout-check.mjs —— 手机尺寸排版回归（发布前必跑）
//
// 做四件事（全部自动，不装依赖）：
//   1) 起一个内嵌静态服务器（node:http），不用另开 python
//   2) 用本机 Edge 的无头模式，按 390x844 打开 5 个页面（?view= 深链）
//   3) 检查：横向溢出 / #main 元素越界 / 底部栏遮挡内容 / 控制台报错
//   4) 每个页面截一张图，存到 E:\AI\tmp\shots\<时间戳>\
//
// 用法：
//   node tools/layout-check.mjs
//   node tools/layout-check.mjs --widths 390x844,360x800
//   node tools/layout-check.mjs --out E:/AI/tmp/shots
// 退出码：0 全通过；1 有排版问题；2 环境错误（找不到 Edge / 端口/浏览器起不来）
// ============================================================
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, readFile, stat, writeFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname, extname, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const args = process.argv.slice(2);
const arg = (name, def) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : def; };

const WIDTHS = arg('--widths', '390x844').split(',').map((s) => s.trim()).filter(Boolean);
const OUT_ROOT = resolve(arg('--out', 'E:/AI/tmp/shots'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT_DIR = join(OUT_ROOT, stamp);

const PAGES = [
  { id: 'study', name: '学习' },
  { id: 'library', name: '词库' },
  { id: 'sentences', name: '好句' },
  { id: 'stats', name: '统计' },
  { id: 'settings', name: '我的' },
];

const EDGE_PATHS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];
const edge = EDGE_PATHS.find((p) => existsSync(p));
if (!edge) { console.error('LAYOUT ENV: 找不到 msedge.exe'); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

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
    } catch (e) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
    }
  });
  return new Promise((resolveFn) => server.listen(0, '127.0.0.1', () => {
    const addr = server.address();
    resolveFn({ server, port: addr.port });
  }));
}

class CDP {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.id = 0;
    this.pending = new Map();
    this.errors = [];
    this.ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: ok, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || 'CDP error'));
        else ok(msg.result);
        return;
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        this.errors.push('EXCEPTION: ' + (msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text || '').slice(0, 200));
      }
      if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
        this.errors.push('console.error: ' + msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 200));
      }
      if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
        this.errors.push('LOG: ' + String(msg.params.entry.text).slice(0, 200));
      }
    });
  }
  ready() {
    return new Promise((ok, fail) => {
      this.ws.addEventListener('open', () => ok(), { once: true });
      this.ws.addEventListener('error', () => fail(new Error('WebSocket 连接失败')), { once: true });
    });
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((ok, fail) => {
      this.pending.set(id, { resolve: ok, reject: fail });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); fail(new Error('CDP 超时：' + method)); }
      }, 25000);
    });
  }
  close() { try { this.ws.close(); } catch { } }
}

const CHECK_H_JS = `(() => {
  const de = document.documentElement;
  const vw = de.clientWidth;
  const overflow = de.scrollWidth - vw;
  const clipped = (n) => {
    const r0 = n.getBoundingClientRect();
    let p = n.parentElement;
    while (p && p !== document.body) {
      const s = getComputedStyle(p);
      if (s.overflowY !== 'visible' || s.overflowX !== 'visible') {
        const pr = p.getBoundingClientRect();
        if (r0.bottom <= pr.top + 1 || r0.top >= pr.bottom - 1) return true;
      }
      p = p.parentElement;
    }
    return false;
  };
  const bad = [];
  for (const n of document.querySelectorAll('#main *')) {
    const r = n.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (clipped(n)) continue;
    if (r.right > vw + 1 || r.left < -1) {
      bad.push({ tag: n.tagName.toLowerCase(), cls: String(n.className || '').slice(0, 40), left: Math.round(r.left), right: Math.round(r.right) });
    }
  }
  window.scrollTo(0, de.scrollHeight);
  return { overflow, vw, bad: bad.slice(0, 10), title: document.title };
})()`;

const CHECK_NAV_JS = `(() => {
  const nav = document.querySelector('.tabbar');
  if (!nav) return { missing: true, covered: [] };
  const nr = nav.getBoundingClientRect();
  const clipped = (n) => {
    const r0 = n.getBoundingClientRect();
    let p = n.parentElement;
    while (p && p !== document.body) {
      const s = getComputedStyle(p);
      if (s.overflowY !== 'visible' || s.overflowX !== 'visible') {
        const pr = p.getBoundingClientRect();
        if (r0.bottom <= pr.top + 1 || r0.top >= pr.bottom - 1) return true;
      }
      p = p.parentElement;
    }
    return false;
  };
  const covered = [];
  for (const n of document.querySelectorAll('#main *')) {
    const r = n.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (clipped(n)) continue;
    if (r.bottom > nr.top + 1 && r.top < nr.bottom - 1) {
      covered.push({ tag: n.tagName.toLowerCase(), cls: String(n.className || '').slice(0, 40), top: Math.round(r.top), bottom: Math.round(r.bottom) });
    }
  }
  return { navTop: Math.round(nr.top), navHeight: Math.round(nr.height), covered: covered.slice(0, 10) };
})()`;

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  const { server, port } = await startServer();
  const base = 'http://127.0.0.1:' + port;

  const dbgPort = 9400 + Math.floor(Math.random() * 300);
  // Edge 的临时 profile 放在工作区内（E:\AI\tmp），避免被文件沙箱拦在系统临时目录外
  const userDir = join(OUT_ROOT, 'edge-profile-' + stamp);
  const proc = spawn(edge, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--hide-scrollbars', '--mute-audio', '--no-sandbox',
    '--remote-debugging-port=' + dbgPort, '--user-data-dir=' + userDir, 'about:blank',
  ], { stdio: 'ignore' });

  let wsUrl = null;
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch('http://127.0.0.1:' + dbgPort + '/json/list');
      const list = await res.json();
      const page = list.find((t) => t.type === 'page');
      if (page && page.webSocketDebuggerUrl) { wsUrl = page.webSocketDebuggerUrl; break; }
    } catch { /* not ready */ }
    await sleep(250);
  }
  if (!wsUrl) { proc.kill(); server.close(); throw new Error('Edge 调试端口没起来'); }

  const cdp = new CDP(wsUrl);
  await cdp.ready();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Log.enable');

  const results = [];
  for (const w of WIDTHS) {
    const [width, height] = w.split('x').map(Number);
    if (!width || !height) continue;
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: true });

    for (const p of PAGES) {
      cdp.errors.length = 0;
      await cdp.send('Page.navigate', { url: base + '/index.html?view=' + p.id });
      // 等 App 启动完成（boot 末尾会打 data-app-ready）
      let ready = false;
      for (let i = 0; i < 60; i += 1) {
        await sleep(300);
        const r = await cdp.send('Runtime.evaluate', {
          expression: "document.documentElement.dataset.appReady === '1'",
          returnByValue: true,
        });
        if (r && r.result && r.result.value === true) { ready = true; break; }
      }
      await sleep(350);

      const hres = await cdp.send('Runtime.evaluate', { expression: CHECK_H_JS, returnByValue: true });
      const h = (hres && hres.result && hres.result.value) || { overflow: -1, bad: [], title: '' };
      const nres = await cdp.send('Runtime.evaluate', { expression: CHECK_NAV_JS, returnByValue: true });
      const navInfo = (nres && nres.result && nres.result.value) || { covered: [] };

      // 回到顶部再截图（截图看的是首屏）
      await cdp.send('Runtime.evaluate', { expression: 'window.scrollTo(0,0)', returnByValue: true });
      await sleep(200);
      const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const file = join(OUT_DIR, width + '-' + p.id + '.png');
      await writeFile(file, Buffer.from(shot.data, 'base64'));

      // 再存一张整页长图（首屏之外的图表/单元进度也能逐张看）
      try {
        const metrics = await cdp.send('Page.getLayoutMetrics');
        const size = metrics.cssContentSize || metrics.contentSize;
        const fullHeight = Math.min(Math.ceil(size.height), 6000);
        const full = await cdp.send('Page.captureScreenshot', {
          format: 'png', captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: Math.ceil(size.width), height: fullHeight, scale: 1 },
        });
        await writeFile(join(OUT_DIR, width + '-' + p.id + '-full.png'), Buffer.from(full.data, 'base64'));
      } catch (e) { /* 长图失败不影响验收 */ }

      const titleOk = String(h.title || '').includes(p.name);
      const ok = ready && (h.overflow <= 0) && !h.bad.length && !navInfo.covered.length && cdp.errors.length === 0 && titleOk;
      results.push({
        width, page: p.id, name: p.name, ok, ready,
        title: h.title || '', titleOk,
        overflow: h.overflow,
        overflowElements: h.bad,
        coveredByNav: navInfo.covered || [],
        consoleErrors: cdp.errors.slice(0, 5),
        shot: file,
      });
      const why = [];
      if (!ready) why.push('未就绪');
      if (h.overflow > 0) why.push('溢出 ' + h.overflow + 'px');
      if (h.bad.length) why.push('越界元素 ' + h.bad.length);
      if ((navInfo.covered || []).length) why.push('被底栏遮挡 ' + navInfo.covered.length);
      if (cdp.errors.length) why.push('控制台报错 ' + cdp.errors.length);
      if (!titleOk) why.push('标题不符');
      console.log((ok ? 'OK   ' : 'FAIL ') + width + 'px ' + p.name + (ok ? '' : '  ← ' + why.join('、')));
    }
  }

  cdp.close();
  try { proc.kill(); } catch { }
  server.close();
  await sleep(300);
  await rm(userDir, { recursive: true, force: true }).catch(() => {});

  const failed = results.filter((x) => !x.ok);
  const summary = {
    at: new Date().toISOString(),
    url: base,
    outDir: OUT_DIR,
    checked: results.length,
    failed: failed.length,
    results,
  };
  await writeFile(join(OUT_DIR, 'layout.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log('\n截图目录：' + OUT_DIR);
  if (failed.length) {
    console.error('LAYOUT FAIL: ' + failed.length + ' 个页面有问题');
    process.exit(1);
  }
  console.log('LAYOUT OK');
}

main().catch((e) => {
  console.error('LAYOUT ENV ERROR:', e && e.message ? e.message : e);
  process.exit(2);
});