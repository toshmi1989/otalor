import { q } from './db.js';
import { saveImage } from './files.js';
import { Router, readBody, sendJSON, clientIp } from './http.js';
import {
  HttpError, bus, getSettings, setSetting, EDITABLE_SETTING_KEYS, getAppointment, updateAppointment, APPT_STATUSES,
  listThreads, getThread, threadMessages, addMessage, setThreadStatus, dashboardStats, logActivity, uniqueSlug,
} from './services.js';
import { login, logout, publicUser, createUser, ROLES, hashPassword, verifyPassword, notifyPrefs } from './auth.js';
import { botStatus, createLinkCode, unlinkUser, broadcastToStaff, patientLink, connectBot, disconnectBot, refreshBotUi } from './bot.js';
import { nowISO, clip, clinicNow, rateLimit } from './util.js';

export const adminRouter = new Router();
const R = adminRouter;

const json = async (req, limit) => {
  const raw = await readBody(req, limit);
  try { return JSON.parse(raw.toString() || '{}'); } catch { throw new HttpError(400, 'bad_json'); }
};
const need = (ctx, ...roles) => {
  if (!ctx.user) throw new HttpError(401, 'unauthorized');
  if (roles.length && !roles.includes(ctx.user.role)) throw new HttpError(403, 'forbidden');
};
const actorOf = (ctx) => ctx.user.name;

/* ---------- вход / выход ---------- */
R.post('/api/admin/login', async (req, res) => {
  const b = await json(req);
  const { user, setCookie } = login(b.login, b.password, clientIp(req));
  sendJSON(req, res, 200, { user: publicUser(user) }, { 'Set-Cookie': setCookie });
});
R.post('/api/admin/logout', (req, res) => sendJSON(req, res, 200, { ok: true }, { 'Set-Cookie': logout(req) }));
R.get('/api/admin/me', (req, res, ctx) => {
  if (!ctx.user) return sendJSON(req, res, 200, { user: null });
  sendJSON(req, res, 200, { user: publicUser(ctx.user), bot: botStatus(), tz: clinicNow() });
});
R.post('/api/admin/password', async (req, res, ctx) => {
  need(ctx);
  const b = await json(req);
  if (!verifyPassword(String(b.old || ''), ctx.user.pass_hash)) throw new HttpError(400, 'wrong_password');
  if (String(b.new || '').length < 8) throw new HttpError(400, 'weak_password');
  q.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(b.new), ctx.user.id);
  sendJSON(req, res, 200, { ok: true });
});

/* ---------- сводка ---------- */
R.get('/api/admin/stats', (req, res, ctx) => {
  need(ctx);
  const s = dashboardStats();
  s.setup_done = getSettings().setup_done === '1';
  s.bot = botStatus();
  sendJSON(req, res, 200, s);
});

/* ---------- записи на приём ---------- */
const APPT_SELECT = `SELECT a.*, s.name_ru AS staff_name_ru, s.name_uz AS staff_name_uz, sv.name_ru AS service_name_ru, sv.name_uz AS service_name_uz
  FROM appointments a LEFT JOIN staff s ON s.id=a.staff_id LEFT JOIN services sv ON sv.id=a.service_id`;
