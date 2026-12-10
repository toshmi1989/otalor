// Личный кабинет пациента — Telegram Mini App. Личность подтверждает Telegram (initData, подпись проверяет сервер).
import { formatDate } from '/js/datefmt.js';

const tg = window.Telegram?.WebApp;
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------------- тексты ---------------- */
const I18N = {
  ru: {
    doctors: 'Врачи', book: 'Запись', my: 'Мои записи', chat: 'Чат', profile: 'Профиль',
    chatTitle: 'Чат с клиникой', chatEmpty: 'Напишите вопрос — ответим здесь и в чате с ботом.', chatPh: 'Сообщение в клинику', chatSend: 'Отправить', chatUrgent: (ph) => `Это не экстренная связь. При затруднении дыхания или сильном кровотечении звоните 103. Клиника: ${ph}`,
    chatLocked: 'Писать в клинику можно после записи на приём или подтверждения номера телефона.', verifyShort: 'Подтвердить номер',
    docsTitle: 'Наши специалисты', bookNow: 'Записаться', more: 'Подробнее', less: 'Свернуть', exp: (n) => `Стаж ${n} лет`, anyDoc: 'Любой свободный', noService: 'Консультация',
    bookTitle: 'Запись на приём', stService: 'Услуга', stDoctor: 'Врач', stDate: 'Дата и время', stContacts: 'Ваши данные', stComment: 'Комментарий (необязательно)',
    name: 'Имя', phone: 'Телефон', loading: 'Загрузка…', noSlots: 'На этот день свободного времени нет — выберите другую дату.', pickTime: 'Выберите время', confirmBook: (d, tm) => `Записаться · ${d}, ${tm}`,
    booked: 'Вы записаны!', bookedText: 'Клиника подтвердит запись. Напомню о приёме в этом чате.', toMy: 'Мои записи', bookMore: 'Записаться ещё',
    upcoming: 'Предстоящие', history: 'История', noUpcoming: 'Активных записей нет', noUpcomingText: 'Выберите врача и удобное время — это займёт минуту.',
    move: 'Перенести', cancel: 'Отменить', moveTitle: 'Перенос записи', moveNote: 'После переноса клиника подтвердит запись заново.', moveDo: 'Перенести сюда', close: 'Закрыть',
    cancelAsk: 'Отменить эту запись?', cancelled: 'Запись отменена', moved: 'Запись перенесена',
    status: { new: 'Ждёт подтверждения', confirmed: 'Подтверждена', done: 'Приём состоялся', cancelled: 'Отменена', noshow: 'Не пришли' },
    withDoc: 'Врач', service: 'Услуга',
    profTitle: 'Профиль', language: 'Язык', save: 'Сохранить', saved: 'Сохранено', phoneVerified: 'Номер подтверждён', phoneUnverified: 'Номер не подтверждён',
    verify: 'Подтвердить номер в чате', verifyHint: 'Так вы увидите записи, сделанные на сайте по этому номеру, и сможете писать в клинику из Telegram.',
    contacts: 'Контакты клиники', call: 'Позвонить', map: 'Открыть на карте', privacy: 'Данные используются только для записи на приём и напоминаний.',
    openInTg: 'Откройте кабинет из чата с ботом: кнопка «Запись/Yozilish» слева от поля ввода или команда /book', openBot: 'Открыть бота', authFail: 'Не удалось войти. Закройте окно и откройте кабинет заново из чата с ботом.',
    offline: 'Нет связи с сервером. Проверьте интернет и попробуйте снова.', retry: 'Повторить',
    err: {
      bad_name: 'Укажите имя (не короче 2 букв).', bad_phone: 'Проверьте номер телефона.', phone_required: 'Укажите телефон — по нему клиника свяжется с вами.', slot_taken: 'Это время уже заняли. Выберите другое.',
      bad_slot: 'Это время недоступно. Выберите другое.', duplicate: 'Вы уже записаны на это время.', too_many_active: 'Одновременно можно иметь не больше 3 активных записей. Отмените ненужную или позвоните в клинику.',
      not_changeable: 'Эту запись уже нельзя изменить.', same_slot: 'Выберите другое время.', too_many_requests: 'Слишком много действий. Подождите немного.', not_found: 'Запись не найдена.',
      too_long: 'Сообщение слишком длинное — до 2000 знаков.', bad_message: 'Напишите сообщение.', chat_locked: 'Сначала запишитесь на приём или подтвердите номер телефона.',
      bad_staff: 'Врач недоступен.', bad_service: 'Услуга недоступна.', unauthorized: 'Сессия истекла. Откройте кабинет заново.', server_error: 'Что-то пошло не так. Попробуйте ещё раз.',
    },
    dow: ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'], periods: ['Ночь', 'Утро', 'День', 'Вечер'],
  },
  uz: {
    doctors: 'Shifokorlar', book: 'Yozilish', my: 'Yozilishlarim', chat: 'Chat', profile: 'Profil',
    chatTitle: 'Klinika bilan chat', chatEmpty: 'Savolingizni yozing — shu yerda va bot chatida javob beramiz.', chatPh: 'Klinikaga xabar', chatSend: 'Yuborish', chatUrgent: (ph) => `Bu shoshilinch aloqa emas. Nafas olish qiyinlashsa yoki qattiq qon ketsa, 103 ga qo‘ng‘iroq qiling. Klinika: ${ph}`,
    chatLocked: 'Klinikaga qabulga yozilgach yoki telefon raqamini tasdiqlagach yozish mumkin.', verifyShort: 'Raqamni tasdiqlash',
    docsTitle: 'Mutaxassislarimiz', bookNow: 'Yozilish', more: 'Batafsil', less: 'Yig‘ish', exp: (n) => `Tajriba ${n} yil`, anyDoc: 'Istalgan bo‘sh shifokor', noService: 'Konsultatsiya',
    bookTitle: 'Qabulga yozilish', stService: 'Xizmat', stDoctor: 'Shifokor', stDate: 'Sana va vaqt', stContacts: 'Ma’lumotlaringiz', stComment: 'Izoh (ixtiyoriy)',
    name: 'Ism', phone: 'Telefon', loading: 'Yuklanmoqda…', noSlots: 'Bu kunga bo‘sh vaqt yo‘q — boshqa sanani tanlang.', pickTime: 'Vaqtni tanlang', confirmBook: (d, tm) => `Yozilish · ${d}, ${tm}`,
    booked: 'Siz yozildingiz!', bookedText: 'Klinika yozilishni tasdiqlaydi. Qabul haqida shu chatda eslataman.', toMy: 'Yozilishlarim', bookMore: 'Yana yozilish',
    upcoming: 'Kelgusi', history: 'Tarix', noUpcoming: 'Faol yozilishlar yo‘q', noUpcomingText: 'Shifokor va qulay vaqtni tanlang — bir daqiqa vaqt oladi.',
    move: 'Ko‘chirish', cancel: 'Bekor qilish', moveTitle: 'Yozilishni ko‘chirish', moveNote: 'Ko‘chirgandan so‘ng klinika yozilishni qayta tasdiqlaydi.', moveDo: 'Shu vaqtga ko‘chirish', close: 'Yopish',
    cancelAsk: 'Bu yozilishni bekor qilamizmi?', cancelled: 'Yozilish bekor qilindi', moved: 'Yozilish ko‘chirildi',
    status: { new: 'Tasdiq kutilmoqda', confirmed: 'Tasdiqlangan', done: 'Qabul bo‘lib o‘tdi', cancelled: 'Bekor qilingan', noshow: 'Kelmadi' },
    withDoc: 'Shifokor', service: 'Xizmat',
    profTitle: 'Profil', language: 'Til', save: 'Saqlash', saved: 'Saqlandi', phoneVerified: 'Raqam tasdiqlangan', phoneUnverified: 'Raqam tasdiqlanmagan',
    verify: 'Raqamni chatda tasdiqlash', verifyHint: 'Shunda shu raqam bilan saytda qilingan yozilishlaringizni ko‘rasiz va Telegramdan klinikaga yoza olasiz.',
    contacts: 'Klinika aloqa ma’lumotlari', call: 'Qo‘ng‘iroq qilish', map: 'Xaritada ochish', privacy: 'Ma’lumotlar faqat qabulga yozilish va eslatmalar uchun ishlatiladi.',
    openInTg: 'Kabinetni bot chatidan oching: xabar yozish maydonining chap tomonidagi «Запись/Yozilish» tugmasi yoki /book buyrug‘i', openBot: 'Botni ochish', authFail: 'Kirib bo‘lmadi. Oynani yopib, kabinetni bot chatidan qayta oching.',
    offline: 'Server bilan aloqa yo‘q. Internetni tekshirib, qayta urinib ko‘ring.', retry: 'Qayta urinish',
    err: {
      bad_name: 'Ismni kiriting (kamida 2 harf).', bad_phone: 'Telefon raqamini tekshiring.', phone_required: 'Telefonni kiriting — klinika siz bilan shu raqam orqali bog‘lanadi.', slot_taken: 'Bu vaqt band bo‘lib qoldi. Boshqasini tanlang.',
      bad_slot: 'Bu vaqt mavjud emas. Boshqasini tanlang.', duplicate: 'Siz bu vaqtga allaqachon yozilgansiz.', too_many_active: 'Bir vaqtning o‘zida 3 tadan ortiq faol yozilish bo‘lishi mumkin emas. Keraksizini bekor qiling yoki klinikaga qo‘ng‘iroq qiling.',
      not_changeable: 'Bu yozilishni endi o‘zgartirib bo‘lmaydi.', same_slot: 'Boshqa vaqtni tanlang.', too_many_requests: 'Juda ko‘p harakat. Biroz kuting.', not_found: 'Yozilish topilmadi.',
      too_long: 'Xabar juda uzun — 2000 belgigacha.', bad_message: 'Xabar yozing.', chat_locked: 'Avval qabulga yoziling yoki telefon raqamini tasdiqlang.',
      bad_staff: 'Shifokor mavjud emas.', bad_service: 'Xizmat mavjud emas.', unauthorized: 'Sessiya tugadi. Kabinetni qayta oching.', server_error: 'Nimadir xato ketdi. Qayta urinib ko‘ring.',
    },
    dow: ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'], periods: ['Tun', 'Ertalab', 'Kunduz', 'Kechqurun'],
  },
};
let lang = 'ru';
const t = (k, ...a) => { const v = I18N[lang][k] ?? I18N.ru[k]; return typeof v === 'function' ? v(...a) : v; };
const errText = (code) => I18N[lang].err[code] || I18N.ru.err[code] || t('err').server_error;
const pick = (o, k) => (lang === 'uz' && o[`${k}_uz`]) || o[`${k}_ru`] || '';

