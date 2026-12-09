// Пациенты (личный кабинет в Telegram Mini App). Личность пациента — его Telegram-аккаунт: данные запуска Mini App подписаны
// Telegram (HMAC токеном бота), поэтому подделать чужой аккаунт нельзя. Номер телефона НЕ служит ключом доступа: кабинет
// показывает только записи, привязанные к аккаунту, а не найденные по номеру.
import crypto from 'node:crypto';
import { q } from './db.js';
import { HttpError, getSettings, setSetting, botToken } from './services.js';
import { nowISO, clip, normPhone, randomToken, clinicNow } from './util.js';

const eq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data);

/** Проверка initData из Telegram Mini App: https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app */
export function verifyInitData(raw, token = botToken(), { maxAgeSec = 24 * 3600, now = Date.now() } = {}) {
  if (!token) throw new HttpError(503, 'bot_off');
  raw = String(raw || '');
  if (!raw || raw.length > 4096) throw new HttpError(401, 'bad_init_data');
  const params = new URLSearchParams(raw);
  const hash = params.get('hash');
  if (!hash) throw new HttpError(401, 'bad_init_data');
  params.delete('hash');
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = hmac('WebAppData', token).digest();
  if (!eq(hmac(secret, check).digest('hex'), hash)) throw new HttpError(401, 'bad_init_data');
  const auth = +params.get('auth_date');
  const sec = Math.floor(now / 1000);
  if (!auth || auth > sec + 300 || sec - auth > maxAgeSec) throw new HttpError(401, 'init_data_expired');
  let user;
  try { user = JSON.parse(params.get('user') || ''); } catch { throw new HttpError(401, 'bad_init_data'); }
  if (!user || !Number.isSafeInteger(user.id) || user.is_bot) throw new HttpError(401, 'bad_init_data');
  return { user, auth_date: auth };
}

/* ---- токен сессии Mini App: подписанный, без хранения на сервере ---- */
let secretCache = '';
function appSecret() {
  if (secretCache) return secretCache;
  let s = getSettings().app_secret;
  if (!s) { s = randomToken(32); setSetting('app_secret', s); }
  return (secretCache = s);
}
export const resetAppSecretCache = () => { secretCache = ''; };

export function signToken(patientId, ttlSec = 12 * 3600, now = Date.now()) {
  const body = `${patientId}.${Math.floor(now / 1000) + ttlSec}`;
  return `${body}.${hmac(appSecret(), body).digest('base64url')}`;
}
export function patientFromToken(token, now = Date.now()) {
  const m = /^(\d+)\.(\d+)\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
  if (!m) return null;
  if (!eq(hmac(appSecret(), `${m[1]}.${m[2]}`).digest('base64url'), m[3])) return null;
  if (+m[2] < Math.floor(now / 1000)) return null;
  return q.get('SELECT * FROM patients WHERE id=?', +m[1]) || null;
}

/* ---- профиль ---- */
export const patientByTg = (tgId) => q.get('SELECT * FROM patients WHERE tg_id=?', tgId) || null;

export function upsertPatient(tgUser) {
  const ts = nowISO();
  let p = patientByTg(tgUser.id);
  if (!p) {
    const name = clip([tgUser.first_name, tgUser.last_name].filter(Boolean).join(' '), 80);
    q.run('INSERT INTO patients(tg_id,tg_username,name,lang,created_at,last_seen) VALUES(?,?,?,?,?,?)',
      tgUser.id, tgUser.username || null, name, tgUser.language_code === 'uz' ? 'uz' : 'ru', ts, ts);
    return patientByTg(tgUser.id);
  }
  q.run('UPDATE patients SET tg_username=?, last_seen=? WHERE id=?', tgUser.username || null, ts, p.id);
  return { ...p, tg_username: tgUser.username || null };
}

export const patientOut = (p) => ({ id: p.id, name: p.name, phone: p.phone, phone_verified: !!p.phone_verified, lang: p.lang, tg_username: p.tg_username || '' });

