/* Dotted orthographic globe on a <canvas>.
   Land = dots sampled on an even-area lat/lon grid and kept when inside a T5.LAND outline.
   The view is centred on (lon, lat); a point is drawn only when it faces the viewer.
   DC positions are reported every frame through opts.onMarkers so HTML buttons can follow them. */
window.T5 = window.T5 || {};

T5.Globe = function (canvas, opts) {
  opts = opts || {};
  var ctx = canvas.getContext('2d');
  var D = Math.PI / 180;
  var S = { lon: -35, lat: 24, scale: 1, W: 0, H: 0, cx: 0, cy: 0, R: 0, dpr: 1, hl: 0, hlTo: 0, rep: 0, repTo: 0,
            running: false, spin: true, hold: false, drag: null, idleAt: 0, last: 0 };
  var rotId = 0;
  var INK = '233,234,238', DOT = '174,179,189';

  function vec(lon, lat) {
    lon *= D; lat *= D;
    var c = Math.cos(lat);
    return [c * Math.cos(lon), c * Math.sin(lon), Math.sin(lat)];
  }
  function inside(ring, x, y) {
    var hit = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) hit = !hit;
    }
    return hit;
  }

  /* ---- land dots ---- */
  var dots = (function sample(step) {
    var polys = T5.LAND.map(function (ring) {
      var xs = ring.map(function (p) { return p[0]; }), ys = ring.map(function (p) { return p[1]; });
      return { ring: ring, x0: Math.min.apply(0, xs), x1: Math.max.apply(0, xs), y0: Math.min.apply(0, ys), y1: Math.max.apply(0, ys) };
    });
    var out = [], row = 0;
    for (var lat = -56; lat <= 82; lat += step, row++) {
      var ls = step / Math.max(Math.cos(lat * D), 0.15);
      for (var lon = -180 + (row % 2) * ls / 2; lon < 180; lon += ls) {
        for (var k = 0; k < polys.length; k++) {
          var p = polys[k];
          if (lon < p.x0 || lon > p.x1 || lat < p.y0 || lat > p.y1) continue;
          if (inside(p.ring, lon, lat)) { var v = vec(lon, lat); out.push(v[0], v[1], v[2]); break; }
        }
      }
    }
    return new Float32Array(out);
  })(1.45);

  /* ---- great-circle arcs between every pair of DCs (lifted above the surface) ---- */
  var arcs = [];
  (function () {
    var N = 64;
    for (var i = 0; i < T5.DCS.length; i++) for (var j = i + 1; j < T5.DCS.length; j++) {
      var a = vec(T5.DCS[i].lon, T5.DCS[i].lat), b = vec(T5.DCS[j].lon, T5.DCS[j].lat);
      var w = Math.acos(T5.clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)), sw = Math.sin(w), pts = [];
      for (var k = 0; k <= N; k++) {
        var t = k / N, s1 = Math.sin((1 - t) * w) / sw, s2 = Math.sin(t * w) / sw;
        var lift = 1 + 0.26 * (w / Math.PI) * Math.sin(Math.PI * t);
        pts.push([(a[0] * s1 + b[0] * s2) * lift, (a[1] * s1 + b[1] * s2) * lift, (a[2] * s1 + b[2] * s2) * lift]);
      }
      arcs.push({ pts: pts, phase: (i * 0.37 + j * 0.23) % 1, a: T5.DCS[i].id, b: T5.DCS[j].id });
    }
  })();
  var markerVecs = T5.DCS.map(function (dc) { return { id: dc.id, v: vec(dc.lon, dc.lat) }; });

  /* ---- effects for the read walkthrough: a client dot and the line it sends to a DC ---- */
  var FX = { client: null, label: '', line: null, head: 0, tail: 0, dot: -1 };
  function gcLine(lon1, lat1, lon2, lat2) {
    var a = vec(lon1, lat1), b = vec(lon2, lat2), N = 48, pts = [];
    var w = Math.acos(T5.clamp(a[0] * b[0] + a[1] * b[1] + a[2] * b[2], -1, 1)), sw = Math.sin(w) || 1e-6;
    for (var k = 0; k <= N; k++) {
      var t = k / N, s1 = Math.sin((1 - t) * w) / sw, s2 = Math.sin(t * w) / sw;
      var lift = 1 + 0.12 * (w / Math.PI) * Math.sin(Math.PI * t);
      pts.push([(a[0] * s1 + b[0] * s2) * lift, (a[1] * s1 + b[1] * s2) * lift, (a[2] * s1 + b[2] * s2) * lift]);
    }
    return pts;
  }
  function project(p, B, cx, cy, R) {
    var d = p[0] * B.c[0] + p[1] * B.c[1] + p[2] * B.c[2];
    var px = p[0] * B.e[0] + p[1] * B.e[1] + p[2] * B.e[2], py = p[0] * B.n[0] + p[1] * B.n[1] + p[2] * B.n[2];
    return { x: cx + R * px, y: cy - R * py, vis: d > 0 || px * px + py * py > 1, d: d };
  }
  function pill(x, y, text, strong) {
    ctx.font = (strong ? '600 ' : '') + '12.5px system-ui, sans-serif';
    var w = ctx.measureText(text).width + 18, h = 24, rx = x - w / 2, ry = y - h - 12;
    ctx.fillStyle = 'rgba(28,31,37,.94)'; ctx.strokeStyle = 'rgba(' + INK + ',' + (strong ? 0.7 : 0.3) + ')'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(rx, ry, w, h, 12) : ctx.rect(rx, ry, w, h); ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgb(' + INK + ')'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(text, x, ry + h / 2 + 0.5);
  }
  function drawFx(now, B, cx, cy, R) {
    if (FX.line && FX.head > FX.tail) {
      var P = FX.line, i0 = Math.floor(FX.tail * (P.length - 1)), i1 = Math.ceil(FX.head * (P.length - 1)), open = false;
      ctx.save(); ctx.strokeStyle = 'rgba(' + INK + ',.85)'; ctx.lineWidth = 2; ctx.lineCap = 'round';
      ctx.beginPath();
      for (var k = i0; k <= i1; k++) {
        var q = project(P[k], B, cx, cy, R);
        if (q.vis) { if (open) ctx.lineTo(q.x, q.y); else ctx.moveTo(q.x, q.y); open = true; } else open = false;
      }
      ctx.stroke(); ctx.restore();
    }
    if (FX.line && FX.dot >= 0) {
      var u = FX.dot * (FX.line.length - 1), k0 = Math.floor(u), k1 = Math.min(k0 + 1, FX.line.length - 1), f = u - k0;
      var p0 = FX.line[k0], p1 = FX.line[k1];
      var pd = project([T5.lerp(p0[0], p1[0], f), T5.lerp(p0[1], p1[1], f), T5.lerp(p0[2], p1[2], f)], B, cx, cy, R);
      if (pd.vis) {
        ctx.fillStyle = 'rgba(' + INK + ',.25)'; ctx.beginPath(); ctx.arc(pd.x, pd.y, 9, 0, 7); ctx.fill();
        ctx.fillStyle = 'rgb(' + INK + ')'; ctx.beginPath(); ctx.arc(pd.x, pd.y, 4, 0, 7); ctx.fill();
      }
    }
    if (FX.client) {
      var c = project(FX.client, B, cx, cy, R);
      if (c.d > 0) {
        var ph = (now % 1600) / 1600;
        ctx.strokeStyle = 'rgba(' + INK + ',' + (0.7 * (1 - ph)) + ')'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(c.x, c.y, 6 + 16 * ph, 0, 7); ctx.stroke();
        ctx.fillStyle = 'rgba(20,22,26,.9)'; ctx.beginPath(); ctx.arc(c.x, c.y, 7.5, 0, 7); ctx.fill();
        ctx.fillStyle = 'rgb(' + INK + ')'; ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, 7); ctx.fill();
        if (FX.label) pill(c.x, c.y, FX.label, FX.strong);
      }
    }
  }

  function basis() {
    var lo = S.lon * D, la = S.lat * D, cl = Math.cos(la), sl = Math.sin(la), co = Math.cos(lo), so = Math.sin(lo);
    return { c: [cl * co, cl * so, sl], e: [-so, co, 0], n: [-sl * co, -sl * so, cl] };
  }

  function draw(now) {
    var W = S.W, H = S.H, cx = S.cx, cy = S.cy, R = S.R * S.scale, B = basis();
    var c = B.c, e = B.e, n = B.n, g;
    ctx.setTransform(S.dpr, 0, 0, S.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    /* atmosphere + ocean */
    var hl = S.hl; /* 0..1: "whole cluster" highlight */
    g = ctx.createRadialGradient(cx, cy, R * 0.96, cx, cy, R * 1.22);
    g.addColorStop(0, 'rgba(' + INK + ',' + (0.10 + 0.08 * hl) + ')'); g.addColorStop(1, 'rgba(' + INK + ',0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R * 1.22, 0, 7); ctx.fill();
    g = ctx.createRadialGradient(cx - R * 0.38, cy - R * 0.42, R * 0.05, cx, cy, R);
    g.addColorStop(0, '#262a32'); g.addColorStop(1, '#17191e');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();

    /* land dots, bucketed by depth so the limb fades */
    var r = 1.05 * Math.min(1 + (S.scale - 1) * 0.12, 3), buckets = [[], [], [], []];
    for (var i = 0; i < dots.length; i += 3) {
      var x = dots[i], y = dots[i + 1], z = dots[i + 2];
      var d = x * c[0] + y * c[1] + z * c[2];
      if (d <= 0.02) continue;
      var sx = cx + R * (x * e[0] + y * e[1] + z * e[2]);
      var sy = cy - R * (x * n[0] + y * n[1] + z * n[2]);
      if (sx < -4 || sy < -4 || sx > W + 4 || sy > H + 4) continue;
      buckets[d > 0.75 ? 3 : d > 0.45 ? 2 : d > 0.2 ? 1 : 0].push(sx, sy);
    }
    var alphas = [0.22, 0.42, 0.62, 0.82];
    for (var b = 0; b < 4; b++) {
      var L = buckets[b]; if (!L.length) continue;
      ctx.fillStyle = 'rgba(' + DOT + ',' + alphas[b] + ')';
      ctx.beginPath();
      for (var k = 0; k < L.length; k += 2) { ctx.moveTo(L[k] + r, L[k + 1]); ctx.arc(L[k], L[k + 1], r, 0, 6.2832); }
      ctx.fill();
    }
    /* rim */
    ctx.strokeStyle = 'rgba(' + INK + ',' + (0.10 + 0.22 * hl) + ')'; ctx.lineWidth = 1 + hl * 0.5;
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();

    /* inter-DC replication arcs + a travelling pulse */
    var arcAlpha = T5.clamp(1.6 - S.scale * 0.6), em = Math.max(hl, S.rep);
    if (arcAlpha > 0) {
      ctx.save();
      ctx.lineWidth = 1.4 + 0.6 * em; ctx.setLineDash([4, 6]); ctx.lineDashOffset = -now * 0.012;
      arcs.forEach(function (a) {
        if (!T5.rf(a.a) || !T5.rf(a.b)) return; /* only DCs that both keep copies replicate to each other */
        var P = a.pts, vis = [], open = false;
        ctx.strokeStyle = 'rgba(' + INK + ',' + ((0.42 + 0.45 * em) * arcAlpha) + ')';
        ctx.beginPath();
        for (var k = 0; k < P.length; k++) {
          var p = P[k], d = p[0] * c[0] + p[1] * c[1] + p[2] * c[2];
          var px = p[0] * e[0] + p[1] * e[1] + p[2] * e[2], py = p[0] * n[0] + p[1] * n[1] + p[2] * n[2];
          var ok = d > 0 || px * px + py * py > 1;
          var sx = cx + R * px, sy = cy - R * py;
          vis.push(ok ? [sx, sy] : null);
          if (ok) { if (open) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); open = true; } else open = false;
        }
        ctx.stroke();
        var u = ((now / 3400) + a.phase) % 1, q = vis[Math.round(u * (vis.length - 1))];
        if (q) {
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(' + INK + ',' + (0.22 * arcAlpha) + ')';
          ctx.beginPath(); ctx.arc(q[0], q[1], 5, 0, 7); ctx.fill();
          ctx.fillStyle = 'rgba(' + INK + ',' + (0.95 * arcAlpha) + ')';
          ctx.beginPath(); ctx.arc(q[0], q[1], 2, 0, 7); ctx.fill();
          ctx.setLineDash([4, 6]);
        }
      });
      ctx.restore();
    }
    drawFx(now, B, cx, cy, R);

    /* markers (HTML buttons follow these) */
    if (opts.onMarkers) {
      opts.onMarkers(markerVecs.map(function (m) {
        var v = m.v, d = v[0] * c[0] + v[1] * c[1] + v[2] * c[2];
        return { id: m.id, depth: d,
                 x: cx + R * (v[0] * e[0] + v[1] * e[1] + v[2] * e[2]),
                 y: cy - R * (v[0] * n[0] + v[1] * n[1] + v[2] * n[2]) };
      }));
    }
  }

  function frame(now) {
    if (!S.running) return;
    var dt = S.last ? Math.min(now - S.last, 50) : 16;
    S.last = now;
    S.hl += (S.hlTo - S.hl) * Math.min(1, dt / 120); /* ease the cluster highlight in/out */
    S.rep += (S.repTo - S.rep) * Math.min(1, dt / 160);
    if (S.spin && !S.drag && !S.hold && now - S.idleAt > 2200 && !T5.reduced) {
      S.lon -= dt * 0.004;
      if (S.lon < -180) S.lon += 360;
    }
    draw(now);
    requestAnimationFrame(frame);
  }

  /* ---- drag to rotate ---- */
  canvas.addEventListener('pointerdown', function (ev) {
    rotId++; /* a drag cancels any automatic turn */
    S.drag ={ x: ev.clientX, y: ev.clientY, lon: S.lon, lat: S.lat };
    canvas.setPointerCapture(ev.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', function (ev) {
    if (!S.drag) return;
    var k = 1 / (S.R * S.scale * D);
    S.lon = S.drag.lon - (ev.clientX - S.drag.x) * k;
    S.lat = T5.clamp(S.drag.lat + (ev.clientY - S.drag.y) * k, -70, 70);
    if (!S.running) draw(performance.now());
  });
  function endDrag() { S.drag = null; S.idleAt = performance.now(); canvas.classList.remove('dragging'); }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  return {
    state: S,
    resize: function (W, H, cx, cy) {
      S.dpr = Math.min(window.devicePixelRatio || 1, 2);
      S.W = W; S.H = H; S.cx = cx; S.cy = cy;
      S.R = Math.max(120, Math.min(W, H) * 0.36);
      canvas.width = Math.round(W * S.dpr); canvas.height = Math.round(H * S.dpr);
      draw(performance.now());
    },
    start: function () { if (S.running) return; S.running = true; S.last = 0; requestAnimationFrame(frame); },
    stop: function () { S.running = false; },
    setScale: function (k) { S.scale = k; if (!S.running) draw(performance.now()); },
    setHold: function (h) { S.hold = h; if (!h) S.idleAt = performance.now(); },
    setHighlight: function (on) { S.hlTo = on ? 1 : 0; },
    setRep: function (on) { S.repTo = on ? 1 : 0; if (!S.running) draw(performance.now()); },
    /* read walkthrough: { client: [lon,lat] | null, label, strong, line: [lon1,lat1,lon2,lat2] | null, head, tail, dot } */
    fx: function (p) {
      for (var k in p) {
        if (k === 'client') FX.client = p.client ? vec(p.client[0], p.client[1]) : null;
        else if (k === 'line') FX.line = p.line ? gcLine(p.line[0], p.line[1], p.line[2], p.line[3]) : null;
        else FX[k] = p[k];
      }
      if (!S.running) draw(performance.now());
    },
    fxClear: function () { FX = { client: null, label: '', line: null, head: 0, tail: 0, dot: -1 }; if (!S.running) draw(performance.now()); },
    /* a random point on land, as [lon, lat] */
    randomLand: function () {
      var i = Math.floor(Math.random() * dots.length / 3) * 3, x = dots[i], y = dots[i + 1], z = dots[i + 2];
      return [Math.atan2(y, x) / D, Math.asin(T5.clamp(z, -1, 1)) / D];
    },
    /* turn the globe so (lon, lat) faces the viewer; a newer call cancels an older one */
    rotateTo: function (lon, lat, ms) {
      var id = ++rotId, lon0 = S.lon, lat0 = S.lat;
      var dLon = ((lon - lon0) % 360 + 540) % 360 - 180, lat1 = T5.clamp(lat, -70, 70);
      return new Promise(function (resolve) {
        if (T5.reduced) { S.lon = lon0 + dLon; S.lat = lat1; draw(performance.now()); resolve(true); return; }
        var t0 = performance.now();
        (function step(now) {
          if (id !== rotId) { resolve(false); return; }
          var t = T5.ease.inOut(T5.clamp((now - t0) / ms));
          S.lon = lon0 + dLon * t; S.lat = T5.lerp(lat0, lat1, t);
          if (!S.running) draw(now);
          if (t < 1) requestAnimationFrame(step); else resolve(true);
        })(t0);
      });
    },
    cancelRotate: function () { rotId++; },
    /* set the view centre directly (used by the depth scrub) */
    orient: function (lon, lat) { rotId++; S.lon = lon; S.lat = T5.clamp(lat, -70, 70); if (!S.running) draw(performance.now()); },
    face: function (lon, lat) { this.orient(lon, lat); },
    view: function () { return { lon: S.lon, lat: S.lat }; },
    geom: function () { return { cx: S.cx, cy: S.cy, R: S.R }; },
    redraw: function () { draw(performance.now()); }
  };
};