/* ---------------- состояние ---------------- */
const params = new URLSearchParams(location.search);
const S = {
  tab: ['doctors', 'book', 'my', 'chat', 'profile'].includes(params.get('tab')) ? params.get('tab') : 'doctors',
  pub: null, me: null, appts: [], chatStaff: 0, chat: { messages: [], locked: false, loaded: false, sending: false }, token: '', bio: new Set(), move: null, authError: '',
  book: { service: '', staff: '', date: '', time: '', comment: '', name: null, phone: null, slots: null, busy: false, done: null },
};
const today = () => S.pub.today;
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
const fmtDay = (d) => formatDate(d + 'T00:00:00Z', lang, { weekday: true, tz: 'UTC' });
const fmtShort = (d) => formatDate(d + 'T00:00:00Z', lang, { tz: 'UTC' });

/* ---------------- Telegram и сеть ---------------- */
function readInitData() {
  let v = tg?.initData || new URLSearchParams(location.hash.slice(1)).get('tgWebAppData') || '';
  try { if (v) sessionStorage.setItem('tg_init', v); else v = sessionStorage.getItem('tg_init') || ''; } catch { /* приватный режим */ }
  return v;
}
const buzz = (kind) => { try { tg?.HapticFeedback?.notificationOccurred(kind); } catch { /* старые клиенты */ } };
const askConfirm = (text) => new Promise((resolve) => {
  if (tg?.showConfirm) { try { tg.showConfirm(text, resolve); return; } catch { /* версия <6.2 */ } }
  resolve(window.confirm(text));
});
const openLink = (url) => { try { tg?.openLink ? tg.openLink(url) : window.open(url, '_blank', 'noopener'); } catch { window.open(url, '_blank', 'noopener'); } };
const openTgLink = (url) => { try { tg?.openTelegramLink ? tg.openTelegramLink(url) : window.open(url, '_blank', 'noopener'); } catch { window.open(url, '_blank', 'noopener'); } };

