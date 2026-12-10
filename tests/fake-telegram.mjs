// Поддельный Telegram Bot API для тестов: принимает вызовы бота, пишет их в журнал, отдаёт заготовленные апдейты.
import http from 'node:http';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export class FakeTelegram {
  constructor(token) { this.token = token; this.tokens = new Set([token]); this.queue = []; this.sent = []; this.edits = []; this.answers = []; this.mid = 100; this.uid = 1; this.pollers = []; this.blocked = new Set(); this.calls = []; }
  async start() {
    this.server = http.createServer(async (req, res) => {
      const chunks = []; for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      const url = req.url;
      const fm = /^\/file\/bot([^/]+)\//.exec(url);
      if (fm && this.tokens.has(fm[1])) { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
      const mm = /^\/bot([^/]+)\/(\w+)/.exec(url);
      const m = mm && this.tokens.has(mm[1]) ? [mm[0], mm[2]] : null;
      const ok = (result) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: true, result })); };
      if (!m) { res.writeHead(401); return res.end(JSON.stringify({ ok: false, description: 'Unauthorized', error_code: 401 })); }
      if (m[1] !== 'getUpdates') this.calls.push({ method: m[1], body });
      switch (m[1]) {
        case 'getMe': return ok({ id: 1, is_bot: true, username: 'otalor_test_bot' });
        case 'setMyCommands': return ok(true);
        case 'getUpdates': {
          const deliver = () => { const out = this.queue.filter((u) => u.update_id >= (body.offset || 0)); this.queue = this.queue.filter((u) => u.update_id >= (body.offset || 0)); return out; };
          let out = deliver();
          if (out.length) return ok(out);
          const t = setTimeout(() => { this.pollers = this.pollers.filter((p) => p !== wake); ok([]); }, 700);
          const wake = () => { clearTimeout(t); ok(deliver()); };
          this.pollers.push(wake); return;
        }
        case 'sendMessage': {
          if (this.blocked.has(body.chat_id)) { res.writeHead(403, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' })); } const msg = { message_id: ++this.mid, chat: { id: body.chat_id }, text: body.text, reply_markup: body.reply_markup }; this.sent.push({ ...body, message_id: msg.message_id }); return ok(msg); }
        case 'editMessageText': this.edits.push(body); return ok(true);
        case 'answerCallbackQuery': this.answers.push(body); return ok(true);
        case 'getFile': return ok({ file_path: 'photos/test.png' });
        default: return ok(true);
      }
    });
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    this.base = `http://127.0.0.1:${this.server.address().port}`;
    return this.base;
  }
  accept(token) { this.tokens.add(token); }
  push(update) { this.queue.push({ update_id: this.uid++, ...update }); const w = this.pollers.shift(); w?.(); }
  text(chatId, text, extra = {}) { this.push({ message: { message_id: ++this.mid, chat: { id: chatId, type: 'private' }, from: { id: chatId, username: `u${chatId}` }, text, ...extra } }); }
  // сообщение и нажатие кнопки в группе (supergroup) от участника fromId
  gtext(groupId, fromId, text, extra = {}) { this.push({ message: { message_id: ++this.mid, chat: { id: groupId, type: 'supergroup', title: 'Врачи клиники' }, from: { id: fromId, first_name: `U${fromId}` }, text, ...extra } }); }
  gclick(groupId, fromId, messageId, data, text = '') { this.push({ callback_query: { id: `gcb${this.uid}`, from: { id: fromId, first_name: `U${fromId}` }, data, message: { message_id: messageId, chat: { id: groupId, type: 'supergroup' }, text } } }); }
  photo(chatId) { this.push({ message: { message_id: ++this.mid, chat: { id: chatId, type: 'private' }, from: { id: chatId }, photo: [{ file_id: 'a', width: 90 }, { file_id: 'b', width: 800 }] } }); }
  click(chatId, messageId, data, text = '') { this.push({ callback_query: { id: `cb${this.uid}`, from: { id: chatId }, data, message: { message_id: messageId, chat: { id: chatId, type: 'private' }, text } } }); }
  async waitFor(pred, ms = 4000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const r = pred(); if (r) return r; await new Promise((r2) => setTimeout(r2, 25)); }
    throw new Error('waitFor: timeout\nsent=' + JSON.stringify(this.sent.slice(-4).map((s) => s.text?.slice(0, 80))));
  }
  lastTo(chatId, re) { return [...this.sent].reverse().find((s) => s.chat_id === chatId && (!re || re.test(s.text))); }
  stop() { this.server.close(); this.server.closeAllConnections?.(); }
}
