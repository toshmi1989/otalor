// Сквозные тесты: HTTP API, админка, безопасность, Telegram-бот (через поддельный Telegram).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeTelegram } from './fake-telegram.mjs';

const TOKEN = '123456:TEST';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'otalor-'));
const fake = new FakeTelegram(TOKEN);
const base = await fake.start();
Object.assign(process.env, { DATA_DIR: path.join(tmp, 'data'), UPLOAD_DIR: path.join(tmp, 'up'), ADMIN_PASSWORD: 'Sup3rSecret!', TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_API_BASE: base, PUBLIC_URL: 'https://otalor.test', CLINIC_TZ: 'Asia/Tashkent' });

const { q } = await import('../server/db.js');
const S = await import('../server/services.js');
const { ensureAdmin, createUser } = await import('../server/auth.js');
const { seedIfEmpty } = await import('../server/seed.js');
const { createServer } = await import('../server/index.js');
const bot = await import('../server/bot.js');
const { clinicNow, addDays } = await import('../server/util.js');

let server, url, cookie = '';
const api = async (method, p, body, headers = {}) => {
  const res = await fetch(url + p, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'otalor', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, headers: res.headers };
};
const TOMORROW = addDays(clinicNow().date, 1);

before(async () => {
  ensureAdmin(); seedIfEmpty();
  for (const [k, v] of Object.entries({ work_days: '0,1,2,3,4,5,6', work_start: '00:00', work_end: '23:30', slot_min: '30' })) S.setSetting(k, v); // не зависим от часов суток
  server = createServer(); await new Promise((r) => server.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${server.address().port}`;
  await bot.startBot();
});
after(() => { bot.stopBot(); fake.stop(); server.close(); server.closeAllConnections?.(); setTimeout(() => process.exit(0), 100); });

/* ---------------- публичное API ---------------- */
test('публичное API: данные для сайта и слоты', async () => {
  const r = await api('GET', '/api/public');
  assert.equal(r.status, 200);
  assert.ok(r.data.staff.length >= 6 && r.data.services.length >= 8 && r.data.news.length >= 3);
  assert.ok(!('bot_username' in r.data.settings) || typeof r.data.settings.bot_username === 'string');
  const slots = await api('GET', `/api/slots?date=${TOMORROW}`);
  assert.ok(slots.data.length > 10 && slots.data.every((s) => s.free));
  assert.equal((await api('GET', '/api/slots?date=garbage')).status, 400);
});

test('запись: валидация, занятый слот, дубль, honeypot', async () => {
  const good = { name: 'Алишер', phone: '90 111-22-33', date: TOMORROW, time: '10:00', service_id: 1 };
  assert.equal((await api('POST', '/api/appointments', { ...good, phone: '123' })).data.error, 'bad_phone');
  assert.equal((await api('POST', '/api/appointments', { ...good, name: 'A' })).data.error, 'bad_name');
  assert.equal((await api('POST', '/api/appointments', { ...good, time: '10:07' })).data.error, 'bad_slot');
  assert.equal((await api('POST', '/api/appointments', { ...good, date: addDays(clinicNow().date, -1) })).data.error, 'bad_slot');
  const bot_ = await api('POST', '/api/appointments', { ...good, website: 'http://spam' });
  assert.equal(bot_.status, 200); // молча «принимаем», но не создаём
  assert.equal(q.get('SELECT COUNT(*) c FROM appointments').c, 0);
  const ok = await api('POST', '/api/appointments', good);
  assert.equal(ok.status, 201);
  assert.equal(q.get('SELECT phone FROM appointments WHERE id=?', ok.data.id).phone, '+998901112233');
  // тот же врач и время — слот занят
  const staff1 = { ...good, name: 'Другой', phone: '+998935556677', staff_id: 1 };
  const first = await api('POST', '/api/appointments', staff1);
  assert.equal(first.status, 201);
  assert.equal((await api('POST', '/api/appointments', { ...staff1, phone: '+998977778899' })).data.error, 'slot_taken');
  const slot = (await api('GET', `/api/slots?date=${TOMORROW}&staff=1`)).data.find((s) => s.time === '10:00');
  assert.equal(slot.free, false);
});

test('XSS: имя пациента не попадает в HTML как разметка (проверка отдачи SSR статьи)', async () => {
  const t = q.get(`SELECT slug FROM news LIMIT 1`).slug;
  q.run(`UPDATE news SET title_ru=? WHERE slug=?`, '<script>alert(1)</script> Заголовок', t);
  const r = await api('GET', `/news/${t}`, undefined, { Cookie: 'lang=ru' });
  assert.equal(r.status, 200);
  assert.ok(!r.data.includes('<script>alert(1)</script>'));
  assert.ok(r.data.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(r.data.includes('og:title'));
  q.run(`UPDATE news SET title_ru=? WHERE slug=?`, 'OTA LOR CLINIC открывает двери: ЛОР-помощь с отцовской заботой', t);
  // узбекская версия: даты написаны вручную (локаль uz-UZ есть не везде и давала «M12 9, Wed»)
  const uz = await api('GET', `/news/${t}`, undefined, { Cookie: 'lang=uz' });
  const dflt = await api('GET', `/news/${t}`, undefined, { Cookie: '' }); // язык по умолчанию — узбекский
  assert.match(dflt.data, /<html lang="uz"/);
  assert.match((await api('GET', `/news/${t}`, undefined, { Cookie: 'lang=ru' })).data, /<html lang="ru"/);
  assert.match(uz.data, /\d{1,2}-(yanvar|fevral|mart|aprel|may|iyun|iyul|avgust|sentabr|oktabr|noyabr|dekabr), \d{4}-yil/);
});

/* ---------------- чат ---------------- */
test('чат: пациент пишет, регистратура отвечает, токен — единственный ключ', async () => {
  const c = await api('POST', '/api/threads', { name: 'Зарина', phone: '', message: 'Принимает ли детский ЛОР в субботу?' });
  assert.equal(c.status, 201); const token = c.data.token;
  assert.equal((await api('GET', '/api/threads/wrong-token')).status, 404);
  assert.equal((await api('POST', '/api/threads', { name: 'X', message: 'hi' })).data.error, 'bad_name');
  const th = q.get('SELECT * FROM threads WHERE token=?', token);
  assert.equal(th.unread_staff, 1);
  S.addMessage(th.id, 'staff', 'Да, по субботам принимаем до 14:00', null, 'Тест');
  const poll = await api('GET', `/api/threads/${token}?after=0`);
  assert.equal(poll.data.messages.length, 2);
  assert.equal(poll.data.messages[1].sender, 'staff');
  assert.ok(!JSON.stringify(poll.data).includes(token)); // токен не утекает в ответах
  assert.equal(q.get('SELECT unread_staff FROM threads WHERE id=?', th.id).unread_staff, 0);
});

/* ---------------- админка и безопасность ---------------- */
test('админка: вход, CSRF, роли', async () => {
  assert.equal((await api('GET', '/api/admin/stats')).status, 401);
  assert.equal((await api('POST', '/api/admin/login', { login: 'admin', password: 'nope' })).status, 401);
  const noCsrf = await fetch(url + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ login: 'admin', password: 'Sup3rSecret!' }) });
  assert.equal(noCsrf.status, 403);
  const login = await api('POST', '/api/admin/login', { login: 'admin', password: 'Sup3rSecret!' });
  assert.equal(login.status, 200);
  const sc = login.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
  cookie = sc.split(';')[0];
  assert.equal((await api('GET', '/api/admin/stats')).status, 200);

  // регистратура не должна управлять сотрудниками и настройками
  createUser({ login: 'reg1', name: 'Регистратор', role: 'reception', password: 'password123' });
  createUser({ login: 'doc1', name: 'Доктор', role: 'doctor', password: 'password123', staff_id: 1 });
  const admin = cookie;
  const reg = (await api('POST', '/api/admin/login', { login: 'reg1', password: 'password123' })).headers.get('set-cookie').split(';')[0];
  cookie = reg;
  assert.equal((await api('GET', '/api/admin/users')).status, 403);
  assert.equal((await api('PUT', '/api/admin/settings', { phone: '1' })).status, 403);
  assert.equal((await api('POST', '/api/admin/staff', { name_ru: 'X' })).status, 403);
  assert.equal((await api('GET', '/api/admin/appointments')).status, 200);
  const doc = (await api('POST', '/api/admin/login', { login: 'doc1', password: 'password123' })).headers.get('set-cookie').split(';')[0];
  cookie = doc;
  assert.equal((await api('GET', '/api/admin/threads')).status, 403);
  const mine = await api('GET', '/api/admin/appointments');
  assert.ok(mine.data.every((a) => a.staff_id === 1)); // врач видит только свои записи
  cookie = admin;
});

test('админка: новости CRUD, загрузка картинок (только настоящие), настройки', async () => {
  const n = await api('POST', '/api/admin/news', { title_ru: 'Тестовая новость «Ёж»', body_ru: 'Текст **жирный**\n\n- пункт', published: true });
  assert.equal(n.status, 201); assert.match(n.data.slug, /^testovaya-novost/);
  assert.equal((await api('GET', '/api/news')).data.items[0].slug, n.data.slug);
  await api('PUT', `/api/admin/news/${n.data.id}`, { published: false });
  assert.ok(!(await api('GET', '/api/news')).data.items.some((x) => x.slug === n.data.slug));
  assert.equal((await api('GET', `/news/${n.data.slug}`)).status, 404); // черновик не виден
  assert.equal((await api('POST', '/api/admin/news', { title_ru: '' })).data.error, 'required_title_ru');
  // cover допускает только /uploads/…
  const evil = await api('POST', '/api/admin/news', { title_ru: 'evil', cover: 'javascript:alert(1)' });
  assert.equal(evil.data.cover, '');
  // загрузка: SVG и «PNG» с неверным содержимым отклоняются
  const svg = `data:image/png;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`;
  assert.equal((await api('POST', '/api/admin/upload', { data: svg })).data.error, 'bad_image');
  const png = `data:image/png;base64,${Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64').toString('base64')}`;
  const up = await api('POST', '/api/admin/upload', { data: png });
  assert.equal(up.status, 201); assert.match(up.data.url, /^\/uploads\/[\w-]+\.png$/);
  const served = await fetch(url + up.data.url); assert.equal(served.status, 200); assert.equal(served.headers.get('content-type'), 'image/png');
  // path traversal
  assert.equal((await fetch(url + '/uploads/..%2f..%2fpackage.json')).status, 404);
  assert.equal((await fetch(url + '/..%2fserver/db.js')).status, 404);
  // настройки валидируются
  assert.equal((await api('PUT', '/api/admin/settings', { work_start: '25:99' })).data.error, 'bad_work_start');
  assert.equal((await api('PUT', '/api/admin/settings', { map_url: 'javascript:1' })).data.error, 'bad_map_url');
});

/* ---------------- Telegram-бот ---------------- */
const ADMIN_CHAT = 555, DOC_CHAT = 777;
const mid = (re, chat = ADMIN_CHAT) => fake.lastTo(chat, re)?.message_id;

test('бот: чужим — отказ, привязка по одноразовому коду', async () => {
  fake.text(999, '/today');
  await fake.waitFor(() => fake.lastTo(999, /подтвердите номер|Чтобы писать в клинику/));
  fake.text(999, '/start LWRONGCODE');
  await fake.waitFor(() => fake.lastTo(999, /недействителен/));
  const adm = q.get(`SELECT id FROM users WHERE login='admin'`);
  const { code, url: link } = bot.createLinkCode(adm.id);
  assert.match(link, /^https:\/\/t\.me\/otalor_test_bot\?start=L/);
  fake.text(ADMIN_CHAT, `/start ${code}`);
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Готово/));
  assert.equal(q.get('SELECT tg_chat_id FROM users WHERE id=?', adm.id).tg_chat_id, ADMIN_CHAT);
  fake.text(888, `/start ${code}`); // код одноразовый
  await fake.waitFor(() => fake.lastTo(888, /недействителен/));
  // врач
  const d = q.get(`SELECT id FROM users WHERE login='doc1'`);
  fake.text(DOC_CHAT, `/start ${bot.createLinkCode(d.id).code}`);
  await fake.waitFor(() => fake.lastTo(DOC_CHAT, /Готово/));
});