let toastTimer;
function toast(msg, bad = false) {
  const el = $('#toast');
  el.textContent = msg; el.className = `toast${bad ? ' err' : ''}`; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 3800);
}

async function raw(path, { method = 'GET', body, auth = true } = {}) {
  const res = await fetch(path, {
    method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(auth && S.token ? { Authorization: `Bearer ${S.token}` } : {}) }, body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'server_error'), { status: res.status, code: data.error || 'server_error' });
  return data;
}
async function login() {
  const data = await raw('/api/app/auth', { method: 'POST', body: { init_data: readInitData() }, auth: false });
  S.token = data.token; S.me = data.patient; lang = S.me.lang === 'uz' ? 'uz' : 'ru';
}
async function api(path, opts) {
  try { return await raw(path, opts); } catch (e) {
    if (e.status === 401 && e.code === 'unauthorized') { await login(); return raw(path, opts); } // токен истёк — тихо входим заново
    throw e;
  }
}
async function loadMe() {
  const d = await api('/api/app/me');
  S.me = d.patient; S.appts = d.appointments; S.chatStaff = d.chat?.last_staff || 0; lang = S.me.lang === 'uz' ? 'uz' : 'ru';
}

/* ---------------- разметка ---------------- */
const ICONS = {
  doctors: '<path d="M8 3v5a4 4 0 0 0 8 0V3"/><path d="M12 12v3a5 5 0 0 0 10 0v-1"/><circle cx="22" cy="12" r="2"/>',
  book: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18M12 13v5M9.5 15.5h5"/>',
  my: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  chat: '<path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1z"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>',
};
function renderNav() {
  const upcoming = S.appts.filter((a) => a.can_change).length;
  const unread = S.tab !== 'chat' && S.chatStaff > +(localStorage.getItem('chat_seen') || 0);
  $('#nav').innerHTML = ['doctors', 'book', 'my', 'chat', 'profile'].map((k) =>
    `<button type="button" data-tab="${k}" ${S.tab === k ? 'aria-current="page"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>${esc(t(k))}${k === 'my' && upcoming ? `<i aria-label="${upcoming}">${upcoming}</i>` : ''}${k === 'chat' && unread ? '<i class="dot" aria-label="new"></i>' : ''}</button>`).join('');
}
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase();

