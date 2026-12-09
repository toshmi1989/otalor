import fs from 'node:fs';
import path from 'node:path';
import { UPLOAD_DIR } from './db.js';
import { HttpError } from './services.js';
import { randomToken } from './util.js';

const sniff = (b) => (b.length > 12 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 ? 'png'
  : b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'jpg'
    : b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' ? 'webp' : null);

/** Сохраняет картинку, определяя тип по «магическим байтам» (расширению и MIME клиента не верим; SVG запрещён). */
export function saveImage(buf) {
  const ext = sniff(buf);
  if (!ext) throw new HttpError(400, 'bad_image');
  const name = `${randomToken(12)}.${ext}`;
  fs.writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return `/uploads/${name}`;
}