/** Секрет привязки Telegram пациента наружу не отдаём — только признак «подключён». */
const apptOut = ({ pt_token, pt_chat_id, ...a }) => ({ ...a, pt_linked: !!pt_chat_id });
R.get('/api/admin/appointments', (req, res, ctx) => {
  need(ctx);
  const p = ctx.query, where = [], args = [];
  if (p.get('status')) { where.push('a.status=?'); args.push(p.get('status')); }
  if (p.get('date')) { where.push('a.date=?'); args.push(p.get('date')); }
  if (p.get('from')) { where.push('a.date>=?'); args.push(p.get('from')); }
  if (p.get('to')) { where.push('a.date<=?'); args.push(p.get('to')); }
  if (p.get('q')) { where.push('(a.name LIKE ? OR a.phone LIKE ?)'); args.push(`%${p.get('q')}%`, `%${p.get('q').replace(/\D/g, '') || p.get('q')}%`); }
  if (ctx.user.role === 'doctor') { where.push('a.staff_id=?'); args.push(ctx.user.staff_id || -1); }
  const rows = q.all(`${APPT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.date DESC, a.time DESC LIMIT 500`, ...args);
  sendJSON(req, res, 200, rows.map(apptOut));
});
R.get('/api/admin/appointments/:id/tg-link', (req, res, ctx) => {
  need(ctx, 'admin', 'reception');
  const a = getAppointment(+ctx.params.id);
  if (!a) throw new HttpError(404, 'not_found');
  sendJSON(req, res, 200, { url: patientLink(a), linked: !!a.pt_chat_id, bot_enabled: botStatus().enabled });
});
R.patch('/api/admin/appointments/:id', async (req, res, ctx) => {
  need(ctx);
  const cur = getAppointment(+ctx.params.id);
  if (!cur) throw new HttpError(404, 'not_found');
  if (ctx.user.role === 'doctor' && cur.staff_id !== ctx.user.staff_id) throw new HttpError(403, 'forbidden');
  const b = await json(req);
  const patch = {};
  for (const k of ['status', 'note', 'staff_id', 'date', 'time']) if (b[k] !== undefined) patch[k] = b[k];
  if (ctx.user.role === 'doctor') delete patch.staff_id;
  sendJSON(req, res, 200, apptOut(updateAppointment(cur.id, patch, actorOf(ctx))));
});
R.delete('/api/admin/appointments/:id', (req, res, ctx) => {
  need(ctx, 'admin', 'reception');
  const a = getAppointment(+ctx.params.id);
  if (!a) throw new HttpError(404, 'not_found');
  q.run('DELETE FROM appointments WHERE id=?', a.id);
  logActivity(actorOf(ctx), `Удалена запись #${a.id} (${a.name})`);
  bus.emit('appointment:update', null);
  sendJSON(req, res, 200, { ok: true });
});

/* ---------- обращения пациентов ---------- */
const threadOut = ({ token, tg_chat_id, ...t }) => ({ ...t, via_tg: !!tg_chat_id });
R.get('/api/admin/threads', (req, res, ctx) => {
  need(ctx, 'admin', 'reception');
  sendJSON(req, res, 200, listThreads({ status: ctx.query.get('status') || undefined }).map(threadOut));
});
R.get('/api/admin/threads/:id', (req, res, ctx) => {
  need(ctx, 'admin', 'reception');
  const t = getThread(+ctx.params.id);
  if (!t) throw new HttpError(404, 'not_found');
  q.run('UPDATE threads SET unread_staff=0 WHERE id=?', t.id);
  bus.emit('thread:update', getThread(t.id));
  sendJSON(req, res, 200, { thread: { ...threadOut(t), unread_staff: 0 }, messages: threadMessages(t.id) });
});
R.post('/api/admin/threads/:id/messages', async (req, res, ctx) => {
  need(ctx, 'admin', 'reception');
  const b = await json(req);
  sendJSON(req, res, 201, addMessage(+ctx.params.id, 'staff', b.body, ctx.user.id, actorOf(ctx)));
});
R.patch('/api/admin/threads/:id', async (req, res, ctx) => {
  need(ctx, 'admin', 'reception');
  const b = await json(req);
  sendJSON(req, res, 200, setThreadStatus(+ctx.params.id, b.status, actorOf(ctx)));
});
R.delete('/api/admin/threads/:id', (req, res, ctx) => {
  need(ctx, 'admin');
  q.run('DELETE FROM threads WHERE id=?', +ctx.params.id);
  bus.emit('thread:update', null);
  sendJSON(req, res, 200, { ok: true });
});

