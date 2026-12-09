// Страница статьи рендерится на сервере. Здесь — только шапка, переключатель языка и эффекты.
import { $$, applyLang, getLang, bindLangButtons, setLang } from './common.js';
import { initFx } from './fx.js';
import { UZ } from './i18n.js';

UZ['art.back'] = 'Barcha yangiliklar';
UZ['art.cta'] = 'Savollaringiz qoldimi? Qabulga yoziling';
const ssrLang = document.documentElement.lang;
bindLangButtons(); applyLang(true); initFx();
// язык статьи определяет сервер по cookie; при переключении — перезагружаем страницу
if (getLang() !== ssrLang) location.reload();
$$('.lang button').forEach((b) => b.addEventListener('click', () => setTimeout(() => location.reload(), 30)));
void setLang;
