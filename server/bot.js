// Telegram-бот для сотрудников otalor. Работает через long polling, без внешних библиотек.
// Включается, только если задан TELEGRAM_BOT_TOKEN.
import { q } from './db.js';
import { saveImage } from './files.js';
import {
  bus, getSettings, setSetting, getAppointment, updateAppointment, dayAppointments, slotsFor, addMessage, getThread, threadMessages,
  setThreadStatus, listThreads, createNews, dashboardStats, logActivity,
} from './services.js';
import { notifyPrefs } from './auth.js';
import { clinicNow, addDays, esc, minutes, nowISO, prettyPhone, normPhone, dowOf, sha256 } from './util.js';

const TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const API = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, '');
let me = null, running = false, stopFlag = false, offset = 0, timer = null;

export const botStatus = () => ({ enabled: !!TOKEN, running, username: me?.username || getSettings().bot_username || '' });

/* ---------- низкоуровневый API ---------- */
async function api(method, params = {}, { timeoutMs = 30000 } = {}) {
  const res = await fetch(`${API}/bot${TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) { const e = new Error(`${method}: ${data.description || res.status}`); e.code = data.error_code; throw e; }
  return data.result;
}
const chunk = (t, n = 3900) => { const out = []; while (t.length > n) { let i = t.lastIndexOf('\n', n); if (i < n / 2) i = n; out.push(t.slice(0, i)); t = t.slice(i); } out.push(t); return out; };
async function send(chatId, text, extra = {}) {
  const parts = chunk(String(text));
  let last;
  for (let i = 0; i < parts.length; i++) {
    try {
      last = await api('sendMessage', { chat_id: chatId, text: parts[i], parse_mode: 'HTML', disable_web_page_preview: true, ...(i === parts.length - 1 ? extra : {}) });
    } catch (e) {
      console.error('[bot] send failed:', e.message);
      if (e.code === 403) q.run('UPDATE users SET tg_chat_id=NULL WHERE tg_chat_id=?', chatId); // пользователь заблокировал бота
      return null;
    }
  }
  return last;
}
const edit = (chatId, messageId, text, markup) =>
  api('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', disable_web_page_preview: true, reply_markup: markup || { inline_keyboard: [] } }).catch((e) => {
    if (!/not modified/i.test(e.message)) console.error('[bot] edit failed:', e.message);
  });
const answer = (id, text = '', alert = false) => api('answerCallbackQuery', { callback_query_id: id, text, show_alert: alert }).catch(() => {});
const kb = (rows) => ({ inline_keyboard: rows });
const btn = (text, data) => ({ text, callback_data: data });

/* ---------- форматирование ---------- */
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const fd = (date) => { const d = new Date(date + 'T00:00:00Z'); return `${DOW[d.getUTCDay()]} ${d.getUTCDate()} ${MON[d.getUTCMonth()]}`; };
function rel(date) {
  const n = clinicNow().date;
  return date === n ? `сегодня, ${fd(date)}` : date === addDays(n, 1) ? `завтра, ${fd(date)}` : fd(date);
}
const ST = { new: ['🆕', 'новая'], confirmed: ['✅', 'подтверждена'], done: ['🏁', 'приём состоялся'], cancelled: ['❌', 'отменена'], noshow: ['🚫', 'не пришёл'] };

function apptCard(a) {
  const [em, label] = ST[a.status] || ['•', a.status];
  return [
    `🗓 <b>Запись #${a.id}</b> · ${em} ${label}`,
    `👤 <b>${esc(a.name)}</b>`,
    `📞 ${esc(prettyPhone(a.phone))}`,
    `🕘 ${rel(a.date)}, <b>${a.time}</b>`,
    a.service_name_ru ? `🩺 ${esc(a.service_name_ru)}` : '',
    a.staff_name_ru ? `👨‍⚕️ ${esc(a.staff_name_ru)}` : '👨‍⚕️ <i>врач не выбран</i>',
    a.comment ? `💬 ${esc(a.comment)}` : '',
    a.note ? `📝 <i>${esc(a.note)}</i>` : '',
    a.source !== 'site' ? `↳ источник: ${esc(a.source)}` : '',
  ].filter(Boolean).join('\n');
}
function apptButtons(a) {
  const id = a.id;
  const rows = [];
  if (a.status === 'new') rows.push([btn('✅ Подтвердить', `a:ok:${id}`), btn('❌ Отклонить', `a:no:${id}`)]);
  else if (a.status === 'confirmed') rows.push([btn('🏁 Приём состоялся', `a:done:${id}`), btn('🚫 Не пришёл', `a:miss:${id}`)]);
  else rows.push([btn('↩️ Вернуть в «новые»', `a:reset:${id}`)]);
  if (a.status === 'new' || a.status === 'confirmed') rows.push([btn('🕒 Перенести', `a:mv:${id}`), btn('📝 Заметка', `a:note:${id}`), ...(a.status === 'confirmed' ? [btn('❌ Отменить', `a:no:${id}`)] : [])]);
  return kb(rows);
}

