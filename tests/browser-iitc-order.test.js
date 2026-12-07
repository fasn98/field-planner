'use strict';
// v1.15.0, no app de verdade (Chrome headless): Importar JSON → Importar do IITC com "Manter a ordem do desenho" →
// Gravar como plano → Modo em campo. Usa o caso real do dono (tests/fixtures-local): sem ele, ou sem Chrome, pula.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { CHROME, sleep, withBrowser } = require('./browser.js');

const FIX = path.join(__dirname, 'fixtures-local');
const DB = path.join(FIX, 'campo-belo-3h30.json'), DRAW = path.join(FIX, 'campo-belo-3h30-sequencia-drawtools.json');
const HAS = fs.existsSync(DB) && fs.existsSync(DRAW);
const skip = !CHROME ? 'sem Chrome' : !HAS ? 'sem a fixture local' : false;

test('Campo Belo 3h30 no app: ordem do desenho grava 56 links, 42 campos e 22 paradas; modo em campo segue a ordem', { skip, timeout: 90000 }, () => withBrowser(async ({ newTab }) => {
  const t = await newTab();
  await t.ready();
  await t.ev('localStorage.clear()');
  await t.send('Page.reload'); await sleep(500); await t.ready();
  // Ajustes → Importar JSON (o arquivo pelo input, como o usuário faz)
  const doc = await t.send('DOM.getDocument');
  const q = await t.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#importFile' });
  await t.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [DB] });
  for (let i = 0; i < 50 && (await t.ev("(JSON.parse(localStorage.getItem('fieldplanner.v1')||'{}').portals||[]).length")) < 22; i++) await sleep(100);
  assert.equal(await t.ev("JSON.parse(localStorage.getItem('fieldplanner.v1')).portals.length"), 22);

  // 📐 Importar do IITC: cola a sequência e analisa
  const text = fs.readFileSync(DRAW, 'utf8');
  await t.ev("document.querySelector('#iitcBtn').click()");
  await t.ev('document.querySelector("#iitcDlg form").elements.text.value = ' + JSON.stringify(text));
  await t.ev("document.querySelector('#iitcParseBtn').click()");
  await sleep(300);
  assert.equal(await t.ev("document.querySelector('#iitcOrder').checked"), true, 'ligada por padrão: só linhas de 2 pontos');
  const summary = await t.ev("document.querySelector('#iitcSummary').textContent");
  const warnOn = await t.ev("document.querySelector('#iitcWarn').textContent");
  assert.match(summary, /22 portais.*ordem do desenho: 56 de 56 links · 42 campos · 22 paradas/);
  assert.match(summary, /maior demanda de chaves: 8/);
  assert.equal(warnOn, '', 'nenhum erro de validação');

  // desligada: volta o comportamento de antes (reordena e corta)
  await t.ev("(() => { const c = document.querySelector('#iitcOrder'); c.checked = false; c.dispatchEvent(new Event('change')); })()");
  const warnOff = await t.ev("document.querySelector('#iitcWarn').textContent");
  assert.match(warnOff, /o jogo fecha 15 campo\(s\), não 42/);
  assert.match(warnOff, /fica com 33 de 56/);
  await t.ev("(() => { const c = document.querySelector('#iitcOrder'); c.checked = true; c.dispatchEvent(new Event('change')); })()");

  // Gravar como plano
  await t.ev("document.querySelector('#iitcSavePlan').click()");
  await sleep(500);
  const rec = await t.ev("JSON.parse(localStorage.getItem('fieldplanner.v1')).plan");
  assert.equal(rec.pinned, true);
  assert.equal(rec.result.manualOrder, true);
  assert.deepEqual([rec.result.links.length, rec.result.fields.length, rec.result.steps.length], [56, 42, 22]);
  assert.deepEqual(rec.result.links.map((l) => l.n), Array.from({ length: 56 }, (_, i) => i + 1));
  // recarregar não muda nada (plano fixado restaurado como está)
  await t.send('Page.reload'); await sleep(500); await t.ready();
  const rec2 = await t.ev("JSON.parse(localStorage.getItem('fieldplanner.v1')).plan");
  assert.deepEqual(rec2.result.steps.map((s) => s.portal), rec.result.steps.map((s) => s.portal));

  // Modo em campo: 1º passo é capturar + farmar; depois o link #1 do desenho
  await t.ev("document.querySelector('#startBtn').click()");
  await sleep(300);
  assert.match(await t.ev("document.querySelector('#fStep').textContent"), /Passo 1 de 22 · capturar \+ farmar/);
  await t.ev("document.querySelector('#fDone').click()");
  await sleep(200);
  assert.match(await t.ev("document.querySelector('#fStep').textContent"), /Passo 1 de 21 · link #1$/);
  const first = rec.result.steps[1].links[0];
  const names = await t.ev("Object.fromEntries(JSON.parse(localStorage.getItem('fieldplanner.v1')).portals.map(p => [p.id, p.nome]))");
  assert.match(await t.ev("document.querySelector('#fLink').textContent"), new RegExp('#1' + names[first.from].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
}));
