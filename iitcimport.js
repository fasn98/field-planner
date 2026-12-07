/*
 * Field Planner — importar do IITC (v1.14.0; ordem do desenho na v1.15.0).
 * Lê um export que o PRÓPRIO usuário fez no IITC (plugins Draw Tools e Bookmarks), colado ou escolhido como
 * arquivo. Funções puras, sem DOM e sem rede: nada é buscado, só o texto recebido é lido (ADR-0006).
 * Do arquivo ficam só posição, nome do portal (label do bookmark) e a geometria das linhas. guid, cor,
 * dono, agente, timestamps e qualquer outro campo são descartados na leitura.
 * Roda na página e nos testes (Node).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./geo.js'), require('./optimizer.js'));
  else root.FPIitc = factory(root.FPGeo, root.FPOptimizer);
})(typeof self !== 'undefined' ? self : this, function (G, O) {
  'use strict';

  var LIMITS = { portals: 2000, links: 5000, rawPoints: 20000, textBytes: 5 * 1024 * 1024 };
  var DUP_M = 15; // mesmo limiar do print do Intel (ADR-0005)

  function fail(msg) { var e = new Error(msg); e.iitc = true; throw e; }

  /** Número de um campo que pode vir como número ou texto; "" / null / booleano não viram 0. */
  function num(v) {
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && v.trim() !== '') return Number(v.trim());
    return NaN;
  }
  function okLL(lat, lng) { return isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180; }
  /** {lat,lng} (número ou texto) → {lat,lng} numérico, ou null. Só lê lat e lng. */
  function llOf(o) {
    if (!o || typeof o !== 'object') return null;
    var lat = num(o.lat), lng = num(o.lng);
    return okLL(lat, lng) ? { lat: lat, lng: lng } : null;
  }
  /** "lat,lng" (latlng dos Bookmarks) → {lat,lng}, ou null. */
  function llStr(s) {
    if (typeof s !== 'string') return null;
    var m = s.split(',');
    if (m.length !== 2) return null;
    var lat = num(m[0]), lng = num(m[1]);
    return okLL(lat, lng) ? { lat: lat, lng: lng } : null;
  }
  function cleanLabel(s) {
    return typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 80) : '';
  }

  function isDrawItem(x) { return x && typeof x === 'object' && typeof x.type === 'string'; }

  /**
   * Lê o texto (ou objeto já parseado) e devolve só o que interessa:
   * { format: 'drawtools'|'bookmarks', points: [{lat,lng,label,src}], edges: [[i,j]], counts: {...}, ignored, warnings }
   * Recusa (Error com .iitc=true) JSON quebrado, formato desconhecido e passar dos limites.
   */
  function parse(input) {
    var data = input;
    if (typeof input === 'string') {
      if (input.length > LIMITS.textBytes) fail('Texto grande demais (máx. 5 MB).');
      var t = input.trim();
      if (!t) fail('Nada para importar: cole o export do IITC ou escolha o arquivo.');
      try { data = JSON.parse(t); }
      catch (e) { fail('JSON inválido: ' + e.message + '. Copie de novo o export do IITC (Draw Tools ou Bookmarks).'); }
    }
    var out = { format: null, points: [], edges: [], edgeItem: [], counts: { polylines: 0, polylines2: 0, polygons: 0, markers: 0, bookmarks: 0, triangles: 0 }, ignored: 0, ignoredTypes: {}, warnings: [] };
    function addPoint(ll, label, src) {
      if (out.points.length >= LIMITS.rawPoints) fail('Pontos demais no arquivo (máx. ' + LIMITS.rawPoints + ').');
      out.points.push({ lat: ll.lat, lng: ll.lng, label: label || '', src: src });
      return out.points.length - 1;
    }
    var item = -1; // posição do item no arquivo (1ª = 0), para citar a linha do desenho
    function addEdge(i, j) {
      if (out.edges.length >= LIMITS.links) fail('Links demais no arquivo (máx. ' + LIMITS.links + ').');
      out.edges.push([i, j]);
      out.edgeItem.push(item);
    }
    function ignore(type) { out.ignored++; out.ignoredTypes[type] = (out.ignoredTypes[type] || 0) + 1; }

    if (data && typeof data === 'object' && !Array.isArray(data) && data.portals && typeof data.portals === 'object') {
      out.format = 'bookmarks';
      Object.keys(data.portals).forEach(function (fk) {
        var folder = data.portals[fk];
        if (!folder || typeof folder !== 'object' || !folder.bkmrk || typeof folder.bkmrk !== 'object') return;
        Object.keys(folder.bkmrk).forEach(function (bk) {
          var b = folder.bkmrk[bk];
          var ll = b && llStr(b.latlng); // só latlng e label; guid e o resto ficam de fora
          if (!ll) { ignore('bookmark inválido'); return; }
          addPoint(ll, cleanLabel(b.label), 'bookmark');
          out.counts.bookmarks++;
        });
      });
      if (!out.points.length) fail('Bookmarks sem nenhum portal com posição válida.');
      return out;
    }

    var items = null;
    if (Array.isArray(data)) items = data;
    else if (data && typeof data === 'object') {
      var ks = Object.keys(data);
      for (var k = 0; k < ks.length && !items; k++) {
        var v = data[ks[k]];
        if (Array.isArray(v) && v.length && v.every(isDrawItem)) items = v;
      }
    }
    if (!items || (items.length && !items.some(isDrawItem))) {
      fail('Formato não reconhecido. Esperado: export do Draw Tools (lista de itens polyline/polygon/marker) ou dos Bookmarks do IITC.');
    }
    out.format = 'drawtools';
    items.forEach(function (it, ii) {
      item = ii;
      if (!isDrawItem(it)) { ignore('item sem tipo'); return; }
      var type = it.type.toLowerCase();
      if (type === 'marker') {
        var ll = llOf(it.latLng);
        if (!ll) { ignore('marker inválido'); return; }
        addPoint(ll, '', 'marker');
        out.counts.markers++;
        return;
      }
      if (type !== 'polyline' && type !== 'polygon') { ignore(type); return; }
      var raw = Array.isArray(it.latLngs) ? it.latLngs : null;
      // polygon com furos vem como lista de listas: fica só o anel de fora
      if (raw && raw.length && Array.isArray(raw[0])) raw = raw[0];
      var pts = raw ? raw.map(llOf) : [];
      if (!pts.length || pts.some(function (p) { return !p; })) { ignore(type + ' inválido'); return; }
      if (type === 'polygon' && pts.length > 1) {
        var f = pts[0], l = pts[pts.length - 1];
        if (f.lat === l.lat && f.lng === l.lng) pts.pop(); // anel fechado repetindo o 1º vértice
      }
      if (pts.length < 2 || (type === 'polygon' && pts.length < 3)) { ignore(type + ' curto'); return; }
      var idx = pts.map(function (p) { return addPoint(p, '', 'vertex'); });
      for (var i = 0; i + 1 < idx.length; i++) addEdge(idx[i], idx[i + 1]);
      if (type === 'polygon') { addEdge(idx[idx.length - 1], idx[0]); out.counts.polygons++; if (idx.length === 3) out.counts.triangles++; }
      else { out.counts.polylines++; if (idx.length === 2) out.counts.polylines2++; }
    });
    if (!out.points.length) fail('Nada aproveitável: o export não tem linhas, polígonos nem marcadores.');
    return out;
  }

  /**
   * Junta vértices, casa com os portais cadastrados e com os bookmarks, e dá nome aos portais novos.
   * existing: portais do app [{id,nome,lat,lng}]. opts: { now, nextNum, newId, dupM }
   * Devolve { nodes: [{id, nome, lat, lng, existing, observacao}], edges: [[a,b]] (índices em nodes, sem repetição),
   *           dropped: { self, dup }, matched: n }
   */
  function resolve(parsed, existing, opts) {
    opts = opts || {};
    var dupM = opts.dupM || DUP_M, now = opts.now || Date.now();
    var nextNum = Math.max(1, Math.floor(opts.nextNum || 1));
    var newId = opts.newId || (function () { var c = 0; return function () { return 'iitc-' + (++c); }; })();
    existing = (existing || []).filter(function (p) { return p && typeof p.id === 'string' && okLL(p.lat, p.lng); });
    var nodes = [], byExisting = Object.create(null), map = new Array(parsed.points.length);
    // grade para achar vizinhos a < dupM sem comparar tudo com tudo
    var CELL = 0.0005, grid = Object.create(null);
    function cellKey(r, c) { return r + ':' + c; }
    function gadd(store, p, v) { var k = cellKey(Math.floor(p.lat / CELL), Math.floor(p.lng / CELL)); (store[k] = store[k] || []).push(v); }
    function near(store, p, get) {
      var r = Math.floor(p.lat / CELL), c = Math.floor(p.lng / CELL), best = null, bd = Infinity;
      var span = Math.max(1, Math.ceil(dupM / (CELL * 111320 * Math.max(Math.cos(p.lat * Math.PI / 180), 0.01))));
      for (var i = -1; i <= 1; i++) for (var j = -span; j <= span; j++) {
        var b = store[cellKey(r + i, c + j)];
        if (b) for (var k = 0; k < b.length; k++) { var d = G.haversine(get(b[k]), p); if (d < dupM && d < bd) { bd = d; best = b[k]; } }
      }
      return best;
    }
    var exGrid = Object.create(null);
    existing.forEach(function (p) { gadd(exGrid, p, p); });
    // bookmarks primeiro: um vértice perto de um bookmark herda o nome e a posição dele
    var order = parsed.points.map(function (p, i) { return i; });
    order.sort(function (a, b) { return (parsed.points[a].src === 'bookmark' ? 0 : 1) - (parsed.points[b].src === 'bookmark' ? 0 : 1) || a - b; });
    var matched = 0;
    order.forEach(function (i) {
      var p = parsed.points[i];
      var ex = near(exGrid, p, function (x) { return x; });
      if (ex) {
        if (byExisting[ex.id] == null) {
          byExisting[ex.id] = nodes.length;
          nodes.push({ id: ex.id, nome: ex.nome, lat: ex.lat, lng: ex.lng, existing: true });
          matched++;
        }
        map[i] = byExisting[ex.id];
        return;
      }
      var ni = near(grid, p, function (k) { return nodes[k]; });
      if (ni != null && !nodes[ni].existing) {
        if (p.src === 'bookmark' && p.label && !nodes[ni].label) nodes[ni].label = p.label;
        map[i] = ni;
        return;
      }
      if (nodes.length >= LIMITS.portals + existing.length) fail('Portais demais (máx. ' + LIMITS.portals + ' novos).');
      map[i] = nodes.length;
      gadd(grid, p, nodes.length);
      nodes.push({ lat: p.lat, lng: p.lng, label: p.src === 'bookmark' ? p.label : '', existing: false });
    });
    var stamp = fmtStamp(now), nNew = 0;
    nodes.forEach(function (n) {
      if (n.existing) return;
      nNew++;
      n.id = newId();
      n.nome = n.label || ('IITC ' + String(nextNum++).padStart(2, '0'));
      n.observacao = 'importado do IITC ' + stamp;
      delete n.label;
    });
    if (nNew > LIMITS.portals) fail('Portais demais (máx. ' + LIMITS.portals + ').');
    var seen = Object.create(null), edges = [], edgeLine = [], dropped = { self: 0, dup: 0 };
    parsed.edges.forEach(function (e, ei) {
      var a = map[e[0]], b = map[e[1]];
      if (a === b) { dropped.self++; return; }
      var k = Math.min(a, b) + ':' + Math.max(a, b);
      if (seen[k]) { dropped.dup++; return; }
      seen[k] = true;
      edges.push([a, b]);
      edgeLine.push(parsed.edgeItem && parsed.edgeItem[ei] >= 0 ? parsed.edgeItem[ei] + 1 : edges.length);
    });
    return { nodes: nodes, edges: edges, edgeLine: edgeLine, dropped: dropped, matched: matched, created: nNew };
  }

  function fmtStamp(ts) {
    var d = new Date(ts), z = function (n) { return String(n).padStart(2, '0'); };
    return z(d.getDate()) + '/' + z(d.getMonth() + 1) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes());
  }

  /** Triângulos fechados no grafo de links: [[a,b,c]] com a<b<c. */
  function triangles(n, edges) {
    var adj = [];
    for (var i = 0; i < n; i++) adj.push(Object.create(null));
    edges.forEach(function (e) { adj[e[0]][e[1]] = true; adj[e[1]][e[0]] = true; });
    var out = [];
    edges.forEach(function (e) {
      var a = Math.min(e[0], e[1]), b = Math.max(e[0], e[1]);
      for (var c in adj[a]) { c = +c; if (c > b && adj[b][c]) out.push([a, b, c]); }
    });
    return out;
  }

  /* Fluxo máximo (Dinic) — pequeno e sem dependências. */
  function Flow(n) { this.n = n; this.head = new Int32Array(n).fill(-1); this.to = []; this.cap = []; this.next = []; }
  Flow.prototype.add = function (u, v, c) {
    this.to.push(v); this.cap.push(c); this.next.push(this.head[u]); this.head[u] = this.to.length - 1;
    this.to.push(u); this.cap.push(0); this.next.push(this.head[v]); this.head[v] = this.to.length - 1;
    return this.to.length - 2;
  };
  Flow.prototype.max = function (s, t) {
    var n = this.n, level = new Int32Array(n), it = new Int32Array(n), self = this, total = 0;
    var bfs = function () {
      level.fill(-1); level[s] = 0;
      var q = [s];
      for (var qi = 0; qi < q.length; qi++) {
        var u = q[qi];
        for (var e = self.head[u]; e !== -1; e = self.next[e]) if (self.cap[e] > 0 && level[self.to[e]] < 0) { level[self.to[e]] = level[u] + 1; q.push(self.to[e]); }
      }
      return level[t] >= 0;
    };
    // DFS iterativo (pilha explícita): grafos de até ~12 mil nós sem estourar a pilha
    var dfs = function () {
      var path = [], u = s;
      for (;;) {
        if (u === t) {
          var f = Infinity, i;
          for (i = 0; i < path.length; i++) f = Math.min(f, self.cap[path[i]]);
          for (i = 0; i < path.length; i++) { self.cap[path[i]] -= f; self.cap[path[i] ^ 1] += f; }
          return f;
        }
        var e = it[u];
        for (; e !== -1; e = self.next[e]) if (self.cap[e] > 0 && level[self.to[e]] === level[u] + 1) break;
        it[u] = e;
        if (e === -1) {
          level[u] = -1; // beco sem saída
          if (!path.length) return 0;
          var back = path.pop();
          u = self.to[back ^ 1];
          it[u] = self.next[it[u]];
          continue;
        }
        path.push(e); u = self.to[e];
      }
    };
    while (bfs()) {
      for (var i = 0; i < n; i++) it[i] = this.head[i];
      var f;
      while ((f = dfs()) > 0) total += f;
    }
    return total;
  };

  /**
   * Existe orientação com no máximo D links chegando em cada portal e no máximo maxOut saindo?
   * Cada link escolhe o portal de ORIGEM. Portal v com grau g: origem de x links, com
   * max(0, g−D) ≤ x ≤ min(g, maxOut). Limites inferiores viram uma circulação viável (fluxo com
   * demandas): fonte S' e sumidouro T' extras; viável se o fluxo máximo satura todas as demandas.
   * Devolve a lista de origens (índice do portal por link) ou null.
   */
  function feasible(n, edges, D, maxOut) {
    var m = edges.length, deg = new Array(n).fill(0);
    edges.forEach(function (e) { deg[e[0]]++; deg[e[1]]++; });
    // nós: s=0, t=1, S'=2, T'=3, links 4..4+m-1, portais 4+m..
    var s = 0, t = 1, S = 2, T = 3, E0 = 4, V0 = 4 + m, fl = new Flow(4 + m + n), need = 0;
    var pick = [];
    edges.forEach(function (e, i) {
      // s→link com exatamente 1: limite inferior 1, superior 1 → capacidade 0 + demanda
      fl.add(S, E0 + i, 1); need++;
      pick.push([fl.add(E0 + i, V0 + e[0], 1), fl.add(E0 + i, V0 + e[1], 1)]);
    });
    fl.add(s, T, m);
    for (var v = 0; v < n; v++) {
      var lo = Math.max(0, deg[v] - D), hi = Math.min(deg[v], maxOut);
      if (lo > hi) return null;
      if (hi - lo > 0) fl.add(V0 + v, t, hi - lo);
      if (lo > 0) { fl.add(V0 + v, T, lo); fl.add(S, t, lo); need += lo; }
    }
    fl.add(t, s, Infinity);
    if (fl.max(S, T) !== need) return null;
    return pick.map(function (p, i) { return fl.cap[p[0]] === 0 ? edges[i][0] : edges[i][1]; });
  }

  /**
   * Orientação ótima: minimiza a maior demanda de chaves (links chegando num portal) respeitando maxOut
   * links de saída por portal. Busca binária em D com teste de viabilidade por fluxo máximo: exata.
   * Devolve { ok, demand, links: [{from,to}] (índices), inDeg, outDeg } ou { ok:false, reason }.
   */
  function orient(n, edges, maxOut) {
    maxOut = Math.max(1, Math.floor(maxOut || 8));
    if (!edges.length) return { ok: true, demand: 0, links: [], inDeg: new Array(n).fill(0), outDeg: new Array(n).fill(0) };
    var deg = new Array(n).fill(0);
    edges.forEach(function (e) { deg[e[0]]++; deg[e[1]]++; });
    var hi = Math.max.apply(null, deg), best = feasible(n, edges, hi, maxOut);
    if (!best) {
      // sem limite de chaves ainda não fecha: algum grupo de portais tem mais links do que maxOut × portais
      return { ok: false, reason: 'Não existe orientação com no máximo ' + maxOut + ' links de saída por portal: há links demais entre poucos portais.' };
    }
    var lo = 0; // menor D possível em [lo, hi]; hi é viável
    while (lo < hi) {
      var mid = (lo + hi) >> 1, f = feasible(n, edges, mid, maxOut);
      if (f) { hi = mid; best = f; } else lo = mid + 1;
    }
    var inDeg = new Array(n).fill(0), outDeg = new Array(n).fill(0);
    var links = edges.map(function (e, i) {
      var from = best[i], to = from === e[0] ? e[1] : e[0];
      outDeg[from]++; inDeg[to]++;
      return { from: from, to: to };
    });
    return { ok: true, demand: Math.max.apply(null, inDeg), links: links, inDeg: inDeg, outDeg: outDeg };
  }

  /**
   * Cruzamentos: links do plano entre si e com os bloqueadores cadastrados (mesma interseção do otimizador).
   * blockers: [{ a:{lat,lng}, b:{lat,lng}, nome }]. Devolve { internal: [[i,j]], blockers: [[i, k]] }.
   */
  function crossings(nodes, edges, blockers) {
    var all = nodes.slice();
    (blockers || []).forEach(function (b) { all.push(b.a, b.b); });
    if (!all.length) return { internal: [], blockers: [] };
    var pr = G.makeProjection(G.centroid(all));
    var xy = nodes.map(pr.toXY);
    var bx = (blockers || []).map(function (b) { return [pr.toXY(b.a), pr.toXY(b.b)]; });
    var box = function (p, q) { return [Math.min(p.x, q.x), Math.min(p.y, q.y), Math.max(p.x, q.x), Math.max(p.y, q.y)]; };
    var over = function (r, s) { return r[0] <= s[2] && s[0] <= r[2] && r[1] <= s[3] && s[1] <= r[3]; };
    var eb = edges.map(function (e) { return box(xy[e[0]], xy[e[1]]); });
    var internal = [], withB = [];
    for (var i = 0; i < edges.length; i++) {
      for (var j = i + 1; j < edges.length; j++) {
        if (!over(eb[i], eb[j])) continue;
        if (G.segmentsCross(xy[edges[i][0]], xy[edges[i][1]], xy[edges[j][0]], xy[edges[j][1]])) internal.push([i, j]);
      }
      for (var k = 0; k < bx.length; k++) {
        if (!over(eb[i], box(bx[k][0], bx[k][1]))) continue;
        if (G.segmentsCross(xy[edges[i][0]], xy[edges[i][1]], bx[k][0], bx[k][1])) withB.push([i, k]);
      }
    }
    return { internal: internal, blockers: withB };
  }

  /**
   * Análise completa para a prévia. existing: portais do app; blockers: bloqueadores do app (como no db).
   * opts: { now, nextNum, newId, maxOut, maxKeys }
   */
  function analyze(parsed, existing, blockers, opts) {
    opts = opts || {};
    var r = resolve(parsed, existing, opts);
    var byId = Object.create(null);
    (existing || []).forEach(function (p) { byId[p.id] = p; });
    var bl = [];
    (blockers || []).forEach(function (b) {
      if (b.tipo === 'segmento') bl.push({ a: b.a, b: b.b, nome: 'segmento (' + (b.nota || 'print') + ')' });
      else if (byId[b.portalA] && byId[b.portalB]) bl.push({ a: byId[b.portalA], b: byId[b.portalB], nome: byId[b.portalA].nome + ' – ' + byId[b.portalB].nome });
    });
    var tri = triangles(r.nodes.length, r.edges);
    var o = orient(r.nodes.length, r.edges, opts.maxOut || 8);
    var cx = crossings(r.nodes, r.edges, bl);
    var maxKeys = O.normMaxKeys(opts.maxKeys);
    var keys = [];
    if (o.ok) r.nodes.forEach(function (n, i) { if (o.inDeg[i] > 0) keys.push({ node: i, nome: n.nome, keys: o.inDeg[i], out: o.outDeg[i], over: o.inDeg[i] > maxKeys }); });
    keys.sort(function (a, b) { return b.keys - a.keys || a.nome.localeCompare(b.nome); });
    return {
      parsed: { format: parsed.format, counts: parsed.counts, ignored: parsed.ignored, ignoredTypes: parsed.ignoredTypes },
      nodes: r.nodes, edges: r.edges, edgeLine: r.edgeLine, dropped: r.dropped, matched: r.matched, created: r.created,
      triangles: tri, orientation: o, crossings: cx, blockerNames: bl.map(function (b) { return b.nome; }),
      keys: keys, maxKeys: maxKeys,
      demand: o.ok && keys.length ? { node: keys[0].node, nome: keys[0].nome, need: keys[0].keys } : null
    };
  }

  /**
   * Plano no formato do otimizador (plan.js) a partir dos links já orientados. A ordem dos links é escolhida
   * aqui: repete o jogo (State do otimizador) e, a cada passo, faz um link possível que cubra o menor número
   * de portais que ainda têm links para fazer (origem sob campo não linka). Chaves não são conferidas
   * (plano de simulação: a lista de farm diz o que buscar).
   * data: { portals (todos, já com os novos), blockers, done, excluded, coveredManual, maxOut, maxKeys }
   * Devolve { result, unplaced: [{from,to,why}] }.
   */
  function buildPlan(an, data) {
    var world = O._internal.buildWorld({
      portals: data.portals, blockers: data.blockers, done: data.done, excluded: data.excluded, coveredManual: data.coveredManual,
      position: null, radius: 1e9, maxOut: data.maxOut, maxKeys: Math.max(O.normMaxKeys(data.maxKeys), an.demand ? an.demand.need : 0),
      ignoreKeys: true, maxCandidates: 3
    });
    var st = new O._internal.State(world), P = world.pts;
    var pend = an.orientation.links.map(function (l) { return { s: world.idx[an.nodes[l.from].id], t: world.idx[an.nodes[l.to].id] }; })
      .filter(function (l) { return l.s !== undefined && l.t !== undefined; });
    var already = [];
    pend = pend.filter(function (l) {
      if (st.whyNot(l.s, l.t) === 'link já existe') { already.push(l); return false; }
      return true;
    });
    var seq = [], smart = pend.length <= 600;
    while (pend.length) {
      var srcLeft = Object.create(null);
      pend.forEach(function (l) { srcLeft[l.s] = (srcLeft[l.s] || 0) + 1; });
      var best = -1, bestScore = Infinity, last = seq.length ? seq[seq.length - 1].s : -1;
      for (var i = 0; i < pend.length; i++) {
        var l = pend[i];
        if (st.whyNot(l.s, l.t) !== null) continue;
        var score = 0;
        if (smart) {
          var fs = st.fieldsFor(l.s, l.t);
          for (var f = 0; f < fs.length; f++) {
            var A = P[fs[f][0]], B = P[fs[f][1]], C = P[fs[f][2]];
            for (var src in srcLeft) {
              src = +src;
              if (st.covered[src] || fs[f].indexOf(src) >= 0) continue;
              if (src === l.s && srcLeft[src] === 1) continue;
              if (G.pointInTriangle(P[src], A, B, C)) score += 1000;
            }
          }
          if (l.s !== last) score += 1; // agrupa os links da mesma origem (menos idas e vindas)
        }
        if (score < bestScore) { bestScore = score; best = i; if (!smart || score === 0) break; }
      }
      if (best < 0) break;
      var pick = pend.splice(best, 1)[0];
      seq.push({ s: pick.s, t: pick.t, fields: st.addLink(pick.s, pick.t) });
    }
    var unplaced = pend.map(function (l) { return { from: P[l.s].id, to: P[l.t].id, why: st.whyNot(l.s, l.t) }; });
    var steps = [], links = [], fields = [], n = 0, area = 0, dist = 0;
    seq.forEach(function (x) {
      var step = steps.length ? steps[steps.length - 1] : null;
      if (!step || step.portal !== P[x.s].id) {
        var walk = step ? G.haversine(P[world.idx[step.portal]], P[x.s]) : 0;
        dist += walk;
        step = { portal: P[x.s].id, walk: Math.round(walk), links: [] };
        steps.push(step);
      }
      n++;
      var la = x.fields.reduce(function (a, f) { return a + G.triangleArea(P[f[0]], P[f[1]], P[f[2]]); }, 0);
      area += la;
      var link = { n: n, from: P[x.s].id, to: P[x.t].id, fields: x.fields.length, area: Math.round(la) };
      step.links.push(link); links.push(link);
      x.fields.forEach(function (f) { fields.push({ link: n, portals: f.map(function (i) { return P[i].id; }), area: Math.round(G.triangleArea(P[f[0]], P[f[1]], P[f[2]])) }); });
    });
    var used = Object.create(null), order = [];
    links.forEach(function (l) { if (!(l.to in used)) { used[l.to] = 0; order.push(l.to); } used[l.to]++; });
    var keysUsed = order.map(function (id) { return { portal: id, used: used[id], have: P[world.idx[id]].keys }; });
    var keysMissing = keysUsed.filter(function (k) { return k.used > k.have; }).map(function (k) { return { portal: k.portal, need: k.used, have: k.have, missing: k.used - k.have }; });
    var dem = null;
    keysUsed.forEach(function (k) { if (!dem || k.used > dem.need) dem = { portal: k.portal, need: k.used }; });
    var ids = Object.create(null);
    links.forEach(function (l) { ids[l.from] = ids[l.to] = true; });
    return {
      result: {
        ok: true, strategy: null, anchor: null, anchors: null, maxKeys: O.normMaxKeys(data.maxKeys), base: null, layers: 0,
        candidates: Object.keys(ids).length, inRadius: Object.keys(ids).length, candidateIds: Object.keys(ids),
        steps: steps, links: links, fields: fields, distance: Math.round(dist),
        ap: links.length * O.AP_LINK + fields.length * O.AP_FIELD, area: Math.round(area), simulation: true,
        keysUsed: keysUsed, keysMissing: keysMissing, potentialFields: fields.length, maxKeyDemand: dem,
        elapsedMs: 0, reason: 'importado do IITC', origin: null
      },
      unplaced: unplaced,
      alreadyDone: already.length
    };
  }

  /**
   * O desenho pode ser lido como uma sequência de links? Draw Tools só com linhas de 2 pontos (cada uma um link,
   * origem = 1º ponto, na ordem do arquivo). É o padrão da opção "Manter a ordem do desenho".
   */
  function isSequence(parsed) {
    var c = parsed && parsed.counts;
    return !!(parsed && parsed.format === 'drawtools' && c && c.polylines > 0 && c.polylines === c.polylines2 && !c.polygons && !c.markers);
  }

  /**
   * Plano na ORDEM DO DESENHO, sem reordenar e sem o filtro de raio/GPS nem o alcance pelo nível cadastrado
   * (o plano foi feito à mão). Cada link do arquivo vira, na mesma ordem, um link do plano; a origem é o 1º ponto.
   * Refaz o jogo link a link (State do otimizador): campos pela regra do jogo (o maior de cada lado), e cada link
   * é conferido. Link inválido não entra no jogo simulado e volta em `invalid` com todos os motivos:
   * cruza link anterior, cruza bloqueador, origem dentro de campo, mais de maxOut saídas, mais de maxKeys chaves.
   * Paradas: links seguidos com a mesma origem ficam na mesma parada. Um portal usado como destino antes de ter
   * parada vira uma parada "capturar + farmar" (sem links) logo antes da parada que o usa pela primeira vez.
   * data: { portals (todos, já com os novos), blockers, done, excluded, coveredManual, maxOut, maxKeys }
   * Devolve { result, invalid: [{ order (linha do arquivo, 1ª = 1), from, to, fromName, toName, errors: [{kind, text}] }], alreadyDone, unplaced: [] }.
   */
  function buildOrderedPlan(an, data) {
    var maxOut = Math.max(1, Math.floor(Number(data.maxOut) || 8)), maxKeys = O.normMaxKeys(data.maxKeys);
    var world = O._internal.buildWorld({
      portals: data.portals, blockers: data.blockers, done: data.done, excluded: data.excluded, coveredManual: data.coveredManual,
      position: null, radius: 1e9, maxOut: 1e9, maxKeys: 1e9, ignoreKeys: true, ignoreRange: true, maxCandidates: 3
    });
    var st = new O._internal.State(world), P = world.pts;
    var name = function (i) { return P[i].nome; };
    var seq = [], invalid = [], already = 0, planNo = Object.create(null); // índice do link no state → nº do plano
    an.edges.forEach(function (e, k) {
      var s = world.idx[an.nodes[e[0]].id], t = world.idx[an.nodes[e[1]].id];
      if (s === undefined || t === undefined) return;
      var errs = [], key = s < t ? s + '|' + t : t + '|' + s;
      if (st.pairs[key]) {
        var own = st.links.some(function (l) { return l.kind === 'own' && ((l.a === s && l.b === t) || (l.a === t && l.b === s)); });
        if (own) { already++; return; } // já feito em campo
        errs.push({ kind: 'existe', text: 'link já existe (bloqueador cadastrado entre os mesmos portais)' });
      }
      if (st.covered[s]) errs.push({ kind: 'campo', text: 'origem dentro de campo' });
      if (st.out[s] >= maxOut) errs.push({ kind: 'saidas', text: 'mais de ' + maxOut + ' saídas de ' + name(s) });
      if (st.keysUsed[t] >= maxKeys) errs.push({ kind: 'chaves', text: 'mais de ' + maxKeys + ' chaves de ' + name(t) + ' (Máx. chaves por portal)' });
      if (world.excluded[key]) errs.push({ kind: 'falho', text: 'par marcado como falho' });
      if (G.haversine(P[s], P[t]) < 1) errs.push({ kind: 'mesmo', text: 'portais na mesma posição' });
      for (var i = 0; i < st.links.length; i++) {
        var l = st.links[i];
        if (!G.segmentsCross(P[s], P[t], P[l.a], P[l.b])) continue;
        if (l.kind === 'plan') errs.push({ kind: 'cruza', text: 'cruza o link #' + planNo[i] + ' (' + name(l.a) + ' – ' + name(l.b) + ')' });
        else if (l.kind === 'own') errs.push({ kind: 'cruza', text: 'cruza o link feito ' + name(l.a) + ' – ' + name(l.b) });
        else errs.push({ kind: 'bloqueador', text: 'cruza o bloqueador ' + (l.kind === 'ally' ? 'aliado ' : 'inimigo ') + name(l.a) + ' – ' + name(l.b) });
      }
      world.segs.forEach(function (g) {
        if (G.segmentsCross(P[s], P[t], g.a, g.b)) errs.push({ kind: 'bloqueador', text: 'cruza o bloqueador ' + (g.kind === 'ally' ? 'aliado' : 'inimigo') + ' (segmento: ' + g.nome + ')' });
      });
      if (errs.length) { invalid.push({ order: an.edgeLine ? an.edgeLine[k] : k + 1, from: P[s].id, to: P[t].id, fromName: name(s), toName: name(t), errors: errs }); return; }
      var fields = st.addLink(s, t);
      planNo[st.links.length - 1] = seq.length + 1;
      seq.push({ s: s, t: t, fields: fields, order: an.edgeLine ? an.edgeLine[k] : k + 1 });
    });
    // paradas na ordem do desenho
    var steps = [], links = [], fields = [], area = 0, dist = 0, stopOf = Object.create(null), last = null;
    function addStop(i, capture) {
      var walk = last ? G.haversine(last, P[i]) : 0;
      dist += walk;
      var step = { portal: P[i].id, walk: Math.round(walk), links: [] };
      if (capture) step.capture = true;
      steps.push(step); stopOf[i] = true; last = P[i];
      return step;
    }
    seq.forEach(function (x, j) {
      var cur = steps.length ? steps[steps.length - 1] : null;
      if (!cur || cur.portal !== P[x.s].id || cur.capture) {
        if (!stopOf[x.t]) addStop(x.t, true); // destino ainda sem parada: capturar + farmar antes
        cur = addStop(x.s, false);
      } else if (!stopOf[x.t]) {
        // destino novo no meio de uma parada: a parada de captura entra antes desta (a ordem dos links não muda)
        var cap = { portal: P[x.t].id, walk: 0, links: [], capture: true };
        steps.splice(steps.length - 1, 0, cap); stopOf[x.t] = true;
      }
      var la = x.fields.reduce(function (a, f) { return a + G.triangleArea(P[f[0]], P[f[1]], P[f[2]]); }, 0);
      area += la;
      var link = { n: j + 1, from: P[x.s].id, to: P[x.t].id, fields: x.fields.length, area: Math.round(la) };
      cur.links.push(link); links.push(link);
      x.fields.forEach(function (f) { fields.push({ link: j + 1, portals: f.map(function (i) { return P[i].id; }), area: Math.round(G.triangleArea(P[f[0]], P[f[1]], P[f[2]])) }); });
    });
    // distâncias refeitas (a parada de captura pode ter entrado no meio)
    dist = 0;
    steps.forEach(function (s, i) {
      var w = i ? G.haversine(P[world.idx[steps[i - 1].portal]], P[world.idx[s.portal]]) : 0;
      s.walk = Math.round(w); dist += w;
    });
    var used = Object.create(null), order = [];
    links.forEach(function (l) { if (!(l.to in used)) { used[l.to] = 0; order.push(l.to); } used[l.to]++; });
    var keysUsed = order.map(function (id) { return { portal: id, used: used[id], have: P[world.idx[id]].keys }; });
    var keysMissing = keysUsed.filter(function (k) { return k.used > k.have; }).map(function (k) { return { portal: k.portal, need: k.used, have: k.have, missing: k.used - k.have }; });
    var dem = null;
    keysUsed.forEach(function (k) { if (!dem || k.used > dem.need) dem = { portal: k.portal, need: k.used }; });
    var ids = Object.create(null);
    steps.forEach(function (s) { ids[s.portal] = true; });
    return {
      result: {
        ok: true, strategy: null, anchor: null, anchors: null, maxKeys: maxKeys, base: null, layers: 0, manualOrder: true,
        candidates: Object.keys(ids).length, inRadius: Object.keys(ids).length, candidateIds: Object.keys(ids),
        steps: steps, links: links, fields: fields, distance: Math.round(dist),
        ap: links.length * O.AP_LINK + fields.length * O.AP_FIELD, area: Math.round(area), simulation: true,
        keysUsed: keysUsed, keysMissing: keysMissing, potentialFields: fields.length, maxKeyDemand: dem,
        elapsedMs: 0, reason: 'ordem do desenho (IITC)', origin: null
      },
      invalid: invalid, unplaced: [], alreadyDone: already
    };
  }

  return {
    LIMITS: LIMITS, DUP_M: DUP_M, isSequence: isSequence, buildOrderedPlan: buildOrderedPlan,
    parse: parse, resolve: resolve, triangles: triangles, feasible: feasible, orient: orient,
    crossings: crossings, analyze: analyze, buildPlan: buildPlan, fmtStamp: fmtStamp
  };
});
