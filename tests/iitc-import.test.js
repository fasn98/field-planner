'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../iitcimport.js');
const P = require('../plan.js');

const BASE = { lat: -23.62, lng: -46.68 };
const M = 1 / 111320; // ~1 m em graus de latitude
const at = (dx, dy) => ({ lat: BASE.lat + dy * M, lng: BASE.lng + dx * M / Math.cos(BASE.lat * Math.PI / 180) });
const strLL = p => ({ lat: String(p.lat), lng: String(p.lng) });
let idc = 0;
const opts = extra => Object.assign({ now: Date.UTC(2026, 11, 5, 15, 0), nextNum: 1, newId: () => 'n' + (++idc) }, extra || {});

// ---------- parse: Draw Tools ----------
test('draw-tools: polyline, polygon, marker; circle e tipos desconhecidos ignorados e contados', () => {
  const a = at(0, 0), b = at(300, 0), c = at(150, 250), d = at(600, 600);
  const items = [
    { type: 'polyline', latLngs: [a, b, c], color: '#a24ac3' },
    { type: 'polygon', latLngs: [strLL(a), strLL(b), strLL(c)], color: '#ff0000' }, // lat/lng como texto
    { type: 'marker', latLng: d, color: '#00ff00' },
    { type: 'circle', latLng: a, radius: 40 },
    { type: 'rectangle', latLngs: [a, b] }
  ];
  const r = I.parse(JSON.stringify(items));
  assert.equal(r.format, 'drawtools');
  assert.equal(r.counts.polylines, 1);
  assert.equal(r.counts.polygons, 1);
  assert.equal(r.counts.triangles, 1);
  assert.equal(r.counts.markers, 1);
  assert.equal(r.ignored, 2);
  assert.deepEqual(r.ignoredTypes, { circle: 1, rectangle: 1 });
  assert.equal(r.edges.length, 2 + 3);
  // array dentro de um objeto também vale
  assert.equal(I.parse({ drawnItems: items }).edges.length, 5);
});

test('draw-tools: lixo e JSON quebrado são recusados com mensagem clara (sem travar)', () => {
  assert.throws(() => I.parse('{"a":'), e => e.iitc && /JSON inválido/.test(e.message));
  assert.throws(() => I.parse(''), e => e.iitc && /Nada para importar/.test(e.message));
  assert.throws(() => I.parse('{"foo": 1}'), e => e.iitc && /Formato não reconhecido/.test(e.message));
  assert.throws(() => I.parse('[1,2,3]'), e => e.iitc && /Formato não reconhecido/.test(e.message));
  assert.throws(() => I.parse('"texto"'), e => e.iitc && /Formato não reconhecido/.test(e.message));
  // coordenadas inválidas: o item cai, o resto passa
  const r = I.parse([{ type: 'polyline', latLngs: [{ lat: 91, lng: 0 }, { lat: 0, lng: 0 }] }, { type: 'marker', latLng: { lat: '', lng: '1' } }, { type: 'marker', latLng: at(0, 0) }]);
  assert.equal(r.points.length, 1);
  assert.equal(r.ignored, 2);
  assert.throws(() => I.parse([{ type: 'polyline', latLngs: [{ lat: 'x', lng: 0 }, at(1, 1)] }]), e => e.iitc && /Nada aproveitável/.test(e.message));
});

test('draw-tools: limite de links', () => {
  const line = [];
  for (let i = 0; i <= I.LIMITS.links + 1; i++) line.push(at(i * 20, 0));
  assert.throws(() => I.parse([{ type: 'polyline', latLngs: line }]), e => e.iitc && /Links demais/.test(e.message));
});