function doctorsHtml() {
  const staff = S.pub.staff;
  if (!staff.length) return `<h1 class="h">${esc(t('docsTitle'))}</h1><p class="empty">—</p>`;
  return `<h1 class="h">${esc(t('docsTitle'))}</h1>` + staff.map((d) => {
    const open = S.bio.has(d.id), bio = pick(d, 'bio');
    return `<article class="card"><div class="doc"><div class="ava">${d.photo ? `<img src="${esc(d.photo)}" alt="" loading="lazy">` : esc(initials(pick(d, 'name')))}</div>
      <div class="grow"><h3>${esc(pick(d, 'name'))}</h3><p>${esc(pick(d, 'position'))}</p>${d.experience ? `<span class="tag">${esc(t('exp', d.experience))}</span>` : ''}</div></div>
      ${bio ? `<p class="bio" ${open ? '' : 'style="display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden"'}>${esc(bio)}</p>` : ''}
      <div class="btns" style="margin-top:12px">${bio ? `<button type="button" class="btn ghost small" data-act="bio" data-id="${d.id}">${esc(open ? t('less') : t('more'))}</button>` : ''}<button type="button" class="btn small" data-act="book-doc" data-id="${d.id}">${esc(t('bookNow'))}</button></div></article>`;
  }).join('');
}

function dateStrip(selected, attr) {
  const work = String(S.pub.settings.work_days).split(',').map(Number);
  let h = '';
  for (let i = 0; i < 14; i++) {
    const d = addDays(today(), i), w = dow(d);
    h += `<button type="button" ${attr}="${d}" aria-pressed="${d === selected}" ${work.includes(w) ? '' : 'disabled'}><small>${esc(I18N[lang].dow[w])}</small><b>${+d.slice(8)}</b></button>`;
  }
  return `<div class="dates" role="group">${h}</div>`;
}
function slotsHtml(slots, selected, attr) {
  if (slots === null) return `<p class="muted small">${esc(t('pickTime'))}</p>`;
  if (slots === 'loading') return `<p class="muted small">${esc(t('loading'))}</p>`;
  if (!slots.some((s) => s.free)) return `<p class="muted small">${esc(t('noSlots'))}</p>`;
  const btn = (s) => `<button type="button" ${attr}="${s.time}" aria-pressed="${s.time === selected}" ${s.free ? '' : 'disabled'}>${s.time}</button>`;
  if (slots.length <= 16) return `<div class="slots">${slots.map(btn).join('')}</div>`;
  // круглосуточная клиника: 48 окон в день — группируем по времени суток
  return [0, 1, 2, 3].map((i) => {
    const part = slots.filter((s) => Math.floor(+s.time.slice(0, 2) / 6) === i && s.free);
    return part.length ? `<p class="per">${esc(I18N[lang].periods[i])}</p><div class="slots">${part.map(btn).join('')}</div>` : '';
  }).join('');
}
const phoneMask = (value) => {
  let d = String(value).replace(/\D/g, '');
  if (d.startsWith('998')) d = d.slice(3);
  d = d.slice(0, 9);
  const p = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean);
  return d ? `+998 ${p[0] || ''}${p[1] ? ' ' + p[1] : ''}${p[2] ? '-' + p[2] : ''}${p[3] ? '-' + p[3] : ''}` : '';
};

