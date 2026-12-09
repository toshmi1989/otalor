import { formatDate } from './datefmt.js';
// Онлайн-запись: услуга → врач → дата → свободное время (живые слоты с сервера) → контакты.
import { $, $$, api, esc, getLang, pick, t, toast } from './common.js';

let data = { settings: {}, staff: [], services: [], today: '' };
let sel = { date: '', time: '' };
const form = () => $('#bookForm');

const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();

export function fillSelects(d) {
  data = { ...data, ...d };
  const fs = $('#fService'), fd = $('#fStaff');
  const vs = fs.value, vd = fd.value;
  fs.innerHTML = `<option value="">${esc(getLang() === 'uz' ? 'Bilmayman / konsultatsiya' : 'Не знаю / консультация')}</option>` + data.services.map((s) => `<option value="${s.id}">${esc(pick(s, 'name'))}</option>`).join('');
  fd.innerHTML = `<option value="">${esc(getLang() === 'uz' ? 'Istalgan bo‘sh shifokor' : 'Любой свободный')}</option>` + data.staff.map((s) => `<option value="${s.id}">${esc(pick(s, 'name'))} — ${esc(pick(s, 'position'))}</option>`).join('');
  fs.value = vs; fd.value = vd;
  renderDates();
}

function renderDates() {
  const box = $('#dates');
  const work = String(data.settings.work_days || '1,2,3,4,5,6').split(',').map(Number);
  const names = t('days');
  let html = '';
  for (let i = 0; i < 21; i++) {
    const d = addDays(data.today, i), w = dow(d), closed = !work.includes(w);
    html += `<button type="button" role="option" data-d="${d}" ${closed ? 'disabled' : ''} class="${d === sel.date ? 'on' : ''}"><small>${names[w]}</small><b>${+d.slice(8)}</b></button>`;
  }
  box.innerHTML = html;
  if (!sel.date) { const first = $('button:not(:disabled)', box); if (first) pickDate(first.dataset.d); }
}

async function pickDate(d) {
  sel = { date: d, time: '' };
  $$('#dates button').forEach((b) => b.classList.toggle('on', b.dataset.d === d));
  const box = $('#slots');
  box.innerHTML = `<p class="muted">${esc(t('loading'))}</p>`;
  try {
    const staff = $('#fStaff').value;
    const slots = await api(`/api/slots?date=${d}${staff ? `&staff=${staff}` : ''}`);
    if (sel.date !== d) return;
    const free = slots.filter((s) => s.free);
    box.innerHTML = free.length ? slots.map((s, i) => `<button type="button" data-t="${s.time}" style="--i:${i}" ${s.free ? '' : 'disabled'}>${s.time}</button>`).join('') : `<p class="muted">${esc(t('noslots'))}</p>`;
  } catch { box.innerHTML = `<p class="muted">${esc(t('err.generic'))}</p>`; }
}

function maskPhone(el) {
  let d = el.value.replace(/\D/g, '');
  if (d.startsWith('998')) d = d.slice(3);
  d = d.slice(0, 9);
  const p = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean);
  el.value = d ? `+998 ${p[0] || ''}${p[1] ? ' ' + p[1] : ''}${p[2] ? '-' + p[2] : ''}${p[3] ? '-' + p[3] : ''}` : '';
}

export function initBooking(d) {
  data = { ...data, ...d };
  fillSelects(d);
  $('#dates').addEventListener('click', (e) => { const b = e.target.closest('button[data-d]'); if (b) pickDate(b.dataset.d); });
  $('#fStaff').addEventListener('change', () => sel.date && pickDate(sel.date));
  $('#slots').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-t]'); if (!b) return;
    sel.time = b.dataset.t; $$('#slots button').forEach((x) => x.classList.toggle('on', x === b)); $('#bookErr').textContent = '';
  });
  const phone = $('#fPhone');
  phone.addEventListener('input', () => maskPhone(phone));
  phone.addEventListener('focus', () => { if (!phone.value) phone.value = '+998 '; });
  phone.addEventListener('blur', () => { if (phone.value.trim() === '+998') phone.value = ''; });

  // клик по карточке услуги → подставляем услугу и прокручиваем к форме
  addEventListener('book-service', (e) => { $('#fService').value = e.detail; $('#booking').scrollIntoView({ behavior: 'smooth' }); });
  addEventListener('book-doctor', (e) => { $('#fStaff').value = e.detail; if (sel.date) pickDate(sel.date); $('#booking').scrollIntoView({ behavior: 'smooth' }); });

  form().addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#bookErr'), btn = $('#bookSubmit'), f = new FormData(form());
    err.textContent = '';
    $$('input', form()).forEach((i) => i.classList.remove('bad'));
    const name = (f.get('name') || '').trim(), phoneVal = f.get('phone') || '';
    if (name.length < 2) { $('#fName').classList.add('bad'); err.textContent = t('err.bad_name'); return $('#fName').focus(); }
    if (phoneVal.replace(/\D/g, '').length < 12) { phone.classList.add('bad'); err.textContent = t('err.bad_phone'); return phone.focus(); }
    if (!sel.date || !sel.time) { err.textContent = t('err.pickslot'); return; }
    btn.disabled = true;
    try {
      const r = await api('/api/appointments', { method: 'POST', body: {
        name, phone: phoneVal, service_id: f.get('service_id') || null, staff_id: f.get('staff_id') || null,
        date: sel.date, time: sel.time, comment: f.get('comment'), website: f.get('website'), lang: getLang(),
      } });
      localStorage.setItem('otalor_contact', JSON.stringify({ name, phone: phoneVal }));
      const dt = formatDate(sel.date + 'T00:00:00Z', getLang(), { weekday: true, tz: 'UTC' });
      $('#doneText').textContent = t('done', { name, date: dt, time: r.time || sel.time });
      const tg = $('#doneTg');
      tg.hidden = $('#doneTgHint').hidden = !r.tg_url;
      if (r.tg_url) tg.href = r.tg_url;
      $('#bookDone').hidden = false;
    } catch (ex) {
      err.textContent = t(`err.${ex.code}`) !== `err.${ex.code}` ? t(`err.${ex.code}`) : t('err.generic');
      if (ex.code === 'slot_taken') { sel.time = ''; pickDate(sel.date); }
    } finally { btn.disabled = false; }
  });
  $('#doneAgain').addEventListener('click', () => { $('#bookDone').hidden = true; form().reset(); sel.time = ''; pickDate(sel.date); });
  $('#bookChat').addEventListener('click', () => $('#chatFab').click());
  void toast;
}
export const rerenderBooking = () => { if (data.today) fillSelects(data); };
