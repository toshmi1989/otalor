import fs from 'node:fs';
import path from 'node:path';
import { q, ROOT } from './db.js';
import { Router, readBody, sendJSON, sendHTML, send, parseCookies, clientIp } from './http.js';
import {
  HttpError, getSettings, publicUrl, PUBLIC_SETTING_KEYS, slotsFor, createAppointment, createThread, getThreadByToken, threadMessages, addMessage,
} from './services.js';
import { patientLink } from './bot.js';
import { rateLimit, rateCheck, esc, clip, clinicNow } from './util.js';
import { renderMd } from '../public/js/md.js';
import { formatDate } from '../public/js/datefmt.js';

export const publicRouter = new Router();
const R = publicRouter;
const json = async (req) => {
  const raw = await readBody(req);
  try { return JSON.parse(raw.toString() || '{}'); } catch { throw new HttpError(400, 'bad_json'); }
};
const limit = (req, key, max, win) => { if (!rateLimit(`${key}:${clientIp(req)}`, max, win)) throw new HttpError(429, 'too_many_requests'); };

const NEWS_CARD = 'id, slug, title_ru, title_uz, excerpt_ru, excerpt_uz, cover, published_at, views';

// Проверка живости для платформы и мониторинга: без пароля, ничего не раскрывает; 503, если база недоступна.
R.get('/healthz', (req, res) => {
  try { q.get('SELECT 1 AS ok'); send(req, res, 200, 'ok', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); }
  catch { send(req, res, 503, 'db unavailable', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); }
});

R.get('/api/public', (req, res) => {
  const s = getSettings();
  const settings = Object.fromEntries(PUBLIC_SETTING_KEYS.map((k) => [k, s[k]]));
  sendJSON(req, res, 200, {
    today: clinicNow().date,
    settings,
    staff: q.all('SELECT id,name_ru,name_uz,position_ru,position_uz,bio_ru,bio_uz,photo,experience FROM staff WHERE published=1 ORDER BY sort, id'),
    services: q.all('SELECT id,icon,name_ru,name_uz,desc_ru,desc_uz,price FROM services WHERE published=1 ORDER BY sort, id'),
    news: q.all(`SELECT ${NEWS_CARD} FROM news WHERE published=1 ORDER BY published_at DESC LIMIT 3`),
  }, { 'Cache-Control': 'no-cache' });
});

R.get('/api/news', (req, res, ctx) => {
  const limit_ = Math.min(+ctx.query.get('limit') || 12, 50), offset = Math.max(+ctx.query.get('offset') || 0, 0);
  const items = q.all(`SELECT ${NEWS_CARD} FROM news WHERE published=1 ORDER BY published_at DESC LIMIT ? OFFSET ?`, limit_, offset);
  sendJSON(req, res, 200, { items, total: q.get('SELECT COUNT(*) c FROM news WHERE published=1').c });
});

R.get('/api/news/:slug', (req, res, ctx) => {
  const n = q.get('SELECT * FROM news WHERE slug=? AND published=1', ctx.params.slug);
  if (!n) throw new HttpError(404, 'not_found');
  q.run('UPDATE news SET views=views+1 WHERE id=?', n.id);
  sendJSON(req, res, 200, n);
});

R.get('/api/slots', (req, res, ctx) => {
  limit(req, 'slots', 120, 60e3);
  sendJSON(req, res, 200, slotsFor(ctx.query.get('date'), ctx.query.get('staff') || null));
});

R.post('/api/appointments', async (req, res) => {
  limit(req, 'appt-try', 60, 3600e3); // все попытки (опечатки не должны блокировать пациента; за одним IP может быть много людей)
  const b = await json(req);
  if (b.website) return sendJSON(req, res, 200, { ok: true }); // honeypot: боты заполняют скрытое поле
  if (!rateCheck(`appt:${clientIp(req)}`, 12, 3600e3)) throw new HttpError(429, 'too_many_requests'); // успешные записи с одного IP
  const a = createAppointment(b, 'site');
  rateLimit(`appt:${clientIp(req)}`, 12, 3600e3);
  sendJSON(req, res, 201, { ok: true, id: a.id, date: a.date, time: a.time, tg_url: patientLink(a) });
});