/* ---------- кто есть кто ---------- */
const userByChat = (chatId) => q.get('SELECT * FROM users WHERE tg_chat_id=? AND active=1', chatId);
const linkedUsers = () => q.all('SELECT * FROM users WHERE tg_chat_id IS NOT NULL AND active=1');
const isManager = (u) => u.role === 'admin' || u.role === 'reception';
const can = (u, perm) => ({
  inbox: isManager(u), find: isManager(u), news: isManager(u), broadcast: u.role === 'admin', allAppts: isManager(u), stats: true,
}[perm] ?? false);
const scopeStaff = (u) => (u.role === 'doctor' ? (u.staff_id || -1) : null);

const setState = (chatId, state, data = {}) => q.run('INSERT INTO tg_state(chat_id,state,data) VALUES(?,?,?) ON CONFLICT(chat_id) DO UPDATE SET state=excluded.state, data=excluded.data', chatId, state, JSON.stringify(data));
const getState = (chatId) => { const r = q.get('SELECT * FROM tg_state WHERE chat_id=?', chatId); return r ? { state: r.state, data: JSON.parse(r.data) } : null; };
const clearState = (chatId) => q.run('DELETE FROM tg_state WHERE chat_id=?', chatId);

/* ---------- привязка аккаунта ---------- */
export function createLinkCode(userId) {
  const code = 'L' + sha256(`${userId}:${Date.now()}:${Math.random()}`).slice(0, 9).toUpperCase();
  q.run('UPDATE users SET link_code=?, link_code_exp=? WHERE id=?', code, new Date(Date.now() + 15 * 60e3).toISOString(), userId);
  const username = botStatus().username;
  return { code, expires_in_min: 15, url: username ? `https://t.me/${username}?start=${code}` : null, bot_enabled: !!TOKEN };
}
export function unlinkUser(userId) { q.run('UPDATE users SET tg_chat_id=NULL, tg_username=NULL WHERE id=?', userId); }

function tryLink(chatId, from, code) {
  const key = `link:${chatId}`;
  linkAttempts[key] = (linkAttempts[key] || []).filter((t) => Date.now() - t < 600e3);
  if (linkAttempts[key].length >= 5) return { error: 'Слишком много попыток. Подождите 10 минут.' };
  linkAttempts[key].push(Date.now());
  const u = q.get('SELECT * FROM users WHERE link_code=? AND link_code_exp>? AND active=1', String(code).toUpperCase(), nowISO());
  if (!u) return { error: 'Код недействителен или истёк. Попросите администратора выдать новую ссылку.' };
  q.run('UPDATE users SET tg_chat_id=NULL WHERE tg_chat_id=?', chatId);
  q.run('UPDATE users SET tg_chat_id=?, tg_username=?, link_code=NULL, link_code_exp=NULL WHERE id=?', chatId, from?.username || null, u.id);
  logActivity(u.name, 'Подключил Telegram');
  return { user: q.get('SELECT * FROM users WHERE id=?', u.id) };
}
const linkAttempts = {};

/* ---------- меню ---------- */
const ROLE_RU = { admin: 'администратор', reception: 'регистратура', doctor: 'врач' };
function menuMarkup(u) {
  const rows = isManager(u)
    ? [['📅 Сегодня', '📆 Завтра'], ['🆕 Новые заявки', '💬 Обращения'], ['🔎 Найти пациента', '📊 Сводка'], ['⚙️ Настройки', '❓ Помощь']]
    : [['📅 Сегодня', '📆 Завтра'], ['🗓 Неделя', '📊 Сводка'], ['⚙️ Настройки', '❓ Помощь']];
  return { keyboard: rows.map((r) => r.map((text) => ({ text }))), resize_keyboard: true, is_persistent: true };
}
const MENU_CMD = { '📅 Сегодня': '/today', '📆 Завтра': '/tomorrow', '🗓 Неделя': '/week', '🆕 Новые заявки': '/new', '💬 Обращения': '/inbox', '🔎 Найти пациента': '/find', '📊 Сводка': '/stats', '⚙️ Настройки': '/settings', '❓ Помощь': '/help' };

const HELP = (u) => [
  `<b>otalor · помощь</b> (${ROLE_RU[u.role]})`,
  '',
  '📅 /today, /tomorrow, /week — расписание',
  isManager(u) ? '🆕 /new — заявки, ждущие подтверждения' : '',
  isManager(u) ? '💬 /inbox — обращения пациентов. Просто ответьте (reply) на уведомление — сообщение уйдёт пациенту на сайт' : '',
  isManager(u) ? '🔎 /find имя или телефон — найти пациента и его записи' : '',
  '📊 /stats — сводка',
  can(u, 'news') ? '📰 /news — опубликовать новость прямо из Telegram (текст + фото)' : '',
  can(u, 'broadcast') ? '📣 /broadcast текст — объявление всем сотрудникам' : '',
  '⚙️ /settings — какие уведомления получать',
  '🔌 /unlink — отвязать этот Telegram',
  '',
  '<i>Утром бот присылает план дня, за 30 минут до приёма — напоминание, а если пациент ждёт ответа дольше 15 минут — пинг регистратуре.</i>',
].filter((x) => x !== '').join('\n');

