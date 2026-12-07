'use strict';
// v1.15.0, no app de verdade (Chrome headless): ↶ Desfazer depois de "Feito" numa parada "capturar + farmar".
// Dados sintéticos (nenhuma fixture local). Sem Chrome, o teste é pulado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CHROME, sleep, withBrowser } = require('./browser.js');
const { at } = require('./helpers.js');

const A = at(0, 0), B = at(1000, 0), C = at(500, 800), D = at(500, 300);
const portals = [['pa', 'Alfa', A], ['pb', 'Bravo', B], ['pc', 'Charlie', C], ['pd', 'Delta', D]]
  .map(([id, nome, p]) => ({ id, nome, lat: p.lat, lng: p.lng, nivel: 8, chaves: 3, faccao: 'E', observacao: '' }));
const ll = (p) => ({ lat: p.lat, lng: p.lng });
const draw = [[D, A], [D, B], [D, C], [A, B], [B, C], [C, A]].map(([a, b]) => ({ type: 'polyline', latLngs: [ll(a), ll(b)] }));

const state = (t) => t.ev("(() => { const s = JSON.parse(localStorage.getItem('fieldplanner.v1')); return { done: s.done.length, chaves: s.portals.map(p => p.chaves), steps: s.plan.result.steps.length }; })()");

test('campo: ↶ depois de Feito numa parada de captura devolve a parada, sem mexer em feitos nem chaves', { skip: !CHROME && 'sem Chrome', timeout: 90000 }, () => withBrowser(async ({ newTab }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-undo-'));
  const dbFile = path.join(dir, 'db.json');
  fs.writeFileSync(dbFile, JSON.stringify({ version: 1, portals, blockers: [], done: [], coveredManual: [] }));
  try {
    const t = await newTab();
    await t.ready();
    await t.ev('localStorage.clear()');
    await t.send('Page.reload'); await sleep(500); await t.ready();
    const doc = await t.send('DOM.getDocument');
    const q = await t.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#importFile' });
    await t.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [dbFile] });
    for (let i = 0; i < 50 && (await t.ev("(JSON.parse(localStorage.getItem('fieldplanner.v1')||'{}').portals||[]).length")) < 4; i++) await sleep(100);
    await t.ev("document.querySelector('#iitcBtn').click()");
    await t.ev('document.querySelector("#iitcDlg form").elements.text.value = ' + JSON.stringify(JSON.stringify(draw)));
    await t.ev("document.querySelector('#iitcParseBtn').click()");
    await sleep(300);
    assert.equal(await t.ev("document.querySelector('#iitcOrder').checked"), true);
    await t.ev("document.querySelector('#iitcSavePlan').click()");
    await sleep(500);
    const before = await state(t);
    assert.equal(before.steps, 7); // a*, b*, c*, d, a, b, c
    await t.ev("document.querySelector('#startBtn').click()");
    await sleep(300);
    const step = () => t.ev("document.querySelector('#fStep').textContent");
    const target = () => t.ev("document.querySelector('#fTarget').textContent");
    assert.match(await step(), /Passo 1 de 7 · capturar \+ farmar/);
    assert.match(await target(), /Alfa/);

    await t.ev("document.querySelector('#fDone').click()");
    await sleep(200);
    assert.match(await step(), /Passo 1 de 6 · capturar \+ farmar/);
    assert.match(await target(), /Bravo/);
    const mid = await state(t);
    assert.equal(mid.done, 0, 'capturar não registra link feito');
    assert.deepEqual(mid.chaves, before.chaves, 'capturar não gasta chave');

    await t.ev("document.querySelector('#fUndo').click()");
    await sleep(300);
    assert.match(await step(), /Passo 1 de 7 · capturar \+ farmar/, 'a parada de captura voltou');
    assert.match(await target(), /Alfa/);
    assert.deepEqual(await state(t), before);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}));

test('campo: ↶ depois de um link feito logo após as capturas volta o link, não a captura', { skip: !CHROME && 'sem Chrome', timeout: 90000 }, () => withBrowser(async ({ newTab }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-undo-'));
  const dbFile = path.join(dir, 'db.json');
  fs.writeFileSync(dbFile, JSON.stringify({ version: 1, portals, blockers: [], done: [], coveredManual: [] }));
  try {
    const t = await newTab();
    await t.ready();
    await t.ev('localStorage.clear()');
    await t.send('Page.reload'); await sleep(500); await t.ready();
    const doc = await t.send('DOM.getDocument');
    const q = await t.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#importFile' });
    await t.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [dbFile] });
    for (let i = 0; i < 50 && (await t.ev("(JSON.parse(localStorage.getItem('fieldplanner.v1')||'{}').portals||[]).length")) < 4; i++) await sleep(100);
    await t.ev("document.querySelector('#iitcBtn').click()");
    await t.ev('document.querySelector("#iitcDlg form").elements.text.value = ' + JSON.stringify(JSON.stringify(draw)));
    await t.ev("document.querySelector('#iitcParseBtn').click()");
    await sleep(300);
    await t.ev("document.querySelector('#iitcSavePlan').click()");
    await sleep(500);
    await t.ev("document.querySelector('#startBtn').click()");
    await sleep(300);
    for (let i = 0; i < 3; i++) { await t.ev("document.querySelector('#fDone').click()"); await sleep(150); }
    const step = () => t.ev("document.querySelector('#fStep').textContent");
    assert.match(await step(), /Passo 1 de 4 · link #1$/);
    await t.ev("document.querySelector('#fDone').click()");
    await sleep(300);
    assert.equal((await state(t)).done, 1);
    await t.ev("document.querySelector('#fUndo').click()");
    await sleep(300);
    assert.equal((await state(t)).done, 0, 'o link feito foi desfeito');
    assert.match(await step(), /Passo 1 de 4 · link #1$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}));
