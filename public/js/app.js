import { $, $$, api, applyLang, bindLangButtons, esc, fmtDate, getLang, onLang, pick, plural, spiralPath, t } from './common.js';
import { bindInteractive, initFx, observe, splitWords } from './fx.js';
import { initHero } from './hero.js';
import { initLab } from './lab.js';
import { fillSelects, initBooking, rerenderBooking } from './booking.js';
import { initChat } from './chat.js';
import { GRAD, newsCard } from './cards.js';

let data = null;
const isUz = () => getLang() === 'uz';

/* ---------- отрисовка динамических блоков ---------- */
function renderServices() {
  $('#servicesGrid').innerHTML = data.services.map((s, i) => `
    <a href="#booking" class="card spot" data-reveal style="--d:${(i % 4) * 0.07}s" data-service="${s.id}">
      <span class="ico"><svg><use href="#i-${esc(s.icon)}"/></svg></span>
      <h3>${esc(pick(s, 'name'))}</h3><p>${esc(pick(s, 'desc'))}</p>
      ${s.price ? `<span class="price">${esc(s.price)}</span>` : ''}
      <span class="go">${isUz() ? 'Yozilish' : 'Записаться'} <svg><use href="#i-arrow"/></svg></span>
    </a>`).join('');
}

function initials(name) { return name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase(); }

function renderDoctors() {
  $('#docsGrid').innerHTML = data.staff.map((s, i) => {
    const g = GRAD[i % GRAD.length];
    const exp = s.experience ? t(s.experience % 10 === 1 && s.experience % 100 !== 11 ? 'exp1' : [2, 3, 4].includes(s.experience % 10) && ![12, 13, 14].includes(s.experience % 100) ? 'exp2' : 'exp', { n: s.experience }) : '';
    return `<article class="doc tilt" data-reveal style="--d:${(i % 3) * 0.1}s">
      <div class="doc-photo">${s.photo ? `<img src="${esc(s.photo)}" alt="${esc(pick(s, 'name'))}" loading="lazy">` : `<div class="avatar-gen" style="background:linear-gradient(135deg,${g[0]},${g[1]});--fg:${g[2]}"><span>${esc(initials(s.name_ru))}</span></div>`}${exp ? `<span class="badge-exp">${esc(exp)}</span>` : ''}</div>
      <div class="doc-body"><h3>${esc(pick(s, 'name'))}</h3><div class="pos">${esc(pick(s, 'position'))}</div><p>${esc(pick(s, 'bio'))}</p></div><div class="glare"></div></article>`;
  }).join('') || `<p class="empty">—</p>`;
}

function renderNews() {
  $('#newsGrid').innerHTML = data.news.map(newsCard).join('') || `<p class="empty">${isUz() ? 'Hozircha yangiliklar yo‘q' : 'Пока новостей нет'}</p>`;
}

function renderMarquee() {
  const names = data.services.map((s) => pick(s, 'name'));
  if (!names.length) return;
  const unit = names.map((n) => `<span class="marquee-item"><svg><use href="#logo"/></svg>${esc(n)}</span>`).join('');
  const track = $('#marquee');
  track.innerHTML = unit;
  let guard = 0;
  while (track.scrollWidth < innerWidth * 1.3 && guard++ < 6) track.innerHTML += unit;
  track.innerHTML += track.innerHTML; // две одинаковые половины → бесшовная прокрутка на -50%
}

function daysLabel(days) {
  const names = t('days'), order = [1, 2, 3, 4, 5, 6, 0];
  const set = [...new Set(days)].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const groups = []; let cur = [];
  for (const d of set) { if (cur.length && order.indexOf(d) === order.indexOf(cur[cur.length - 1]) + 1) cur.push(d); else { if (cur.length) groups.push(cur); cur = [d]; } }
  if (cur.length) groups.push(cur);
  return groups.map((g) => (g.length >= 3 ? `${names[g[0]]}–${names[g[g.length - 1]]}` : g.map((d) => names[d]).join(', '))).join(', ');
}

function renderContacts() {
  const s = data.settings, work = String(s.work_days).split(',').map(Number);
  const allDay = s.work_start === '00:00' && ['24:00', '23:59'].includes(s.work_end);
  const hours = allDay ? (new Set(work).size === 7 ? t('h24all') : `${daysLabel(work)}, ${t('h24')}`) : `${daysLabel(work)}, ${s.work_start}–${s.work_end}`;
  const addr = (isUz() && s.address_uz) || s.address_ru;
  const tel = 'tel:' + s.phone.replace(/[^\d+]/g, '');
  $('#cAddr').textContent = addr; $('#cHours').textContent = hours;
  $('#cPhone').textContent = s.phone; $('#cPhone').href = tel;
  $('#bookPhone').textContent = s.phone; $('#bookPhone').href = tel; $('#bookHours').textContent = hours;
  $('#mapGoogle').href = s.map_url || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addr)}`;
  $('#mapYandex').href = s.map_url_yandex || `https://yandex.uz/maps/?text=${encodeURIComponent(addr)}`;
  $('#cMailRow').hidden = !s.email;
  if (s.email) { $('#cMail').textContent = s.email; $('#cMail').href = `mailto:${s.email}`; }
  $('#socials').innerHTML = [[s.telegram_channel, 'tg', 'Telegram'], [s.instagram, 'ig', 'Instagram']].filter(([u]) => u)
    .map(([u, i, l]) => `<a href="${esc(u)}" target="_blank" rel="noopener" aria-label="${l}"><svg><use href="#i-${i}"/></svg></a>`).join('');
  // факты в hero — только реальные числа из базы
  const set = (id, n) => { const el = $(id); el.dataset.target = n; if (!el.dataset.bound || el.dataset.done) el.textContent = n; };
  set('#factDoctors', data.staff.length); set('#factServices', data.services.length); set('#factDays', work.length);
}

function renderAll() {
  renderServices(); renderDoctors(); renderNews(); renderMarquee(); renderContacts();
  observe(); bindInteractive();
}

/* ---------- запуск ---------- */
async function boot() {
  bindLangButtons();
  applyLang(true);
  $('#year').textContent = new Date().getFullYear();

  const pre = $('#preloader');
  const seen = sessionStorage.getItem('otalor_seen');
  const minWait = seen ? 0 : 1500;
  const t0 = performance.now();

  initFx();
  initHero($('#heroCanvas'), $('#heroHint'));
  initLab();
  initChat();

  try {
    data = await api('/api/public');
    renderAll();
    initBooking({ ...data, today: data.today });
  } catch (e) {
    console.error(e);
  }

  onLang(() => {
    splitWords(); observe();
    if (data) { renderAll(); rerenderBooking(); }
    document.dispatchEvent(new Event('otalor:lang'));
  });
  document.addEventListener('click', (e) => {
    const c = e.target.closest('a[data-service]');
    if (c) { e.preventDefault(); dispatchEvent(new CustomEvent('book-service', { detail: c.dataset.service })); }
  });

  const reveal = () => { pre.classList.add('done'); document.body.classList.add('ready'); sessionStorage.setItem('otalor_seen', '1'); setTimeout(() => pre.remove(), 1600); };
  const wait = Math.max(0, minWait - (performance.now() - t0));
  setTimeout(reveal, wait);
}
boot();