/* ---------- списки ---------- */
function listButtons(rows) {
  return kb(rows.slice(0, 30).map((a) => [btn(`${a.time} ${ST[a.status]?.[0] || ''} ${a.name}${a.staff_name_ru ? ' · ' + a.staff_name_ru.split(' ')[0] : ''}`.slice(0, 60), `a:open:${a.id}`)]));
}
async function showDay(chatId, u, date) {
  const rows = dayAppointments(date, scopeStaff(u));
  if (!rows.length) return send(chatId, `📭 На ${rel(date)} записей нет.`);
  const n = (s) => rows.filter((r) => r.status === s).length;
  const head = `📅 <b>${rel(date)}</b> — ${rows.length} зап.\n🆕 ${n('new')} · ✅ ${n('confirmed')} · 🏁 ${n('done')}${n('noshow') ? ` · 🚫 ${n('noshow')}` : ''}\n\n<i>Нажмите на запись, чтобы открыть карточку.</i>`;
  return send(chatId, head, { reply_markup: listButtons(rows) });
}
async function showWeek(chatId, u) {
  const today = clinicNow().date, sf = scopeStaff(u);
  const lines = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(today, i), rows = dayAppointments(d, sf);
    lines.push(`${i === 0 ? '▶️' : '▫️'} <b>${fd(d)}</b> — ${rows.length ? `${rows.length} зап.${rows.some((r) => r.status === 'new') ? ' · есть 🆕' : ''}` : '—'}`);
  }
  return send(chatId, `🗓 <b>Ближайшая неделя</b>\n\n${lines.join('\n')}`, {
    reply_markup: kb([[btn('Сегодня', 'd:0'), btn('Завтра', 'd:1'), btn('+2', 'd:2'), btn('+3', 'd:3')]]),
  });
}
async function showNew(chatId) {
  const rows = q.all(`SELECT a.*, s.name_ru AS staff_name_ru, sv.name_ru AS service_name_ru FROM appointments a LEFT JOIN staff s ON s.id=a.staff_id LEFT JOIN services sv ON sv.id=a.service_id
    WHERE a.status='new' AND a.date >= ? ORDER BY a.date, a.time LIMIT 30`, clinicNow().date);
  if (!rows.length) return send(chatId, '🎉 Все заявки обработаны.');
  return send(chatId, `🆕 <b>Ждут подтверждения: ${rows.length}</b>`, {
    reply_markup: kb(rows.map((a) => [btn(`${fd(a.date)} ${a.time} · ${a.name}`.slice(0, 60), `a:open:${a.id}`)])),
  });
}
async function showInbox(chatId) {
  const ts = listThreads({ status: 'open', limit: 20 });
  if (!ts.length) return send(chatId, '📭 Открытых обращений нет.');
  return send(chatId, `💬 <b>Обращения пациентов (${ts.length})</b>\n🔴 — есть непрочитанные`, {
    reply_markup: kb(ts.map((t) => [btn(`${t.unread_staff ? '🔴' : '⚪️'} ${t.name}: ${(t.last_body || '').slice(0, 30)}`.slice(0, 60), `t:open:${t.id}`)])),
  });
}
async function showThread(chatId, threadId, withMap = true) {
  const t = getThread(threadId);
  if (!t) return send(chatId, 'Обращение не найдено.');
  const msgs = threadMessages(t.id).slice(-6);
  const body = msgs.map((m) => `${m.sender === 'patient' ? '👤' : '🩺'} ${esc(m.body)}`).join('\n\n');
  const sent = await send(chatId, `💬 <b>${esc(t.name)}</b>${t.phone ? ` · ${esc(prettyPhone(t.phone))}` : ''}${t.status === 'closed' ? ' · <i>закрыто</i>' : ''}\n\n${body}\n\n<i>Ответьте (reply) на это сообщение или нажмите «Ответить».</i>`, {
    reply_markup: kb([[btn('✍️ Ответить', `t:rep:${t.id}`), btn(t.status === 'closed' ? '↩️ Открыть' : '✔️ Закрыть', `t:${t.status === 'closed' ? 'open2' : 'close'}:${t.id}`)]]),
  });
  if (sent && withMap) q.run('INSERT OR REPLACE INTO tg_msgmap(chat_id,message_id,thread_id) VALUES(?,?,?)', chatId, sent.message_id, t.id);
}
async function showFind(chatId, text) {
  const digits = text.replace(/\D/g, '');
  const rows = q.all(`SELECT a.*, s.name_ru AS staff_name_ru, sv.name_ru AS service_name_ru FROM appointments a LEFT JOIN staff s ON s.id=a.staff_id LEFT JOIN services sv ON sv.id=a.service_id
    WHERE a.name LIKE ? ${digits.length >= 4 ? 'OR a.phone LIKE ?' : ''} ORDER BY a.date DESC, a.time DESC LIMIT 15`, `%${text}%`, ...(digits.length >= 4 ? [`%${digits}%`] : []));
  if (!rows.length) return send(chatId, `Никого не нашёл по «${esc(text)}».`);
  return send(chatId, `🔎 Найдено записей: ${rows.length}`, {
    reply_markup: kb(rows.map((a) => [btn(`${fd(a.date)} ${a.time} ${ST[a.status][0]} ${a.name}`.slice(0, 60), `a:open:${a.id}`)])),
  });
}
async function showStats(chatId, u) {
  const today = clinicNow().date, sf = scopeStaff(u);
  const rows = dayAppointments(today, sf);
  const cnt = (s) => rows.filter((r) => r.status === s).length;
  let text = `📊 <b>Сводка · ${rel(today)}</b>\n\nЗаписей сегодня: <b>${rows.length}</b>\n🆕 ${cnt('new')} · ✅ ${cnt('confirmed')} · 🏁 ${cnt('done')} · 🚫 ${cnt('noshow')}`;
  if (isManager(u)) {
    const s = dashboardStats();
    text += `\n\nНа 7 дней вперёд: <b>${s.week}</b>\nЖдут подтверждения (всего): <b>${s.pending}</b>\nНепрочитанные обращения: <b>${s.unread}</b>`;
  } else {
    const week = Array.from({ length: 7 }, (_, i) => dayAppointments(addDays(today, i), sf).length).reduce((a, b) => a + b, 0);
    text += `\n\nНа ближайшие 7 дней: <b>${week}</b>`;
  }
  return send(chatId, text);
}
async function showSettings(chatId, u, messageId) {
  const p = notifyPrefs(u);
  const items = [['appt', 'Новые записи'], ['remind', 'Напоминания о приёме'], ['digest', 'Утренняя сводка'], ...(isManager(u) ? [['msg', 'Сообщения пациентов'], ['nudge', 'Пинг «пациент ждёт»']] : [])];
  const text = `⚙️ <b>Уведомления</b>\nВы: ${esc(u.name)} · ${ROLE_RU[u.role]}${u.role === 'doctor' && !u.staff_id ? '\n⚠️ Ваш аккаунт не связан с карточкой врача — расписание будет пустым. Скажите администратору.' : ''}`;
  const markup = kb(items.map(([k, label]) => [btn(`${p[k] ? '🔔' : '🔕'} ${label}`, `s:${k}`)]));
  return messageId ? edit(chatId, messageId, text, markup) : send(chatId, text, { reply_markup: markup });
}

