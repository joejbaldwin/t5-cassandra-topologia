/* Topology as data. Everything on screen is rendered from this file:
   change the datacenters, racks or nodes here and the globe and scenes follow.
   The cluster is an illustrative example. */
window.T5 = window.T5 || {};

T5.DCS = [
  { id: 'dc1', city: 'Madrid',   region: 'eu-south',     lat: 40.4, lon: -3.7 },
  { id: 'dc2', city: 'Virginia', region: 'us-east',      lat: 39.0, lon: -77.5 },
  { id: 'dc3', city: 'Singapur', region: 'ap-southeast', lat: 1.35, lon: 103.8 }
];
T5.RACKS_PER_DC = 3;
T5.NODES_PER_RACK = 2;
T5.MAXRF = T5.RACKS_PER_DC; /* one replica per rack at most in this example */

/* the keyspace: RF per datacenter (0 = the DC holds no replicas). Editable from the top bar. */
T5.KS = { dc1: 3, dc2: 3, dc3: 3 };
T5.rf = function (id) { return T5.KS[id] || 0; };
T5.totalRF = function () { return T5.DCS.reduce(function (s, d) { return s + T5.rf(d.id); }, 0); };

T5.DCS.forEach(function (dc, d) {
  dc.index = d;
  dc.racks = [];
  var n = 0;
  for (var r = 0; r < T5.RACKS_PER_DC; r++) {
    var rack = { id: 'rack' + (r + 1), dc: dc.id, index: r, nodes: [] };
    for (var k = 0; k < T5.NODES_PER_RACK; k++) {
      n++;
      rack.nodes.push({ id: dc.id + '-n' + n, num: n, name: 'Nodo ' + n,
                        ip: '10.' + (d + 1) + '.' + (r + 1) + '.' + (10 + n), rack: rack.id, slot: k });
    }
    dc.racks.push(rack);
  }
});
T5.dc = function (id) { return T5.DCS.find(function (d) { return d.id === id; }) || null; };
T5.rack = function (dc, id) { return dc && dc.racks.find(function (r) { return r.id === id; }) || null; };
T5.node = function (dc, id) {
  for (var i = 0; dc && i < dc.racks.length; i++) {
    var n = dc.racks[i].nodes.find(function (x) { return x.id === id; });
    if (n) return n;
  }
  return null;
};
T5.nodeById = function (id) { return T5.node(T5.dc(id.split('-')[0]), id); };
T5.count = function () {
  var racks = 0, nodes = 0;
  T5.DCS.forEach(function (d) { racks += d.racks.length; d.racks.forEach(function (r) { nodes += r.nodes.length; }); });
  return { dcs: T5.DCS.length, racks: racks, nodes: nodes };
};
function dcNodes(dc) { return dc.racks.reduce(function (s, r) { return s + r.nodes.length; }, 0); }

/* great-circle distance in degrees */
T5.gc = function (lat1, lon1, lat2, lon2) {
  var D = Math.PI / 180, a = lat1 * D, b = lat2 * D, dl = (lon2 - lon1) * D;
  return Math.acos(T5.clamp(Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos(dl), -1, 1)) / D;
};

/* ---- the token ring (T5.4.2–T5.4.4, T5.4.7) ----
   partition key → Murmur3Partitioner → token (64-bit signed: −2^63 … 2^63−1) → the range that holds it
   → the node that owns that range → the replication strategy places the other copies.
   T5.murmur3 is the real MurmurHash3 x64_128 (seed 0) Cassandra uses: the token is its first 64 bits
   as a signed number, so token('u42') here is the value SELECT token(user_id) would show.
   Each node owns VNODES ranges (vnodes, T5.4.3). A range ends at a vnode token; a key's token belongs
   to the first vnode token clockwise (≥ the key's token, wrapping past 2^63−1 back to −2^63).
   NetworkTopologyStrategy, per datacenter: from that point, walk clockwise over that DC's vnodes and take
   nodes until the DC's RF is reached, skipping a node already chosen and a rack that already has a copy
   (racks = failure domains, T5.4.8). The vnode tokens below are an illustrative layout. */