// ---------- parse: Bookmarks ----------
const GUID = 'abcdef0123456789abcdef0123456789.16';
function bookmarks() {
  return {
    maps: { idOthers: { label: 'Others', state: 1, bkmrk: { m1: { label: 'Mapa', latlng: '-23.6,-46.6', z: 15 } } } },
    portals: {
      idOthers: { label: 'Others', state: 0, bkmrk: { id1: { guid: GUID, latlng: `${at(0, 0).lat},${at(0, 0).lng}`, label: 'Praça A', team: 'E', owner: 'agenteX', timestamp: 123 } } },
      idPasta2: { label: 'Fan 1', state: 1, bkmrk: {
        id2: { guid: GUID + 'b', latlng: `${at(400, 0).lat},${at(400, 0).lng}`, label: 'Igreja B' },
        id3: { guid: GUID + 'c', latlng: 'lixo', label: 'Sem posição' }
      } }
    }
  };
}
test('bookmarks: várias pastas, só label e latlng; guid e o resto nunca chegam ao resultado', () => {
  const r = I.parse(JSON.stringify(bookmarks()));
  assert.equal(r.format, 'bookmarks');
  assert.equal(r.points.length, 2);
  assert.deepEqual(r.points.map(p => p.label), ['Praça A', 'Igreja B']);
  assert.equal(r.ignored, 1);
  const an = I.analyze(r, [], [], opts());
  const s = JSON.stringify([r, an]);
  for (const bad of [GUID, 'guid', 'agenteX', 'owner', 'team', 'timestamp', 'Mapa']) assert.ok(!s.includes(bad), `vazou ${bad}`);
  for (const p of r.points) assert.deepEqual(Object.keys(p).sort(), ['label', 'lat', 'lng', 'src']);
  for (const n of an.nodes) assert.deepEqual(Object.keys(n).sort(), ['existing', 'id', 'lat', 'lng', 'nome', 'observacao']);
});

// ---------- casamento e deduplicação ----------
test('casamento a 15 m com portais cadastrados, nome de bookmark, deduplicação de vértices e links', () => {
  const ex = [{ id: 'e1', nome: 'Cadastrado', lat: at(0, 0).lat, lng: at(0, 0).lng }];
  const items = [
    { type: 'polyline', latLngs: [at(10, 0), at(500, 0)] },             // 10 m do cadastrado → é ele
    { type: 'polyline', latLngs: [at(500, 8), at(0, 3)] },              // mesmo link ao contrário (vértices a < 15 m)
    { type: 'polyline', latLngs: [at(500, 0), at(505, 5)] },            // link de um portal para ele mesmo
    { type: 'polyline', latLngs: [at(500, 0), at(500, 400)] },
    { type: 'marker', latLng: at(20, 0) }                                // 20 m: portal novo
  ];
  const parsed = I.parse(items);
  const bm = I.parse(bookmarks()); // Igreja B está em (400,0); um bookmark perto de (500,400)? não: só testa nome abaixo
  const r = I.resolve(parsed, ex, opts({ nextNum: 7 }));
  assert.equal(r.matched, 1);
  assert.equal(r.nodes.filter(n => n.existing).length, 1);
  assert.equal(r.nodes.find(n => n.existing).id, 'e1');
  assert.equal(r.created, 3); // (500,0), (500,400), marker (20,0)
  assert.deepEqual(r.nodes.filter(n => !n.existing).map(n => n.nome), ['IITC 07', 'IITC 08', 'IITC 09']);
  assert.ok(r.nodes.filter(n => !n.existing).every(n => n.observacao === 'importado do IITC ' + I.fmtStamp(opts().now)));
  assert.equal(r.edges.length, 2);
  assert.deepEqual(r.dropped, { self: 1, dup: 1 });
  // vértice a < 15 m de um bookmark importado junto recebe o nome do bookmark (e a posição dele)
  const mix = { format: 'drawtools', points: bm.points.concat(I.parse([{ type: 'polyline', latLngs: [at(405, 6), at(0, 900)] }]).points), edges: [[2, 3]] };
  const r2 = I.resolve(mix, [], opts());
  const named = r2.nodes.find(n => n.nome === 'Igreja B');
  assert.ok(named);
  assert.equal(r2.nodes.length, 3);
  assert.equal(r2.edges.length, 1);
  assert.ok(r2.edges[0].includes(r2.nodes.indexOf(named)));
});