/* ---------- действия над записью ---------- */
function canSeeAppt(u, a) { return isManager(u) || a.staff_id === u.staff_id; }
function parseWhen(text) {
  const now = clinicNow();
  const t = text.trim().toLowerCase().replace(/,/g, ' ');
  let m;
  const time = (s) => { const x = /(\d{1,2})[:.](\d{2})/.exec(s); return x ? `${x[1].padStart(2, '0')}:${x[2]}` : null; };
  if ((m = /^(?:завтра)\s+(.*)$/.exec(t))) return time(m[1]) && { date: addDays(now.date, 1), time: time(m[1]) };
  if ((m = /^(?:сегодня)\s+(.*)$/.exec(t))) return time(m[1]) && { date: now.date, time: time(m[1]) };
  if ((m = /^(\d{1,2})\.(\d{1,2})(?:\.(\d{2,4}))?\s+(\d{1,2}[:.]\d{2})$/.exec(t))) {
    let y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : +now.date.slice(0, 4);
    let date = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    if (!m[3] && date < now.date) date = `${y + 1}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return { date, time: time(m[4]) };
  }
  if ((m = /^(\d{1,2}[:.]\d{2})$/.exec(t))) return { date: now.date, time: time(m[1]) };
  return null;
}

async function handleAppt(chatId, u, cb, action, id) {
  const a = getAppointment(id);
  if (!a || !canSeeAppt(u, a)) return answer(cb.id, 'Запись недоступна', true);
  const actor = `${u.name} (Telegram)`;
  if (action === 'open') { await answer(cb.id); return send(chatId, apptCard(a), { reply_markup: apptButtons(a) }); }
  const transitions = { ok: 'confirmed', no: 'cancelled', done: 'done', miss: 'noshow', reset: 'new' };
  if (transitions[action]) {
    const row = updateAppointment(id, { status: transitions[action] }, actor);
    await answer(cb.id, `${ST[row.status][0]} ${ST[row.status][1]}`);
    return edit(chatId, cb.message.message_id, apptCard(row), apptButtons(row));
  }
  if (action === 'mv') {
    setState(chatId, 'move', { id, mid: cb.message.message_id });
    await answer(cb.id);
    return send(chatId, `🕒 Новое время для записи #${id} (${esc(a.name)}).\nНапишите: <code>12.12 15:30</code>, <code>завтра 10:00</code> или просто <code>14:30</code> (сегодня).\n/cancel — отмена`);
  }
  if (action === 'note') {
    setState(chatId, 'note', { id, mid: cb.message.message_id });
    await answer(cb.id);
    return send(chatId, `📝 Напишите заметку к записи #${id}. Она видна только персоналу. «-» — очистить.\n/cancel — отмена`);
  }
}