T5.PARTS = ['u42', 'u7', 'u19', 'u3'];
T5.VNODES = 4;
(function () {
  var M64 = (1n << 64n) - 1n;
  function rotl(x, r) { return ((x << BigInt(r)) | (x >> BigInt(64 - r))) & M64; }
  function fmix(k) {
    k ^= k >> 33n; k = (k * 0xff51afd7ed558ccdn) & M64;
    k ^= k >> 33n; k = (k * 0xc4ceb9fe1a85ec53n) & M64;
    return k ^ (k >> 33n);
  }
  /* MurmurHash3 x64_128, seed 0 → [h1, h2] as unsigned 64-bit BigInts */
  T5.murmur3 = function (bytes) {
    var c1 = 0x87c37b91114253d5n, c2 = 0x4cf5ad432745937fn, h1 = 0n, h2 = 0n;
    var len = bytes.length, nb = Math.floor(len / 16), i, k1, k2;
    function block(o) { var v = 0n; for (var j = 7; j >= 0; j--) v = (v << 8n) | BigInt(bytes[o + j]); return v; }
    for (i = 0; i < nb; i++) {
      k1 = block(i * 16); k2 = block(i * 16 + 8);
      k1 = (k1 * c1) & M64; k1 = rotl(k1, 31); k1 = (k1 * c2) & M64; h1 ^= k1;
      h1 = rotl(h1, 27); h1 = (h1 + h2) & M64; h1 = (h1 * 5n + 0x52dce729n) & M64;
      k2 = (k2 * c2) & M64; k2 = rotl(k2, 33); k2 = (k2 * c1) & M64; h2 ^= k2;
      h2 = rotl(h2, 31); h2 = (h2 + h1) & M64; h2 = (h2 * 5n + 0x38495ab5n) & M64;
    }
    var o = nb * 16, rem = len & 15;
    k1 = 0n; k2 = 0n;
    for (i = rem - 1; i >= 8; i--) k2 ^= BigInt(bytes[o + i]) << BigInt((i - 8) * 8);
    if (rem > 8) { k2 = (k2 * c2) & M64; k2 = rotl(k2, 33); k2 = (k2 * c1) & M64; h2 ^= k2; }
    for (i = Math.min(rem, 8) - 1; i >= 0; i--) k1 ^= BigInt(bytes[o + i]) << BigInt(i * 8);
    if (rem > 0) { k1 = (k1 * c1) & M64; k1 = rotl(k1, 31); k1 = (k1 * c2) & M64; h1 ^= k1; }
    h1 ^= BigInt(len); h2 ^= BigInt(len);
    h1 = (h1 + h2) & M64; h2 = (h2 + h1) & M64;
    h1 = fmix(h1); h2 = fmix(h2);
    h1 = (h1 + h2) & M64; h2 = (h2 + h1) & M64;
    return [h1, h2];
  };
  var MIN = -(1n << 63n), MAX = (1n << 63n) - 1n, cache = {};
  /* the token of a text partition key: { big: BigInt, f: position on the ring 0…1 from −2^63 clockwise } */
  T5.token = function (key) {
    if (cache[key]) return cache[key];
    var h = T5.murmur3(new TextEncoder().encode(key))[0], t = BigInt.asIntN(64, h);
    if (t === MIN) t = MAX; /* Cassandra never uses −2^63 as a key token */
    return (cache[key] = { big: t, f: Number(t - MIN) / 18446744073709551616 });
  };
  T5.tokenStr = function (big) { /* −4 069 959 284 402 364 209 style, thin spaces */
    var s = (big < 0n ? -big : big).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return (big < 0n ? '−' : '') + s;
  };
  T5.fToToken = function (f) { return MIN + BigInt(Math.round(f * 1e9)) * 18446744073709551616n / 1000000000n; };

  /* illustrative vnode layout: per DC, 6 nodes × VNODES tokens spread round the ring (seeded, so
     it is the same on every visit), never two neighbouring vnodes of the same node */
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; var t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  T5.RING = {};
  T5.DCS.forEach(function (dc, d) {
    var nodes = dc.racks.reduce(function (s, r) { return s.concat(r.nodes); }, []), n = nodes.length * T5.VNODES;
    var R = rng(1234 + d * 977), seq = null;
    for (var tries = 0; tries < 400 && !seq; tries++) {
      var bag = []; nodes.forEach(function (x) { for (var v = 0; v < T5.VNODES; v++) bag.push(x); });
      for (var i = bag.length - 1; i > 0; i--) { var j = Math.floor(R() * (i + 1)), t = bag[i]; bag[i] = bag[j]; bag[j] = t; }
      var okSeq = bag.every(function (x, i) { return x !== bag[(i + 1) % bag.length]; });
      if (okSeq) seq = bag;
    }
    var off = R() / n, count = {};
    T5.RING[dc.id] = seq.map(function (node, i) {
      count[node.id] = (count[node.id] || 0) + 1;
      var f = (off + (i + 0.5 + (R() - 0.5) * 0.55) / n) % 1;
      return { f: f, node: node.id, rack: node.rack, v: count[node.id], tok: T5.fToToken(f) };
    }).sort(function (a, b) { return a.f - b.f; });
    T5.RING[dc.id].forEach(function (x, i) { x.i = i; });
  });

  /* the lookup for one partition: the token, and per DC the owning vnode and the walk that picks RF nodes.
     steps[]: { i: vnode index, node, rack, act: 'pick' | 'node' (already chosen) | 'rack' (rack already used) } */
  T5.ringWalk = function (key) {
    var tk = T5.token(key), out = { key: key, token: tk, dcs: {} };
    T5.DCS.forEach(function (dc) {
      var ring = T5.RING[dc.id], rf = Math.min(T5.rf(dc.id), dc.racks.length);
      var start = ring.findIndex(function (x) { return x.f >= tk.f; });
      if (start < 0) start = 0; /* past the last token: wraps to the first */
      var picks = [], racks = {}, steps = [];
      for (var k = 0; k < ring.length && picks.length < rf; k++) {
        var x = ring[(start + k) % ring.length];
        var act = picks.indexOf(x.node) >= 0 ? 'node' : racks[x.rack] ? 'rack' : 'pick';
        steps.push({ i: x.i, node: x.node, rack: x.rack, act: act });
        if (act === 'pick') { picks.push(x.node); racks[x.rack] = true; }
      }
      out.dcs[dc.id] = { rf: rf, start: start, owner: ring[start], steps: steps, picks: picks };
    });
    return out;
  };
})();
/* replicas of a partition, per DC, in the order the strategy picks them (first = the range's owner) */
T5.replicas = function (key) {
  var w = T5.ringWalk(key), out = {};
  T5.DCS.forEach(function (dc) { out[dc.id] = w.dcs[dc.id].picks.slice(); });
  return out;
};