// ---------- orientação ----------
function bruteMinDemand(n, edges, maxOut) {
  let best = Infinity;
  for (let mask = 0; mask < (1 << edges.length); mask++) {
    const inD = new Array(n).fill(0), outD = new Array(n).fill(0);
    edges.forEach((e, i) => { const [f, t] = mask & (1 << i) ? [e[1], e[0]] : e; outD[f]++; inD[t]++; });
    if (outD.some(x => x > maxOut)) continue;
    best = Math.min(best, Math.max(...inD));
  }
  return best;
}
function checkOrientation(n, edges, maxOut, o) {
  const inD = new Array(n).fill(0), outD = new Array(n).fill(0);
  o.links.forEach((l, i) => {
    const e = edges[i];
    assert.ok((l.from === e[0] && l.to === e[1]) || (l.from === e[1] && l.to === e[0]), 'orientação não corresponde ao link');
    outD[l.from]++; inD[l.to]++;
  });
  assert.ok(outD.every(x => x <= maxOut), 'passou do limite de saída');
  assert.equal(Math.max(...inD), o.demand);
  assert.deepEqual(inD, o.inDeg);
}
function fan(nOuter, withPath) {
  const pts = [at(0, 0)];
  for (let i = 0; i < nOuter; i++) { const a = -0.6 + 1.2 * i / (nOuter - 1); pts.push(at(800 * Math.sin(a), 800 * Math.cos(a))); }
  const edges = [];
  for (let i = 1; i <= nOuter; i++) edges.push([0, i]);
  if (withPath) for (let i = 1; i < nOuter; i++) edges.push([i, i + 1]);
  return { pts, edges };
}

test('fanfield 1 âncora + 10 portais (só os raios), maxOut 8: âncora precisa de 2 chaves, os de fora no máximo 1', () => {
  const { edges } = fan(10, false);
  const o = I.orient(11, edges, 8);
  assert.ok(o.ok);
  assert.equal(o.inDeg[0], 2);
  assert.equal(o.outDeg[0], 8);
  for (let i = 1; i <= 10; i++) assert.ok(o.inDeg[i] <= 1);
  assert.equal(o.demand, bruteMinDemand(11, edges, 8));
  checkOrientation(11, edges, 8, o);
});

test('fanfield completo (raios + borda, 19 links, 9 campos), maxOut 8: demanda ótima 2 (= força bruta)', () => {
  const { edges } = fan(10, true);
  const o = I.orient(11, edges, 8);
  assert.ok(o.ok);
  // 19 links em 11 portais: pelo menos um portal recebe 2 (casa dos pombos); a âncora recebe 2
  assert.equal(o.demand, 2);
  assert.equal(o.demand, bruteMinDemand(11, edges, 8));
  assert.ok(o.outDeg[0] <= 8 && o.inDeg[0] >= 2);
  checkOrientation(11, edges, 8, o);
  assert.equal(I.triangles(11, edges).length, 9);
});

test('orientação = ótimo por força bruta em grafos pequenos aleatórios', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let it = 0; it < 120; it++) {
    const n = 3 + Math.floor(rnd() * 5), maxOut = 1 + Math.floor(rnd() * 3);
    const all = [];
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) all.push([a, b]);
    const edges = all.filter(() => rnd() < 0.6).slice(0, 12);
    if (!edges.length) continue;
    const o = I.orient(n, edges, maxOut), bf = bruteMinDemand(n, edges, maxOut);
    if (bf === Infinity) { assert.equal(o.ok, false, `n=${n} maxOut=${maxOut} devia ser inviável`); continue; }
    assert.ok(o.ok, `n=${n} maxOut=${maxOut} devia ser viável`);
    assert.equal(o.demand, bf, `n=${n} maxOut=${maxOut} ${JSON.stringify(edges)}`);
    checkOrientation(n, edges, maxOut, o);
  }
});

test('caso inviável: K5 com maxOut 1 gera o aviso', () => {
  const edges = [];
  for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) edges.push([a, b]);
  const o = I.orient(5, edges, 1);
  assert.equal(o.ok, false);
  assert.match(o.reason, /Não existe orientação com no máximo 1 links? de saída/);
  assert.equal(bruteMinDemand(5, edges, 1), Infinity);
  assert.ok(I.orient(5, edges, 2).ok); // K5 com 2 de saída fecha (10 links, 5 × 2)
});

