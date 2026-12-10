// Telegram-бот для сотрудников otalor. Работает через long polling, без внешних библиотек.
// Включается, только если задан токен: в админке (Настройки → Telegram-бот) или в переменной TELEGRAM_BOT_TOKEN.
import { q } from './db.js';
import { saveImage } from './files.js';
import {
  addTelegramMessage, getOrCreateTgThread, bus, getSettings, setSetting, getAppointment, updateAppointment, dayAppointments, slotsFor, addMessage, getThread, threadMessages,
  setThreadStatus, listThreads, createNews, dashboardStats, logActivity, publicUrl,
} from './services.js';
import { notifyPrefs } from './auth.js';
import { patientByTg, upsertPatient, setVerifiedPhone, adoptByPhone } from './patients.js';
import { clinicNow, addDays, esc, minutes, nowISO, prettyPhone, normPhone, dowOf, sha256, randomToken, rateLimit, clip } from './util.js';

// Токен из админки приоритетнее переменной окружения. Нигде, кроме запросов к Telegram, не выводится.
const tok = () => getSettings().bot_token || process.env.TELEGRAM_BOT_TOKEN || '';
const tokSource = () => (getSettings().bot_token ? 'admin' : process.env.TELEGRAM_BOT_TOKEN ? 'env' : '');
const API = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/$/, '');
let me = null, running = false, gen = 0, ctl = null, offset = 0, timer = null;

/** Группа врачей: сюда приходят записи и сообщения пациентов. Подключается командой /setgroup администратором. */
const groupId = () => +getSettings().staff_group_id || 0;
const clearGroup = () => { setSetting('staff_group_id', ''); setSetting('staff_group_title', ''); };

export const botStatus = () => {
  const t = tok();
  const g = groupId();
  return { enabled: !!t, running, username: me?.username || getSettings().bot_username || '', source: tokSource(), hint: t ? `…${t.slice(-4)}` : '', group: { connected: !!g, title: g ? getSettings().staff_group_title : '' } };
};

/* ---------- низкоуровневый API ---------- */
async function api(method, params = {}, { timeoutMs = 30000, signal, token = tok() } = {}) {
  const res = await fetch(`${API}/bot${token}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(params), signal: signal ? AbortSignal.any([AbortSignal.timeout(timeoutMs), signal]) : AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) { const e = new Error(`${method}: ${data.description || res.status}`); e.code = data.error_code; e.params = data.parameters; throw e; }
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
      if (chatId === groupId()) { // группа переехала (supergroup), бота убрали или группа удалена
        if (e.params?.migrate_to_chat_id) setSetting('staff_group_id', String(e.params.migrate_to_chat_id));
        else if (e.code === 403 || (e.code === 400 && /chat not found/i.test(e.message))) {
          clearGroup();
          // без этого уведомления молча уходят в личку, и никто не понимает почему
          broadcastToStaff('⚠️ <b>Группа врачей отключена:</b> бот не смог написать в неё (его убрали из группы, группу удалили или нет прав). Записи и сообщения снова приходят в личные сообщения.\n\nЧтобы вернуть группу: добавьте бота в группу, сделайте администратором и напишите там /setgroup.', (u) => u.role === 'admin').catch(() => {});
        }
      }
      if (e.code === 403) { q.run('UPDATE users SET tg_chat_id=NULL WHERE tg_chat_id=?', chatId); q.run('UPDATE appointments SET pt_chat_id=NULL WHERE pt_chat_id=?', chatId); } // заблокировали бота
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
    a.pt_ack ? '📲 <i>пациент подтвердил, что придёт</i>' : a.pt_chat_id ? (a.pt_mute ? '📲 <i>Telegram подключён, напоминания отключены пациентом</i>' : '📲 <i>напоминания в Telegram подключены</i>') : '',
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
  return { code, expires_in_min: 15, url: username ? `https://t.me/${username}?start=${code}` : null, bot_enabled: !!tok() };
}
export function unlinkUser(userId) {
  const u = q.get('SELECT tg_chat_id FROM users WHERE id=?', userId);
  q.run('UPDATE users SET tg_chat_id=NULL, tg_username=NULL WHERE id=?', userId);
  if (u?.tg_chat_id && running) { // чат бывшего сотрудника возвращается к меню пациента
    api('deleteMyCommands', { scope: { type: 'chat', chat_id: u.tg_chat_id } }).catch(() => {});
    api('setChatMenuButton', { chat_id: u.tg_chat_id, menu_button: { type: 'default' } }).catch(() => {});
  }
}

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
  `<b>OTA LOR CLINIC · помощь</b> (${ROLE_RU[u.role]})`,
  '',
  '📅 /today, /tomorrow, /week — расписание',
  isManager(u) ? '🆕 /new — заявки, ждущие подтверждения' : '',
  isManager(u) ? '💬 /inbox — обращения пациентов. Просто ответьте (reply) на уведомление — сообщение уйдёт пациенту на сайт' : '',
  isManager(u) ? '🔎 /find имя или телефон — найти пациента и его записи' : '',
  '📊 /stats — сводка',
  can(u, 'news') ? '📰 /news — опубликовать новость прямо из Telegram (текст + фото)' : '',
  can(u, 'broadcast') ? '📣 /broadcast текст — объявление всем сотрудникам' : '',
  u.role === 'admin' ? '👥 Группа врачей: добавьте бота в группу и напишите там /setgroup — записи и сообщения пациентов будут приходить в группу с кнопками' : '',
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
    const res = await fetch(`${API}/file/bot${tok()}/${file.file_path}`, { signal: AbortSignal.timeout(30000) });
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
  if (cb.message?.chat?.id && cb.message.chat.id === groupId()) return handleGroupCallback(cb);
  if (String(cb.data).startsWith('p:')) return handlePatientCb(cb); // кнопки пациента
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
        return send(chatId, action === 'pub' ? `🚀 Опубликовано: ${esc(publicUrl())}/news/${n.slug}` : '💾 Сохранено как черновик. Опубликовать можно в админ-панели (добавьте перевод на узбекский).');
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
  const head = `🔔 <b>${a.source === 'app' ? 'Новая запись из Telegram' : 'Новая запись с сайта'}</b>`;
  if (groupId()) { // запись приходит в группу врачей; личные сообщения — только если группа недоступна
    const sent = await send(groupId(), `${head}\n\n${apptCard(a)}`, { reply_markup: grpApptButtons(a) });
    if (sent) { q.run('INSERT OR REPLACE INTO tg_apptmap(chat_id,message_id,appt_id) VALUES(?,?,?)', groupId(), sent.message_id, a.id); return; }
  }
  for (const u of linkedUsers()) {
    if (!wants(u, 'appt')) continue;
    if (u.role === 'doctor' && (!u.staff_id || u.staff_id !== a.staff_id)) continue;
    await send(u.tg_chat_id, `🔔 <b>${a.source === 'app' ? 'Новая запись из Telegram' : 'Новая запись с сайта'}</b>\n\n${apptCard(a)}`, { reply_markup: apptButtons(a) });
  }
});
/* Запись из кабинета пациента уже привязана к его Telegram: подтверждаем в чате и сразу включаем напоминания. */
bus.on('appointment:new', async (a) => {
  try {
    if (!running || a.source !== 'app' || !a.pt_chat_id) return;
    const L = TXT[langOf(a)];
    if (absMin(a.date, a.time) - nowAbs() <= (+getSettings().pt_day_h || 24) * 60) q.run('UPDATE appointments SET rem_day=1 WHERE id=?', a.id); // запись близко — эта карточка и есть первое напоминание
    await send(a.pt_chat_id, `${L.booked}\n\n${ptCard(a)}\n\n${L.bookedTail}`, { reply_markup: ptButtons(a) });
  } catch (e) { console.error('[bot] booked notify error:', e); }
});
bus.on('appointment:update', async (row, prev, actor) => {
  if (!running || !row || !prev) return;
  const moved = row.date !== prev.date || row.time !== prev.time;
  const cancelled = row.status === 'cancelled' && prev.status !== 'cancelled';
  if (!moved && !cancelled) return;
  for (const u of linkedUsers()) {
    if (u.role !== 'doctor' || !u.staff_id || u.staff_id !== row.staff_id || !wants(u, 'appt')) continue;
    if (actor && (actor.startsWith(u.name) || actor === PT_ACTOR)) continue;
    await send(u.tg_chat_id, `${cancelled ? '❌ <b>Запись отменена</b>' : '🕒 <b>Запись перенесена</b>'}\n\n${apptCard(row)}`);
  }
});
bus.on('message:new', async (thread, msg, fromPatient) => {
  if (!running || !fromPatient) return;
  if (groupId()) {
    const sent = await send(groupId(), `💬 <b>${esc(thread.name)}</b>${thread.phone ? ` · ${esc(prettyPhone(thread.phone))}` : ''}${thread.tg_chat_id ? ' · ✈️ Telegram' : ' · 🌐 сайт'}\n\n${esc(msg.body)}`, {
      reply_markup: kb([[btn('✍️ Ответить', `g:rep:${thread.id}`), btn('✔️ Закрыть', `g:close:${thread.id}`)]]),
    });
    if (sent) { q.run('INSERT OR REPLACE INTO tg_msgmap(chat_id,message_id,thread_id) VALUES(?,?,?)', groupId(), sent.message_id, thread.id); return; }
  }
  for (const u of linkedUsers()) {
    if (!isManager(u) || !wants(u, 'msg')) continue;
    const sent = await send(u.tg_chat_id, `💬 <b>${esc(thread.name)}</b>${thread.phone ? ` · ${esc(prettyPhone(thread.phone))}` : ''}${thread.tg_chat_id ? ' · ✈️ Telegram' : ''}\n\n${esc(msg.body)}\n\n<i>Ответьте (reply) на это сообщение — ответ уйдёт пациенту ${thread.tg_chat_id ? 'в Telegram' : 'на сайт'}.</i>`, {
      reply_markup: kb([[btn('✍️ Ответить', `t:rep:${thread.id}`), btn('✔️ Закрыть', `t:close:${thread.id}`)]]),
    });
    if (sent) q.run('INSERT OR REPLACE INTO tg_msgmap(chat_id,message_id,thread_id) VALUES(?,?,?)', u.tg_chat_id, sent.message_id, thread.id);
  }
});

