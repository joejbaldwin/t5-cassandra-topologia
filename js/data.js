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

/* ---- replicas of a partition (ILLUSTRATIVE placement) ----
   The real choice comes from the token ring (partition key → hash → token → range → node) plus
   NetworkTopologyStrategy; that is a later layer. Here a small hash of the key picks RF nodes per DC,
   one per rack, so different partitions land on different nodes. */
T5.PARTS = ['u42', 'u7', 'u19', 'u3'];
T5.hash = function (s) {
  var h = 2166136261;
  for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
};
T5.replicas = function (key) {
  var h = T5.hash(key), out = {};
  T5.DCS.forEach(function (dc, d) {
    var rf = Math.min(T5.rf(dc.id), dc.racks.length), list = [];
    for (var j = 0; j < rf; j++) {
      var rack = dc.racks[(h + d * 2 + j) % dc.racks.length];
      list.push(rack.nodes[((h >>> 4) + d + j) % rack.nodes.length].id);
    }
    out[dc.id] = list;
  });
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
      note: 'Qué nodos exactamente lo decide el <b>anillo de tokens</b> (próxima capa). Aquí el reparto es ilustrativo.',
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