/* ----- чат с клиникой (по секретному токену, который хранится у пациента в браузере) ----- */
R.post('/api/threads', async (req, res) => {
  limit(req, 'thread', 5, 3600e3);
  const b = await json(req);
  if (b.website) return sendJSON(req, res, 200, { ok: true });
  const { token } = createThread(b);
  sendJSON(req, res, 201, { token });
});
R.get('/api/threads/:token', (req, res, ctx) => {
  limit(req, 'thread-read', 240, 60e3);
  const t = getThreadByToken(ctx.params.token);
  if (!t) throw new HttpError(404, 'not_found');
  sendJSON(req, res, 200, { name: t.name, status: t.status, messages: threadMessages(t.id, +ctx.query.get('after') || 0) });
});
R.post('/api/threads/:token/messages', async (req, res, ctx) => {
  limit(req, 'thread-msg', 30, 3600e3);
  const t = getThreadByToken(ctx.params.token);
  if (!t) throw new HttpError(404, 'not_found');
  const b = await json(req);
  const m = addMessage(t.id, 'patient', b.body);
  sendJSON(req, res, 201, m);
});

/* ----- SEO: страница статьи (рендерится на сервере), sitemap, robots ----- */
const articleTpl = () => fs.readFileSync(path.join(ROOT, 'public', 'article.html'), 'utf8');
const fmtDate = (iso, lang) => formatDate(iso, lang, { year: true });

R.get('/news/:slug', (req, res, ctx) => {
  const n = q.get('SELECT * FROM news WHERE slug=? AND published=1', ctx.params.slug);
  if (!n) return sendHTML(req, res, 404, '<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="2;url=/news"><title>404</title><p>Новость не найдена. Возвращаемся…</p>');
  q.run('UPDATE news SET views=views+1 WHERE id=?', n.id);
  const lang = parseCookies(req).lang === 'ru' ? 'ru' : 'uz'; // по умолчанию узбекский, пока посетитель не выбрал RU
  const pick = (k) => (lang === 'uz' && n[`${k}_uz`]) || n[`${k}_ru`];
  const title = pick('title'), excerpt = pick('excerpt') || clip(pick('body').replace(/[#*_\n]+/g, ' '), 160);
  const img = n.cover ? publicUrl() + n.cover : '';
  const html = articleTpl()
    .replaceAll('{{lang}}', lang).replaceAll('{{title}}', esc(title)).replaceAll('{{excerpt}}', esc(excerpt))
    .replaceAll('{{url}}', esc(`${publicUrl()}/news/${n.slug}`)).replaceAll('{{image}}', esc(img))
    .replaceAll('{{date}}', esc(fmtDate(n.published_at, lang))).replaceAll('{{iso}}', esc(n.published_at))
    .replace('{{cover}}', n.cover ? `<img class="art-cover" src="${esc(n.cover)}" alt="${esc(title)}">` : '')
    .replace('{{body}}', renderMd(pick('body')));
  sendHTML(req, res, 200, html);
});

R.get('/sitemap.xml', (req, res) => {
  const urls = ['/', '/news', ...q.all('SELECT slug FROM news WHERE published=1 ORDER BY published_at DESC').map((r) => `/news/${r.slug}`)];
  send(req, res, 200, `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.map((u) => `<url><loc>${esc(publicUrl() + u)}</loc></url>`).join('')}</urlset>`, { 'Content-Type': 'application/xml; charset=utf-8' });
});
R.get('/robots.txt', (req, res) => send(req, res, 200, `User-agent: *\nDisallow: /admin\nDisallow: /app/\nDisallow: /api/\nSitemap: ${publicUrl()}/sitemap.xml\n`, { 'Content-Type': 'text/plain; charset=utf-8' }));