// ---------- campos ----------
test('campos: polygon de 3 vértices = 1 campo; fanfield = 9', () => {
  const tri = I.parse([{ type: 'polygon', latLngs: [at(0, 0), at(300, 0), at(150, 250)] }]);
  const an = I.analyze(tri, [], [], opts());
  assert.equal(an.nodes.length, 3);
  assert.equal(an.edges.length, 3);
  assert.equal(an.triangles.length, 1);
  const { pts, edges } = fan(10, true);
  const lines = edges.map(e => ({ type: 'polyline', latLngs: [pts[e[0]], pts[e[1]]] }));
  const an2 = I.analyze(I.parse(lines), [], [], opts({ maxOut: 8, maxKeys: 8 }));
  assert.equal(an2.nodes.length, 11);
  assert.equal(an2.edges.length, 19);
  assert.equal(an2.triangles.length, 9);
  assert.equal(an2.demand.need, 2);
  assert.ok(an2.keys.every(k => !k.over));
  assert.ok(an2.keys.every((k, i) => i === 0 || an2.keys[i - 1].keys >= k.keys), 'lista de farm fora de ordem');
});

test('selo de chaves acima de maxKeys e cruzamentos (entre si e com bloqueadores)', () => {
  const { pts, edges } = fan(10, true);
  const lines = edges.map(e => ({ type: 'polyline', latLngs: [pts[e[0]], pts[e[1]]] }));
  const an = I.analyze(I.parse(lines), [], [], opts({ maxOut: 8, maxKeys: 1 }));
  assert.ok(an.keys.some(k => k.over));
  assert.equal(an.crossings.internal.length, 0);
  // um link cruzando o leque e um bloqueador de segmento atravessando um raio
  const cross = lines.concat([{ type: 'polyline', latLngs: [at(-300, 400), at(300, 400)] }]);
  const ex = [{ id: 'x1', nome: 'X1', lat: at(-50, 200).lat, lng: at(-50, 200).lng }, { id: 'x2', nome: 'X2', lat: at(50, 200).lat, lng: at(50, 200).lng }];
  const bl = [{ portalA: 'x1', portalB: 'x2', origem: 'inimigo' }, { tipo: 'segmento', a: at(-1000, 1000), b: at(1000, 1000), nota: 'ponta fora do print' }];
  const an2 = I.analyze(I.parse(cross), ex, bl, opts());
  assert.ok(an2.crossings.internal.length >= 3);
  assert.ok(an2.crossings.blockers.length >= 1);
});

// ---------- plano gravado ----------
test('gravar como plano: formato do plan.js, aceito por sanitizeRecord e pela validação', () => {
  const { pts, edges } = fan(10, true);
  const lines = edges.map(e => ({ type: 'polyline', latLngs: [pts[e[0]], pts[e[1]]] }));
  const an = I.analyze(I.parse(lines), [], [], opts({ maxOut: 8, maxKeys: 8 }));
  const portals = an.nodes.map(n => ({ id: n.id, nome: n.nome, lat: n.lat, lng: n.lng, nivel: 8, chaves: 0 }));
  const data = { portals, blockers: [], done: [], excluded: [], coveredManual: [], maxOut: 8, maxKeys: 8 };
  const bp = I.buildPlan(an, data);
  assert.equal(bp.unplaced.length, 0, JSON.stringify(bp.unplaced));
  assert.equal(bp.result.links.length, 19);
  assert.equal(bp.result.fields.length, 9);
  assert.ok(bp.result.simulation);
  // orientação mantida: cada link saiu da origem escolhida
  const want = new Set(an.orientation.links.map(l => an.nodes[l.from].id + '>' + an.nodes[l.to].id));
  for (const l of bp.result.links) assert.ok(want.has(l.from + '>' + l.to));
  const rec = P.makeRecord(bp.result, { settings: { maxOut: 8, maxKeys: 8, simulate: true }, pinned: true, portals, appVersion: 't' });
  const back = P.sanitizeRecord(JSON.parse(JSON.stringify(rec)));
  assert.ok(back);
  assert.equal(back.result.links.length, 19);
  const v = P.validate(back, data);
  assert.ok(v.ok, JSON.stringify(v.issues));
  assert.equal(P.keyNeeds(back.result, portals).demand.need, 2);
});