/* ---- consistency levels (T5.5): how many replicas must answer this operation ---- */
T5.CLS = ['ONE', 'LOCAL_QUORUM', 'QUORUM', 'ALL'];
T5.need = function (cl, localDc) {
  var N = T5.totalRF(), L = T5.rf(localDc);
  if (cl === 'ONE') return 1;
  if (cl === 'LOCAL_QUORUM') return Math.floor(L / 2) + 1;
  if (cl === 'QUORUM') return Math.floor(N / 2) + 1;
  return N; /* ALL */
};
T5.needWhy = function (cl, localDc) {
  var N = T5.totalRF(), L = T5.rf(localDc);
  if (cl === 'ONE') return '1 réplica, la más cercana';
  if (cl === 'LOCAL_QUORUM') return 'mayoría de ' + localDc + ': ⌊' + L + '/2⌋+1 = ' + T5.need(cl, localDc);
  if (cl === 'QUORUM') return 'mayoría global: ⌊' + N + '/2⌋+1 = ' + T5.need(cl, localDc);
  return 'todas: ' + N;
};
/* which replicas the coordinator asks: itself if it is one, then its own DC, then the nearest DCs */
T5.readPlan = function (cl, key, localDc, coordId) {
  var reps = T5.replicas(key), need = T5.need(cl, localDc), here = T5.dc(localDc);
  var order = [localDc].concat(T5.DCS.filter(function (d) { return d.id !== localDc; })
    .sort(function (a, b) { return T5.gc(here.lat, here.lon, a.lat, a.lon) - T5.gc(here.lat, here.lon, b.lat, b.lon); })
    .map(function (d) { return d.id; }));
  if (cl === 'LOCAL_QUORUM') order = [localDc];
  var all = [];
  order.forEach(function (id) {
    var l = reps[id].slice();
    if (id === localDc && l.indexOf(coordId) > 0) { l.splice(l.indexOf(coordId), 1); l.unshift(coordId); }
    l.forEach(function (n) { all.push({ dc: id, node: n }); });
  });
  var asked = all.slice(0, need);
  return { cl: cl, key: key, need: need, total: T5.totalRF(), reps: reps, asked: asked,
           local: asked.filter(function (a) { return a.dc === localDc; }),
           remote: asked.filter(function (a) { return a.dc !== localDc; }),
           dcs: asked.reduce(function (s, a) { if (s.indexOf(a.dc) < 0) s.push(a.dc); return s; }, []) };
};

