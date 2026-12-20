// Initial page loader: a sunflower (phyllotaxis) disc of dots with a slow colour-and-size wave running
// outward through it. The dots never move; only their size and colour change, which reads as a swirl.
//
// Put <link rel="stylesheet" href="spiral-loader.css"> in <head> and <script src="/spiral-loader.js"></script>
// as the first thing in <body>. It is a plain (not deferred) script on purpose, like site-chrome.js, so the
// overlay is in place before the first paint. It covers the page until the page has loaded (window "load")
// and, with data-wait-class="x", until <html> no longer has class x; never less than minTime (so at least
// one full ripple plays) and never more than maxTime (so nobody is ever stuck). Then it fades out and is removed.
//
// Options: data-* attributes on the script tag, or window.SpiralLoaderConfig = { dotCount: 600, ... } set in an
// earlier script (the object wins). Colours default to the --loader-* variables in spiral-loader.css, which
// follow the site's theme; a colour given here overrides its variable.
//   data-dot-count="700"   dots in the disc
//   data-size="0.57"       disc diameter as a fraction of the viewport height, or in px if more than 1;
//                          never wider than 88% of the viewport
//   data-speed="2"         seconds per ripple (a new one starts at the centre every cycle)
//   data-min-dot="0.7"     dot radius (px) in the trough, and
//   data-max-dot="4.2"     at the crest, both for a 520px disc (they scale with the disc)
//   data-min-time="2000"   ms shown at least; data-max-time="4000" at most; data-fade-out="500" ms to fade
//   data-bg, data-peak, data-mid-a, data-mid-b, data-trough   any CSS colour
//   data-wait-class        also wait until <html> loses this class
//   data-app-root="main"   element marked aria-busy="true" while the loader shows
//   data-disabled          turns the loader off (or remove the two tags)
// window.SpiralLoader.hide() hides it early.
(() => {
  const script = document.currentScript;
  const data = script ? script.dataset : {};
  const DEFAULTS = {
    dotCount: 700,
    size: 0.57,
    speed: 2,
    minDot: 0.7,
    maxDot: 4.2,
    minTime: 2000,
    maxTime: 4000,
    fadeOut: 500,
    waitClass: "",
    appRoot: "main"
  };
  const NUMBERS = Object.keys(DEFAULTS).filter(key => typeof DEFAULTS[key] === "number");
  const COLORS = { bg: "--loader-bg", peak: "--loader-peak", midA: "--loader-mid-a", midB: "--loader-mid-b", trough: "--loader-trough" };

  const opts = { ...DEFAULTS };
  Object.assign(opts, data, window.SpiralLoaderConfig || {});
  for (const key of NUMBERS) {
    opts[key] = Number(opts[key]);
    if (!(opts[key] >= 0)) opts[key] = DEFAULTS[key];
  }
  if (!(opts.speed > 0)) opts.speed = DEFAULTS.speed;
  const disabled = "disabled" in opts && opts.disabled !== false && opts.disabled !== "false";
  if (disabled || !document.body) return;

  const html = document.documentElement;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const el = document.createElement("div");
  el.className = "spiral-loader";
  el.setAttribute("role", "status");
  el.setAttribute("aria-label", "Loading");
  el.style.setProperty("--loader-fade", `${opts.fadeOut}ms`);
  for (const [key, prop] of Object.entries(COLORS)) if (opts[key]) el.style.setProperty(prop, opts[key]);
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const label = document.createElement("span");
  label.className = "spiral-loader-label";
  label.textContent = "Loading…";
  el.append(canvas, label);
  document.body.prepend(el);

  const ctx = canvas.getContext("2d");
  // Without its stylesheet the overlay would sit in the page flow: better no loader at all.
  if (!ctx || getComputedStyle(el).position !== "fixed") {
    el.remove();
    return;
  }
  html.classList.add("spiral-loader-active");

  // ---- Palette: the five --loader-* colours, resolved to RGB, spread over one wave cycle ----
  const TAU = Math.PI * 2;
  const LUT_SIZE = 360;

  function toRgb(color, scratch) {
    const rgb = color.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
    if (rgb) return [+rgb[1], +rgb[2], +rgb[3]];
    const srgb = color.match(/^color\(srgb\s+([-\d.e]+)\s+([-\d.e]+)\s+([-\d.e]+)/);
    if (srgb) return [1, 2, 3].map(i => Math.round(Math.min(1, Math.max(0, +srgb[i])) * 255));
    // Anything else (other colour spaces): let a canvas convert it.
    scratch.clearRect(0, 0, 1, 1);
    scratch.fillStyle = "#000";
    scratch.fillStyle = color;
    scratch.fillRect(0, 0, 1, 1);
    const [r, g, b] = scratch.getImageData(0, 0, 1, 1).data;
    return [r, g, b];
  }

  function readPalette() {
    const probe = document.createElement("i");
    probe.style.display = "none";
    el.append(probe);
    const scratch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const palette = {};
    for (const [key, prop] of Object.entries(COLORS)) {
      probe.style.color = `var(${prop})`;
      palette[key] = toRgb(getComputedStyle(probe).color, scratch);
    }
    probe.remove();
    return palette;
  }

  // Position in the cycle (0..1): the crest of sin() is at .25 and the trough at .75, so mid-b leads the
  // crest and mid-a trails it; the crest colour holds for a while either side. Smoothstep between stops
  // keeps the colour changes soft.
  function buildLut(p) {
    const stops = [
      [-0.25, p.trough], [0.0, p.midB], [0.19, p.peak], [0.31, p.peak], [0.5, p.midA], [0.75, p.trough]
    ];
    const lut = new Array(LUT_SIZE);
    for (let j = 0; j < LUT_SIZE; j++) {
      let u = j / LUT_SIZE;
      if (u >= 0.75) u -= 1;
      let k = 0;
      while (u > stops[k + 1][0]) k++;
      const [u0, c0] = stops[k];
      const [u1, c1] = stops[k + 1];
      let f = (u - u0) / (u1 - u0);
      f = f * f * (3 - 2 * f);
      lut[j] = `rgb(${[0, 1, 2].map(i => Math.round(c0[i] + (c1[i] - c0[i]) * f)).join(",")})`;
    }
    return lut;
  }

  const lut = buildLut(readPalette());

  // ---- Lattice: computed once. Equal area per dot (radius ∝ √i) keeps the spacing even. ----
  const count = Math.max(1, Math.round(opts.dotCount));
  const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5)); // ≈ 137.508°
  const rho = new Float32Array(count);
  const angle = new Float32Array(count);
  const unitX = new Float32Array(count);
  const unitY = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    rho[i] = count > 1 ? Math.sqrt(i / (count - 1)) : 0;
    angle[i] = (i * GOLDEN_ANGLE) % TAU;
    unitX[i] = rho[i] * Math.cos(angle[i]);
    unitY[i] = rho[i] * Math.sin(angle[i]);
  }

  // ---- Wave ----
  const WAVELENGTH = 1;    // in disc radii: centre and rim crest together, with a trough ring between
  const TWIST = 0.4;       // radians the crest is pushed in/out around the disc, so the band reads as a spiral
  const SWIRL_SLOWDOWN = 2.3;
  const SHARPNESS = 1.3;   // < 1 widens the bright band, > 1 widens the troughs (where dots nearly vanish)
  const REFERENCE_SIZE = 520;

  let cssSize = 0;
  let dpr = 1;
  let scale = 1;
  let radius = 0;

  function layout() {
    const want = opts.size > 1 ? opts.size : opts.size * window.innerHeight;
    cssSize = Math.max(40, Math.floor(Math.min(want, window.innerWidth * 0.88)));
    dpr = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = canvas.height = Math.round(cssSize * dpr);
    canvas.style.width = canvas.style.height = `${cssSize}px`;
    scale = cssSize / REFERENCE_SIZE;
    radius = cssSize / 2 - opts.maxDot * scale - 1;
  }

  function draw(t) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, (cssSize / 2) * dpr, (cssSize / 2) * dpr);
    ctx.globalAlpha = reduceMotion ? 0.55 : 1;
    const cycle = t / opts.speed;
    const swirl = cycle / SWIRL_SLOWDOWN;
    const minR = opts.minDot * scale;
    const spanR = Math.max(0, opts.maxDot - opts.minDot) * scale;
    for (let i = 0; i < count; i++) {
      const phase = TAU * (rho[i] / WAVELENGTH - cycle)
        + TWIST * Math.sin(angle[i] + TAU * (rho[i] - swirl))
        + Math.PI / 2;
      const level = (Math.sin(phase) + 1) / 2;
      let u = (phase / TAU) % 1;
      if (u < 0) u += 1;
      ctx.fillStyle = lut[Math.floor(u * LUT_SIZE) % LUT_SIZE];
      ctx.beginPath();
      ctx.arc(unitX[i] * radius, unitY[i] * radius, minR + spanR * level ** SHARPNESS, 0, TAU);
      ctx.fill();
    }
  }

  // ---- Animation loop: paused while the tab is hidden; reduced motion gets one still, dim frame ----
  const STILL_TIME = 0.6;
  let raf = 0;
  let t0 = performance.now();
  let pausedAt = 0;
  let gone = false;
  const elapsed = () => (performance.now() - t0) / 1000;

  function frame() {
    draw(elapsed());
    raf = requestAnimationFrame(frame);
  }
  function start() {
    if (!raf && !gone && !reduceMotion && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function stop() {
    cancelAnimationFrame(raf);
    raf = 0;
  }
  function onVisibility() {
    if (document.hidden) {
      stop();
      pausedAt = performance.now();
    } else {
      if (pausedAt) t0 += performance.now() - pausedAt;
      pausedAt = 0;
      start();
    }
  }
  function onResize() {
    layout();
    draw(reduceMotion ? STILL_TIME : elapsed());
  }

  layout();
  draw(reduceMotion ? STILL_TIME : 0);
  start();
  window.addEventListener("resize", onResize);
  document.addEventListener("visibilitychange", onVisibility);

  // ---- aria-busy on the app root (it is parsed after this script) ----
  let busyRoot = null;
  function markBusy() {
    if (gone || el.classList.contains("is-leaving")) return;
    try { busyRoot = document.querySelector(opts.appRoot); } catch { busyRoot = null; }
    busyRoot?.setAttribute("aria-busy", "true");
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", markBusy, { once: true });
  else markBusy();

  // ---- When to leave ----
  const shownAt = performance.now();
  let loaded = document.readyState === "complete";
  const stillWaiting = () => !loaded || Boolean(opts.waitClass && html.classList.contains(opts.waitClass));
  function maybeHide() {
    if (!stillWaiting() && performance.now() - shownAt >= opts.minTime) hide();
  }
  function onLoad() {
    loaded = true;
    maybeHide();
  }
  window.addEventListener("load", onLoad);
  const classWatch = opts.waitClass ? new MutationObserver(maybeHide) : null;
  classWatch?.observe(html, { attributes: true, attributeFilter: ["class"] });
  const minTimer = setTimeout(maybeHide, opts.minTime);
  const maxTimer = setTimeout(hide, Math.max(opts.minTime, opts.maxTime));

  function hide() {
    if (gone || el.classList.contains("is-leaving")) return;
    clearTimeout(minTimer);
    clearTimeout(maxTimer);
    classWatch?.disconnect();
    window.removeEventListener("load", onLoad);
    document.removeEventListener("DOMContentLoaded", markBusy);
    html.classList.remove("spiral-loader-active");
    busyRoot?.removeAttribute("aria-busy");
    el.classList.add("is-leaving");
    setTimeout(destroy, opts.fadeOut + 50);
  }

  function destroy() {
    gone = true;
    stop();
    window.removeEventListener("resize", onResize);
    document.removeEventListener("visibilitychange", onVisibility);
    el.remove();
    if (window.SpiralLoader === api) delete window.SpiralLoader;
  }

  const api = { hide };
  window.SpiralLoader = api;
})();
