import { $, api, applyLang, bindLangButtons, onLang, t } from './common.js';
import { initFx, observe } from './fx.js';
import { newsCard } from './cards.js';
import { UZ } from './i18n.js';

UZ['news.page.lead'] = 'Klinikada nima yangilik va quloq, tomoq hamda burunga butun oila bilan qanday g‘amxo‘rlik qilish kerak.';
UZ['news.more'] = 'Yana ko‘rsatish';

let items = [], total = 0;
const PAGE = 9;
function render() {
  $('#newsGrid').innerHTML = items.map(newsCard).join('') || `<p class="empty">${t('days')[0] === 'Yak' ? 'Hozircha yangiliklar yo‘q' : 'Пока новостей нет'}</p>`;
  $('#moreBtn').hidden = items.length >= total;
  observe();
}
async function load() {
  const r = await api(`/api/news?limit=${PAGE}&offset=${items.length}`);
  items = items.concat(r.items); total = r.total; render();
}
bindLangButtons(); applyLang(true); initFx();
$('#moreBtn').addEventListener('click', load);
onLang(() => render());
load();