test('бот: новая запись → уведомление с кнопками → подтверждение из Telegram', async () => {
  const before = fake.sent.length;
  const a = S.createAppointment({ name: 'Бахтиёр', phone: '+998909998877', date: TOMORROW, time: '12:00', staff_id: 1, service_id: 2 });
  const note = await fake.waitFor(() => fake.sent.slice(before).find((s) => s.chat_id === ADMIN_CHAT && /Новая запись/.test(s.text)));
  assert.match(note.text, /Бахтиёр/);
  const datas = note.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(datas.includes(`a:ok:${a.id}`) && datas.includes(`a:no:${a.id}`));
  // врач Азимов (staff_id=1) тоже уведомлён, а врач другого профиля — нет
  assert.ok(fake.sent.slice(before).some((s) => s.chat_id === DOC_CHAT && /Новая запись/.test(s.text)));
  fake.click(ADMIN_CHAT, note.message_id, `a:ok:${a.id}`);
  await fake.waitFor(() => S.getAppointment(a.id).status === 'confirmed');
  await fake.waitFor(() => fake.edits.some((e) => e.message_id === note.message_id && /подтверждена/.test(e.text)));
  assert.match(q.get('SELECT text FROM activity ORDER BY id DESC LIMIT 1').text, /confirmed/);
});

test('бот: врач не может трогать чужие записи', async () => {
  const other = S.createAppointment({ name: 'Чужой пациент', phone: '+998901010101', date: TOMORROW, time: '13:00', staff_id: 3, service_id: 1 });
  fake.click(DOC_CHAT, 5000, `a:ok:${other.id}`);
  await fake.waitFor(() => fake.answers.some((a) => /недоступна/.test(a.text || '')));
  assert.equal(S.getAppointment(other.id).status, 'new');
  fake.text(DOC_CHAT, '/inbox');
  await fake.waitFor(() => fake.lastTo(DOC_CHAT, /для регистратуры/));
});

test('бот: перенос записи с проверкой свободного слота и заметка', async () => {
  const a = S.createAppointment({ name: 'Перенос Тест', phone: '+998901231212', date: TOMORROW, time: '15:00', service_id: 1 });
  const note = await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Перенос Тест/));
  fake.click(ADMIN_CHAT, note.message_id, `a:mv:${a.id}`);
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Новое время/));
  fake.text(ADMIN_CHAT, 'ерунда');
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Не понял формат/));
  fake.text(ADMIN_CHAT, 'завтра 16:30');
  await fake.waitFor(() => S.getAppointment(a.id).time === '16:30');
  assert.equal(S.getAppointment(a.id).date, TOMORROW);
  fake.click(ADMIN_CHAT, note.message_id, `a:note:${a.id}`);
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /заметку/));
  fake.text(ADMIN_CHAT, 'Аллергия на пенициллин');
  await fake.waitFor(() => S.getAppointment(a.id).note === 'Аллергия на пенициллин');
});

test('бот: сообщение пациента → ответ reply из Telegram доходит до пациента на сайте', async () => {
  const { thread, token } = S.createThread({ name: 'Малика', phone: '+998933334455', message: 'Сколько стоит осмотр?' });
  const n = await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Малика/));
  assert.ok(n.reply_markup.inline_keyboard.flat().some((b) => b.callback_data === `t:rep:${thread.id}`));
  assert.ok(!fake.lastTo(DOC_CHAT, /Малика/)); // врачам чат пациентов не показывается
  fake.text(ADMIN_CHAT, 'Здравствуйте, Малика! Осмотр — по прайсу, уточним по телефону.', { reply_to_message: { message_id: n.message_id } });
  await fake.waitFor(() => S.threadMessages(thread.id).some((m) => m.sender === 'staff'));
  const poll = await api('GET', `/api/threads/${token}`);
  assert.match(poll.data.messages.at(-1).body, /Осмотр — по прайсу/);
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Режим диалога/));
  // режим диалога: следующее сообщение тоже уходит пациенту
  fake.text(ADMIN_CHAT, 'И приходите без очереди.');
  await fake.waitFor(() => S.threadMessages(thread.id).length === 3);
  fake.text(ADMIN_CHAT, '/stop');
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /отменено/));
  fake.text(ADMIN_CHAT, 'это уже не пациенту');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(S.threadMessages(thread.id).length, 3);
});

test('бот: /today, /find, /stats, настройки уведомлений', async () => {
  const b = fake.sent.length;
  fake.text(ADMIN_CHAT, '📅 Сегодня');
  await fake.waitFor(() => fake.sent.slice(b).some((s) => s.chat_id === ADMIN_CHAT && /На сегодня|Записей|записей нет/i.test(s.text) || /сегодня/.test(s.text || '')));
  fake.text(ADMIN_CHAT, '/find 9099988');
  const found = await fake.waitFor(() => fake.sent.slice(b).find((s) => /Найдено записей/.test(s.text)));
  assert.match(found.reply_markup.inline_keyboard[0][0].text, /Бахтиёр/);
  fake.text(ADMIN_CHAT, '/find никого-такого');
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Никого не нашёл/));
  fake.text(ADMIN_CHAT, '/stats');
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Сводка/));
  fake.text(ADMIN_CHAT, '/settings');
  const st = await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Уведомления/));
  fake.click(ADMIN_CHAT, st.message_id, 's:msg');
  await fake.waitFor(() => JSON.parse(q.get(`SELECT notify FROM users WHERE login='admin'`).notify).msg === false);
  // выключили сообщения → новое обращение не приходит
  const n0 = fake.sent.length;
  S.createThread({ name: 'Тихий', message: 'не должен прийти' });
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(!fake.sent.slice(n0).some((s) => s.chat_id === ADMIN_CHAT && /Тихий/.test(s.text)));
  fake.click(ADMIN_CHAT, st.message_id, 's:msg');
  await fake.waitFor(() => JSON.parse(q.get(`SELECT notify FROM users WHERE login='admin'`).notify).msg === true);
});

test('бот: публикация новости из Telegram (заголовок → текст → фото → публикация)', async () => {
  fake.text(ADMIN_CHAT, '/news');
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Напишите заголовок/));
  fake.text(ADMIN_CHAT, 'Сезон простуд: как не пропустить отит');
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Теперь текст/));
  fake.text(ADMIN_CHAT, 'Боль в ухе у ребёнка — повод показаться врачу.\n\n- не греть\n- не капать самостоятельно');
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /обложку/));
  fake.photo(ADMIN_CHAT);
  const prev = await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /с обложкой/));
  fake.click(ADMIN_CHAT, prev.message_id, 'n:pub');
  const news = await fake.waitFor(() => q.get(`SELECT * FROM news WHERE title_ru LIKE 'Сезон простуд%'`));
  assert.equal(news.published, 1); assert.match(news.cover, /^\/uploads\/.+\.png$/);
  assert.ok(fs.existsSync(path.join(tmp, 'up', path.basename(news.cover))));
  await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Опубликовано: https:\/\/otalor\.test\/news\//));
  // врач не может публиковать
  fake.text(DOC_CHAT, '/news');
  await fake.waitFor(() => fake.lastTo(DOC_CHAT, /Нет доступа/));
});

test('бот: напоминание о приёме врачу, утренняя сводка, пинг «пациент ждёт»', async () => {
  const now = clinicNow();
  const m = (+now.time.slice(0, 2)) * 60 + (+now.time.slice(3)) + 10;
  if (m >= 24 * 60) return; // граница суток — пропускаем, чтобы тест не был флаки
  const t = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  const ts = new Date().toISOString();
  const r = q.run(`INSERT INTO appointments(name,phone,service_id,staff_id,date,time,status,source,created_at,updated_at) VALUES('Скоро Придёт','+998900000001',1,1,?,?,'confirmed','phone',?,?)`, now.date, t, ts, ts);
  const b = fake.sent.length;
  await bot._tick();
  const rem = fake.sent.slice(b).find((s) => s.chat_id === DOC_CHAT && /Через \d+ мин приём/.test(s.text));
  assert.ok(rem, 'врач получил напоминание');
  assert.ok(!fake.sent.slice(b).some((s) => s.chat_id === ADMIN_CHAT && /Через \d+ мин/.test(s.text)), 'админу не дублируем, если есть врач');
  assert.equal(q.get('SELECT reminded FROM appointments WHERE id=?', r.lastInsertRowid).reminded, 1);
  const b2 = fake.sent.length; await bot._tick();
  assert.ok(!fake.sent.slice(b2).some((s) => /Через \d+ мин/.test(s.text)), 'повторно не напоминаем');

  // утренняя сводка — раз в день
  const dm = (+now.time.slice(0, 2)) * 60 + (+now.time.slice(3)) - 5;
  if (dm < 0) return; // сразу после полуночи — пропускаем, чтобы не было флаки
  S.setSetting('digest_time', `${String(Math.floor(dm / 60)).padStart(2, '0')}:${String(dm % 60).padStart(2, '0')}`); S.setSetting('last_digest_date', '');
  const b3 = fake.sent.length; await bot._tick();
  assert.ok(fake.sent.slice(b3).some((s) => s.chat_id === ADMIN_CHAT && /Доброе утро/.test(s.text)));
  assert.ok(fake.sent.slice(b3).some((s) => s.chat_id === DOC_CHAT && /Доброе утро/.test(s.text)));
  const b4 = fake.sent.length; await bot._tick();
  assert.ok(!fake.sent.slice(b4).some((s) => /Доброе утро/.test(s.text)), 'сводка не дублируется');

  // пинг: сообщение висит без ответа дольше порога
  const { thread } = S.createThread({ name: 'Ждёт Ответа', message: 'Алло?' });
  q.run('UPDATE threads SET last_at=? WHERE id=?', new Date(Date.now() - 20 * 60e3).toISOString(), thread.id);
  const b5 = fake.sent.length; await bot._tick();
  assert.ok(fake.sent.slice(b5).some((s) => s.chat_id === ADMIN_CHAT && /Ждёт Ответа.*ждёт ответа/.test(s.text)));
});

