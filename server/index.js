import http from 'node:http';
import path from 'node:path';
import { ROOT, UPLOAD_DIR } from './db.js';
import { sendJSON, serveStatic, APP_HEADERS } from './http.js';
import { HttpError } from './services.js';
import { publicRouter } from './routes-public.js';
import { adminRouter } from './routes-admin.js';
import { appRouter } from './routes-app.js';
import { userFromRequest, ensureAdmin } from './auth.js';
import { seedIfEmpty } from './seed.js';
import { startBot, stopBot } from './bot.js';

const PORT = +process.env.PORT || 3000;
const PUBLIC_DIR = path.join(ROOT, 'public');
const ADMIN_DIR = path.join(ROOT, 'admin');
const APP_DIR = path.join(ROOT, 'public', 'app');

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    const method = req.method === 'HEAD' ? 'GET' : req.method;
    try {
      const isAdminApi = p.startsWith('/api/admin/');
      const router = isAdminApi ? adminRouter : p.startsWith('/api/app/') ? appRouter : publicRouter;
      const m = router.match(method, p);
      if (m) {
        // Защита от CSRF поверх SameSite=Strict: изменяющие запросы к админке только с нашим заголовком
        if (isAdminApi && method !== 'GET' && req.headers['x-requested-with'] !== 'otalor') throw new HttpError(403, 'csrf');
        const ctx = { params: m.params, query: url.searchParams, user: isAdminApi ? userFromRequest(req) : null };
        await m.handler(req, res, ctx);
        return;
      }
      if (p.startsWith('/api/')) throw new HttpError(404, 'not_found');
      if (method !== 'GET') throw new HttpError(405, 'method_not_allowed');

      if (p.startsWith('/uploads/')) { if (serveStatic(req, res, UPLOAD_DIR, p.slice(9), { immutable: true })) return; }
      else if (p === '/admin' || p.startsWith('/admin/')) { if (serveStatic(req, res, ADMIN_DIR, p.slice(7) || '/')) return; }
      else if (p === '/app' || p.startsWith('/app/')) { if (serveStatic(req, res, APP_DIR, p.slice(5) || '/', { headers: APP_HEADERS })) return; }
      else if (p === '/news') { if (serveStatic(req, res, PUBLIC_DIR, 'news.html')) return; }
      else if (serveStatic(req, res, PUBLIC_DIR, p)) return;
      throw new HttpError(404, 'not_found');
    } catch (e) {
      if (res.headersSent) { res.end(); return; }
      if (e instanceof HttpError) {
        if (e.status === 404 && !p.startsWith('/api/') && serveStatic(req, res, PUBLIC_DIR, '404.html', { status: 404 })) return;
        return sendJSON(req, res, e.status, { error: e.message, ...e.extra });
      }
      console.error('[server]', req.method, p, e);
      sendJSON(req, res, 500, { error: 'server_error' });
    }
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  ensureAdmin();
  seedIfEmpty();
  const server = createServer();
  const HOST = process.env.HOST || '';
  server.listen(PORT, HOST || undefined, () => {
    console.log(`otalor запущен: http://${HOST || 'localhost'}:${PORT}   (админка: /admin)`);
    startBot();
  });
  const bye = () => { stopBot(); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
  process.on('SIGINT', bye); process.on('SIGTERM', bye);
}
