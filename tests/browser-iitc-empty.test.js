'use strict';
// v1.15.0 (revisão): Draw Tools sem nenhum link com "Manter a ordem do desenho" marcada não quebra a prévia.
const test = require('node:test');
const assert = require('node:assert/strict');
const { CHROME, sleep, withBrowser } = require('./browser.js');

test('prévia na ordem do desenho sem links: sem exceção, botões de gravar plano e bloqueadores desligados', { skip: !CHROME && 'sem Chrome', timeout: 60000 }, () => withBrowser(async ({ newTab }) => {
  const t = await newTab();
  await t.ready();
  await t.send('Runtime.enable');
  const errors = [];
  t.ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.text); });
  const analyze = async (items, check) => {
    await t.ev("document.querySelector('#iitcBtn').click()");
    await t.ev('document.querySelector("#iitcDlg form").elements.text.value = ' + JSON.stringify(JSON.stringify(items)));
    await t.ev("document.querySelector('#iitcParseBtn').click()");
    await sleep(200);
    if (check) await t.ev("(() => { const c = document.querySelector('#iitcOrder'); c.checked = true; c.dispatchEvent(new Event('change')); })()");
    await sleep(200);
    return { summary: await t.ev("document.querySelector('#iitcSummary').textContent"), plan: await t.ev("document.querySelector('#iitcSavePlan').disabled"),
      blk: await t.ev("document.querySelector('#iitcSaveBlockers').disabled") };
  };
  // só marcadores, caixa marcada à mão
  let r = await analyze([{ type: 'marker', latLng: { lat: -10, lng: -40 } }, { type: 'marker', latLng: { lat: -10.01, lng: -40 } }], true);
  assert.match(r.summary, /nenhum link para a ordem do desenho/);
  assert.deepEqual([r.plan, r.blk], [true, true]);
  await t.ev("document.querySelector('#iitcDlg').close('cancel')");
  // linha de 2 pontos com as duas pontas no mesmo portal (< 15 m): caixa já vem marcada
  r = await analyze([{ type: 'polyline', latLngs: [{ lat: -10, lng: -40 }, { lat: -10.00001, lng: -40 }] }], false);
  assert.equal(await t.ev("document.querySelector('#iitcOrder').checked"), true);
  assert.match(r.summary, /nenhum link para a ordem do desenho/);
  assert.deepEqual(errors, []);
}));