/* A WRITE goes to every replica of the partition, in every DC (T5.5.3: "una escritura ordinaria se
   envía a las réplicas correspondientes"); the CL only says how many ACKs the coordinator waits for
   before answering the client. ACK order: the coordinator (if a replica), the rest of its DC, then
   the other DCs by distance. `targets` = all replicas, in that order; the first `need` are the ones
   the coordinator waits for. */
T5.writePlan = function (cl, key, localDc, coordId) {
  var reps = T5.replicas(key), need = T5.need(cl, localDc), here = T5.dc(localDc);
  var order = [localDc].concat(T5.DCS.filter(function (d) { return d.id !== localDc; })
    .sort(function (a, b) { return T5.gc(here.lat, here.lon, a.lat, a.lon) - T5.gc(here.lat, here.lon, b.lat, b.lon); })
    .map(function (d) { return d.id; }));
  var all = [];
  order.forEach(function (id) {
    var l = reps[id].slice();
    if (id === localDc && l.indexOf(coordId) > 0) { l.splice(l.indexOf(coordId), 1); l.unshift(coordId); }
    l.forEach(function (n) { all.push({ dc: id, node: n }); });
  });
  return { cl: cl, key: key, need: need, total: all.length, reps: reps, targets: all,
           local: all.filter(function (a) { return a.dc === localDc; }),
           remote: all.filter(function (a) { return a.dc !== localDc; }),
           dcs: all.reduce(function (s, a) { if (s.indexOf(a.dc) < 0) s.push(a.dc); return s; }, []) };
};

