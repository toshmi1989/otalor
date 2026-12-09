// «Лаборатория otalor»: три мини-эксперимента — слух (Web Audio), дыхание, максимальное время фонации.
import { $, $$, t } from './common.js';

export function initLab() {
  // вкладки
  const tabs = $$('.lab-tabs button'), panels = $$('.lab-panel');
  tabs.forEach((b) => b.addEventListener('click', () => {
    tabs.forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
    panels.forEach((p) => p.classList.toggle('on', p.dataset.panel === b.dataset.tab));
    stopAll();
  }));
  ear(); breath(); voice();
  function stopAll() { document.dispatchEvent(new Event('lab:stop')); }
}

/* ---------- Ухо: тест высоких частот ---------- */
function ear() {
  const FREQS = [1000, 4000, 8000, 10000, 12000, 14000, 15000, 16000, 17000, 18000];
  const orb = $('#toneOrb'), hz = $('#toneHz'), spec = $('#spectrum'), ctrl = $('#earCtrl'), msg = $('#earMsg');
  let ctx, osc, gain, idx = -1, res = [];
  spec.innerHTML = FREQS.map((f, i) => `<i style="--k:${i}" title="${f / 1000} kHz"></i>`).join('');

  const AC = () => (ctx ||= new (window.AudioContext || window.webkitAudioContext)());
  function tone(freq, ms = 0) { // ms=0 — непрерывно, пока не остановят
    stop();
    const c = AC(); if (c.state === 'suspended') c.resume();
    osc = c.createOscillator(); gain = c.createGain();
    osc.type = 'sine'; osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, c.currentTime); gain.gain.linearRampToValueAtTime(0.1, c.currentTime + 0.08);
    osc.connect(gain).connect(c.destination); osc.start();
    hz.textContent = freq; orb.classList.add('playing');
    if (ms) tone.timer = setTimeout(stop, ms);
  }
  function stop() {
    clearTimeout(tone.timer);
    if (osc) { const o = osc, g = gain, c = ctx; try { g.gain.cancelScheduledValues(c.currentTime); g.gain.setValueAtTime(g.gain.value, c.currentTime); g.gain.linearRampToValueAtTime(0, c.currentTime + 0.08); o.stop(c.currentTime + 0.1); } catch { /* уже остановлен */ } osc = null; }
    orb.classList.remove('playing');
  }
  document.addEventListener('lab:stop', stop);

  const btn = (label, cls, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = `btn ${cls}`; b.textContent = label; b.addEventListener('click', fn); return b; };
  const paint = () => $$('i', spec).forEach((el, i) => { el.className = res[i] === true ? 'ok' : res[i] === false ? 'no' : i === idx ? 'cur' : ''; });

  function intro() {
    stop(); idx = -1; res = []; paint(); hz.textContent = '1000';
    msg.innerHTML = t('ear.calib0');
    ctrl.replaceChildren(btn(t('ear.on'), 'btn-coral', calib));
  }
  function calib() {
    tone(1000);
    ctrl.replaceChildren(btn(t('ear.go'), 'btn-coral', () => { stop(); next(); }));
  }
  function next() {
    idx++;
    if (idx >= FREQS.length) return finish();
    paint(); play();
  }
  function play() {
    tone(FREQS[idx], 1800);
    msg.innerHTML = t('ear.q', { f: FREQS[idx] / 1000 });
    ctrl.replaceChildren(
      btn(t('ear.hear'), 'btn-coral', () => { stop(); res[idx] = true; next(); }),
      btn(t('ear.nohear'), 'btn-ghost', () => { stop(); res[idx] = false; finish(); }),
      btn(t('ear.replay'), 'btn-ghost', play),
    );
  }
  function finish() {
    stop(); idx = -1; paint();
    const heard = res.map((v, i) => (v ? FREQS[i] : 0)).filter(Boolean);
    const top = heard.length ? Math.max(...heard) / 1000 : 0;
    const key = !top ? 'ear.r.none' : top >= 16 ? 'ear.r.top' : top >= 12 ? 'ear.r.mid' : top >= 8 ? 'ear.r.low' : 'ear.r.min';
    msg.innerHTML = t(key, { f: top }) + t('ear.r.tail');
    ctrl.replaceChildren(btn(t('ear.again'), 'btn-ghost', intro));
  }
  intro();
  document.addEventListener('otalor:lang', intro);
}

/* ---------- Нос: дыхательная пауза ---------- */
function breath() {
  const wrap = $('#breath'), core = $('.breath-core', wrap), txt = $('#breathTxt'), sub = $('#breathSub'), btn = $('#breathBtn'), msg = $('#breathMsg');
  let running = false, timers = [];
  const PH = [['in', 4, 1.75], ['hold', 2, 1.75], ['out', 6, 0.7]];
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  function reset() { running = false; clear(); core.style.setProperty('--dur', '0.8s'); core.style.setProperty('--s', '.7'); txt.textContent = t('breath.ready'); sub.textContent = ''; btn.textContent = t('breath.start'); }
  function run(cycle = 1) {
    if (!running) return;
    if (cycle > 3) { msg.innerHTML = t('breath.done'); reset(); return; }
    let at = 0;
    for (const [name, sec, scale] of PH) {
      timers.push(setTimeout(() => {
        if (!running) return;
        txt.textContent = t(`breath.${name}`); msg.textContent = t('breath.cycle', { n: cycle });
        core.style.setProperty('--dur', name === 'hold' ? '0.2s' : `${sec}s`); core.style.setProperty('--s', scale);
        for (let s = 0; s < sec; s++) timers.push(setTimeout(() => { sub.textContent = sec - s; }, s * 1000));
      }, at * 1000));
      at += sec;
    }
    timers.push(setTimeout(() => run(cycle + 1), at * 1000));
  }
  btn.addEventListener('click', () => { if (running) { reset(); msg.textContent = ''; } else { running = true; msg.textContent = ''; btn.textContent = t('breath.stop'); run(); } });
  document.addEventListener('lab:stop', () => { if (running) reset(); });
  document.addEventListener('otalor:lang', () => { if (!running) reset(); });
  reset();
}

/* ---------- Горло: максимальное время фонации ---------- */
function voice() {
  const bars = $('#voiceBars'), time = $('#mptTime'), btn = $('#holdBtn'), msg = $('#mptMsg');
  bars.innerHTML = Array.from({ length: 26 }, (_, i) => `<i style="--i:${i}"></i>`).join('');
  let t0 = 0, iv = 0, down = false;
  const label = () => $('span', btn);
  const start = () => {
    if (down) return; down = true; t0 = performance.now();
    bars.classList.add('on'); btn.classList.add('down'); msg.textContent = t('mpt.release'); label().textContent = '…';
    iv = setInterval(() => { time.textContent = ((performance.now() - t0) / 1000).toFixed(1); }, 80);
  };
  const end = () => {
    if (!down) return; down = false; clearInterval(iv);
    const s = (performance.now() - t0) / 1000;
    time.textContent = s.toFixed(1); bars.classList.remove('on'); btn.classList.remove('down'); label().textContent = t('mpt.hold');
    msg.innerHTML = t(s < 6 ? 'mpt.r1' : s < 10 ? 'mpt.r2' : s < 15 ? 'mpt.r3' : 'mpt.r4', { s: s.toFixed(1) });
  };
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); btn.setPointerCapture?.(e.pointerId); start(); });
  btn.addEventListener('pointerup', end); btn.addEventListener('pointercancel', end);
  btn.addEventListener('keydown', (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); } });
  btn.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') end(); });
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('lab:stop', end);
  msg.textContent = t('mpt.hint');
}