test('бот: объявление всем сотрудникам (только админ) и отвязка', async () => {
  fake.text(DOC_CHAT, '/broadcast привет');
  await fake.waitFor(() => fake.lastTo(DOC_CHAT, /Нет доступа/));
  fake.text(ADMIN_CHAT, '/broadcast Завтра планёрка в 8:45 <b>');
  const c = await fake.waitFor(() => fake.lastTo(ADMIN_CHAT, /Отправить всем/));
  fake.click(ADMIN_CHAT, c.message_id, 'b:send');
  await fake.waitFor(() => fake.lastTo(DOC_CHAT, /планёрка в 8:45 &lt;b&gt;/)); // спецсимволы экранированы
  fake.text(DOC_CHAT, '/unlink');
  await fake.waitFor(() => !q.get(`SELECT tg_chat_id FROM users WHERE login='doc1'`).tg_chat_id);
  fake.text(DOC_CHAT, '/today');
  await fake.waitFor(() => fake.sent.filter((s) => s.chat_id === DOC_CHAT && /Чтобы писать в клинику/.test(s.text)).length >= 1); // отвязанный врач теперь «чужой»: служебных данных не получает
});

/* ---------------- напоминания пациентам в Telegram ---------------- */
const P1 = 4001, P2 = 4002, P3 = 4003;
const since = (n, chat, re) => fake.sent.slice(n).find((s) => s.chat_id === chat && re.test(s.text));
const at = (mins) => {
  const n = clinicNow(), t = (+n.time.slice(0, 2)) * 60 + (+n.time.slice(3)) + mins;
  return { date: addDays(n.date, Math.floor(t / 1440)), time: `${String(Math.floor((t % 1440) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}` };
};
const mkAppt = (mins, extra = {}) => {
  const w = at(mins), ts = new Date().toISOString(), tok = `tok${Math.random().toString(36).slice(2)}${Date.now()}`;
  const r = q.run(`INSERT INTO appointments(name,phone,service_id,staff_id,date,time,status,source,lang,pt_token,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    extra.name || 'Пациент Тест', extra.phone || '+998900000099', 1, extra.staff_id ?? 2, w.date, w.time, extra.status || 'confirmed', 'phone', extra.lang || 'ru', tok, ts, ts);
  return { ...S.getAppointment(r.lastInsertRowid), pt_token: tok };
};
const link = async (chat, a) => { const n = fake.sent.length; fake.text(chat, `/start a_${a.pt_token}`); return fake.waitFor(() => since(n, chat, /./)); };

test('пациент: запись с сайта отдаёт ссылку, токен не светится в админ-API, чужой/левый токен не работает', async () => {
  const r = await api('POST', '/api/appointments', { name: 'Дильшод', phone: '+998901112200', date: TOMORROW, time: '18:00', service_id: 1, lang: 'ru' });
  assert.equal(r.status, 201);
  assert.match(r.data.tg_url, /^https:\/\/t\.me\/otalor_test_bot\?start=a_[\w-]{16}$/);
  const token = r.data.tg_url.split('a_')[1];
  const list = (await api('GET', '/api/admin/appointments?q=Дильшод')).data;
  assert.equal(list.length, 1); assert.equal(list[0].pt_linked, false);
  assert.ok(!JSON.stringify(list).includes(token), 'секрет привязки не уходит в список записей');
  assert.equal((await api('GET', `/api/admin/appointments/${r.data.id}/tg-link`)).data.url, r.data.tg_url);

  let n = fake.sent.length; fake.text(P1, '/start a_nonexistent_token_123');
  await fake.waitFor(() => since(n, P1, /недействительна/));
  n = fake.sent.length; fake.text(P1, `/start a_${token}`);
  const ok = await fake.waitFor(() => since(n, P1, /Напоминания подключены/));
  assert.match(ok.text, /Дильшод|18:00/); assert.match(ok.text, /18:00/);
  const kbd = ok.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
  assert.ok(kbd.includes(`p:ack:${r.data.id}`) && kbd.includes(`p:cx:${r.data.id}`) && kbd.includes(`p:mv:${r.data.id}`));
  assert.equal(S.getAppointment(r.data.id).pt_chat_id, P1);
  assert.equal((await api('GET', '/api/admin/appointments?q=Дильшод')).data[0].pt_linked, true);
  // ссылку нельзя «увести» в другой чат
  n = fake.sent.length; fake.text(P2, `/start a_${token}`);
  await fake.waitFor(() => since(n, P2, /уже подключена к другому/));
  assert.equal(S.getAppointment(r.data.id).pt_chat_id, P1);
});

test('пациент: персонал подтверждает/переносит/отменяет → пациент узнаёт сам', async () => {
  const a = mkAppt(60 * 30, { status: 'new', staff_id: 3 }); await link(P2, a);
  let n = fake.sent.length;
  S.updateAppointment(a.id, { status: 'confirmed' }, 'Регистратура');
  await fake.waitFor(() => since(n, P2, /Клиника подтвердила/));
  n = fake.sent.length;
  const w = at(60 * 31);
  S.updateAppointment(a.id, { date: w.date, time: w.time }, 'Регистратура');
  const mv = await fake.waitFor(() => since(n, P2, /Ваша запись изменена/));
  assert.ok(mv.text.includes(w.time));
  n = fake.sent.length;
  S.updateAppointment(a.id, { status: 'cancelled' }, 'Регистратура');
  await fake.waitFor(() => since(n, P2, /отменена клиникой/));
  // отменённая запись больше не напоминает и кнопки не работают
  S.setSetting('pt_day_h', '100');
  n = fake.sent.length; await bot._tick();
  assert.ok(!since(n, P2, /напоминаем|Скоро приём/i));
  S.setSetting('pt_day_h', '24');
  fake.click(P2, 1, `p:ack:${a.id}`);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(S.getAppointment(a.id).pt_ack, 0);
});

test('пациент: напоминания за сутки и за пару часов — по одному разу, без «догонов»', async () => {
  S.setSetting('pt_remind', '1'); S.setSetting('pt_day_h', '24'); S.setSetting('pt_soon_h', '2');
  const a = mkAppt(26 * 60); await link(P3, a);             // до приёма 26 ч — вне окна «за сутки»
  assert.equal(S.getAppointment(a.id).rem_day, 0);
  let n = fake.sent.length; await bot._tick();
  assert.ok(!since(n, P3, /./), 'рано — тишина');
  S.setSetting('pt_day_h', '30');                           // «наступили» сутки
  n = fake.sent.length; await bot._tick();
  const d1 = await fake.waitFor(() => since(n, P3, /Напоминаем о приёме/));
  assert.ok(d1.reply_markup.inline_keyboard.flat().length === 3);
  n = fake.sent.length; await bot._tick();
  assert.ok(!since(n, P3, /./), 'повтор не шлём');
  S.setSetting('pt_day_h', '24');
  // перенос на «через 90 минут»: флаги сброшены, приходит уведомление и затем «скоро приём»
  const w = at(90); n = fake.sent.length;
  S.updateAppointment(a.id, { date: w.date, time: w.time }, 'Регистратура');
  await fake.waitFor(() => since(n, P3, /Ваша запись изменена/));
  assert.equal(S.getAppointment(a.id).rem_soon, 0);
  n = fake.sent.length; await bot._tick();
  await fake.waitFor(() => since(n, P3, /Скоро приём/));
  n = fake.sent.length; await bot._tick();
  assert.ok(!since(n, P3, /./));
  // запись, поставленная «впритык» (до приёма 100 мин), получает только «скоро», а не оба сообщения
  const b = mkAppt(100, { phone: '+998900000077' }); q.run('UPDATE appointments SET pt_chat_id=? WHERE id=?', P3, b.id);
  S.setSetting('pt_soon_h', '3');
  n = fake.sent.length; await bot._tick();
  await fake.waitFor(() => since(n, P3, /Скоро приём/));
  assert.ok(!since(n, P3, /Напоминаем о приёме/));
  S.setSetting('pt_soon_h', '2');
  // выключатель
  const c = mkAppt(60, { phone: '+998900000066' }); q.run('UPDATE appointments SET pt_chat_id=? WHERE id=?', P3, c.id);
  S.setSetting('pt_remind', '0'); n = fake.sent.length; await bot._tick();
  assert.ok(!since(n, P3, /./), 'при выключенной настройке — тишина');
  S.setSetting('pt_remind', '1');
});

test('пациент: кнопки «Приду», «Перенести», «Не смогу» → персонал получает сигнал', async () => {
  const a = mkAppt(8 * 60, { name: 'Шахноза', staff_id: 4 }); await link(P1, a);
  const cardMsg = fake.lastTo(P1, /Напоминания подключены/).message_id;
  let n = fake.sent.length;
  fake.click(P1, cardMsg, `p:ack:${a.id}`);
  await fake.waitFor(() => S.getAppointment(a.id).pt_ack === 1);
  const toStaff = await fake.waitFor(() => since(n, ADMIN_CHAT, /Пациент подтвердил приход/));
  assert.match(toStaff.text, /Шахноза/);
  // чужой чат не может нажимать кнопки этой записи
  fake.click(P2, 7, `p:cx:${a.id}`); fake.click(P2, 7, `p:cxy:${a.id}`);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(S.getAppointment(a.id).status, 'confirmed');
  // «Перенести»: один сигнал персоналу, не спамим при повторных нажатиях
  n = fake.sent.length;
  fake.click(P1, cardMsg, `p:mv:${a.id}`); fake.click(P1, cardMsg, `p:mv:${a.id}`);
  await fake.waitFor(() => since(n, ADMIN_CHAT, /просит перенести/));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(fake.sent.slice(n).filter((s) => s.chat_id === ADMIN_CHAT && /просит перенести/.test(s.text)).length, 1);
  // «Не смогу»: сначала подтверждение, потом отмена, персонал уведомлён, пациенту не приходит «отменена клиникой»
  fake.click(P1, cardMsg, `p:cx:${a.id}`);
  await fake.waitFor(() => fake.edits.some((e) => e.message_id === cardMsg && /Точно отменить/.test(e.text)));
  assert.equal(S.getAppointment(a.id).status, 'confirmed', 'пока не подтвердил — запись жива');
  n = fake.sent.length;
  fake.click(P1, cardMsg, `p:cxy:${a.id}`);
  await fake.waitFor(() => S.getAppointment(a.id).status === 'cancelled');
  await fake.waitFor(() => since(n, ADMIN_CHAT, /Пациент отменил запись/));
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!since(n, P1, /отменена клиникой/));
  assert.match(q.get('SELECT text FROM activity WHERE text LIKE ? ORDER BY id DESC LIMIT 1', `%#${a.id}%`).text, /cancelled/);
});