function bookHtml() {
  const b = S.book;
  if (b.done) {
    const a = b.done;
    return `<div class="card success"><div class="big">✓</div><h1 class="h" style="margin:0 0 6px">${esc(t('booked'))}</h1><p class="when">${esc(fmtDay(a.date))}, ${esc(a.time)}</p>
      <p class="kv">${esc([pick({ x_ru: a.staff_name_ru, x_uz: a.staff_name_uz }, 'x'), pick({ x_ru: a.service_name_ru, x_uz: a.service_name_uz }, 'x')].filter(Boolean).join(' · '))}</p>
      <p class="muted" style="margin:12px 0 16px">${esc(t('bookedText'))}</p><div class="btns"><button type="button" class="btn" data-tab="my">${esc(t('toMy'))}</button><button type="button" class="btn ghost" data-act="book-again">${esc(t('bookMore'))}</button></div></div>`;
  }
  const name = b.name ?? S.me.name ?? '', phone = b.phone ?? phoneMask(S.me.phone || '');
  const svc = S.pub.services;
  return `<h1 class="h">${esc(t('bookTitle'))}</h1>
  <div class="sec">${esc(t('stService'))}</div>
  <div class="chips" role="group"><button type="button" class="chip" data-svc="" aria-pressed="${b.service === ''}">${esc(t('noService'))}</button>${svc.map((s) => `<button type="button" class="chip" data-svc="${s.id}" aria-pressed="${b.service === String(s.id)}">${esc(pick(s, 'name'))}</button>`).join('')}</div>
  <div class="sec">${esc(t('stDoctor'))}</div>
  <div class="chips" role="group"><button type="button" class="chip" data-doc="" aria-pressed="${b.staff === ''}">${esc(t('anyDoc'))}</button>${S.pub.staff.map((s) => `<button type="button" class="chip" data-doc="${s.id}" aria-pressed="${b.staff === String(s.id)}">${esc(pick(s, 'name'))}</button>`).join('')}</div>
  <div class="sec">${esc(t('stDate'))}</div>
  ${dateStrip(b.date, 'data-date')}
  <div id="slots">${slotsHtml(b.slots, b.time, 'data-time')}</div>
  <div class="sec">${esc(t('stContacts'))}</div>
  <div class="card stack"><div><label class="f" for="bName">${esc(t('name'))}</label><input id="bName" class="in" autocomplete="name" maxlength="80" value="${esc(name)}"></div>
  <div><label class="f" for="bPhone">${esc(t('phone'))}</label><input id="bPhone" class="in" type="tel" inputmode="tel" autocomplete="tel" placeholder="+998 90 123-45-67" value="${esc(phone)}"></div>
  <div><label class="f" for="bComment">${esc(t('stComment'))}</label><textarea id="bComment" class="in" maxlength="500">${esc(b.comment)}</textarea></div></div>
  <button type="button" class="btn" data-act="submit-book" ${b.time && !b.busy ? '' : 'disabled'}>${esc(b.time ? t('confirmBook', fmtShort(b.date), b.time) : t('pickTime'))}</button>`;
}

function apptCard(a) {
  const doc = pick({ x_ru: a.staff_name_ru, x_uz: a.staff_name_uz }, 'x'), svc = pick({ x_ru: a.service_name_ru, x_uz: a.service_name_uz }, 'x');
  return `<article class="card"><div class="row"><div class="grow"><p class="when">${esc(fmtDay(a.date))}, ${esc(a.time)}</p></div><span class="st ${esc(a.status)}">${esc(t('status')[a.status] || a.status)}</span></div>
    ${doc ? `<p class="kv">${esc(t('withDoc'))}: ${esc(doc)}</p>` : ''}${svc ? `<p class="kv">${esc(t('service'))}: ${esc(svc)}</p>` : ''}
    ${a.can_change ? `<div class="btns" style="margin-top:12px"><button type="button" class="btn ghost small" data-act="move" data-id="${a.id}">${esc(t('move'))}</button><button type="button" class="btn danger small" data-act="cancel" data-id="${a.id}">${esc(t('cancel'))}</button></div>` : ''}</article>`;
}
function myHtml() {
  const up = S.appts.filter((a) => a.can_change).reverse(), past = S.appts.filter((a) => !a.can_change);
  return `<h1 class="h">${esc(t('my'))}</h1>` + (up.length ? `<div class="sec" style="margin-top:0">${esc(t('upcoming'))}</div>${up.map(apptCard).join('')}`
    : `<div class="card empty"><b>${esc(t('noUpcoming'))}</b><p class="small" style="margin-top:4px">${esc(t('noUpcomingText'))}</p><button type="button" class="btn" data-tab="book">${esc(t('bookNow'))}</button></div>`)
    + (past.length ? `<div class="sec">${esc(t('history'))}</div>${past.slice(0, 20).map(apptCard).join('')}` : '');
}

function profileHtml() {
  const m = S.me, s = S.pub.settings, addr = (lang === 'uz' && s.address_uz) || s.address_ru;
  return `<h1 class="h">${esc(t('profTitle'))}</h1>
  <div class="card stack"><div><label class="f" for="pName">${esc(t('name'))}</label><input id="pName" class="in" autocomplete="name" maxlength="80" value="${esc(m.name)}"></div>
  <div><label class="f" for="pPhone">${esc(t('phone'))}</label><input id="pPhone" class="in" type="tel" inputmode="tel" autocomplete="tel" placeholder="+998 90 123-45-67" value="${esc(phoneMask(m.phone || ''))}">
  ${m.phone ? `<p class="small" style="margin-top:6px">${m.phone_verified ? `<span class="ok-badge">✓ ${esc(t('phoneVerified'))}</span>` : `<span class="muted">${esc(t('phoneUnverified'))}</span>`}</p>` : ''}</div>
  <div><span class="f">${esc(t('language'))}</span><div class="seg" role="group"><button type="button" data-lang="ru" aria-pressed="${lang === 'ru'}">Русский</button><button type="button" data-lang="uz" aria-pressed="${lang === 'uz'}">O‘zbekcha</button></div></div>
  <button type="button" class="btn" data-act="save-profile">${esc(t('save'))}</button></div>
  ${m.phone_verified ? '' : `<div class="card"><p class="small muted">${esc(t('verifyHint'))}</p><button type="button" class="btn ghost small" style="margin-top:10px" data-act="verify">${esc(t('verify'))}</button></div>`}
  <div class="sec">${esc(t('contacts'))}</div>
  <div class="card stack">${addr ? `<p>${esc(addr)}</p>` : ''}<div class="btns">${s.phone ? `<a class="btn ghost small" href="tel:${esc(String(s.phone).replace(/[^\d+]/g, ''))}">${esc(t('call'))}</a>` : ''}${s.map_url ? `<button type="button" class="btn ghost small" data-link="${esc(s.map_url)}">${esc(t('map'))}</button>` : ''}</div></div>
  <p class="small muted center" style="margin-top:14px">${esc(t('privacy'))}</p>`;
}

