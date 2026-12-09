import { UZ, dyn } from './i18n.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ----- язык ----- */
let lang = localStorage.getItem('otalor_lang') || (/^uz/i.test(navigator.language) ? 'uz' : 'ru');
export const getLang = () => lang;
const listeners = [];
export const onLang = (fn) => listeners.push(fn);

export function t(key, vars = {}) {
  const d = dyn(lang);
  let s = d[key] ?? dyn('ru')[key] ?? key;
  if (typeof s !== 'string') return s;
  return s.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
}
/** Поле записи на текущем языке с откатом на русский: pick(row,'name') → row.name_uz || row.name_ru */
export const pick = (row, key) => (lang === 'uz' && row[`${key}_uz`]) || row[`${key}_ru`] || '';

export function applyLang(first = false) {
  document.documentElement.lang = lang;
  document.cookie = `lang=${lang}; Path=/; Max-Age=31536000; SameSite=Lax`;
  for (const el of $$('[data-i18n]')) {
    if (el.dataset.ru === undefined) el.dataset.ru = el.innerHTML;
    el.innerHTML = lang === 'uz' && UZ[el.dataset.i18n] ? UZ[el.dataset.i18n] : el.dataset.ru;
  }
  for (const el of $$('[data-i18n-ph]')) {
    if (el.dataset.phRu === undefined) el.dataset.phRu = el.getAttribute('placeholder') || '';
    el.setAttribute('placeholder', lang === 'uz' && UZ[el.dataset.i18nPh] ? UZ[el.dataset.i18nPh] : el.dataset.phRu);
  }
  $$('.lang button').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
  if (!first) listeners.forEach((fn) => fn(lang));
}
export function setLang(l) {
  if (l === lang) return;
  lang = l;
  localStorage.setItem('otalor_lang', l);
  applyLang();
}
export function bindLangButtons() {
  $$('.lang button').forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));
}

/* ----- API ----- */
export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || 'error'); e.status = res.status; e.code = data.error; throw e; }
  return data;
}

/* ----- утилиты ----- */
export function fmtDate(iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) {
  return new Date(iso).toLocaleDateString(lang === 'uz' ? 'uz-UZ' : 'ru-RU', { ...opts, timeZone: 'Asia/Tashkent' });
}
export function plural(n, forms) { n = Math.abs(n) % 100; const n1 = n % 10; return n > 10 && n < 20 ? forms[2] : n1 > 1 && n1 < 5 ? forms[1] : n1 === 1 ? forms[0] : forms[2]; }
export function toast(msg) {
  const el = $('#toast'); if (!el) return;
  el.textContent = msg; el.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('show'), 3200);
}
export const spiralPath = () => $('#logo path')?.getAttribute('d') || '';
