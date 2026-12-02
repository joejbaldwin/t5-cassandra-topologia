/* Small animation toolkit: easings, a promise-based rAF tween, and the
   van Wijk & Nuij "smooth zoom" path (the fly-to curve d3/Google Maps use). */
window.T5 = window.T5 || {};

T5.clamp = function (v, a, b) { return Math.max(a === undefined ? 0 : a, Math.min(b === undefined ? 1 : b, v)); };
T5.lerp = function (a, b, t) { return a + (b - a) * t; };
T5.ease = {
  linear: function (t) { return t; },
  inOut: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
  out: function (t) { return 1 - Math.pow(1 - t, 3); },
  in: function (t) { return t * t * t; }
};

var rm = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
T5.reduced = !!(rm && rm.matches);
if (rm && rm.addEventListener) rm.addEventListener('change', function (e) { T5.reduced = e.matches; });

/* animate(ms, step(eased, raw), easing) -> Promise. Reduced motion: jumps straight to the end. */
T5.animate = function (ms, step, easing) {
  var ease = easing || T5.ease.inOut;
  return new Promise(function (resolve) {
    if (T5.reduced || ms <= 0) { step(1, 1); resolve(); return; }
    var t0 = performance.now();
    function frame(now) {
      var t = T5.clamp((now - t0) / ms);
      step(ease(t), t);
      if (t < 1) requestAnimationFrame(frame); else resolve();
    }
    requestAnimationFrame(frame);
  });
};

/* Smooth zoom between views p = [centreX, centreY, visibleWidth].
   Returns f(t) -> [x, y, w] for t in [0, 1]. Pans while zoomed out, like a camera fly-to. */
T5.zoomPath = function (p0, p1, rho) {
  rho = rho || Math.SQRT2;
  var rho2 = rho * rho, rho4 = rho2 * rho2;
  var ux0 = p0[0], uy0 = p0[1], w0 = p0[2], ux1 = p1[0], uy1 = p1[1], w1 = p1[2];
  var dx = ux1 - ux0, dy = uy1 - uy0, d2 = dx * dx + dy * dy, S;
  if (d2 < 1e-9) {
    S = Math.log(w1 / w0) / rho;
    return function (t) { return [ux0 + t * dx, uy0 + t * dy, w0 * Math.exp(rho * t * S)]; };
  }
  var d1 = Math.sqrt(d2);
  var b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1);
  var b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1);
  var r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0);
  var r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  S = (r1 - r0) / rho;
  return function (t) {
    var s = t * S, coshr0 = Math.cosh(r0);
    var u = w0 / (rho2 * d1) * (coshr0 * Math.tanh(rho * s + r0) - Math.sinh(r0));
    return [ux0 + u * dx, uy0 + u * dy, w0 * coshr0 / Math.cosh(rho * s + r0)];
  };
};
