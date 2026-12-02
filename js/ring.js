/* The token ring (T5.4.2–T5.4.4, T5.4.7), as a centred overlay that blurs the rest of the page.
     'explore' mode: opened from the top bar. Hover any part for its theory; pick or type a partition
       key and "Buscar" plays the lookup.
     'tour' mode: opened by a read/write walkthrough when the coordinator looks up the replicas. It sits
       beside the walkthrough card (that card keeps its controls) and is driven step by step:
       hash() → line() → walk([dcs]) → close().
   One token space, drawn as one ring per datacenter (outer dc1 → inner dc3) at the same angles: a DC's
   ring shows only that DC's vnodes, because NetworkTopologyStrategy picks each DC's replicas among its
   own nodes. Which rings show: toggles in explore mode; in a walkthrough, only the DCs it touches.
   Colour = node number (6 hues, validated all-pairs for colour-blind separation; lightness varies on
   purpose), and every range also carries its number. The key on the left lists the nodes; hovering a
   node (key or ring) lights all its vnode ranges. A lookup lights only the ranges it lands on.
   Data: T5.RING, T5.ringWalk (data.js). */
window.T5 = window.T5 || {};

T5.RingView = function () {
  var NS = 'http://www.w3.org/2000/svg';
  var CTR = 128, BAND = 40, MIDS = [];
  var GEO = { 1: [64, [300]], 2: [52, [306, 232]], 3: [40, [312, 252, 192]] }; /* band width, mid radii per ring count */
  var ALL = T5.DCS.map(function (d) { return d.id; }), vis = ALL.slice(), instant = false;
  var gen = 0, mode = null, cur = null, hover = null, prog = null, keySel = T5.PARTS[0];

  /* ---------- DOM ---------- */
  var ov = document.createElement('div');
  ov.className = 'ring-ov'; ov.id = 'ringOv'; ov.hidden = true;
  ov.innerHTML = '<div class="ring-box" role="dialog" aria-modal="true" aria-labelledby="ringT">' +
    '<div class="ring-head"><div><p class="ring-eb" id="ringEb"></p><h2 id="ringT"></h2></div>' +
    '<button type="button" class="ring-x" aria-label="Cerrar el anillo" title="Cerrar (Esc)">×</button></div>' +
    '<div class="ring-main"><div class="ring-key"></div><div class="ring-fig"><svg viewBox="-392 -392 784 784" role="img" aria-label="Anillo de tokens: un anillo por datacenter, con los rangos de cada nodo"></svg></div>' +
    '<div class="ring-side"><div class="rs-pick"></div><div class="rs-dyn" aria-live="polite"></div><div class="rs-reps"></div><div class="rs-leg"></div></div></div></div>';
  document.body.appendChild(ov);
  var svg = ov.querySelector('svg'), side = ov.querySelector('.ring-side'), keyEl = ov.querySelector('.ring-key');
  var pickEl = side.querySelector('.rs-pick'), dynEl = side.querySelector('.rs-dyn'), repsEl = side.querySelector('.rs-reps'), legEl = side.querySelector('.rs-leg');

  function el(tag, a, parent, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in a) if (a[k] !== undefined && a[k] !== null) e.setAttribute(k, a[k]);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function pt(r, f) { var a = f * 2 * Math.PI; return [(r * Math.sin(a)).toFixed(1), (-r * Math.cos(a)).toFixed(1)]; }
  function arc(r, f0, f1) { var a = pt(r, f0), b = pt(r, f1); return 'M' + a + 'A' + r + ',' + r + ' 0 ' + (f1 - f0 > 0.5 ? 1 : 0) + ' 1 ' + b; }
  function sector(r0, r1, f0, f1) {
    var L = f1 - f0 > 0.5 ? 1 : 0;
    return 'M' + pt(r1, f0) + 'A' + r1 + ',' + r1 + ' 0 ' + L + ' 1 ' + pt(r1, f1) + 'L' + pt(r0, f1) +
           'A' + r0 + ',' + r0 + ' 0 ' + L + ' 0 ' + pt(r0, f0) + 'Z';
  }
  function code(s) { return '<code>' + s + '</code>'; }
  function q(k) { return "'" + k + "'"; }
  function nodeOf(id) { return T5.nodeById(id); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- the figure ---------- */
  var layer = {};
  function build() {
    svg.textContent = ''; layer = {};
    BAND = GEO[vis.length][0]; MIDS = GEO[vis.length][1];
    var defs = el('defs', {}, svg);
    /* the seam: −2^63 and 2^63−1 meet at the top; clockwise arrow */
    var seam = el('g', { class: 'rg-seam', 'data-k': 'seam' }, svg);
    el('line', { x1: 0, y1: -150, x2: 0, y2: -350 }, seam);
    el('text', { x: -7, y: -356, 'text-anchor': 'end' }, seam, '2⁶³−1');
    el('text', { x: 7, y: -356 }, seam, '−2⁶³');
    el('rect', { x: -60, y: -372, width: 120, height: 226, class: 'hit' }, seam);
    var cw = el('g', { class: 'rg-cw' }, svg);
    el('path', { d: arc(362, 0.035, 0.115), 'marker-end': 'url(#cwArrow)' }, cw);
    var m = el('marker', { id: 'cwArrow', viewBox: '0 0 10 10', refX: 6, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' }, defs);
    el('path', { d: 'M1,1 9,5 1,9z' }, m);
    var tp = pt(374, 0.075);
    el('text', { x: tp[0], y: tp[1], transform: 'rotate(27 ' + tp + ')', 'text-anchor': 'middle' }, cw, 'sentido horario');

    T5.DCS.filter(function (dc) { return vis.indexOf(dc.id) >= 0; }).forEach(function (dc, d) {
      var R = MIDS[d], ring = T5.RING[dc.id], g = el('g', { class: 'rg', 'data-dc': dc.id }, svg);
      el('circle', { class: 'rg-track', r: R, 'stroke-width': BAND + 6 }, g);
      ring.forEach(function (x, i) {
        var prev = ring[(i - 1 + ring.length) % ring.length], f0 = prev.f - (i === 0 ? 1 : 0), f1 = x.f, n = nodeOf(x.node);
        el('path', { class: 'rg-arc n' + n.num, d: sector(R - BAND / 2, R + BAND / 2, f0, f1),
                     'data-k': 'arc:' + dc.id + ':' + i, 'data-node': x.node, 'data-a': i }, g);
        var c = pt(R, (f0 + f1) / 2);
        el('text', { class: 'rg-num', x: c[0], y: +c[1] + 4.5, 'text-anchor': 'middle', 'data-node': x.node, 'data-a': i }, g, n.num);
      });
      ring.forEach(function (x, i) {
        var c = pt(R, x.f);
        el('circle', { class: 'rg-dot', cx: c[0], cy: c[1], r: 4.6, 'data-k': 'dot:' + dc.id + ':' + i, 'data-node': x.node }, g);
      });
      /* curved label just outside the band, top-left */
      var lr = R + BAND / 2 + 8;
      el('path', { id: 'lp-' + dc.id, d: arc(lr, 0.79, 0.955), fill: 'none', stroke: 'none' }, defs);
      var t = el('text', { class: 'rg-lbl', 'data-k': 'lbl:' + dc.id }, g);
      var tpEl = el('textPath', { href: '#lp-' + dc.id, startOffset: '100%', 'text-anchor': 'end' }, t);
      tpEl.textContent = dc.id + ' · ' + dc.city;
      el('tspan', { class: 'rf' }, tpEl, '');
      layer[dc.id] = { g: g, R: R, fx: el('g', { class: 'rg-fx' }, svg) };
    });
    /* centre: the partitioner */
    var cg = el('g', { class: 'rg-ctr', 'data-k': 'ctr' }, svg);
    el('circle', { r: CTR - 8 }, cg);
    layer.ctr = el('g', {}, cg);
    layer.tk = el('g', { class: 'rg-tk', 'data-k': 'tk' }, svg);
    refreshLabels();
    centreIdle();
  }
  function refreshLabels() {
    T5.DCS.forEach(function (dc) {
      if (!layer[dc.id]) return;
      var rf = T5.rf(dc.id), g = layer[dc.id].g;
      g.classList.toggle('norf', !rf);
      g.querySelector('.rf').textContent = rf ? ' · RF ' + rf : ' · sin réplicas';
    });
  }
  function centreIdle() {
    var c = layer.ctr; c.textContent = '';
    el('text', { class: 'c-k', y: -18, 'text-anchor': 'middle' }, c, 'Murmur3Partitioner');
    el('text', { class: 'c-s', y: 6, 'text-anchor': 'middle' }, c, 'partition key → token');
    el('text', { class: 'c-s', y: 26, 'text-anchor': 'middle' }, c, '64 bits con signo');
  }

  /* ---------- side panel ---------- */
  /* the key: DC toggles (explore mode) and every node of the rings on show */
  function renderKey() {
    var h = '';
    if (mode === 'explore') h += '<p class="rs-h">Datacenters</p><div class="rk-dcs">' + T5.DCS.map(function (d) {
      return '<button type="button" data-vis="' + d.id + '" aria-pressed="' + (vis.indexOf(d.id) >= 0) + '"><b>' + d.id + '</b><small>' + d.city + '</small></button>';
    }).join('') + '</div>';
    h += '<p class="rs-h">Nodos</p>' + vis.map(function (id) {
      var dc = T5.dc(id), nodes = dc.racks.reduce(function (s, r) { return s.concat(r.nodes); }, []);
      return '<div class="rk-dc"><p>' + id + ' · ' + dc.city + (T5.rf(id) ? '' : ' · RF 0') + '</p>' + nodes.map(function (n) {
        return '<button type="button" class="rk" data-n="' + n.id + '"><i class="sw n' + n.num + '"></i>' + n.name + '<small>' + n.rack + '</small></button>';
      }).join('') + '</div>';
    }).join('') +
      '<p class="rs-f">● token de un vnode · cada tramo es un <b>rango</b>: pertenece al vnode de su final, en sentido horario · ' + T5.VNODES + ' vnodes por nodo (ilustrativo)</p>';
    keyEl.innerHTML = h;
  }
  function keyHover(e) {
    var b = e.target.closest('[data-n]'); if (!b) return;
    var id = b.getAttribute('data-n');
    hover = { t: 'node', a: [id] }; lightNode(id.split('-')[0], id); renderSide();
  }
  keyEl.addEventListener('pointerover', keyHover);
  keyEl.addEventListener('focusin', keyHover);
  keyEl.addEventListener('pointerleave', function () { hover = null; lightNode(null); renderSide(); });
  keyEl.addEventListener('click', function (e) {
    var b = e.target.closest('[data-vis]'); if (!b) return;
    var id = b.getAttribute('data-vis'), on = vis.indexOf(id) >= 0;
    if (on && vis.length === 1) return; /* keep at least one ring */
    setVis(on ? vis.filter(function (v) { return v !== id; }) : vis.concat(id));
    var f = keyEl.querySelector('[data-vis="' + id + '"]'); if (f) f.focus();
  });
  var THEORY = {
    def: function () {
      return '<p class="rs-h">Anillo de tokens</p><ul class="rs-ul">' +
        '<li>El <b>partitioner</b> (' + code('Murmur3Partitioner') + ') convierte la <b>partition key</b> en un <b>token</b>: un número de 64 bits con signo, de −2⁶³ a 2⁶³−1.</li>' +
        '<li>Se dibuja como un anillo porque tras el máximo se vuelve al mínimo. Es una imagen conceptual: los datos no recorren ningún círculo.</li>' +
        '<li>Cada nodo posee <b>varios rangos</b> (vnodes). Nodo y token no son lo mismo.</li>' +
        '<li>Un único espacio de tokens; aquí, un anillo por datacenter: ' + code('NetworkTopologyStrategy') + ' elige las réplicas de cada DC entre sus propios nodos.</li></ul>' +
        '<p class="rs-note">Pasa el ratón por un rango, un punto, el centro o la costura de arriba.</p>';
    },
    arc: function (dcId, i) {
      var ring = T5.RING[dcId], x = ring[i], prev = ring[(i - 1 + ring.length) % ring.length], n = nodeOf(x.node);
      return '<p class="rs-h">Rango · ' + dcId + '</p><p class="rs-t"><b>' + n.name + '</b> · ' + n.rack + '</p>' +
        '<p class="rs-range">' + code('(' + T5.tokenStr(prev.tok)) + ',<br>' + code(T5.tokenStr(x.tok) + ']') + '</p><ul class="rs-ul">' +
        '<li>Un token que cae en este tramo pertenece a <b>' + n.name + '</b>: el rango termina en uno de sus vnodes (el primero en sentido horario).</li>' +
        '<li>' + n.name + ' posee <b>' + T5.VNODES + ' rangos</b> como este (resaltados): eso son los vnodes.</li>' +
        (i === 0 ? '<li>Este rango cruza la costura: empieza al final del anillo y sigue en −2⁶³.</li>' : '') + '</ul>';
    },
    node: function (id) {
      var n = nodeOf(id), dcId = id.split('-')[0], ring = T5.RING[dcId];
      return '<p class="rs-h">Nodo · ' + dcId + '</p><p class="rs-t"><i class="sw n' + n.num + '"></i><b>' + n.name + '</b> · ' + n.rack + ' · ' + code(n.ip) + '</p>' +
        '<p class="rs-sub">' + T5.VNODES + ' vnodes = ' + T5.VNODES + ' tokens. Cada uno cierra un rango (resaltados en el anillo):</p><ol class="rs-vn">' +
        ring.filter(function (x) { return x.node === id; }).map(function (x) { return '<li>' + code(T5.tokenStr(x.tok)) + '</li>'; }).join('') + '</ol>' +
        '<ul class="rs-ul"><li>Varios rangos, un solo nodo físico: nodo y token no son lo mismo.</li><li>Repartidos por el anillo, reparten mejor la carga al añadir o retirar nodos.</li></ul>';
    },
    dot: function (dcId, i) {
      var x = T5.RING[dcId][i], n = nodeOf(x.node);
      return '<p class="rs-h">Token de un vnode · ' + dcId + '</p><p class="rs-t"><b>' + n.name + '</b> · vnode ' + x.v + ' de ' + T5.VNODES + '</p>' +
        '<p class="rs-range">' + code(T5.tokenStr(x.tok)) + '</p><ul class="rs-ul"><li>Marca el <b>final</b> del rango que posee ' + n.name + ' (el tramo justo antes, en sentido horario).</li>' +
        '<li>Por eso, buscando en sentido horario desde un token, el primer punto que aparece es el nodo responsable.</li></ul>';
    },
    ctr: function () {
      return '<p class="rs-h">Partitioner · Murmur3</p><ul class="rs-ul">' +
        '<li>Misma partition key → <b>mismo token</b>, siempre. Todas las filas de una partición caen en el mismo punto.</li>' +
        '<li>Claves parecidas no quedan cerca: ' + code("token('u42')") + ' y ' + code("token('u43')") + ' pueden estar muy lejos.</li>' +
        '<li>Las <i>clustering columns</i> ordenan filas dentro de la partición; no deciden el nodo.</li>' +
        '<li>Los vnodes reparten rangos, pero no arreglan una mala partition key: unas pocas claves muy calientes siguen concentrando el tráfico.</li></ul>';
    },
    seam: function () {
      return '<p class="rs-h">La costura</p><ul class="rs-ul"><li>El máximo (2⁶³−1) y el mínimo (−2⁶³) se tocan: el espacio se cierra en anillo.</li>' +
        '<li>Si un token es mayor que el último vnode, el responsable es el <b>primer</b> vnode tras la costura: se da la vuelta.</li></ul>';
    },
    lbl: function (dcId) {
      var dc = T5.dc(dcId), rf = T5.rf(dcId);
      return '<p class="rs-h">Datacenter</p><p class="rs-t"><b>' + dcId + '</b> · ' + dc.city + '</p><ul class="rs-ul">' +
        (rf ? '<li>' + code(q(dcId) + ': ' + rf) + ' → ' + rf + ' réplica' + (rf > 1 ? 's' : '') + ' de cada partición aquí, en <b>racks distintos</b> cuando se puede.</li>'
            : '<li>El keyspace no incluye ' + code(q(dcId)) + ': aquí no hay copias.</li>') +
        '<li>Este anillo muestra solo los vnodes de ' + dcId + '.</li></ul>';
    },
    tk: function () {
      if (!cur) return '';
      return '<p class="rs-h">Token</p><p class="rs-range">' + code('token(' + q(cur.key) + ') =') + '<br>' + code(T5.tokenStr(cur.token.big)) + '</p>' +
        '<ul class="rs-ul"><li>Un único punto para toda la partición ' + code(q(cur.key)) + '.</li><li>La línea lo marca en los tres anillos: en cada uno cae dentro de un rango.</li></ul>';
    }
  };
  /* the lookup, as the four steps of T5.4.4 */
  function lookupHTML() {
    var k = cur.key, s = prog.step, tk = prog.step >= 1 ? T5.tokenStr(cur.token.big) : '…';
    function li(i, h) { return '<li class="' + (s > i ? 'done' : s === i ? 'cur' : 'todo') + '">' + h + '</li>'; }
    var rows = '<table class="rs-rows"><tr><th>user_id</th><th>event_time</th></tr>' +
      ['t₁', 't₂', 't₃'].map(function (t) { return '<tr><td>' + esc(q(k)) + '</td><td>' + t + '</td></tr>'; }).join('') + '</table>';
    return '<p class="rs-h">Cómo encuentra ' + code(esc(q(k))) + ' (T5.4.4)</p><ol class="rs-steps">' +
      li(0, '<b>Calcula el token</b> de la partition key.' + (s <= 1 ? '<div class="rs-part">' + rows + '<span>Las filas de ' + code(esc(q(k))) + ' comparten partition key → <b>un solo token</b>: se coloca la partición, no cada fila.</span></div>' : '') +
        (s >= 1 ? '<div class="rs-tok">' + code('token(' + esc(q(k)) + ') = ' + tk) + '</div>' : '')) +
      li(1, '<b>Localiza el rango</b> que contiene ese token.') +
      li(2, '<b>Determina el nodo</b> que posee ese rango: el primer vnode en sentido horario.') +
      li(3, '<b>Aplica la estrategia</b> del keyspace: sigue en sentido horario hasta tener RF nodos por DC, en racks distintos.') +
      '</ol>';
  }
  function repsHTML() {
    if (!cur || prog.step < 2) return '';
    return '<p class="rs-h">Réplicas de ' + code(esc(q(cur.key))) + '</p>' + vis.map(T5.dc).map(function (dc) {
      var w = cur.dcs[dc.id], log = prog.log[dc.id] || [];
      if (!w.rf) return '<div class="rs-dc none"><b>' + dc.id + '</b><span>RF 0 · sin copias</span></div>';
      return '<div class="rs-dc"><b>' + dc.id + '</b><span>' + (log.length ? log.map(function (e) {
        var n = nodeOf(e.node);
        if (e.act === 'pick') return '<em class="pk"><i class="sw n' + n.num + '"></i>' + e.ord + ' · ' + n.name + '</em>';
        return '<em class="sk" title="' + n.name + (e.act === 'rack' ? ': su ' + n.rack + ' ya tiene copia' : ': ya elegido') + '">✕ ' + n.num + '</em>';
      }).join('') : '<em class="wait">RF ' + w.rf + ' · por buscar</em>') + '</span></div>';
    }).join('') + '<p class="rs-f">En orden de recorrido. <b>✕ n</b> = nodo que se salta: ya elegido, o su rack ya tiene copia.</p>';
  }
  function renderSide() {
    var h = hover ? (THEORY[hover.t] ? THEORY[hover.t].apply(null, hover.a) : '') : '';
    dynEl.innerHTML = h || (cur ? lookupHTML() : THEORY.def());
    repsEl.innerHTML = repsHTML();
  }
  function renderPick() {
    if (mode !== 'explore') { pickEl.innerHTML = ''; return; }
    pickEl.innerHTML = '<p class="rs-h">Partition key · ' + code('user_id') + '</p><div class="rs-keys">' + T5.PARTS.map(function (k) {
      return '<button type="button" data-key="' + k + '"' + (k === keySel ? ' class="on"' : '') + '>' + q(k) + '</button>';
    }).join('') + '<input type="text" maxlength="24" spellcheck="false" aria-label="Otra partition key" placeholder="otra…"></div>' +
      '<button type="button" class="rs-go">▶ Buscar ' + q(keySel) + '</button>';
  }
  pickEl.addEventListener('click', function (e) {
    var b = e.target.closest('[data-key]');
    if (b) { keySel = b.getAttribute('data-key'); pickEl.querySelector('input').value = ''; syncPick(); lookup(keySel); return; }
    if (e.target.closest('.rs-go')) lookup(keySel);
  });
  pickEl.addEventListener('input', function (e) {
    var v = e.target.value.trim();
    if (v) keySel = v; else keySel = T5.PARTS[0];
    syncPick();
  });
  pickEl.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.tagName === 'INPUT') lookup(keySel); });
  function syncPick() {
    pickEl.querySelectorAll('[data-key]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-key') === keySel); });
    pickEl.querySelector('.rs-go').textContent = '▶ Buscar ' + q(keySel);
  }

  /* ---------- hover ---------- */
  function lightNode(dcId, nodeId) {
    keyEl.querySelectorAll('[data-n]').forEach(function (b) { b.classList.toggle('hl', !!nodeId && b.getAttribute('data-n') === nodeId); });
    T5.DCS.forEach(function (dc) {
      if (!layer[dc.id]) return;
      var g = layer[dc.id].g, on = dc.id === dcId && nodeId;
      g.classList.toggle('focus', !!on);
      g.querySelectorAll('[data-node]').forEach(function (e) { e.classList.toggle('hl', !!on && e.getAttribute('data-node') === nodeId); });
    });
  }
  svg.addEventListener('pointerover', function (e) {
    var t = e.target.closest('[data-k]'); if (!t) return;
    var p = t.getAttribute('data-k').split(':');
    hover = { t: p[0], a: p.slice(1).map(function (v, i) { return i === 1 ? +v : v; }) };
    if (p[0] === 'arc' || p[0] === 'dot') lightNode(p[1], T5.RING[p[1]][+p[2]].node); else lightNode(null);
    renderSide();
  });
  svg.addEventListener('pointerleave', function () { hover = null; lightNode(null); renderSide(); });

  /* ---------- animation helpers (resolve false when the ring was reset or closed meanwhile) ---------- */
  function anim(g, ms, f) {
    return new Promise(function (res) {
      if (g !== gen) { res(false); return; }
      if (T5.reduced || instant || ms <= 0) { f(1); res(true); return; }
      var t0 = performance.now();
      (function fr(now) {
        if (g !== gen) { res(false); return; }
        var t = T5.clamp((now - t0) / ms); f(T5.ease.inOut(t));
        if (t < 1) requestAnimationFrame(fr); else res(true);
      })(t0);
    });
  }
  function wait(g, ms) { if (instant) return Promise.resolve(g === gen); return new Promise(function (res) { setTimeout(function () { res(g === gen); }, T5.reduced ? 0 : ms); }); }

  function reset() {
    gen++; cur = null; prog = null;
    T5.DCS.forEach(function (dc) {
      if (!layer[dc.id]) return;
      layer[dc.id].fx.textContent = '';
      layer[dc.id].g.classList.remove('picked');
      layer[dc.id].g.querySelectorAll('.pick, .skip, .own').forEach(function (e) { e.classList.remove('pick', 'skip', 'own'); });
    });
    layer.tk.textContent = '';
    centreIdle(); renderSide();
  }
  function setKey(key) {
    reset();
    cur = T5.ringWalk(key); prog = { step: 0, log: {} };
    var c = layer.ctr; c.textContent = '';
    el('text', { class: 'c-s', y: -40, 'text-anchor': 'middle' }, c, 'partition key');
    el('text', { class: 'c-key', y: -16, 'text-anchor': 'middle' }, c, 'user_id = ' + q(key));
    renderSide();
  }

  /* 1 · Murmur3: the digits settle into the token */
  function hash() {
    var g = gen, c = layer.ctr, tk = T5.tokenStr(cur.token.big);
    el('text', { class: 'c-s', y: 8, 'text-anchor': 'middle' }, c, '↓ Murmur3');
    var t = el('text', { class: 'c-tok', y: 38, 'text-anchor': 'middle' }, c, '');
    var lbl = el('text', { class: 'c-s', y: 60, 'text-anchor': 'middle', opacity: 0 }, c, 'token');
    return anim(g, 900, function (u) {
      var keep = Math.floor(u * tk.length);
      t.textContent = tk.slice(0, keep) + tk.slice(keep).replace(/\d/g, function () { return String(Math.floor(Math.random() * 10)); });
      if (u >= 1) { t.textContent = tk; lbl.setAttribute('opacity', 1); }
    }).then(function (ok) { if (ok) { prog.step = 1; renderSide(); } return ok; });
  }
  /* 2 · the token as a line through every ring */
  function line() {
    var g = gen, f = cur.token.f, L = layer.tk;
    var ln = el('line', { class: 'tk-line', x1: pt(CTR, f)[0], y1: pt(CTR, f)[1], x2: pt(CTR, f)[0], y2: pt(CTR, f)[1] }, L);
    var ticks = MIDS.map(function (R) {
      var a = pt(R - BAND / 2 - 6, f), b = pt(R + BAND / 2 + 6, f);
      var gg = el('g', { class: 'tk-tick', opacity: 0 }, L);
      el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], class: 'halo' }, gg);
      el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, gg);
      return { g: gg, R: R };
    });
    var end = pt(352, f), tag = el('g', { class: 'tk-tag', opacity: 0 }, L);
    el('circle', { cx: end[0], cy: end[1], r: 5 }, tag);
    return anim(g, 700, function (u) {
      var r = T5.lerp(CTR, 352, u), p = pt(r, f);
      ln.setAttribute('x2', p[0]); ln.setAttribute('y2', p[1]);
      ticks.forEach(function (t) { if (r >= t.R - BAND / 2) t.g.setAttribute('opacity', 1); });
      if (u >= 1) tag.setAttribute('opacity', 1);
    }).then(function (ok) { if (ok) { prog.step = 2; renderSide(); } return ok; });
  }
  /* 3–4 · per DC: clockwise to the owning vnode, then on until RF nodes on distinct racks */
  function walkOne(dcId, g) {
    var w = cur.dcs[dcId], ring = T5.RING[dcId], Ly = layer[dcId], R = Ly.R, f0 = cur.token.f, pos = f0;
    if (!w.rf) return Promise.resolve(true);
    var trail = el('path', { class: 'walk', d: '', 'stroke-width': Math.round(BAND * 0.22) }, Ly.fx), probe = el('circle', { class: 'probe', r: 7, cx: pt(R, f0)[0], cy: pt(R, f0)[1] }, Ly.fx);
    var log = prog.log[dcId] = [], ord = 0;
    function dotOf(i) { return Ly.g.querySelector('[data-k="dot:' + dcId + ':' + i + '"]'); }
    return w.steps.reduce(function (pr, s, k) {
      return pr.then(function (ok) {
        if (!ok) return false;
        var to = ring[s.i].f; while (to < pos - 1e-9) to += 1;
        var from = pos, ms = Math.max(240, (to - from) * 360 * 16);
        return anim(g, ms, function (u) {
          var x = T5.lerp(from, to, u), p = pt(R, x);
          trail.setAttribute('d', arc(R, f0, Math.max(x, f0 + 1e-4)));
          probe.setAttribute('cx', p[0]); probe.setAttribute('cy', p[1]);
        }).then(function (ok2) {
          if (!ok2) return false;
          pos = to;
          var dot = dotOf(s.i), c = pt(R + BAND / 2 + 11, ring[s.i].f);
          if (k === 0) { Ly.g.querySelector('[data-k="arc:' + dcId + ':' + s.i + '"]').classList.add('own'); prog.step = Math.max(prog.step, 2); }
          if (s.act === 'pick') {
            ord++;
            dot.classList.add('pick');
            Ly.g.querySelectorAll('[data-a="' + s.i + '"]').forEach(function (e) { e.classList.add('pick'); }); /* only the range it landed on */
            var b = el('g', { class: 'badge' }, Ly.fx);
            el('circle', { cx: c[0], cy: c[1], r: 9.5 }, b);
            el('text', { x: c[0], y: +c[1] + 4, 'text-anchor': 'middle' }, b, ord);
          } else {
            dot.classList.add('skip');
            var sx = el('g', { class: 'skipx' }, Ly.fx);
            el('text', { x: c[0], y: +c[1] + 4.5, 'text-anchor': 'middle' }, sx, '✕');
          }
          log.push({ node: s.node, act: s.act, ord: ord });
          if (k === 1) prog.step = 3;
          renderSide();
          return wait(g, s.act === 'pick' ? (k === 0 ? 650 : 480) : 420);
        });
      });
    }, Promise.resolve(true)).then(function (ok) {
      if (ok) { Ly.g.classList.add('picked'); probe.remove(); }
      return ok;
    });
  }
  function walk(ids) {
    var g = gen;
    return Promise.all(ids.map(function (id, i) { return wait(g, i * 140).then(function (ok) { return ok && walkOne(id, g); }); }))
      .then(function (r) {
        var ok = r.every(Boolean) && g === gen;
        if (ok && vis.every(function (id) { return !cur.dcs[id].rf || prog.log[id]; })) { prog.step = 4; renderSide(); }
        return ok;
      });
  }
  /* explore mode: the whole lookup in one go, narrated in the side panel */
  function lookup(key) {
    setKey(key);
    var g = gen;
    return wait(g, 350).then(function (ok) { return ok && hash(); })
      .then(function (ok) { return ok && wait(g, 700); })
      .then(function (ok) { return ok && line(); })
      .then(function (ok) { return ok && wait(g, 500); })
      .then(function (ok) { return ok && walk(walkable()); });
  }
  function walkable() { return vis.filter(function (id) { return T5.rf(id) > 0; }); }
  /* show other rings: rebuild, and if a partition was looked up, redraw its result straight away */
  function setVis(list) {
    vis = ALL.filter(function (id) { return list.indexOf(id) >= 0; });
    var key = cur && cur.key;
    hover = null; build(); renderKey();
    if (!key) { reset(); return; }
    instant = true; setKey(key);
    hash().then(function (ok) { return ok && line(); }).then(function (ok) { return ok && walk(walkable()); })
      .then(function () { instant = false; }, function () { instant = false; });
  }

  /* ---------- open / close ---------- */
  var lastFocus = null;
  /* dcs: the rings to show (a walkthrough passes the DCs it touches; explore shows all) */
  function open(m, key, dcs) {
    mode = m;
    var want = ALL.filter(function (id) { return (dcs || ALL).indexOf(id) >= 0; });
    if (want.join() !== vis.join()) { vis = want; build(); }
    ov.classList.toggle('tour', m === 'tour');
    ov.querySelector('#ringEb').textContent = m === 'tour' ? 'El coordinador consulta el anillo' : 'Anillo de tokens · Murmur3Partitioner';
    ov.querySelector('#ringT').innerHTML = m === 'tour' ? '¿Qué nodos guardan ' + code(q(key)) + '?' : '¿En qué nodos vive una partición?';
    refreshLabels();
    hover = null; lightNode(null);
    renderPick(); renderKey();
    if (key) setKey(key); else reset();
    if (ov.hidden) {
      lastFocus = document.activeElement;
      ov.hidden = false; ov.classList.remove('in'); void ov.offsetWidth; ov.classList.add('in');
      if (m === 'explore') ov.querySelector('.ring-x').focus();
    }
  }
  function close() {
    if (ov.hidden) return;
    reset(); ov.hidden = true; var was = mode; mode = null;
    if (was === 'explore' && lastFocus && lastFocus.focus) lastFocus.focus();
  }
  ov.querySelector('.ring-x').addEventListener('click', close);
  ov.addEventListener('click', function (e) { if (e.target === ov && mode === 'explore') close(); });

  build();
  renderSide();
  return {
    open: open, close: close,
    isOpen: function () { return !ov.hidden; },
    mode: function () { return mode; },
    hash: hash, line: line, walk: walk,
    /* the walkthrough lays the ring beside its card: right / bottom insets in px */
    setInsets: function (r, b) { ov.style.setProperty('--ov-r', r + 'px'); ov.style.setProperty('--ov-b', b + 'px'); },
    refresh: function () { refreshLabels(); if (cur && mode === 'explore') reset(); if (mode) renderKey(); renderSide(); }
  };
};