/* ---------- обработка текста ---------- */
async function handleText(chatId, u, msg) {
  const text = (msg.text || '').trim();
  const st = getState(chatId);

  // Reply на уведомление/диалог → ответ пациенту на сайте
  if (msg.reply_to_message && can(u, 'inbox')) {
    const map = q.get('SELECT thread_id FROM tg_msgmap WHERE chat_id=? AND message_id=?', chatId, msg.reply_to_message.message_id);
    if (map && text && !text.startsWith('/')) return replyToThread(chatId, u, map.thread_id, text);
  }
  if (st && !text.startsWith('/') && !MENU_CMD[text]) {
    if (st.state === 'chat' && can(u, 'inbox')) return replyToThread(chatId, u, st.data.thread, text);
    if (st.state === 'find') { clearState(chatId); return showFind(chatId, text); }
    if (st.state === 'note') {
      clearState(chatId);
      const row = updateAppointment(st.data.id, { note: text === '-' ? '' : text }, `${u.name} (Telegram)`);
      await send(chatId, '📝 Заметка сохранена.');
      return edit(chatId, st.data.mid, apptCard(row), apptButtons(row));
    }
    if (st.state === 'move') {
      const when = parseWhen(text);
      if (!when) return send(chatId, 'Не понял формат. Примеры: <code>12.12 15:30</code>, <code>завтра 10:00</code>.');
      const slots = slotsFor(when.date, null);
      const slot = slots.find((s) => s.time === when.time);
      const cur = getAppointment(st.data.id);
      if (!slot || (!slot.free && !(cur.date === when.date && cur.time === when.time))) {
        const free = slots.filter((s) => s.free).map((s) => s.time).slice(0, 14);
        return send(chatId, `⛔ ${rel(when.date)} в ${when.time} недоступно.${free.length ? `\nСвободно: ${free.join(', ')}` : '\nВ этот день приёма нет.'}`);
      }
      clearState(chatId);
      const row = updateAppointment(st.data.id, { date: when.date, time: when.time }, `${u.name} (Telegram)`);
      await send(chatId, `✅ Перенесено на ${rel(row.date)}, ${row.time}.`);
      return edit(chatId, st.data.mid, apptCard(row), apptButtons(row));
    }
    if (st.state === 'news_title') { setState(chatId, 'news_body', { title: text.slice(0, 200) }); return send(chatId, '✍️ Теперь текст новости. Можно использовать <code>**жирный**</code>, <code>## Заголовок</code>, списки <code>- пункт</code>.\n/cancel — отмена'); }
    if (st.state === 'news_body') { setState(chatId, 'news_photo', { ...st.data, body: text }); return send(chatId, '🖼 Пришлите обложку (фото) или нажмите «Без фото».', { reply_markup: kb([[btn('Без фото', 'n:nophoto')]]) }); }
  }
  if (st?.state === 'news_photo' && msg.photo?.length) return newsPhoto(chatId, st, msg);

  // команды
  const [cmdRaw, ...rest] = (MENU_CMD[text] || text).split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@\w+$/, '');
  const arg = rest.join(' ').trim();
  if (cmd.startsWith('/') && cmd !== '/cancel') clearState(chatId);
  switch (cmd) {
    case '/start': case '/menu': return send(chatId, `Привет, ${esc(u.name)}! Меню внизу 👇`, { reply_markup: menuMarkup(u) });
    case '/help': return send(chatId, HELP(u), { reply_markup: menuMarkup(u) });
    case '/cancel': case '/stop': clearState(chatId); return send(chatId, 'Ок, отменено.', { reply_markup: menuMarkup(u) });
    case '/today': return showDay(chatId, u, clinicNow().date);
    case '/tomorrow': return showDay(chatId, u, addDays(clinicNow().date, 1));
    case '/week': return showWeek(chatId, u);
    case '/new': return can(u, 'allAppts') ? showNew(chatId) : send(chatId, 'Эта команда для регистратуры.');
    case '/inbox': return can(u, 'inbox') ? showInbox(chatId) : send(chatId, 'Эта команда для регистратуры.');
    case '/stats': return showStats(chatId, u);
    case '/settings': return showSettings(chatId, u);
    case '/whoami': return send(chatId, `${esc(u.name)} · ${ROLE_RU[u.role]} · @${esc(u.tg_username || '—')}`);
    case '/unlink': unlinkUser(u.id); return send(chatId, 'Telegram отвязан. Чтобы подключить снова — нужна новая ссылка от администратора.', { reply_markup: { remove_keyboard: true } });
    case '/find':
      if (!can(u, 'find')) return send(chatId, 'Эта команда для регистратуры.');
      if (arg) return showFind(chatId, arg);
      setState(chatId, 'find'); return send(chatId, '🔎 Введите имя или телефон пациента (хотя бы 4 цифры).');
    case '/news':
      if (!can(u, 'news')) return send(chatId, 'Нет доступа.');
      setState(chatId, 'news_title'); return send(chatId, '📰 <b>Новая новость.</b> Напишите заголовок.\n/cancel — отмена');
    case '/broadcast': {
      if (!can(u, 'broadcast')) return send(chatId, 'Нет доступа.');
      if (!arg) return send(chatId, 'Использование: <code>/broadcast Текст объявления</code>');
      const n = linkedUsers().length;
      setState(chatId, 'broadcast', { text: arg });
      return send(chatId, `📣 Отправить всем подключённым сотрудникам (${n})?\n\n${esc(arg)}`, { reply_markup: kb([[btn('Отправить', 'b:send'), btn('Отмена', 'b:cancel')]]) });
    }
    default:
      if (cmd.startsWith('/')) return send(chatId, 'Не знаю такую команду. /help — список.');
      return send(chatId, 'Воспользуйтесь меню ниже или /help.', { reply_markup: menuMarkup(u) });
  }
}