/** Ответ персонала (из бота или админки) уходит пациенту в Telegram, если обращение пришло оттуда. */
bus.on('message:new', async (thread, msg, fromPatient) => {
  try {
    if (!running || fromPatient || !thread?.tg_chat_id) return;
    const who = q.get('SELECT u.name FROM messages m LEFT JOIN users u ON u.id=m.user_id WHERE m.id=?', msg.id)?.name;
    const L = TXT[thread.lang === 'uz' ? 'uz' : 'ru'];
    const ok = await send(thread.tg_chat_id, `${L.fromClinic(who ? esc(who.split(' ')[0]) : '')}\n\n${esc(msg.body)}`);
    if (!ok) { // чаще всего пациент заблокировал бота — персонал должен узнать, а не думать, что ответ дошёл
      const phone = thread.phone ? ` Позвоните: ${esc(prettyPhone(thread.phone))}.` : '';
      for (const u of linkedUsers().filter((x) => isManager(x))) await send(u.tg_chat_id, `⚠️ Ответ пациенту <b>${esc(thread.name)}</b> не доставлен в Telegram (возможно, заблокировал бота).${phone}`);
    }
  } catch (e) { console.error('[bot] deliver to patient failed:', e); }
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

  // 4) напоминания пациентам (за сутки и за пару часов до приёма)
  await patientReminders(now, s);

  // 3) пинг: пациент ждёт ответа / заявка не подтверждена — только в рабочие часы
  if (inHours) {
    const nudgeMs = (+s.nudge_min || 15) * 60e3;
    const waiting = q.all('SELECT * FROM threads WHERE status=? AND unread_staff>0 AND nudged=0', 'open').filter((t) => Date.now() - new Date(t.last_at).getTime() >= nudgeMs);
    for (const t of waiting) {
      q.run('UPDATE threads SET nudged=1 WHERE id=?', t.id);
      const mins = Math.round((Date.now() - new Date(t.last_at).getTime()) / 60e3);
      if (groupId()) {
        const sent = await send(groupId(), `⏳ Пациент <b>${esc(t.name)}</b> ждёт ответа уже ${mins} мин.`, { reply_markup: kb([[btn('✍️ Ответить', `g:rep:${t.id}`), btn('✔️ Закрыть', `g:close:${t.id}`)]]) });
        if (sent) { q.run('INSERT OR REPLACE INTO tg_msgmap(chat_id,message_id,thread_id) VALUES(?,?,?)', groupId(), sent.message_id, t.id); continue; }
      }
      for (const u of linkedUsers().filter((x) => isManager(x) && wants(x, 'nudge'))) await send(u.tg_chat_id, `⏳ Пациент <b>${esc(t.name)}</b> ждёт ответа уже ${mins} мин.`, { reply_markup: kb([[btn('Открыть', `t:open:${t.id}`)]]) });
    }
    const stale = q.all(`SELECT a.*, s.name_ru AS staff_name_ru, sv.name_ru AS service_name_ru FROM appointments a LEFT JOIN staff s ON s.id=a.staff_id LEFT JOIN services sv ON sv.id=a.service_id WHERE a.status='new' AND a.date>=?`, now.date)
      .filter((a) => !nudgedAppts.has(a.id) && Date.now() - new Date(a.created_at).getTime() >= nudgeMs && Date.now() - new Date(a.created_at).getTime() < 3 * 3600e3);
    for (const a of stale) {
      nudgedAppts.add(a.id);
      if (groupId()) {
        const sent = await send(groupId(), `⏳ <b>Заявка не подтверждена</b> уже больше ${Math.round(nudgeMs / 60e3)} мин\n\n${apptCard(a)}`, { reply_markup: grpApptButtons(a) });
        if (sent) { q.run('INSERT OR REPLACE INTO tg_apptmap(chat_id,message_id,appt_id) VALUES(?,?,?)', groupId(), sent.message_id, a.id); continue; }
      }
      for (const u of linkedUsers().filter((x) => isManager(x) && wants(x, 'nudge'))) await send(u.tg_chat_id, `⏳ Заявка не подтверждена уже больше ${Math.round(nudgeMs / 60e3)} мин:\n\n${apptCard(a)}`, { reply_markup: apptButtons(a) });
    }
  }
}


/* ================= Telegram для пациентов: напоминания о приёме =================
   Пациент нажимает кнопку «Напоминания в Telegram» после записи на сайте (ссылка t.me/<bot>?start=a_<секрет записи>).
   Секрет знает только тот, кто записывался, поэтому чужой чат к записи не подключить. По номеру телефона
   НЕ подписываем автоматически: телефон не проверяется, и чужой человек получал бы данные записи. */
export const PT_ACTOR = 'Пациент (Telegram)';
const absMin = (date, time) => Date.parse(date + 'T00:00:00Z') / 60000 + minutes(time);
const nowAbs = () => { const n = clinicNow(); return absMin(n.date, n.time); };

export function patientLink(a) {
  const username = botStatus().username;
  if (!tok() || !username) return null;
  let token = a.pt_token;
  if (!token) { token = randomToken(12); q.run('UPDATE appointments SET pt_token=? WHERE id=?', token, a.id); } // записи, созданные до обновления
  return `https://t.me/${username}?start=a_${token}`;
}

const PT_DOW = { ru: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'], uz: ['yak', 'dush', 'sesh', 'chor', 'pay', 'juma', 'shan'] };
const PT_MON = { ru: MON, uz: ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'] };
function ptDate(date, lang) {
  const d = new Date(date + 'T00:00:00Z'), n = clinicNow().date;
  const word = date === n ? { ru: 'сегодня', uz: 'bugun' }[lang] : date === addDays(n, 1) ? { ru: 'завтра', uz: 'ertaga' }[lang] : '';
  return `${word ? word + ', ' : ''}${PT_DOW[lang][d.getUTCDay()]} ${d.getUTCDate()} ${PT_MON[lang][d.getUTCMonth()]}`;
}
const TXT = {
  ru: {
    head: 'Запись в OTA LOR CLINIC', ok: '✅ Приду', mv: '🕒 Перенести', cx: '❌ Не смогу',
    linked: '✅ <b>Напоминания подключены!</b>', linkedTail: 'Напомню заранее. Если планы изменились — нажмите «Не смогу», и время достанется другому пациенту.',
    day: '⏰ <b>Напоминаем о приёме</b>', soon: '⏰ <b>Скоро приём!</b>', confirmed: '✅ <b>Клиника подтвердила вашу запись</b>',
    moved: '🕒 <b>Ваша запись изменена</b>', cancelled: '❌ <b>Запись отменена клиникой.</b>', cancelledTail: (ph) => `Чтобы записаться снова — на сайте или по телефону ${ph}.`,
    thanks: 'Спасибо! Ждём вас 🙌', askCx: 'Точно отменить запись?', yesCx: 'Да, отменить', noCx: 'Нет, приду',
    cxDone: 'Запись отменена. Спасибо, что предупредили! Записаться снова — на сайте или по телефону', mvSent: 'Передали администратору — он свяжется с вами. Можно и самим позвонить:',
    inactive: 'Эта запись уже неактуальна.', badLink: '⛔ Ссылка недействительна. Откройте её заново со страницы записи на сайте.', busy: '⛔ Эта запись уже подключена к другому аккаунту Telegram. Если это ошибка — позвоните в клинику:',
    over: 'Эта запись уже прошла или отменена.', none: 'Активных записей, связанных с этим чатом, нет.', mine: '<b>Ваши записи:</b>',
    stop: 'Готово, напоминания отключены. Чат с клиникой работает по-прежнему. Включить напоминания снова: /on',
    on: 'Напоминания включены 🔔',
    help: (ph) => `Я бот клиники <b>OTA LOR CLINIC</b>: напоминаю о приёме и передаю ваши сообщения в клинику.\n\n✍️ Просто напишите вопрос — ответим здесь.\n/book — записаться\n/doctors — врачи\n/my — ваши записи\n/phone — подтвердить номер\n/stop — отключить напоминания (/on — включить)\n\nСрочно — звоните ${ph}.`,
    helpAnon: (ph) => `Я бот клиники <b>OTA LOR CLINIC</b>. Чтобы писать в клинику отсюда, подтвердите номер телефона (/phone) или запишитесь на приём (/book).\n\nВопросы — звоните ${ph}.`,
    ackOpen: '✉️ <b>Передали в клинику.</b> Ответим прямо здесь — обычно в течение нескольких минут.',
    ackClosed: (a, b) => `✉️ <b>Передали в клинику.</b> Сейчас нерабочее время (${a}–${b}) — ответим здесь, как только откроемся.`,
    urgent: '🚑 Это не экстренная связь. При затруднении дыхания или сильном кровотечении звоните 103.',
    textOnly: 'Пока принимаю только текстовые сообщения. Фото и документы можно показать врачу на приёме.',
    tooLong: 'Сообщение слишком длинное — до 2000 знаков. Разбейте на части, пожалуйста.',
    limit: (ph) => `Слишком много сообщений за час. Если срочно — позвоните: ${ph}.`,
    fromClinic: (name) => `💬 <b>OTA LOR CLINIC${name ? ` · ${name}` : ''}</b>`,
    menuBook: '📅 Записаться', menuMy: '🗂 Мои записи', menuDocs: '👨‍⚕️ Врачи', menuPhone: '📱 Подтвердить номер',
    booked: '✅ <b>Вы записаны!</b>', bookedTail: 'Клиника подтвердит запись, а я напомню о приёме заранее. Изменить или отменить — в разделе «Мои записи».',
    welcome: (ph) => `👋 <b>Добро пожаловать в OTA LOR CLINIC!</b>\n\nКнопки внизу открывают личный кабинет:\n📅 запись на приём онлайн\n👨‍⚕️ наши врачи\n🗂 ваши записи — перенос и отмена\n\nО приёме напомню заранее. Вопрос клинике — просто напишите сюда (после подтверждения номера или записи).\n\nТелефон: ${ph}`,
    askPhone: 'Нажмите кнопку «📱 Подтвердить номер» внизу: Telegram передаст нам номер вашего аккаунта. После этого я покажу записи, сделанные по этому номеру, и вы сможете писать в клинику отсюда.',
    phoneOk: (ph, n) => `✅ Номер <b>${ph}</b> подтверждён.${n ? ` Подключено записей: ${n} — напомню о них заранее.` : ''}`,
    phoneForeign: '⛔ Это не ваш контакт. Нажмите кнопку «📱 Подтвердить номер» внизу — она отправляет номер именно вашего аккаунта.',
    appOff: (ph) => `Онлайн-кабинет откроется, как только администратор укажет https-адрес сайта. Пока записывайтесь на сайте или по телефону ${ph}.`,
    openApp: 'Откройте кабинет 👇', openBook: '📅 Записаться онлайн', openDocs: '👨‍⚕️ Смотреть врачей', openMy: '🗂 Мои записи',
    ptCx: '❌ <b>Пациент отменил запись</b>', ptMvd: '🕒 <b>Пациент перенёс запись</b> — подтвердите её заново', ptMv: '🕒 <b>Пациент просит перенести запись</b> — свяжитесь с ним', ptOk: '📲 <b>Пациент подтвердил приход</b>',
  },
  uz: {
    head: 'OTA LOR CLINIC qabuliga yozilish', ok: '✅ Kelaman', mv: '🕒 Ko‘chirish', cx: '❌ Kela olmayman',
    linked: '✅ <b>Eslatmalar yoqildi!</b>', linkedTail: 'Qabuldan oldin eslatib qo‘yaman. Rejalaringiz o‘zgarsa — «Kela olmayman» tugmasini bosing, vaqt boshqa bemorga bo‘shaydi.',
    day: '⏰ <b>Qabul haqida eslatamiz</b>', soon: '⏰ <b>Qabul tez orada!</b>', confirmed: '✅ <b>Klinika yozilishingizni tasdiqladi</b>',
    moved: '🕒 <b>Yozilishingiz o‘zgartirildi</b>', cancelled: '❌ <b>Yozilish klinika tomonidan bekor qilindi.</b>', cancelledTail: (ph) => `Qayta yozilish uchun saytdan foydalaning yoki ${ph} raqamiga qo‘ng‘iroq qiling.`,
    thanks: 'Rahmat! Sizni kutamiz 🙌', askCx: 'Yozilishni rostdan ham bekor qilamizmi?', yesCx: 'Ha, bekor qilish', noCx: 'Yo‘q, kelaman',
    cxDone: 'Yozilish bekor qilindi. Ogohlantirganingiz uchun rahmat! Qayta yozilish — saytda yoki telefon orqali', mvSent: 'Administratorga yubordik — siz bilan bog‘lanadi. O‘zingiz ham qo‘ng‘iroq qilishingiz mumkin:',
    inactive: 'Bu yozilish endi dolzarb emas.', badLink: '⛔ Havola yaroqsiz. Uni sayt sahifasidan qayta oching.', busy: '⛔ Bu yozilish boshqa Telegram akkauntiga ulangan. Xato bo‘lsa, klinikaga qo‘ng‘iroq qiling:',
    over: 'Bu yozilish o‘tib ketgan yoki bekor qilingan.', none: 'Bu chatga ulangan faol yozilishlar yo‘q.', mine: '<b>Yozilishlaringiz:</b>',
    stop: 'Tayyor, eslatmalar o‘chirildi. Klinika bilan chat avvalgidek ishlaydi. Qayta yoqish: /on',
    on: 'Eslatmalar yoqildi 🔔',
    help: (ph) => `Men <b>OTA LOR CLINIC</b> botiman: qabul haqida eslataman va xabarlaringizni klinikaga yetkazaman.\n\n✍️ Savolingizni shunchaki yozing — shu yerda javob beramiz.\n/book — yozilish\n/doctors — shifokorlar\n/my — yozilishlaringiz\n/phone — raqamni tasdiqlash\n/stop — eslatmalarni o‘chirish (/on — yoqish)\n\nShoshilinch bo‘lsa — ${ph} ga qo‘ng‘iroq qiling.`,
    helpAnon: (ph) => `Men <b>OTA LOR CLINIC</b> klinikasining botiman. Klinikaga shu yerdan yozish uchun telefon raqamingizni tasdiqlang (/phone) yoki qabulga yoziling (/book).\n\nSavollar uchun ${ph} raqamiga qo‘ng‘iroq qiling.`,
    ackOpen: '✉️ <b>Klinikaga yubordik.</b> Javobni shu yerning o‘zida beramiz — odatda bir necha daqiqada.',
    ackClosed: (a, b) => `✉️ <b>Klinikaga yubordik.</b> Hozir ish vaqti emas (${a}–${b}) — ochilishimiz bilan shu yerda javob beramiz.`,
    urgent: '🚑 Bu shoshilinch aloqa emas. Nafas olish qiyinlashsa yoki qattiq qon ketsa, 103 ga qo‘ng‘iroq qiling.',
    textOnly: 'Hozircha faqat matnli xabarlarni qabul qilaman. Rasm va hujjatlarni qabulda shifokorga ko‘rsatishingiz mumkin.',
    tooLong: 'Xabar juda uzun — 2000 belgigacha. Iltimos, qismlarga bo‘lib yuboring.',
    limit: (ph) => `Bir soatda juda ko‘p xabar. Shoshilinch bo‘lsa, qo‘ng‘iroq qiling: ${ph}.`,
    fromClinic: (name) => `💬 <b>OTA LOR CLINIC${name ? ` · ${name}` : ''}</b>`,
    menuBook: '📅 Yozilish', menuMy: '🗂 Yozilishlarim', menuDocs: '👨‍⚕️ Shifokorlar', menuPhone: '📱 Raqamni tasdiqlash',
    booked: '✅ <b>Siz yozildingiz!</b>', bookedTail: 'Klinika yozilishni tasdiqlaydi, men esa qabuldan oldin eslataman. O‘zgartirish yoki bekor qilish — «Yozilishlarim» bo‘limida.',
    welcome: (ph) => `👋 <b>OTA LOR CLINIC ga xush kelibsiz!</b>\n\nPastdagi tugmalar shaxsiy kabinetni ochadi:\n📅 onlayn yozilish\n👨‍⚕️ shifokorlarimiz\n🗂 yozilishlaringiz — ko‘chirish va bekor qilish\n\nQabuldan oldin eslataman. Klinikaga savol — shu yerga yozing (raqamni tasdiqlagach yoki yozilgach).\n\nTelefon: ${ph}`,
    askPhone: 'Pastdagi «📱 Raqamni tasdiqlash» tugmasini bosing: Telegram akkauntingiz raqamini bizga uzatadi. Shundan so‘ng shu raqam bo‘yicha yozilishlaringizni ko‘rsataman va klinikaga shu yerdan yoza olasiz.',
    phoneOk: (ph, n) => `✅ <b>${ph}</b> raqami tasdiqlandi.${n ? ` Ulangan yozilishlar: ${n} — ular haqida oldindan eslataman.` : ''}`,
    phoneForeign: '⛔ Bu sizning kontaktingiz emas. Pastdagi «📱 Raqamni tasdiqlash» tugmasini bosing — u aynan sizning akkaunt raqamingizni yuboradi.',
    appOff: (ph) => `Onlayn kabinet administrator sayt uchun https-manzil kiritgach ochiladi. Hozircha saytda yoki ${ph} raqamiga qo‘ng‘iroq qilib yoziling.`,
    openApp: 'Kabinetni oching 👇', openBook: '📅 Onlayn yozilish', openDocs: '👨‍⚕️ Shifokorlarni ko‘rish', openMy: '🗂 Yozilishlarim',
  },
};
const langOf = (a) => (a.lang === 'uz' ? 'uz' : 'ru');
function ptCard(a) {
  const lang = langOf(a), L = TXT[lang], s = getSettings();
  const doc = lang === 'uz' ? a.staff_name_uz || a.staff_name_ru : a.staff_name_ru;
  const svc = lang === 'uz' ? a.service_name_uz || a.service_name_ru : a.service_name_ru;
  const addr = lang === 'uz' ? s.address_uz || s.address_ru : s.address_ru;
  return [
    `🗓 <b>${L.head}</b>`, `🕘 ${ptDate(a.date, lang)}, <b>${a.time}</b>`, doc ? `👨‍⚕️ ${esc(doc)}` : '', svc ? `🩺 ${esc(svc)}` : '',
    addr ? `📍 ${esc(addr)}` : '', s.phone ? `📞 ${esc(s.phone)}` : '',
  ].filter(Boolean).join('\n');
}
const ptButtons = (a) => { const L = TXT[langOf(a)]; return kb([[btn(L.ok, `p:ack:${a.id}`)], [btn(L.mv, `p:mv:${a.id}`), btn(L.cx, `p:cx:${a.id}`)]]); };
const BOTH = (k, ...args) => [TXT.ru, TXT.uz].map((L) => (typeof L[k] === 'function' ? L[k](...args) : L[k])).join('\n\n');
const isActive = (a) => ['new', 'confirmed'].includes(a.status) && absMin(a.date, a.time) > nowAbs();

async function linkPatient(chatId, token) {
  const key = `plink:${chatId}`;
  if (!rateLimit(key, 12, 600e3)) return send(chatId, '⛔ ' + BOTH('badLink'));
  const row = token.length >= 8 && q.get('SELECT id FROM appointments WHERE pt_token=?', token);
  const a = row && getAppointment(row.id);
  if (!a) return send(chatId, BOTH('badLink'));
  const L = TXT[langOf(a)], phone = getSettings().phone;
  if (a.pt_chat_id && a.pt_chat_id !== chatId) return send(chatId, `${L.busy} ${esc(phone)}`);
  if (!isActive(a)) return send(chatId, L.over);
  q.run('UPDATE appointments SET pt_chat_id=?, pt_mute=0, patient_id=COALESCE(patient_id, ?) WHERE id=?', chatId, patientByTg(chatId)?.id ?? null, a.id);
  clearState(chatId);
  const dayMin = (+getSettings().pt_day_h || 24) * 60;
  if (absMin(a.date, a.time) - nowAbs() <= dayMin) q.run('UPDATE appointments SET rem_day=1 WHERE id=?', a.id); // запись близко — эта карточка и есть первое напоминание
  logActivity('Пациент', `Запись #${a.id}: подключены напоминания в Telegram`);
  const fresh = getAppointment(a.id);
  return send(chatId, `${L.linked}\n\n${ptCard(fresh)}\n\n${L.linkedTail}`, { reply_markup: ptButtons(fresh) });
}

const isOpenNow = (s, now = clinicNow()) => String(s.work_days).split(',').map(Number).includes(now.dow) && minutes(now.time) >= minutes(s.work_start) && minutes(now.time) < minutes(s.work_end);

/** Меню пациента: кнопки Mini App (работают только по https) и «Подтвердить номер». */
function ptMenu(lang) {
  // Кнопки reply-клавиатуры с web_app Telegram запускает БЕЗ подписанных данных входа (initData пуст), поэтому здесь обычные текстовые кнопки:
  // по нажатию бот отвечает inline-кнопкой Mini App (patientCommand), а она initData передаёт.
  const L = TXT[lang], base = appBase();
  const rows = base ? [[{ text: L.menuBook }, { text: L.menuMy }], [{ text: L.menuDocs }]] : [];
  rows.push([{ text: L.menuPhone, request_contact: true }]);
  return { keyboard: rows, resize_keyboard: true, is_persistent: true };
}
// текст кнопки меню → команда (на обоих языках)
const PT_MENU_CMD = Object.fromEntries(['ru', 'uz'].flatMap((l) => [[TXT[l].menuBook, '/book'], [TXT[l].menuMy, '/app'], [TXT[l].menuDocs, '/doctors']]));
const openAppKb = (lang, tab, label) => kb([[{ text: label, web_app: { url: appUrl(tab) } }]]);

/** Запись о пациенте для Telegram-аккаунта; язык нового берём из его записей (если есть), иначе из языка Telegram. */
function ensurePatient(chatId, from = {}) {
  const had = patientByTg(chatId);
  const p = upsertPatient({ id: chatId, username: from.username, first_name: from.first_name, last_name: from.last_name, language_code: from.language_code });
  if (had) return p;
  const ap = q.get('SELECT lang FROM appointments WHERE pt_chat_id=? ORDER BY id DESC LIMIT 1', chatId);
  if (ap && ap.lang !== p.lang) { q.run('UPDATE patients SET lang=? WHERE id=?', ap.lang, p.id); return { ...p, lang: ap.lang }; }
  return p;
}

/** Команды пациента, доступные всем (в том числе без записей): /start, /book, /doctors, /phone, /help, /app. Возвращает true, если команда обработана. */
async function patientCommand(chatId, msg, text) {
  const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, '');
  const payload = text.split(/\s+/)[1] || '';
  if (!['/start', '/book', '/doctors', '/phone', '/app', '/help', '/menu'].includes(cmd) || (cmd === '/start' && payload && payload !== 'phone')) return false;
  const t = Date.now(); // не чаще раза в секунду на чат: меню не должно превращаться в спам-канал
  if (t - (lastSeen.get(`cmd${chatId}`) || 0) < 1000) return true;
  lastSeen.set(`cmd${chatId}`, t);
  const p = ensurePatient(chatId, msg.from);
  const lang = p.lang === 'uz' ? 'uz' : 'ru', L = TXT[lang], phone = esc(getSettings().phone);
  if (cmd === '/phone' || payload === 'phone') { await send(chatId, L.askPhone, { reply_markup: ptMenu(lang) }); return true; }
  if (cmd === '/help') { await send(chatId, L.help(phone), { reply_markup: ptMenu(lang) }); return true; }
  if (cmd === '/book' || cmd === '/doctors' || cmd === '/app') {
    if (!appBase()) { await send(chatId, L.appOff(phone)); return true; }
    const tab = cmd === '/doctors' ? 'doctors' : cmd === '/app' ? 'my' : 'book';
    await send(chatId, L.openApp, { reply_markup: openAppKb(lang, tab, cmd === '/doctors' ? L.openDocs : cmd === '/app' ? L.openMy : L.openBook) });
    return true;
  }
  await send(chatId, L.welcome(phone), { reply_markup: ptMenu(lang) }); // /start, /menu
  return true;
}

/** Контакт, присланный кнопкой «Подтвердить номер». Принимаем только карточку самого пользователя: её user_id совпадает с id отправителя. */
async function handleContact(chatId, msg) {
  if (!rateLimit(`contact:${chatId}`, 10, 600e3)) return;
  const p = ensurePatient(chatId, msg.from);
  const lang = p.lang === 'uz' ? 'uz' : 'ru', L = TXT[lang];
  const updated = msg.from?.id === chatId ? setVerifiedPhone(chatId, msg.contact) : null;
  if (!updated) return void (await send(chatId, L.phoneForeign, { reply_markup: ptMenu(lang) }));
  const n = adoptByPhone(updated);
  logActivity('Пациент', `Telegram-аккаунт подтвердил номер${n ? `, подключено записей: ${n}` : ''}`);
  await send(chatId, L.phoneOk(esc(prettyPhone(updated.phone)), n), { reply_markup: ptMenu(lang) });
}

/** Сообщение персоналу и пациенту о действии в кабинете (отмена или перенос). */
export async function notifyPatientAction(kind, row) {
  if (!running) return;
  await notifyStaffAbout(row, kind === 'cancelled' ? TXT.ru.ptCx : TXT.ru.ptMvd, false);
  if (kind === 'moved' && row.pt_chat_id && !row.pt_mute) await send(row.pt_chat_id, `${TXT[langOf(row)].moved}\n\n${ptCard(row)}`, { reply_markup: ptButtons(row) });
}

/** Чат пациента с клиникой прямо в Telegram. Писать могут только чаты, подключённые по секретной ссылке записи (или уже имеющие обращение):
 *  иначе любой посторонний мог бы засыпать регистратуру сообщениями. */
async function handlePatientText(chatId, text, msg = {}) {
  const pat = patientByTg(chatId);
  const mine = q.all('SELECT id FROM appointments WHERE pt_chat_id=? OR patient_id=? ORDER BY date DESC, time DESC', chatId, pat?.id ?? -1).map((r) => getAppointment(r.id));
  const thread = q.get('SELECT * FROM threads WHERE tg_chat_id=? ORDER BY id DESC LIMIT 1', chatId);
  const s = getSettings(), phone = esc(s.phone);
  const known = mine.length || thread || pat?.phone_verified; // писать в клинику можно после записи или подтверждения номера: иначе любой мог бы засыпать регистратуру
  const anon = () => {
    const t = Date.now(); // чужим чатам отвечаем не чаще раза в 3 секунды
    if (t - (lastSeen.get(chatId) || 0) < 3000) return;
    lastSeen.set(chatId, t);
    return send(chatId, pat ? TXT[pat.lang === 'uz' ? 'uz' : 'ru'].helpAnon(phone) : BOTH('helpAnon', phone));
  };
  if (!known && !pat) return anon();
  const lang = pat ? pat.lang : mine[0] ? langOf(mine[0]) : thread.lang === 'uz' ? 'uz' : 'ru';
  const L = TXT[lang];
  const cmd = text.split(/\s+/)[0].toLowerCase().replace(/@\w+$/, '');
  if (text.startsWith('/')) {
    if (cmd === '/stop' || cmd === '/on') { q.run('UPDATE appointments SET pt_mute=? WHERE pt_chat_id=?', cmd === '/stop' ? 1 : 0, chatId); return send(chatId, cmd === '/stop' ? L.stop : L.on); }
    if (cmd === '/my') {
      const act = mine.filter(isActive).reverse();
      if (!act.length) return send(chatId, L.none);
      await send(chatId, L.mine);
      for (const a of act) await send(chatId, ptCard(a), { reply_markup: ptButtons(a) });
      return;
    }
    return send(chatId, L.help(phone));
  }
  if (!known) return anon();
  if (!text) return send(chatId, L.textOnly); // фото, голосовые, стикеры
  if (text.length > 2000) return send(chatId, L.tooLong);
  if (!rateLimit(`ptchat:${chatId}`, 30, 3600e3)) return send(chatId, L.limit(phone));
  const who = mine[0] || (pat?.phone_verified ? pat : { name: thread.name, phone: thread.phone });
  const { newBurst } = addTelegramMessage(chatId, { name: who.name, phone: who.phone, lang }, text); // уведомление персоналу уходит через шину событий
  if (!newBurst) return;
  const open = isOpenNow(s);
  return send(chatId, `${open ? L.ackOpen : L.ackClosed(esc(s.work_start), esc(s.work_end))}\n\n<i>${L.urgent}</i>`);
}

const mvAsked = new Map();
async function handlePatientCb(cb) {
  const chatId = cb.message?.chat?.id;
  const [, action, idS] = String(cb.data).split(':');
  const a = chatId && getAppointment(+idS);
  if (!a || a.pt_chat_id !== chatId) return answer(cb.id, '—', true);
  const L = TXT[langOf(a)], mid = cb.message.message_id;
  try {
    if (!isActive(a)) { await answer(cb.id, L.inactive, true); return edit(chatId, mid, `${ptCard(a)}\n\n<i>${L.inactive}</i>`); }
    if (action === 'ack') {
      q.run('UPDATE appointments SET pt_ack=1 WHERE id=?', a.id);
      await answer(cb.id, L.thanks);
      await edit(chatId, mid, `${ptCard(a)}\n\n${L.thanks}`, kb([[btn(L.mv, `p:mv:${a.id}`), btn(L.cx, `p:cx:${a.id}`)]]));
      return notifyStaffAbout(getAppointment(a.id), TXT.ru.ptOk, false);
    }
    if (action === 'cx') { await answer(cb.id); return edit(chatId, mid, `${ptCard(a)}\n\n❓ <b>${L.askCx}</b>`, kb([[btn(L.yesCx, `p:cxy:${a.id}`), btn(L.noCx, `p:cxn:${a.id}`)]])); }
    if (action === 'cxn') { await answer(cb.id, L.thanks); return edit(chatId, mid, `${ptCard(a)}\n\n${L.thanks}`, ptButtons(a)); }
    if (action === 'cxy') {
      const row = updateAppointment(a.id, { status: 'cancelled' }, PT_ACTOR);
      await answer(cb.id);
      await edit(chatId, mid, `${ptCard(row)}\n\n❌ ${L.cxDone} ${esc(getSettings().phone)}`);
      return notifyStaffAbout(row, TXT.ru.ptCx, false);
    }
    if (action === 'mv') {
      await answer(cb.id);
      if (Date.now() - (mvAsked.get(a.id) || 0) > 10 * 60e3) { mvAsked.set(a.id, Date.now()); await notifyStaffAbout(a, TXT.ru.ptMv, true); }
      return send(chatId, `${L.mvSent} ${esc(getSettings().phone)}`);
    }
    return answer(cb.id);
  } catch (e) {
    console.error('[bot] patient callback error:', e);
    return answer(cb.id, '⚠️', true);
  }
}

/** Сообщение персоналу о действии пациента: регистратура и врач этой записи (по их настройкам «новые записи»). */
async function notifyStaffAbout(a, headline, withButtons) {
  if (groupId()) {
    const sent = await send(groupId(), `${headline}\n\n${apptCard(a)}`, withButtons ? { reply_markup: grpApptButtons(a) } : {});
    if (sent) { q.run('INSERT OR REPLACE INTO tg_apptmap(chat_id,message_id,appt_id) VALUES(?,?,?)', groupId(), sent.message_id, a.id); return; }
  }
  for (const u of linkedUsers()) {
    if (!wants(u, 'appt')) continue;
    if (u.role === 'doctor' && (!u.staff_id || u.staff_id !== a.staff_id)) continue;
    await send(u.tg_chat_id, `${headline}\n\n${apptCard(a)}`, withButtons ? { reply_markup: apptButtons(a) } : {});
  }
}

/** Планировщик: за N часов (первое) и за M часов (второе) до приёма. Пропущенное окно не «догоняем» лишним сообщением. */
async function patientReminders(now, s) {
  if (s.pt_remind !== '1') return;
  const dayMin = (+s.pt_day_h || 24) * 60, soonMin = Math.min((+s.pt_soon_h || 2) * 60, dayMin - 1), base = absMin(now.date, now.time);
  const horizon = addDays(now.date, Math.ceil(dayMin / 1440) + 1);
  const rows = q.all(`SELECT id FROM appointments WHERE pt_chat_id IS NOT NULL AND pt_mute=0 AND status IN ('new','confirmed') AND date>=? AND date<=? AND (rem_day=0 OR rem_soon=0)`, now.date, horizon);
  for (const { id } of rows) {
    const a = getAppointment(id), d = absMin(a.date, a.time) - base, L = TXT[langOf(a)];
    if (d <= 0) continue;
    let head = null;
    if (d <= soonMin && !a.rem_soon) { head = L.soon; q.run('UPDATE appointments SET rem_soon=1, rem_day=1 WHERE id=?', id); }
    else if (d <= dayMin && d > soonMin && !a.rem_day) { head = L.day; q.run('UPDATE appointments SET rem_day=1 WHERE id=?', id); }
    if (head) await send(a.pt_chat_id, `${head}\n\n${ptCard(a)}`, { reply_markup: ptButtons(a) });
  }
}

/** Пациенту — об изменениях, сделанных персоналом (подтверждение, перенос, смена врача, отмена). */
bus.on('appointment:update', async (row, prev, actor) => {
  try {
    if (!running || !row || !prev || !row.pt_chat_id || row.pt_mute || actor === PT_ACTOR || getSettings().pt_remind !== '1') return;
    const L = TXT[langOf(row)];
    const moved = row.date !== prev.date || row.time !== prev.time || row.staff_id !== prev.staff_id;
    if (row.status === 'cancelled' && prev.status !== 'cancelled') return void (await send(row.pt_chat_id, `${L.cancelled}\n${L.cancelledTail(esc(getSettings().phone))}`));
    if (!['new', 'confirmed'].includes(row.status)) return;
    if (moved) return void (await send(row.pt_chat_id, `${L.moved}\n\n${ptCard(row)}`, { reply_markup: ptButtons(row) }));
    if (row.status === 'confirmed' && prev.status !== 'confirmed') await send(row.pt_chat_id, `${L.confirmed}\n\n${ptCard(row)}`, { reply_markup: ptButtons(row) });
  } catch (e) { console.error('[bot] patient notify error:', e); }
});

/* ================= Группа врачей =================
   Записи и сообщения пациентов приходят в общую группу клиники с inline-кнопками. Группа подключается командой /setgroup,
   которую в этой группе пишет администратор с подключённым Telegram. Кнопки и ответы принимаются только от сотрудников,
   подключивших Telegram в админке (по их Telegram-id): остальные участники группы видят карточки, но действовать не могут.
   Внутри группы нет деления на «свои/чужие» записи врачей: карточки видят все участники, поэтому действовать может любой сотрудник. */
const grpApptButtons = (a) => {
  const id = a.id, rows = [];
  if (a.status === 'new') rows.push([btn('✅ Подтвердить', `g:ok:${id}`), btn('❌ Отклонить', `g:no:${id}`)]);
  else if (a.status === 'confirmed') rows.push([btn('🏁 Приём состоялся', `g:done:${id}`), btn('🚫 Не пришёл', `g:miss:${id}`)], [btn('❌ Отменить', `g:no:${id}`)]);
  else rows.push([btn('↩️ Вернуть в «новые»', `g:reset:${id}`)]);
  rows.push([btn('💬 Написать пациенту', `g:msg:${id}`)]);
  return kb(rows);
};
const GRP_DID = { ok: '✅ Подтвердил(а)', noy: '❌ Отклонил(а)', done: '🏁 Отметил(а): приём состоялся', miss: '🚫 Отметил(а): не пришёл', reset: '↩️ Вернул(а) в «новые»' };
const GRP_TO = { ok: 'confirmed', noy: 'cancelled', done: 'done', miss: 'noshow', reset: 'new' };
const grpWarn = (msg) => !rateLimit(`grpwarn:${msg.chat.id}:${msg.from?.id}`, 1, 120e3); // одно предупреждение в 2 минуты на человека

/** Обращение для переписки по записи: только если пациент подключил Telegram (иначе писать ему из бота некуда). */
function threadForAppointment(a) {
  return a.pt_chat_id ? getOrCreateTgThread(a.pt_chat_id, { name: a.name, phone: a.phone, lang: a.lang }) : null;
}
const NOT_STAFF = 'Сначала подключите свой Telegram: Админка → Сотрудники → «Подключить Telegram». Тогда бот узнает вас в группе.';

async function handleGroupMessage(msg) {
  const chat = msg.chat, text = (msg.text || '').trim();
  if (msg.migrate_to_chat_id && chat.id === groupId()) { setSetting('staff_group_id', String(msg.migrate_to_chat_id)); return; }
  const m = /^\/(\w+)(?:@(\w+))?(?:\s|$)/.exec(text);
  if (m && (!m[2] || m[2].toLowerCase() === (me?.username || '').toLowerCase())) {
    const cmd = m[1].toLowerCase(), u = msg.from && userByChat(msg.from.id);
    if (cmd === 'setgroup' || cmd === 'unsetgroup') {
      if (!u || u.role !== 'admin') { if (!grpWarn(msg)) await send(chat.id, 'Подключать и отключать группу может только администратор клиники, подключивший Telegram (Админка → Сотрудники → «Подключить Telegram»).'); return; }
      if (cmd === 'unsetgroup') {
        if (chat.id !== groupId()) return void (await send(chat.id, 'Эта группа и не была подключена.'));
        clearGroup(); logActivity(u.name, 'Группа врачей в Telegram отключена');
        return void (await send(chat.id, '🔌 Группа отключена. Заявки и сообщения снова приходят сотрудникам в личные сообщения.'));
      }
      const had = groupId() && groupId() !== chat.id;
      setSetting('staff_group_id', String(chat.id)); setSetting('staff_group_title', clip(chat.title, 80));
      logActivity(u.name, `Подключена группа врачей в Telegram: ${clip(chat.title, 80)}`);
      return void (await send(chat.id, `✅ <b>Группа подключена.</b>${had ? ' Прежняя группа отключена.' : ''}\n\nСюда будут приходить новые записи и сообщения пациентов с кнопками. Нажимать кнопки и отвечать пациентам могут сотрудники, подключившие Telegram в админке (Сотрудники → «Подключить Telegram»); остальные участники только видят карточки.\n\n⚠️ Карточки содержат имена и телефоны пациентов — добавляйте в группу только сотрудников клиники.\n\nОтключить: /unsetgroup`));
    }
    return;
  }
  if (chat.id !== groupId() || !msg.reply_to_message || !text || text.startsWith('/')) return;
  // ответ (reply) на карточку пациента или на приглашение «ответьте на это сообщение» → пациенту
  const rid = msg.reply_to_message.message_id;
  const tmap = q.get('SELECT thread_id FROM tg_msgmap WHERE chat_id=? AND message_id=?', chat.id, rid);
  const amap = !tmap && q.get('SELECT appt_id FROM tg_apptmap WHERE chat_id=? AND message_id=?', chat.id, rid);
  if (!tmap && !amap) return;
  const u = msg.from && userByChat(msg.from.id);
  const reply = (t) => send(chat.id, t, { reply_parameters: { message_id: msg.message_id, allow_sending_without_reply: true } });
  if (!u) { if (!grpWarn(msg)) await reply(NOT_STAFF); return; }
  let thread = tmap ? getThread(tmap.thread_id) : threadForAppointment(getAppointment(amap.appt_id));
  if (!thread) return void (await reply('У этого пациента не подключён Telegram — написать ему отсюда нельзя. Позвоните по номеру из карточки.'));
  if (text.length > 2000) return void (await reply('Сообщение слишком длинное — до 2000 знаков.'));
  addMessage(thread.id, 'staff', text, u.id, `${u.name} (Telegram)`);
  await reply(`✅ Отправлено: <b>${esc(thread.name)}</b> ${thread.tg_chat_id ? '(в Telegram)' : '(на сайт)'}`);
}

/** Приглашение ответить: force_reply с упоминанием нажавшего (selective), чтобы поле ответа открылось только у него. */
async function promptReply(cb, thread) {
  const who = esc(cb.from.first_name || 'коллега');
  const sent = await send(groupId(), `✍️ <a href="tg://user?id=${cb.from.id}">${who}</a>, ответьте на это сообщение — текст уйдёт пациенту <b>${esc(thread.name)}</b> ${thread.tg_chat_id ? 'в Telegram' : 'на сайт'}.`, {
    reply_markup: { force_reply: true, selective: true, input_field_placeholder: 'Сообщение пациенту' },
    reply_parameters: { message_id: cb.message.message_id, allow_sending_without_reply: true },
  });
  if (sent) q.run('INSERT OR REPLACE INTO tg_msgmap(chat_id,message_id,thread_id) VALUES(?,?,?)', groupId(), sent.message_id, thread.id);
}

async function handleGroupCallback(cb) {
  const g = groupId(), mid = cb.message.message_id;
  const u = userByChat(cb.from.id);
  if (!u) return answer(cb.id, NOT_STAFF, true);
  const [kind, action, arg] = String(cb.data).split(':'), id = +arg, actor = `${u.name} (Telegram)`;
  if (kind !== 'g' || !id) return answer(cb.id);
  try {
    if (action === 'rep' || action === 'close' || action === 'open') {
      const t = getThread(id);
      if (!t) return answer(cb.id, 'Обращение не найдено', true);
      if (action === 'rep') { await answer(cb.id); return promptReply(cb, t); }
      const close = action === 'close';
      setThreadStatus(id, close ? 'closed' : 'open', actor);
      await answer(cb.id, close ? 'Закрыто' : 'Открыто');
      const base = String(cb.message.text || '').split('\n\n✔️')[0];
      return edit(g, mid, close ? `${esc(base)}\n\n✔️ <i>Закрыл(а): ${esc(u.name)}</i>` : esc(base), kb([[btn('✍️ Ответить', `g:rep:${id}`), btn(close ? '↩️ Открыть' : '✔️ Закрыть', `g:${close ? 'open' : 'close'}:${id}`)]]));
    }
    const a = getAppointment(id);
    if (!a) return answer(cb.id, 'Запись не найдена', true);
    if (action === 'msg') {
      const t = threadForAppointment(a);
      if (!t) return answer(cb.id, `У пациента не подключён Telegram — написать отсюда нельзя. Телефон: ${prettyPhone(a.phone)}`, true);
      await answer(cb.id); return promptReply(cb, t);
    }
    if (action === 'no') { await answer(cb.id); return edit(g, mid, `${apptCard(a)}\n\n❓ <b>Отклонить запись #${id}?</b> Пациент получит уведомление об отмене.`, kb([[btn('Да, отклонить', `g:noy:${id}`), btn('Нет', `g:non:${id}`)]])); }
    if (action === 'non') { await answer(cb.id); return edit(g, mid, apptCard(a), grpApptButtons(a)); }
    const to = GRP_TO[action];
    if (!to) return answer(cb.id);
    if (a.status === to) { await answer(cb.id, `Уже: ${ST[to][1]}`); return edit(g, mid, apptCard(a), grpApptButtons(a)); } // коллега успел раньше
    const row = updateAppointment(id, { status: to }, actor);
    await answer(cb.id, `${ST[to][0]} ${ST[to][1]}`);
    return edit(g, mid, `${apptCard(row)}\n\n<i>${GRP_DID[action]}: ${esc(u.name)}</i>`, grpApptButtons(row));
  } catch (e) {
    console.error('[bot] group callback error:', e);
    return answer(cb.id, 'Ошибка: ' + (e.message || 'что-то пошло не так'), true);
  }
}

/* ---------- приём обновлений ---------- */
const lastSeen = new Map();
async function handleUpdate(up) {
  try {
    if (up.callback_query) return await handleCallback(up.callback_query);
    const mcm = up.my_chat_member;
    if (mcm && mcm.chat?.id === groupId() && ['left', 'kicked'].includes(mcm.new_chat_member?.status)) { clearGroup(); console.log('[bot] бота убрали из группы врачей — группа отключена'); return; }
    const msg = up.message;
    if (msg && ['group', 'supergroup'].includes(msg.chat?.type)) return await handleGroupMessage(msg);
    if (!msg || msg.chat?.type !== 'private') return; // каналы игнорируем
    const chatId = msg.chat.id;
    let text = (msg.text || '').trim();
    const startM = /^\/start(?:@\w+)?\s+(\S+)/.exec(text);
    if (startM && startM[1].startsWith('a_')) return await linkPatient(chatId, startM[1].slice(2));
    if (startM && startM[1] !== 'phone') {
      const r = tryLink(chatId, msg.from, startM[1]);
      if (r.error) return send(chatId, `⛔ ${r.error}`);
      setStaffUi(chatId);
      return send(chatId, `✅ <b>Готово!</b> Telegram подключён к аккаунту <b>${esc(r.user.name)}</b> (${ROLE_RU[r.user.role]}).\n\nМеню ниже. /help — что я умею.`, { reply_markup: menuMarkup(r.user) });
    }
    const u = userByChat(chatId);
    if (!u && PT_MENU_CMD[text]) text = PT_MENU_CMD[text];
    if (!u && msg.contact) return await handleContact(chatId, msg);
    if (!u && /^\/\w+/.test(text) && await patientCommand(chatId, msg, text)) return;
    if (!u) return await handlePatientText(chatId, text, msg);
    return await handleText(chatId, u, msg);
  } catch (e) {
    console.error('[bot] update error:', e);
  }
}

async function pollLoop(g, signal) {
  while (g === gen) {
    try {
      const updates = await api('getUpdates', { offset, timeout: 25, allowed_updates: ['message', 'callback_query', 'my_chat_member'] }, { timeoutMs: 40000, signal });
      if (g !== gen) break;
      for (const up of updates) { offset = up.update_id + 1; await handleUpdate(up); }
    } catch (e) {
      if (g !== gen) break;
      console.error('[bot] poll error:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

const STAFF_COMMANDS = [
  { command: 'today', description: 'Записи на сегодня' }, { command: 'tomorrow', description: 'Записи на завтра' }, { command: 'week', description: 'Неделя' },
  { command: 'new', description: 'Заявки, ждущие подтверждения' }, { command: 'inbox', description: 'Обращения пациентов' }, { command: 'find', description: 'Найти пациента' },
  { command: 'stats', description: 'Сводка' }, { command: 'news', description: 'Опубликовать новость' }, { command: 'settings', description: 'Уведомления' }, { command: 'help', description: 'Помощь' },
];
const PT_COMMANDS = {
  ru: [{ command: 'book', description: 'Записаться на приём' }, { command: 'my', description: 'Мои записи' }, { command: 'doctors', description: 'Наши врачи' },
    { command: 'phone', description: 'Подтвердить номер телефона' }, { command: 'stop', description: 'Отключить напоминания' }, { command: 'help', description: 'Помощь' }],
  uz: [{ command: 'book', description: 'Qabulga yozilish' }, { command: 'my', description: 'Mening yozilishlarim' }, { command: 'doctors', description: 'Shifokorlarimiz' },
    { command: 'phone', description: 'Telefon raqamini tasdiqlash' }, { command: 'stop', description: 'Eslatmalarni o‘chirish' }, { command: 'help', description: 'Yordam' }],
};
/** Адрес Mini App. Telegram принимает только https; для http-адреса (локальная разработка) кнопки приложения не показываем. */
const appBase = () => { const u = publicUrl(); return /^https:\/\/[^\s/?#]+$/.test(u) ? `${u}/app/` : ''; };
const appUrl = (tab) => `${appBase()}?tab=${tab}`;
const setStaffUi = (chatId) => Promise.all([
  api('setMyCommands', { commands: STAFF_COMMANDS, scope: { type: 'chat', chat_id: chatId } }),
  api('setChatMenuButton', { chat_id: chatId, menu_button: { type: 'commands' } }),
]).catch(() => {});
/** Команды и кнопка меню для пациентов. Вызывается при запуске бота и при смене адреса сайта. */
export async function refreshBotUi() {
  if (!running) return;
  const base = appBase();
  await api('setMyCommands', { commands: PT_COMMANDS.ru }).catch(() => {});
  await api('setMyCommands', { commands: PT_COMMANDS.uz, language_code: 'uz' }).catch(() => {});
  await api('setMyCommands', { commands: [{ command: 'setgroup', description: 'Подключить эту группу врачей к боту' }, { command: 'unsetgroup', description: 'Отключить группу' }], scope: { type: 'all_chat_administrators' } }).catch(() => {});
  await api('setChatMenuButton', { menu_button: base ? { type: 'web_app', text: 'Запись/Yozilish', web_app: { url: base } } : { type: 'commands' } }).catch(() => {});
  for (const u of linkedUsers()) await setStaffUi(u.tg_chat_id);
}

export async function startBot() {
  if (!tok()) { console.log('[bot] токен не задан (Настройки → Telegram-бот или TELEGRAM_BOT_TOKEN) — Telegram-бот выключен.'); return; }
  stopBot();
  const g = gen; ctl = new AbortController(); offset = 0;
  try {
    me = await api('getMe', {}, { signal: ctl.signal });
    if (g !== gen) return;
    setSetting('bot_username', me.username || '');
    if (g !== gen) return;
    running = true;
    console.log(`[bot] запущен: @${me.username}`);
    refreshBotUi().catch(() => {});
    pollLoop(g, ctl.signal);
    timer = setInterval(() => tick().catch((e) => console.error('[bot] tick error:', e)), 30000);
    timer.unref?.();
  } catch (e) {
    if (g === gen) console.error('[bot] не удалось запустить:', e.message);
  }
}
export function stopBot() { gen++; running = false; ctl?.abort(); ctl = null; if (timer) clearInterval(timer); timer = null; }

/* Подключение бота из админки: токен проверяется у Telegram (getMe), сохраняется и бот перезапускается. */
const TOKEN_RE = /^\d{5,15}:[A-Za-z0-9_-]{30,60}$/;
export async function connectBot(token) {
  token = String(token || '').trim();
  if (!TOKEN_RE.test(token)) { const e = new Error('bad_token_format'); e.status = 400; throw e; }
  let info;
  try { info = await api('getMe', {}, { token, timeoutMs: 10000 }); } catch (e) {
    const err = new Error(e.code === 401 || e.code === 404 ? 'token_rejected' : 'telegram_unreachable'); err.status = err.message === 'token_rejected' ? 400 : 502; throw err;
  }
  setSetting('bot_token', token);
  setSetting('bot_username', info.username || '');
  await startBot();
  return botStatus();
}
export async function disconnectBot() {
  setSetting('bot_token', ''); setSetting('bot_username', '');
  stopBot(); me = null;
  if (tok()) await startBot(); // осталась переменная окружения — работаем с ней
  return botStatus();
}
export const _tick = tick; // для тестов
