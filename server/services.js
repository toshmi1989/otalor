// Бизнес-логика. Её используют и HTTP-роуты, и Telegram-бот — правила в одном месте.
import { EventEmitter } from 'node:events';
import { q } from './db.js';
import { clinicNow, addDays, dowOf, minutes, hhmm, nowISO, normPhone, randomToken, clip, slugify, PUBLIC_URL } from './util.js';

export const bus = new EventEmitter();
bus.setMaxListeners(100);

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

/* ---------- настройки ---------- */
export const DEFAULT_SETTINGS = {
  phone: '+998 77 301 83 00',
  // Ориентир и plus-code из карточки клиники на Google Maps. Точный адрес (улицу и дом) впишите в админке: Настройки → Контакты.
  address_ru: 'Ташкент, рядом с «Nomdor somsa Osh Markazi» · 75HX+PQQ',
  address_uz: 'Toshkent, «Nomdor somsa Osh Markazi» yonida · 75HX+PQQ',
  email: '',
  instagram: '',
  telegram_channel: '',
  map_url: 'https://maps.app.goo.gl/VFZVivZrFgfwwmFc7',
  map_url_yandex: 'https://yandex.uz/maps/-/CXHqZX5H',
  work_days: '0,1,2,3,4,5,6', // клиника работает круглосуточно (вывеска «24/7», Google Maps)
  work_start: '00:00',
  work_end: '24:00',
  slot_min: '30',
  digest_time: '08:00',
  remind_min: '30',
  nudge_min: '15',
  pt_remind: '1',      // напоминания пациентам в Telegram: 1 — включены
  pt_day_h: '24',      // первое напоминание — за N часов
  pt_soon_h: '2',      // второе — за N часов
  bot_username: '',
  setup_done: '0',
  public_url: '',
  staff_group_id: '',    // id группы врачей в Telegram (задаётся командой /setgroup); не редактируется через API настроек
  staff_group_title: '',
  bot_token: '', // секрет: не входит ни в PUBLIC_, ни в EDITABLE_SETTING_KEYS и никогда не отдаётся через API
};
export function getSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const r of q.all('SELECT key, value FROM settings')) out[r.key] = r.value;
  return out;
}
export function setSetting(key, value) {
  q.run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value ?? ''));
}
export const PUBLIC_SETTING_KEYS = ['phone', 'address_ru', 'address_uz', 'email', 'instagram', 'telegram_channel', 'map_url', 'map_url_yandex', 'work_days', 'work_start', 'work_end', 'slot_min', 'bot_username'];
export const EDITABLE_SETTING_KEYS = [...PUBLIC_SETTING_KEYS.filter((k) => k !== 'bot_username'), 'digest_time', 'remind_min', 'nudge_min', 'pt_remind', 'pt_day_h', 'pt_soon_h', 'public_url'];
// Адрес сайта для ссылок бота, SEO и sitemap: настройка из админки, иначе переменная PUBLIC_URL.
// Токен бота: из админки (приоритет) или из переменной окружения. Используется ботом и проверкой подписи Mini App.
export const botToken = () => getSettings().bot_token || process.env.TELEGRAM_BOT_TOKEN || '';
export const publicUrl = () => (getSettings().public_url || PUBLIC_URL).replace(/\/$/, '');

export function logActivity(actor, text) {
  q.run('INSERT INTO activity(at, actor, text) VALUES(?,?,?)', nowISO(), actor, text);
  q.run('DELETE FROM activity WHERE id <= (SELECT MAX(id) FROM activity) - 500');
}

/* ---------- приём ---------- */
export const APPT_STATUSES = ['new', 'confirmed', 'done', 'cancelled', 'noshow'];
const APPT_SELECT = `SELECT a.*, s.name_ru AS staff_name_ru, s.name_uz AS staff_name_uz, sv.name_ru AS service_name_ru, sv.name_uz AS service_name_uz
  FROM appointments a LEFT JOIN staff s ON s.id = a.staff_id LEFT JOIN services sv ON sv.id = a.service_id`;
export const getAppointment = (id) => q.get(`${APPT_SELECT} WHERE a.id = ?`, id);

function workDays(s) { return String(s.work_days).split(',').map((x) => +x.trim()).filter((x) => x >= 0 && x <= 6); }

