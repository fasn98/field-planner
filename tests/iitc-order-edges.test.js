'use strict';
// v1.15.0: bordas de buildOrderedPlan (iitcimport.js). Dados sintéticos; nada de fixtures-local.
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../iitcimport.js');
const { at } = require('./helpers.js');

const line = (a, b) => ({ type: 'polyline', latLngs: [{ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }] });
const portal = (id, nome, p) => ({ id, nome, lat: p.lat, lng: p.lng, nivel: 1, chaves: 0 });
function run(portals, lines, extra) {
  const d = Object.assign({ portals, blockers: [], done: [], excluded: [], coveredManual: [], maxOut: 8, maxKeys: 8 }, extra || {});
  const an = I.analyze(I.parse(JSON.stringify(lines)), portals, d.blockers, { maxOut: 8, maxKeys: 8 });
  return { an, bp: I.buildOrderedPlan(an, d) };
}
const sig = (r) => r.links.map((l) => l.from + '>' + l.to);

const A = at(0, 0), B = at(1000, 0), C = at(500, 800), D = at(500, 300), E = at(500, -400);
const P = [portal('a', 'A', A), portal('b', 'B', B), portal('c', 'C', C), portal('d', 'D', D), portal('e', 'E', E)];

test('link repetido no arquivo (mesma direção): só o primeiro entra no plano', () => {
  const { bp } = run(P, [line(A, B), line(A, B)]);
  assert.deepEqual(sig(bp.result), ['a>b']);
});

test('link repetido no arquivo (direção invertida): só o primeiro entra no plano', () => {
  const { bp } = run(P, [line(A, B), line(B, A)]);
  assert.deepEqual(sig(bp.result), ['a>b']);
});

test('link repetido no arquivo: é fundido na análise, sem erro e sem link duplicado', () => {
  const { an, bp } = run(P, [line(A, B), line(A, B), line(B, A)]);
  assert.equal(an.edges.length, 1);
  assert.deepEqual(bp.invalid, []);
  assert.equal(bp.result.links.length, 1);
});

test('link já feito (done): não entra no plano, não é erro e conta em alreadyDone', () => {
  const { bp } = run(P, [line(A, B), line(B, C)], { done: [{ from: 'a', to: 'b' }] });
  assert.equal(bp.alreadyDone, 1);
  assert.deepEqual(bp.invalid, []);
  assert.deepEqual(sig(bp.result), ['b>c']);
});

test('link já feito na direção inversa também conta como feito', () => {
  const { bp } = run(P, [line(A, B)], { done: [{ from: 'b', to: 'a' }] });
  assert.equal(bp.alreadyDone, 1);
  assert.deepEqual(sig(bp.result), []);
});

test('link já feito: cruzar com ele marca erro "cruza o link feito"', () => {
  const { bp } = run(P, [line(C, E)], { done: [{ from: 'a', to: 'b' }] });
  assert.equal(bp.invalid.length, 1);
  assert.match(bp.invalid[0].errors.map((e) => e.text).join(';'), /cruza o link feito A – B/);
});

test('link já feito cobre campo: origem dentro dele é marcada', () => {
  const { bp } = run(P, [line(D, A)], { done: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }] });
  assert.ok(bp.invalid[0] && bp.invalid[0].errors.some((e) => e.text === 'origem dentro de campo'), JSON.stringify(bp.invalid));
});

test('par marcado como falho (excluded): inválido com motivo, nas duas direções', () => {
  for (const ex of [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }]) {
    const { bp } = run(P, [line(A, B)], { excluded: [ex] });
    assert.equal(bp.result.links.length, 0);
    assert.deepEqual(bp.invalid[0].errors.map((e) => e.kind), ['falho']);
  }
});

test('bloqueador segmento cruzado: marcado e fora do plano', () => {
  const seg = { id: 's', tipo: 'segmento', a: at(-200, 400), b: at(1200, 400), origem: 'inimigo', nota: 'rua' };
  const { bp } = run(P, [line(A, C), line(E, D)], { blockers: [seg] });
  // A→C cruza y=400; E→D (y de -400 a 300) não cruza
  assert.deepEqual(sig(bp.result), ['e>d']);
  assert.equal(bp.invalid.length, 1);
  assert.equal(bp.invalid[0].order, 1);
  assert.match(bp.invalid[0].errors[0].text, /cruza o bloqueador inimigo \(segmento: rua\)/);
});