/* ---- small HTML pieces for the info panel. data-link = hover/click target in the scene. ---- */
T5.html = {
  /* the keyspace, with each 'dcN': RF entry linked to its datacenter */
  keyspace: function (cur) {
    var kv = T5.DCS.filter(function (d) { return T5.rf(d.id) > 0; }).map(function (d) {
      return '<span class="kv' + (d.id === cur ? ' cur' : '') + '" data-link="dc:' + d.id + '" title="' +
        (d.id === cur ? d.id + ' · ' + d.city + ' (aquí)' : d.id + ' · ' + d.city) + '">' +
        '<span class="s">\'' + d.id + '\'</span>: ' + T5.rf(d.id) + '</span>';
    }).join(',\n  ');
    return '<pre class="code"><span class="k">CREATE KEYSPACE</span> app\n<span class="k">WITH</span> replication = {\n' +
      '  <span class="s">\'class\'</span>: <span class="s">\'NetworkTopologyStrategy\'</span>,\n  ' + kv + '\n};</pre>';
  },
  /* write path inside a node, as a small linked diagram */
  flow: function () {
    return '<div class="flow">' +
      '<div class="fl-src"><span>escritura</span><i class="fl-fork"></i></div>' +
      '<div class="fl-col">' +
        '<div class="fl-row"><i class="fl-arm"></i><span class="chip log" data-link="comp:log">Commit log<small>disco</small></span><em>por si el nodo cae</em></div>' +
        '<div class="fl-row"><i class="fl-arm"></i><span class="chip mem" data-link="comp:mem">Memtable<small>RAM</small></span></div>' +
        '<div class="fl-down" data-link="comp:flush"><i></i><span>flush</span></div>' +
        '<div class="fl-row fl-end"><span class="chip sst" data-link="comp:sst">SSTable<small>disco</small></span><em>inmutable</em></div>' +
      '</div></div>';
  },
  nodes: function (rack) {
    return '<div class="chips">' + rack.nodes.map(function (n) {
      return '<span class="nchip" data-link="node:' + n.id + '"><b>' + n.name + '</b><code>' + n.ip + '</code></span>';
    }).join('') + '</div>';
  },
  racks: function (dc) {
    return '<div class="chips">' + dc.racks.map(function (r) {
      return '<span class="nchip" data-link="rack:' + r.id + '"><b>' + r.id + '</b><small>' + r.nodes.length + ' nodos</small></span>';
    }).join('') + '</div>';
  },
  /* replica nodes of one partition, linked to the scene */
  repChips: function (dc, ids) {
    return '<div class="chips">' + ids.map(function (id) {
      var n = T5.node(dc, id);
      return '<span class="nchip rep" data-link="node:' + id + '"><b>' + n.name + '</b><small>' + n.rack + '</small></span>';
    }).join('') + '</div>';
  },
  /* one row per DC: how many replicas of the partition it keeps */
  repDCs: function (reps) {
    return '<div class="rep-dcs">' + T5.DCS.map(function (d) {
      var n = reps[d.id].length;
      return '<div class="rd' + (n ? '' : ' none') + '" data-link="dc:' + d.id + '"><b>' + d.id + '</b><span>' + d.city + '</span>' +
        '<i>' + (n ? Array(n + 1).join('<u></u>') : '') + '</i><em>' + (n ? n + ' réplica' + (n > 1 ? 's' : '') : 'ninguna') + '</em></div>';
    }).join('') + '</div>';
  }
};

/* ---- info-panel cards. Default card per level + one card per hover target.
   Fields: eyebrow, title, sub, swatch, tags[], lede, facts[[value,label]], html, points[], note, hint.
   Spanish, T5.4/T5.5 terms. ---- */