function render() {
  document.documentElement.lang = lang;
  renderNav();
  const view = $('#view');
  if (S.authError) { view.innerHTML = `<div class="card empty"><p>${esc(S.authError)}</p>${S.botLink ? `<button type="button" class="btn" data-link-tg="${esc(S.botLink)}">${esc(t('openBot'))}</button>` : ''}</div>`; $('#nav').innerHTML = ''; return; }
  view.innerHTML = { doctors: doctorsHtml, book: bookHtml, my: myHtml, chat: chatHtml, profile: profileHtml }[S.tab]();
  if (S.tab === 'chat') startChat(); else stopChat();
}


/* ---------------- чат с клиникой ---------------- */
const hhmm = (iso) => new Date(iso).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tashkent' });
const bubble = (m) => `<div class="b ${m.sender === 'patient' ? 'me' : 'cl'}"><p>${esc(m.body)}</p><time>${esc(hhmm(m.created_at))}</time></div>`;
function chatHtml() {
  const c = S.chat;
  if (c.locked) return `<h1 class="h">${esc(t('chatTitle'))}</h1><div class="card empty"><p>${esc(t('chatLocked'))}</p><div class="btns" style="margin-top:14px"><button type="button" class="btn" data-tab="book">${esc(t('bookNow'))}</button><button type="button" class="btn ghost" data-act="verify">${esc(t('verifyShort'))}</button></div></div>`;
  return `<h1 class="h">${esc(t('chatTitle'))}</h1><div id="msgs" class="msgs" aria-live="polite">${c.loaded ? (c.messages.length ? c.messages.map(bubble).join('') : `<p class="muted center small pad">${esc(t('chatEmpty'))}</p>`) : `<p class="muted center small pad">${esc(t('loading'))}</p>`}</div>
  <p class="small muted" style="margin:8px 2px">${esc(t('chatUrgent', S.pub.settings.phone || ''))}</p>
  <div class="composer"><textarea id="cMsg" class="in" rows="1" maxlength="2000" placeholder="${esc(t('chatPh'))}" aria-label="${esc(t('chatPh'))}"></textarea><button type="button" class="send" data-act="send-chat" aria-label="${esc(t('chatSend'))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12l16-8-6 16-3-7z"/></svg></button></div>`;
}
const lastId = () => S.chat.messages.reduce((m, x) => Math.max(m, x.id), 0);
function paintChat(stick) {
  const box = $('#msgs'); if (!box) return;
  const near = stick || box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.innerHTML = S.chat.messages.length ? S.chat.messages.map(bubble).join('') : `<p class="muted center small pad">${esc(t('chatEmpty'))}</p>`;
  if (near) scrollTo(0, document.body.scrollHeight);
}
async function loadChat() {
  try {
    const d = await api(`/api/app/chat?after=${S.chat.loaded ? lastId() : 0}`);
    const wasLocked = S.chat.locked;
    S.chat.locked = d.locked;
    const had = S.chat.messages.length;
    S.chat.messages = S.chat.loaded ? [...S.chat.messages, ...d.messages.filter((m) => !S.chat.messages.some((x) => x.id === m.id))] : d.messages;
    const first = !S.chat.loaded; S.chat.loaded = true;
    const staffMax = S.chat.messages.reduce((m, x) => (x.sender === 'staff' ? Math.max(m, x.id) : m), 0);
    if (staffMax) { try { localStorage.setItem('chat_seen', String(staffMax)); } catch { /* приватный режим */ } }
    if (S.tab !== 'chat') return;
    if (wasLocked !== S.chat.locked) return render();
    if (first || S.chat.messages.length !== had) paintChat(first);
  } catch { /* повторим на следующем опросе */ }
}
let chatTimer = null;
function startChat() {
  if (!S.chat.loaded || S.chat.locked) loadChat(); else paintChat(true);
  if (!chatTimer) chatTimer = setInterval(() => { if (document.visibilityState === 'visible') loadChat(); }, 6000);
}
function stopChat() { clearInterval(chatTimer); chatTimer = null; }
async function sendChat() {
  const box = $('#cMsg'), body = box.value.trim();
  if (!body || S.chat.sending) return;
  S.chat.sending = true;
  try {
    const m = await api('/api/app/chat', { method: 'POST', body: { body } });
    box.value = ''; box.style.height = '';
    S.chat.messages.push(m); S.chat.loaded = true; paintChat(true); buzz('success');
  } catch (e) { buzz('error'); toast(errText(e.code), true); if (e.code === 'chat_locked') { S.chat.locked = true; render(); } }
  S.chat.sending = false;
}

