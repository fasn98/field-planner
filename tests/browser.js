'use strict';
// Chrome headless (CDP) para os testes que precisam do app de verdade. Sem Chrome, CHROME fica vazio e o teste pula.
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', process.env.CHROME_BIN].filter(Boolean).find((p) => fs.existsSync(p));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function serve() {
  const srv = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((r) => srv.listen(0, '127.0.0.1', () => r(srv)));
}

async function launch() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-chrome-'));
  const proc = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + dir, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' });
  const portFile = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
  const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
  return { proc, dir, port };
}

/** Uma aba com CDP: navegar e avaliar JS. */
async function tab(port, wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const send = (method, params) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const ready = async () => { for (let i = 0; i < 100; i++) { if (await ev("document.readyState === 'complete' && !!document.querySelector('#cfgRadius')")) return; await sleep(100); } throw new Error('app não carregou'); };
  return { ws, send, ev, ready };
}

async function newTab(port, url) {
  const r = await fetch('http://127.0.0.1:' + port + '/json/new?' + encodeURIComponent(url), { method: 'PUT' });
  const t = await r.json();
  return tab(port, t.webSocketDebuggerUrl);
}


/** Abre Chrome e servidor; fn recebe { url, newTab }. Fecha tudo no fim. */
async function withBrowser(fn) {
  const srv = await serve();
  const url = 'http://127.0.0.1:' + srv.address().port + '/index.html';
  const ch = await launch();
  const tabs = [];
  try {
    return await fn({ url, newTab: async (u) => { const t = await newTab(ch.port, u || url); tabs.push(t); return t; } });
  } finally {
    tabs.forEach((t) => { try { t.ws.close(); } catch (e) { /* já fechada */ } });
    ch.proc.kill('SIGKILL');
    srv.close();
    await sleep(200);
    fs.rmSync(ch.dir, { recursive: true, force: true });
  }
}

module.exports = { CHROME, sleep, withBrowser };