T5.INFO = {
  earth: function () {
    var c = T5.count(), withRep = T5.DCS.filter(function (d) { return T5.rf(d.id) > 0; }).length;
    return {
      eyebrow: 'Nivel 1 · Tierra', title: 'Un clúster, ' + c.dcs + ' datacenters',
      lede: 'Un solo clúster de nodos <b>pares</b> repartido por regiones: no hay primario.',
      facts: [[c.dcs, 'datacenters'], [c.racks, 'racks'], [c.nodes, 'nodos'], [T5.totalRF(), 'copias por partición']],
      html: T5.html.keyspace(null),
      note: '<b>RF</b> dice cuántas copias; la <b>estrategia</b> decide dónde.' +
        (withRep < c.dcs ? ' Los DCs que no aparecen en el keyspace no guardan copias.' : ''),
      hint: 'Pasa el ratón por un datacenter o por <code>\'dcN\': 3</code> · rueda o clic para entrar'
    };
  },
  dcHover: function (dc) {
    var rf = T5.rf(dc.id);
    return {
      eyebrow: 'Datacenter · ' + dc.region, title: dc.id + ' · ' + dc.city,
      facts: [[dc.racks.length, 'racks'], [dcNodes(dc), 'nodos'], [rf, 'réplicas aquí']],
      points: rf ? ['Cada partición tiene ' + rf + ' réplica' + (rf > 1 ? 's' : '') + ' en este datacenter.',
                    'Sus usuarios leen cerca; si cae otra región, sigue sirviendo.']
                 : ['Con este keyspace no guarda ninguna copia: <code>\'' + dc.id + '\'</code> no aparece en la replicación.'],
      hint: 'Clic o rueda para entrar'
    };
  },
  dc: function (dc) {
    var rf = T5.rf(dc.id);
    return {
      eyebrow: 'Nivel 2 · Datacenter · ' + dc.region, title: dc.id + ' · ' + dc.city,
      lede: 'Datacenter → <b>racks</b> → <b>nodos</b>. Todos los nodos son pares.',
      facts: [[dc.racks.length, 'racks'], [dcNodes(dc), 'nodos'], [rf, 'réplicas aquí']],
      html: T5.html.keyspace(dc.id),
      note: rf ? '<code>NetworkTopologyStrategy</code> intenta poner esas ' + rf + ' réplicas en <b>racks distintos</b>.'
               : 'Este keyspace no guarda copias en ' + dc.id + '.',
      hint: 'Pasa el ratón por un rack o un nodo · rueda o clic para entrar'
    };
  },
  rackHover: function (dc, rack, inside) {
    return {
      eyebrow: 'Rack · dominio de fallo', title: rack.id, sub: dc.id + ' · ' + dc.city,
      html: T5.html.nodes(rack),
      points: ['Sus nodos comparten alimentación y red: si falla el rack, pueden caer todos.',
               'Por eso las réplicas de una partición van a <b>racks distintos</b> cuando se puede.'],
      hint: inside ? 'Clic para cambiar a este rack' : 'Clic o rueda para ver sus nodos por dentro'
    };
  },
  nodeHover: function (dc, node, inside) {
    return inside ? {
      eyebrow: 'Nodo · ' + node.rack, title: node.name, sub: '<code>' + node.ip + '</code>',
      points: ['Guarda sus réplicas con su <b>propio</b> commit log, memtable y SSTables.',
               'No existe una SSTable compartida entre nodos.'],
      hint: 'Pasa el ratón por cada pieza'
    } : {
      eyebrow: 'Nodo · ' + node.rack, title: node.name, sub: '<code>' + node.ip + '</code>',
      points: ['Par entre pares: no hay nodo maestro.',
               'Posee <b>varios rangos de tokens</b> (vnodes), no un único token.',
               'Con la partition key sabe dónde vive cada dato: <code>key → token → rango → nodo</code>.'],
      hint: 'Clic o rueda para verlo por dentro'
    };
  },
  rack: function (dc, rack) {
    return {
      eyebrow: 'Nivel 3 · ' + rack.id + ' · ' + dc.id, title: 'El nodo por dentro',
      lede: 'Una escritura aceptada va a <b>dos sitios</b> a la vez:',
      html: T5.html.flow(),
      note: '<b>Replicación ≠ persistencia:</b> cada réplica hace este camino en su propio nodo.',
      hint: 'Pasa el ratón por cada pieza'
    };
  },

  /* ---- "réplicas de una partición" mode: one card per level ---- */
  repEarth: function (key) {
    var reps = T5.replicas(key), n = T5.totalRF();
    return {
      eyebrow: 'Réplicas · partición \'' + key + '\'', title: n + ' copias de \'' + key + '\'',
      lede: 'Cada partición tiene <b>sus propias</b> réplicas: RF por datacenter, según el keyspace.',
      html: T5.html.repDCs(reps) + T5.html.keyspace(null),
      points: ['No es un <i>replica set</i> fijo como en MongoDB: otra partición cae en otros nodos.',
               'Entra en un datacenter para ver qué nodos son.'],
      hint: 'Cambia el RF de cada DC con <b>RF ▾</b> (barra superior)'
    };
  },
  repDC: function (dc, key) {
    var ids = T5.replicas(key)[dc.id], rf = ids.length;
    if (!rf) return {
      eyebrow: 'Réplicas · partición \'' + key + '\'', title: 'Ninguna en ' + dc.id,
      lede: 'El keyspace no pide copias en ' + dc.id + ': sus nodos no guardan \'' + key + '\'.',
      html: T5.html.keyspace(dc.id),
      hint: 'Sube el RF de ' + dc.id + ' con <b>RF ▾</b> (barra superior)'
    };
    return {
      eyebrow: 'Réplicas · partición \'' + key + '\' · ' + dc.id, title: rf + ' réplica' + (rf > 1 ? 's' : '') + ' en ' + dc.id,
      html: T5.html.repChips(dc, ids),
      points: ['<code>\'' + dc.id + '\': ' + rf + '</code> → ' + rf + ' nodo' + (rf > 1 ? 's' : '') + ' con una copia completa de la partición.',
               '<b>Un rack distinto</b> cada una: si cae un rack, quedan copias en los otros.',
               'Cualquier nodo puede atender la petición; solo estos guardan el dato.'],
      note: 'Qué nodos exactamente lo decide el <b>anillo de tokens</b>: ábrelo con <b>◎ Anillo</b> (barra superior).',
      hint: '↻ otra partición: cambian los nodos, no el número'
    };
  },
  repRack: function (dc, rack, key) {
    var ids = T5.replicas(key)[dc.id], mine = rack.nodes.filter(function (n) { return ids.indexOf(n.id) >= 0; });
    return {
      eyebrow: 'Réplicas · partición \'' + key + '\' · ' + rack.id, title: mine.length ? 'Una copia, en su propio disco' : 'Sin copias en este rack',
      lede: mine.length ? '<b>' + mine.map(function (n) { return n.name; }).join(', ') + '</b> guarda \'' + key + '\' en sus SSTables; su vecino de rack, no.'
                        : 'Ningún nodo de ' + rack.id + ' es réplica de \'' + key + '\'.',
      points: ['Cada réplica escribe por su cuenta: su commit log, su memtable, sus SSTables.',
               'No existe una SSTable compartida entre nodos.'],
      note: '<b>Replicación ≠ persistencia:</b> la replicación decide <i>cuántas</i> copias; cada nodo persiste la suya.'
    };
  },

  comp: {
    mem: {
      eyebrow: 'Componente · RAM', title: 'Memtable', swatch: 'mem', tags: ['RAM', 'mutable', 'una por tabla'],
      points: ['Estructura en memoria donde se acumulan las escrituras recientes.',
               'Al alcanzar cierto tamaño o tiempo → <b>flush</b> a una SSTable.']
    },
    log: {
      eyebrow: 'Componente · disco', title: 'Commit log', swatch: 'log', tags: ['disco', 'secuencial'],
      points: ['Registro secuencial en disco de cada escritura.',
               'Si el nodo se reinicia de golpe, recupera lo que aún no estaba en SSTables.',
               'Escribir es rápido: no busca ninguna página para modificarla en su sitio.']
    },
    sst: {
      eyebrow: 'Componente · disco', title: 'SSTable', swatch: 'sst', tags: ['disco', 'inmutable', 'Sorted String Table'],
      points: ['Fichero persistente que crea cada flush.',
               'Nunca se edita: una actualización va a una SSTable nueva.',
               'Una fila puede estar en varias SSTables: al leer se reconcilian y la <b>compactación</b> las funde.']
    },
    flush: {
      eyebrow: 'Paso · RAM → disco', title: 'flush', swatch: 'flush', tags: ['memtable → SSTable'],
      points: ['Vuelca la memtable a disco como una SSTable nueva.',
               'Ocurre cuando la memtable alcanza cierto tamaño o tiempo.']
    },
    ram: {
      eyebrow: 'Zona', title: 'RAM', tags: ['memoria', 'rápida'],
      points: ['Aquí vive la memtable.',
               'Lo que solo está en memoria se perdería si el nodo cae: por eso existe el commit log.']
    },
    disk: {
      eyebrow: 'Zona', title: 'Disco', tags: ['persistente'],
      points: ['Aquí viven el commit log y las SSTables.',
               'Las SSTables guardan los datos; el commit log sirve para recuperar escrituras.']
    }
  }
};
