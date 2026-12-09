// API Telegram Mini App пациента. Доступ — по подписанному токену (Authorization: Bearer), выданному после проверки initData от Telegram.
// Куки не используются, поэтому CSRF здесь неприменим. Справочные данные (врачи, услуги, слоты) берутся из публичных /api/public и /api/slots.
import { Router, readBody, sendJSON, clientIp } from './http.js';
import { HttpError, createAppointment, updateAppointment, slotsFor, getAppointment } from './services.js';
import {
  verifyInitData, signToken, patientFromToken, upsertPatient, updateProfile, patientOut,
  patientAppointments, ownAppointment, activeCount, isUpcoming, adoptByPhone,
} from './patients.js';
import { notifyPatientAction } from './bot.js';
import { rateLimit } from './util.js';

export const appRouter = new Router();
const R = appRouter;
const MAX_ACTIVE = 3;

const json = async (req) => {
  const raw = await readBody(req, 16 * 1024);
  try { return JSON.parse(raw.toString() || '{}'); } catch { throw new HttpError(400, 'bad_json'); }
};
const authed = (req) => {
  const m = /^Bearer (\S+)$/.exec(req.headers.authorization || '');
  const p = m && patientFromToken(m[1]);
  if (!p) throw new HttpError(401, 'unauthorized');
  if (!rateLimit(`app:${p.id}`, 240, 60e3)) throw new HttpError(429, 'too_many_requests');
  return p;
};
const view = (a) => { const { upcoming, ...rest } = a; return { ...rest, can_change: upcoming }; };

R.post('/api/app/auth', async (req, res) => {
  if (!rateLimit(`app-auth:${clientIp(req)}`, 30, 60e3)) throw new HttpError(429, 'too_many_requests');
  const b = await json(req);
  const { user } = verifyInitData(b.init_data);
  const p = upsertPatient(user);
  sendJSON(req, res, 200, { token: signToken(p.id), patient: patientOut(p), bot_ready: true });
});

R.get('/api/app/me', (req, res) => {
  const p = authed(req);
  adoptByPhone(p);
  sendJSON(req, res, 200, { patient: patientOut(p), appointments: patientAppointments(p).map(view) });
});

R.put('/api/app/me', async (req, res) => {
  const p = authed(req);
  const b = await json(req);
  sendJSON(req, res, 200, { patient: patientOut(updateProfile(p, b)) });
});

R.get('/api/app/appointments', (req, res) => {
  const p = authed(req);
  sendJSON(req, res, 200, patientAppointments(p).map(view));
});

R.post('/api/app/appointments', async (req, res) => {
  const p = authed(req);
  if (!rateLimit(`app-book:${p.id}`, 10, 3600e3)) throw new HttpError(429, 'too_many_requests');
  const b = await json(req);
  if (!p.phone) throw new HttpError(400, 'phone_required');
  if (activeCount(p) >= MAX_ACTIVE) throw new HttpError(409, 'too_many_active');
  // имя и телефон берём из профиля, а не из запроса: запись всегда на владельца аккаунта
  const a = createAppointment({
    name: p.name, phone: p.phone, lang: p.lang, staff_id: b.staff_id, service_id: b.service_id, date: b.date, time: b.time, comment: b.comment,
    patient: { id: p.id, tg_id: p.tg_id },
  }, 'app');
  sendJSON(req, res, 201, view(ownAppointment(p, a.id)));
});

R.post('/api/app/appointments/:id/cancel', async (req, res, ctx) => {
  const p = authed(req);
  const a = ownAppointment(p, ctx.params.id);
  if (!a.upcoming) throw new HttpError(409, 'not_changeable');
  const row = updateAppointment(a.id, { status: 'cancelled' }, 'Пациент (Telegram)');
  notifyPatientAction('cancelled', row).catch(() => {});
  sendJSON(req, res, 200, view(ownAppointment(p, a.id)));
});

R.post('/api/app/appointments/:id/move', async (req, res, ctx) => {
  const p = authed(req);
  const b = await json(req);
  const a = ownAppointment(p, ctx.params.id);
  if (!a.upcoming) throw new HttpError(409, 'not_changeable');
  if (!rateLimit(`app-move:${p.id}`, 10, 3600e3)) throw new HttpError(429, 'too_many_requests');
  const date = String(b.date || ''), time = String(b.time || '');
  if (date === a.date && time === a.time) throw new HttpError(400, 'same_slot');
  const slot = slotsFor(date, a.staff_id).find((x) => x.time === time);
  if (!slot) throw new HttpError(400, 'bad_slot');
  if (!slot.free) throw new HttpError(409, 'slot_taken');
  // после переноса клиника подтверждает запись заново
  const row = updateAppointment(a.id, { date, time, status: 'new' }, 'Пациент (Telegram)');
  notifyPatientAction('moved', row).catch(() => {});
  sendJSON(req, res, 200, view(ownAppointment(p, a.id)));
});