test('пациент: узбекский язык, /my, /stop, неизвестный чат', async () => {
  const a = mkAppt(5 * 60, { lang: 'uz', name: 'Otabek' });
  let n = fake.sent.length; fake.text(5001, `/start a_${a.pt_token}`);
  const m = await fake.waitFor(() => since(n, 5001, /Eslatmalar yoqildi/));
  assert.match(m.text, /bugun|ertaga|yak|dush|sesh|chor|pay|juma|shan/);
  assert.ok(m.reply_markup.inline_keyboard.flat().some((b) => /Kelaman/.test(b.text)));
  n = fake.sent.length; fake.text(5001, '/my');
  await fake.waitFor(() => since(n, 5001, /OTA LOR CLINIC qabuliga yozilish/));
  n = fake.sent.length; fake.text(5001, '/help');
  await fake.waitFor(() => since(n, 5001, /OTA LOR CLINIC<\/b> botiman/));
  n = fake.sent.length; fake.text(5001, '/stop');
  await fake.waitFor(() => since(n, 5001, /eslatmalar o‘chirildi/));
  assert.equal(S.getAppointment(a.id).pt_mute, 1); assert.equal(S.getAppointment(a.id).pt_chat_id, 5001);
  // заглушённому пациенту не шлём ни напоминаний, ни уведомлений об изменениях
  n = fake.sent.length; S.setSetting('pt_day_h', '100'); await bot._tick(); S.setSetting('pt_day_h', '24');
  S.updateAppointment(a.id, { status: 'confirmed' }, 'Регистратура'); await new Promise((r) => setTimeout(r, 250));
  assert.ok(!since(n, 5001, /напоминаем|Скоро|подтвердила/i));
  n = fake.sent.length; fake.text(5001, '/on'); await fake.waitFor(() => since(n, 5001, /yoqildi/));
  assert.equal(S.getAppointment(a.id).pt_mute, 0);
  fake.text(5001, '/stop'); await fake.waitFor(() => S.getAppointment(a.id).pt_mute === 1);
  n = fake.sent.length; fake.text(5001, 'Savolim bor');
  await fake.waitFor(() => since(n, 5001, /Klinikaga yubordik/)); // /stop отключает напоминания, но не чат
  // чат без записей получает дружелюбную справку на двух языках, а не «служебный бот»
  n = fake.sent.length; fake.text(5999, 'здравствуйте');
  const h = await fake.waitFor(() => since(n, 5999, /./));
  assert.match(h.text, /Чтобы писать в клинику/); assert.match(h.text, /tasdiqlang/); assert.ok(!/служебный/.test(h.text));
  // и по-прежнему не получает ничего служебного
  n = fake.sent.length; fake.text(5999, '/today'); await new Promise((r) => setTimeout(r, 250));
  assert.ok(!since(n, 5999, /Сегодня|записей/i));
});

