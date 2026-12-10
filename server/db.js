// SQLite через встроенный node:sqlite (Node >= 22.5) — ноль внешних зависимостей.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
export const UPLOAD_DIR = process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(ROOT, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(process.env.DB_FILE || path.join(DATA_DIR, 'otalor.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'reception',         -- admin | reception | doctor
  pass_hash TEXT NOT NULL,
  staff_id INTEGER,                               -- связь с карточкой врача (для расписания в боте)
  tg_chat_id INTEGER UNIQUE,
  tg_username TEXT,
  notify TEXT NOT NULL DEFAULT '{}',              -- JSON с настройками уведомлений
  link_code TEXT,
  link_code_exp TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');

CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name_ru TEXT NOT NULL, name_uz TEXT NOT NULL DEFAULT '',
  position_ru TEXT NOT NULL DEFAULT '', position_uz TEXT NOT NULL DEFAULT '',
  bio_ru TEXT NOT NULL DEFAULT '', bio_uz TEXT NOT NULL DEFAULT '',
  photo TEXT NOT NULL DEFAULT '',
  experience INTEGER NOT NULL DEFAULT 0,
  sort INTEGER NOT NULL DEFAULT 100,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  icon TEXT NOT NULL DEFAULT 'ear',               -- ear | nose | throat | child | scope | wave | moon | voice
  name_ru TEXT NOT NULL, name_uz TEXT NOT NULL DEFAULT '',
  desc_ru TEXT NOT NULL DEFAULT '', desc_uz TEXT NOT NULL DEFAULT '',
  price TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 100,
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS news (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  title_ru TEXT NOT NULL, title_uz TEXT NOT NULL DEFAULT '',
  excerpt_ru TEXT NOT NULL DEFAULT '', excerpt_uz TEXT NOT NULL DEFAULT '',
  body_ru TEXT NOT NULL DEFAULT '', body_uz TEXT NOT NULL DEFAULT '',
  cover TEXT NOT NULL DEFAULT '',
  published INTEGER NOT NULL DEFAULT 1,
  published_at TEXT NOT NULL,
  views INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  service_id INTEGER,
  staff_id INTEGER,
  date TEXT NOT NULL,                              -- YYYY-MM-DD (время клиники)
  time TEXT NOT NULL,                              -- HH:MM
  comment TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new',              -- new | confirmed | done | cancelled | noshow
  note TEXT NOT NULL DEFAULT '',                   -- внутренняя заметка персонала
  source TEXT NOT NULL DEFAULT 'site',
  reminded INTEGER NOT NULL DEFAULT 0,
  lang TEXT NOT NULL DEFAULT 'ru',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_appt_date ON appointments(date, time);
CREATE INDEX IF NOT EXISTS idx_appt_phone ON appointments(phone);

CREATE TABLE IF NOT EXISTS threads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',             -- open | closed
  unread_staff INTEGER NOT NULL DEFAULT 0,
  nudged INTEGER NOT NULL DEFAULT 0,
  last_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,                            -- patient | staff
  user_id INTEGER,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_thread ON messages(thread_id, id);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  text TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tg_id INTEGER NOT NULL UNIQUE,                    -- Telegram-аккаунт пациента (подтверждён подписью Telegram, не вводится руками)
  tg_username TEXT,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  phone_verified INTEGER NOT NULL DEFAULT 0,        -- 1 — номер прислан кнопкой «Поделиться номером» из того же аккаунта
  lang TEXT NOT NULL DEFAULT 'ru',
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tg_state (chat_id INTEGER PRIMARY KEY, state TEXT NOT NULL, data TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS tg_msgmap (
  chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL, thread_id INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
);
-- карточки записей в группе врачей: ответ (reply) на такую карточку уходит пациенту
CREATE TABLE IF NOT EXISTS tg_apptmap (
  chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL, appt_id INTEGER NOT NULL,
  PRIMARY KEY (chat_id, message_id)
);
`);

/* Лёгкие миграции: добавляем колонки в уже существующие базы (CREATE TABLE IF NOT EXISTS их не трогает). */
function ensureColumn(table, column, ddl) {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
}
ensureColumn('appointments', 'pt_token', 'TEXT');                       // секрет для привязки Telegram пациента
ensureColumn('appointments', 'pt_chat_id', 'INTEGER');                  // чат пациента в Telegram (напоминания)
ensureColumn('appointments', 'pt_ack', 'INTEGER NOT NULL DEFAULT 0');   // пациент нажал «Приду»
ensureColumn('appointments', 'rem_day', 'INTEGER NOT NULL DEFAULT 0');  // напоминание «за сутки» отправлено
ensureColumn('appointments', 'pt_mute', 'INTEGER NOT NULL DEFAULT 0');  // пациент отключил напоминания (/stop), чат с клиникой работает
ensureColumn('appointments', 'rem_soon', 'INTEGER NOT NULL DEFAULT 0'); // напоминание «за пару часов» отправлено
ensureColumn('appointments', 'patient_id', 'INTEGER');                  // кабинет пациента в Telegram Mini App
ensureColumn('threads', 'tg_chat_id', 'INTEGER');                      // обращение пришло из Telegram-бота
ensureColumn('threads', 'lang', "TEXT NOT NULL DEFAULT 'ru'");
db.exec('CREATE INDEX IF NOT EXISTS idx_threads_tg ON threads(tg_chat_id) WHERE tg_chat_id IS NOT NULL');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_appt_pt_token ON appointments(pt_token) WHERE pt_token IS NOT NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_appt_patient ON appointments(patient_id) WHERE patient_id IS NOT NULL');
db.exec('CREATE INDEX IF NOT EXISTS idx_appt_pt_chat ON appointments(pt_chat_id) WHERE pt_chat_id IS NOT NULL');

const norm = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? +v : v));
export const q = {
  get: (sql, ...p) => db.prepare(sql).get(...norm(p)),
  all: (sql, ...p) => db.prepare(sql).all(...norm(p)),
  run: (sql, ...p) => db.prepare(sql).run(...norm(p)),
  tx(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  },
};