/** Свободные слоты на дату (для конкретного врача или «любой»). */
export function slotsFor(date, staffId) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) throw new HttpError(400, 'bad_date');
  const s = getSettings();
  const now = clinicNow();
  if (date < now.date || date > addDays(now.date, 90)) return [];
  if (!workDays(s).includes(dowOf(date))) return [];
  const step = Math.max(10, +s.slot_min || 30);
  const capacity = Math.max(1, q.get('SELECT COUNT(*) c FROM staff WHERE published=1').c);
  const taken = q.all(`SELECT time, staff_id FROM appointments WHERE date=? AND status IN ('new','confirmed')`, date);
  const out = [];
  for (let m = minutes(s.work_start); m + step <= minutes(s.work_end); m += step) {
    const t = hhmm(m);
    const past = date === now.date && m < minutes(now.time) + 30;
    const here = taken.filter((x) => x.time === t);
    const busy = staffId ? here.some((x) => x.staff_id === +staffId) || here.length >= capacity : here.length >= capacity;
    out.push({ time: t, free: !past && !busy });
  }
  return out;
}

export function createAppointment(input, source = 'site') {
  const name = clip(input.name, 80);
  const phone = normPhone(input.phone);
  const date = clip(input.date, 10);
  const time = clip(input.time, 5);
  if (name.length < 2) throw new HttpError(400, 'bad_name');
  if (!phone) throw new HttpError(400, 'bad_phone');
  const staffId = input.staff_id ? +input.staff_id : null;
  const serviceId = input.service_id ? +input.service_id : null;
  if (staffId && !q.get('SELECT id FROM staff WHERE id=? AND published=1', staffId)) throw new HttpError(400, 'bad_staff');
  if (serviceId && !q.get('SELECT id FROM services WHERE id=? AND published=1', serviceId)) throw new HttpError(400, 'bad_service');
  const slot = slotsFor(date, staffId).find((x) => x.time === time);
  if (!slot) throw new HttpError(400, 'bad_slot');
  if (!slot.free) throw new HttpError(409, 'slot_taken');
  const dup = q.get(`SELECT id FROM appointments WHERE phone=? AND date=? AND time=? AND status IN ('new','confirmed')`, phone, date, time);
  if (dup) throw new HttpError(409, 'duplicate');
  const ts = nowISO();
  const pt = input.patient || null; // запись из кабинета пациента: сразу привязана к его Telegram (напоминания работают без ссылки)
  const r = q.run(
    `INSERT INTO appointments(name,phone,service_id,staff_id,date,time,comment,status,source,lang,pt_token,patient_id,pt_chat_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'new',?,?,?,?,?,?,?)`,
    name, phone, serviceId, staffId, date, time, clip(input.comment, 500), source, input.lang === 'uz' ? 'uz' : 'ru', randomToken(12), pt?.id ?? null, pt?.tg_id ?? null, ts, ts,
  );
  const row = getAppointment(r.lastInsertRowid);
  bus.emit('appointment:new', row);
  return row;
}

export function updateAppointment(id, patch, actor = 'система') {
  const cur = getAppointment(id);
  if (!cur) throw new HttpError(404, 'not_found');
  const next = { ...cur };
  if (patch.status !== undefined) {
    if (!APPT_STATUSES.includes(patch.status)) throw new HttpError(400, 'bad_status');
    next.status = patch.status;
  }
  if (patch.note !== undefined) next.note = clip(patch.note, 1000);
  if (patch.staff_id !== undefined) {
    next.staff_id = patch.staff_id ? +patch.staff_id : null;
    if (next.staff_id && !q.get('SELECT id FROM staff WHERE id=?', next.staff_id)) throw new HttpError(400, 'bad_staff');
  }
  if (patch.date !== undefined || patch.time !== undefined) {
    const date = patch.date ?? cur.date, time = patch.time ?? cur.time;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) throw new HttpError(400, 'bad_slot');
    next.date = date; next.time = time;
    if (date !== cur.date || time !== cur.time) { next.reminded = 0; next.rem_day = 0; next.rem_soon = 0; next.pt_ack = 0; }
  }
  q.run('UPDATE appointments SET status=?, note=?, staff_id=?, date=?, time=?, reminded=?, rem_day=?, rem_soon=?, pt_ack=?, updated_at=? WHERE id=?',
    next.status, next.note, next.staff_id, next.date, next.time, next.reminded, next.rem_day, next.rem_soon, next.pt_ack, nowISO(), id);
  const row = getAppointment(id);
  const changes = [];
  if (row.status !== cur.status) changes.push(`статус → ${row.status}`);
  if (row.date !== cur.date || row.time !== cur.time) changes.push(`перенос → ${row.date} ${row.time}`);
  if (row.staff_id !== cur.staff_id) changes.push('сменён врач');
  if (changes.length) logActivity(actor, `Запись #${id} (${row.name}): ${changes.join(', ')}`);
  bus.emit('appointment:update', row, cur, actor);
  return row;
}