/* ---------- контент: новости, персонал, услуги (общий CRUD по конфигу) ---------- */
const RESOURCES = {
  news: {
    table: 'news', bi: ['title', 'excerpt', 'body'], plain: ['cover', 'published'], order: 'published_at DESC', roles: ['admin', 'reception'], required: 'title_ru',
    beforeInsert(row) { row.slug = uniqueSlug(row.title_ru); row.published_at = nowISO(); },
  },
  staff: { table: 'staff', bi: ['name', 'position', 'bio'], plain: ['photo', 'experience', 'sort', 'published'], order: 'sort, id', roles: ['admin'], required: 'name_ru' },
  services: { table: 'services', bi: ['name', 'desc'], plain: ['icon', 'price', 'sort', 'published'], order: 'sort, id', roles: ['admin'], required: 'name_ru' },
};
const ICONS = ['ear', 'nose', 'throat', 'child', 'scope', 'wave', 'moon', 'voice'];
const colsOf = (cfg) => [...cfg.bi.flatMap((k) => [`${k}_ru`, `${k}_uz`]), ...cfg.plain];
function cleanRow(cfg, b, name) {
  const row = {};
  for (const c of colsOf(cfg)) {
    if (b[c] === undefined) continue;
    if (['published'].includes(c)) row[c] = b[c] ? 1 : 0;
    else if (['experience', 'sort'].includes(c)) row[c] = Math.max(0, Math.min(9999, parseInt(b[c], 10) || 0));
    else if (c === 'icon') row[c] = ICONS.includes(b[c]) ? b[c] : 'ear';
    else if (c === 'cover' || c === 'photo') row[c] = /^\/uploads\/[\w.-]+$/.test(b[c] || '') ? b[c] : '';
    else row[c] = clip(b[c], c.startsWith('body') || c.startsWith('bio') ? 20000 : 400);
  }
  return row;
}
for (const [name, cfg] of Object.entries(RESOURCES)) {
  const base = `/api/admin/${name}`;
  R.get(base, (req, res, ctx) => { need(ctx, 'admin', 'reception'); sendJSON(req, res, 200, q.all(`SELECT * FROM ${cfg.table} ORDER BY ${cfg.order}`)); });
  R.post(base, async (req, res, ctx) => {
    need(ctx, ...cfg.roles);
    const row = cleanRow(cfg, await json(req));
    if (!row[cfg.required]) throw new HttpError(400, 'required_' + cfg.required);
    if (row.published === undefined) row.published = 1;
    cfg.beforeInsert?.(row);
    row.created_at = nowISO();
    const keys = Object.keys(row);
    const r = q.run(`INSERT INTO ${cfg.table}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`, ...keys.map((k) => row[k]));
    logActivity(actorOf(ctx), `Добавлено (${name}): ${row[cfg.required]}`);
    sendJSON(req, res, 201, q.get(`SELECT * FROM ${cfg.table} WHERE id=?`, r.lastInsertRowid));
  });
  R.put(`${base}/:id`, async (req, res, ctx) => {
    need(ctx, ...cfg.roles);
    const cur = q.get(`SELECT * FROM ${cfg.table} WHERE id=?`, +ctx.params.id);
    if (!cur) throw new HttpError(404, 'not_found');
    const row = cleanRow(cfg, await json(req));
    if (row[cfg.required] === '') throw new HttpError(400, 'required_' + cfg.required);
    const keys = Object.keys(row);
    if (keys.length) q.run(`UPDATE ${cfg.table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...keys.map((k) => row[k]), cur.id);
    logActivity(actorOf(ctx), `Изменено (${name}): ${row[cfg.required] || cur[cfg.required]}`);
    sendJSON(req, res, 200, q.get(`SELECT * FROM ${cfg.table} WHERE id=?`, cur.id));
  });
  R.delete(`${base}/:id`, (req, res, ctx) => {
    need(ctx, ...cfg.roles);
    const cur = q.get(`SELECT * FROM ${cfg.table} WHERE id=?`, +ctx.params.id);
    if (!cur) throw new HttpError(404, 'not_found');
    q.run(`DELETE FROM ${cfg.table} WHERE id=?`, cur.id);
    if (name === 'staff') { q.run('UPDATE users SET staff_id=NULL WHERE staff_id=?', cur.id); q.run('UPDATE appointments SET staff_id=NULL WHERE staff_id=?', cur.id); }
    if (name === 'services') q.run('UPDATE appointments SET service_id=NULL WHERE service_id=?', cur.id);
    logActivity(actorOf(ctx), `Удалено (${name}): ${cur[cfg.required]}`);
    sendJSON(req, res, 200, { ok: true });
  });
}

/* ---------- загрузка изображений (dataURL из браузера, сжатый на клиенте) ---------- */
R.post('/api/admin/upload', async (req, res, ctx) => {
  need(ctx);
  const b = await json(req, 8 * 1024 * 1024);
  const m = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(b.data || '');
  if (!m) throw new HttpError(400, 'bad_image');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > 5 * 1024 * 1024) throw new HttpError(413, 'too_large');
  sendJSON(req, res, 201, { url: saveImage(buf) });
});

/* ---------- настройки клиники ---------- */
R.get('/api/admin/settings', (req, res, ctx) => {
  need(ctx, 'admin');
  const s = getSettings();
  sendJSON(req, res, 200, { ...Object.fromEntries(EDITABLE_SETTING_KEYS.map((k) => [k, s[k]])), bot: botStatus() }); // токен бота сюда не попадает: только статус и последние 4 символа
});
R.put('/api/admin/settings', async (req, res, ctx) => {
  need(ctx, 'admin');
  const b = await json(req);
  const checks = {
    work_start: /^([01]\d|2[0-3]):[0-5]\d$/, work_end: /^(?:([01]\d|2[0-3]):[0-5]\d|24:00)$/, digest_time: /^([01]\d|2[0-3]):[0-5]\d$/,
    slot_min: /^\d{2,3}$/, remind_min: /^\d{1,3}$/, nudge_min: /^\d{1,3}$/, pt_remind: /^[01]$/, pt_day_h: /^(?:[2-9]|[1-9]\d|1[0-6]\d)$/, pt_soon_h: /^[1-9]\d?$/, work_days: /^[0-6](,[0-6])*$/,
  };
  const cur = getSettings();
  if (+(b.pt_soon_h ?? cur.pt_soon_h) >= +(b.pt_day_h ?? cur.pt_day_h)) throw new HttpError(400, 'bad_pt_soon_h'); // второе напоминание должно быть ближе к приёму, чем первое
  for (const k of EDITABLE_SETTING_KEYS) {
    if (b[k] === undefined) continue;
    const v = clip(b[k], 300);
    if (checks[k] && !checks[k].test(v)) throw new HttpError(400, `bad_${k}`);
    if (['map_url', 'map_url_yandex', 'instagram', 'telegram_channel', 'public_url'].includes(k) && v && !/^https?:\/\//i.test(v)) throw new HttpError(400, `bad_${k}`);
    if (k === 'public_url') { // только адрес сайта: https://домен без пути
      const base = v.replace(/\/+$/, '');
      if (base && !/^https?:\/\/[^\s/?#]+$/i.test(base)) throw new HttpError(400, 'bad_public_url');
      setSetting(k, base); continue;
    }
    setSetting(k, v);
  }
  setSetting('setup_done', '1');
  if (b.public_url !== undefined && b.public_url !== cur.public_url) refreshBotUi().catch(() => {}); // кнопка меню бота ведёт на адрес сайта
  logActivity(actorOf(ctx), 'Обновлены настройки клиники');
  sendJSON(req, res, 200, { ok: true });
});

/* ---------- Telegram-бот: токен хранится в настройках, наружу не отдаётся ---------- */
R.post('/api/admin/telegram/token', async (req, res, ctx) => {
  need(ctx, 'admin');
  if (!rateLimit(`tgtoken:${ctx.user.id}`, 10, 3600e3)) throw new HttpError(429, 'too_many');
  const b = await json(req);
  const st = await connectBot(b.token).catch((e) => { throw e instanceof HttpError ? e : new HttpError(e.status || 500, e.message); });
  logActivity(actorOf(ctx), `Подключён Telegram-бот @${st.username}`);
  sendJSON(req, res, 200, st);
});
R.delete('/api/admin/telegram/group', async (req, res, ctx) => {
  need(ctx, 'admin');
  setSetting('staff_group_id', ''); setSetting('staff_group_title', '');
  logActivity(actorOf(ctx), 'Группа врачей в Telegram отключена');
  sendJSON(req, res, 200, botStatus());
});
R.delete('/api/admin/telegram/token', async (req, res, ctx) => {
  need(ctx, 'admin');
  const st = await disconnectBot();
  logActivity(actorOf(ctx), 'Telegram-бот отключён');
  sendJSON(req, res, 200, st);
});

/* ---------- сотрудники (учётные записи) и Telegram ---------- */
const userRow = (u) => ({ ...publicUser(u), active: !!u.active, notify: notifyPrefs(u), staff_name: u.staff_id ? q.get('SELECT name_ru n FROM staff WHERE id=?', u.staff_id)?.n : null });
R.get('/api/admin/users', (req, res, ctx) => { need(ctx, 'admin'); sendJSON(req, res, 200, q.all('SELECT * FROM users ORDER BY id').map(userRow)); });
R.post('/api/admin/users', async (req, res, ctx) => {
  need(ctx, 'admin');
  const u = createUser(await json(req));
  logActivity(actorOf(ctx), `Создан сотрудник ${u.name}`);
  sendJSON(req, res, 201, userRow(u));
});
R.patch('/api/admin/users/:id', async (req, res, ctx) => {
  need(ctx, 'admin');
  const u = q.get('SELECT * FROM users WHERE id=?', +ctx.params.id);
  if (!u) throw new HttpError(404, 'not_found');
  const b = await json(req);
  if (b.role !== undefined && !ROLES.includes(b.role)) throw new HttpError(400, 'bad_role');
  if (u.id === ctx.user.id && (b.active === false || (b.role && b.role !== 'admin'))) throw new HttpError(400, 'cannot_demote_self');
  if (b.password) { if (String(b.password).length < 8) throw new HttpError(400, 'weak_password'); q.run('UPDATE users SET pass_hash=? WHERE id=?', hashPassword(b.password), u.id); q.run('DELETE FROM sessions WHERE user_id=?', u.id); }
  q.run('UPDATE users SET name=?, role=?, active=?, staff_id=?, notify=? WHERE id=?',
    clip(b.name ?? u.name, 80), b.role ?? u.role, b.active === undefined ? u.active : +!!b.active,
    b.staff_id === undefined ? u.staff_id : (+b.staff_id || null), JSON.stringify({ ...notifyPrefs(u), ...(b.notify || {}) }), u.id);
  if (b.active === false) q.run('DELETE FROM sessions WHERE user_id=?', u.id);
  sendJSON(req, res, 200, userRow(q.get('SELECT * FROM users WHERE id=?', u.id)));
});
R.delete('/api/admin/users/:id', (req, res, ctx) => {
  need(ctx, 'admin');
  if (+ctx.params.id === ctx.user.id) throw new HttpError(400, 'cannot_delete_self');
  q.run('DELETE FROM users WHERE id=?', +ctx.params.id);
  sendJSON(req, res, 200, { ok: true });
});
R.post('/api/admin/users/:id/link-code', (req, res, ctx) => {
  need(ctx, 'admin');
  if (!q.get('SELECT id FROM users WHERE id=?', +ctx.params.id)) throw new HttpError(404, 'not_found');
  sendJSON(req, res, 200, createLinkCode(+ctx.params.id));
});
R.post('/api/admin/users/:id/unlink', (req, res, ctx) => { need(ctx, 'admin'); unlinkUser(+ctx.params.id); sendJSON(req, res, 200, { ok: true }); });
R.post('/api/admin/broadcast', async (req, res, ctx) => {
  need(ctx, 'admin');
  const b = await json(req);
  const n = await broadcastToStaff(`📣 <b>Объявление</b> от ${actorOf(ctx).replace(/[<>&]/g, '')}\n\n${String(b.text || '').slice(0, 3000).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}`);
  sendJSON(req, res, 200, { sent: n });
});

/* ---------- живые события для панели (SSE) ---------- */
R.get('/api/admin/events', (req, res, ctx) => {
  need(ctx);
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 4000\n\n');
  const push = (type) => (...args) => res.write(`event: ${type}\ndata: ${JSON.stringify(type === 'message' ? { thread_id: args[0]?.id, from_patient: !!args[2], name: args[0]?.name } : { id: args[0]?.id })}\n\n`);
  const handlers = { 'appointment:new': push('appointment'), 'appointment:update': push('appointment_update'), 'message:new': push('message'), 'thread:update': push('thread') };
  for (const [ev, h] of Object.entries(handlers)) bus.on(ev, h);
  const hb = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => { clearInterval(hb); for (const [ev, h] of Object.entries(handlers)) bus.off(ev, h); });
});