async function replyToThread(chatId, u, threadId, text) {
  const t = getThread(threadId);
  if (!t) return send(chatId, 'Обращение не найдено.');
  addMessage(threadId, 'staff', text, u.id, `${u.name} (Telegram)`);
  setState(chatId, 'chat', { thread: threadId });
  return send(chatId, `✅ Отправлено: ${esc(t.name)}.\n<i>Режим диалога включён — следующие сообщения тоже уйдут пациенту. /stop — выйти.</i>`);
}

async function newsPhoto(chatId, st, msg) {
  try {
    const file = await api('getFile', { file_id: msg.photo[msg.photo.length - 1].file_id });
    const res = await fetch(`${API}/file/bot${TOKEN}/${file.file_path}`, { signal: AbortSignal.timeout(30000) });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) return send(chatId, 'Фото слишком большое (до 5 МБ).');
    const cover = saveImage(buf);
    return newsPreview(chatId, { ...st.data, cover });
  } catch (e) {
    console.error('[bot] photo failed:', e.message);
    return send(chatId, 'Не удалось получить фото. Попробуйте ещё раз или нажмите «Без фото».', { reply_markup: kb([[btn('Без фото', 'n:nophoto')]]) });
  }
}
async function newsPreview(chatId, data) {
  setState(chatId, 'news_confirm', data);
  return send(chatId, `📰 <b>${esc(data.title)}</b>\n\n${esc(data.body.slice(0, 600))}${data.body.length > 600 ? '…' : ''}\n\n${data.cover ? '🖼 с обложкой' : 'без обложки'}`, {
    reply_markup: kb([[btn('🚀 Опубликовать', 'n:pub'), btn('💾 Черновик', 'n:draft')], [btn('Отмена', 'n:cancel')]]),
  });
}

/* ---------- callback-кнопки ---------- */
async function handleCallback(cb) {
  const chatId = cb.message?.chat?.id;
  const u = chatId && userByChat(chatId);
  if (!u) return answer(cb.id, 'Нет доступа', true);
  const [kind, action, arg] = cb.data.split(':');
  try {
    if (kind === 'a') return await handleAppt(chatId, u, cb, action, +arg);
    if (kind === 'd') { await answer(cb.id); return showDay(chatId, u, addDays(clinicNow().date, +action)); }
    if (kind === 's') {
      const p = notifyPrefs(u);
      if (!(action in p)) return answer(cb.id);
      q.run('UPDATE users SET notify=? WHERE id=?', JSON.stringify({ ...p, [action]: !p[action] }), u.id);
      await answer(cb.id, 'Сохранено');
      return showSettings(chatId, q.get('SELECT * FROM users WHERE id=?', u.id), cb.message.message_id);
    }
    if (kind === 't' && can(u, 'inbox')) {
      const id = +arg || +action;
      if (action === 'open') { await answer(cb.id); q.run('UPDATE threads SET unread_staff=0 WHERE id=?', id); return showThread(chatId, id); }
      if (action === 'rep') { setState(chatId, 'chat', { thread: id }); await answer(cb.id); return send(chatId, '✍️ Пишите — сообщения уйдут пациенту. /stop — выйти из диалога.'); }
      if (action === 'close') { setThreadStatus(id, 'closed', `${u.name} (Telegram)`); await answer(cb.id, 'Закрыто'); return edit(chatId, cb.message.message_id, cb.message.text + '\n\n✔️ <i>Закрыто</i>', kb([[btn('↩️ Открыть', `t:open2:${id}`)]])); }
      if (action === 'open2') { setThreadStatus(id, 'open', `${u.name} (Telegram)`); return answer(cb.id, 'Открыто'); }
    }
    if (kind === 'n' && can(u, 'news')) {
      const st = getState(chatId);
      if (action === 'cancel') { clearState(chatId); await answer(cb.id); return send(chatId, 'Отменено.'); }
      if (action === 'nophoto' && st?.state === 'news_photo') { await answer(cb.id); return newsPreview(chatId, st.data); }
      if ((action === 'pub' || action === 'draft') && st?.state === 'news_confirm') {
        const n = createNews({ ...st.data, published: action === 'pub' }, `${u.name} (Telegram)`);
        clearState(chatId);
        await answer(cb.id, action === 'pub' ? 'Опубликовано' : 'Сохранено');
        return send(chatId, action === 'pub' ? `🚀 Опубликовано: ${esc(process.env.PUBLIC_URL || '')}/news/${n.slug}` : '💾 Сохранено как черновик. Опубликовать можно в админ-панели (добавьте перевод на узбекский).');
      }
    }
    if (kind === 'b' && can(u, 'broadcast')) {
      const st = getState(chatId);
      if (action === 'send' && st?.state === 'broadcast') { clearState(chatId); await answer(cb.id, 'Отправляю…'); const n = await broadcastToStaff(`📣 <b>Объявление</b> от ${esc(u.name)}\n\n${esc(st.data.text)}`); return send(chatId, `Отправлено: ${n}`); }
      clearState(chatId); return answer(cb.id, 'Отменено');
    }
    return answer(cb.id);
  } catch (e) {
    console.error('[bot] callback error:', e);
    return answer(cb.id, 'Ошибка: ' + (e.message || 'что-то пошло не так'), true);
  }
}