/* ---------- чат / обращения ---------- */
export function createThread({ name, phone, message }) {
  name = clip(name, 80); message = clip(message, 2000);
  if (name.length < 2) throw new HttpError(400, 'bad_name');
  if (message.length < 2) throw new HttpError(400, 'bad_message');
  const ph = phone ? normPhone(phone) : '';
  if (phone && !ph) throw new HttpError(400, 'bad_phone');
  const ts = nowISO();
  const token = randomToken(18);
  const r = q.run('INSERT INTO threads(token,name,phone,status,unread_staff,last_at,created_at) VALUES(?,?,?,?,?,?,?)', token, name, ph || '', 'open', 1, ts, ts);
  q.run('INSERT INTO messages(thread_id,sender,body,created_at) VALUES(?,?,?,?)', r.lastInsertRowid, 'patient', message, ts);
  const thread = getThread(r.lastInsertRowid);
  bus.emit('message:new', thread, { sender: 'patient', body: message, created_at: ts }, true);
  return { thread, token };
}
/** Обращение пациента из Telegram: один чат — одно обращение. Создаётся при первом сообщении (от пациента или от клиники). */
export function getOrCreateTgThread(chatId, info = {}) {
  let t = q.get('SELECT * FROM threads WHERE tg_chat_id=? ORDER BY id DESC LIMIT 1', chatId);
  if (!t) {
    const ts = nowISO();
    const r = q.run('INSERT INTO threads(token,name,phone,status,unread_staff,last_at,created_at,tg_chat_id,lang) VALUES(?,?,?,?,?,?,?,?,?)',
      randomToken(18), clip(info.name, 80) || 'Пациент', info.phone || '', 'open', 0, ts, ts, chatId, info.lang === 'uz' ? 'uz' : 'ru');
    t = getThread(r.lastInsertRowid);
  }
  return t;
}
export function addTelegramMessage(chatId, info, body) {
  body = clip(body, 2000);
  if (!body) throw new HttpError(400, 'bad_message');
  const t = getOrCreateTgThread(chatId, info);
  const last = q.get('SELECT sender FROM messages WHERE thread_id=? ORDER BY id DESC LIMIT 1', t.id);
  const msg = addMessage(t.id, 'patient', body);
  return { thread: getThread(t.id), msg, newBurst: !last || last.sender !== 'patient' };
}
export const getThread = (id) => q.get('SELECT * FROM threads WHERE id=?', id);
export const getThreadByToken = (t) => q.get('SELECT * FROM threads WHERE token=?', String(t || ''));
export const threadMessages = (id, afterId = 0) => q.all('SELECT id, sender, body, created_at FROM messages WHERE thread_id=? AND id>? ORDER BY id', id, afterId);

export function addMessage(threadId, sender, body, userId = null, actor = '') {
  const thread = getThread(threadId);
  if (!thread) throw new HttpError(404, 'not_found');
  body = clip(body, 2000);
  if (!body) throw new HttpError(400, 'bad_message');
  const ts = nowISO();
  const r = q.run('INSERT INTO messages(thread_id,sender,user_id,body,created_at) VALUES(?,?,?,?,?)', threadId, sender, userId, body, ts);
  if (sender === 'patient') q.run(`UPDATE threads SET unread_staff=unread_staff+1, last_at=?, status='open', nudged=0 WHERE id=?`, ts, threadId);
  else q.run('UPDATE threads SET unread_staff=0, last_at=?, nudged=0 WHERE id=?', ts, threadId);
  const t = getThread(threadId);
  const msg = { id: r.lastInsertRowid, sender, body, created_at: ts };
  if (sender === 'staff') logActivity(actor || 'персонал', `Ответ пациенту ${t.name}`);
  bus.emit('message:new', t, msg, sender === 'patient');
  return msg;
}

