// Чат с регистратурой. Пациент идентифицируется секретным токеном в localStorage — без регистрации.
import { $, api, getLang, t } from './common.js';

const KEY = 'otalor_thread', SEEN = 'otalor_seen';
let token = localStorage.getItem(KEY) || '', lastId = 0, open = false, timer = 0, unread = 0, rendered = new Set();

const fab = () => $('#chatFab'), panel = () => $('#chat'), body = () => $('#chatBody');
const hhmm = (iso) => new Date(iso).toLocaleTimeString(getLang() === 'uz' ? 'uz-UZ' : 'ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' });

function bubble(m) {
  if (rendered.has(m.id)) return;
  rendered.add(m.id);
  const el = document.createElement('div');
  el.className = `bubble ${m.sender === 'patient' ? 'me' : 'them'}`;
  el.textContent = m.body;
  const tm = document.createElement('time'); tm.textContent = hhmm(m.created_at); el.append(tm);
  body().append(el);
  body().scrollTop = body().scrollHeight;
}

function showMode() {
  const has = !!token;
  $('#chatNew').hidden = has; $('#chatReply').hidden = !has;
}
function setBadge(n) {
  const b = $('#chatBadge'); unread = n;
  b.hidden = !n || open; b.textContent = n > 9 ? '9+' : n;
}

async function poll() {
  if (!token) return;
  try {
    const r = await api(`/api/threads/${token}?after=${lastId}`);
    let newStaff = 0;
    for (const m of r.messages) { bubble(m); lastId = Math.max(lastId, m.id); if (m.sender === 'staff' && m.id > +(localStorage.getItem(SEEN) || 0)) newStaff++; }
    if (open) { localStorage.setItem(SEEN, lastId); setBadge(0); } else if (newStaff) setBadge(unread + newStaff);
    if (r.status === 'closed' && open && !$('#chatClosed')) {
      const n = document.createElement('p'); n.id = 'chatClosed'; n.className = 'muted'; n.style.cssText = 'text-align:center;font-size:13px'; n.textContent = t('chat.closed'); body().append(n);
    } else if (r.status !== 'closed') $('#chatClosed')?.remove();
  } catch (e) {
    if (e.status === 404) { token = ''; localStorage.removeItem(KEY); showMode(); }
  }
}
const schedule = () => { clearInterval(timer); timer = setInterval(poll, open ? 4000 : 30000); };

function toggle(force) {
  open = force ?? !open;
  panel().hidden = !open; fab().classList.toggle('open', open);
  fab().setAttribute('aria-label', open ? 'Закрыть чат' : 'Открыть чат с регистратурой');
  if (open) { setBadge(0); localStorage.setItem(SEEN, lastId); poll(); const c = JSON.parse(localStorage.getItem('otalor_contact') || '{}'); const f = $('#chatNew'); if (c.name && !f.name.value) f.name.value = c.name; if (c.phone && !f.phone.value) f.phone.value = c.phone; (token ? $('#chatReply input') : f.name).focus(); }
  schedule();
}

export function initChat() {
  showMode();
  fab().addEventListener('click', () => toggle());
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) toggle(false); });

  $('#chatNew').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, err = $('#chatErr'); err.textContent = '';
    const btn = $('button', f); btn.disabled = true;
    try {
      const r = await api('/api/threads', { method: 'POST', body: { name: f.name.value, phone: f.phone.value, message: f.message.value, website: f.website.value } });
      if (!r.token) throw new Error('x');
      token = r.token; localStorage.setItem(KEY, token); lastId = 0; rendered.clear(); body().replaceChildren();
      showMode(); await poll();
      const n = document.createElement('p'); n.className = 'muted'; n.style.cssText = 'text-align:center;font-size:13px;padding:6px'; n.textContent = t('chat.thanks'); body().append(n);
      f.message.value = '';
    } catch (ex) {
      err.textContent = ex.code === 'bad_phone' ? t('err.bad_phone') : ex.code === 'too_many_requests' ? t('err.too_many_requests') : t('chat.err');
    } finally { btn.disabled = false; }
  });

  $('#chatReply').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = e.target.body, text = input.value.trim(); if (!text) return;
    input.value = '';
    try { await api(`/api/threads/${token}/messages`, { method: 'POST', body: { body: text } }); await poll(); }
    catch { input.value = text; }
  });

  if (token) { poll(); schedule(); }
}