export function updateProfile(p, b) {
  const name = b.name !== undefined ? clip(b.name, 80) : p.name;
  let phone = p.phone, verified = p.phone_verified;
  if (b.phone !== undefined) {
    const raw = String(b.phone).trim();
    phone = raw ? normPhone(raw) : '';
    if (raw && !phone) throw new HttpError(400, 'bad_phone');
    if (phone !== p.phone) verified = 0; // другой номер — снова не подтверждён
  }
  if (name && name.length < 2) throw new HttpError(400, 'bad_name');
  const lang = b.lang !== undefined ? (b.lang === 'uz' ? 'uz' : 'ru') : p.lang;
  q.run('UPDATE patients SET name=?, phone=?, phone_verified=?, lang=? WHERE id=?', name, phone, verified, lang, p.id);
  if (lang !== p.lang) q.run(`UPDATE appointments SET lang=? WHERE (patient_id=? OR pt_chat_id=?) AND status IN ('new','confirmed') AND date>=?`, lang, p.id, p.tg_id, nowISO().slice(0, 10));
  return q.get('SELECT * FROM patients WHERE id=?', p.id);
}

/** Номер, присланный кнопкой «Поделиться номером»: принимаем только контакт того же аккаунта (пересланные чужие карточки отбрасываются). */
export function setVerifiedPhone(tgId, contact) {
  if (!contact || contact.user_id !== tgId) return null;
  const phone = normPhone(contact.phone_number);
  const p = patientByTg(tgId);
  if (!phone || !p) return null;
  q.run('UPDATE patients SET phone=?, phone_verified=1 WHERE id=?', phone, p.id);
  return q.get('SELECT * FROM patients WHERE id=?', p.id);
}

/* ---- записи пациента ---- */
// Кабинет показывает записи, привязанные к аккаунту: созданные в кабинете, подключённые по ссылке из сайта (pt_chat_id)
// или принятые после подтверждения номера через Telegram (adoptByPhone). Просто совпадение номера доступа не даёт.
const MINE = '(a.patient_id=? OR a.pt_chat_id=?)';
const SELECT = `SELECT a.id,a.date,a.time,a.status,a.staff_id,a.service_id,a.comment,a.pt_ack,a.created_at,
  s.name_ru AS staff_name_ru, s.name_uz AS staff_name_uz, sv.name_ru AS service_name_ru, sv.name_uz AS service_name_uz
  FROM appointments a LEFT JOIN staff s ON s.id=a.staff_id LEFT JOIN services sv ON sv.id=a.service_id`;
const stamp = () => { const n = clinicNow(); return `${n.date} ${n.time}`; };
export const isUpcoming = (a) => ['new', 'confirmed'].includes(a.status) && `${a.date} ${a.time}` > stamp();

export function patientAppointments(p) {
  const rows = q.all(`${SELECT} WHERE ${MINE} ORDER BY a.date DESC, a.time DESC LIMIT 60`, p.id, p.tg_id);
  return rows.map((a) => ({ ...a, upcoming: isUpcoming(a) }));
}
/** Одна запись пациента или 404 (чужая запись ничем не отличается от несуществующей). */
export function ownAppointment(p, id) {
  const a = q.get(`${SELECT} WHERE a.id=? AND ${MINE}`, +id || 0, p.id, p.tg_id);
  if (!a) throw new HttpError(404, 'not_found');
  return { ...a, upcoming: isUpcoming(a) };
}
export const activeCount = (p) => patientAppointments(p).filter((a) => a.upcoming).length;

/** После подтверждения номера (его проверил сам Telegram) принимаем будущие записи с этим номером, сделанные на сайте/в регистратуре. */
export function adoptByPhone(p) {
  if (!p.phone_verified || !p.phone) return 0;
  const r = q.run(`UPDATE appointments SET patient_id=?, pt_chat_id=COALESCE(pt_chat_id, ?) WHERE phone=? AND patient_id IS NULL AND (pt_chat_id IS NULL OR pt_chat_id=?)
    AND status IN ('new','confirmed') AND date>=?`, p.id, p.tg_id, p.phone, p.tg_id, clinicNow().date);
  return r.changes;
}