export function setThreadStatus(id, status, actor = '') {
  if (!['open', 'closed'].includes(status)) throw new HttpError(400, 'bad_status');
  q.run('UPDATE threads SET status=?, unread_staff=0 WHERE id=?', status, id);
  const t = getThread(id);
  bus.emit('thread:update', t);
  if (actor) logActivity(actor, `Обращение ${t.name}: ${status === 'closed' ? 'закрыто' : 'открыто'}`);
  return t;
}

export function listThreads({ status, limit = 100 } = {}) {
  const where = status ? 'WHERE t.status = ?' : '';
  const sql = `SELECT t.*, (SELECT body FROM messages WHERE thread_id=t.id ORDER BY id DESC LIMIT 1) AS last_body,
    (SELECT sender FROM messages WHERE thread_id=t.id ORDER BY id DESC LIMIT 1) AS last_sender
    FROM threads t ${where} ORDER BY (t.unread_staff>0) DESC, t.last_at DESC LIMIT ?`;
  return status ? q.all(sql, status, limit) : q.all(sql, limit);
}

/* ---------- сводка ---------- */
export function dayAppointments(date, staffId = null) {
  const sql = `${APPT_SELECT} WHERE a.date=? ${staffId ? 'AND a.staff_id=?' : ''} AND a.status NOT IN ('cancelled') ORDER BY a.time`;
  return staffId ? q.all(sql, date, staffId) : q.all(sql, date);
}

export function dashboardStats() {
  const now = clinicNow();
  const from = addDays(now.date, -13);
  const perDay = q.all('SELECT date, COUNT(*) c FROM appointments WHERE date BETWEEN ? AND ? AND status != ? GROUP BY date', from, addDays(now.date, 7), 'cancelled');
  const byDate = Object.fromEntries(perDay.map((r) => [r.date, r.c]));
  const series = [];
  for (let i = -13; i <= 7; i++) { const d = addDays(now.date, i); series.push({ date: d, count: byDate[d] || 0 }); }
  const statusRows = q.all('SELECT status, COUNT(*) c FROM appointments GROUP BY status');
  const topServices = q.all(`SELECT COALESCE(sv.name_ru,'Без услуги') name, COUNT(*) c FROM appointments a LEFT JOIN services sv ON sv.id=a.service_id GROUP BY a.service_id ORDER BY c DESC LIMIT 5`);
  return {
    today: q.get(`SELECT COUNT(*) c FROM appointments WHERE date=? AND status NOT IN ('cancelled')`, now.date).c,
    pending: q.get(`SELECT COUNT(*) c FROM appointments WHERE status='new'`).c,
    unread: q.get('SELECT COUNT(*) c FROM threads WHERE unread_staff>0').c,
    news: q.get('SELECT COUNT(*) c FROM news WHERE published=1').c,
    staff: q.get('SELECT COUNT(*) c FROM staff WHERE published=1').c,
    week: q.get(`SELECT COUNT(*) c FROM appointments WHERE date BETWEEN ? AND ? AND status NOT IN ('cancelled')`, now.date, addDays(now.date, 6)).c,
    series,
    statuses: Object.fromEntries(statusRows.map((r) => [r.status, r.c])),
    topServices,
    activity: q.all('SELECT at, actor, text FROM activity ORDER BY id DESC LIMIT 12'),
    now,
  };
}

/* ---------- новости (создание из бота и админки) ---------- */
export function uniqueSlug(title) {
  const base = slugify(title); let slug = base, i = 2;
  while (q.get('SELECT 1 FROM news WHERE slug=?', slug)) slug = `${base}-${i++}`;
  return slug;
}
export function createNews({ title, body, cover = '', published = true }, actor = '') {
  title = clip(title, 200); body = clip(body, 20000);
  if (!title) throw new HttpError(400, 'bad_title');
  const ts = nowISO();
  const r = q.run('INSERT INTO news(slug,title_ru,body_ru,excerpt_ru,cover,published,published_at,created_at) VALUES(?,?,?,?,?,?,?,?)',
    uniqueSlug(title), title, body, clip(body.replace(/[#*_\n]+/g, ' '), 160), cover, published ? 1 : 0, ts, ts);
  if (actor) logActivity(actor, `Новость «${title}» ${published ? 'опубликована' : 'сохранена как черновик'}`);
  return q.get('SELECT * FROM news WHERE id=?', r.lastInsertRowid);
}
