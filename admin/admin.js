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
  h('div', { class: 'login-logo' }, logoSvg(), h('span', {}, 'OTA ', h('b', {}, 'LOR'), h('small', {}, 'CLINIC'))),
  h('p', { class: 'sub' }, 'Панель управления клиникой'),
  h('div', { class: 'field' }, h('label', { for: 'l1' }, 'Логин'), h('input', { id: 'l1', name: 'login', autocomplete: 'username', required: true, autofocus: true })),
  h('div', { class: 'field' }, h('label', { for: 'l2' }, 'Пароль'), h('input', { id: 'l2', name: 'password', type: 'password', autocomplete: 'current-password', required: true })),
  err, h('button', { class: 'btn primary', type: 'submit' }, 'Войти'));
  $('#app').replaceChildren(h('div', { class: 'login' }, form));
}
function logoSvg() {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '1.5 5.5 38 37'); s.setAttribute('class', 'ic logo-ic'); s.setAttribute('fill', 'none');
  s.innerHTML = `<path d="M37.7 11 A16.5 16.5 0 1 0 37.7 37" stroke="#e6ecff" stroke-width="2.5" stroke-linecap="round" fill="none"/><path transform="translate(.8 0)" d="M30 12.8C31.8 15.2 32.4 18 32 20.4c0 1 .6 1.6 1.4 2.4l3 2.8c.2.4 0 .8-.6.9l-2.6.5c.4 1 .2 2-.6 2.5.8.8.8 1.9 0 2.5.4 1-.2 2-1.6 2.4-1.4.4-2.8.2-4-.2-1.4-.4-2.4-1-3-1.8" stroke="#31f7ae" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" fill="none"/><path d="M11.2 14.4C6.4 13.6 3.4 18 4.4 23c.8 3.6 3.4 4.4 4.4 6.6.6 1.6 2.6 1.6 3 0M8.6 20.4c2-1.4 4.2.6 2.6 2.8-.8 1-1.2 1.6-.8 2.6" stroke="#3d7bff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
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
    h('div', { class: 'brand' }, logoSvg(), h('span', {}, 'OTA ', h('b', {}, 'LOR'), h('small', {}, 'CLINIC'))),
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
