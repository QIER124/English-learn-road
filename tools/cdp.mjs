// 用 CDP 驱动无头 Edge：截图 + 取控制台错误 + 执行表达式
// 用法: node tools/cdp.mjs <url> <out.png> [expression] [waitMs]
import fs from 'node:fs';

const [url, out, expr, waitMs] = process.argv.slice(2);
const wait = Number(waitMs || 4500);

const targets = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = targets.find((t) => t.type === 'page');
if (!page) throw new Error('没有找到页面');

const ws = new WebSocket(page.webSocketDebuggerUrl);
let seq = 0;
const pending = new Map();
const errors = [];

ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    errors.push('EXCEPTION: ' + (d.exception?.description || d.text));
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' ');
    errors.push(`console.${msg.params.type}: ${text}`);
  }
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    errors.push('LOG: ' + msg.params.entry.text);
  }
});

const send = (method, params = {}) => new Promise((resolve) => {
  const id = ++seq;
  pending.set(id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});

await new Promise((r) => ws.addEventListener('open', r, { once: true }));

await send('Runtime.enable');
await send('Log.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', {
  width: 430, height: 900, deviceScaleFactor: 2, mobile: true,
});
await send('Page.navigate', { url });
await new Promise((r) => setTimeout(r, wait));

const text = await send('Runtime.evaluate', { expression: 'document.body.innerText', returnByValue: true });
console.log('--- 页面文字 ---');
console.log((text.result?.value || '').slice(0, 1200));

if (expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  console.log('--- 表达式结果 ---');
  console.log(JSON.stringify(r.result?.value ?? r.exceptionDetails?.text, null, 1).slice(0, 3000));
}

const shot = await send('Page.captureScreenshot', { format: 'png' });
fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
console.log('--- 截图 ---', out);

if (errors.length) {
  console.log('--- 控制台错误 ---');
  console.log(errors.slice(0, 20).join('\n'));
} else {
  console.log('--- 控制台无错误 ---');
}
ws.close();
process.exit(0);
