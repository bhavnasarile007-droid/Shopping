// Lightweight sparkle particles for the hero banner.
// Soft gold/white motes drift upward and gently twinkle; a few become
// four-point glints. Pauses when off-screen or the tab is hidden and
// respects prefers-reduced-motion.
(() => {
  const hero = document.querySelector(".hero");
  if (!hero) return;

  const canvas = document.createElement("canvas");
  canvas.className = "hero-particles";
  canvas.setAttribute("aria-hidden", "true");
  hero.insertBefore(canvas, hero.querySelector(".hero-tag"));

  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const COLORS = ["255,255,255", "226,190,120", "201,160,82", "114,184,230"];

  let width = 0;
  let height = 0;
  let dpr = 1;
  let particles = [];
  let rafId = 0;
  let visible = true;
  let last = 0;

  const rand = (min, max) => min + Math.random() * (max - min);

  function makeParticle(anywhere) {
    const glint = Math.random() < 0.14;
    return {
      x: rand(0, width),
      y: anywhere ? rand(0, height) : height + 10,
      r: glint ? rand(2.5, 4.5) : rand(0.6, 1.8),
      vy: rand(4, 12),          // px per second upward
      drift: rand(6, 18),       // horizontal sway amplitude
      phase: rand(0, Math.PI * 2),
      twinkle: rand(0.8, 2.2),  // twinkle speed
      alpha: rand(0.35, 0.85),
      color: COLORS[(Math.random() * COLORS.length) | 0],
      glint
    };
  }

  function resize() {
    const rect = hero.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Density scales with area, capped to keep it light.
    const target = Math.min(250, Math.round((width * height) / 3000));
    while (particles.length < target) particles.push(makeParticle(true));
    particles.length = target;
    if (reduceMotion.matches) draw(0);
  }

  function drawGlint(p, x, a) {
    const len = p.r * 3;
    ctx.strokeStyle = `rgba(${p.color},${a})`;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(x - len, p.y);
    ctx.lineTo(x + len, p.y);
    ctx.moveTo(x, p.y - len);
    ctx.lineTo(x, p.y + len);
    ctx.stroke();
  }

  function draw(time) {
    ctx.clearRect(0, 0, width, height);
    const t = time / 1000;
    for (const p of particles) {
      const flicker = 0.55 + 0.45 * Math.sin(t * p.twinkle + p.phase);
      const a = p.alpha * flicker;
      const x = p.x + Math.sin(t * 0.4 + p.phase) * p.drift;

      const glow = ctx.createRadialGradient(x, p.y, 0, x, p.y, p.r * 3);
      glow.addColorStop(0, `rgba(${p.color},${a})`);
      glow.addColorStop(1, `rgba(${p.color},0)`);
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, p.y, p.r * 3, 0, Math.PI * 2);
      ctx.fill();

      if (p.glint) drawGlint(p, x, a * 0.9);
    }
  }

  function step(time) {
    const dt = last ? Math.min((time - last) / 1000, 0.05) : 0;
    last = time;
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      p.y -= p.vy * dt;
      if (p.y < -12) particles[i] = makeParticle(false);
    }
    draw(time);
    rafId = requestAnimationFrame(step);
  }

  function start() {
    if (rafId || reduceMotion.matches || !visible || document.hidden) return;
    last = 0;
    rafId = requestAnimationFrame(step);
  }

  function stop() {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }

  new ResizeObserver(resize).observe(hero);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    visible ? start() : stop();
  }).observe(hero);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
  reduceMotion.addEventListener("change", () => (reduceMotion.matches ? (stop(), draw(0)) : start()));

  resize();
  start();
})();
