/* SVG scene for one datacenter: DC frame → racks → nodes (peer graph).
   Camera: a focus point (fx, fy) in world units shown at the centre of the "view rect"
   (the stage minus the info panel and legend); w = world units visible across the view rect.
   Each node is ONE rounded <rect>; m = 0 draws it as a circle (rx = size/2), m = 1 as a
   landscape node card. Its internals are drawn at card scale and shrunk into the circle,
   so circle → card is one continuous zoom ("semantic zoom").
   Hover is reported as { type: 'dc' | 'rack' | 'node' | 'comp', ... } through opts.onHover.
   Extra layers: replicas of one partition (setReplicas) and an effects layer (fx) used by the
   "follow a read" walkthrough: packets, coordinator, remote DCs, the read inside a node. */
window.T5 = window.T5 || {};

T5.Scene = function (svg, opts) {
  opts = opts || {};
  var NS = 'http://www.w3.org/2000/svg';
  var L = { pad: 50, top: 110, rackW: 340, rackH: 520, gap: 40, R: 34, cardW: 280, cardH: 176, cardRx: 18 };
  var CW = L.cardW, CH = L.cardH, HALF = CH / 2;
  var world, dc = null, racks = [], nodes = [], edges = [], labels = [], byNode = {}, byRack = {};
  var gRep, gF, chipT, btnRep, btnNext, repLinks = [], rep = null;
  var view = { W: 1, H: 1, vx: 0, vy: 0, vw: 1, vh: 1 };
  var cam = { fx: 600, fy: 340, w: 1300 };
  var frameW = 0, frameH = 0, hover = null, hoverKey = '';

  function el(tag, attrs, parent, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    if (parent) parent.appendChild(e);
    return e;
  }
  function label(e, base, minPx, max) { labels.push({ el: e, base: base, min: minPx, max: max || 1.8 }); return e; }

  /* shared defs: flush gradient + arrowhead (both in card-local coordinates) */
  var defs = el('defs', {}, svg);
  var grad = el('linearGradient', { id: 'flushGrad', gradientUnits: 'userSpaceOnUse', x1: 0, y1: 64, x2: 0, y2: 120 }, defs);
  el('stop', { offset: '0', style: 'stop-color:var(--mem)' }, grad);
  el('stop', { offset: '1', style: 'stop-color:var(--sst)' }, grad);
  var mk = el('marker', { id: 'flushHead', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 5, markerHeight: 5, orient: 'auto' }, defs);
  el('path', { d: 'M0,0 L10,5 L0,10 z', class: 'flush-head' }, mk);
  var clips = el('g', {}, defs);

  function rackX(i) { return L.pad + i * (L.rackW + L.gap); }

  /* a small SVG button (moves and scales with the scene) */
  function sbtn(parent, x, y, text, onClick, cls) {
    var g = el('g', { class: 'sbtn' + (cls ? ' ' + cls : ''), tabindex: 0, role: 'button' }, parent);
    var r = el('rect', { x: x, y: y - 2, height: 30, rx: 15 }, g);
    var t = el('text', { x: x + 14, y: y + 18.5 }, g, text);
    g.addEventListener('click', function (ev) { ev.stopPropagation(); onClick(); });
    g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.stopPropagation(); onClick(); } });
    var b = {
      g: g, x: x, w: 0,
      fit: function () { var w = 0; try { w = t.getComputedTextLength(); } catch (e) {} b.w = (w || t.textContent.length * 7.8) + 28; r.setAttribute('width', b.w); return b; },
      set: function (s) { t.textContent = s; return b.fit(); },
      place: function (nx) { b.x = nx; r.setAttribute('x', nx); t.setAttribute('x', nx + 14); return b; }
    };
    return b.fit();
  }

  /* ---- node internals, drawn in card-local coordinates (0..CW × 0..CH).
     data-comp = hover target; data-for = lights up with that component. ---- */
  function internals(parent) {
    var g = el('g', { class: 'int' }, parent);
    el('rect', { class: 'z-ram', 'data-for': 'ram', x: 0, y: 0, width: CW, height: HALF }, g);
    el('rect', { class: 'z-disk', 'data-for': 'disk', x: 0, y: HALF, width: CW, height: HALF }, g);
    el('line', { class: 'divider', x1: 10, y1: HALF, x2: CW - 10, y2: HALF }, g);
    var mem = el('rect', { class: 'c c-mem', 'data-comp': 'mem', x: 160, y: 22, width: 106, height: 42, rx: 8 }, g);
    var sst1 = el('rect', { class: 'c c-sst ghost', 'data-comp': 'sst', x: 165, y: 117, width: 106, height: 42, rx: 8 }, g);
    var sst2 = el('rect', { class: 'c c-sst', 'data-comp': 'sst', x: 160, y: 122, width: 106, height: 42, rx: 8 }, g);
    var log = el('rect', { class: 'c c-log', 'data-comp': 'log', x: 14, y: 122, width: 106, height: 42, rx: 8 }, g);
    el('path', { class: 'flush', 'data-for': 'flush', d: 'M213,64 V118', 'marker-end': 'url(#flushHead)' }, g);
    el('path', { class: 'flush-flow', d: 'M213,66 V114' }, g);
    el('path', { class: 'hit', 'data-comp': 'flush', d: 'M213,66 V116' }, g);
    var t = el('g', { class: 'int-txt' }, g);
    el('rect', { class: 'tag', 'data-comp': 'ram', 'pointer-events': 'all', x: 12, y: 12, width: 40, height: 18, rx: 5 }, t);
    el('text', { class: 'tag-t', 'data-for': 'ram', x: 32, y: 25 }, t, 'RAM');
    el('rect', { class: 'tag', 'data-comp': 'disk', 'pointer-events': 'all', x: 12, y: 97, width: 50, height: 18, rx: 5 }, t);
    el('text', { class: 'tag-t', 'data-for': 'disk', x: 37, y: 110 }, t, 'Disco');
    el('text', { class: 'c-name', 'data-for': 'mem', x: 213, y: 41 }, t, 'Memtable');
    el('text', { class: 'c-cap', 'data-for': 'mem', x: 213, y: 56 }, t, 'mutable');
    el('text', { class: 'c-name', 'data-for': 'sst', x: 213, y: 141 }, t, 'SSTable');
    el('text', { class: 'c-cap', 'data-for': 'sst', x: 213, y: 156 }, t, 'inmutable');
    el('text', { class: 'c-name', 'data-for': 'log', x: 67, y: 141 }, t, 'Commit log');
    el('text', { class: 'c-cap', 'data-for': 'log', x: 67, y: 156 }, t, 'secuencial');
    el('rect', { class: 'flush-bg', x: 220, y: 81, width: 40, height: 15, rx: 4 }, t);
    el('text', { class: 'flush-t', 'data-for': 'flush', x: 240, y: 92 }, t, 'flush');
    /* replica mode: the partition's row in this node's SSTables, or "no copy" */
    var chip = el('g', { class: 'rowchip' }, t);
    el('rect', { x: 222, y: 100, width: 48, height: 16, rx: 5 }, chip);
    var rowT = el('text', { x: 246, y: 111.5 }, chip, '');
    var nocopy = el('text', { class: 'nocopy', x: 86, y: 52 }, t, '');
    return { g: g, txt: t, parts: Array.prototype.slice.call(g.querySelectorAll('[data-comp],[data-for]')),
             rowT: rowT, nocopy: nocopy, mem: mem, sst1: sst1, sst2: sst2, log: log };
  }

  function build(dcData) {
    dc = dcData; racks = []; nodes = []; edges = []; labels = []; byNode = {}; byRack = {}; repLinks = [];
    hover = null; hoverKey = ''; fxGen++;
    if (world) world.remove();
    clips.textContent = '';
    var n = dc.racks.length;
    frameW = L.pad * 2 + n * L.rackW + (n - 1) * L.gap;
    frameH = L.top + L.rackH + 50;
    world = el('g', { class: 'world' }, svg);

    /* DC frame */
    var fr = el('g', { class: 'dc-g' }, world);
    el('rect', { class: 'dc-frame', x: 0, y: 0, width: frameW, height: frameH, rx: 26 }, fr);
    label(el('text', { class: 'dc-eyebrow', x: 34, y: 46 }, fr, 'DATACENTER'), 13, 8);
    var title = label(el('text', { class: 'dc-title', x: 34, y: 86 }, fr), 30, 12);
    el('tspan', { class: 'dc-id' }, title, dc.id);
    el('tspan', { class: 'dc-city' }, title, ' · ' + dc.city);
    chipT = label(el('text', { class: 'dc-chip', x: frameW - 34, y: 80, 'text-anchor': 'end' }, fr, ''), 14, 9);
    title.setAttribute('font-size', 30);
    var tw = 0; try { tw = title.getComputedTextLength(); } catch (e) {}
    var bx = 34 + (tw || 17 * (dc.id.length + dc.city.length + 3)) + 22;
    btnRep = sbtn(fr, bx, 63, 'Réplicas de una partición', function () { if (opts.onRepToggle) opts.onRepToggle(); }, 'rep-btn');
    btnNext = sbtn(fr, bx, 63, '↻ otra partición', function () { if (opts.onRepNext) opts.onRepNext(); }, 'rep-next');

    var gR = el('g', { class: 'racks' }, world);
    var gE = el('g', { class: 'edges' }, world);
    gRep = el('g', { class: 'rep-links' }, world);
    var gN = el('g', { class: 'nodes' }, world);
    gF = el('g', { class: 'fx' }, world);

    dc.racks.forEach(function (rk, i) {
      var x = rackX(i);
      var g = el('g', { class: 'rack', 'data-rack': rk.id, tabindex: 0, role: 'button',
                        'aria-label': rk.id + ', ' + rk.nodes.length + ' nodos' }, gR);
      el('rect', { class: 'rack-frame', x: x, y: L.top, width: L.rackW, height: L.rackH, rx: 18 }, g);
      label(el('text', { class: 'rack-label', x: x + 22, y: L.top + 40 }, g, rk.id), 20, 10);
      label(el('text', { class: 'rack-sub', x: x + L.rackW - 22, y: L.top + 40, 'text-anchor': 'end' }, g,
               rk.nodes.length + ' nodos'), 14, 8);
      var R = { id: rk.id, g: g, op: 1, x: x, nodes: [] };
      R.btn = sbtn(g, x + 96, L.top + 22, 'Ejemplo: copia de una partición', function () { if (opts.onRepToggle) opts.onRepToggle(); }, 'rack-btn');
      racks.push(R); byRack[rk.id] = R;

      rk.nodes.forEach(function (nd, k) {
        var zig = ((i + k) % 2) ? 232 : 108;
        var c0 = { x: x + zig, y: L.top + (k ? 372 : 200) };
        var c1 = { x: x + L.rackW / 2, y: L.top + 80 + HALF + k * (CH + 56) };
        var g2 = el('g', { class: 'node', 'data-rack': rk.id, 'data-node': nd.id }, gN);
        var shape = el('rect', { class: 'node-shape' }, g2);
        var cp = el('clipPath', { id: 'clip-' + nd.id }, clips);
        var cr = el('rect', {}, cp);
        var wrap = el('g', { 'clip-path': 'url(#clip-' + nd.id + ')' }, g2);
        var inner = internals(wrap);
        var t = label(el('text', { class: 'node-title', 'text-anchor': 'middle' }, g2), 15, 10);
        el('tspan', { class: 'nt-name' }, t, nd.name);
        var ip = el('tspan', { class: 'nt-ip' }, t, '  ' + nd.ip);
        var badge = label(el('text', { class: 'rep-badge', 'text-anchor': 'middle' }, g2, 'réplica'), 12, 9);
        var nfx = el('g', { class: 'nfx' }, g2);                 /* unclipped, card-local: read callouts */
        var N = { id: nd.id, rack: rk.id, m: 0, c0: c0, c1: c1, g: g2, shape: shape, clip: cr,
                  int: inner.g, txt: inner.txt, parts: inner.parts, in: inner, title: t, ip: ip, badge: badge, nfx: nfx,
                  cx: c0.x, cy: c0.y, w: 2 * L.R, h: 2 * L.R };
        nodes.push(N); R.nodes.push(N); byNode[nd.id] = N;
      });
    });

    /* peer graph: every node talks to every node */
    for (var a = 0; a < nodes.length; a++) for (var b = a + 1; b < nodes.length; b++) {
      var same = nodes[a].rack === nodes[b].rack;
      edges.push({ a: nodes[a], b: nodes[b], same: same, el: el('line', { class: same ? 'edge' : 'edge x' }, gE) });
    }

    /* interaction */
    racks.forEach(function (R) {
      R.g.addEventListener('click', function (ev) { ev.stopPropagation(); if (opts.onRack) opts.onRack(R.id); });
      R.g.addEventListener('keydown', function (ev) {
        if (ev.target !== R.g) return;
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); if (opts.onRack) opts.onRack(R.id); }
      });
      R.g.addEventListener('focus', function () { setHover({ type: 'rack', id: R.id }); });
      R.g.addEventListener('blur', function () { setHover(null); });
    });
    nodes.forEach(function (N) {
      N.g.addEventListener('click', function (ev) { ev.stopPropagation(); if (N.m < 0.5 && opts.onRack) opts.onRack(N.rack); });
    });
    world.addEventListener('pointerover', function (ev) { setHover(hit(ev.target)); });
    world.addEventListener('pointerleave', function () { setHover(null); });
    refreshKS();
    rep = null; /* a new DC starts without replicas; the app sets this DC's own right after */
    applyRep();
  }

  svg.addEventListener('click', function () { if (opts.onBackground) opts.onBackground(); });

  /* ---- hover ---- */
  function hit(t) {
    if (!t || !t.closest) return null;
    if (t.closest('.sbtn') || t.closest('.fx')) return null;
    var nEl = t.closest('.node');
    if (nEl) {
      var N = byNode[nEl.getAttribute('data-node')], c = t.closest('[data-comp]');
      if (c && N.m > 0.5) return { type: 'comp', comp: c.getAttribute('data-comp'), node: N.id, rack: N.rack };
      return { type: 'node', id: N.id, rack: N.rack };
    }
    var rEl = t.closest('.rack');
    if (rEl) return { type: 'rack', id: rEl.getAttribute('data-rack') };
    if (t.closest('.dc-g')) return { type: 'dc', id: dc.id };
    return null;
  }
  function keyOf(h) { return h ? [h.type, h.id, h.comp, h.node].join(':') : ''; }
  function setHover(h) {
    var k = keyOf(h);
    if (k === hoverKey) return;
    hoverKey = k; hover = h;
    highlight(h);
    if (opts.onHover) opts.onHover(h);
  }
  /* visual highlight only. Extra type for links from the info panel:
     { type: 'comps', comp } = that component in every open node card. */
  function highlight(h) {
    if (!world) return;
    world.classList.toggle('all-hot', !!h && h.type === 'dc');
    racks.forEach(function (R) { R.g.classList.toggle('hot', !!h && h.type === 'rack' && h.id === R.id); });
    nodes.forEach(function (N) {
      var hotNode = !!h && ((h.type === 'rack' && h.id === N.rack) || (h.type === 'node' && h.id === N.id));
      var cf = !!h && ((h.type === 'comp' && h.node === N.id) || (h.type === 'comps' && N.m > 0.5));
      N.g.classList.toggle('hot', hotNode);
      N.g.classList.toggle('cf', cf);
      N.parts.forEach(function (p) {
        p.classList.toggle('hl', cf && (p.getAttribute('data-comp') || p.getAttribute('data-for')) === h.comp);
      });
    });
  }

  /* ---- keyspace + replicas of one partition ---- */
  function refreshKS() {
    if (!chipT) return;
    var rf = T5.rf(dc.id);
    chipT.textContent = rf ? "NetworkTopologyStrategy · '" + dc.id + "': " + rf : 'sin réplicas en este keyspace';
  }
  /* r = null (off) or { key, ids: replica node ids in THIS datacenter } */
  function setReplicas(r) { rep = r; applyRep(); }
  function applyRep() {
    if (!world) return;
    /* only ids that belong to this DC: a replica list left over from another DC must never draw */
    var on = !!rep, ids = on ? (rep.ids || []).filter(function (id) { return byNode[id]; }) : [];
    world.classList.toggle('repmode', on);
    nodes.forEach(function (N) {
      var isRep = on && ids.indexOf(N.id) >= 0;
      N.g.classList.toggle('rep', isRep);
      N.g.classList.toggle('norep', on && !isRep);
      N.in.rowT.textContent = on ? rep.key : '';
      N.in.nocopy.textContent = on ? 'sin copia de ' + rep.key : '';
    });
    gRep.textContent = ''; repLinks = [];
    for (var i = 0; i < ids.length; i++) for (var j = i + 1; j < ids.length; j++) {
      repLinks.push({ a: byNode[ids[i]], b: byNode[ids[j]], el: el('path', { class: 'rep-link' }, gRep) });
    }
    btnRep.set(on ? 'Réplicas de \'' + rep.key + '\'' : 'Réplicas de una partición');
    btnRep.g.classList.toggle('on', on);
    btnRep.g.setAttribute('aria-pressed', String(on));
    btnNext.place(btnRep.x + btnRep.w + 8);
    racks.forEach(function (R) {
      R.btn.set(on ? 'Copia de \'' + rep.key + '\'' : 'Ejemplo: copia de una partición');
      R.btn.g.classList.toggle('on', on);
    });
    render();
  }

  /* ---- camera ---- */
  function scale() { return view.vw / cam.w; }
  function camBox(bx, by, bw, bh, pad) {
    return { fx: bx + bw / 2, fy: by + bh / 2, w: Math.max(bw, bh * view.vw / view.vh) * pad };
  }
  function camFor(rackId) {
    var R = rackId && byRack[rackId];
    if (R) return camBox(R.x - 14, L.top - 14, L.rackW + 28, L.rackH + 28, 1.04);
    return camBox(0, 0, frameW, frameH, 1.06);
  }
  function smooth(t) { return t * t * (3 - 2 * t); }

  function render() {
    if (!world) return;
    var s = scale();
    var x0 = cam.fx - (view.vx + view.vw / 2) / s, y0 = cam.fy - (view.vy + view.vh / 2) / s;
    svg.setAttribute('viewBox', x0 + ' ' + y0 + ' ' + view.W / s + ' ' + view.H / s);
    labels.forEach(function (l) {
      l.el.setAttribute('font-size', T5.clamp(l.min / s, l.base, l.base * l.max).toFixed(2));
    });
    racks.forEach(function (R) { R.g.setAttribute('opacity', R.op.toFixed(3)); });
    nodes.forEach(function (N) {
      var e = smooth(T5.clamp(N.m));
      var cx = T5.lerp(N.c0.x, N.c1.x, e), cy = T5.lerp(N.c0.y, N.c1.y, e);
      var w = T5.lerp(2 * L.R, CW, e), h = T5.lerp(2 * L.R, CH, e), rx = T5.lerp(L.R, L.cardRx, e);
      N.cx = cx; N.cy = cy; N.w = w; N.h = h;
      var a = { x: cx - w / 2, y: cy - h / 2, width: w, height: h, rx: rx };
      for (var k in a) { N.shape.setAttribute(k, a[k]); N.clip.setAttribute(k, a[k]); }
      var kk = Math.min(w / CW, h / CH);
      var tr = 'translate(' + (cx - CW * kk / 2) + ',' + (cy - CH * kk / 2) + ') scale(' + kk + ')';
      N.int.setAttribute('transform', tr);
      N.nfx.setAttribute('transform', tr);
      N.txt.setAttribute('opacity', T5.clamp((kk - 0.62) / 0.3).toFixed(3));
      N.title.setAttribute('x', cx);
      N.title.setAttribute('y', cy - h / 2 - 11);
      N.badge.setAttribute('x', cx);
      N.badge.setAttribute('y', cy + h / 2 + 20);
      N.ip.setAttribute('opacity', e.toFixed(3));
      N.g.setAttribute('opacity', byRack[N.rack].op.toFixed(3));
      N.g.classList.toggle('card', e > 0.5);
    });
    edges.forEach(function (E) {
      var o = (byRack[E.a.rack].op + byRack[E.b.rack].op) / 2;
      E.el.setAttribute('x1', E.a.cx); E.el.setAttribute('y1', E.a.cy);
      E.el.setAttribute('x2', E.b.cx); E.el.setAttribute('y2', E.b.cy);
      E.el.setAttribute('opacity', ((E.same ? 0.7 : 0.4) * o * (rep ? 0.35 : 1)).toFixed(3));
    });
    /* replica links bow away from the replicas' centre, so they never run through another node */
    var gx = 0, gy = 0;
    repLinks.forEach(function (E) { gx += E.a.cx + E.b.cx; gy += E.a.cy + E.b.cy; });
    if (repLinks.length) { gx /= repLinks.length * 2; gy /= repLinks.length * 2; }
    repLinks.forEach(function (E) {
      var o = Math.min(byRack[E.a.rack].op, byRack[E.b.rack].op);
      var mx = (E.a.cx + E.b.cx) / 2, my = (E.a.cy + E.b.cy) / 2, dx = E.b.cx - E.a.cx, dy = E.b.cy - E.a.cy;
      var len = Math.sqrt(dx * dx + dy * dy) || 1, nx = -dy / len, ny = dx / len;
      if ((mx - gx) * nx + (my - gy) * ny < 0) { nx = -nx; ny = -ny; }
      if (repLinks.length === 1) { nx = 0; ny = -1; }
      var k = len * 0.22;
      E.el.setAttribute('d', 'M' + E.a.cx + ',' + E.a.cy + ' Q' + (mx + nx * k) + ',' + (my + ny * k) + ' ' + E.b.cx + ',' + E.b.cy);
      E.el.setAttribute('opacity', (o * (1 - smooth(T5.clamp(Math.max(E.a.m, E.b.m))) * 0.85)).toFixed(3));
    });
    renderFx();
  }

  /* state of every node/rack for a given focus (null = whole DC) */
  function target(rackId) {
    var m = {}, op = {};
    nodes.forEach(function (N) { m[N.id] = rackId && N.rack === rackId ? 1 : 0; });
    racks.forEach(function (R) { op[R.id] = !rackId || R.id === rackId ? 1 : 0.18; });
    return { cam: camFor(rackId), m: m, op: op };
  }
  function snapshot() {
    var m = {}, op = {};
    nodes.forEach(function (N) { m[N.id] = N.m; });
    racks.forEach(function (R) { op[R.id] = R.op; });
    return { cam: { fx: cam.fx, fy: cam.fy, w: cam.w }, m: m, op: op };
  }
  function blend(from, to, t, path) {
    var p = path(t);
    cam.fx = p[0]; cam.fy = p[1]; cam.w = p[2];
    nodes.forEach(function (N) { N.m = T5.lerp(from.m[N.id], to.m[N.id], t); });
    racks.forEach(function (R) { R.op = T5.lerp(from.op[R.id], to.op[R.id], t); });
    render();
  }
  function markSel(rackId) {
    racks.forEach(function (R) { R.g.classList.toggle('sel', R.id === rackId); });
    svg.classList.toggle('focused', !!rackId);
  }

  /* =====================================================================
     Effects layer for the read walkthrough. Everything here is cleared by fx.clear().
     Points are world units; "in" = the left edge, "portal:dcX" = a remote DC (its own small
     frame BELOW this one, reached through a door in the frame's bottom edge).
     ===================================================================== */
  var fxGen = 0, coordId = null, coordEls = null, countText = '', portals = {}, fxState = {}, wideBox = null;
  function pos(p) {
    if (typeof p === 'string') {
      if (p.indexOf('portal:') === 0) { var P = portals[p.slice(7)]; return P ? { x: P.x, y: P.y } : { x: frameW, y: frameH }; }
      var N = byNode[p]; return N ? { x: N.cx, y: N.cy } : { x: 0, y: 0 };
    }
    return p;
  }
  /* edge of a node's circle/card toward a point, so packets stop at the outline */
  function rim(id, toward) {
    var N = byNode[id]; if (!N) return pos(id);
    var dx = toward.x - N.cx, dy = toward.y - N.cy, d = Math.sqrt(dx * dx + dy * dy) || 1;
    if (N.m < 0.5) return { x: N.cx + dx / d * L.R, y: N.cy + dy / d * L.R };
    var k = Math.min(N.w / 2 / Math.abs(dx || 1e-6), N.h / 2 / Math.abs(dy || 1e-6));
    return { x: N.cx + dx * k, y: N.cy + dy * k };
  }
  function renderFx() {
    if (coordEls && byNode[coordId]) {
      var N = byNode[coordId];
      coordEls.ring.setAttribute('cx', N.cx); coordEls.ring.setAttribute('cy', N.cy);
      coordEls.ring.setAttribute('r', N.m < 0.5 ? L.R + 9 : 0);
      var by = N.cy + N.h / 2 + (N.g.classList.contains('rep') ? 40 : 22);
      coordEls.lbl.setAttribute('x', N.cx); coordEls.lbl.setAttribute('y', by);
      coordEls.cnt.setAttribute('x', N.cx); coordEls.cnt.setAttribute('y', by + 18);
      coordEls.cnt.textContent = countText;
      /* once nodes are cards (inside a rack) the label would sit on the next card's title */
      var lo = (1 - T5.clamp((N.m - 0.15) / 0.3)).toFixed(3);
      coordEls.lbl.setAttribute('opacity', lo); coordEls.cnt.setAttribute('opacity', lo);
    }
  }
  function anim(ms, step) {
    var gen = fxGen;
    return new Promise(function (resolve) {
      if (T5.reduced) { step(1); resolve(gen === fxGen); return; }
      var t0 = performance.now();
      (function f(now) {
        if (gen !== fxGen) { resolve(false); return; }
        var t = T5.clamp((now - t0) / ms);
        step(T5.ease.inOut(t));
        if (t < 1) requestAnimationFrame(f); else resolve(true);
      })(t0);
    });
  }
  var fx = {
    clear: function () {
      fxGen++;
      if (gF) gF.textContent = '';
      coordId = null; coordEls = null; countText = ''; portals = {}; fxState = {}; wideBox = null;
      nodes.forEach(function (N) {
        N.nfx.textContent = '';
        ['coord', 'asked', 'fxdim', 'reading'].forEach(function (c) { N.g.classList.remove(c); });
        [N.in.mem, N.in.sst1, N.in.sst2, N.in.log].forEach(function (r) { r.classList.remove('miss', 'found', 'skip', 'wrote'); });
        N.in.g.classList.remove('flash');
      });
      if (world) world.classList.remove('touring');
      render();
    },
    touring: function (on) { if (world) world.classList.toggle('touring', on); },
    coord: function (id) {
      coordId = id;
      byNode[id].g.classList.add('coord');
      coordEls = { ring: el('circle', { class: 'coord-ring' }, gF),
                   lbl: el('text', { class: 'coord-lbl', 'text-anchor': 'middle' }, gF, '[ coordinador ]'),
                   cnt: el('text', { class: 'coord-cnt', 'text-anchor': 'middle' }, gF, '') };
      renderFx();
    },
    count: function (s) { countText = s || ''; renderFx(); },
    asked: function (ids) { ids.forEach(function (id) { if (byNode[id]) byNode[id].g.classList.add('asked'); }); },
    /* remote datacenters: each gets a small frame of its own below this DC, joined to it by an
       inter-DC link that leaves through a door in the frame's bottom edge. list items:
       { dc, city, n (replicas asked there), reps (its replica ids), asked (ids asked) } */
    portals: function (list) {
      var BW = 384, BH = 196, G = 40, y0 = frameH + 130;
      var x = frameW - list.length * BW - (list.length - 1) * G;
      var gP = fxState.portals = el('g', { class: 'portals' }, gF);
      list.forEach(function (p, i) {
        var bx = x + i * (BW + G), cx = bx + BW / 2, rdc = T5.dc(p.dc);
        var g = el('g', { class: 'portal' }, gP);
        el('line', { class: 'wan', x1: cx, y1: frameH, x2: cx, y2: y0 }, g);
        el('rect', { class: 'portal-frame', x: bx, y: y0, width: BW, height: BH, rx: 20 }, g);
        el('text', { class: 'portal-eb', x: bx + 22, y: y0 + 34 }, g, 'OTRO DATACENTER');
        el('text', { class: 'portal-sub', x: bx + BW - 22, y: y0 + 34, 'text-anchor': 'end' }, g,
           p.n + ' de ' + p.reps.length + ' réplica' + (p.reps.length > 1 ? 's' : ''));
        var t = el('text', { class: 'portal-title', x: bx + 22, y: y0 + 70 }, g);
        el('tspan', { class: 'dc-id' }, t, p.dc);
        el('tspan', { class: 'dc-city' }, t, ' · ' + p.city);
        var nr = rdc.racks.length, rw = (BW - 44 - (nr - 1) * 10) / nr;
        rdc.racks.forEach(function (rk, j) {
          var rx = bx + 22 + j * (rw + 10), ry = y0 + 92;
          el('rect', { class: 'portal-rack', x: rx, y: ry, width: rw, height: 76, rx: 10 }, g);
          el('text', { class: 'portal-rl', x: rx + 10, y: ry + 18 }, g, rk.id);
          rk.nodes.forEach(function (n, k) {
            var cls = 'portal-node' + (p.reps.indexOf(n.id) >= 0 ? ' rep' : '') + (p.asked.indexOf(n.id) >= 0 ? ' ask' : '');
            el('circle', { class: cls, cx: rx + rw * (k + 1) / (rk.nodes.length + 1), cy: ry + 48, r: 11 }, g);
          });
        });
        el('circle', { class: 'wan-door', cx: cx, cy: frameH, r: 8 }, g);
        portals[p.dc] = { x: cx, y: y0, door: { x: cx, y: frameH }, g: g };
      });
      if (list.length) {
        var lx = x + BW / 2 - 20, ly = frameH + 60;
        el('text', { class: 'wan-lbl', x: lx, y: ly, 'text-anchor': 'end' }, gP, 'sale de ' + dc.id);
        el('text', { class: 'wan-lbl2', x: lx, y: ly + 24, 'text-anchor': 'end' }, gP, 'enlace entre datacenters');
        wideBox = [-40, 0, frameW + 80, y0 + BH + 10];
      }
    },
    /* hide the remote DCs while the camera is inside a rack (they would peek in at the bottom) */
    showPortals: function (on) { if (fxState.portals) fxState.portals.classList.toggle('off', !on); },
    portalHit: function (dcId, on) { var P = portals[dcId]; if (P) P.g.classList.toggle('hot', on); },
    /* to / from another datacenter: two legs, through the door in this frame's bottom edge */
    toRemote: function (from, dcId, ms) {
      var P = portals[dcId]; if (!P) return Promise.resolve(true);
      var me = this;
      return me.packet(from, P.door, ms * 0.55, 'remote').then(function (ok) {
        if (!ok) return false; P.g.classList.add('out'); return me.packet(P.door, 'portal:' + dcId, ms * 0.45, 'remote');
      });
    },
    fromRemote: function (dcId, to, ms) {
      var P = portals[dcId]; if (!P) return Promise.resolve(true);
      var me = this;
      return me.packet('portal:' + dcId, P.door, ms * 0.45, 'remote reply').then(function (ok) {
        return ok && me.packet(P.door, to, ms * 0.55, 'remote reply');
      });
    },
    /* a message dot travelling from a to b (node ids, points, 'portal:dcX') */
    packet: function (a, b, ms, cls) {
      var dot = el('circle', { class: 'pkt' + (cls ? ' ' + cls : ''), r: cls && cls.indexOf('remote') >= 0 ? 10 : 7 }, gF);
      var tail = el('line', { class: 'pkt-tail' + (cls ? ' ' + cls : '') }, gF);
      return anim(ms, function (t) {
        var A = pos(a), B = pos(b);
        if (typeof a === 'string' && byNode[a]) A = rim(a, B);
        if (typeof b === 'string' && byNode[b]) B = rim(b, A);
        var x = T5.lerp(A.x, B.x, t), y = T5.lerp(A.y, B.y, t), t2 = Math.max(0, t - 0.12);
        dot.setAttribute('cx', x); dot.setAttribute('cy', y);
        tail.setAttribute('x1', T5.lerp(A.x, B.x, t2)); tail.setAttribute('y1', T5.lerp(A.y, B.y, t2));
        tail.setAttribute('x2', x); tail.setAttribute('y2', y);
      }).then(function (ok) { dot.remove(); tail.remove(); return ok; });
    },
    /* a ring that grows and fades on a node (a local read when the coordinator is itself a replica) */
    pulse: function (id) {
      var N = byNode[id]; if (!N) return Promise.resolve(true);
      var c = el('circle', { class: 'pulse', cx: N.cx, cy: N.cy }, gF);
      return anim(700, function (t) { c.setAttribute('r', L.R + 4 + 26 * t); c.setAttribute('opacity', (1 - t).toFixed(3)); })
        .then(function (ok) { c.remove(); return ok; });
    },
    clearRead: function (id) {
      var N = byNode[id]; if (!N) return;
      N.nfx.textContent = ''; delete fxState[id];
      N.g.classList.remove('reading');
      [N.in.mem, N.in.sst1, N.in.sst2, N.in.log].forEach(function (r) { r.classList.remove('miss', 'found', 'skip', 'wrote'); });
      N.in.g.classList.remove('flash');
    },
    /* dim every node but these (e.g. the one being read) */
    focusOnly: function (ids) { nodes.forEach(function (N) { N.g.classList.toggle('fxdim', !!ids && ids.indexOf(N.id) < 0); }); },

    /* ---- the read inside one node card (card-local coordinates, drawn unclipped) ---- */
    read: function (id, step, data) {
      var N = byNode[id], G = N.nfx, S = fxState[id] || (fxState[id] = {});
      function probeTo(pts, ms) {
        if (!S.p) S.p = el('circle', { class: 'probe', r: 6, cx: pts[0][0], cy: pts[0][1] }, G);
        var seg = pts.slice(1), from = [+S.p.getAttribute('cx'), +S.p.getAttribute('cy')];
        return seg.reduce(function (pr, q) {
          return pr.then(function (ok) {
            if (!ok) return false;
            var f = from.slice(); from = q;
            return anim(ms / seg.length, function (t) { S.p.setAttribute('cx', T5.lerp(f[0], q[0], t)); S.p.setAttribute('cy', T5.lerp(f[1], q[1], t)); });
          });
        }, Promise.resolve(true));
      }
      function txt(x, y, s, cls, anchor) { return el('text', { x: x, y: y, class: cls, 'text-anchor': anchor || 'start' }, G, s); }
      N.g.classList.add('reading');
      if (step === 'in') return probeTo([[-46, 43], [150, 43]], 650);
      if (step === 'mem') {
        N.in.mem.classList.remove('miss'); void N.in.mem.getBBox(); N.in.mem.classList.add('miss');
        txt(84, 46, '✕ ' + data.key + ' no está', 'rd-bad', 'middle');
        txt(84, 60, 'ya se volcó a disco', 'rd-sub', 'middle');
        return anim(650, function () {});
      }
      if (step === 'sst') {
        return probeTo([[150, 43], [146, 140], [156, 140]], 700).then(function (ok) {
          if (!ok) return false;
          N.in.sst1.classList.add('found'); N.in.sst2.classList.add('found');
          el('path', { class: 'rd-lead', d: 'M271,127 H300' }, G);
          el('path', { class: 'rd-lead', d: 'M266,152 H300' }, G);
          txt(306, 123, 'SSTable antigua · t1', 'rd-h');
          txt(306, 137, "status='PENDING'", 'rd-v');
          txt(306, 160, 'SSTable nueva · t2', 'rd-h');
          txt(306, 174, "status='PAID'", 'rd-v');
          return anim(500, function () {});
        });
      }
      if (step === 'merge') {
        N.in.log.classList.add('skip');
        txt(67, 194, 'el commit log no se lee:', 'rd-sub', 'middle');
        txt(67, 206, 'solo sirve para recuperar', 'rd-sub', 'middle');
        var g = el('g', { class: 'rd-res' }, G);
        el('rect', { x: 300, y: 186, width: 150, height: 34, rx: 9 }, g);
        el('text', { x: 312, y: 201 }, g, '✓ gana la más reciente');
        el('text', { x: 312, y: 214, class: 'v' }, g, "status='PAID' (t2)");
        return anim(500, function () {});
      }
      if (step === 'out') return probeTo([[156, 140], [-46, 140]], 650).then(function (ok) { if (S.p) { S.p.remove(); S.p = null; } return ok; });
      return Promise.resolve(true);
    },

    /* ---- the write inside one node card (T5.4.10): commit log (disk, sequential) → memtable (RAM)
           → ACK. No SSTable is touched; a flush writes a NEW SSTable later. data.row = chip text ---- */
    write: function (id, step, data) {
      var N = byNode[id], G = N.nfx, S = fxState[id] || (fxState[id] = {});
      function probeTo(pts, ms) {
        if (!S.p) S.p = el('circle', { class: 'probe', r: 6, cx: pts[0][0], cy: pts[0][1] }, G);
        var seg = pts.slice(1), from = [+S.p.getAttribute('cx'), +S.p.getAttribute('cy')];
        return seg.reduce(function (pr, q) {
          return pr.then(function (ok) {
            if (!ok) return false;
            var f = from.slice(); from = q;
            return anim(ms / seg.length, function (t) { S.p.setAttribute('cx', T5.lerp(f[0], q[0], t)); S.p.setAttribute('cy', T5.lerp(f[1], q[1], t)); });
          });
        }, Promise.resolve(true));
      }
      function txt(x, y, s, cls, anchor) { return el('text', { x: x, y: y, class: cls, 'text-anchor': anchor || 'start' }, G, s); }
      function chip(x, y, s) {
        var g = el('g', { class: 'wr-chip' }, G);
        el('rect', { x: x, y: y, width: 52, height: 16, rx: 5 }, g);
        el('text', { x: x + 26, y: y + 11.5, 'text-anchor': 'middle' }, g, s);
      }
      N.g.classList.add('reading');
      if (step === 'in') return probeTo([[-46, 143], [10, 143]], 600);
      if (step === 'log') {
        N.in.log.classList.add('wrote');
        chip(68, 100, '+ ' + data.row);
        txt(67, 188, '1 · commit log: añade al final', 'rd-h', 'middle');
        txt(67, 201, 'secuencial · para recuperar tras una caída', 'rd-sub', 'middle');
        return anim(600, function () {});
      }
      if (step === 'mem') {
        return probeTo([[10, 143], [10, 90], [140, 43], [156, 43]], 800).then(function (ok) {
          if (!ok) return false;
          N.in.mem.classList.add('wrote');
          chip(187, 3, '+ ' + data.row);
          el('path', { class: 'rd-lead', d: 'M266,40 H300' }, G);
          txt(306, 37, '2 · memtable (RAM)', 'rd-h');
          txt(306, 50, 'la fila nueva queda en memoria', 'rd-sub');
          return anim(500, function () {});
        });
      }
      if (step === 'ack') {
        var g = el('g', { class: 'rd-res' }, G);
        el('rect', { x: 300, y: 128, width: 158, height: 34, rx: 9 }, g);
        el('text', { x: 312, y: 143 }, g, '✓ ACK al coordinador');
        el('text', { x: 312, y: 156, class: 's' }, g, 'sin tocar ninguna SSTable');
        el('path', { class: 'rd-lead', d: 'M271,145 H300' }, G);
        return probeTo([[156, 43], [-46, 43]], 650).then(function (ok) { if (S.p) { S.p.remove(); S.p = null; } return ok; });
      }
      if (step === 'flush') {
        N.in.g.classList.remove('flash'); void N.in.g.getBBox(); N.in.g.classList.add('flash');
        el('path', { class: 'rd-lead', d: 'M262,92 H300' }, G);
        txt(306, 88, 'más tarde: flush', 'rd-h');
        txt(306, 101, 'memtable llena → SSTable nueva', 'rd-sub');
        return anim(900, function () {});
      }
      return Promise.resolve(true);
    }
  };

  return {
    build: build,
    render: render,
    setView: function (v) { view = v; },
    camFor: camFor,
    builtFor: function () { return dc && dc.id; },
    refreshKS: refreshKS,
    setReplicas: setReplicas,
    fx: fx,
    /* DC overview seen from k times further away (k = 1: fits the view) */
    poseFar: function (k) {
      if (!world) return;
      var a = target(null);
      cam.fx = a.cam.fx; cam.fy = a.cam.fy; cam.w = a.cam.w * k;
      nodes.forEach(function (N) { N.m = 0; });
      racks.forEach(function (R) { R.op = 1; });
      markSel(null); render();
    },
    /* t = 0: DC overview; t = 1: inside rackId (smooth-zoom camera + node morph) */
    pose: function (rackId, t) {
      if (!world) return;
      var a = target(null), b = rackId ? target(rackId) : a;
      blend(a, b, rackId ? t : 0, T5.zoomPath([a.cam.fx, a.cam.fy, a.cam.w], [b.cam.fx, b.cam.fy, b.cam.w]));
      markSel(t > 0.5 ? rackId : null);
    },
    /* DC overview (t = 0) → pulled back to show the remote datacenters below it too (t = 1) */
    poseWide: function (t) {
      if (!world || !wideBox) return;
      var a = target(null), b = { cam: camBox(wideBox[0], wideBox[1], wideBox[2], wideBox[3], 1.05), m: a.m, op: a.op };
      blend(a, b, t, T5.zoomPath([a.cam.fx, a.cam.fy, a.cam.w], [b.cam.fx, b.cam.fy, b.cam.w]));
    },
    /* inside a rack, t = 0 → 1 zooms from the rack onto one node card (and its read callouts) */
    poseNode: function (id, t) {
      var N = byNode[id]; if (!N) return;
      var a = target(N.rack), ox = N.c1.x - CW / 2, oy = N.c1.y - CH / 2;
      var b = { cam: camBox(ox - 64, oy - 40, CW + 64 + 180, CH + 40 + 56, 1.06), m: a.m, op: a.op };
      blend(a, b, t, T5.zoomPath([a.cam.fx, a.cam.fy, a.cam.w], [b.cam.fx, b.cam.fy, b.cam.w]));
    },
    /* rack → rack while zoomed in: returns a step(t) function for the app's tween */
    lateral: function (rackId) {
      var from = snapshot(), to = target(rackId);
      var path = T5.zoomPath([from.cam.fx, from.cam.fy, from.cam.w], [to.cam.fx, to.cam.fy, to.cam.w]);
      markSel(rackId);
      return function (t) { blend(from, to, t, path); };
    },
    /* nearest rack to a stage point (for the scroll wheel) */
    pickRack: function (x, y) {
      if (hover && (hover.type === 'rack' || hover.rack)) return hover.rack || hover.id;
      var s = scale(), wx = cam.fx + (x - view.vx - view.vw / 2) / s, wy = cam.fy + (y - view.vy - view.vh / 2) / s;
      var best = null, bd = Infinity;
      racks.forEach(function (R) {
        var dx = Math.max(R.x - wx, 0, wx - R.x - L.rackW), dy = Math.max(L.top - wy, 0, wy - L.top - L.rackH);
        var d = dx * dx + dy * dy;
        if (d < bd) { bd = d; best = R.id; }
      });
      return best;
    },
    nodeY: function (id) { return byNode[id] ? byNode[id].cy : 0; },
    highlight: highlight,
    clearHover: function () { setHover(null); }
  };
};