test('настройки напоминаний: валидация, миграция старой базы', async () => {
  assert.equal((await api('PUT', '/api/admin/settings', { pt_day_h: '2', pt_soon_h: '5' })).data.error, 'bad_pt_soon_h');
  assert.equal((await api('PUT', '/api/admin/settings', { pt_day_h: '999' })).data.error, 'bad_pt_day_h');
  assert.equal((await api('PUT', '/api/admin/settings', { pt_remind: 'yes' })).data.error, 'bad_pt_remind');
  assert.equal((await api('PUT', '/api/admin/settings', { pt_day_h: '24', pt_soon_h: '2', pt_remind: '1' })).status, 200);
  // база, созданная до обновления (без новых колонок), должна открыться и дополниться
  const { spawnSync } = await import('node:child_process');
  const { DatabaseSync } = await import('node:sqlite');
  const file = path.join(tmp, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE appointments (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, phone TEXT NOT NULL, service_id INTEGER, staff_id INTEGER, date TEXT NOT NULL, time TEXT NOT NULL, comment TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'new', note TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT 'site', reminded INTEGER NOT NULL DEFAULT 0, lang TEXT NOT NULL DEFAULT 'ru', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    INSERT INTO appointments(name,phone,date,time,created_at,updated_at) VALUES('Старая','+998900000001','2030-01-01','10:00','x','x');`);
  old.close();
  const code = `import { q } from '${path.resolve('server/db.js')}'; import { getAppointment } from '${path.resolve('server/services.js')}'; import { patientLink } from '${path.resolve('server/bot.js')}';
    const a = getAppointment(1); console.log(JSON.stringify({ name: a.name, rem_day: a.rem_day, pt_ack: a.pt_ack, pt_chat_id: a.pt_chat_id, link: patientLink(a), tok: !!q.get('SELECT pt_token FROM appointments WHERE id=1').pt_token }));`;
  const r = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', code], { env: { ...process.env, DB_FILE: file, TELEGRAM_BOT_TOKEN: '' }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.deepEqual({ name: out.name, rem_day: out.rem_day, pt_ack: out.pt_ack, pt_chat_id: out.pt_chat_id, link: out.link }, { name: 'Старая', rem_day: 0, pt_ack: 0, pt_chat_id: null, link: null });
});

/* ---------------- чат пациента с клиникой в боте ---------------- */
const threadOf = (chat) => q.get('SELECT * FROM threads WHERE tg_chat_id=? ORDER BY id DESC LIMIT 1', chat);
const msgsOf = (id) => q.all('SELECT sender, body FROM messages WHERE thread_id=? ORDER BY id', id);

test('чат в боте: сообщение → обращение у персонала → ответ из Telegram и из админки возвращается пациенту', async () => {
  const a = mkAppt(6 * 60, { name: 'Гулнора', phone: '+998901000111' }); await link(6001, a);
  let n = fake.sent.length;
  fake.text(6001, 'Здравствуйте! Ребёнку 4 года, болит ухо. Можно прийти без записи?');
  const ack = await fake.waitFor(() => since(n, 6001, /Передали в клинику/));
  assert.match(ack.text, /103/, 'в подтверждении есть предупреждение, что это не экстренная связь');
  const notice = await fake.waitFor(() => since(n, ADMIN_CHAT, /Гулнора.*Telegram/s));
  assert.match(notice.text, /болит ухо/); assert.match(notice.text, /ответ уйдёт пациенту в Telegram/);
  const th = threadOf(6001);
  assert.equal(th.name, 'Гулнора'); assert.equal(th.phone, '+998901000111'); assert.equal(th.unread_staff, 1);
  // вторая реплика подряд — без второго «передали»
  n = fake.sent.length; fake.text(6001, 'Температуры нет.');
  await fake.waitFor(() => msgsOf(th.id).length === 2);
  await new Promise((r) => setTimeout(r, 200));
  assert.ok(!since(n, 6001, /Передали/));
  // ответ регистратуры из Telegram (reply на уведомление)
  n = fake.sent.length;
  fake.text(ADMIN_CHAT, 'Приходите сегодня до 17:00, примем без записи.', { reply_to_message: { message_id: notice.message_id } });
  const reply = await fake.waitFor(() => since(n, 6001, /OTA LOR CLINIC/));
  assert.match(reply.text, /без записи/);
  // ответ из веб-админки доходит туда же
  n = fake.sent.length;
  assert.equal((await api('POST', `/api/admin/threads/${th.id}/messages`, { body: 'И возьмите полис, если есть.' })).status, 201);
  await fake.waitFor(() => since(n, 6001, /возьмите полис/));
  // пациент отвечает после ответа — это новая серия: снова подтверждение
  fake.text(ADMIN_CHAT, '/stop'); // выйти из режима диалога у персонала
  n = fake.sent.length; fake.text(6001, 'Спасибо, едем!');
  await fake.waitFor(() => since(n, 6001, /Передали в клинику/));
  // закрытое обращение открывается заново
  await api('PATCH', `/api/admin/threads/${th.id}`, { status: 'closed' });
  fake.text(6001, 'Забыл спросить: нужно ли натощак?');
  await fake.waitFor(() => threadOf(6001).status === 'open' && msgsOf(th.id).length === 6);
  // админ-API: пометка источника есть, секретов нет
  const list = (await api('GET', '/api/admin/threads?status=open')).data.find((t) => t.id === th.id);
  assert.equal(list.via_tg, true);
  assert.ok(!('token' in list) && !('tg_chat_id' in list), 'токен и chat_id не уходят в админ-API');
  const one = (await api('GET', `/api/admin/threads/${th.id}`)).data.thread;
  assert.ok(!('token' in one) && !('tg_chat_id' in one));
});

test('чат в боте: посторонние не пишут; фото, длинный текст и флуд ограничены', async () => {
  const before = q.get('SELECT COUNT(*) c FROM threads').c;
  let n = fake.sent.length; fake.text(6100, 'Эй, клиника, вы тут?');
  await fake.waitFor(() => since(n, 6100, /Чтобы писать в клинику/));
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(q.get('SELECT COUNT(*) c FROM threads').c, before, 'чужой чат обращений не создаёт');
  assert.ok(!since(n, ADMIN_CHAT, /Эй, клиника/));

  const a = mkAppt(7 * 60, { name: 'Рустам', phone: '+998901000222' }); await link(6101, a);
  n = fake.sent.length; fake.photo(6101);
  await fake.waitFor(() => since(n, 6101, /только текстовые/));
  n = fake.sent.length; fake.text(6101, 'я'.repeat(2001));
  await fake.waitFor(() => since(n, 6101, /слишком длинное/));
  assert.equal(threadOf(6101), undefined, 'ничего из этого не попало персоналу');
  // флуд: 30 сообщений в час можно, 31-е — нет
  for (let i = 1; i <= 31; i++) fake.text(6101, `сообщение ${i}`);
  await fake.waitFor(() => since(n, 6101, /Слишком много сообщений/), 8000);
  assert.equal(msgsOf(threadOf(6101).id).length, 30);
});

test('чат в боте: узбекский язык и недоставленный ответ (пациент заблокировал бота)', async () => {
  const a = mkAppt(9 * 60, { name: 'Sardor', phone: '+998901000333', lang: 'uz' }); await link(6201, a);
  let n = fake.sent.length; fake.text(6201, 'Assalomu alaykum, narxlar qanday?');
  await fake.waitFor(() => since(n, 6201, /Klinikaga yubordik/));
  const th = threadOf(6201); assert.equal(th.lang, 'uz');
  n = fake.sent.length; S.addMessage(th.id, 'staff', 'Salom! Narxlar saytda.', q.get(`SELECT id FROM users WHERE login='admin'`).id, 'Тест');
  await fake.waitFor(() => since(n, 6201, /OTA LOR CLINIC/));
  // заблокировал бота → персонал предупреждён, что ответ не дошёл
  fake.blocked.add(6201); n = fake.sent.length;
  S.addMessage(th.id, 'staff', 'Вы тут?', null, 'Тест');
  const warn = await fake.waitFor(() => since(n, ADMIN_CHAT, /не доставлен в Telegram/));
  assert.match(warn.text, /Sardor/); assert.match(warn.text, /\+998 90 100-03-33/);
  fake.blocked.delete(6201);
});

/* ---------------- реальные контакты и режим 24/7 ---------------- */
test('клиника работает 24/7: контакты по умолчанию — реальные, слоты на всю ночь, «24:00» допустим', async () => {
  const pub = (await api('GET', '/api/public')).data.settings;
  assert.equal(pub.phone, '+998 77 301 83 00');
  assert.match(pub.map_url, /^https:\/\/maps\.app\.goo\.gl\//);
  assert.match(pub.address_ru, /75HX\+PQQ/);
  assert.equal(S.DEFAULT_SETTINGS.work_days, '0,1,2,3,4,5,6');
  assert.equal(S.DEFAULT_SETTINGS.work_start + S.DEFAULT_SETTINGS.work_end, '00:0024:00');
  assert.equal((await api('PUT', '/api/admin/settings', { work_end: '24:30' })).data.error, 'bad_work_end');
  assert.equal((await api('PUT', '/api/admin/settings', { work_days: '0,1,2,3,4,5,6', work_start: '00:00', work_end: '24:00', slot_min: '30' })).status, 200);
  const slots = (await api('GET', `/api/slots?date=${addDays(TOMORROW, 3)}`)).data;
  assert.equal(slots.length, 48);
  assert.equal(slots[0].time, '00:00'); assert.equal(slots.at(-1).time, '23:30');
  assert.ok(slots.every((s) => s.free));
  S.setSetting('work_end', '23:30'); // как в остальных тестах
});

test('карты: Google и Яндекс — обе ссылки отдаются сайту и валидируются', async () => {
  const pub = (await api('GET', '/api/public')).data.settings;
  assert.match(pub.map_url, /^https:\/\/maps\.app\.goo\.gl\//);
  assert.match(pub.map_url_yandex, /^https:\/\/yandex\.uz\/maps\//);
  assert.equal((await api('PUT', '/api/admin/settings', { map_url_yandex: 'javascript:alert(1)' })).data.error, 'bad_map_url_yandex');
  assert.equal((await api('PUT', '/api/admin/settings', { map_url_yandex: 'https://yandex.uz/maps/-/CXHqZX5H' })).status, 200);
  // бренд в SSR-странице новости — «OTA LOR CLINIC», а не старое «otalor»
  const t = q.get('SELECT slug FROM news WHERE published=1 LIMIT 1').slug;
  const page = (await api('GET', `/news/${t}`)).data;
  assert.match(page, /OTA LOR CLINIC/); assert.ok(!/— otalor/.test(page));
});

/* ---------------- Telegram-бот и адрес сайта из админки ---------------- */
test('токен бота: подключение из админки, секрет не утекает, смена и отключение перезапускают бота', async () => {
  const NEW = '987654321:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0';
  const st0 = (await api('GET', '/api/admin/settings')).data.bot;
  assert.equal(st0.source, 'env'); assert.equal(st0.enabled, true);

  // без входа и с кривым токеном — отказ
  assert.equal((await api('POST', '/api/admin/telegram/token', { token: NEW }, { Cookie: '' })).status, 401);
  assert.equal((await api('POST', '/api/admin/telegram/token', { token: 'abc' })).data.error, 'bad_token_format');
  assert.equal((await api('POST', '/api/admin/telegram/token', { token: NEW })).data.error, 'token_rejected'); // Telegram его не знает

  // подключаем: Telegram «знает» новый токен, а старый больше не принимает
  fake.accept(NEW); fake.tokens.delete(TOKEN);
  const ok = await api('POST', '/api/admin/telegram/token', { token: NEW });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.source, 'admin'); assert.equal(ok.data.username, 'otalor_test_bot'); assert.equal(ok.data.hint, '…saw0'); assert.equal(ok.data.running, true);

  // секрет не отдаётся ни одним ручным или публичным запросом
  for (const p of ['/api/public', '/api/admin/settings', '/api/admin/stats', '/api/admin/me', '/api/admin/users', '/api/admin/staff']) {
    const body = JSON.stringify((await api('GET', p)).data);
    assert.ok(!body.includes('AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0') && !body.includes('bot_token'), `токен утёк через ${p}`);
  }
  assert.ok(!JSON.stringify(q.all('SELECT * FROM activity')).includes('AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw0'), 'токен попал в журнал действий');
  // PUT /settings не может записать токен в обход проверки
  await api('PUT', '/api/admin/settings', { bot_token: 'evil' });
  assert.equal(S.getSettings().bot_token, NEW);

  // бот действительно опрашивает Telegram уже с новым токеном (со старым был бы 401)
  fake.text(777001, 'здравствуйте');
  await fake.waitFor(() => fake.lastTo(777001));

  // отключаем: возвращаемся к токену из переменной окружения
  fake.tokens.add(TOKEN); fake.tokens.delete(NEW);
  const off = await api('DELETE', '/api/admin/telegram/token');
  assert.equal(off.status, 200); assert.equal(off.data.source, 'env'); assert.equal(off.data.running, true);
  assert.equal(S.getSettings().bot_token, '');
  fake.sent.length = 0;
  fake.text(777002, 'ещё раз');
  await fake.waitFor(() => fake.lastTo(777002));
});

test('адрес сайта из админки: валидация и применение в robots.txt', async () => {
  assert.equal((await api('PUT', '/api/admin/settings', { public_url: 'ftp://clinic.uz' })).data.error, 'bad_public_url');
  assert.equal((await api('PUT', '/api/admin/settings', { public_url: 'https://clinic.uz/путь' })).data.error, 'bad_public_url');
  assert.equal((await api('PUT', '/api/admin/settings', { public_url: 'https://clinic.uz/' })).status, 200);
  assert.equal(S.getSettings().public_url, 'https://clinic.uz'); // слэш в конце срезан
  assert.match((await api('GET', '/robots.txt')).data, /Sitemap: https:\/\/clinic\.uz\/sitemap\.xml/);
  assert.equal((await api('PUT', '/api/admin/settings', { public_url: '' })).status, 200);
  assert.match((await api('GET', '/robots.txt')).data, /Sitemap: https:\/\/otalor\.test\/sitemap\.xml/); // вернулось к PUBLIC_URL
});

/* ---------------- платформа: /healthz и бэкап ---------------- */
test('/healthz отвечает без входа и не раскрывает данных', async () => {
  const r = await api('GET', '/healthz', undefined, { Cookie: '' });
  assert.equal(r.status, 200); assert.equal(r.data, 'ok');
  assert.match(r.headers.get('cache-control'), /no-store/);
});

test('server/backup.js: консистентный снимок базы, права 600, ротация по KEEP', async () => {
  const { spawnSync } = await import('node:child_process');
  const { DatabaseSync } = await import('node:sqlite');
  const dir = path.join(tmp, 'bk');
  const run = () => spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server/backup.js', dir], { cwd: path.resolve(import.meta.dirname, '..'), env: { ...process.env, KEEP: '2' }, encoding: 'utf8' });
  for (let i = 0; i < 3; i++) { const r = run(); assert.equal(r.status, 0, r.stderr); await new Promise((x) => setTimeout(x, 5)); }
  const files = fs.readdirSync(dir).filter((n) => n.endsWith('.db'));
  assert.equal(files.length, 2); // третья копия вытеснила первую
  const f = path.join(dir, files.sort().at(-1));
  assert.equal(fs.statSync(f).mode & 0o777, 0o600);
  const copy = new DatabaseSync(f, { readOnly: true });
  assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.ok(copy.prepare('SELECT COUNT(*) c FROM users').get().c >= 1);
  copy.close();
});

/* ---------------- Telegram Mini App пациента ---------------- */
const crypto = await import('node:crypto');
const P = await import('../server/patients.js');
const initDataFor = (user, { token = TOKEN, authDate = Math.floor(Date.now() / 1000), extra = {} } = {}) => {
  const params = new URLSearchParams({ auth_date: String(authDate), query_id: 'AAH', user: JSON.stringify(user), ...extra });
  const check = [...params.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return params.toString();
};
const appApi = async (method, p, body, token) => {
  const res = await fetch(url + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
};
const appLogin = async (tgId, name = 'Тест') => {
  const r = await appApi('POST', '/api/app/auth', { init_data: initDataFor({ id: tgId, first_name: name, username: `p${tgId}`, language_code: 'ru' }) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.token;
};

test('Mini App: подпись initData — подделка, чужой токен, просрочка и боты отклоняются', () => {
  const u = { id: 9001, first_name: 'Али' };
  assert.equal(P.verifyInitData(initDataFor(u)).user.id, 9001);
  const bad = (raw, code, opts) => assert.throws(() => P.verifyInitData(raw, TOKEN, opts), (e) => e.message === code, code);
  bad(initDataFor(u, { token: '999:OTHER' }), 'bad_init_data'); // подписано чужим ботом
  bad(initDataFor(u).replace('9001', '9002'), 'bad_init_data'); // поменяли id пользователя
  bad(initDataFor(u).replace(/hash=[0-9a-f]+/, 'hash=' + '0'.repeat(64)), 'bad_init_data');
  bad(initDataFor(u).replace(/&?hash=[0-9a-f]+/, ''), 'bad_init_data'); // без подписи
  bad(initDataFor(u, { authDate: Math.floor(Date.now() / 1000) - 3 * 86400 }), 'init_data_expired');
  bad(initDataFor(u, { authDate: Math.floor(Date.now() / 1000) + 3600 }), 'init_data_expired');
  bad(initDataFor({ id: 5, is_bot: true, first_name: 'x' }), 'bad_init_data');
  bad('', 'bad_init_data'); bad('x'.repeat(5000), 'bad_init_data');
});

test('Mini App: вход, токен сессии, профиль и валидация', async () => {
  assert.equal((await appApi('POST', '/api/app/auth', { init_data: 'hash=00' })).status, 401);
  assert.equal((await appApi('GET', '/api/app/me')).status, 401);
  assert.equal((await appApi('GET', '/api/app/me', undefined, 'garbage')).status, 401);
  const tk = await appLogin(9101, 'Малика');
  const me = await appApi('GET', '/api/app/me', undefined, tk);
  assert.equal(me.status, 200);
  assert.equal(me.data.patient.name, 'Малика'); assert.equal(me.data.patient.phone_verified, false); assert.deepEqual(me.data.appointments, []);
  // токен нельзя подделать: ни сменой id, ни продлением срока
  const [id, exp, sig] = tk.split('.');
  assert.equal((await appApi('GET', '/api/app/me', undefined, `${+id + 1}.${exp}.${sig}`)).status, 401);
  assert.equal((await appApi('GET', '/api/app/me', undefined, `${id}.${+exp + 99999}.${sig}`)).status, 401);
  const old = P.signToken(+id, 60, Date.now() - 3600e3);
  assert.equal((await appApi('GET', '/api/app/me', undefined, old)).status, 401, 'просроченный токен');
  // профиль
  assert.equal((await appApi('PUT', '/api/app/me', { phone: '123' }, tk)).data.error, 'bad_phone');
  assert.equal((await appApi('PUT', '/api/app/me', { name: 'A' }, tk)).data.error, 'bad_name');
  const ok = await appApi('PUT', '/api/app/me', { name: 'Малика Рахимова', phone: '90 123-45-67', lang: 'uz' }, tk);
  assert.equal(ok.data.patient.phone, '+998901234567'); assert.equal(ok.data.patient.lang, 'uz'); assert.equal(ok.data.patient.phone_verified, false);
  // секрет подписи токенов и токен бота не выходят ни в публичное, ни в админское API
  const dump = JSON.stringify([(await api('GET', '/api/public')).data, (await api('GET', '/api/admin/settings')).data, ok.data, me.data]);
  assert.ok(!dump.includes(q.get(`SELECT value FROM settings WHERE key='app_secret'`).value), 'app_secret утёк');
  assert.ok(!dump.includes(TOKEN), 'токен бота утёк');
});

test('Mini App: запись из кабинета → привязка к Telegram, уведомления клиники и пациента, лимиты', async () => {
  const CH = 9201;
  const tk = await appLogin(CH, 'Бобур');
  const slot = { date: TOMORROW, time: '14:00', staff_id: 3, service_id: 2 };
  assert.equal((await appApi('POST', '/api/app/appointments', slot, tk)).data.error, 'phone_required');
  await appApi('PUT', '/api/app/me', { name: 'Бобур Каримов', phone: '+998901000301' }, tk);
  const n = fake.sent.length;
  const r = await appApi('POST', '/api/app/appointments', slot, tk);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.status, 'new'); assert.equal(r.data.can_change, true);
  assert.ok(!('pt_token' in r.data) && !('note' in r.data) && !('phone' in r.data), 'в ответ кабинета не попадают служебные поля');
  const row = q.get('SELECT * FROM appointments WHERE id=?', r.data.id);
  assert.equal(row.source, 'app'); assert.equal(row.pt_chat_id, CH); assert.equal(row.name, 'Бобур Каримов'); assert.equal(row.phone, '+998901000301');
  assert.equal(row.patient_id, q.get('SELECT id FROM patients WHERE tg_id=?', CH).id);
  const mine = await fake.waitFor(() => since(n, CH, /Вы записаны/));
  assert.ok(mine.reply_markup.inline_keyboard.flat().some((b) => /Приду/.test(b.text)), 'в чате — кнопки подтверждения прихода');
  await fake.waitFor(() => since(n, ADMIN_CHAT, /Новая запись из Telegram/)); // регистратура видит источник
  // имя и телефон берутся из профиля, а не из запроса
  const sneaky = await appApi('POST', '/api/app/appointments', { ...slot, time: '14:30', name: 'Чужой', phone: '+998909999999' }, tk);
  assert.equal(sneaky.status, 201); assert.equal(q.get('SELECT name,phone FROM appointments WHERE id=?', sneaky.data.id).phone, '+998901000301');
  // тот же врач и время — занято; неверное время; дубликат
  const tk2 = await appLogin(9202, 'Другой'); await appApi('PUT', '/api/app/me', { phone: '+998901000302' }, tk2);
  assert.equal((await appApi('POST', '/api/app/appointments', slot, tk2)).data.error, 'slot_taken');
  assert.equal((await appApi('POST', '/api/app/appointments', { ...slot, time: '14:07' }, tk2)).data.error, 'bad_slot');
  // лимит активных записей — 3
  assert.equal((await appApi('POST', '/api/app/appointments', { ...slot, time: '15:00' }, tk)).status, 201);
  assert.equal((await appApi('POST', '/api/app/appointments', { ...slot, time: '15:30' }, tk)).data.error, 'too_many_active');
  assert.equal((await appApi('GET', '/api/app/appointments', undefined, tk)).data.length, 3);
});

test('Mini App: чужие записи недоступны (по id и по совпадению телефона), отмена и перенос', async () => {
  const tkA = await appLogin(9301, 'А'); await appApi('PUT', '/api/app/me', { name: 'Анвар', phone: '+998901000401' }, tkA);
  const a = (await appApi('POST', '/api/app/appointments', { date: TOMORROW, time: '16:00', staff_id: 4 }, tkA)).data;
  const tkB = await appLogin(9302, 'Б'); await appApi('PUT', '/api/app/me', { name: 'Бек', phone: '+998901000401' }, tkB); // тот же номер, но не подтверждён
  assert.deepEqual((await appApi('GET', '/api/app/appointments', undefined, tkB)).data, [], 'номер сам по себе доступа не даёт');
  assert.equal((await appApi('POST', `/api/app/appointments/${a.id}/cancel`, {}, tkB)).status, 404);
  assert.equal((await appApi('POST', `/api/app/appointments/${a.id}/move`, { date: TOMORROW, time: '16:30' }, tkB)).status, 404);
  assert.equal(q.get('SELECT status FROM appointments WHERE id=?', a.id).status, 'new');
  // перенос: занятое время и то же время — отказ; свободное — ок, статус снова «новая»
  S.updateAppointment(a.id, { status: 'confirmed' }, 'Регистратура');
  S.createAppointment({ name: 'Занято', phone: '+998901000499', date: TOMORROW, time: '17:00', staff_id: 4 });
  assert.equal((await appApi('POST', `/api/app/appointments/${a.id}/move`, { date: TOMORROW, time: '17:00' }, tkA)).data.error, 'slot_taken');
  assert.equal((await appApi('POST', `/api/app/appointments/${a.id}/move`, { date: TOMORROW, time: '16:00' }, tkA)).data.error, 'same_slot');
  assert.equal((await appApi('POST', `/api/app/appointments/${a.id}/move`, { date: TOMORROW, time: '16:05' }, tkA)).data.error, 'bad_slot');
  const n = fake.sent.length;
  const mv = await appApi('POST', `/api/app/appointments/${a.id}/move`, { date: TOMORROW, time: '16:30' }, tkA);
  assert.equal(mv.status, 200); assert.equal(mv.data.time, '16:30'); assert.equal(mv.data.status, 'new');
  await fake.waitFor(() => since(n, ADMIN_CHAT, /Пациент перенёс запись/));
  await fake.waitFor(() => since(n, 9301, /изменена/));
  // отмена, повторная отмена, перенос отменённой
  const n2 = fake.sent.length;
  const cx = await appApi('POST', `/api/app/appointments/${a.id}/cancel`, {}, tkA);
  assert.equal(cx.status, 200); assert.equal(cx.data.status, 'cancelled'); assert.equal(cx.data.can_change, false);
  await fake.waitFor(() => since(n2, ADMIN_CHAT, /Пациент отменил запись/));
  assert.ok(!since(n2, 9301, /отменена клиникой/), 'пациенту не пишем «отменена клиникой», когда отменил он сам');
  assert.equal((await appApi('POST', `/api/app/appointments/${a.id}/cancel`, {}, tkA)).data.error, 'not_changeable');
  assert.equal((await appApi('POST', `/api/app/appointments/${a.id}/move`, { date: TOMORROW, time: '18:30' }, tkA)).data.error, 'not_changeable');
  assert.ok(q.get(`SELECT 1 x FROM activity WHERE text LIKE '%#${a.id}%' AND actor='Пациент (Telegram)'`), 'действия пациента попадают в журнал');
});

test('Mini App: подтверждение номера — только свой контакт; старые записи с этим номером подключаются', async () => {
  const CH = 9401;
  const old = S.createAppointment({ name: 'Сайт', phone: '+998901000501', date: TOMORROW, time: '19:00', staff_id: 5 }); // запись с сайта без Telegram
  assert.equal(old.pt_chat_id, null);
  fake.text(CH, '/start'); await fake.waitFor(() => fake.lastTo(CH, /Добро пожаловать/));
  // чужой контакт (user_id другого человека) и контакт без user_id отклоняются
  let n = fake.sent.length; fake.text(CH, '', { contact: { phone_number: '+998901000501', first_name: 'Сайт', user_id: 424242 } });
  await fake.waitFor(() => since(n, CH, /не ваш контакт/));
  n = fake.sent.length; fake.text(CH, '', { contact: { phone_number: '+998901000501', first_name: 'Сайт' } });
  await fake.waitFor(() => since(n, CH, /не ваш контакт/));
  assert.equal(q.get('SELECT phone_verified v FROM patients WHERE tg_id=?', CH).v, 0);
  assert.equal(S.getAppointment(old.id).pt_chat_id, null);
  // свой контакт
  n = fake.sent.length; fake.text(CH, '', { contact: { phone_number: '901000501', first_name: 'Сайт', user_id: CH } });
  const ok = await fake.waitFor(() => since(n, CH, /подтверждён/));
  assert.match(ok.text, /Подключено записей: 1/);
  const p = q.get('SELECT * FROM patients WHERE tg_id=?', CH);
  assert.equal(p.phone, '+998901000501'); assert.equal(p.phone_verified, 1);
  const adopted = S.getAppointment(old.id);
  assert.equal(adopted.pt_chat_id, CH); assert.equal(adopted.patient_id, p.id);
  const tk = await appLogin(CH); // и запись видна в кабинете
  assert.equal((await appApi('GET', '/api/app/appointments', undefined, tk)).data.length, 1);
  // смена номера в профиле снимает отметку «подтверждён»
  assert.equal((await appApi('PUT', '/api/app/me', { phone: '+998901000599' }, tk)).data.patient.phone_verified, false);
});

test('бот для пациентов: меню с кнопками Mini App, команды по ролям, чат только после записи или подтверждения номера', async () => {
  const CH = 9501;
  let n = fake.sent.length; fake.text(CH, '/start');
  const w = await fake.waitFor(() => since(n, CH, /Добро пожаловать/));
  const keys = w.reply_markup.keyboard.flat();
  assert.ok(!keys.some((k) => k.web_app), 'web_app в reply-клавиатуре не работает: Telegram не передаёт initData');
  assert.deepEqual(keys.filter((k) => !k.request_contact).map((k) => k.text), ['📅 Записаться', '🗂 Мои записи', '👨‍⚕️ Врачи']);
  assert.ok(keys.some((k) => k.request_contact), 'есть кнопка «Подтвердить номер»');
  // нажатие текстовой кнопки меню → inline-кнопка Mini App (она передаёт initData)
  for (const [btn, tab] of [['📅 Записаться', 'book'], ['🗂 Мои записи', 'my'], ['👨‍⚕️ Врачи', 'doctors']]) {
    await new Promise((r) => setTimeout(r, 1100)); // команды меню ограничены: не чаще раза в секунду на чат
    n = fake.sent.length; fake.text(CH, btn);
    const o = await fake.waitFor(() => since(n, CH, /Откройте кабинет/));
    assert.equal(o.reply_markup.inline_keyboard[0][0].web_app.url, `https://otalor.test/app/?tab=${tab}`);
  }
  await new Promise((r) => setTimeout(r, 1100));
  n = fake.sent.length; fake.text(CH, '/book');
  const b = await fake.waitFor(() => since(n, CH, /Откройте кабинет/));
  assert.equal(b.reply_markup.inline_keyboard[0][0].web_app.url, 'https://otalor.test/app/?tab=book');
  // без записи и без номера писать в клинику нельзя
  const threads = q.get('SELECT COUNT(*) c FROM threads').c;
  n = fake.sent.length; fake.text(CH, 'Здравствуйте, вопрос по приёму');
  await fake.waitFor(() => since(n, CH, /подтвердите номер/));
  assert.equal(q.get('SELECT COUNT(*) c FROM threads').c, threads);
  // после подтверждения номера — можно
  fake.text(CH, '', { contact: { phone_number: '+998901000601', first_name: 'Нодира', user_id: CH } });
  await fake.waitFor(() => fake.lastTo(CH, /подтверждён/));
  n = fake.sent.length; fake.text(CH, 'Здравствуйте, вопрос по приёму');
  await fake.waitFor(() => since(n, CH, /Передали в клинику/));
  assert.equal(q.get('SELECT COUNT(*) c FROM threads').c, threads + 1);
  // команды: пациентские по умолчанию, у сотрудников — свои, кнопка меню — Mini App
  const cmds = (pred) => fake.calls.filter((c) => c.method === 'setMyCommands' && pred(c.body));
  assert.ok(cmds((b2) => !b2.scope && !b2.language_code).at(-1).body.commands.some((c) => c.command === 'book'));
  assert.ok(cmds((b2) => b2.language_code === 'uz').length >= 1);
  assert.ok(cmds((b2) => b2.scope?.chat_id === ADMIN_CHAT).at(-1).body.commands.some((c) => c.command === 'today'), 'сотрудник видит свои команды');
  assert.ok(!cmds((b2) => !b2.scope && !b2.language_code).at(-1).body.commands.some((c) => c.command === 'today'), 'служебные команды не светятся всем');
  const menu = fake.calls.filter((c) => c.method === 'setChatMenuButton' && !c.body.chat_id).at(-1).body.menu_button;
  assert.equal(menu.type, 'web_app'); assert.equal(menu.web_app.url, 'https://otalor.test/app/');
  // без https-адреса кнопки Mini App не показываем (Telegram их отклонит)
  S.setSetting('public_url', 'http://localhost:3000');
  await new Promise((r) => setTimeout(r, 1100));
  n = fake.sent.length; fake.text(CH, '/book');
  await fake.waitFor(() => since(n, CH, /https-адрес/));
  await new Promise((r) => setTimeout(r, 1100));
  n = fake.sent.length; fake.text(CH, '/start');
  const w2 = await fake.waitFor(() => since(n, CH, /Добро пожаловать/));
  assert.ok(!w2.reply_markup.keyboard.flat().some((k) => k.text === '📅 Записаться'), 'без https кнопок кабинета нет');
  S.setSetting('public_url', '');
});

test('Mini App: страница отдаётся с разрешением на фрейм Telegram, остальной сайт — по-прежнему запрещён во фреймах', async () => {
  const app = await fetch(url + '/app/');
  assert.equal(app.status, 200);
  const csp = app.headers.get('content-security-policy');
  assert.match(csp, /frame-ancestors [^;]*https:\/\/web\.telegram\.org/); assert.ok(!/frame-ancestors 'none'/.test(csp));
  assert.match(csp, /script-src 'self' https:\/\/telegram\.org;/);
  assert.equal(app.headers.get('x-frame-options'), null);
  for (const f of ['app.js', 'app.css']) { const r = await fetch(`${url}/app/${f}`); assert.equal(r.status, 200); assert.equal(r.headers.get('x-frame-options'), null); }
  assert.equal((await fetch(url + '/app')).status, 200);
  const site = await fetch(url + '/');
  assert.equal(site.headers.get('x-frame-options'), 'DENY'); assert.match(site.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal((await fetch(url + '/admin/')).headers.get('x-frame-options'), 'DENY');
  assert.equal((await fetch(url + '/app/..%2fserver/db.js')).status, 404);
  // скрипт сайта не пускает внешний telegram.org
  assert.match(site.headers.get('content-security-policy'), /script-src 'self';/);
});

/* ---------------- группа врачей ---------------- */
const GROUP = -1001234567890, STRANGER = 4242, DOCTOR_TG = 777;
const gSince = (n, re) => since(n, GROUP, re);
const btnTexts = (m) => m.reply_markup.inline_keyboard.flat().map((b) => b.text);
const gcb = (m, text) => m.reply_markup.inline_keyboard.flat().find((b) => b.text.includes(text)).callback_data;
const lastEdit = (mid, re) => [...fake.edits].reverse().find((e) => e.chat_id === GROUP && e.message_id === mid && re.test(e.text));
const lastAnswer = () => fake.answers.at(-1);

test('группа врачей: подключает только администратор; чужой @бот и посторонние игнорируются', async () => {
  q.run(`UPDATE users SET tg_chat_id=? WHERE login='admin'`, ADMIN_CHAT); q.run(`UPDATE users SET tg_chat_id=? WHERE login='doc1'`, DOCTOR_TG);
  let n = fake.sent.length; fake.gtext(GROUP, STRANGER, '/setgroup');
  await fake.waitFor(() => gSince(n, /только администратор/));
  assert.equal(S.getSettings().staff_group_id, '');
  n = fake.sent.length; fake.gtext(GROUP, DOCTOR_TG, '/setgroup'); // врач — не администратор
  await fake.waitFor(() => gSince(n, /только администратор/));
  n = fake.sent.length; fake.gtext(GROUP, ADMIN_CHAT, '/setgroup@someone_else_bot'); await new Promise((r) => setTimeout(r, 250));
  assert.equal(S.getSettings().staff_group_id, '', 'команда, адресованная другому боту, не наша');
  n = fake.sent.length; fake.gtext(GROUP, ADMIN_CHAT, '/setgroup@otalor_test_bot');
  const ok = await fake.waitFor(() => gSince(n, /Группа подключена/));
  assert.match(ok.text, /имена и телефоны/);
  assert.equal(S.getSettings().staff_group_id, String(GROUP)); assert.equal(bot.botStatus().group.connected, true);
  assert.equal((await api('GET', '/api/admin/settings')).data.bot.group.title, 'Врачи клиники');
});

test('группа врачей: новая запись приходит в группу с кнопками, а не в личку; кнопки — только подключённым сотрудникам', async () => {
  const n = fake.sent.length;
  const a = S.createAppointment({ name: 'Групповой Пациент', phone: '+998901000701', date: TOMORROW, time: '20:00', staff_id: 2, service_id: 1 });
  const card = await fake.waitFor(() => gSince(n, /Новая запись/));
  assert.match(card.text, /Групповой Пациент/); assert.match(card.text, /998 90 100-07-01/); assert.match(card.text, /20:00/);
  assert.deepEqual(btnTexts(card), ['✅ Подтвердить', '❌ Отклонить', '💬 Написать пациенту']);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!since(n, ADMIN_CHAT, /Групповой Пациент/) && !since(n, DOCTOR_TG, /Групповой Пациент/), 'пока группа работает, личных дублей нет');
  // посторонний участник группы нажимает — отказ, запись не тронута
  fake.gclick(GROUP, STRANGER, card.message_id, gcb(card, 'Подтвердить'));
  await fake.waitFor(() => lastAnswer()?.show_alert && /подключите свой Telegram/.test(lastAnswer().text));
  assert.equal(S.getAppointment(a.id).status, 'new');
  // подключённый врач подтверждает: статус, подпись в карточке, запись в журнале
  fake.gclick(GROUP, DOCTOR_TG, card.message_id, gcb(card, 'Подтвердить'));
  await fake.waitFor(() => S.getAppointment(a.id).status === 'confirmed');
  const e = await fake.waitFor(() => lastEdit(card.message_id, /Подтвердил\(а\)/));
  assert.deepEqual(e.reply_markup.inline_keyboard.flat().map((b) => b.text), ['🏁 Приём состоялся', '🚫 Не пришёл', '❌ Отменить', '💬 Написать пациенту']);
  assert.ok(q.get(`SELECT 1 x FROM activity WHERE text LIKE ? AND actor LIKE '%(Telegram)'`, `%#${a.id}%`));
  // второй нажимает то же самое позже — «уже сделано», без ошибки
  fake.gclick(GROUP, ADMIN_CHAT, card.message_id, 'g:ok:' + a.id);
  await fake.waitFor(() => /Уже/.test(lastAnswer()?.text || ''));
  // отклонение — в два шага
  fake.gclick(GROUP, DOCTOR_TG, card.message_id, 'g:no:' + a.id);
  const ask = await fake.waitFor(() => lastEdit(card.message_id, /Отклонить запись/));
  assert.equal(S.getAppointment(a.id).status, 'confirmed'); assert.deepEqual(ask.reply_markup.inline_keyboard.flat().map((b) => b.text), ['Да, отклонить', 'Нет']);
  fake.gclick(GROUP, DOCTOR_TG, card.message_id, 'g:non:' + a.id);
  await fake.waitFor(() => lastEdit(card.message_id, /Запись #\d+/) && !/Отклонить запись/.test(fake.edits.at(-1).text));
  fake.gclick(GROUP, DOCTOR_TG, card.message_id, 'g:noy:' + a.id);
  await fake.waitFor(() => S.getAppointment(a.id).status === 'cancelled');
  await fake.waitFor(() => lastEdit(card.message_id, /Отклонил\(а\)/));
});

test('группа врачей: «Написать пациенту» и ответ (reply) уходят пациенту в Telegram; у пациента без Telegram — телефон', async () => {
  // пациент без Telegram
  let n = fake.sent.length;
  S.createAppointment({ name: 'Без Телеграма', phone: '+998901000702', date: TOMORROW, time: '20:30', staff_id: 2 });
  const c1 = await fake.waitFor(() => gSince(n, /Без Телеграма/));
  fake.gclick(GROUP, DOCTOR_TG, c1.message_id, gcb(c1, 'Написать'));
  await fake.waitFor(() => lastAnswer()?.show_alert && /998 90 100-07-02/.test(lastAnswer().text));
  // пациент с Telegram (запись из кабинета)
  const PT = 8801;
  q.run('INSERT INTO patients(tg_id,name,lang,created_at,last_seen) VALUES(?,?,?,?,?)', PT, 'Телеграмов', 'ru', new Date().toISOString(), new Date().toISOString());
  const pid = q.get('SELECT id FROM patients WHERE tg_id=?', PT).id;
  n = fake.sent.length;
  const a = S.createAppointment({ name: 'Телеграмов', phone: '+998901000703', date: TOMORROW, time: '21:00', staff_id: 2, patient: { id: pid, tg_id: PT } }, 'app');
  const c2 = await fake.waitFor(() => gSince(n, /Новая запись из Telegram/));
  fake.gclick(GROUP, DOCTOR_TG, c2.message_id, gcb(c2, 'Написать'));
  const prompt = await fake.waitFor(() => gSince(n, /ответьте на это сообщение/));
  assert.equal(prompt.reply_markup.force_reply, true); assert.equal(prompt.reply_markup.selective, true);
  assert.match(prompt.text, new RegExp(`tg://user\\?id=${DOCTOR_TG}`)); assert.match(prompt.text, /Телеграмов/);
  // посторонний отвечает на приглашение — не доставляется
  n = fake.sent.length; fake.gtext(GROUP, 4343, 'Вы мне не доктор', { reply_to_message: { message_id: prompt.message_id } });
  await fake.waitFor(() => gSince(n, /подключите свой Telegram/));
  assert.ok(!since(n, PT, /не доктор/));
  // врач отвечает — пациент получает в боте, обращение создано, ответ записан от имени врача
  n = fake.sent.length; fake.gtext(GROUP, DOCTOR_TG, 'Добрый день! Приём подтверждён, приходите за 10 минут.', { reply_to_message: { message_id: prompt.message_id } });
  const got = await fake.waitFor(() => since(n, PT, /приходите за 10 минут/));
  assert.match(got.text, /OTA LOR CLINIC/);
  await fake.waitFor(() => gSince(n, /Отправлено: <b>Телеграмов<\/b> \(в Telegram\)/));
  const t = q.get('SELECT * FROM threads WHERE tg_chat_id=?', PT);
  assert.equal(S.threadMessages(t.id).at(-1).sender, 'staff');
  // reply прямо на карточку записи тоже работает
  n = fake.sent.length; fake.gtext(GROUP, DOCTOR_TG, 'Ждём вас!', { reply_to_message: { message_id: c2.message_id } });
  await fake.waitFor(() => since(n, PT, /Ждём вас/));
  void a;
});

test('группа врачей: сообщения пациентов (из бота и с сайта) приходят карточкой с кнопкой «Ответить»', async () => {
  const PT = 8801;
  let n = fake.sent.length;
  fake.text(PT, 'Можно ли прийти с ребёнком?'); // пациент пишет боту (у него есть запись)
  const card = await fake.waitFor(() => gSince(n, /Можно ли прийти с ребёнком/));
  assert.match(card.text, /Телеграмов/); assert.match(card.text, /Telegram/);
  assert.deepEqual(btnTexts(card), ['✍️ Ответить', '✔️ Закрыть']);
  assert.ok(!since(n, ADMIN_CHAT, /прийти с ребёнком/), 'в личку регистратуре дубль не уходит');
  fake.gclick(GROUP, DOCTOR_TG, card.message_id, gcb(card, 'Ответить'));
  const prompt = await fake.waitFor(() => gSince(n, /ответьте на это сообщение/));
  n = fake.sent.length; fake.gtext(GROUP, DOCTOR_TG, 'Конечно, приходите.', { reply_to_message: { message_id: prompt.message_id } });
  await fake.waitFor(() => since(n, PT, /Конечно, приходите/));
  // reply прямо на карточку сообщения
  n = fake.sent.length; fake.gtext(GROUP, ADMIN_CHAT, 'И возьмите выписку.', { reply_to_message: { message_id: card.message_id } });
  await fake.waitFor(() => since(n, PT, /возьмите выписку/));
  // закрытие и повторное открытие
  fake.gclick(GROUP, DOCTOR_TG, card.message_id, gcb(card, 'Закрыть'), card.text);
  await fake.waitFor(() => lastEdit(card.message_id, /Закрыл\(а\)/));
  const th = q.get('SELECT * FROM threads WHERE tg_chat_id=?', PT); assert.equal(th.status, 'closed');
  // обращение с сайта: ответ уходит на сайт, а не в Telegram
  n = fake.sent.length;
  const { thread } = S.createThread({ name: 'Сайтов', phone: '+998901000704', message: 'Работаете ли вы в праздники?' });
  const sc = await fake.waitFor(() => gSince(n, /Работаете ли вы в праздники/));
  assert.match(sc.text, /сайт/);
  fake.gclick(GROUP, DOCTOR_TG, sc.message_id, gcb(sc, 'Ответить'));
  const sp = await fake.waitFor(() => gSince(n, /на сайт/));
  fake.gtext(GROUP, DOCTOR_TG, 'Да, круглосуточно.', { reply_to_message: { message_id: sp.message_id } });
  await fake.waitFor(() => S.threadMessages(thread.id).some((m) => m.sender === 'staff' && /круглосуточно/.test(m.body)));
  await fake.waitFor(() => gSince(n, /\(на сайт\)/));
});

test('Mini App: чат с клиникой — закрыт без записи/номера, после — доходит в группу, ответ виден в кабинете', async () => {
  const CH = 8901;
  const tk = await appLogin(CH, 'Чатов');
  const locked = await appApi('GET', '/api/app/chat', undefined, tk);
  assert.equal(locked.data.locked, true); assert.deepEqual(locked.data.messages, []);
  assert.equal((await appApi('POST', '/api/app/chat', { body: 'Привет' }, tk)).data.error, 'chat_locked');
  assert.equal(q.get('SELECT COUNT(*) c FROM threads WHERE tg_chat_id=?', CH).c, 0);
  q.run('UPDATE patients SET phone=?, phone_verified=1 WHERE tg_id=?', '+998901000801', CH); // номер подтверждён
  assert.equal((await appApi('GET', '/api/app/chat', undefined, tk)).data.locked, false);
  assert.equal((await appApi('POST', '/api/app/chat', { body: '' }, tk)).data.error, 'bad_message');
  assert.equal((await appApi('POST', '/api/app/chat', { body: 'я'.repeat(2001) }, tk)).data.error, 'too_long');
  assert.equal((await appApi('POST', '/api/app/chat', { body: 'x' }, undefined)).status, 401);
  const n = fake.sent.length;
  const sent = await appApi('POST', '/api/app/chat', { body: 'Здравствуйте, когда принимает ЛОР?' }, tk);
  assert.equal(sent.status, 201); assert.equal(sent.data.sender, 'patient');
  const card = await fake.waitFor(() => gSince(n, /когда принимает ЛОР/));
  assert.match(card.text, /Чатов/);
  // ответ врача из группы виден и в кабинете (и приходит в Telegram)
  fake.gclick(GROUP, DOCTOR_TG, card.message_id, gcb(card, 'Ответить'));
  const prompt = await fake.waitFor(() => gSince(n, /ответьте на это сообщение/));
  fake.gtext(GROUP, DOCTOR_TG, 'Каждый день с 9 до 18.', { reply_to_message: { message_id: prompt.message_id } });
  await fake.waitFor(() => since(n, CH, /Каждый день с 9 до 18/));
  const after = sent.data.id;
  const r = await appApi('GET', `/api/app/chat?after=${after}`, undefined, tk);
  assert.deepEqual(r.data.messages.map((m) => [m.sender, m.body]), [['staff', 'Каждый день с 9 до 18.']]);
  assert.equal((await appApi('GET', '/api/app/me', undefined, tk)).data.chat.last_staff, r.data.messages[0].id);
  // чужой чат недоступен: другой пациент видит только своё
  const tk2 = await appLogin(8902, 'Другой'); q.run('UPDATE patients SET phone_verified=1 WHERE tg_id=?', 8902);
  assert.deepEqual((await appApi('GET', '/api/app/chat', undefined, tk2)).data.messages, []);
});

test('группа врачей: если группа недоступна — возврат к личным сообщениям; бота убрали / группа переехала / /unsetgroup', async () => {
  fake.blocked.add(GROUP); // бота выгнали: Telegram отвечает 403
  const n = fake.sent.length;
  S.createAppointment({ name: 'Резервный', phone: '+998901000705', date: TOMORROW, time: '22:00', staff_id: 3 });
  await fake.waitFor(() => since(n, ADMIN_CHAT, /Резервный/)); // регистратура получила в личку
  assert.equal(S.getSettings().staff_group_id, '', 'недоступная группа отключена автоматически');
  await fake.waitFor(() => since(n, ADMIN_CHAT, /Группа врачей отключена/)); // админ узнаёт, почему уведомления пошли в личку
  fake.blocked.delete(GROUP);
  // подключаем заново и «убираем» бота обновлением my_chat_member
  S.setSetting('staff_group_id', String(GROUP));
  fake.push({ my_chat_member: { chat: { id: GROUP, type: 'supergroup' }, new_chat_member: { status: 'kicked' } } });
  await fake.waitFor(() => S.getSettings().staff_group_id === '');
  // переезд в supergroup: id группы меняется
  S.setSetting('staff_group_id', String(GROUP));
  fake.gtext(GROUP, ADMIN_CHAT, '', { migrate_to_chat_id: -1009876543210 }); fake.queue.at(-1).message.text = undefined;
  await fake.waitFor(() => S.getSettings().staff_group_id === '-1009876543210');
  // /unsetgroup — только администратор, только в подключённой группе; отключение из админки
  const NEW = -1009876543210;
  fake.gtext(NEW, DOCTOR_TG, '/unsetgroup'); await new Promise((r) => setTimeout(r, 250));
  assert.equal(S.getSettings().staff_group_id, String(NEW));
  fake.gtext(NEW, ADMIN_CHAT, '/unsetgroup');
  await fake.waitFor(() => S.getSettings().staff_group_id === '');
  S.setSetting('staff_group_id', String(NEW)); S.setSetting('staff_group_title', 'X');
  assert.equal((await api('DELETE', '/api/admin/telegram/group')).data.group.connected, false);
  assert.equal(S.getSettings().staff_group_id, '');
});

test('группа врачей: пинги «пациент ждёт» и «заявка не подтверждена» тоже идут в группу, а не в личку', async () => {
  S.setSetting('staff_group_id', String(GROUP)); S.setSetting('staff_group_title', 'Врачи клиники');
  const { thread } = S.createThread({ name: 'Ждущий Пациент', phone: '+998901000706', message: 'Есть кто-нибудь?' });
  q.run('UPDATE threads SET last_at=? WHERE id=?', new Date(Date.now() - 20 * 60e3).toISOString(), thread.id);
  const a = S.createAppointment({ name: 'Забытая Заявка', phone: '+998901000707', date: TOMORROW, time: '23:00', staff_id: 4 });
  q.run('UPDATE appointments SET created_at=? WHERE id=?', new Date(Date.now() - 20 * 60e3).toISOString(), a.id);
  const n = fake.sent.length;
  await bot._tick();
  const w = await fake.waitFor(() => gSince(n, /Ждущий Пациент.*ждёт ответа/s));
  assert.deepEqual(btnTexts(w), ['✍️ Ответить', '✔️ Закрыть']);
  const st = await fake.waitFor(() => gSince(n, /Заявка не подтверждена[\s\S]*Забытая Заявка/));
  assert.ok(btnTexts(st).includes('✅ Подтвердить'));
  await new Promise((r) => setTimeout(r, 250));
  assert.ok(!since(n, ADMIN_CHAT, /Ждущий Пациент|Забытая Заявка/), 'в личку пинги не уходят, пока группа работает');
  S.setSetting('staff_group_id', ''); S.setSetting('staff_group_title', '');
});
