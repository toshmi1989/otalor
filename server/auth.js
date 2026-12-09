import { q } from './db.js';
import { HttpError } from './services.js';
import { hashPassword, verifyPassword, randomToken, sha256, nowISO, rateLimit } from './util.js';
import { parseCookies, cookie } from './http.js';

const SESSION_DAYS = 14;
const SECURE = process.env.COOKIE_SECURE === '1';
const DUMMY_HASH = hashPassword('otalor-dummy-password'); // для выравнивания времени ответа при неверном логине

export const ROLES = ['admin', 'reception', 'doctor'];
export const publicUser = (u) => u && ({ id: u.id, login: u.login, name: u.name, role: u.role, staff_id: u.staff_id, tg: !!u.tg_chat_id, tg_username: u.tg_username });

export function userFromRequest(req) {
  const tok = parseCookies(req).otalor_sid;
  if (!tok) return null;
  const row = q.get(
    `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    sha256(tok), nowISO(),
  );
  return row || null;
}

export function login(loginName, password, ip) {
  if (!rateLimit(`login:${ip}`, 8, 10 * 60e3) || !rateLimit(`login:${String(loginName).toLowerCase()}`, 8, 10 * 60e3)) {
    throw new HttpError(429, 'too_many_attempts');
  }
  const user = q.get('SELECT * FROM users WHERE login = ? AND active = 1', String(loginName || '').trim().toLowerCase());
  const ok = verifyPassword(String(password || ''), user ? user.pass_hash : DUMMY_HASH);
  if (!user || !ok) throw new HttpError(401, 'bad_credentials');
  const token = randomToken(32);
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  q.run('DELETE FROM sessions WHERE expires_at < ?', nowISO());
  q.run('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)', sha256(token), user.id, exp);
  return { user, setCookie: cookie('otalor_sid', token, { maxAge: SESSION_DAYS * 86400, secure: SECURE }) };
}

export function logout(req) {
  const tok = parseCookies(req).otalor_sid;
  if (tok) q.run('DELETE FROM sessions WHERE token_hash = ?', sha256(tok));
  return cookie('otalor_sid', '', { maxAge: 0, secure: SECURE });
}

export function createUser({ login: l, name, role, password, staff_id }) {
  l = String(l || '').trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(l)) throw new HttpError(400, 'bad_login');
  if (!ROLES.includes(role)) throw new HttpError(400, 'bad_role');
  if (String(password || '').length < 8) throw new HttpError(400, 'weak_password');
  if (!String(name || '').trim()) throw new HttpError(400, 'bad_name');
  if (q.get('SELECT id FROM users WHERE login=?', l)) throw new HttpError(409, 'login_taken');
  const r = q.run('INSERT INTO users(login,name,role,pass_hash,staff_id,notify,created_at) VALUES(?,?,?,?,?,?,?)',
    l, String(name).trim().slice(0, 80), role, hashPassword(password), staff_id || null, JSON.stringify(defaultNotify(role)), nowISO());
  return q.get('SELECT * FROM users WHERE id=?', r.lastInsertRowid);
}

export function defaultNotify(role) {
  return { appt: true, msg: role !== 'doctor', digest: true, remind: true, nudge: role !== 'doctor' };
}
export const notifyPrefs = (u) => ({ ...defaultNotify(u.role), ...JSON.parse(u.notify || '{}') });

/** Первый запуск: создаём администратора. */
export function ensureAdmin() {
  if (q.get('SELECT COUNT(*) c FROM users').c > 0) return;
  const generated = !process.env.ADMIN_PASSWORD;
  const password = process.env.ADMIN_PASSWORD || randomToken(9);
  createUser({ login: 'admin', name: 'Администратор', role: 'admin', password });
  console.log('\n┌─────────────────────────────────────────────┐');
  console.log('│  Создан администратор                         │');
  console.log(`│  логин:  admin                                │`);
  console.log(`│  пароль: ${generated ? password.padEnd(36) : '(из ADMIN_PASSWORD)'.padEnd(36)}│`);
  console.log('│  Смените пароль после первого входа.          │');
  console.log('└─────────────────────────────────────────────┘\n');
}

export { hashPassword, verifyPassword };
