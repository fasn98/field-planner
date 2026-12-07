'use strict';
// v1.15.0: "Manter a ordem do desenho" — plano do Draw Tools gravado na ordem das linhas, sem reordenar nem cortar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const I = require('../iitcimport.js');
const FPPlan = require('../plan.js');
const { at } = require('./helpers.js');

const line = (a, b) => ({ type: 'polyline', latLngs: [{ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }] });
const portal = (id, nome, p) => ({ id, nome, lat: p.lat, lng: p.lng, nivel: 1, chaves: 0 });
const data = (portals, extra) => Object.assign({ portals, blockers: [], done: [], excluded: [], coveredManual: [], maxOut: 8, maxKeys: 8 }, extra || {});
function ordered(portals, lines, extra) {
  const an = I.analyze(I.parse(JSON.stringify(lines)), portals, (extra && extra.blockers) || [], { maxOut: 8, maxKeys: 8 });
  return { an, bp: I.buildOrderedPlan(an, data(portals, extra)) };
}

// triângulo A B C (~1 km, longe para o alcance de L1) com D dentro
const A = at(0, 0), B = at(1000, 0), C = at(500, 800), D = at(500, 300);
const P4 = [portal('a', 'A', A), portal('b', 'B', B), portal('c', 'C', C), portal('d', 'D', D)];

test('isSequence: só Draw Tools com linhas de 2 pontos', () => {
  assert.equal(I.isSequence(I.parse(JSON.stringify([line(A, B), line(B, C)]))), true);
  assert.equal(I.isSequence(I.parse(JSON.stringify([line(A, B), { type: 'polyline', latLngs: [A, B, C] }]))), false);
  assert.equal(I.isSequence(I.parse(JSON.stringify([line(A, B), { type: 'polygon', latLngs: [A, B, C] }]))), false);
  assert.equal(I.isSequence(I.parse(JSON.stringify([line(A, B), { type: 'marker', latLng: D }]))), false);
  assert.equal(I.isSequence(I.parse(JSON.stringify({ portals: { x: { bkmrk: { 1: { latlng: '0,0', label: 'X' } } } } }))), false);
});

test('ordem válida: links na ordem e na direção do arquivo, campos pela regra do jogo, sem filtro de alcance', () => {
  // D sai para os três cantos; depois o contorno: cada lado fecha o campo com D
  const { bp } = ordered(P4, [line(D, A), line(D, B), line(D, C), line(A, B), line(B, C), line(C, A)]);
  const r = bp.result;
  assert.deepEqual(bp.invalid, []);
  assert.deepEqual(r.links.map((l) => l.from + '>' + l.to), ['d>a', 'd>b', 'd>c', 'a>b', 'b>c', 'c>a']);
  assert.deepEqual(r.links.map((l) => l.fields), [0, 0, 0, 1, 1, 1]);
  assert.equal(r.fields.length, 3);
  assert.equal(r.manualOrder, true);
  // paradas: capturar + farmar A, B e C (destinos antes de serem origem), na ordem do 1º uso; depois D e o contorno
  assert.deepEqual(r.steps.map((s) => s.portal + (s.capture ? '*' : '') + s.links.length), ['a*0', 'b*0', 'c*0', 'd3', 'a1', 'b1', 'c1']);
});

test('origem dentro de campo: trocar a ordem para o contorno vir antes marca o link de D', () => {
  const { bp } = ordered(P4, [line(A, B), line(B, C), line(C, A), line(D, A)]);
  // A→B e B→C não fecham nada; C→A fecha o grande, que cobre D
  assert.equal(bp.result.fields.length, 1);
  assert.equal(bp.invalid.length, 1);
  assert.equal(bp.invalid[0].order, 4);
  assert.ok(bp.invalid[0].errors.some((e) => e.text === 'origem dentro de campo'), JSON.stringify(bp.invalid));
  assert.equal(bp.result.links.length, 3, 'o inválido fica fora do plano, mas marcado');
});