/* ---------- рассылки ---------- */
export async function broadcastToStaff(html, filter = () => true) {
  let n = 0;
  for (const u of linkedUsers().filter(filter)) { if (await send(u.tg_chat_id, html)) n++; }
  return n;
}
const wants = (u, pref) => notifyPrefs(u)[pref];

bus.on('appointment:new', async (a) => {
  if (!running) return;
  for (const u of linkedUsers()) {
    if (!wants(u, 'appt')) continue;
    if (u.role === 'doctor' && (!u.staff_id || u.staff_id !== a.staff_id)) continue;
    await send(u.tg_chat_id, `🔔 <b>Новая запись с сайта</b>\n\n${apptCard(a)}`, { reply_markup: apptButtons(a) });
  }
});
bus.on('appointment:update', async (row, prev, actor) => {
  if (!running || !row || !prev) return;
  const moved = row.date !== prev.date || row.time !== prev.time;
  const cancelled = row.status === 'cancelled' && prev.status !== 'cancelled';
  if (!moved && !cancelled) return;
  for (const u of linkedUsers()) {
    if (u.role !== 'doctor' || !u.staff_id || u.staff_id !== row.staff_id || !wants(u, 'appt')) continue;
    if (actor && actor.startsWith(u.name)) continue;
    await send(u.tg_chat_id, `${cancelled ? '❌ <b>Запись отменена</b>' : '🕒 <b>Запись перенесена</b>'}\n\n${apptCard(row)}`);
  }
});
bus.on('message:new', async (thread, msg, fromPatient) => {
  if (!running || !fromPatient) return;
  for (const u of linkedUsers()) {
    if (!isManager(u) || !wants(u, 'msg')) continue;
    const sent = await send(u.tg_chat_id, `💬 <b>${esc(thread.name)}</b>${thread.phone ? ` · ${esc(prettyPhone(thread.phone))}` : ''}\n\n${esc(msg.body)}\n\n<i>Ответьте (reply) на это сообщение — ответ уйдёт пациенту на сайт.</i>`, {
      reply_markup: kb([[btn('✍️ Ответить', `t:rep:${thread.id}`), btn('✔️ Закрыть', `t:close:${thread.id}`)]]),
    });
    if (sent) q.run('INSERT OR REPLACE INTO tg_msgmap(chat_id,message_id,thread_id) VALUES(?,?,?)', u.tg_chat_id, sent.message_id, thread.id);
  }
});

/* ---------- планировщик: утренняя сводка, напоминания, пинги ---------- */
const nudgedAppts = new Set();
async function tick() {
  if (!running) return;
  const s = getSettings(), now = clinicNow();
  const workDay = String(s.work_days).split(',').map(Number).includes(now.dow);
  const inHours = workDay && minutes(now.time) >= minutes(s.work_start) && minutes(now.time) < minutes(s.work_end);

  // 1) утренняя сводка (в течение 3 часов после назначенного времени, один раз в день)
  if (workDay && s.last_digest_date !== now.date && minutes(now.time) >= minutes(s.digest_time) && minutes(now.time) < minutes(s.digest_time) + 180) {
    setSetting('last_digest_date', now.date);
    for (const u of linkedUsers()) {
      if (!wants(u, 'digest')) continue;
      const rows = dayAppointments(now.date, scopeStaff(u));
      let text = `☀️ <b>Доброе утро, ${esc(u.name.split(' ')[0])}!</b>\n${rel(now.date)}\n\n`;
      if (!rows.length) text += 'На сегодня записей пока нет.';
      else text += rows.slice(0, 25).map((a) => `${a.time} ${ST[a.status][0]} ${esc(a.name)}${a.service_name_ru ? ` · ${esc(a.service_name_ru)}` : ''}${isManager(u) && a.staff_name_ru ? ` · ${esc(a.staff_name_ru.split(' ')[0])}` : ''}`).join('\n');
      if (isManager(u)) {
        const st = dashboardStats();
        text += `\n\n🆕 Ждут подтверждения: <b>${st.pending}</b> · 💬 Непрочитанных: <b>${st.unread}</b>`;
      }
      await send(u.tg_chat_id, text, { reply_markup: rows.length ? listButtons(rows) : undefined });
    }
  }

  // 2) напоминание о ближайших приёмах (врачу; если врач не назначен/не подключён — регистратуре)
  const remindMin = +s.remind_min || 30;
  const soon = q.all(`SELECT a.*, s.name_ru AS staff_name_ru, sv.name_ru AS service_name_ru FROM appointments a LEFT JOIN staff s ON s.id=a.staff_id LEFT JOIN services sv ON sv.id=a.service_id
    WHERE a.date=? AND a.status='confirmed' AND a.reminded=0`, now.date)
    .filter((a) => { const d = minutes(a.time) - minutes(now.time); return d >= 0 && d <= remindMin; });
  for (const a of soon) {
    q.run('UPDATE appointments SET reminded=1 WHERE id=?', a.id);
    const users = linkedUsers().filter((u) => wants(u, 'remind'));
    const docs = users.filter((u) => u.role === 'doctor' && u.staff_id && u.staff_id === a.staff_id);
    const targets = docs.length ? docs : users.filter(isManager);
    for (const u of targets) await send(u.tg_chat_id, `⏰ <b>Через ${minutes(a.time) - minutes(now.time)} мин приём</b>\n\n${apptCard(a)}`, { reply_markup: apptButtons(a) });
  }

  // 3) пинг: пациент ждёт ответа / заявка не подтверждена — только в рабочие часы
  if (inHours) {
    const nudgeMs = (+s.nudge_min || 15) * 60e3;
    const waiting = q.all('SELECT * FROM threads WHERE status=? AND unread_staff>0 AND nudged=0', 'open').filter((t) => Date.now() - new Date(t.last_at).getTime() >= nudgeMs);
    for (const t of waiting) {
      q.run('UPDATE threads SET nudged=1 WHERE id=?', t.id);
      const mins = Math.round((Date.now() - new Date(t.last_at).getTime()) / 60e3);
      for (const u of linkedUsers().filter((x) => isManager(x) && wants(x, 'nudge'))) await send(u.tg_chat_id, `⏳ Пациент <b>${esc(t.name)}</b> ждёт ответа уже ${mins} мин.`, { reply_markup: kb([[btn('Открыть', `t:open:${t.id}`)]]) });
    }
    const stale = q.all(`SELECT a.*, s.name_ru AS staff_name_ru, sv.name_ru AS service_name_ru FROM appointments a LEFT JOIN staff s ON s.id=a.staff_id LEFT JOIN services sv ON sv.id=a.service_id WHERE a.status='new' AND a.date>=?`, now.date)
      .filter((a) => !nudgedAppts.has(a.id) && Date.now() - new Date(a.created_at).getTime() >= nudgeMs && Date.now() - new Date(a.created_at).getTime() < 3 * 3600e3);
    for (const a of stale) {
      nudgedAppts.add(a.id);
      for (const u of linkedUsers().filter((x) => isManager(x) && wants(x, 'nudge'))) await send(u.tg_chat_id, `⏳ Заявка не подтверждена уже больше ${Math.round(nudgeMs / 60e3)} мин:\n\n${apptCard(a)}`, { reply_markup: apptButtons(a) });
    }
  }
}

