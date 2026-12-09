// Hero: спираль улитки из частиц, реагирующая на курсор; по клику — звуковая волна и нота (Web Audio).
import { reduceMotion } from './common.js';

const SCALE = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99]; // пентатоника C — звучит приятно при любом порядке
let actx, master;

export function playNote(freq) {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    if (!master) {
      master = actx.createGain(); master.gain.value = 0.5;
      const delay = actx.createDelay(); delay.delayTime.value = 0.28;
      const fb = actx.createGain(); fb.gain.value = 0.32;
      delay.connect(fb).connect(delay);
      master.connect(actx.destination); master.connect(delay); delay.connect(actx.destination);
    }
    const now = actx.currentTime;
    for (const [mult, vol, type] of [[1, 0.16, 'sine'], [2, 0.05, 'sine'], [0.5, 0.06, 'triangle']]) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.value = freq * mult;
      g.gain.setValueAtTime(0, now); g.gain.linearRampToValueAtTime(vol, now + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);
      o.connect(g).connect(master); o.start(now); o.stop(now + 1.9);
    }
  } catch { /* звук необязателен */ }
}

export function initHero(canvas, hintBtn) {
  const ctx = canvas.getContext('2d');
  const mobile = () => innerWidth < 760;
  let W = 0, H = 0, dpr = 1, cx = 0, cy = 0, R = 0;
  let parts = [], ripples = [];
  const mouse = { x: -9999, y: -9999, px: 0, py: 0 };
  let visible = true, raf = 0, t = 0, last = performance.now(), nextRipple = 0;
  const BUCKETS = 8;

  const spiral = (u) => { // u: 0..1 → радиус и угол по спирали улитки
    const th = u * 4.7 * Math.PI;
    return { r: (0.05 + 0.95 * Math.pow(u, 0.82)) * (1 + 0.025 * Math.sin(th)), th: th + Math.PI * 0.15 };
  };

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = canvas.clientWidth; H = canvas.clientHeight;
    canvas.width = W * dpr; canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const m = mobile();
    R = Math.min(W, H) * (m ? 0.42 : 0.4);
    cx = m ? W * 0.5 : W * 0.74; cy = m ? Math.max(H * 0.66, H - R * 1.05) : H * 0.48;
    const n = m ? 420 : 1000;
    parts = Array.from({ length: n }, () => ({
      u: Math.random(), off: (Math.random() - 0.5) * 2, sp: 0.00010 + Math.random() * 0.00026, sz: 0.6 + Math.random() * 1.9,
      dx: 0, dy: 0, vx: 0, vy: 0, ph: Math.random() * 6.28,
    }));
  }

  function ripple(x, y, color = '49,247,174') { ripples.push({ x, y, r: 6, a: 0.65, c: color }); if (ripples.length > 14) ripples.shift(); }

  function frame(now) {
    const dt = Math.min(50, now - last); last = now; t += dt;
    const k = dt / 16.67;
    ctx.clearRect(0, 0, W, H);
    // лёгкий параллакс всего холста за курсором
    const tx = (mouse.x > -999 ? (mouse.x / W - 0.5) : 0) * 26, ty = (mouse.y > -999 ? (mouse.y / H - 0.5) : 0) * 18;
    mouse.px += (tx - mouse.px) * 0.05; mouse.py += (ty - mouse.py) * 0.05;
    const ox = cx + mouse.px, oy = cy + mouse.py;
    const rot = t * 0.00006 * Math.PI * 2, breathe = 1 + Math.sin(t * 0.0006) * 0.025;

    // периодическая волна из центра улитки
    if (t > nextRipple) { ripple(ox, oy, '155,232,208'); nextRipple = t + 3200; }

    // волны
    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      rp.r += 2.3 * k; rp.a -= 0.0042 * k;
      if (rp.a <= 0) { ripples.splice(i, 1); continue; }
      ctx.beginPath(); ctx.arc(rp.x, rp.y, rp.r, 0, 6.2832);
      ctx.strokeStyle = `rgba(${rp.c},${rp.a.toFixed(3)})`; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.beginPath(); ctx.arc(rp.x, rp.y, rp.r * 0.82, 0, 6.2832);
      ctx.strokeStyle = `rgba(${rp.c},${(rp.a * 0.35).toFixed(3)})`; ctx.lineWidth = 1; ctx.stroke();
    }

    // тонкая направляющая спираль — чтобы форма улитки читалась с первого взгляда
    ctx.beginPath();
    for (let i = 0; i <= 160; i++) {
      const s = spiral(i / 160), a = s.th + rot, rr = s.r * R * breathe;
      const gx = ox + Math.cos(a) * rr, gy = oy + Math.sin(a) * rr;
      i ? ctx.lineTo(gx, gy) : ctx.moveTo(gx, gy);
    }
    ctx.strokeStyle = 'rgba(157, 251, 217,.13)'; ctx.lineWidth = 1.4; ctx.stroke();

    // частицы по спирали, разбитые на цветовые «корзины» (быстрее, чем красить каждую)
    const paths = Array.from({ length: BUCKETS }, () => new Path2D());
    for (const p of parts) {
      p.u += p.sp * dt; if (p.u > 1) p.u -= 1;
      const s = spiral(p.u);
      const rr = (s.r + p.off * 0.03 * (0.35 + s.r)) * R * breathe;
      const ang = s.th + rot;
      let x = ox + Math.cos(ang) * rr, y = oy + Math.sin(ang) * rr;
      // отталкивание от курсора с пружиной
      const mdx = x + p.dx - mouse.x, mdy = y + p.dy - mouse.y, d2 = mdx * mdx + mdy * mdy;
      if (d2 < 130 * 130) { const d = Math.sqrt(d2) || 1, f = (1 - d / 130) * 2.4 * k; p.vx += (mdx / d) * f; p.vy += (mdy / d) * f; }
      p.vx += -p.dx * 0.045 * k; p.vy += -p.dy * 0.045 * k; p.vx *= 0.9; p.vy *= 0.9;
      p.dx += p.vx * k; p.dy += p.vy * k;
      x += p.dx; y += p.dy;
      const tw = 0.6 + 0.4 * Math.sin(t * 0.003 + p.ph);
      const b = Math.min(BUCKETS - 1, (p.u * BUCKETS) | 0);
      paths[b].moveTo(x + p.sz * tw, y); paths[b].arc(x, y, p.sz * tw, 0, 6.2832);
    }
    for (let b = 0; b < BUCKETS; b++) {
      const f = b / (BUCKETS - 1); // 0 — центр (мята), 1 — край (коралл)
      const col = f < 0.5 ? mix([157, 251, 217], [74, 163, 255], f * 2) : mix([74, 163, 255], [49, 247, 174], (f - 0.5) * 2);
      ctx.fillStyle = `rgba(${col},${(0.5 + f * 0.5).toFixed(2)})`;
      ctx.fill(paths[b]);
    }
    // ядро
    const g = ctx.createRadialGradient(ox, oy, 0, ox, oy, R * 0.14);
    g.addColorStop(0, 'rgba(157, 251, 217,.9)'); g.addColorStop(1, 'rgba(157, 251, 217,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(ox, oy, R * 0.14, 0, 6.2832); ctx.fill();

    if (visible && !document.hidden) raf = requestAnimationFrame(frame); else raf = 0;
  }
  const mix = (a, b, f) => a.map((v, i) => Math.round(v + (b[i] - v) * f)).join(',');
  const start = () => { if (!raf && !reduceMotion) { last = performance.now(); raf = requestAnimationFrame(frame); } };

  function bang(x, y) {
    ripple(x, y);
    // импульс частицам рядом
    for (const p of parts) {
      const s = spiral(p.u), ang = s.th, rr = s.r * R;
      const px = cx + Math.cos(ang) * rr, py = cy + Math.sin(ang) * rr;
      const dx = px - x, dy = py - y, d = Math.hypot(dx, dy) || 1;
      if (d < 220) { const f = (1 - d / 220) * 9; p.vx += (dx / d) * f; p.vy += (dy / d) * f; }
    }
    const rel = Math.min(1, Math.hypot(x - cx, y - cy) / (R * 1.1));
    playNote(SCALE[Math.min(SCALE.length - 1, Math.floor((1 - rel) * SCALE.length * 0.999))] * (y < cy ? 1 : 0.5));
  }

  canvas.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); mouse.x = e.clientX - r.left; mouse.y = e.clientY - r.top; });
  canvas.addEventListener('pointerleave', () => { mouse.x = mouse.y = -9999; });
  canvas.addEventListener('pointerdown', (e) => { const r = canvas.getBoundingClientRect(); bang(e.clientX - r.left, e.clientY - r.top); });
  hintBtn?.addEventListener('click', () => bang(cx + (Math.random() - 0.5) * R * 0.5, cy + (Math.random() - 0.5) * R * 0.5));
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) start(); }, { threshold: 0 }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) start(); });
  addEventListener('resize', () => { resize(); if (reduceMotion) frame(performance.now()); });
  resize();
  if (reduceMotion) frame(performance.now()); else start();
}