test('cruzamento com link anterior e com bloqueador, mais de 8 saídas e mais de 8 chaves são marcados', () => {
  const E = at(500, -300);
  const P = P4.concat([portal('e', 'E', E)]);
  // C→E cruza A→B
  let r = ordered(P, [line(A, B), line(C, E)]).bp;
  assert.match(r.invalid[0].errors[0].text, /^cruza o link #1 /);
  // bloqueador A–B cadastrado: C→E cruza
  r = ordered(P, [line(C, E)], { blockers: [{ id: 'k', portalA: 'a', portalB: 'b', origem: 'inimigo' }] }).bp;
  assert.match(r.invalid[0].errors.map((e) => e.text).join(';'), /cruza o bloqueador inimigo A – B/);
  // 9 saídas do mesmo portal
  const far = Array.from({ length: 9 }, (_, i) => portal('f' + i, 'F' + i, at(3000 * Math.cos(i * 0.6), 3000 * Math.sin(i * 0.6))));
  r = ordered(far.concat([portal('o', 'O', at(0, 0))]), far.map((f) => line(at(0, 0), f))).bp;
  assert.equal(r.result.links.length, 8);
  assert.match(r.invalid[0].errors[0].text, /mais de 8 saídas de O/);
  // 9 chaves do mesmo portal
  r = ordered(far.concat([portal('o', 'O', at(0, 0))]), far.map((f) => line(f, at(0, 0)))).bp;
  assert.equal(r.result.links.length, 8);
  assert.match(r.invalid[0].errors[0].text, /mais de 8 chaves de O/);
});

test('registro: parada de captura e ordem do desenho sobrevivem ao sanitizeRecord; chave faltando não impede o modo em campo', () => {
  const { bp } = ordered(P4, [line(D, A), line(D, B), line(D, C), line(A, B), line(B, C), line(C, A)]);
  const rec = FPPlan.sanitizeRecord(JSON.parse(JSON.stringify(FPPlan.makeRecord(bp.result, { settings: { simulate: true }, pinned: true, portals: P4 }))));
  assert.equal(rec.result.manualOrder, true);
  assert.equal(rec.pinned, true);
  assert.equal(rec.result.steps.length, bp.result.steps.length);
  assert.equal(rec.result.steps.filter((s) => s.capture).length, 3);
  // L1 (alcance 160 m) com links de ~600 m: o plano manual não é conferido pelo alcance
  assert.deepEqual(FPPlan.validate(rec, data(P4)).issues, []);
  const f = FPPlan.toFieldPlan(rec, data(P4));
  assert.equal(f.ok, true);
  assert.ok(f.issues.every((x) => x.kind === 'chave'), JSON.stringify(f.issues));
  const k = FPPlan.keyNeeds(rec.result, P4);
  assert.equal(k.totalMissing, 6);
});

test('erro cita a linha do arquivo, mesmo com linha repetida antes', () => {
  // linha 2 repete a 1 (fundida); a linha 5 é a que sai de dentro do campo
  const { bp, an } = ordered(P4, [line(A, B), line(A, B), line(B, C), line(C, A), line(D, A)]);
  assert.equal(an.dropped.dup, 1);
  assert.equal(bp.invalid.length, 1);
  assert.equal(bp.invalid[0].order, 5);
});

test('ordem do desenho: o limite "Máx. chaves por portal" continua bloqueando a saída da simulação', () => {
  const { bp } = ordered(P4, [line(D, A), line(D, B), line(D, C), line(A, B), line(B, C), line(C, A)]);
  const rec = FPPlan.sanitizeRecord(JSON.parse(JSON.stringify(FPPlan.makeRecord(bp.result, { settings: { simulate: true }, pinned: true, portals: P4 }))));
  // A recebe 2 links (D→A e C→A): com limite 1, o 2º passa do limite e bloqueia; só a chave que falta é liberada
  const f = FPPlan.toFieldPlan(rec, data(P4, { maxKeys: 1 }));
  assert.equal(f.ok, false);
  assert.ok(f.issues.some((x) => /passaria de 1 chaves/.test(x.text)), JSON.stringify(f.issues));
});

// Caso real (07/12/2026): fica só neste computador, com a posição dos portais do dono.
const FIX = path.join(__dirname, 'fixtures-local');
const HAS = fs.existsSync(path.join(FIX, 'campo-belo-3h30.json')) && fs.existsSync(path.join(FIX, 'campo-belo-3h30-sequencia-drawtools.json'));
function real() {
  const db = JSON.parse(fs.readFileSync(path.join(FIX, 'campo-belo-3h30.json'), 'utf8'));
  const parsed = I.parse(fs.readFileSync(path.join(FIX, 'campo-belo-3h30-sequencia-drawtools.json'), 'utf8'));
  const an = I.analyze(parsed, db.portals, db.blockers, { maxOut: 8, maxKeys: 8 });
  const d = data(db.portals, { blockers: db.blockers });
  return { db, parsed, an, d };
}

test('Campo Belo 3h30, ordem do desenho: 56 links, 42 campos, 22 paradas, nada descartado', { skip: !HAS && 'sem a fixture local' }, () => {
  const { db, parsed, an, d } = real();
  assert.equal(I.isSequence(parsed), true);
  assert.deepEqual([an.nodes.length, an.edges.length, an.triangles.length], [22, 56, 42]);
  const bp = I.buildOrderedPlan(an, d), r = bp.result;
  assert.deepEqual(bp.invalid, []);
  assert.deepEqual([r.links.length, r.fields.length, r.steps.length], [56, 42, 22]);
  const nm = (id) => db.portals.find((p) => p.id === id).nome;
  const top = r.keysUsed.filter((k) => k.used === r.maxKeyDemand.need).map((k) => nm(k.portal)).sort();
  assert.equal(r.maxKeyDemand.need, 8);
  assert.deepEqual(top, ['Bowie goes home', 'Ciclista amarelo desenha']); // o nome vem assim, cortado, no arquivo
  // gravado e validado como no app
  const rec = FPPlan.sanitizeRecord(JSON.parse(JSON.stringify(FPPlan.makeRecord(r, { settings: { simulate: true }, pinned: true, portals: db.portals }))));
  assert.equal(rec.result.steps.length, 22);
  assert.deepEqual(FPPlan.validate(rec, d).issues, []);
});

test('Campo Belo 3h30, sem a opção: o comportamento de antes continua igual', { skip: !HAS && 'sem a fixture local' }, () => {
  const { an, d } = real();
  const bp = I.buildPlan(an, d);
  assert.deepEqual([bp.result.links.length, bp.result.fields.length, bp.unplaced.length], [33, 15, 23]);
  assert.ok(bp.unplaced.every((u) => u.why === 'fora do alcance' || /cruza|campo/.test(u.why)), JSON.stringify(bp.unplaced.slice(0, 3)));
});

test('Campo Belo 3h30: trocar dois links para um sair de dentro de um campo marca "origem dentro de campo"', { skip: !HAS && 'sem a fixture local' }, () => {
  const { parsed, an, d } = real();
  const raw = JSON.parse(fs.readFileSync(path.join(FIX, 'campo-belo-3h30-sequencia-drawtools.json'), 'utf8'));
  // procura uma troca de dois links que faça um sair de dentro de um campo
  let hit = null;
  for (let i = 0; i < raw.length && !hit; i++) for (let j = i + 1; j < raw.length && !hit; j++) {
    const sw = raw.slice(); [sw[i], sw[j]] = [sw[j], sw[i]];
    const a2 = I.analyze(I.parse(JSON.stringify(sw)), d.portals, d.blockers, { maxOut: 8, maxKeys: 8 });
    const bp = I.buildOrderedPlan(a2, d);
    if (bp.invalid.some((x) => x.errors.some((e) => e.text === 'origem dentro de campo'))) hit = { i, j, bp };
  }
  assert.ok(hit, 'nenhuma troca de dois links deixou uma origem sob campo');
  assert.ok(hit.bp.result.links.length < 56);
  assert.ok(parsed && an);
});
