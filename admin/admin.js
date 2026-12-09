import { $, h, ic, api, state, toast, beep, ROLES } from './ui.js';
import { dashboardView, appointmentsView, messagesView } from './views1.js';
import { contentView, usersView, settingsView } from './views2.js';

const app = {
  params: new URLSearchParams(), liveHandler: null,
  live(fn) { this.liveHandler = fn; },
  go(hash) { location.hash = hash; },
  async refreshBadges() {
    if (state.user.role === 'doctor') return;
    try {
      const s = await api('/api/admin/stats');
      state.bot = s.bot;
      const set = (id, n) => { const el = $(`#cnt-${id}`); if (el) { el.textContent = n; el.hidden = !n; } };
      set('appointments', s.pending); set('messages', s.unread);
    } catch { /* не критично */ }
  },
};

const NAV = [
  ['dashboard', 'Обзор', 'dash', ['admin', 'reception']],
  ['appointments', 'Записи', 'cal', ['admin', 'reception', 'doctor']],
  ['messages', 'Сообщения', 'chat', ['admin', 'reception']],
  ['news', 'Новости', 'news', ['admin', 'reception']],
  ['staff', 'Врачи и персонал', 'team', ['admin']],
  ['services', 'Услуги', 'service', ['admin']],
  ['users', 'Сотрудники и Telegram', 'users', ['admin']],
  ['settings', 'Настройки', 'settings', ['admin']],
];
const VIEWS = {
  dashboard: dashboardView, appointments: appointmentsView, messages: messagesView,
  news: (el, a) => contentView('news', el, a), staff: (el, a) => contentView('staff', el, a), services: (el, a) => contentView('services', el, a),
  users: usersView, settings: settingsView,
};

function showLogin(msg = '') {
  closeLive();
  const err = h('p', { class: 'err', role: 'alert' }, msg);
  const form = h('form', { class: 'login-card', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const btn = $('button', form); btn.disabled = true;
    try {
      const r = await api('/api/admin/login', { method: 'POST', body: { login: form.login.value, password: form.password.value } });
      state.user = r.user; await boot();
    } catch (ex) { err.textContent = ex.message; } finally { btn.disabled = false; }
  } },
  h('div', { class: 'login-logo' }, logoSvg(), h('span', {}, 'ota', h('b', {}, 'lor'))),
  h('p', { class: 'sub' }, 'Панель управления клиникой'),
  h('div', { class: 'field' }, h('label', { for: 'l1' }, 'Логин'), h('input', { id: 'l1', name: 'login', autocomplete: 'username', required: true, autofocus: true })),
  h('div', { class: 'field' }, h('label', { for: 'l2' }, 'Пароль'), h('input', { id: 'l2', name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  err, h('button', { class: 'btn primary', type: 'submit' }, 'Войти'));
  $('#app').replaceChildren(h('div', { class: 'login' }, form));
}
function logoSvg() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 48 48'); s.setAttribute('class', 'ic'); s.setAttribute('fill', 'none'); s.style.strokeWidth = '1';
  s.innerHTML = `<path d="M25.07,24.54 L25.18,24.79 L25.25,25.07 L25.27,25.37 L25.24,25.69 L25.14,26.02 L24.99,26.35 L24.77,26.67 L24.49,26.96 L24.15,27.23 L23.76,27.45 L23.32,27.62 L22.83,27.73 L22.31,27.78 L21.77,27.75 L21.21,27.63 L20.65,27.44 L20.11,27.16 L19.58,26.80 L19.09,26.36 L18.66,25.84 L18.28,25.25 L17.97,24.59 L17.74,23.88 L17.60,23.12 L17.55,22.33 L17.61,21.52 L17.77,20.70 L18.04,19.89 L18.42,19.10 L18.90,18.34 L19.49,17.63 L20.17,16.98 L20.95,16.41 L21.80,15.92 L22.73,15.53 L23.72,15.24 L24.77,15.07 L25.84,15.03 L26.94,15.11 L28.04,15.33 L29.14,15.68 L30.21,16.17 L31.24,16.79 L32.21,17.54 L33.10,18.42 L33.90,19.43 L34.59,20.54 L35.16,21.75 L35.59,23.05 L35.87,24.41 L35.99,25.84 L35.95,27.29 L35.72,28.76 L35.32,30.22 L34.73,31.65 L33.96,33.03 L33.01,34.33 L31.89,35.52 L30.61,36.60 L29.19,37.52 L27.64,38.28 L25.98,38.86 L24.24,39.24 L22.43,39.41 L20.60,39.35 L18.75,39.07 L16.93,38.56 L15.16,37.82 L13.47,36.86 L11.89,35.69 L10.45,34.32 L9.17,32.77 L8.08,31.05 L7.19,29.20 L6.53,27.24 L6.10,25.19 L5.92,23.08 L5.99,20.95 L6.32,18.83 L6.90,16.74 L7.74,14.72 L8.81,12.80 L10.11,11.00 L11.62,9.35 L13.33,7.88 L15.22,6.61 L17.25,5.56 L19.41,4.74 L21.67,4.16 L24.00,3.85" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="24.2" cy="24.6" r="2.4" fill="#9be8d0"/>`;
  return s;
}

let es;
function closeLive() { es?.close(); es = null; }
function openLive() {
  closeLive();
  es = new EventSource('/api/admin/events');
  const note = (msg) => { toast(msg); beep(); };
  es.addEventListener('appointment', () => { note('🆕 Новая запись с сайта'); app.refreshBadges(); app.liveHandler?.('appointment'); });
  es.addEventListener('appointment_update', () => { app.refreshBadges(); app.liveHandler?.('appointment'); });
  es.addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.from_patient) note(`💬 Сообщение от ${d.name || 'пациента'}`); app.refreshBadges(); app.liveHandler?.('message', d); });
  es.addEventListener('thread', () => { app.refreshBadges(); app.liveHandler?.('thread'); });
}