test('bloqueador segmento aliado é nomeado como aliado', () => {
  const seg = { id: 's', tipo: 'segmento', a: at(-200, 400), b: at(1200, 400), origem: 'aliado' };
  const { bp } = run(P, [line(A, C)], { blockers: [seg] });
  assert.match(bp.invalid[0].errors[0].text, /bloqueador aliado \(segmento: segmento\)/);
});

test('portal novo (não cadastrado antes) só como destino: ganha parada de captura e entra nas chaves', () => {
  const novo = portal('n1', 'Novo', at(500, -400));
  const base = P.filter((p) => p.id !== 'e').concat([novo]);
  const { bp } = run(base, [line(A, novo)]);
  const r = bp.result;
  assert.deepEqual(r.steps.map((s) => s.portal + (s.capture ? '*' : '')), ['n1*', 'a']);
  assert.equal(r.steps[0].links.length, 0);
  assert.deepEqual(r.keysUsed.map((k) => [k.portal, k.used, k.have]), [['n1', 1, 0]]);
  assert.deepEqual(r.keysMissing.map((k) => k.portal), ['n1']);
});

test('portal do arquivo que não está em data.portals é ignorado sem quebrar', () => {
  const an = I.analyze(I.parse(JSON.stringify([line(A, B)])), P, [], { maxOut: 8, maxKeys: 8 });
  const only = P.filter((p) => p.id !== 'b');
  let bp;
  assert.doesNotThrow(() => { bp = I.buildOrderedPlan(an, { portals: only, blockers: [], done: [], excluded: [], coveredManual: [], maxOut: 8, maxKeys: 8 }); });
  assert.equal(bp.result.links.length, 0);
});

test('várias paradas da mesma origem não seguidas: cada trecho vira uma parada própria, a ordem dos links não muda', () => {
  // A→B, depois C→D (D fica longe do triângulo), depois A→E
  const F = at(2000, 0), G2 = at(2000, 800);
  const PP = P.concat([portal('f', 'F', F), portal('g', 'G', G2)]);
  const { bp } = run(PP, [line(A, B), line(F, G2), line(A, E)]);
  const r = bp.result;
  assert.deepEqual(sig(r), ['a>b', 'f>g', 'a>e']);
  assert.deepEqual(r.links.map((l) => l.n), [1, 2, 3]);
  const stops = r.steps.filter((s) => !s.capture);
  assert.deepEqual(stops.map((s) => s.portal + s.links.length), ['a1', 'f1', 'a1']);
  // todo link está em exatamente uma parada e na ordem do arquivo
  assert.deepEqual(r.steps.flatMap((s) => s.links.map((l) => l.n)), [1, 2, 3]);
});

test('parada de captura nunca vem depois do primeiro link que a usa como destino', () => {
  const { bp } = run(P, [line(A, B), line(A, C), line(D, A), line(D, B)]);
  const seenAt = {};
  bp.result.steps.forEach((s, i) => { if (seenAt[s.portal] === undefined) seenAt[s.portal] = i; });
  bp.result.steps.forEach((s, i) => s.links.forEach((l) => assert.ok(seenAt[l.to] < i || s.portal === l.to, 'destino ' + l.to + ' sem parada antes do link ' + l.n)));
});

test('somas do plano: distância é a soma das caminhadas e cada link está em exatamente uma parada', () => {
  const { bp } = run(P, [line(D, A), line(D, B), line(D, C)]);
  const r = bp.result;
  assert.equal(r.distance, r.steps.reduce((a, s) => a + s.walk, 0));
  assert.equal(r.steps[0].walk, 0);
  assert.equal(r.steps.reduce((a, s) => a + s.links.length, 0), r.links.length);
});

test('arquivo sem nenhuma linha: a leitura recusa com erro claro, antes de chegar ao plano', () => {
  assert.throws(() => I.parse(JSON.stringify([])), /Nada aproveitável/);
});
