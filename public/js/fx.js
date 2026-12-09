// Эффекты страницы: прогресс, шапка, reveal, разбиение слов, счётчики, магнитные кнопки, 3D-наклон, курсор.
import { $, $$, reduceMotion } from './common.js';

const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
let revealIO, countIO;

/** Оборачивает слова в заголовках в маски для построчной анимации. Безопасно повторяется после смены языка. */
export function splitWords(root = document) {
  for (const el of $$('[data-split]', root)) {
    const walk = (node) => {
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          for (const part of n.textContent.split(/(\s+)/)) {
            if (!part) continue;
            if (/^\s+$/.test(part)) { frag.append(' '); continue; }
            const w = document.createElement('span'); w.className = 'w';
            const i = document.createElement('i'); i.textContent = part; i.style.setProperty('--i', splitWords.n++);
            w.append(i); frag.append(w);
          }
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && !n.classList.contains('w')) walk(n);
      }
    };
    splitWords.n = 0;
    walk(el);
  }
}
splitWords.n = 0;

function animateCount(el) {
  const target = parseFloat(el.dataset.target ?? el.textContent) || 0;
  el.dataset.target = target;
  if (reduceMotion) { el.textContent = target; return; }
  const t0 = performance.now(), dur = 1400;
  const tick = (now) => {
    const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 4);
    el.textContent = Math.round(target * e);
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Подписывает на анимации появления новые элементы (вызывается и после динамической отрисовки). */
export function observe(root = document) {
  if (!('IntersectionObserver' in window)) { $$('[data-reveal], [data-split]', root).forEach((e) => e.classList.add('in')); return; }
  revealIO ||= new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); revealIO.unobserve(e.target); } }), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
  countIO ||= new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { animateCount(e.target); countIO.unobserve(e.target); } }), { threshold: 0.6 });
  $$('[data-reveal]:not(.in), [data-split]:not(.in)', root).forEach((e) => revealIO.observe(e));
  $$('[data-count]', root).forEach((e) => { if (!e.dataset.bound) { e.dataset.bound = 1; countIO.observe(e); } });
}

export function bindInteractive(root = document) {
  if (!fine || reduceMotion) return;
  // магнитные кнопки
  for (const el of $$('.magnetic:not([data-m])', root)) {
    el.dataset.m = 1;
    el.addEventListener('pointermove', (e) => { const r = el.getBoundingClientRect(); el.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.22}px, ${(e.clientY - r.top - r.height / 2) * 0.3}px)`; });
    el.addEventListener('pointerleave', () => { el.style.transform = ''; });
  }
  // 3D-наклон карточек врачей
  for (const el of $$('.tilt:not([data-m])', root)) {
    el.dataset.m = 1;
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect(), x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      el.style.transform = `rotateY(${(x - 0.5) * 10}deg) rotateX(${(0.5 - y) * 8}deg) translateY(-6px)`;
      el.style.setProperty('--gx', `${x * 100}%`); el.style.setProperty('--gy', `${y * 100}%`);
    });
    el.addEventListener('pointerleave', () => { el.style.transform = ''; });
  }
  // «прожектор» на карточках услуг
  for (const el of $$('.spot:not([data-m])', root)) {
    el.dataset.m = 1;
    el.addEventListener('pointermove', (e) => { const r = el.getBoundingClientRect(); el.style.setProperty('--mx', `${e.clientX - r.left}px`); el.style.setProperty('--my', `${e.clientY - r.top}px`); });
  }
}

export function initFx() {
  const nav = $('#nav'), bar = $('#progress');
  let lastY = scrollY, ticking = false;
  const onScroll = () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      const y = scrollY, max = document.documentElement.scrollHeight - innerHeight;
      if (bar) bar.style.transform = `scaleX(${max > 0 ? y / max : 0})`;
      nav?.classList.toggle('scrolled', y > 40);
      const open = $('#navLinks')?.classList.contains('open');
      nav?.classList.toggle('hide', y > lastY + 6 && y > 500 && !open);
      if (y < lastY - 6) nav?.classList.remove('hide');
      lastY = y;
      // параллакс
      if (!reduceMotion) for (const el of $$('[data-parallax]')) el.style.transform = `translate(-50%, ${y * parseFloat(el.dataset.parallax) * -1}px)`;
      // линия процесса
      const steps = $('#steps');
      if (steps) {
        const r = steps.getBoundingClientRect();
        const p = Math.min(1, Math.max(0, (innerHeight * 0.75 - r.top) / (r.height + innerHeight * 0.2)));
        steps.style.setProperty('--p', p.toFixed(3));
        $$('li', steps).forEach((li, i) => li.classList.toggle('lit', p > i / 4 + 0.02));
      }
      ticking = false;
    });
  };
  addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // мобильное меню
  const burger = $('#burger'), links = $('#navLinks');
  const closeMenu = () => { links.classList.remove('open'); burger.setAttribute('aria-expanded', 'false'); document.body.style.overflow = ''; };
  burger?.addEventListener('click', () => {
    const open = links.classList.toggle('open');
    burger.setAttribute('aria-expanded', open);
    document.body.style.overflow = open ? 'hidden' : '';
  });
  links?.addEventListener('click', (e) => { if (e.target.closest('a')) closeMenu(); });

  // подсветка активного раздела
  const secs = ['about', 'services', 'lab', 'doctors', 'news', 'contacts'].map((id) => document.getElementById(id)).filter(Boolean);
  if ('IntersectionObserver' in window && secs.length) {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) $$('.nav-links a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === `#${e.target.id}`)); }), { rootMargin: '-45% 0px -50% 0px' });
    secs.forEach((s) => io.observe(s));
  }

  // курсор-кольцо
  const cur = $('#cursor');
  if (cur && fine && !reduceMotion) {
    let tx = 0, ty = 0, x = 0, y = 0;
    addEventListener('pointermove', (e) => { tx = e.clientX; ty = e.clientY; cur.classList.add('on'); });
    document.addEventListener('pointerleave', () => cur.classList.remove('on'));
    const loop = () => { x += (tx - x) * 0.18; y += (ty - y) * 0.18; cur.style.transform = `translate(${x}px, ${y}px)`; requestAnimationFrame(loop); };
    loop();
    document.addEventListener('pointerover', (e) => cur.classList.toggle('big', !!e.target.closest('a, button, summary, .flip, select, #heroCanvas')));
  }

  splitWords();
  observe();
  bindInteractive();
}