function route() {
  if (!state.user) return;
  const [name0, qs] = (location.hash.slice(2) || '').split('?');
  const allowed = NAV.filter((n) => n[3].includes(state.user.role)).map((n) => n[0]);
  const name = allowed.includes(name0) ? name0 : allowed[0];
  app.params = new URLSearchParams(qs || ''); app.liveHandler = null;
  $$nav(name);
  const view = $('#view');
  view.replaceChildren();
  $('.side')?.classList.remove('open');
  VIEWS[name](view, app).catch((e) => { view.replaceChildren(h('div', { class: 'card empty' }, 'Не удалось загрузить: ' + e.message)); });
  window.scrollTo(0, 0);
}
function $$nav(name) { document.querySelectorAll('.nav-i').forEach((a) => a.classList.toggle('on', a.dataset.r === name)); }

function showShell() {
  const u = state.user;
  const side = h('aside', { class: 'side' },
    h('div', { class: 'brand' }, logoSvg(), h('span', {}, 'ota', h('b', {}, 'lor'))),
    NAV.filter((n) => n[3].includes(u.role)).map(([id, label, icon]) => h('a', { class: 'nav-i', href: `#/${id}`, 'data-r': id }, ic(icon), label, ['appointments', 'messages'].includes(id) && u.role !== 'doctor' ? h('span', { class: 'cnt', id: `cnt-${id}`, hidden: true }) : null)),
    h('div', { class: 'grow' }),
    h('a', { class: 'nav-i', href: '/', target: '_blank', rel: 'noopener' }, ic('eye'), 'Открыть сайт'),
    h('div', { class: 'me' }, h('div', { class: 'av' }, u.name[0].toUpperCase()), h('div', {}, h('b', {}, u.name), h('small', {}, ROLES[u.role])),
      h('button', { type: 'button', title: 'Выйти', 'aria-label': 'Выйти', onclick: async () => { await api('/api/admin/logout', { method: 'POST' }).catch(() => {}); state.user = null; showLogin(); } }, ic('logout'))));
  const burger = h('button', { class: 'burger', type: 'button', 'aria-label': 'Меню', style: { margin: '14px 0 0 16px' }, onclick: () => side.classList.toggle('open') }, ic('menu'));
  $('#app').replaceChildren(h('div', { class: 'shell' }, side, h('div', {}, burger, h('main', { class: 'main', id: 'view' }))));
}

async function boot() {
  try {
    const me = await api('/api/admin/me');
    if (!me.user) return showLogin();
    state.user = me.user; state.bot = me.bot;
  } catch { return showLogin(); }
  state.onUnauthorized = () => { if (state.user) { state.user = null; showLogin('Сессия истекла — войдите снова'); } };
  showShell(); openLive(); app.refreshBadges(); route();
}
addEventListener('hashchange', route);
boot();
