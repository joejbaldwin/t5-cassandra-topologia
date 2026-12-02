/* App: one continuous "depth" drives everything.
     depth 0 = Tierra (globe) · 1 = inside a datacenter · 2 = inside a rack (node cards).
   The scroll wheel scrubs depth directly and snaps to the nearest level when it stops;
   clicks, the breadcrumb, Esc and the browser history animate depth to a target.
   Hash routes: #/  ·  #/dc1  ·  #/dc1/rack2. Every settled level is a history entry.
   Two overlays sit on top of the levels: "Réplicas" (the replicas of one partition, shown at
   every level) and "Seguir una lectura" (js/read.js, a guided walkthrough that drives the camera). */
(function () {
  var $ = function (s) { return document.querySelector(s); };
  var body = document.body, stage = $('#stage'), canvas = $('#globe'), svg = $('#scene'), mk = $('#markers');
  var info = $('#info'), infoBody = $('#info-body'), crumbs = $('#crumbs'), hint = $('#hint'), legend = $('#legend');
  var clusterTag = $('#cluster'), hBack = $('#hBack'), hFwd = $('#hFwd');
  var K = 24; /* zoom ratio between "DC marker on the globe" and "DC frame fills the view" */
  var depth = 0, focusDC = null, focusRack = null, rotStart = null;
  var animId = 0, navId = 0, navKey = '', moving = false;
  var level = 'earth', uiKey = '', markerPos = [], markerEls = {}, hoverDC = null;
  var wheelDir = 0, wheelBase = null, snapTimer = 0, view = null;
  var hoverInfo = null, activeHover = null, revertTimer = 0, panelHover = false, linkKey = null;
  var repOn = false, partIx = 0, tour = null, tourCollapsed = null;
  function touring() { return !!tour && tour.active(); }
  function partKey() { return T5.PARTS[partIx]; }

  var globe = T5.Globe(canvas, { onMarkers: placeMarkers });
  var scene = T5.Scene(svg, {
    onRack: function (id) { if (!busy() && focusDC) go({ dc: focusDC, rack: id }); },
    onHover: function (h) { inspect(h); },
    onBackground: function () { if (!busy() && level === 'rack' && !moving) go({ dc: focusDC }); },
    onRepToggle: function () { if (!busy()) setRep(!repOn); },
    onRepNext: function () { if (!busy()) { partIx = (partIx + 1) % T5.PARTS.length; applyRep(); } }
  });
  var ring = T5.RingView(); /* the token ring overlay (js/ring.js) */
  /* while a walkthrough is playing, navigation belongs to it; once it has finished, any navigation ends it */
  function busy() { if (!touring()) return false; if (tour.playing()) return true; endTour(true); return false; }

  /* ---------- DC markers on the globe ---------- */
  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10.5 12 5l9 5.5V20H3z"/><path d="M7 20v-6.5h10V20M7 16.3h10"/></svg>';
  T5.DCS.forEach(function (dc) {
    var nodes = dc.racks.reduce(function (s, r) { return s + r.nodes.length; }, 0);
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'dcm'; b.dataset.dc = dc.id;
    b.setAttribute('aria-label', 'Datacenter ' + dc.id + ', ' + dc.city + '. Entrar.');
    b.innerHTML = '<span class="dcm-ring"></span><span class="dcm-ico">' + ICON + '</span>' +
      '<span class="dcm-lbl"><b>' + dc.id + '</b><span class="dcm-city"> ' + dc.city + '</span><span class="dcm-rf"></span>' +
      '<small>' + dc.racks.length + ' racks · ' + nodes + ' nodos</small></span>';
    b.addEventListener('click', function () { if (!busy()) go({ dc: dc.id }); });
    function on() { hoverDC = dc.id; globe.setHold(true); inspect({ type: 'dcm', id: dc.id }); }
    function off() { hoverDC = null; globe.setHold(false); inspect(null); }
    b.addEventListener('pointerenter', on); b.addEventListener('pointerleave', off);
    b.addEventListener('focus', on); b.addEventListener('blur', off);
    mk.appendChild(b); markerEls[dc.id] = b;
  });
  function placeMarkers(list) {
    markerPos = list;
    list.forEach(function (m) {
      var b = markerEls[m.id], o = T5.clamp((m.depth - 0.06) / 0.22);
      b.style.transform = 'translate(' + m.x.toFixed(1) + 'px,' + m.y.toFixed(1) + 'px)';
      b.style.opacity = o.toFixed(3);
      b.classList.toggle('off', o < 0.05);
      b.tabIndex = o < 0.05 ? -1 : 0;
    });
  }
  function markerHL(id) { for (var k in markerEls) markerEls[k].classList.toggle('hl', k === id); }
  /* the DC the wheel should dive into: hovered, else the visible one nearest the pointer */
  function pickDC(x, y) {
    if (hoverDC) return hoverDC;
    var best = null, bd = Infinity, deep = null, dd = -2;
    markerPos.forEach(function (m) {
      if (m.depth > dd) { dd = m.depth; deep = m.id; }
      if (m.depth < 0.12) return;
      var d = (m.x - x) * (m.x - x) + (m.y - y) * (m.y - y);
      if (d < bd) { bd = d; best = m.id; }
    });
    return best || deep || T5.DCS[0].id;
  }

  /* ---------- layout ---------- */
  function layout() {
    var W = stage.clientWidth, H = stage.clientHeight, wide = W >= 900;
    body.classList.toggle('narrow', !wide);
    var panel = wide && !info.classList.contains('collapsed') ? info.offsetWidth + 28 : 0;
    /* small screens during a walkthrough: the sheet takes the bottom 40 %, so the scene and globe sit above it */
    var tourSheet = !wide && body.classList.contains('touring') && !info.classList.contains('collapsed');
    var foot = wide ? 56 : tourSheet ? Math.round(H * 0.4) + 24 : 112; /* keep the scene clear of the legend (and the "i" button on small screens) */
    view = { W: W, H: H, vx: 0, vy: 0, vw: W - panel, vh: H - foot };
    ring.setInsets(panel, tourSheet ? foot : 0); /* a walkthrough's ring sits beside its card */
    scene.setView(view);
    globe.resize(W, H, view.vw / 2, tourSheet ? (H - foot) / 2 : H / 2);
    var g = globe.geom();
    clusterTag.style.transform = 'translate(' + g.cx + 'px,' + Math.min(H - 70, g.cy + g.R + 26) + 'px) translateX(-50%)';
    if (!moving) applyDepth(depth);
  }

  /* ---------- depth → what is on screen ---------- */
  function smooth(t) { return t * t * (3 - 2 * t); }
  function lerpLon(a, b, t) { var d = ((b - a) % 360 + 540) % 360 - 180; return a + d * t; }
  function applyDepth(d) {
    depth = d;
    var dc = focusDC && T5.dc(focusDC);
    if (d <= 1) {
      var z = Math.max(0, d), q = T5.clamp((z - 0.28) / 0.72);          /* q: zoom progress */
      if (dc && rotStart) {                                               /* turn toward the DC first */
        var r = smooth(T5.clamp(z / 0.45));
        globe.orient(lerpLon(rotStart.lon, dc.lon, r), T5.lerp(rotStart.lat, dc.lat, r));
      }
      globe.setScale(Math.pow(K, q));
      scene.poseFar(Math.pow(K, 1 - q));
      svg.style.opacity = T5.clamp(q * 2.4).toFixed(3);
      var co = 1 - T5.clamp((q - 0.3) / 0.45);
      canvas.style.opacity = co.toFixed(3);
      if (co > 0) globe.start(); else globe.stop();
      mk.style.opacity = (1 - T5.clamp(z * 5)).toFixed(3);
    } else {
      canvas.style.opacity = 0; globe.stop();
      svg.style.opacity = 1; mk.style.opacity = 0;
      scene.pose(focusRack, d - 1);
    }
    var atEarth = d < 0.001;
    mk.classList.toggle('gone', !atEarth);
    canvas.style.pointerEvents = atEarth ? '' : 'none';
    svg.classList.toggle('on', d > 0.9);
    globe.state.spin = atEarth;
    syncUI();
  }

  /* ---------- animation ---------- */
  function tween(ms, step) { /* cancellable; resolves true when it ran to the end */
    var id = ++animId;
    return new Promise(function (resolve) {
      if (T5.reduced || ms <= 0) { step(1); resolve(true); return; }
      var t0 = performance.now();
      moving = true;
      (function frame(now) {
        if (id !== animId) { resolve(false); return; }
        var t = T5.clamp((now - t0) / ms);
        step(T5.ease.inOut(t));
        if (t < 1) requestAnimationFrame(frame); else { moving = false; resolve(true); }
      })(t0);
    });
  }
  function cancel() { animId++; moving = false; globe.cancelRotate(); }
  function tweenDepth(to) {
    var from = depth, lo = Math.min(from, to), hi = Math.max(from, to);
    if (hi - lo < 1e-4) { applyDepth(to); return Promise.resolve(true); }
    var ms = Math.max(0, Math.min(hi, 1) - Math.min(lo, 1)) * 2100 + Math.max(0, Math.max(hi, 1) - Math.max(lo, 1)) * 1150;
    return tween(ms, function (e) { applyDepth(T5.lerp(from, to, e)); });
  }
  function setFocusDC(id) { /* only while on the globe (depth 0) */
    if (scene.builtFor() !== id) { scene.build(T5.dc(id)); focusRack = null; }
    focusDC = id;
    rotStart = globe.view();
    scene.setReplicas(repOn && !touring() ? { key: partKey(), ids: T5.replicas(partKey())[id] } : null);
  }

  /* ---------- routing ---------- */
  function parse() {
    var p = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    var dc = T5.dc(p[0]);
    if (!dc) return { dc: null, rack: null };
    var rack = T5.rack(dc, p[1]);
    return { dc: dc.id, rack: rack ? rack.id : null };
  }
  function hashOf(t) { return '#/' + (t.dc ? t.dc + (t.rack ? '/' + t.rack : '') : ''); }
  function go(t) {
    var h = hashOf({ dc: t.dc || null, rack: t.rack || null });
    if ((location.hash || '#/') === h) { navKey = ''; onRoute(); } else location.hash = h;
  }
  function onRoute() {
    var t = parse(), k = hashOf(t);
    if (k === navKey) return;
    navigate(t);
  }
  async function navigate(t) {
    var my = ++navId;
    navKey = hashOf(t);
    cancel();
    function ok(r) { return r && my === navId; }
    if (!t.dc) { if (ok(await tweenDepth(0))) settle(); return; }
    if (t.dc !== focusDC || !scene.builtFor()) {
      if (depth > 0 && !ok(await tweenDepth(0))) return;
      setFocusDC(t.dc);
    } else if (depth === 0) rotStart = globe.view();
    if (!t.rack) { if (ok(await tweenDepth(1))) settle(); return; }
    if (focusRack !== t.rack) {
      if (depth > 1.999 && focusRack) {                 /* rack → rack while zoomed in */
        var step = scene.lateral(t.rack);
        focusRack = t.rack;
        syncUI();
        if (!ok(await tween(1100, step))) return;
      } else {
        if (depth > 1 && !ok(await tweenDepth(1))) return;
        focusRack = t.rack;
      }
    }
    if (ok(await tweenDepth(2))) settle();
  }
  /* a level has been reached: record it in the history */
  function settle() {
    moving = false;
    var lvl = Math.round(depth);
    applyDepth(lvl);
    if (lvl === 0) { rotStart = null; globe.state.idleAt = performance.now(); }
    var h = hashOf(lvl === 0 ? {} : lvl === 1 ? { dc: focusDC } : { dc: focusDC, rack: focusRack });
    navKey = h;
    if ((location.hash || '#/') !== h) history.pushState(null, '', h);
    updateHist();
    if (T5.reduced) stage.animate([{ opacity: 0.3 }, { opacity: 1 }], { duration: 220 });
  }
  function onHist() { if (touring()) endTour(false); onRoute(); }
  window.addEventListener('popstate', onHist);
  window.addEventListener('hashchange', onHist);

  /* one level up / down (Esc, + and −) */
  function stepLevel(dir) {
    var lvl = Math.round(depth) + dir, cx = view.vw / 2, cy = view.vh / 2;
    if (lvl < 0 || lvl > 2) return;
    if (lvl === 0) go({});
    else if (lvl === 1) go({ dc: dir > 0 ? pickDC(cx, cy) : focusDC });
    else go({ dc: focusDC, rack: scene.pickRack(cx, cy) });
  }

  /* ---------- scroll wheel: scrub depth, snap when it stops ---------- */
  stage.addEventListener('wheel', function (e) {
    if (e.target.closest && e.target.closest('.info')) return; /* let the panel scroll */
    e.preventDefault();
    if (touring() && tour.playing()) return;
    if (touring()) endTour(true);
    var dy = e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    var dd = T5.clamp(-dy / 480, -0.35, 0.35);
    if ((dd > 0 && depth >= 2) || (dd < 0 && depth <= 0) || !dd) return;
    /* detent: one continuous gesture moves at most one level from where it started */
    if (wheelBase === null) wheelBase = depth;
    var nd = T5.clamp(depth + dd, Math.max(0, Math.ceil(wheelBase - 1e-3) - 1), Math.min(2, Math.floor(wheelBase + 1e-3) + 1));
    clearTimeout(snapTimer);
    snapTimer = setTimeout(function () {
      wheelBase = null;
      var tgt = T5.clamp(wheelDir > 0 ? Math.ceil(depth - 0.12) : Math.floor(depth + 0.12), 0, 2);
      tweenDepth(tgt).then(function (done) { if (done) settle(); });
    }, 170);
    if (nd === depth) return;
    cancel(); navId++; navKey = '';
    var r = stage.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (dd > 0 && depth <= 0) setFocusDC(pickDC(x, y));
    if (dd > 0 && depth <= 1 && nd > 1) focusRack = scene.pickRack(x, y) || focusRack;
    if (nd > 1 && !focusRack) focusRack = scene.pickRack(x, y);
    wheelDir = dd > 0 ? 1 : -1;
    applyDepth(nd);
  }, { passive: false });

  /* ---------- history buttons ---------- */
  hBack.addEventListener('click', function () { history.back(); });
  hFwd.addEventListener('click', function () { history.forward(); });
  function updateHist() {
    var nav = window.navigation;
    if (nav && 'canGoBack' in nav) { hBack.disabled = !nav.canGoBack; hFwd.disabled = !nav.canGoForward; }
  }
  if (window.navigation && window.navigation.addEventListener) window.navigation.addEventListener('currententrychange', updateHist);

  /* ---------- info panel: level card + hover inspector ---------- */
  function cardHTML(c) {
    var h = '<p class="eyebrow">' + c.eyebrow + '</p>';
    if (c.title) h += '<h2>' + (c.swatch ? '<i class="sw ' + c.swatch + '"></i>' : '') + c.title + '</h2>';
    if (c.sub) h += '<p class="sub">' + c.sub + '</p>';
    if (c.tags) h += '<div class="tags">' + c.tags.map(function (t) { return '<span>' + t + '</span>'; }).join('') + '</div>';
    if (c.lede) h += '<p class="lede">' + c.lede + '</p>';
    if (c.facts) h += '<div class="facts">' + c.facts.map(function (f) { return '<div><b>' + f[0] + '</b><span>' + f[1] + '</span></div>'; }).join('') + '</div>';
    if (c.html) h += c.html;
    if (c.points) h += '<ul class="pts">' + c.points.map(function (p) { return '<li>' + p + '</li>'; }).join('') + '</ul>';
    if (c.note) h += '<p class="note">' + c.note + '</p>';
    if (c.hint) h += '<p class="hint2">' + c.hint + '</p>';
    return h;
  }
  function renderPanel(c, isHover) {
    if (touring() && !isHover && infoBody.querySelector('.tour')) { tourPanel(); return; } /* tour card: patch, never rebuild */
    if (linkKey !== null) setLink(null);
    infoBody.innerHTML = cardHTML(c);
    info.classList.toggle('is-hover', !!isHover);
    infoBody.classList.remove('in'); void infoBody.offsetWidth; infoBody.classList.add('in');
  }
  function defaultCard() {
    var dc = focusDC && T5.dc(focusDC);
    if (touring()) return tour.card();
    if (repOn) {
      var c = level === 'earth' ? T5.INFO.repEarth(partKey()) : level === 'dc' ? T5.INFO.repDC(dc, partKey())
            : T5.INFO.repRack(dc, T5.rack(dc, focusRack), partKey());
      c.html = (c.html || '') + '<div class="tour-ctl"><button type="button" data-act="part-next">↻ Otra partición</button>' +
        '<button type="button" data-act="rep-off">Quitar réplicas</button></div>';
      return c;
    }
    if (level === 'earth') return T5.INFO.earth();
    if (level === 'dc') return T5.INFO.dc(dc);
    return T5.INFO.rack(dc, T5.rack(dc, focusRack));
  }
  function hoverCard(h) {
    var dc = focusDC && T5.dc(focusDC), inside = level === 'rack';
    if (h.type === 'dcm') return T5.INFO.dcHover(T5.dc(h.id));
    if (h.type === 'rack') return inside && h.id === focusRack ? null : T5.INFO.rackHover(dc, T5.rack(dc, h.id), inside);
    if (h.type === 'node') return T5.INFO.nodeHover(dc, T5.node(dc, h.id), inside && h.rack === focusRack);
    if (h.type === 'comp') return T5.INFO.comp[h.comp] || null;
    return null;
  }
  function inspect(h) {
    if (touring()) return;
    activeHover = h;
    clearTimeout(revertTimer);
    var cl = !!h && h.type === 'dcm';             /* hovering a DC lights up the whole cluster */
    globe.setHighlight(cl);
    body.classList.toggle('cluster', cl);
    markerHL(cl ? h.id : null);
    var c = h && !moving ? hoverCard(h) : null;
    if (c) { hoverInfo = h; renderPanel(c, true); }
    else if (hoverInfo) revertTimer = setTimeout(revert, 260);
  }
  function revert() {
    if (panelHover || activeHover && hoverCard(activeHover)) return;
    hoverInfo = null;
    renderPanel(defaultCard(), false);
  }
  info.addEventListener('pointerenter', function () { panelHover = true; clearTimeout(revertTimer); });
  info.addEventListener('pointerleave', function () {
    panelHover = false; setLink(null);
    if (hoverInfo) revertTimer = setTimeout(revert, 260);
  });
  /* links inside the panel ↔ things on screen */
  infoBody.addEventListener('pointerover', function (e) {
    var a = e.target.closest('[data-link]');
    setLink(a ? a.getAttribute('data-link') : null);
  });
  infoBody.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (b) {
      var act = b.getAttribute('data-act');
      if (act.indexOf('cl:') === 0) startTour(tour.mode(), act.slice(3));
      else if (act === 'next') tour.next();
      else if (act.indexOf('step:') === 0) {
        tour.toggle(Number(act.slice(5)));
        var li = infoBody.querySelector('[data-act="' + act + '"]'); li = li && li.closest('li.open');
        if (li) li.scrollIntoView({ block: 'nearest', behavior: T5.reduced ? 'auto' : 'smooth' });
      }
      else if (act === 'auto') tour.toggleAuto();
      else if (act === 'stop') endTour(true);
      else if (act === 'part-next') { partIx = (partIx + 1) % T5.PARTS.length; applyRep(); }
      else if (act === 'rep-off') setRep(false);
      return;
    }
    if (touring()) return;
    var a = e.target.closest('[data-link]');
    if (!a) return;
    var p = a.getAttribute('data-link').split(':'), dc = focusDC && T5.dc(focusDC);
    if (p[0] === 'dc' && p[1] !== (level === 'earth' ? null : focusDC)) go({ dc: p[1] });
    else if (p[0] === 'rack') go({ dc: focusDC, rack: p[1] });
    else if (p[0] === 'node' && level !== 'rack') go({ dc: focusDC, rack: T5.node(dc, p[1]).rack });
  });
  function setLink(k) {
    if (k === linkKey) return;
    linkKey = k;
    var p = k ? k.split(':') : [];
    if (level === 'earth') {
      if (p[0] === 'dc') {
        var d = T5.dc(p[1]);
        globe.setHold(true); globe.rotateTo(d.lon, d.lat, 750); markerHL(d.id);
      } else { globe.setHold(false); markerHL(null); }
      return;
    }
    if (p[0] === 'comp') scene.highlight({ type: 'comps', comp: p[1] });
    else if (p[0] === 'rack') scene.highlight({ type: 'rack', id: p[1] });
    else if (p[0] === 'node') scene.highlight({ type: 'node', id: p[1] });
    else scene.highlight(null);
  }

  /* ---------- breadcrumb, legend, top-bar hint (per level) ---------- */
  var LEGEND = {
    earth: '<span><i class="lg-dc"></i>datacenter</span><span><i class="lg-arc"></i>replicación entre DCs</span>',
    dc: '<span><i class="lg-node"></i>nodo</span><span><i class="lg-rack"></i>rack = dominio de fallo</span>' +
        '<span><i class="lg-e"></i>pares, mismo rack</span><span><i class="lg-ex"></i>pares, otro rack</span>',
    rack: '<span><i class="sw mem"></i>Memtable · RAM</span><span><i class="sw log"></i>Commit log · disco</span>' +
          '<span><i class="sw sst"></i>SSTable · disco</span><span><i class="lg-div"></i>RAM ┆ disco</span>'
  };
  var HINT = {
    earth: 'Rueda o clic: entrar · arrastra: girar',
    dc: 'Rueda: acercar / alejar · Esc: volver',
    rack: 'Rueda: alejar · Esc: volver'
  };
  function syncUI() {
    var lvl = depth >= 1.5 ? 2 : depth >= 0.5 ? 1 : 0;
    var key = lvl + '|' + (lvl ? focusDC : '') + '|' + (lvl === 2 ? focusRack : '');
    if (key === uiKey) return;
    uiKey = key;
    level = ['earth', 'dc', 'rack'][lvl];
    body.dataset.level = level;
    hoverInfo = null; activeHover = null; clearTimeout(revertTimer);
    globe.setHighlight(false); body.classList.remove('cluster'); markerHL(null);
    renderPanel(defaultCard(), false);
    legend.innerHTML = LEGEND[level];
    hint.textContent = HINT[level];
    var dc = focusDC && T5.dc(focusDC), rack = lvl === 2 && T5.rack(dc, focusRack);
    var c = [lvl === 0 ? '<span aria-current="page">Tierra</span>' : '<a href="#/">Tierra</a>'];
    var city = dc ? '<small class="cr-city"> · ' + dc.city + '</small>' : '';
    if (lvl >= 1) c.push(lvl === 1 ? '<span aria-current="page">' + dc.id + city + '</span>'
                                   : '<a href="#/' + dc.id + '">' + dc.id + city + '</a>');
    if (rack) c.push('<span aria-current="page">' + rack.id + '</span>');
    crumbs.innerHTML = c.join('<i>›</i>');
  }

  /* ---------- replicas of one partition (an overlay on every level) ---------- */
  function setRep(on) { repOn = on; applyRep(); }
  function applyRep() {
    var key = partKey(), reps = T5.replicas(key);
    body.classList.toggle('rep', repOn);
    $('#repBtn').setAttribute('aria-pressed', String(repOn));
    globe.setRep(repOn);
    T5.DCS.forEach(function (d) {
      var b = markerEls[d.id], n = reps[d.id].length;
      b.classList.toggle('norep', !T5.rf(d.id));
      b.querySelector('.dcm-rf').textContent = n ? '×' + n : 'sin copias';
    });
    if (scene.builtFor() && !touring()) {
      scene.refreshKS();
      scene.setReplicas(repOn ? { key: key, ids: reps[focusDC] } : null);
    }
    if (!touring()) { hoverInfo = null; renderPanel(defaultCard(), false); }
  }
  $('#repBtn').addEventListener('click', function () { if (!busy()) setRep(!repOn); });

  /* ---------- top-bar pop-overs: keyspace RF editor, CL menu for a read or a write ---------- */
  var openPop = null, popMode = 'read';
  function closePops() {
    ['ksPop', 'readPop'].forEach(function (id) { $('#' + id).hidden = true; });
    ['#ksBtn', '#readBtn', '#writeBtn'].forEach(function (b) { $(b).setAttribute('aria-expanded', 'false'); });
    openPop = null;
  }
  /* key: what is open ('ksPop', 'readPop:read', 'readPop:write'); a second click on the same button closes it */
  function openP(key, btn, fill) {
    var was = openPop === key;
    closePops();
    if (was) return;
    fill(); $('#' + key.split(':')[0]).hidden = false; btn.setAttribute('aria-expanded', 'true'); openPop = key;
  }
  function fillKS() {
    var tot = T5.totalRF();
    $('#ksPop').innerHTML = '<p class="pop-h">Keyspace <code>app</code> · <code>NetworkTopologyStrategy</code></p>' +
      T5.DCS.map(function (d) {
        var v = T5.rf(d.id);
        return '<div class="ks-row"><b>' + d.id + '</b><span>' + d.city + '</span>' +
          '<button type="button" data-ks="' + d.id + ':-1" aria-label="Menos réplicas en ' + d.id + '"' + (v === 0 || tot === 1 ? ' disabled' : '') + '>−</button>' +
          '<output>' + v + '</output>' +
          '<button type="button" data-ks="' + d.id + ':1" aria-label="Más réplicas en ' + d.id + '"' + (v >= T5.MAXRF ? ' disabled' : '') + '>+</button></div>';
      }).join('') +
      '<p class="pop-f"><b>' + tot + '</b> copias de cada partición · máx. ' + T5.MAXRF + ' por DC (una por rack)</p>';
  }
  function fillRead() {
    var N = T5.totalRF(), Q = Math.floor(N / 2) + 1, W = popMode === 'write';
    var txt = W ? { ONE: 'confirma con 1 ACK (se envía a las ' + N + ')', LOCAL_QUORUM: 'mayoría de ACK del DC local',
                    QUORUM: 'mayoría de las ' + N + ': ⌊' + N + '/2⌋+1 = ' + Q + ' ACK', ALL: 'los ' + N + ' ACK' }
                : { ONE: '1 réplica, la más cercana', LOCAL_QUORUM: 'mayoría de las réplicas del DC local',
                    QUORUM: 'mayoría de las ' + N + ': ⌊' + N + '/2⌋+1 = ' + Q, ALL: 'las ' + N + ' réplicas' };
    $('#readPop').innerHTML = '<p class="pop-h">Nivel de consistencia de la ' + (W ? 'escritura' : 'lectura') + '</p>' + T5.CLS.map(function (k) {
      return '<button type="button" role="menuitem" data-cl="' + k + '"><b>' + k + '</b><span>' + txt[k] + '</span></button>';
    }).join('');
  }
  $('#ksBtn').addEventListener('click', function (e) { e.stopPropagation(); if (!touring() || !tour.playing()) openP('ksPop', this, fillKS); });
  $('#readBtn').addEventListener('click', function (e) { e.stopPropagation(); popMode = 'read'; openP('readPop:read', this, fillRead); });
  $('#writeBtn').addEventListener('click', function (e) { e.stopPropagation(); popMode = 'write'; openP('readPop:write', this, fillRead); });
  $('#ksPop').addEventListener('click', function (e) {
    e.stopPropagation();
    var b = e.target.closest('[data-ks]'); if (!b) return;
    var p = b.getAttribute('data-ks').split(':');
    T5.KS[p[0]] = T5.clamp(T5.rf(p[0]) + Number(p[1]), 0, T5.MAXRF);
    if (T5.totalRF() < 1) T5.KS[p[0]] = 1;
    fillKS(); applyRep(); globe.redraw(); ring.refresh();
    var f = $('#ksPop [data-ks="' + b.getAttribute('data-ks') + '"]'); if (f && !f.disabled) f.focus();
  });
  $('#readPop').addEventListener('click', function (e) {
    e.stopPropagation();
    var b = e.target.closest('[data-cl]'); if (!b) return;
    closePops(); startTour(popMode, b.getAttribute('data-cl'));
  });
  document.addEventListener('click', function (e) { if (openPop && !e.target.closest('.pop')) closePops(); });

  /* ---------- "Seguir una lectura" (js/read.js drives the camera through this API) ---------- */
  tour = T5.ReadTour({
    globe: globe, scene: scene,
    depth: function () { return depth; },
    tween: tween,
    tweenDepth: function (to) { return tweenDepth(to); },
    setFocusDC: function (id) { setFocusDC(id); },
    setRack: function (id) { focusRack = id; },
    ring: ring,
    showReplicas: function (key) { scene.setReplicas(key ? { key: key, ids: T5.replicas(key)[focusDC] } : null); },
    ping: function (id) { var b = markerEls[id]; b.classList.remove('ping'); void b.offsetWidth; b.classList.add('ping'); },
    panel: tourPanel,
    finished: function () { globe.setHold(true); body.classList.remove('tplay'); }
  });
  /* the walkthrough card updates in place (no swap animation, scroll and focus kept); the current
     step is scrolled into view when it changes */
  var tourStep = null;
  /* patch the live DOM toward the new markup, keeping every element that still matches: a button
     pressed while the card updates is still the same button when the mouse comes up, so the click lands */
  function morph(a, b) {
    if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) { a.parentNode.replaceChild(b, a); return; }
    if (a.nodeType === 3) { if (a.data !== b.data) a.data = b.data; return; }
    if (a.nodeType !== 1) return;
    var i, at;
    for (i = a.attributes.length - 1; i >= 0; i--) { at = a.attributes[i]; if (!b.hasAttribute(at.name)) a.removeAttribute(at.name); }
    for (i = 0; i < b.attributes.length; i++) { at = b.attributes[i]; if (a.getAttribute(at.name) !== at.value) a.setAttribute(at.name, at.value); }
    morphKids(a, b);
  }
  function morphKids(a, b) {
    var ac = Array.prototype.slice.call(a.childNodes), bc = Array.prototype.slice.call(b.childNodes), i;
    for (i = 0; i < bc.length; i++) { if (i < ac.length) morph(ac[i], bc[i]); else a.appendChild(bc[i]); }
    for (i = bc.length; i < ac.length; i++) a.removeChild(ac[i]);
  }
  function tourPanel() {
    if (!touring()) return;
    var c = tour.card();
    if (!infoBody.querySelector('.tour')) { renderPanel(c, false); tourStep = c.step; return; }
    var tmp = document.createElement('div');
    tmp.innerHTML = cardHTML(c);
    morphKids(infoBody, tmp);
    if (c.step !== tourStep) {
      tourStep = c.step;
      var cur = infoBody.querySelector('.tsteps li.cur');
      if (cur) cur.scrollIntoView({ block: 'nearest' });
    }
  }
  /* mode: 'read' | 'write' */
  function startTour(mode, cl) {
    closePops(); ring.close();
    if (touring()) tour.stop();
    cancel(); navId++; clearTimeout(snapTimer); wheelBase = null;
    globe.setHighlight(false); body.classList.remove('cluster'); markerHL(null); hoverInfo = null; activeHover = null;
    scene.clearHover(); scene.fx.clear(); globe.fxClear();
    body.classList.add('touring', 'tplay');
    if (tourCollapsed === null) tourCollapsed = info.classList.contains('collapsed');
    info.classList.remove('collapsed'); layout();
    tour.start(cl, mode);
  }
  /* end the walkthrough; settleHere = record the level we are on (false when the history is moving us) */
  function endTour(settleHere) {
    if (!touring()) return;
    tour.stop(); ring.close();
    cancel();
    body.classList.remove('touring', 'tplay');
    if (tourCollapsed) info.classList.add('collapsed'); /* phones: give the sheet back the way it was */
    tourCollapsed = null; layout();
    scene.fx.clear(); globe.fxClear(); globe.setHold(false); globe.state.idleAt = performance.now();
    if (scene.builtFor()) scene.setReplicas(repOn ? { key: partKey(), ids: T5.replicas(partKey())[focusDC] } : null);
    uiKey = '';
    if (settleHere) {
      var lvl = Math.round(depth);
      if (lvl === 2 && !focusRack) lvl = 1;
      tweenDepth(lvl).then(function (ok) { if (ok) settle(); });
    }
    syncUI();
  }

  /* ---------- controls ---------- */
  $('#infoBtn').addEventListener('click', function () {
    info.classList.toggle('collapsed');
    this.setAttribute('aria-expanded', String(!info.classList.contains('collapsed')));
    layout();
  });
  /* ---------- the token ring, to explore on its own (a walkthrough opens it by itself) ---------- */
  $('#ringBtn').addEventListener('click', function (e) {
    e.stopPropagation();
    if (touring() && tour.playing()) return;
    closePops(); ring.open('explore');
  });
  document.addEventListener('keydown', function (e) {
    if (e.target.closest && e.target.closest('input, textarea') && e.key !== 'Escape') return;
    if (ring.isOpen() && ring.mode() === 'explore') { if (e.key === 'Escape') ring.close(); return; }
    if (e.key === 'Escape' && openPop) { closePops(); return; }
    if (e.key === 'Escape' && touring()) { endTour(true); return; }
    if (touring() && tour.playing()) return;
    if (e.key === 'Escape' || e.key === '-' || e.key === '_') stepLevel(-1);
    else if (e.key === '+' || e.key === '=') stepLevel(1);
  });
  window.addEventListener('resize', layout);
  applyRep();
  var c = T5.count();
  clusterTag.innerHTML = '<small>Clúster</small><b>' + c.dcs + ' datacenters · ' + c.racks + ' racks · ' + c.nodes + ' nodos</b>';

  /* ---------- start (deep links open directly at their level) ---------- */
  if (window.innerWidth < 900) info.classList.add('collapsed');
  $('#infoBtn').setAttribute('aria-expanded', String(!info.classList.contains('collapsed')));
  var start = parse();
  if (start.dc) {
    var d0 = T5.dc(start.dc);
    globe.orient(d0.lon, d0.lat);
    scene.build(d0); focusDC = d0.id; focusRack = start.rack;
    rotStart = { lon: d0.lon, lat: d0.lat };
    depth = start.rack ? 2 : 1;
  }
  navKey = hashOf(start);
  layout();
  applyDepth(depth);
  updateHist();
})();
