// Мини-разметка для новостей: пустая строка — абзац, "## " — заголовок, "- " — список, **жирный**, _курсив_.
// Модуль общий: его использует и браузер, и сервер (SSR-страница статьи). Весь ввод экранируется.
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|\s)_(.+?)_(?=\s|$|[.,!?])/g, '$1<em>$2</em>');

export function renderMd(text) {
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/);
  return blocks.map((b) => {
    b = b.trim();
    if (!b) return '';
    if (/^##\s+/.test(b)) return `<h3>${inline(b.replace(/^##\s+/, ''))}</h3>`;
    if (/^(- .+(\n|$))+$/.test(b)) return `<ul>${b.split('\n').map((l) => `<li>${inline(l.slice(2))}</li>`).join('')}</ul>`;
    return `<p>${inline(b).replace(/\n/g, '<br>')}</p>`;
  }).join('');
}
