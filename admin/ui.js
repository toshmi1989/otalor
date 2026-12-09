// Общие помощники админки: DOM без innerHTML для пользовательских данных, API, модалки, иконки, форматирование.
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

/** Безопасное создание DOM: текст всегда через textNode, так что XSS через данные пациентов невозможен. */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'value') value = v;
    else if (['checked', 'disabled', 'selected', 'hidden', 'required', 'readOnly'].includes(k)) el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  if (value !== undefined) el.value = value;
  return el;
}

const P = {
  dash: '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM14 4v5h6V4zM4 20h6v-3H4z"/>',
  cal: '<path d="M4 6h16v14H4zM4 10h16M8 3v5M16 3v5"/>',
  chat: '<path d="M4 5h16v11H9.500L4 20.500V5z"/>',
  news: '<path d="M5 4h11v16H5zM16 8h3v10a2 2 0 0 1-2 2M8 8h5M8 12h5M8 16h3"/>',
  team: '<circle cx="9" cy="8" r="3.500"/><path d="M3 20c0-3.500 2.700-6 6-6s6 2.500 6 6M16 5a3 3 0 0 1 0 6M18 14c2 .7 3.500 2.600 3.500 6"/>',
  service: '<path d="M12 3l2.500 5.500L20 9l-4 4 1 6-5-3-5 3 1-6-4-4 5.500-.5z"/>',
  users: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.500-7 8-7s8 3 8 7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  logout: '<path d="M9 4H5v16h4M16 8l4 4-4 4M20 12H9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13 7l4 4"/>', trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  check: '<path d="M5 12.500l4.500 4.500L19 7.500"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', clock: '<path d="M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z"/>',
  phone: '<path d="M5 4h4l2 5-2.500 1.500a11 11 0 0 0 5 5L15 13l5 2v3a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  send: '<path d="M4 12l16-8-6 16-3-7-7-1z"/>', bell: '<path d="M6 17V11a6 6 0 0 1 12 0v6l2 2H4zM10 21h4"/>', link: '<path d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700L12 6.300M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700L12 17.700"/>',
  copy: '<path d="M9 9h11v11H9zM5 15V4h11"/>', search: '<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.500-4.500"/>', back: '<path d="M15 5l-7 7 7 7"/>', img: '<path d="M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9h.01"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', tg: '<path d="M21 4L3 11l6 2 2 6 3-4 5 4 2-15z"/>', alert: '<path d="M12 4l9 16H3zM12 10v4M12 17h.01"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>', ear: '<path d="M7 10a5 5 0 0 1 10 0c0 3.200-2.600 3.600-3 5.600-.3 1.600-1.200 3.400-3.200 3.400A3.300 3.300 0 0 1 7.500 15.700"/>', up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
};
export function ic(name, cls = '') {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', `ic ${cls}`); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = P[name] || '';
  return s;
}

/* ---------- API ---------- */
const ERR = {
  bad_credentials: 'Неверный логин или пароль', too_many_attempts: 'Слишком много попыток входа — подождите 10 минут', unauthorized: 'Сессия истекла — войдите снова', forbidden: 'Недостаточно прав',
  required_title_ru: 'Заполните заголовок на русском', required_name_ru: 'Заполните название/имя на русском', bad_image: 'Не удалось обработать картинку', too_large: 'Файл слишком большой',
  bad_login: 'Логин: 3–32 символа (латиница, цифры, . _ -)', login_taken: 'Такой логин уже занят', weak_password: 'Пароль — минимум 8 символов', wrong_password: 'Текущий пароль указан неверно',
  bad_token_format: 'Токен выглядит неверно. Он должен быть вида 123456789:AAH… — скопируйте его целиком из @BotFather', token_rejected: 'Telegram не принял этот токен. Проверьте, что скопировали его без пробелов и бот не удалён', telegram_unreachable: 'Не удалось связаться с Telegram с сервера. Проверьте интернет и попробуйте ещё раз', bad_public_url: 'Адрес сайта: только домен вида https://example.uz, без пути', bad_role: 'Неверная роль', cannot_demote_self: 'Нельзя понизить или отключить самого себя', cannot_delete_self: 'Нельзя удалить самого себя', bad_name: 'Укажите имя', bad_slot: 'Некорректные дата или время',
  bad_work_start: 'Время начала: формат ЧЧ:ММ', bad_work_end: 'Время окончания: формат ЧЧ:ММ', bad_slot_min: 'Длительность слота: число минут', bad_work_days: 'Выберите рабочие дни', bad_map_url: 'Ссылка должна начинаться с http(s)://',
  bad_instagram: 'Ссылка должна начинаться с http(s)://', bad_telegram_channel: 'Ссылка должна начинаться с http(s)://', csrf: 'Запрос отклонён. Обновите страницу.',
};
export const state = { user: null, onUnauthorized: null };
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'otalor' }, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.endsWith('/login')) state.onUnauthorized?.();
  if (!res.ok) throw Object.assign(new Error(ERR[data.error] || data.error || `Ошибка ${res.status}`), { code: data.error, status: res.status });
  return data;
}