/* ---------------- действия ---------------- */
async function loadSlots(date, staff, into) {
  const key = `${date}|${staff}`;
  into.slots = 'loading'; into.key = key;
  paintSlots();
  try {
    const slots = await raw(`/api/slots?date=${date}${staff ? `&staff=${staff}` : ''}`, { auth: false });
    if (into.key !== key) return;
    into.slots = slots;
  } catch { into.slots = []; }
  paintSlots();
}
function paintSlots() {
  const m = S.move;
  if (m) { const el = $('#mSlots'); if (el) el.innerHTML = slotsHtml(m.slots, m.time, 'data-mtime'); const go = $('#mGo'); if (go) go.disabled = !m.time; return; }
  const el = $('#slots'); if (el) el.innerHTML = slotsHtml(S.book.slots, S.book.time, 'data-time');
  const sub = $('[data-act="submit-book"]');
  if (sub) { sub.disabled = !S.book.time || S.book.busy; sub.textContent = S.book.time ? t('confirmBook', fmtShort(S.book.date), S.book.time) : t('pickTime'); }
}
function showSheet(html) { const s = $('#sheet'); s.innerHTML = `<div role="dialog" aria-modal="true">${html}</div>`; s.hidden = false; }
function closeSheet() { $('#sheet').hidden = true; S.move = null; }

async function submitBook() {
  const b = S.book;
  const name = ($('#bName')?.value ?? b.name ?? '').trim(), phone = ($('#bPhone')?.value ?? b.phone ?? '').trim();
  b.comment = $('#bComment')?.value ?? b.comment;
  if (name.length < 2) { $('#bName')?.classList.add('bad'); return toast(errText('bad_name'), true); }
  if (phone.replace(/\D/g, '').length < 9) { $('#bPhone')?.classList.add('bad'); return toast(errText('bad_phone'), true); }
  b.busy = true; paintSlots();
  try {
    if (name !== S.me.name || phone !== phoneMask(S.me.phone || '')) S.me = (await api('/api/app/me', { method: 'PUT', body: { name, phone } })).patient;
    b.done = await api('/api/app/appointments', { method: 'POST', body: { staff_id: b.staff || null, service_id: b.service || null, date: b.date, time: b.time, comment: b.comment } });
    buzz('success');
    await loadMe().catch(() => {});
    Object.assign(b, { service: '', staff: '', date: '', time: '', comment: '', slots: null });
  } catch (e) {
    buzz('error'); toast(errText(e.code), true);
    if (e.code === 'slot_taken' || e.code === 'bad_slot') { b.time = ''; loadSlots(b.date, b.staff, b); }
  } finally { b.busy = false; }
  render();
}

async function doCancel(id) {
  if (!(await askConfirm(t('cancelAsk')))) return;
  try { await api(`/api/app/appointments/${id}/cancel`, { method: 'POST', body: {} }); buzz('success'); toast(t('cancelled')); await loadMe(); } catch (e) { buzz('error'); toast(errText(e.code), true); }
  render();
}
function openMove(id) {
  const a = S.appts.find((x) => x.id === +id); if (!a) return;
  S.move = { id: a.id, staff: a.staff_id ? String(a.staff_id) : '', date: '', time: '', slots: null, key: '' };
  showSheet(`<h2 class="h" style="margin-top:0">${esc(t('moveTitle'))}</h2><p class="muted small" style="margin-bottom:10px">${esc(fmtDay(a.date))}, ${esc(a.time)} — ${esc(t('moveNote'))}</p>${dateStrip('', 'data-mdate')}<div id="mSlots" style="margin:10px 0">${slotsHtml(null, '', 'data-mtime')}</div>
    <div class="btns"><button type="button" class="btn ghost" data-act="close-sheet">${esc(t('close'))}</button><button type="button" id="mGo" class="btn" data-act="do-move" disabled>${esc(t('moveDo'))}</button></div>`);
}
async function doMove() {
  const m = S.move; if (!m?.time) return;
  try { await api(`/api/app/appointments/${m.id}/move`, { method: 'POST', body: { date: m.date, time: m.time } }); buzz('success'); closeSheet(); toast(t('moved')); await loadMe(); render(); }
  catch (e) { buzz('error'); toast(errText(e.code), true); if (e.code === 'slot_taken') { m.time = ''; loadSlots(m.date, m.staff, m); } }
}
async function saveProfile() {
  const name = $('#pName').value.trim(), phone = $('#pPhone').value.trim();
  try { S.me = (await api('/api/app/me', { method: 'PUT', body: { name, phone, lang } })).patient; buzz('success'); toast(t('saved')); await loadMe(); } catch (e) { buzz('error'); toast(errText(e.code), true); }
  render();
}
async function setLang(l) {
  if (l === lang) return;
  lang = l; render();
  try { S.me = (await api('/api/app/me', { method: 'PUT', body: { lang: l } })).patient; } catch { /* язык применится локально */ }
}
const botUrl = (start) => `https://t.me/${S.pub.settings.bot_username}${start ? `?start=${start}` : ''}`;

