'use strict';
// v1.15.0: ajustes gravados no evento "input" (sem precisar de "change") e duas abas sem se sobrescreverem.
// Roda o app de verdade num Chrome headless (CDP). Sem Chrome instalado, o teste é pulado.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CHROME, sleep, withBrowser } = require('./browser.js');

const settingsOf = (t) => t.ev("JSON.parse(localStorage.getItem('fieldplanner.v1') || '{}').settings || null");

test('ajustes: raio alterado só por "input" sobrevive ao recarregar; outra aba não sobrescreve', { skip: !CHROME && 'sem Chrome', timeout: 60000 }, () => withBrowser(async ({ newTab }) => {
  const a = await newTab();
    await a.ready();
    await a.ev("localStorage.clear()");
    await a.send('Page.reload'); await sleep(500); await a.ready();
    // só "input" (o campo continua com foco: nenhum "change")
    await a.ev("(() => { const r = document.querySelector('#cfgRadius'); r.focus(); r.value = '100000'; r.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await sleep(600); // a gravação do "input" espera 400 ms parado
    assert.equal((await settingsOf(a)).radius, 100000);
    await a.send('Page.reload'); await sleep(500); await a.ready();
    assert.equal(await a.ev("document.querySelector('#cfgRadius').value"), '100000');
    assert.equal((await settingsOf(a)).radius, 100000);

    // segunda aba aberta; a primeira liga "Simular sem chaves"; a segunda grava outro ajuste e não pode desfazer o da primeira
    const b = await newTab();
    await b.ready();
    await a.ev("(() => { const c = document.querySelector('#cfgSimulate'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await sleep(300);
    assert.equal(await b.ev("document.querySelector('#cfgSimulate').checked"), true, 'a outra aba recarregou o estado');
    await b.ev("(() => { const m = document.querySelector('#cfgMaxOut'); m.value = '7'; m.dispatchEvent(new Event('change', { bubbles: true })); })()");
    await sleep(300);
    const s = await settingsOf(a);
    assert.deepEqual([s.radius, s.simulate, s.maxOut], [100000, true, 7]);
}));