/* ---------- форматирование ---------- */
const TZ = 'Asia/Tashkent';
export const fmtDT = (iso) => new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: TZ });
export const fmtTime = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: TZ });
export const fmtD = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
export const fmtLong = (iso) => new Date(iso).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ });
export function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 1) return 'только что'; if (m < 60) return `${m} мин назад`; if (m < 1440) return `${Math.floor(m / 60)} ч назад`; return fmtDT(iso);
}
export const prettyPhone = (p) => (/^\+998\d{9}$/.test(p) ? p.replace(/^(\+998)(\d{2})(\d{3})(\d{2})(\d{2})$/, '$1 $2 $3-$4-$5') : p);
export const STATUS = { new: ['Новая', 'new'], confirmed: ['Подтверждена', 'confirmed'], done: ['Приём состоялся', 'done'], cancelled: ['Отменена', 'cancelled'], noshow: ['Не пришёл', 'noshow'] };
export const statusBadge = (s) => h('span', { class: `badge st-${STATUS[s]?.[1] || 'done'}` }, STATUS[s]?.[0] || s);
export const ROLES = { admin: 'Администратор', reception: 'Регистратура', doctor: 'Врач' };

/* ---------- уведомления, модалки ---------- */
export function toast(msg, kind = 'ok') {
  const el = h('div', { class: `toast ${kind}` }, msg);
  $('#toasts').append(el);
  setTimeout(() => el.classList.add('out'), 3600);
  setTimeout(() => el.remove(), 4100);
}
export function modal({ title, body, actions = [], wide = false, onClose }) {
  const root = $('#modal-root');
  const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); onClose?.(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: 'overlay', onmousedown: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: `modal ${wide ? 'wide' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('header', {}, h('h3', {}, title), h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Закрыть', onclick: close }, ic('x'))),
      h('div', { class: 'modal-body' }, body),
      actions.length ? h('footer', {}, actions) : null));
  root.append(overlay);
  document.addEventListener('keydown', esc);
  setTimeout(() => $('input:not([type=hidden]), textarea, select', overlay)?.focus(), 30);
  return { close, el: overlay };
}
export const confirmBox = (text, yes = 'Удалить') => new Promise((resolve) => {
  const m = modal({ title: 'Подтвердите действие', body: h('p', {}, text), onClose: () => resolve(false), actions: [
    h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); m.close(); } }, 'Отмена'),
    h('button', { class: 'btn danger', type: 'button', onclick: () => { resolve(true); m.close(); } }, yes),
  ] });
});

/** Подбор картинки: сжимаем на клиенте (canvas), грузим на сервер, получаем URL. */
export function pickImage(maxPx = 1400) {
  return new Promise((resolve, reject) => {
    const inp = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return resolve(null);
      try {
        const bmp = await createImageBitmap(f);
        const k = Math.min(1, maxPx / Math.max(bmp.width, bmp.height));
        const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        const { url } = await api('/api/admin/upload', { method: 'POST', body: { data: c.toDataURL('image/jpeg', 0.86) } });
        resolve(url);
      } catch (e) { reject(e); }
    });
    inp.click();
  });
}

let actx;
export function beep() {
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime;
    o.type = 'sine'; o.frequency.setValueAtTime(880, t); o.frequency.setValueAtTime(1175, t + 0.12);
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.12, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.55);
  } catch { /* звук необязателен */ }
}
export const debounce = (fn, ms = 300) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
