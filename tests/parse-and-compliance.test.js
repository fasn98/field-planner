'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../geo.js');

test('extrai coordenadas de links e textos comuns', () => {
  const cases = [
    ['https://www.openstreetmap.org/?mlat=-23.5&mlon=-46.6#map=17/-23.55052/-46.63331&ll=-23.55052,-46.63331', -23.55052, -46.63331],
    ['https://maps.google.com/?q=-23.561414,-46.655881', -23.561414, -46.655881],
    ['https://www.google.com/maps/place/X/@-22.951916,-43.210487,17z', -22.951916, -43.210487],
    ['https://example.org/?pll=-15.799700,-47.864200', -15.7997, -47.8642],
    ['geo:-3.731862,-38.526669', -3.731862, -38.526669],
    ['Praça XV -22.9028, -43.1729', -22.9028, -43.1729],
    ['https://example.org/?lat=-30.0346&lng=-51.2177', -30.0346, -51.2177]
  ];
  for (const [txt, lat, lng] of cases) {
    const r = G.parseCoords(txt);
    assert.ok(r, `não extraiu de ${txt}`);
    assert.ok(Math.abs(r.lat - lat) < 1e-6 && Math.abs(r.lng - lng) < 1e-6, `${txt} → ${JSON.stringify(r)}`);
  }
});

test('texto sem coordenadas devolve null', () => {
  assert.equal(G.parseCoords('https://example.org/portal/abc123'), null);
  assert.equal(G.parseCoords(''), null);
});

// Conformidade: nenhum arquivo de código do app referencia domínios da Niantic.
test('código do app não contém domínios da Niantic', () => {
  const root = path.join(__dirname, '..');
  const files = ['index.html', 'app.js', 'geo.js', 'optimizer.js', 'plan.js', 'matching.js', 'printread.js', 'intelprint.js', 'iitcimport.js', 'worker.js', 'sw.js', 'manifest.webmanifest'];
  const forbidden = /(ingress\.com|nianticlabs\.com|nianticspatial\.com|niantic\.com)/i;
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    assert.equal(forbidden.test(src), false, `${f} referencia domínio proibido`);
  }
});

test('CSP da página: tiles do OSM em img-src e só a API da Anthropic em connect-src', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const m = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(m, 'CSP ausente');
  const csp = m[1];
  assert.match(csp, /default-src 'self'/);
  const dirs = Object.fromEntries(csp.split(';').map(d => d.trim()).filter(Boolean).map(d => { const [k, ...v] = d.split(/\s+/); return [k, v]; }));
  for (const [dir, vals] of Object.entries(dirs)) {
    for (const h of vals.filter(v => /^https:/.test(v))) {
      if (dir === 'img-src') assert.equal(h, 'https://tile.openstreetmap.org', `host inesperado em img-src: ${h}`);
      else if (dir === 'connect-src') assert.equal(h, 'https://api.anthropic.com', `host inesperado em connect-src: ${h}`);
      else assert.fail(`host ${h} em ${dir}`);
    }
  }
  assert.deepEqual(dirs['connect-src'], ["'self'", 'https://api.anthropic.com']);
});

test('a única chamada de rede fora da origem é para a API da Anthropic, em printread.js', () => {
  const root = path.join(__dirname, '..');
  for (const f of ['app.js', 'geo.js', 'optimizer.js', 'plan.js', 'matching.js', 'printread.js', 'intelprint.js', 'iitcimport.js', 'worker.js', 'sw.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    // www.google.com/maps só aparece como link que o usuário abre (rota do plano, v1.7.0); o app não faz a requisição
    const urls = (src.match(/https:\/\/[a-z0-9.\-]+/gi) || []).filter(u => !/openstreetmap\.org$|^https:\/\/www\.google\.com$|api\.anthropic\.com$/.test(u));
    assert.deepEqual(urls, [], `${f} cita host inesperado`);
    if (f !== 'printread.js') assert.ok(!/api\.anthropic\.com/.test(src), `${f} chama a API fora de printread.js`);
  }
});

// O service worker serve o app de um cache por VERSION: publicar código sem trocar a VERSION do
// sw.js deixaria os usuários presos na versão antiga.
test('VERSION do app.js e do sw.js andam juntas', () => {
  const root = path.join(__dirname, '..');
  const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8').match(/var VERSION = '([^']+)'/)[1];
  const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8').match(/var VERSION = 'fp-v([^']+)'/)[1];
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  assert.equal(sw, app, 'sw.js e app.js com VERSION diferentes');
  assert.equal(pkg, app, 'package.json e app.js com versão diferente');
});

test('intelprint.js (print do Intel) não faz nenhuma requisição: sem fetch, XHR, import nem URL', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'intelprint.js'), 'utf8');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|importScripts|WebSocket|sendBeacon|https?:\/\//.test(src));
});

test('iitcimport.js (importar do IITC) não faz nenhuma requisição e não cita domínio do jogo', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'iitcimport.js'), 'utf8');
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|importScripts|WebSocket|sendBeacon|EventSource|https?:\/\//.test(src));
  assert.ok(!/(ingress\.com|nianticlabs\.com|nianticspatial\.com|niantic\.com|iitc\.app|iitc\.me)/i.test(src));
  // só lat, lng e label saem da leitura: nenhum campo do arquivo é copiado por inteiro
  assert.ok(!/\.guid\b|\.owner\b|\.team\b|\.timestamp\b|\.color\b/.test(src), 'lê campo que devia ser descartado');
  assert.ok(!/Object\.assign\(\s*\{\s*\}\s*,\s*(b|it|item|folder)\b/.test(src));
});

test('index.html carrega iitcimport.js e o sw.js o põe no cache', () => {
  const root = path.join(__dirname, '..');
  assert.match(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), /<script src="iitcimport\.js"><\/script>/);
  assert.match(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'), /'iitcimport\.js'/);
});