/* ---------- приём обновлений ---------- */
const lastSeen = new Map();
async function handleUpdate(up) {
  try {
    if (up.callback_query) return await handleCallback(up.callback_query);
    const msg = up.message;
    if (!msg || msg.chat?.type !== 'private') return; // группы и каналы игнорируем
    const chatId = msg.chat.id;
    const text = (msg.text || '').trim();
    const startM = /^\/start(?:@\w+)?\s+(\S+)/.exec(text);
    if (startM) {
      const r = tryLink(chatId, msg.from, startM[1]);
      if (r.error) return send(chatId, `⛔ ${r.error}`);
      return send(chatId, `✅ <b>Готово!</b> Telegram подключён к аккаунту <b>${esc(r.user.name)}</b> (${ROLE_RU[r.user.role]}).\n\nМеню ниже. /help — что я умею.`, { reply_markup: menuMarkup(r.user) });
    }
    const u = userByChat(chatId);
    if (!u) {
      const t = Date.now();
      if (t - (lastSeen.get(chatId) || 0) < 3000) return;
      lastSeen.set(chatId, t);
      return send(chatId, '🔒 Это служебный бот клиники otalor — он работает только для сотрудников.\nПопросите администратора выдать ссылку-приглашение в админ-панели.');
    }
    return await handleText(chatId, u, msg);
  } catch (e) {
    console.error('[bot] update error:', e);
  }
}

async function pollLoop() {
  while (!stopFlag) {
    try {
      const updates = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query'] }, { timeoutMs: 40000 });
      for (const up of updates) { offset = up.update_id + 1; await handleUpdate(up); }
    } catch (e) {
      if (stopFlag) break;
      console.error('[bot] poll error:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  running = false;
}

export async function startBot() {
  if (!TOKEN) { console.log('[bot] TELEGRAM_BOT_TOKEN не задан — Telegram-бот выключен.'); return; }
  try {
    me = await api('getMe');
    setSetting('bot_username', me.username || '');
    await api('setMyCommands', {
      commands: [
        { command: 'today', description: 'Записи на сегодня' }, { command: 'tomorrow', description: 'Записи на завтра' }, { command: 'week', description: 'Неделя' },
        { command: 'new', description: 'Заявки, ждущие подтверждения' }, { command: 'inbox', description: 'Обращения пациентов' }, { command: 'find', description: 'Найти пациента' },
        { command: 'stats', description: 'Сводка' }, { command: 'news', description: 'Опубликовать новость' }, { command: 'settings', description: 'Уведомления' }, { command: 'help', description: 'Помощь' },
      ],
    }).catch(() => {});
    running = true; stopFlag = false;
    console.log(`[bot] запущен: @${me.username}`);
    pollLoop();
    timer = setInterval(() => tick().catch((e) => console.error('[bot] tick error:', e)), 30000);
    timer.unref?.();
  } catch (e) {
    console.error('[bot] не удалось запустить:', e.message);
  }
}
export function stopBot() { stopFlag = true; running = false; if (timer) clearInterval(timer); }
export const _tick = tick; // для тестов
