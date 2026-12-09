// Согласованная копия базы без остановки сервера: VACUUM INTO делает цельный снимок даже при работающей записи (WAL).
// Запуск: node server/backup.js [каталог]   (по умолчанию data/backups). Хранит последние KEEP копий (по умолчанию 14).
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR } from './db.js';

const dir = path.resolve(process.argv[2] || path.join(DATA_DIR, 'backups'));
const keep = Math.max(1, +process.env.KEEP || 14);
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:.Z]/g, '').replace('T', '-'); // с миллисекундами: две копии подряд не столкнутся
const out = path.join(dir, `otalor-${stamp}.db`);
db.exec(`VACUUM INTO '${out.replaceAll("'", "''")}'`);
fs.chmodSync(out, 0o600);
const old = fs.readdirSync(dir).filter((n) => /^otalor-\d{8}-\d{9}\.db$/.test(n)).sort().reverse().slice(keep);
for (const n of old) fs.rmSync(path.join(dir, n));
console.log(`OK: ${out} (${fs.statSync(out).size} байт), удалено старых: ${old.length}`);
