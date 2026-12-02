/* "Seguir una lectura": a guided walkthrough of one read, driven through the app's camera.
     Tierra: a client somewhere on land sends the query to the nearest DC that keeps replicas.
     DC: the node that receives it is the COORDINATOR (it need not be a replica, T5.5.3); it asks
         as many replicas as the consistency level needs (ONE / LOCAL_QUORUM / QUORUM / ALL).
         Replicas in other datacenters are drawn as their own frames below this one: the request
         visibly leaves the DC through the inter-DC link.
     Node: one replica reads locally — memtable, then SSTables, and keeps the most recent version
         (T5.4: SSTables are immutable, a row can be in several, the read reconciles them).
     Back: replies reach the coordinator, which answers the client.
   Which nodes are replicas comes from T5.replicas() (illustrative until the token-ring layer).
   The panel is a chain of steps; each step's explanation sits behind its caret (st.det[i]).
   A = the app's API (camera, panel, globe, scene). */
window.T5 = window.T5 || {};

T5.ReadTour = function (A) {
  var KEY = 'u42';
  var STEPS = ['El cliente envía la consulta', 'Llega a su datacenter', 'Un nodo coordina',
               'Pide las respuestas necesarias', 'Lectura dentro de una réplica',
               'Respuestas y reconciliación', 'Vuelta al cliente'];
  var FIN = STEPS.length; /* index of the closing "Lectura completada" row */
  var run = 0, st = null, auto = true, waiter = null, playing = false, holdTimer = 0, holdMs = 0;

  function alive(id) { return id === run; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, T5.reduced ? 0 : ms); }); }
  /* a hold between steps: auto → timer (Siguiente skips it); manual → waits for Siguiente */
  function hold(ms) {
    return new Promise(function (resolve) {
      var done = false;
      function go() { if (done) return; done = true; clearTimeout(holdTimer); waiter = null; if (st) st.waiting = false; resolve(true); }
      waiter = go; st.waiting = true; holdMs = T5.reduced ? ms * 0.5 : ms;
      if (auto) holdTimer = setTimeout(go, holdMs);
      A.panel();
    });
  }
  /* a new step: its explanation starts with `text`; an open caret follows the current step */
  function setStep(i, text, note) {
    var prev = st.step;
    st.step = i; st.det[i] = [{ t: text, n: note || '' }];
    if (st.open[prev]) { delete st.open[prev]; st.open[i] = true; }
    A.panel();
  }
  /* more explanation for the current step (it grows as the step plays) */
  function say(text, note) { if (st.step >= 0) { st.det[st.step].push({ t: text, n: note || '' }); A.panel(); } }
  function nodeName(id) { var n = T5.nodeById(id); return n ? n.name : id; }
  function code(s) { return '<code>' + s + '</code>'; }

  /* the client: a random land point whose nearest replica-holding DC is close enough to share the view */
  function pickClient() {
    var dcs = T5.DCS.filter(function (d) { return T5.rf(d.id) > 0; }), c = null, best = null;
    for (var k = 0; k < 600; k++) {
      c = A.globe.randomLand();
      best = null;
      var bd = Infinity;
      dcs.forEach(function (d) { var g = T5.gc(c[1], c[0], d.lat, d.lon); if (g < bd) { bd = g; best = d; } });
      if (bd > 14 && bd < 62) break;
    }
    return { c: c, dc: best };
  }
  function midpoint(a, b) { /* [lon, lat] of the great-circle midpoint */
    var D = Math.PI / 180;
    function v(lon, lat) { return [Math.cos(lat * D) * Math.cos(lon * D), Math.cos(lat * D) * Math.sin(lon * D), Math.sin(lat * D)]; }
    var p = v(a[0], a[1]), q = v(b[0], b[1]), m = [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
    var n = Math.sqrt(m[0] * m[0] + m[1] * m[1] + m[2] * m[2]) || 1;
    return [Math.atan2(m[1], m[0]) / D, Math.asin(m[2] / n) / D];
  }

  function askText(p, dc) {
    var N = p.total, L = T5.rf(dc.id);
    return {
      ONE: '<b>ONE</b> necesita <b>1</b> respuesta: pregunta a la réplica más cercana.',
      LOCAL_QUORUM: '<b>LOCAL_QUORUM</b> = mayoría de las réplicas de ' + dc.id + ': ⌊' + L + '/2⌋+1 = <b>' + p.need + '</b>. No espera a ningún otro datacenter.',
      QUORUM: '<b>QUORUM</b> = mayoría de <b>todas</b> las réplicas: ⌊' + N + '/2⌋+1 = <b>' + p.need + '</b>.',
      ALL: '<b>ALL</b> espera a las <b>' + N + '</b> réplicas. Si una no responde, la lectura falla.'
    }[p.cl];
  }
  function kv(p) {
    return '<span class="ts-kv"><b>' + p.need + '</b> respuestas necesarias · <b>' + p.total + '</b> réplicas de ' + code("'" + KEY + "'") +
      ' · <b>' + p.dcs.length + '</b> DC' + (p.dcs.length > 1 ? 's' : '') + '</span>';
  }

  async function play(cl) {
    var id = ++run, S = A.scene, G = A.globe;
    playing = true; auto = auto !== false;
    st = { cl: cl, key: KEY, step: -1, det: [], open: {}, plan: null, done: false, waiting: false, summary: '' };
    A.panel();
    /* only a stopped/restarted tour ends this run. An animation cut short by something else (a drag
       on the globe, another tween) just counts as done, so the tour can never stall half-way. */
    function ok() { return alive(id); }
    function later(ms, f) { return sleep(ms).then(function () { return alive(id) ? f() : false; }); }

    /* 0 · back to the globe if needed */
    if (A.depth() > 0.001) { if (!ok(await A.tweenDepth(0))) return; }
    S.fx.clear(); G.fxClear();

    /* choose the client, its datacenter, the coordinator and the replicas to ask */
    var pc = pickClient(), c = pc.c, dc = pc.dc;
    var nodes = dc.racks.reduce(function (s, r) { return s.concat(r.nodes.map(function (n) { return n.id; })); }, []);
    var coord = nodes[Math.floor(Math.random() * nodes.length)];
    var p = T5.readPlan(cl, KEY, dc.id, coord), localReps = p.reps[dc.id], coordIsRep = localReps.indexOf(coord) >= 0;
    st.plan = p; st.dc = dc.id;
    var remote = {};
    p.remote.forEach(function (a) { (remote[a.dc] = remote[a.dc] || []).push(a.node); });
    var rIds = Object.keys(remote), wide = rIds.length > 0;
    function widen(to) { return A.tween(800, function (t) { S.poseWide(to ? t : 1 - t); }); }

    /* 1 · the client */
    G.setHold(true); G.state.spin = false;
    setStep(0, 'Un cliente pide la partición ' + code("'" + KEY + "'") + ' con <b>' + cl + '</b>. Se conecta al datacenter más cercano que guarda réplicas: <b>' + dc.id + ' · ' + dc.city + '</b>.' +
      '<pre class="code"><span class="k">CONSISTENCY</span> ' + cl + ';\n<span class="k">SELECT</span> * <span class="k">FROM</span> events_by_user\n <span class="k">WHERE</span> user_id = <span class="s">\'' + KEY + '\'</span>;</pre>');
    var mid = midpoint(c, [dc.lon, dc.lat]);
    if (!ok(await G.rotateTo(mid[0], mid[1], 1100))) return;
    G.fx({ client: c, label: 'cliente' });
    if (!ok(await hold(1500))) return;
    G.fx({ line: [c[0], c[1], dc.lon, dc.lat], head: 0, tail: 0, dot: 0 });
    if (!ok(await A.tween(1500, function (t) { G.fx({ head: t, dot: t }); }))) return;
    G.fx({ dot: -1 }); A.ping(dc.id);
    if (!ok(await hold(900))) return;

    /* 2 · into the datacenter */
    setStep(1, 'Entramos en ' + dc.id + '. ' + localReps.length + ' de sus ' + nodes.length + ' nodos guardan una copia de ' + code("'" + KEY + "'") + ' (marcados como réplica).');
    A.setFocusDC(dc.id);
    A.showReplicas(KEY);
    if (!ok(await A.tweenDepth(1))) return;
    G.fx({ line: null, label: '' });
    S.fx.touring(true);

    /* 3 · the coordinator */
    var entry = { x: -36, y: S.nodeY(coord) };
    if (!ok(await S.fx.packet(entry, coord, 900))) return;
    S.fx.coord(coord);
    setStep(2, 'El nodo que recibe la petición es el <b>coordinador</b> de esta operación. ' +
      (coordIsRep ? '<b>' + nodeName(coord) + '</b> además es réplica de ' + code("'" + KEY + "'") + '.'
                  : '<b>' + nodeName(coord) + '</b> no es réplica de ' + code("'" + KEY + "'") + ', y no hace falta: coordina igualmente.'),
      'Sabe qué nodos son réplicas gracias al anillo de tokens (próxima capa).');
    if (!ok(await hold(2600))) return;

    /* 4 · ask as many replicas as the level needs: first in this DC, then (if the level needs
           more) in other datacenters — the camera pulls back so the request is seen leaving */
    setStep(3, askText(p, dc) + ' ' + kv(p), 'El nivel no cambia cuántas copias hay (RF): cambia cuántas deben responder.');
    S.fx.asked(p.local.map(function (a) { return a.node; }));
    S.fx.count('0/' + p.need + ' respuestas');
    var outs = p.local.map(function (a, i) {
      return later(i * 120, function () { return a.node === coord ? S.fx.pulse(coord) : S.fx.packet(coord, a.node, 850); });
    });
    if (!ok((await Promise.all(outs)).every(Boolean))) return;
    if (wide) {
      var names = rIds.map(function (k) { return '<b>' + k + ' · ' + T5.dc(k).city + '</b>'; }).join(' y ');
      say('En ' + dc.id + ' solo hay ' + localReps.length + ' réplicas: faltan <b>' + p.remote.length + '</b>. La petición <b>sale del datacenter</b> hacia ' + names + '.',
        'Salir del datacenter suma la latencia de red interregional: LOCAL_QUORUM existe para evitarla (T5.5.8).');
      S.fx.portals(rIds.map(function (k) { return { dc: k, city: T5.dc(k).city, n: remote[k].length, reps: p.reps[k], asked: remote[k] }; }));
      if (!ok(await widen(true))) return;
      var rOuts = rIds.map(function (k, i) {
        return later(i * 260, function () { return S.fx.toRemote(coord, k, 1500); })
          .then(function (r) { if (alive(id)) S.fx.portalHit(k, true); return r; });
      });
      if (!ok((await Promise.all(rOuts)).every(Boolean))) return;
    }
    if (!ok(await hold(2400))) return;

    /* 5 · the read inside one replica (one in this DC; the others do the same in theirs) */
    var target = (p.local.filter(function (a) { return a.node !== coord; })[0] || p.local[0]);
    if (target) {
      var tn = target.node, rackId = T5.nodeById(tn).rack;
      setStep(4, '<b>' + nodeName(tn) + '</b> (réplica) lee ' + code("'" + KEY + "'") + ' de su propio almacenamiento.',
        'Cada réplica consultada hace esta misma lectura en su nodo.');
      if (wide && !ok(await widen(false))) return;
      S.fx.focusOnly([tn]);
      A.setRack(rackId);
      if (!ok(await A.tweenDepth(2))) return;
      if (!ok(await A.tween(1000, function (t) { S.poseNode(tn, t); }))) return;
      if (!ok(await S.fx.read(tn, 'in', { key: KEY }))) return;
      if (!ok(await S.fx.read(tn, 'mem', { key: KEY }))) return;
      say('Primero la <b>memtable</b> (RAM): no hay nada de ' + code("'" + KEY + "'") + '. Esa fila ya se volcó a disco con un flush.',
        'Si la memtable tuviera algo de la fila, se combinaría con lo que haya en las SSTables.');
      if (!ok(await hold(2400))) return;
      if (!ok(await S.fx.read(tn, 'sst', { key: KEY }))) return;
      say('Después las <b>SSTables</b> (disco): ' + code("'" + KEY + "'") + ' aparece en <b>dos</b>. Son inmutables: la actualización no editó la antigua, creó otra.',
        'Por eso una misma fila puede estar repartida en varias SSTables hasta la compactación.');
      if (!ok(await hold(2600))) return;
      if (!ok(await S.fx.read(tn, 'merge', { key: KEY }))) return;
      say('Combina las fuentes y se queda con la versión <b>más reciente</b>: ' + code("status='PAID'") + '.',
        'El commit log no participa en la lectura: solo sirve para recuperar escrituras tras una caída.');
      if (!ok(await hold(2800))) return;
      if (!ok(await S.fx.read(tn, 'out', { key: KEY }))) return;
      if (!ok(await A.tween(900, function (t) { S.poseNode(tn, 1 - t); }))) return;
      S.fx.clearRead(tn);
      if (!ok(await A.tweenDepth(1))) return;
      S.fx.focusOnly(null);
    }

    /* 6 · replies come back; remote ones take longer */
    var got = 0;
    setStep(5, 'Las réplicas responden al coordinador.' + (wide ? ' Las de otros datacenters tardan más: vuelven por el enlace entre regiones.' : ''));
    if (wide && !ok(await widen(true))) return;
    function arrived(n) { got += n || 1; S.fx.count(got + '/' + p.need + ' respuestas'); }
    var backs = p.local.map(function (a, i) {
      return later(i * 160, function () { return a.node === coord ? S.fx.pulse(coord) : S.fx.packet(a.node, coord, 800, 'reply'); }).then(function (r) { if (alive(id)) arrived(); return r; });
    }).concat(rIds.map(function (k, i) {
      return later(900 + i * 500, function () { return S.fx.fromRemote(k, coord, 1500); })
        .then(function (r) { if (alive(id)) { arrived(remote[k].length); S.fx.portalHit(k, false); } return r; });
    }));
    if (!ok((await Promise.all(backs)).every(Boolean))) return;
    say('Con <b>' + p.need + '/' + p.need + '</b> respuestas el coordinador tiene lo que pide ' + cl + ' y devuelve el valor <b>más reciente</b>.',
      'Si alguna réplica devolviera una versión antigua, ganaría la más reciente (y <i>read repair</i> puede corregirla).');
    if (!ok(await hold(2600))) return;

    /* 7 · back to the client */
    setStep(6, 'El coordinador responde al cliente: ' + code("status='PAID'") + '.');
    var exit = S.fx.packet(coord, { x: -36, y: S.nodeY(coord) }, 800, 'reply');
    if (!ok((await Promise.all([exit, wide ? widen(false) : true])).every(Boolean))) return;
    S.fx.clear(); A.showReplicas(null);
    if (!ok(await A.tweenDepth(0))) return;
    G.setHold(true); G.state.spin = false;
    G.fx({ client: c, label: '', line: [dc.lon, dc.lat, c[0], c[1]], head: 0, tail: 0, dot: 0 });
    if (!ok(await A.tween(1400, function (t) { G.fx({ head: t, dot: t }); }))) return;
    G.fx({ dot: -1, label: "✓ status='PAID'", strong: true });

    /* summary */
    playing = false; st.done = true;
    st.summary = '<b>' + p.need + '</b> de ' + p.total + ' réplicas · ' + (p.dcs.length > 1 ? p.dcs.length + ' datacenters' : 'solo ' + dc.id);
    st.det[FIN] = [{ t: '<b>' + cl + '</b>: respondieron <b>' + p.need + '</b> de las ' + p.total + ' réplicas de ' + code("'" + KEY + "'") +
      (p.dcs.length > 1 ? ', en ' + p.dcs.length + ' datacenters.' : ', todas en ' + dc.id + '.'),
      n: 'Más respuestas = más garantías de leer lo último, pero más latencia y menos tolerancia a fallos. Prueba otro nivel arriba.' }];
    if (st.open[st.step]) { delete st.open[st.step]; st.open[FIN] = true; }
    st.step = FIN;
    A.panel();
    A.finished();
  }

  /* ---- panel: CL selector, then the chain of steps (each one expandable), then the controls ---- */
  var CARET = '<svg class="ts-c" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>';
  function row(i, title, sub) {
    var cls = st.done ? (i === FIN ? 'cur fin' : 'done') : i < st.step ? 'done' : i === st.step ? 'cur' : 'todo';
    var det = st.det[i], open = !!det && !!st.open[i];
    var h = '<li class="' + cls + (open ? ' open' : '') + '">' +
      '<button type="button" class="ts-h" data-act="step:' + i + '"' + (det ? ' aria-expanded="' + open + '" title="' + (open ? 'Ocultar' : 'Ver') + ' la explicación"' : ' disabled') + '>' +
      '<i class="ts-n">' + (i === FIN || cls === 'done' ? '✓' : i + 1) + '</i><span class="ts-t">' + title + (sub ? '<small>' + sub + '</small>' : '') + '</span>' + (det ? CARET : '') + '</button>';
    if (open) h += '<div class="ts-d">' + det.map(function (d) {
      return '<div class="ts-p">' + d.t + '</div>' + (d.n ? '<p class="ts-note">' + d.n + '</p>' : '');
    }).join('') + '</div>';
    return h + '</li>';
  }
  function card() {
    var cl = st.cl;
    var seg = '<div class="seg" role="group" aria-label="Nivel de consistencia">' + T5.CLS.map(function (k) {
      return '<button type="button" data-act="cl:' + k + '"' + (k === cl ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + k.replace('LOCAL_', 'LOCAL_<wbr>') + '</button>';
    }).join('') + '</div>';
    var steps = '<ol class="tsteps">' + STEPS.map(function (s, i) { return row(i, s); }).join('') +
      (st.done ? row(FIN, 'Lectura completada', st.summary) : '') + '</ol>';
    var ctl = st.done ? '<div class="tour-ctl"><button type="button" class="pri" data-act="cl:' + cl + '">↻ Repetir</button><button type="button" data-act="stop">Salir</button></div>'
      : '<div class="tour-ctl"><button type="button" class="pri' + (st.waiting && !auto ? ' pulse' : '') + '" data-act="next">Siguiente ›</button>' +
        '<button type="button" data-act="auto" aria-pressed="' + auto + '">' + (auto ? '⏸ Pausa' : '▶ Automático') + '</button>' +
        '<button type="button" data-act="stop">Salir</button></div>';
    return {
      eyebrow: 'Seguir una lectura · ' + code("'" + KEY + "'"),
      html: '<div class="tour">' + seg + steps + ctl + '</div>',
      step: st.step
    };
  }

  return {
    start: function (cl) { return play(cl); },
    stop: function () { run++; playing = false; clearTimeout(holdTimer); if (waiter) waiter(); waiter = null; st = null; },
    active: function () { return !!st; },
    playing: function () { return playing; },
    next: function () { if (waiter) waiter(); },
    toggle: function (i) { if (st && st.det[i]) { st.open[i] = !st.open[i]; A.panel(); } },
    toggleAuto: function () {
      auto = !auto;
      clearTimeout(holdTimer);
      if (auto && waiter) holdTimer = setTimeout(waiter, Math.min(holdMs, 900));
      if (st) A.panel();
    },
    card: card
  };
};