/* ---------------- события ---------------- */
document.addEventListener('click', async (e) => {
  const el = e.target.closest('button, a');
  if (!el) return;
  const d = el.dataset;
  if (d.tab) { S.tab = d.tab; if (S.tab === 'book' && S.book.done) S.book.done = null; render(); scrollTo(0, 0); return; }
  if (d.link) return openLink(d.link);
  if (d.linkTg) return openTgLink(d.linkTg);
  if (d.lang) return setLang(d.lang);
  if (d.svc !== undefined) { S.book.service = d.svc; return render(); }
  if (d.doc !== undefined) { S.book.staff = d.doc; S.book.time = ''; if (S.book.date) loadSlots(S.book.date, S.book.staff, S.book); return render(); }
  if (d.date) { Object.assign(S.book, { date: d.date, time: '' }); document.querySelectorAll('[data-date]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.date === d.date))); return loadSlots(d.date, S.book.staff, S.book); }
  if (d.time) { S.book.time = d.time; return paintSlots(); }
  if (d.mdate) { Object.assign(S.move, { date: d.mdate, time: '' }); document.querySelectorAll('[data-mdate]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mdate === d.mdate))); return loadSlots(d.mdate, S.move.staff, S.move); }
  if (d.mtime) { S.move.time = d.mtime; return paintSlots(); }
  switch (d.act) {
    case 'bio': S.bio.has(+d.id) ? S.bio.delete(+d.id) : S.bio.add(+d.id); return render();
    case 'book-doc': Object.assign(S.book, { staff: String(d.id), time: '', done: null }); S.tab = 'book'; if (S.book.date) loadSlots(S.book.date, S.book.staff, S.book); render(); return scrollTo(0, 0);
    case 'book-again': S.book.done = null; return render();
    case 'submit-book': return submitBook();
    case 'cancel': return doCancel(d.id);
    case 'move': return openMove(d.id);
    case 'do-move': return doMove();
    case 'close-sheet': return closeSheet();
    case 'save-profile': return saveProfile();
    case 'verify': return openTgLink(botUrl('phone'));
    case 'send-chat': return sendChat();
    default:
  }
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 'bName') S.book.name = el.value;
  if (el.id === 'bComment') S.book.comment = el.value;
  if (el.id === 'cMsg') { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 120) + 'px'; }
  if (el.type === 'tel') { el.value = phoneMask(el.value); if (el.id === 'bPhone') S.book.phone = el.value; }
  el.classList.remove('bad');
});
document.addEventListener('focusin', (e) => { if (e.target.type === 'tel' && !e.target.value) e.target.value = '+998 '; if (e.target.id === 'cMsg') document.body.classList.add('typing'); });
document.addEventListener('focusout', (e) => { if (e.target.id === 'cMsg') document.body.classList.remove('typing'); if (e.target.type === 'tel' && e.target.value.trim() === '+998') e.target.value = ''; });
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
// вернулись из чата с ботом (подтвердили номер) — обновляем профиль и записи
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && S.me && !S.authError) loadMe().then(() => { if (!S.move && S.tab !== 'book') render(); }).catch(() => {}); });

/* ---------------- запуск ---------------- */
async function boot() {
  try { tg?.ready(); tg?.expand(); tg?.setHeaderColor?.('#080c36'); } catch { /* не критично */ }
  document.documentElement.dataset.scheme = tg?.colorScheme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  tg?.onEvent?.('themeChanged', () => { document.documentElement.dataset.scheme = tg.colorScheme; });
  const tgLang = tg?.initDataUnsafe?.user?.language_code;
  lang = tgLang === 'uz' ? 'uz' : 'ru';
  try { S.pub = await raw('/api/public', { auth: false }); } catch { S.authError = t('offline'); return render(); }
  if (S.pub.settings.bot_username) S.botLink = botUrl('');
  const init = readInitData();
  if (!init) { S.authError = t('openInTg'); return render(); }
  try { await login(); await loadMe(); } catch (e) { S.authError = e.status ? t('authFail') : t('offline'); return render(); }
  render();
}
setInterval(() => { if (document.visibilityState === 'visible' && S.me && !S.authError && S.tab !== 'chat') loadMe().then(renderNav).catch(() => {}); }, 30000);
boot();
